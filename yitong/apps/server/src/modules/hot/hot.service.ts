import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActivityEnrollmentStatus,
  ActivityInterestState,
  ActivityScope,
  ActivityStatus,
  BoardStatus,
  CommunityStatus,
  PostStatus,
  PostVisibility,
  Prisma,
  TopicStatus,
} from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { CommunityService } from '../community/community.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import type {
  HotActivitiesResult,
  HotActivityItemVo,
  HotBoardItemVo,
  HotBoardsResult,
  HotCommunitiesResult,
  HotCommunityItemVo,
  HotHistoryItemVo,
  HotHistoryResult,
  HotPostItemVo,
  HotTenResult,
  HotTopicItemVo,
  HotTopicsResult,
} from './types';
import type {
  HotActivitiesQueryDto,
  HotBoardsQueryDto,
  HotCommunitiesQueryDto,
  HotHistoryQueryDto,
  HotQueryDto,
  HotTopicsQueryDto,
} from './dto';

// P0-33 热榜（交互对照 reverse/out/duoduo/src/pages/classify 原版实现）：
// 1) 校内十大：近 7 天表白墙公开帖按统一热度分取 Top 10；计算时把进入前三的帖子打标
//    Post.everTop3At（首次进入时间，已有值不覆盖），作为历史热帖入库依据。
// 2) 热门版块：启用顶级版块（含启用子版块聚合）按活跃度排序，活跃度 = 近 24h 新帖数 + 近 24h 评论数
//    （原版 dailyData.total_amount = timeline_amount + comment_amount）。
// 3) 历史热帖：everTop3At 非空的帖子按发布时间（createdAt desc, id desc）游标分页；可选 timestamp（Unix 秒）做时间机器
//    榜单快照（everTop3At <= timestamp），返回该时间点之前已进入历史榜单的帖子（P21-04 展示/排序口径改 createdAt）。
//
// 统一热度分（服务端计算、排序唯一依据）：
//   heat = likeCount * 3 + commentCount * 2 + viewCount * 0.1
//        + rewardCount * 5 + (featured ? 10 : 0) + (pinned ? 8 : 0)
//   - commentCount 取 Comment 实际行数（_count.comments），非冗余列；
//   - 结果保留 1 位小数（四舍五入），同分按 createdAt desc、id desc 兜底；
//   - 仅统计表白墙 Post（树洞匿名帖与兼职岗位不进热榜）；范围一律
//     APPROVED + PUBLIC + deletedAt null + 当前圈子可见性口径。
//   统计口径说明：
//   - 帖子可见性（ten/history）走 publication.postVisibilityFilter(communityId)，与 square/表白墙
//     feed、listHotTop、今日上头一致（P2-92 表白墙全圈共享：归属圈 ACTIVE 即可见）；
//   - 版块计数/活跃度（boards）走 board 模块现有口径：APPROVED + PUBLIC + deletedAt null +
//     communityId = 当前圈（与版块分类页/版块页 postCount 保持一致）。
@Injectable()
export class HotService {
  // 校内十大时间窗口：近 7 天（含当前时刻）
  private static readonly TEN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
  // 热门版块活跃度统计窗口：近 24 小时
  private static readonly BOARD_ACTIVITY_WINDOW_MS = 24 * 60 * 60 * 1000;
  private static readonly TEN_LIMIT = 10;
  // P23-01 趋势榜单统计窗口：近 7 天
  private static readonly TREND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
  // P23-01 趋势榜单运营置顶配置（AppConfig KV，JSON：{ topics: [], activities: [], communities: [] }）
  private static readonly TREND_PINNED_KEY = 'hot.trend_pinned';
  // 活动列表最多取 200 条候选参与排序（圈内活动规模有限）
  private static readonly ACTIVITY_CANDIDATE_LIMIT = 200;

  constructor(
    private readonly prisma: PrismaService,
    private readonly community: CommunityService,
    private readonly publication: PublicationPolicyService,
  ) {}

