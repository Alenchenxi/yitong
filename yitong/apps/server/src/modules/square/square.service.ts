import { Injectable } from '@nestjs/common';
import { BoardStatus, Prisma, PostStatus, PostVisibility, PublicationScope } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TreeholeService } from '../treehole/treehole.service';
import { CommunityService } from '../community/community.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import { JobService } from '../job/job.service';
import { TRADE_GROUP_ID } from '../confession/trade';
import { toPeizhenInfoVo } from '../confession/peizhen';
import type { PostVo } from '../confession/types';
import type { AnonPostVo } from '../treehole/types';
import type { FeedItemVo, SquareFeedResult, SquareTodayHitResult, TodayHitItem } from './types';
import type { SquareFeedQueryDto, SquareFeedSort, SquareTodayHitQueryDto } from './dto';

// CR-001 广场 union feed（扩展为圈子广场数据模块）：
// 合并表白墙公开帖 + 树洞个人匿名动态，按圈子（communityId）作用域过滤。
// 曝光度 = 付费推广（boostUntil>now）前置。
// P0-29 分区筛选（duoduo chips）：group=tougao/qiuzhu/xianzhi → 该分区下表白墙 Post（含子版块，
// 映射种子分区固定 id bg_<group>）；group=zhaopin → JobService.listPosts 复用兼职列表可见性口径。
// 红线：anon_post kind 的 data 严禁回填 authorId/authorNickname/authorAvatarUrl 等真实身份字段
@Injectable()
export class SquareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly treehole: TreeholeService,
    private readonly community: CommunityService,
    private readonly publication: PublicationPolicyService,
    private readonly job: JobService,
  ) {}

  /**
   * 广场混合流 union feed
   *
   * 合并表白墙公开帖（PostVo）与树洞个人匿名动态（AnonPostVo），
   * 按 createdAt desc 穿插排序。fetchSize = limit * 2 覆盖双源
   * 排序后的真实 limit。支持 base64url JSON cursor 分页。
   *
   * @param uid   用户真实 uid（access token 已鉴权，用于 Post 部分 liked 查询）
   * @param anonId 树洞匿名 id（x-anon-token 解析；缺失时匿名帖 liked 恒 false）
   * @param q     sort=recommend|latest, cursor, limit
   * @returns     FeedItemVo 混合列表 + cursor 分页信息
   *
   * 红线：anon_post kind 的 AnonPostVo 严禁回填真实身份字段
   */
  async feed(uid: string, anonId: string | null, q: SquareFeedQueryDto): Promise<SquareFeedResult> {
    // P0-29 分区筛选：单独走 group 数据口径，不复用 union 双源合并
    if (q.group) return this.feedByGroup(uid, q);
    const limit = q.limit ?? 20;
    const sort: SquareFeedSort = q.sort ?? 'recommend';
    const fetchSize = limit * 2;
    // 圈子作用域：缺省取用户当前圈子；未加入兜底默认圈子（读路径不抛 80014）
    const communityId = await this.community.resolveFeedCommunityId(uid, q.communityId);
    // 推广置顶仅首页（无 cursor）前置；翻页只走普通流，游标/hasMore 均按普通流计算
    const isFirstPage = !q.cursor;

    // 并行拉取双源普通流 + （首页）双源推广帖（不串行，提性能）
    const [posts, anonPosts, boostedPosts, boostedAnonPosts] = await Promise.all([
      this.fetchApprovedPosts(uid, sort, fetchSize, q.cursor, communityId),
      this.fetchApprovedAnonPosts(anonId, sort, fetchSize, q.cursor, communityId),
      isFirstPage ? this.fetchBoostedPosts(uid, limit, communityId) : Promise.resolve([]),
      isFirstPage ? this.fetchBoostedAnonPosts(anonId, limit, communityId) : Promise.resolve([]),
    ]);

    // 普通流：VO 映射 + 合并排序 + 分页切片
    const normal = this.mergeAndPaginate(
      posts.map((p) => ({ kind: 'post' as const, data: this.toPostVo(p) })),
      anonPosts.map((p) => ({ kind: 'anon_post' as const, data: this.toAnonPostVo(p, anonId) })),
      limit,
    );
    if (!isFirstPage) return normal;

    // 推广帖（双源）按 boostUntil desc 合并，前置到首页顶部；普通流已排除推广中，无重复
    const boostedItems: Array<{ kind: 'post'; data: PostVo } | { kind: 'anon_post'; data: AnonPostVo }> = [
      ...boostedPosts.map((p) => ({ kind: 'post' as const, data: this.toPostVo(p) })),
      ...boostedAnonPosts.map((p) => ({ kind: 'anon_post' as const, data: this.toAnonPostVo(p, anonId) })),
    ];
    boostedItems.sort((a, b) => {
      const byBoost = (b.data.boostUntil ?? '').localeCompare(a.data.boostUntil ?? '');
      if (byBoost !== 0) return byBoost;
      const byTime = (b.data.updatedAt ?? b.data.createdAt).localeCompare(a.data.updatedAt ?? a.data.createdAt); // CR-008
      return byTime !== 0 ? byTime : b.data.id.localeCompare(a.data.id);
    });
    return { list: [...boostedItems, ...normal.list], nextCursor: normal.nextCursor, hasMore: normal.hasMore };
  }

  /**
   * P0-29 分区筛选 feed（duoduo playground 版式）：
   * - zhaopin：JobService.listPosts 复用兼职列表可见性口径（PUBLISHED+未过期+当前圈可见，updatedAt desc），
   *   游标格式与兼职列表一致（前端原样回传）；
   * - tougao / qiuzhu / xianzhi：boardId 落在种子分区 bg_<group> 下已启用版块（含子版块聚合到分区）的
   *   表白墙 Post（APPROVED + PUBLIC + 未删除 + 圈子可见性过滤），updatedAt desc + id desc，
   *   沿用 union feed 的 base64url JSON 游标 {t, id}；分区不存在/停用返回空页。
   * 表白墙匿名帖（isAnonymous）按 PostVo 原口径透出，匿名开关过滤在前端（与全部流一致）。
   */
  private async feedByGroup(uid: string, q: SquareFeedQueryDto): Promise<SquareFeedResult> {
    if (!q.group) return { list: [], nextCursor: null, hasMore: false }; // 类型守卫（调用方已判空）
    const limit = q.limit ?? 20;
    const communityId = await this.community.resolveFeedCommunityId(uid, q.communityId);

    if (q.group === 'zhaopin') {
      // 招聘分区：复用兼职列表（可见性/排序/游标全同口径）
      const r = await this.job.listPosts(uid, { cursor: q.cursor, limit, communityId: q.communityId });
      return {
        list: r.list.map((data) => ({ kind: 'job_post' as const, data })),
        nextCursor: r.nextCursor,
        hasMore: r.hasMore,
      };
    }

    // 投稿 / 求助 / 闲置交易分区：种子分区固定 id bg_<group>；不存在或停用 → 空页
    const groupId = `bg_${q.group}`;
    const group = await this.prisma.boardGroup.findFirst({
      where: { id: groupId, status: BoardStatus.ENABLED },
      select: { id: true },
    });
    if (!group) return { list: [], nextCursor: null, hasMore: false };

    const cur = q.cursor ? this.decodeCursor(q.cursor) : null;
    const where: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      visibility: PostVisibility.PUBLIC,
      deletedAt: null,
      // 版块归属：分区下已启用版块（任意层级，子版块聚合到分区；停用版块不出现）
      board: { groupId, status: BoardStatus.ENABLED },
      AND: [
        this.publication.postVisibilityFilter(communityId),
        ...(cur
          ? [{
              OR: [
                { updatedAt: { lt: cur.createdAt } },
                { updatedAt: { equals: cur.createdAt }, id: { lt: cur.id } },
              ],
            }]
          : []),
      ],
    };
    const posts = await this.prisma.post.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        author: { select: { id: true, nickname: true, avatarUrl: true } },
        _count: { select: { comments: true } },
        postLikes: { where: { userId: uid }, select: { id: true }, take: 1 },
        board: { select: { id: true, name: true, groupId: true } },
        vote: { select: { id: true } }, // P0-31 帖子卡投票小标识
      },
    });
    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last
      ? this.encodeCursor((last.updatedAt ?? last.createdAt).toISOString(), last.id) // CR-008 排序键 = updatedAt
      : null;
    return {
      list: slice.map((p) => ({ kind: 'post' as const, data: this.toPostVo(p) })),
      nextCursor,
      hasMore,
    };
  }

  /**
   * 合并两个 FeedItemVo 列表（post/anon_post），按 createdAt desc（id 兜底避同时间戳错位），
   * 切片取前 limit 条并计算 nextCursor（base64url JSON 编码的 {t, id}）。
   */
  private mergeAndPaginate(
    postItems: FeedItemVo[],
    anonItems: FeedItemVo[],
    limit: number,
  ): SquareFeedResult {
    const merged: FeedItemVo[] = [...postItems, ...anonItems];
    merged.sort((a, b) => {
      const cmp = (b.data.updatedAt ?? b.data.createdAt).localeCompare(a.data.updatedAt ?? a.data.createdAt); // CR-008
      return cmp !== 0 ? cmp : b.data.id.localeCompare(a.data.id);
    });
    const slice = merged.slice(0, limit);
    const hasMore = merged.length > limit;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last ? this.encodeCursor(last.data.updatedAt ?? last.data.createdAt, last.data.id) : null; // CR-008
    return { list: slice, nextCursor, hasMore };
  }

  // ===== Post 部分查询（复用 confession.service 的查询模式）=====
  private async fetchApprovedPosts(
    uid: string,
    sort: SquareFeedSort,
    fetchSize: number,
    cursor: string | undefined,
    communityId: string,
  ) {
    const cur = cursor ? this.decodeCursor(cursor) : null;
    // 普通流排除推广中（boostUntil > now）。SQL 三值逻辑：NOT(NULL > now) = unknown 会漏 NULL 行，
    // 必须显式 OR 空值；cursor 条件走嵌套 AND 避免 OR 被拍平
    const boostInactive: Prisma.PostWhereInput = { OR: [{ boostUntil: null }, { boostUntil: { lte: new Date() } }] };
    const where: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      visibility: PostVisibility.PUBLIC,
      deletedAt: null,
      AND: cur
        ? [
            this.publication.postVisibilityFilter(communityId),
            boostInactive,
            {
              OR: [
                { updatedAt: { lt: cur.createdAt } },
                { updatedAt: { equals: cur.createdAt }, id: { lt: cur.id } },
              ],
            },
          ]
        : [this.publication.postVisibilityFilter(communityId), boostInactive],
    };
    const orderBy: Prisma.PostOrderByWithRelationInput[] =
      sort === 'recommend'
        ? [{ featured: 'desc' }, { pinned: 'desc' }, { likeCount: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }] // CR-008
        : [{ updatedAt: 'desc' }, { id: 'desc' }];
    return this.prisma.post.findMany({
      where,
      orderBy,
      take: fetchSize,
      include: {
        author: { select: { id: true, nickname: true, avatarUrl: true } },
        _count: { select: { comments: true } },
        postLikes: { where: { userId: uid }, select: { id: true }, take: 1 },
        board: { select: { id: true, name: true, groupId: true } },
        vote: { select: { id: true } }, // P0-31 帖子卡投票小标识
      },
    });
  }

  // ===== 推广帖查询（boostUntil > now，仅首页前置；两源对称）=====
  private async fetchBoostedPosts(uid: string, take: number, communityId: string) {
    return this.prisma.post.findMany({
      where: {
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
        boostUntil: { gt: new Date() },
        AND: [this.publication.postVisibilityFilter(communityId)],
      },
      orderBy: [{ boostUntil: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }], // CR-008
      take,
      include: {
        author: { select: { id: true, nickname: true, avatarUrl: true } },
        _count: { select: { comments: true } },
        postLikes: { where: { userId: uid }, select: { id: true }, take: 1 },
        board: { select: { id: true, name: true, groupId: true } },
        vote: { select: { id: true } }, // P0-31 帖子卡投票小标识
      },
    });
  }

  // ===== AnonymousPost 部分查询（复用 treehole.service.getBlockedPeerSet 屏蔽隔离）=====
  private async fetchApprovedAnonPosts(
    anonId: string | null,
    sort: SquareFeedSort,
    fetchSize: number,
    cursor: string | undefined,
    communityId: string,
  ) {
    const cur = cursor ? this.decodeCursor(cursor) : null;
    const baseWhere: Prisma.AnonymousPostWhereInput = {
      status: PostStatus.APPROVED,
      visibility: 'PUBLIC', // CR-007 公开流不含私密帖
      deletedAt: null,
    };
    // P0-16 屏蔽隔离延续到广场 union 列表（仅当有 anonId 时计算）
    if (anonId) {
      const blockedPeers = await this.treehole.getBlockedPeerSet(anonId);
      if (blockedPeers.size > 0) baseWhere.anonId = { notIn: [...blockedPeers] };
    }
    // 普通流排除推广中（boostUntil > now），同 Post 侧：显式 OR 空值 + 嵌套 AND
    const boostInactive: Prisma.AnonymousPostWhereInput = {
      OR: [{ boostUntil: null }, { boostUntil: { lte: new Date() } }],
    };
    baseWhere.AND = cur
      ? [
          this.publication.anonymousPostVisibilityFilter(communityId),
          boostInactive,
          {
            OR: [
              { updatedAt: { lt: cur.createdAt } },
              { updatedAt: { equals: cur.createdAt }, id: { lt: cur.id } },
            ],
          },
        ]
      : [this.publication.anonymousPostVisibilityFilter(communityId), boostInactive];
    const orderBy: Prisma.AnonymousPostOrderByWithRelationInput[] =
      sort === 'recommend'
        ? [{ likeCount: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }] // CR-008
        : [{ updatedAt: 'desc' }, { id: 'desc' }];
    return this.prisma.anonymousPost.findMany({
      where: baseWhere,
      orderBy,
      take: fetchSize,
      include: {
        _count: { select: { comments: true } },
        // anonId 缺失时匿名帖 liked 恒 false（不查 likes）
        ...(anonId ? { likes: { where: { anonId }, select: { id: true }, take: 1 } } : {}),
      },
    });
  }

  // 树洞推广帖查询：屏蔽隔离同样生效；红线——只读 boostUntil，不涉及任何真实 uid
  private async fetchBoostedAnonPosts(anonId: string | null, take: number, communityId: string) {
    const where: Prisma.AnonymousPostWhereInput = {
      status: PostStatus.APPROVED,
      visibility: 'PUBLIC', // CR-007 公开流不含私密帖
      deletedAt: null,
      boostUntil: { gt: new Date() },
      AND: [this.publication.anonymousPostVisibilityFilter(communityId)],
    };
    if (anonId) {
      const blockedPeers = await this.treehole.getBlockedPeerSet(anonId);
      if (blockedPeers.size > 0) where.anonId = { notIn: [...blockedPeers] };
    }
    return this.prisma.anonymousPost.findMany({
      where,
      orderBy: [{ boostUntil: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }], // CR-008
      take,
      include: {
        _count: { select: { comments: true } },
        // anonId 缺失时匿名帖 liked 恒 false（不查 likes）
        ...(anonId ? { likes: { where: { anonId }, select: { id: true }, take: 1 } } : {}),
      },
    });
  }

  // ===== 今日上头：近24h 浏览量 TopN（跨 表白墙帖 + 树洞帖，按圈子过滤）=====
  async todayHit(uid: string, anonId: string | null, q: SquareTodayHitQueryDto): Promise<SquareTodayHitResult> {
    const limit = Math.min(50, Math.max(1, q.limit ?? 10));
    const communityId = await this.community.resolveFeedCommunityId(uid, q.communityId);
    const rows = await this.community.getTodayHot(communityId, limit);
    if (rows.length === 0) return { list: [] };

    const postIds = rows.filter((r) => r.targetType === 'post').map((r) => r.targetId);
    const anonIds = rows.filter((r) => r.targetType === 'anon_post').map((r) => r.targetId);
    const [posts, anonPosts] = await Promise.all([
      postIds.length > 0
        ? this.prisma.post.findMany({
            where: { id: { in: postIds }, status: PostStatus.APPROVED, visibility: PostVisibility.PUBLIC, deletedAt: null },
            include: {
              author: { select: { id: true, nickname: true, avatarUrl: true } },
              _count: { select: { comments: true } },
              postLikes: { where: { userId: uid }, select: { id: true }, take: 1 },
              board: { select: { id: true, name: true, groupId: true } },
              vote: { select: { id: true } }, // P0-31 帖子卡投票小标识
            },
          })
        : Promise.resolve([]),
      anonIds.length > 0
        ? this.prisma.anonymousPost.findMany({
            where: { id: { in: anonIds }, status: PostStatus.APPROVED, visibility: 'PUBLIC', deletedAt: null },
            include: anonId
              ? { likes: { where: { anonId }, select: { id: true }, take: 1 } }
              : undefined,
          })
        : Promise.resolve([]),
    ]);
    const postById = new Map(posts.map((p) => [p.id, p]));
    const anonById = new Map(anonPosts.map((p) => [p.id, p]));
    const list: TodayHitItem[] = [];
    for (const r of rows) {
      if (r.targetType === 'post') {
        const p = postById.get(r.targetId);
        if (p) list.push({ kind: 'post', data: this.toPostVo(p), viewCount: r.viewCount });
      } else if (r.targetType === 'anon_post') {
        const a = anonById.get(r.targetId);
        if (a) list.push({ kind: 'anon_post', data: this.toAnonPostVo(a, anonId), viewCount: r.viewCount });
      }
    }
    return { list };
  }

  // ===== 广告位 Banner（当前圈子，sortOrder asc）=====
  async banners(uid: string, communityId?: string) {
    const cid = await this.community.resolveFeedCommunityId(uid, communityId);
    return this.community.listBanners(cid);
  }

  // ===== VO 映射 =====
  // 复用 confession.service.toPostVo 逻辑（避免改 confession 模块，回归风险）
  // P0-30：加 boardId/boardName/peizhenInfo 透出（陪诊映射器复用 confession/peizhen.ts，纯函数无 DI）
  private toPostVo(post: {
    id: string;
    circleId: string;
    authorId: string;
    content: string;
    images: string[];
    tags: string[];
    isAnonymous: boolean;
    anonName: string | null;
    videoUrl: string | null;
    videoCover: string | null;
    likeCount: number;
    shareCount?: number; // P14 分享次数（存量调用方可能未带字段）
    viewCount: number;
    publisherScope: PublicationScope;
    visibility: PostVisibility;
    pinned: boolean;
    featured: boolean;
    boostUntil: Date | null;
    publishAt: Date | null;
    allowComment?: boolean; // P3 开放评论（存量调用方可能未带字段，可选入参）
    createdAt: Date;
    updatedAt?: Date; // CR-008（存量调用方可能未带字段，可选入参）
    editedAt: Date | null;
    author: { nickname: string; avatarUrl: string | null };
    _count: { comments: number };
    postLikes: { id: string }[];
    boardId?: string | null; // P0-30（存量调用方可能未带字段，可选入参）
    board?: { id: string; name: string; groupId?: string | null } | null;
    tradeStatus?: 'ON_SALE' | 'SOLD' | null;
    peizhenInfo?: unknown;
    vote?: { id: string } | null; // P0-31（存量调用方可能未带字段，可选入参；仅取存在性）
  }): PostVo {
    const isAnonymous = post.isAnonymous;
    // 表白墙推广在广场 tab 生效（Post 已含 boostUntil，直接映射）
    const boostActive = post.boostUntil != null && post.boostUntil.getTime() > Date.now();
    return {
      id: post.id,
      circleId: post.circleId,
      authorId: isAnonymous ? '' : post.authorId,
      authorNickname: isAnonymous ? (post.anonName ?? '匿名用户') : post.author.nickname,
      authorAvatarUrl: isAnonymous ? null : post.author.avatarUrl,
      content: post.content,
      images: post.images,
      tags: post.tags,
      isAnonymous,
      videoUrl: post.videoUrl,
      videoCover: post.videoCover,
      likeCount: post.likeCount,
      shareCount: post.shareCount ?? 0,
      liked: post.postLikes.length > 0,
      commentCount: post._count.comments,
      viewCount: post.viewCount,
      platformPublished: post.publisherScope === PublicationScope.PLATFORM,
      visibility: post.visibility,
      pinned: post.pinned,
      featured: post.featured,
      boosted: boostActive,
      boostUntil: post.boostUntil ? post.boostUntil.toISOString() : null,
      publishAt: post.publishAt ? post.publishAt.toISOString() : null,
      allowComment: post.allowComment !== false, // P3 开放评论（存量默认 true）
      createdAt: post.createdAt.toISOString(),
      editedAt: post.editedAt ? post.editedAt.toISOString() : null,
      updatedAt: (post.updatedAt ?? post.createdAt).toISOString(), // CR-008 排序键透出
      boardId: post.boardId ?? null, // P0-30
      boardName: post.board?.name ?? null, // P0-30
      tradeStatus: post.tradeStatus ?? null,
      isTrade: post.board?.groupId === TRADE_GROUP_ID,
      peizhenInfo: toPeizhenInfoVo(post.peizhenInfo), // P0-30
      hasVote: !!post.vote, // P0-31 帖子卡投票小标识（列表仅存在性；完整数据详情接口另查）
      vote: null, // P0-31 完整投票数据仅详情接口返回
    };
  }

  // 复用 treehole.service.toVo 逻辑（匿名帖，严禁真实身份字段）
  private toAnonPostVo(
    p: {
      id: string;
      anonId: string;
      content: string;
      images: string[];
      videoUrl?: string | null; // P2-83 视频发布（存量行可能未带字段，可选入参）
      videoCover?: string | null;
      mood: string | null;
      locationCity?: string | null; // CR-006 发布地·市（存量行可能未带字段，可选入参）
      locationDistrict?: string | null; // CR-006 发布地·区
      likeCount: number;
      viewCount: number;
      allowComment?: boolean; // P24 开放评论（存量调用方可能未带字段，可选入参）
      publisherScope: PublicationScope;
      boostUntil: Date | null;
      createdAt: Date;
      updatedAt?: Date; // CR-008（存量调用方可能未带字段，可选入参）
      likes?: { id: string }[];
      _count?: { comments: number };
    },
    anonId: string | null,
  ): AnonPostVo {
    return {
      id: p.id,
      anonId: p.anonId,
      content: p.content,
      images: p.images,
      videoUrl: p.videoUrl ?? null,
      videoCover: p.videoCover ?? null,
      mood: p.mood,
      locationCity: p.locationCity ?? null,
      locationDistrict: p.locationDistrict ?? null,
      likeCount: p.likeCount,
      commentCount: p._count?.comments ?? 0,
      viewCount: p.viewCount,
      allowComment: p.allowComment !== false, // P25-W2 广场匿名卡透出开放评论（存量默认 true）
      platformPublished: p.publisherScope === PublicationScope.PLATFORM,
      // anonId 缺失时 liked 恒 false；有 anonId 时按 likes 关联判断
      liked: anonId ? (p.likes?.length ?? 0) > 0 : false,
      // 树洞推广在广场 union feed 生效（boostUntil 实时判断，懒过滤）
      boosted: p.boostUntil != null && p.boostUntil.getTime() > Date.now(),
      boostUntil: p.boostUntil ? p.boostUntil.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
      updatedAt: (p.updatedAt ?? p.createdAt).toISOString(), // CR-008 排序键透出
    };
  }

  // ===== cursor 编解码（base64url JSON，与 confession 模式一致但独立实现）=====
  private encodeCursor(createdAt: string, id: string): string {
    const payload = JSON.stringify({ t: createdAt, id });
    return Buffer.from(payload, 'utf8').toString('base64url');
  }

  private decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
    try {
      const raw = Buffer.from(cursor, 'base64url').toString('utf8');
      const parsed = JSON.parse(raw) as { t?: string; id?: string };
      if (!parsed.t || !parsed.id) return null;
      const createdAt = new Date(parsed.t);
      if (Number.isNaN(createdAt.getTime())) return null;
      return { createdAt, id: parsed.id };
    } catch {
      return null;
    }
  }
}