  /**
   * 统一热度分：基于帖子真实计数 + 加精/置顶加权。
   * 所有接口共用，保证校内十大与历史热帖展示的 heat 一致。
   */
  computeHeat(post: {
    likeCount: number;
    commentCount: number;
    viewCount: number;
    rewardCount: number;
    featured: boolean;
    pinned: boolean;
  }): number {
    const raw =
      post.likeCount * 3 +
      post.commentCount * 2 +
      post.viewCount * 0.1 +
      post.rewardCount * 5 +
      (post.featured ? 10 : 0) +
      (post.pinned ? 8 : 0);
    return Math.round(raw * 10) / 10;
  }

  /** 校内十大：近 7 天热度 Top 10；将进入前三的帖子打标 everTop3At（已有值不覆盖） */
  async ten(uid: string, q: HotQueryDto): Promise<HotTenResult> {
    const communityId = await this.community.resolveFeedCommunityId(uid, q.communityId ?? null);
    const since = new Date(Date.now() - HotService.TEN_WINDOW_MS);
    const rows = await this.prisma.post.findMany({
      where: {
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
        createdAt: { gte: since },
        AND: [this.publication.postVisibilityFilter(communityId)],
      },
      select: HotService.postSelect(),
    });
    const items = rows.map((p) => this.toPostItem(p));
    items.sort((a, b) => {
      if (b.heat !== a.heat) return b.heat - a.heat;
      const byTime = b.createdAt.localeCompare(a.createdAt);
      return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
    });
    const top = items.slice(0, HotService.TEN_LIMIT);
    const top3Ids = top.slice(0, 3).map((item) => item.id);
    if (top3Ids.length > 0) {
      // 写时打标：仅首次进入前三时落 everTop3At，重复上榜不刷时间（保证历史榜单与时间机器快照稳定）
      await this.prisma.post.updateMany({
        where: { id: { in: top3Ids }, everTop3At: null },
        data: { everTop3At: new Date() },
      });
    }
    return { list: top };
  }

  /**
   * 热门版块：启用顶级版块（含启用子版块）按活跃度降序。
   * 活跃度 = 近 24h 新增帖子数 + 近 24h 评论数；同分按总帖数、sortOrder、id 兜底。
   */
  async boards(uid: string, q: HotBoardsQueryDto): Promise<HotBoardsResult> {
    const scope = await this.community.resolveFeedCommunityId(uid, q.communityId ?? null);
    const limit = q.limit ?? 10;
    const now = new Date();
    const since = new Date(now.getTime() - HotService.BOARD_ACTIVITY_WINDOW_MS);

    const boards = await this.prisma.board.findMany({
      where: {
        status: BoardStatus.ENABLED,
        parentId: null,
        group: { status: BoardStatus.ENABLED },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        logo: true,
        sortOrder: true,
        group: { select: { id: true, name: true } },
      },
    });
    if (boards.length === 0) return { list: [] };

    const topIds = boards.map((b) => b.id);
    const children = await this.prisma.board.findMany({
      where: { status: BoardStatus.ENABLED, parentId: { in: topIds } },
      select: { id: true, parentId: true },
    });
    // 版块 → 顶级版块聚合（父版块计数含子版块，与 board 模块语义一致）
    const rootOf = new Map<string, string>();
    for (const id of topIds) rootOf.set(id, id);
    for (const child of children) {
      if (child.parentId) rootOf.set(child.id, child.parentId);
    }
    const allBoardIds = [...rootOf.keys()];

    const baseWhere: Prisma.PostWhereInput = {
      boardId: { in: allBoardIds },
      communityId: scope,
      status: PostStatus.APPROVED,
      visibility: PostVisibility.PUBLIC,
      deletedAt: null,
    };
    const [totalRows, recentPostRows, commentRows, latestRows] = await Promise.all([
      this.prisma.post.groupBy({
        by: ['boardId'],
        where: baseWhere,
        _count: { _all: true },
      }),
      this.prisma.post.groupBy({
        by: ['boardId'],
        where: { ...baseWhere, createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<Array<{ boardId: string; cnt: number }>>`
        SELECT p.board_id AS "boardId", COUNT(*)::int AS "cnt"
        FROM comments c
        JOIN posts p ON p.id = c.post_id
        WHERE p.board_id IN (${Prisma.join(allBoardIds)})
          AND p.community_id = ${scope}
          AND p.status = 'APPROVED'
          AND p.visibility = 'PUBLIC'
          AND p.deleted_at IS NULL
          AND c.created_at >= ${since}
        GROUP BY p.board_id
      `,
      this.prisma.$queryRaw<Array<{ boardId: string; id: string; content: string; createdAt: Date }>>`
        SELECT DISTINCT ON (p.board_id)
          p.board_id AS "boardId", p.id AS "id", p.content AS "content", p.created_at AS "createdAt"
        FROM posts p
        WHERE p.board_id IN (${Prisma.join(allBoardIds)})
          AND p.community_id = ${scope}
          AND p.status = 'APPROVED'
          AND p.visibility = 'PUBLIC'
          AND p.deleted_at IS NULL
        ORDER BY p.board_id, p.created_at DESC, p.id DESC
      `,
    ]);

    const totalByBoard = new Map<string, number>();
    for (const row of totalRows) {
      if (row.boardId) totalByBoard.set(row.boardId, row._count._all);
    }
    const recentByBoard = new Map<string, number>();
    for (const row of recentPostRows) {
      if (row.boardId) recentByBoard.set(row.boardId, row._count._all);
    }
    const commentByBoard = new Map<string, number>();
    for (const row of commentRows) commentByBoard.set(row.boardId, row.cnt);
    const latestByBoard = new Map<string, { id: string; content: string; createdAt: Date }>();
    for (const row of latestRows) {
      latestByBoard.set(row.boardId, row);
    }

    // 聚合到顶级版块
    const childIdsByRoot = new Map<string, string[]>();
    for (const id of topIds) childIdsByRoot.set(id, [id]);
    for (const child of children) {
      if (!child.parentId) continue;
      const list = childIdsByRoot.get(child.parentId);
      if (list) list.push(child.id);
    }

    const items: Array<HotBoardItemVo & { sortOrder: number }> = boards.map((board) => {
      const ids = childIdsByRoot.get(board.id) ?? [board.id];
      let postCount = 0;
      let recentPostCount = 0;
      let recentCommentCount = 0;
      let lastPost: { id: string; content: string; createdAt: Date } | null = null;
      for (const id of ids) {
        postCount += totalByBoard.get(id) ?? 0;
        recentPostCount += recentByBoard.get(id) ?? 0;
        recentCommentCount += commentByBoard.get(id) ?? 0;
        const row = latestByBoard.get(id);
        if (row && (!lastPost || row.createdAt.getTime() > lastPost.createdAt.getTime())) {
          lastPost = row;
        }
      }
      return {
        id: board.id,
        name: board.name,
        logo: board.logo ?? null,
        groupId: board.group.id,
        groupName: board.group.name,
        postCount,
        recentPostCount,
        recentCommentCount,
        activityScore: recentPostCount + recentCommentCount,
        lastPostId: lastPost?.id ?? null,
        lastPostContent: lastPost?.content ?? null,
        lastPostAt: lastPost?.createdAt.toISOString() ?? null,
        sortOrder: board.sortOrder,
      };
    });

    items.sort((a, b) => {
      if (b.activityScore !== a.activityScore) return b.activityScore - a.activityScore;
      if (b.postCount !== a.postCount) return b.postCount - a.postCount;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.id.localeCompare(b.id);
    });

    return {
      list: items.slice(0, limit).map(({ sortOrder: _sortOrder, ...item }) => item),
    };
  }

  /**
   * 历史热帖（+ 时间机器）：everTop3At 非空帖子按发布时间（createdAt desc, id desc）游标分页。
   * - timestamp（Unix 秒）可选：榜单快照语义 everTop3At <= timestamp（该时间点之前已进入历史榜单的帖子）；
   * - 游标 base64url JSON {t: createdAt ISO, id}，与 square/board 游标模式同构；
   * - 当前可见范围仍按 APPROVED + PUBLIC + 未删除 + postVisibilityFilter 过滤。
   */
  async history(uid: string, q: HotHistoryQueryDto): Promise<HotHistoryResult> {
    const communityId = await this.community.resolveFeedCommunityId(uid, q.communityId ?? null);
    const limit = Math.min(50, Math.max(1, q.limit ?? 20));
    const cur = q.cursor ? this.decodeCursor(q.cursor) : null;
    // timestamp 为 Unix 秒；DTO 已限制上限，这里再兜底校验非法日期（避免超大整数落到 Prisma 抛 500）
    let snapshot: Date | null = null;
    if (q.timestamp !== undefined) {
      snapshot = new Date(q.timestamp * 1000);
      if (Number.isNaN(snapshot.getTime())) {
        throw new BizException(40000, 'timestamp 参数非法', HttpStatus.BAD_REQUEST);
      }
    }

    const everFilter: Prisma.DateTimeNullableFilter = snapshot
      ? { not: null, lte: snapshot }
      : { not: null };
    const where: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      visibility: PostVisibility.PUBLIC,
      deletedAt: null,
      everTop3At: everFilter,
      AND: [
        this.publication.postVisibilityFilter(communityId),
        ...(cur
          ? [{
              OR: [
                { createdAt: { lt: cur.t } },
                { createdAt: { equals: cur.t }, id: { lt: cur.id } },
              ],
            }]
          : []),
      ],
    };

    const rows = await this.prisma.post.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: HotService.postSelect(),
    });
    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last
      ? this.encodeCursor(last.createdAt, last.id)
      : null;

    const list: HotHistoryItemVo[] = slice.map((p) => ({
      ...this.toPostItem(p),
      everTop3At: (p.everTop3At ?? p.createdAt).toISOString(),
    }));
    return { list, nextCursor, hasMore };
  }

  // ===== P23-01 内容运营深化：趋势榜单（话题 / 活动 / 圈子）=====

  /**
   * 热门话题：已发布校园话题，按近 7 天帖子统一热度分（computeHeat 之和）降序。
   * 统计口径与 ten 一致：仅当前圈可见（postVisibilityFilter）+ APPROVED + PUBLIC + 未删除。
   * 同分按近 7 天帖数、总帖数、sortOrder、id 兜底；仅返回当前圈有可见帖的话题。
   */
  async topics(uid: string, q: HotTopicsQueryDto): Promise<HotTopicsResult> {
    const communityId = await this.community.resolveFeedCommunityId(uid, q.communityId ?? null);
    const limit = q.limit ?? 10;
    const since = Date.now() - HotService.TREND_WINDOW_MS;
    const topics = await this.prisma.topic.findMany({
      where: { status: TopicStatus.PUBLISHED },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        name: true,
        description: true,
        coverUrl: true,
        sortOrder: true,
      },
    });
    if (topics.length === 0) return { list: [] };

    const rows = await this.prisma.post.findMany({
      where: {
        topicId: { in: topics.map((t) => t.id) },
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
        AND: [this.publication.postVisibilityFilter(communityId)],
      },
      select: {
        id: true,
        topicId: true,
        createdAt: true,
        likeCount: true,
        viewCount: true,
        rewardCount: true,
        featured: true,
        pinned: true,
        _count: { select: { comments: true } },
      },
    });

    const totalByTopic = new Map<string, number>();
    const recentCountByTopic = new Map<string, number>();
    const heatByTopic = new Map<string, number>();
    for (const p of rows) {
      if (!p.topicId) continue;
      totalByTopic.set(p.topicId, (totalByTopic.get(p.topicId) ?? 0) + 1);
      if (p.createdAt.getTime() < since) continue;
      recentCountByTopic.set(p.topicId, (recentCountByTopic.get(p.topicId) ?? 0) + 1);
      const heat = this.computeHeat({
        likeCount: p.likeCount,
        commentCount: p._count.comments,
        viewCount: p.viewCount,
        rewardCount: p.rewardCount,
        featured: p.featured,
        pinned: p.pinned,
      });
      heatByTopic.set(p.topicId, (heatByTopic.get(p.topicId) ?? 0) + heat);
    }

    const base: Array<Omit<HotTopicItemVo, 'pinned'> & { sortOrder: number }> = [];
    for (const t of topics) {
      const postCount = totalByTopic.get(t.id) ?? 0;
      if (postCount === 0) continue;
      base.push({
        id: t.id,
        name: t.name,
        description: t.description,
        coverUrl: t.coverUrl,
        postCount,
        recentPostCount: recentCountByTopic.get(t.id) ?? 0,
        heat: Math.round((heatByTopic.get(t.id) ?? 0) * 10) / 10,
        sortOrder: t.sortOrder,
      });
    }
    base.sort((a, b) => {
      if (b.heat !== a.heat) return b.heat - a.heat;
      if (b.recentPostCount !== a.recentPostCount) return b.recentPostCount - a.recentPostCount;
      if (b.postCount !== a.postCount) return b.postCount - a.postCount;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.id.localeCompare(b.id);
    });

    const pinnedIds = await this.readTrendPinned('topics');
    const sorted: HotTopicItemVo[] = base.map(({ sortOrder: _sortOrder, ...item }) => ({
      ...item,
      pinned: false,
    }));
    return { list: this.applyPinned(sorted, pinnedIds).slice(0, limit) };
  }

  /**
   * 热门活动：当前圈可见（平台活动全圈 / 圈子活动仅本圈）的公开有效活动
   * （PUBLISHED/UPCOMING/ONGOING），按热度排序：
   *   heat = 感兴趣(INTERESTED)×3 + 正式报名(APPROVED)×2 + 近 7 天发布 5
   * 同分按感兴趣数、报名数、发布时间倒序、id 倒序兜底。
   */
  async activities(uid: string, q: HotActivitiesQueryDto): Promise<HotActivitiesResult> {
    const communityId = await this.community.resolveFeedCommunityId(uid, q.communityId ?? null);
    const limit = q.limit ?? 10;
    const since = Date.now() - HotService.TREND_WINDOW_MS;
    const rows = await this.prisma.activity.findMany({
      where: {
        status: { in: [ActivityStatus.PUBLISHED, ActivityStatus.UPCOMING, ActivityStatus.ONGOING] },
        OR: [
          { scope: ActivityScope.PLATFORM },
          { scope: ActivityScope.COMMUNITY, communityId },
        ],
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: HotService.ACTIVITY_CANDIDATE_LIMIT,
      select: {
        id: true,
        title: true,
        coverImage: true,
        description: true,
        format: true,
        status: true,
        scope: true,
        communityId: true,
        location: true,
        startTime: true,
        endTime: true,
        publishedAt: true,
        createdAt: true,
      },
    });
    if (rows.length === 0) return { list: [] };

    const ids = rows.map((r) => r.id);
    const [interestRows, enrollRows, communities] = await Promise.all([
      this.prisma.activityInterest.groupBy({
        by: ['activityId'],
        where: { activityId: { in: ids }, state: ActivityInterestState.INTERESTED },
        _count: { _all: true },
      }),
      this.prisma.activityEnrollment.groupBy({
        by: ['activityId'],
        where: { activityId: { in: ids }, status: ActivityEnrollmentStatus.APPROVED },
        _count: { _all: true },
      }),
      (() => {
        const communityIds = [...new Set(rows.map((r) => r.communityId).filter((c): c is string => !!c))];
        if (communityIds.length === 0) return Promise.resolve([] as Array<{ id: string; name: string }>);
        return this.prisma.community.findMany({
          where: { id: { in: communityIds } },
          select: { id: true, name: true },
        });
      })(),
    ]);
    const interestByActivity = new Map<string, number>();
    for (const row of interestRows) interestByActivity.set(row.activityId, row._count._all);
    const enrollByActivity = new Map<string, number>();
    for (const row of enrollRows) enrollByActivity.set(row.activityId, row._count._all);
    const communityNameById = new Map(communities.map((c) => [c.id, c.name]));

    const base: Array<Omit<HotActivityItemVo, 'pinned'> & { createdAt: Date }> = rows.map((a) => {
      const interestCount = interestByActivity.get(a.id) ?? 0;
      const approvedCount = enrollByActivity.get(a.id) ?? 0;
      const publishedAt = a.publishedAt ?? a.createdAt;
      const recentBoost = publishedAt.getTime() >= since ? 5 : 0;
      const heat = Math.round((interestCount * 3 + approvedCount * 2 + recentBoost) * 10) / 10;
      return {
        id: a.id,
        title: a.title,
        coverImage: a.coverImage,
        summary: a.description.replace(/\s+/g, ' ').slice(0, 60),
        format: a.format,
        status: a.status,
        scope: a.scope,
        communityId: a.communityId,
        communityName: a.communityId ? (communityNameById.get(a.communityId) ?? null) : null,
        startTime: a.startTime?.toISOString() ?? null,
        endTime: a.endTime?.toISOString() ?? null,
        location: a.location,
        interestCount,
        approvedCount,
        heat,
        publishedAt: a.publishedAt?.toISOString() ?? null,
        createdAt: a.createdAt,
      };
    });
    base.sort((a, b) => {
      if (b.heat !== a.heat) return b.heat - a.heat;
      if (b.interestCount !== a.interestCount) return b.interestCount - a.interestCount;
      if (b.approvedCount !== a.approvedCount) return b.approvedCount - a.approvedCount;
      const bTime = (b.publishedAt ?? b.createdAt.toISOString());
      const aTime = (a.publishedAt ?? a.createdAt.toISOString());
      const byTime = bTime.localeCompare(aTime);
      return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
    });

    const pinnedIds = await this.readTrendPinned('activities');
    const sorted: HotActivityItemVo[] = base.map(({ createdAt: _createdAt, ...item }) => ({
      ...item,
      pinned: false,
    }));
    return { list: this.applyPinned(sorted, pinnedIds).slice(0, limit) };
  }

  /**
   * 热门圈子：仅 ACTIVE 且未删除的公开圈子；按活跃度排序：
   *   activityScore = 近 7 天新帖×3 + 成员数×0.1（保留 1 位小数）
   * 同分按近 7 天新帖数、成员数、创建时间升序、id 升序兜底。
   */
  async communities(q: HotCommunitiesQueryDto): Promise<HotCommunitiesResult> {
    const limit = q.limit ?? 10;
    const since = new Date(Date.now() - HotService.TREND_WINDOW_MS);
    const rows = await this.prisma.community.findMany({
      where: { status: CommunityStatus.ACTIVE, deletedAt: null },
      orderBy: [{ memberCount: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        name: true,
        logo: true,
        category: true,
        description: true,
        memberCount: true,
        postCount: true,
        createdAt: true,
      },
    });
    if (rows.length === 0) return { list: [] };

    const recentRows = await this.prisma.post.groupBy({
      by: ['communityId'],
      where: {
        communityId: { in: rows.map((r) => r.id) },
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
        createdAt: { gte: since },
      },
      _count: { _all: true },
    });
    const recentByCommunity = new Map<string, number>();
    for (const row of recentRows) {
      if (row.communityId) recentByCommunity.set(row.communityId, row._count._all);
    }

    const base: Array<Omit<HotCommunityItemVo, 'pinned'> & { createdAt: Date }> = rows.map((c) => {
      const recentPostCount = recentByCommunity.get(c.id) ?? 0;
      return {
        id: c.id,
        name: c.name,
        logo: c.logo,
        category: c.category,
        description: c.description,
        memberCount: c.memberCount,
        postCount: c.postCount,
        recentPostCount,
        activityScore: Math.round((recentPostCount * 3 + c.memberCount * 0.1) * 10) / 10,
        createdAt: c.createdAt,
      };
    });
    base.sort((a, b) => {
      if (b.activityScore !== a.activityScore) return b.activityScore - a.activityScore;
      if (b.recentPostCount !== a.recentPostCount) return b.recentPostCount - a.recentPostCount;
      if (b.memberCount !== a.memberCount) return b.memberCount - a.memberCount;
      const byTime = a.createdAt.getTime() - b.createdAt.getTime();
      return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
    });

    const pinnedIds = await this.readTrendPinned('communities');
    const sorted: HotCommunityItemVo[] = base.map(({ createdAt: _createdAt, ...item }) => ({
      ...item,
      pinned: false,
    }));
    return { list: this.applyPinned(sorted, pinnedIds).slice(0, limit) };
  }

  // ===== 趋势榜单运营置顶（AppConfig KV，缺失/脏值降级为空，不影响榜单可用性） =====
  private async readTrendPinned(kind: 'topics' | 'activities' | 'communities'): Promise<string[]> {
    try {
      const row = await this.prisma.appConfig.findUnique({
        where: { key: HotService.TREND_PINNED_KEY },
        select: { value: true },
      });
      let value: unknown = row?.value;
      if (typeof value === 'string') {
        try {
          value = JSON.parse(value);
        } catch {
          return [];
        }
      }
      if (!value || typeof value !== 'object') return [];
      const raw = (value as Record<string, unknown>)[kind];
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim());
    } catch {
      return [];
    }
  }

  /** 置顶项按配置顺序排前，其余保持原排序；返回带 pinned 标记的新数组 */
  private applyPinned<T extends { id: string }>(
    items: Array<T & { pinned: boolean }>,
    pinnedIds: string[],
  ): Array<T & { pinned: boolean }> {
    if (pinnedIds.length === 0) return items;
    const byId = new Map(items.map((item) => [item.id, item]));
    const used = new Set<string>();
    const result: Array<T & { pinned: boolean }> = [];
    for (const id of pinnedIds) {
      const item = byId.get(id);
      if (!item || used.has(id)) continue;
      used.add(id);
      result.push({ ...item, pinned: true });
    }
    for (const item of items) {
      if (!used.has(item.id)) result.push(item);
    }
    return result;
  }

  // ===== 查询字段 & VO 映射 =====
  private static postSelect() {
    return {
      id: true,
      authorId: true,
      content: true,
      images: true,
      videoUrl: true,
      videoCover: true,
      isAnonymous: true,
      anonName: true,
      likeCount: true,
      viewCount: true,
      rewardCount: true,
      featured: true,
      pinned: true,
      createdAt: true,
      everTop3At: true,
      boardId: true,
      author: { select: { nickname: true, avatarUrl: true } },
      board: { select: { id: true, name: true } },
      _count: { select: { comments: true } },
    } satisfies Prisma.PostSelect;
  }

  private toPostItem(post: {
    id: string;
    authorId: string;
    content: string;
    images: string[];
    videoUrl: string | null;
    videoCover: string | null;
    isAnonymous: boolean;
    anonName: string | null;
    likeCount: number;
    viewCount: number;
    rewardCount: number;
    featured: boolean;
    pinned: boolean;
    createdAt: Date;
    everTop3At: Date | null;
    boardId: string | null;
    author: { nickname: string; avatarUrl: string | null };
    board: { id: string; name: string } | null;
    _count: { comments: number };
  }): HotPostItemVo {
    const isAnonymous = post.isAnonymous;
    const commentCount = post._count.comments;
    const heat = this.computeHeat({
      likeCount: post.likeCount,
      commentCount,
      viewCount: post.viewCount,
      rewardCount: post.rewardCount,
      featured: post.featured,
      pinned: post.pinned,
    });
    return {
      id: post.id,
      content: post.content,
      cover: post.images[0] ?? post.videoCover ?? null,
      videoUrl: post.videoUrl,
      videoCover: post.videoCover,
      isVideo: !!(post.videoUrl && post.videoUrl.trim()),
      isAnonymous,
      // 匿名帖不泄露真实作者 id（与 PostVo 同口径）
      authorId: isAnonymous ? '' : post.authorId,
      authorNickname: isAnonymous ? (post.anonName ?? '匿名用户') : post.author.nickname,
      authorAvatarUrl: isAnonymous ? null : post.author.avatarUrl,
      likeCount: post.likeCount,
      commentCount,
      viewCount: post.viewCount,
      rewardCount: post.rewardCount,
      heat,
      createdAt: post.createdAt.toISOString(),
      boardId: post.boardId,
      boardName: post.board?.name ?? null,
    };
  }

  // ===== cursor 编解码（base64url JSON，与 confession/square/board 同构） =====
  private encodeCursor(t: Date, id: string): string {
    return Buffer.from(JSON.stringify({ t: t.toISOString(), id }), 'utf8').toString('base64url');
  }

  private decodeCursor(cursor: string): { t: Date; id: string } | null {
    try {
      const raw = Buffer.from(cursor, 'base64url').toString('utf8');
      const parsed = JSON.parse(raw) as { t?: unknown; id?: unknown };
      if (typeof parsed.t !== 'string' || typeof parsed.id !== 'string' || !parsed.id) return null;
      const t = new Date(parsed.t);
      if (Number.isNaN(t.getTime())) return null;
      return { t, id: parsed.id };
    } catch {
      return null;
    }
  }
}
