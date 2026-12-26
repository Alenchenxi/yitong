import { HttpStatus, Injectable } from '@nestjs/common';
import { BoardStatus, CommunityStatus, PostStatus, PostVisibility, Prisma, PublicationScope } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { CommunityService } from '../community/community.service';
import { toPeizhenInfoVo } from '../confession/peizhen';
import { TRADE_GROUP_ID } from '../confession/trade';
import type { PostVo } from '../confession/types';
import type {
  BoardDetailVo,
  BoardFollowResult,
  BoardGroupBoardsVo,
  BoardGroupPostsResult,
  BoardGroupVo,
  SubBoardVo,
  BoardVo,
  BoardPostsResult,
} from './types';
import type { BoardGroupPostsQueryDto, BoardPostsQueryDto, BoardPostsSort } from './dto';

// P17 版块关注：复用 Favorite 表（targetType='board_follow'），不新增 schema；
// FavoriteService 默认收藏列表已排除该类型，不会混入「我的收藏」。
const BOARD_FOLLOW_TARGET = 'board_follow';

// P0-28 版块体系用户侧读服务：
// - 分区/版块为全局数据（首版只有一个圈子），帖子计数按 Post.communityId 过滤；
// - 计数只统计已审核通过（APPROVED）、公开（PUBLIC）、未删除（deletedAt null）的帖子；
// - 父版块计数包含其子版块（duoduo 语义）。
// P0-29 版块帖子流：口径与计数一致（APPROVED+PUBLIC+未删除+当前圈 communityId），
// 支持 sort=hot|latest 与 childId 子版块过滤，base64url JSON 游标 {t, id, lc?, vc?}（与广场/表白墙同构）。
// 错误码：40020 分区不存在 / 40021 版块不存在（含子版块不存在或已停用）
@Injectable()
export class BoardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly community: CommunityService,
  ) {}

  /** 分区列表（仅启用，按 sortOrder） */
  async listGroups(): Promise<BoardGroupVo[]> {
    const groups = await this.prisma.boardGroup.findMany({
      where: { status: BoardStatus.ENABLED },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, intro: true, sortOrder: true },
    });
    return groups;
  }

  /**
   * P3 发帖器版块/话题选择页数据（duoduo pages/release/selectTopic 的 getTopics scene=release）：
   * 一次返回全部启用分区 + 各分区启用版块（含子版块，按 sortOrder 排序；发帖选择页不需要帖子计数）。
   */
  async listReleaseTopics(): Promise<BoardGroupBoardsVo[]> {
    const groups = await this.listGroups();
    const boards = await this.prisma.board.findMany({
      where: { status: BoardStatus.ENABLED, group: { status: BoardStatus.ENABLED } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, groupId: true, parentId: true, name: true, intro: true },
    });
    return groups.map((group) => {
      const list = boards.filter((b) => b.groupId === group.id);
      const byId = new Map(list.map((b) => [b.id, b]));
      const childrenOf = new Map<string, SubBoardVo[]>();
      const tops: BoardVo[] = [];
      for (const b of list) {
        const vo: SubBoardVo = { id: b.id, name: b.name, intro: b.intro, postCount: 0 };
        if (b.parentId && byId.has(b.parentId)) {
          const children = childrenOf.get(b.parentId) ?? [];
          children.push(vo);
          childrenOf.set(b.parentId, children);
        } else {
          tops.push({ id: vo.id, name: vo.name, intro: vo.intro, postCount: 0, children: [] });
        }
      }
      for (const top of tops) top.children = childrenOf.get(top.id) ?? [];
      return { group, boards: tops };
    });
  }

  /**
   * 某分区下的版块列表（duoduo getTopicsInGroup 语义）：
   * 分区信息 + 版块列表（含介绍、子版块、当前圈子帖子数；父版块计数含子版块）。
   */
  async getGroupBoards(
    groupId: string,
    uid: string,
    communityId?: string,
  ): Promise<BoardGroupBoardsVo> {
    const group = await this.prisma.boardGroup.findFirst({
      where: { id: groupId, status: BoardStatus.ENABLED },
      select: { id: true, name: true, intro: true, sortOrder: true },
    });
    if (!group) throw new BizException(40020, '分区不存在', HttpStatus.NOT_FOUND);

    const boards = await this.prisma.board.findMany({
      where: { groupId, status: BoardStatus.ENABLED },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, intro: true, parentId: true },
    });
    const counts = await this.postCountsByBoard(
      boards.map((b) => b.id),
      uid,
      communityId,
    );
    const byId = new Map(boards.map((b) => [b.id, b]));
    const childrenOf = new Map<string, SubBoardVo[]>();
    const tops: BoardVo[] = [];
    for (const b of boards) {
      const vo: SubBoardVo = {
        id: b.id,
        name: b.name,
        intro: b.intro,
        postCount: counts.get(b.id) ?? 0,
      };
      if (b.parentId && byId.has(b.parentId)) {
        const list = childrenOf.get(b.parentId) ?? [];
        list.push(vo);
        childrenOf.set(b.parentId, list);
      } else {
        // parentId 指向已停用/跨分区父版块的孤儿版块：按顶级展示，避免列表丢项
        tops.push({ id: vo.id, name: vo.name, intro: vo.intro, postCount: vo.postCount, children: [] });
      }
    }
    for (const top of tops) {
      top.children = childrenOf.get(top.id) ?? [];
      // 父版块计数包含子版块（duoduo 语义）
      for (const child of top.children) top.postCount += child.postCount;
    }
    // P17：分区帖子总数（分区下全部启用版块，含子版块；当前圈子口径）
    const groupPostCount = [...counts.values()].reduce((sum, n) => sum + n, 0);
    return { group: { ...group, postCount: groupPostCount }, boards: tops };
  }

  /** 单个版块详情（版块页头部；禁用版块按不存在处理） */
  async getBoardDetail(id: string, uid: string, communityId?: string): Promise<BoardDetailVo> {
    const board = await this.prisma.board.findFirst({
      where: { id, status: BoardStatus.ENABLED },
      include: { group: { select: { id: true, name: true } }, parent: { select: { id: true, name: true } } },
    });
    if (!board) throw new BizException(40021, '版块不存在', HttpStatus.NOT_FOUND);
    const [selfCount, children, userCount, followRow] = await Promise.all([
      this.countBoardPosts([board.id], uid, communityId),
      this.prisma.board.findMany({
        where: { parentId: board.id, status: BoardStatus.ENABLED },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, intro: true },
      }),
      this.prisma.favorite.count({
        where: { targetType: BOARD_FOLLOW_TARGET, targetId: board.id },
      }),
      this.prisma.favorite.findUnique({
        where: {
          userId_targetType_targetId: { userId: uid, targetType: BOARD_FOLLOW_TARGET, targetId: board.id },
        },
        select: { id: true },
      }),
    ]);
    const childCounts = await this.postCountsByBoard(
      children.map((c) => c.id),
      uid,
      communityId,
    );
    const childVos: SubBoardVo[] = children.map((c) => ({
      id: c.id,
      name: c.name,
      intro: c.intro,
      postCount: childCounts.get(c.id) ?? 0,
    }));
    // 父版块计数包含子版块
    const postCount = selfCount + childVos.reduce((sum, c) => sum + c.postCount, 0);
    return {
      id: board.id,
      name: board.name,
      intro: board.intro,
      postCount,
      children: childVos,
      groupId: board.group.id,
      groupName: board.group.name,
      parentId: board.parent?.id ?? null,
      parentName: board.parent?.name ?? null,
      followed: !!followRow,
      userCount,
    };
  }

  /** P17 版块关注/取消关注（复用 Favorite targetType=board_follow；幂等 toggle） */
  async toggleFollow(uid: string, boardId: string): Promise<BoardFollowResult> {
    const board = await this.prisma.board.findFirst({
      where: { id: boardId, status: BoardStatus.ENABLED },
      select: { id: true },
    });
    if (!board) throw new BizException(40021, '版块不存在', HttpStatus.NOT_FOUND);
    const existing = await this.prisma.favorite.findUnique({
      where: {
        userId_targetType_targetId: { userId: uid, targetType: BOARD_FOLLOW_TARGET, targetId: boardId },
      },
      select: { id: true },
    });
    let followed: boolean;
    if (existing) {
      try {
        await this.prisma.favorite.delete({ where: { id: existing.id } });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
      }
      followed = false;
    } else {
      try {
        await this.prisma.favorite.create({
          data: { userId: uid, targetType: BOARD_FOLLOW_TARGET, targetId: boardId },
        });
        followed = true;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        followed = true;
      }
    }
    const userCount = await this.prisma.favorite.count({
      where: { targetType: BOARD_FOLLOW_TARGET, targetId: boardId },
    });
    return { followed, userCount };
  }

  /**
   * P17 分区帖子流（GET /board/groups/:id/posts，blockGroupIndex 同构）：
   * 分区下全部启用版块（或指定版块 topicId + 其子版块 / 指定子版块 subTopicId）的公开帖；
   * 支持热门/最新（默认最新）、只看本校（onlyLocal 默认 true）与游标分页。
   */
  async listGroupPosts(
    groupId: string,
    uid: string,
    q: BoardGroupPostsQueryDto,
  ): Promise<BoardGroupPostsResult> {
    const limit = Math.min(50, Math.max(1, q.limit ?? 20));
    const sort = q.sort ?? 'latest';
    const group = await this.prisma.boardGroup.findFirst({
      where: { id: groupId, status: BoardStatus.ENABLED },
      select: { id: true },
    });
    if (!group) throw new BizException(40020, '分区不存在', HttpStatus.NOT_FOUND);

    const boards = await this.prisma.board.findMany({
      where: { groupId, status: BoardStatus.ENABLED },
      select: { id: true, parentId: true },
    });
    let boardIds: string[];
    if (q.topicId) {
      const topic = boards.find((b) => b.id === q.topicId);
      if (!topic) throw new BizException(40021, '版块不存在', HttpStatus.BAD_REQUEST);
      const children = boards.filter((b) => b.parentId === topic.id);
      if (q.subTopicId) {
        const sub = children.find((b) => b.id === q.subTopicId);
        if (!sub) throw new BizException(40021, '子版块不存在或已停用', HttpStatus.BAD_REQUEST);
        boardIds = [sub.id];
      } else {
        boardIds = [topic.id, ...children.map((c) => c.id)];
      }
    } else {
      if (q.subTopicId) throw new BizException(40021, '子版块不存在或已停用', HttpStatus.BAD_REQUEST);
      boardIds = boards.map((b) => b.id);
    }
    if (boardIds.length === 0) return { list: [], nextCursor: null, hasMore: false };
    const scope = q.onlyLocal === false ? undefined : await this.resolveScope(uid, q.communityId);
    return this.queryPosts(boardIds, uid, sort, q.cursor, limit, scope);
  }

  /** 批量统计一批版块的帖子数（当前圈子、APPROVED/PUBLIC/未删除） */
  private async postCountsByBoard(
    boardIds: string[],
    uid: string,
    communityId?: string,
  ): Promise<Map<string, number>> {
    if (boardIds.length === 0) return new Map();
    const scope = await this.resolveScope(uid, communityId);
    const rows = await this.prisma.post.groupBy({
      by: ['boardId'],
      where: {
        boardId: { in: boardIds },
        communityId: scope,
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
      },
      _count: { _all: true },
    });
    const map = new Map<string, number>();
    for (const row of rows) {
      if (row.boardId) map.set(row.boardId, row._count._all);
    }
    return map;
  }

  private async countBoardPosts(boardIds: string[], uid: string, communityId?: string): Promise<number> {
    if (boardIds.length === 0) return 0;
    const scope = await this.resolveScope(uid, communityId);
    return this.prisma.post.count({
      where: {
        boardId: { in: boardIds },
        communityId: scope,
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
      },
    });
  }

  /** 圈子作用域：显式传入即校验，否则用户当前圈子，兜底默认圈（读路径语义，与广场一致） */
  private async resolveScope(uid: string, communityId?: string): Promise<string> {
    return this.community.resolveFeedCommunityId(uid, communityId ?? null);
  }

  /**
   * 版块帖子流（GET /board/:id/posts）：
   * 该版块（或指定启用子版块 childId）+ 启用子版块的表白墙 Post（口径与版块计数一致：APPROVED + PUBLIC +
   * 未删除 + 当前圈 communityId）。
   * - sort 默认 hot：likeCount desc, viewCount desc, updatedAt desc, id desc（游标额外携带 lc/vc）；
   * - sort=latest：updatedAt desc, id desc（CR-008 排序键 = updatedAt，游标 {t, id} 与广场同构）；
   * base64url JSON 游标 {t, id, lc?, vc?}。禁用版块按不存在处理（40021）；
   * childId 不属于当前版块或未启用按业务错误处理（40021）。
   * 表白墙匿名帖（isAnonymous）沿用广场口径：PostVo 原样透出 isAnonymous/anonName，
   * 匿名开关过滤在前端做（与广场「全部」流一致）。
   */
  async listBoardPosts(id: string, uid: string, q: BoardPostsQueryDto): Promise<BoardPostsResult> {
    const limit = Math.min(50, Math.max(1, q.limit ?? 20));
    const sort = q.sort ?? 'hot';
    const board = await this.prisma.board.findFirst({
      where: { id, status: BoardStatus.ENABLED },
      select: { id: true },
    });
    if (!board) throw new BizException(40021, '版块不存在', HttpStatus.NOT_FOUND);

    // 子版块聚合：该版块下启用子版块（父版块计数含子版块的 duoduo 语义）
    const children = await this.prisma.board.findMany({
      where: { parentId: id, status: BoardStatus.ENABLED },
      select: { id: true },
    });
    let boardIds: string[];
    if (q.childId) {
      // 指定子版块：必须属于当前版块且启用，否则业务错误
      const target = children.find((c) => c.id === q.childId);
      if (!target) throw new BizException(40021, '子版块不存在或已停用', HttpStatus.BAD_REQUEST);
      boardIds = [target.id];
    } else {
      boardIds = [board.id, ...children.map((c) => c.id)];
    }

    const scope = q.onlyLocal === false ? undefined : await this.resolveScope(uid, q.communityId);
    return this.queryPosts(boardIds, uid, sort, q.cursor, limit, scope);
  }

  /** P17 版块/分区帖子流共用查询：scope 为 undefined 表示全网（不按圈子过滤） */
  private async queryPosts(
    boardIds: string[],
    uid: string,
    sort: BoardPostsSort,
    cursor: string | undefined,
    limit: number,
    scope: string | undefined,
  ): Promise<BoardPostsResult> {
    const cur = cursor ? this.decodeCursor(cursor) : null;
    const cursorWhere: Prisma.PostWhereInput[] = [];
    if (cur) {
      if (sort === 'hot') {
        // hot 游标需携带 lc/vc（旧 latest 游标缺字段时忽略游标回到首页，保持宽松语义）
        if (cur.likeCount !== undefined && cur.viewCount !== undefined) {
          cursorWhere.push({
            OR: [
              { likeCount: { lt: cur.likeCount } },
              { likeCount: cur.likeCount, viewCount: { lt: cur.viewCount } },
              { likeCount: cur.likeCount, viewCount: cur.viewCount, updatedAt: { lt: cur.createdAt } },
              { likeCount: cur.likeCount, viewCount: cur.viewCount, updatedAt: cur.createdAt, id: { lt: cur.id } },
            ],
          });
        }
      } else {
        cursorWhere.push({
          OR: [
            { updatedAt: { lt: cur.createdAt } },
            { updatedAt: { equals: cur.createdAt }, id: { lt: cur.id } },
          ],
        });
      }
    }
    const where: Prisma.PostWhereInput = {
      boardId: { in: boardIds },
      ...(scope
        ? { communityId: scope }
        : { community: { is: { status: CommunityStatus.ACTIVE, deletedAt: null } } }),
      status: PostStatus.APPROVED,
      visibility: PostVisibility.PUBLIC,
      deletedAt: null,
      AND: cursorWhere,
    };
    const orderBy: Prisma.PostOrderByWithRelationInput[] =
      sort === 'hot'
        ? [{ likeCount: 'desc' }, { viewCount: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }]
        : [{ updatedAt: 'desc' }, { id: 'desc' }];
    const posts = await this.prisma.post.findMany({
      where,
      orderBy,
      take: limit + 1,
      include: {
        author: { select: { id: true, nickname: true, avatarUrl: true } },
        _count: { select: { comments: true } },
        postLikes: { where: { userId: uid }, select: { id: true }, take: 1 },
        board: { select: { id: true, name: true, groupId: true } }, // P0-30 帖子卡版块名标签 + P22 W2 判闲置分区
        vote: { select: { id: true } }, // P0-31 帖子卡投票小标识
      },
    });
    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last
      ? sort === 'hot'
        ? this.encodeCursor(last.updatedAt, last.id, { lc: last.likeCount, vc: last.viewCount })
        : this.encodeCursor(last.updatedAt, last.id)
      : null;
    return { list: slice.map((p) => this.toPostVo(p)), nextCursor, hasMore };
  }

  // ===== VO 映射 =====
  // 复用 confession.service.toPostVo 逻辑（与 square.service 同一复制模式，避免改 confession 模块）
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
    updatedAt?: Date;
    editedAt: Date | null;
    author: { nickname: string; avatarUrl: string | null };
    _count: { comments: number };
    postLikes: { id: string }[];
    boardId?: string | null; // P0-30
    board?: { id: string; name: string; groupId?: string } | null;
    peizhenInfo?: unknown;
    tradeStatus?: 'ON_SALE' | 'SOLD' | null; // P22 W2 闲置交易状态
    vote?: { id: string } | null; // P0-31（仅取存在性，帖子卡投票小标识）
  }): PostVo {
    const isAnonymous = post.isAnonymous;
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
      updatedAt: (post.updatedAt ?? post.createdAt).toISOString(),
      boardId: post.boardId ?? null, // P0-30
      boardName: post.board?.name ?? null, // P0-30
      peizhenInfo: toPeizhenInfoVo(post.peizhenInfo), // P0-30
      tradeStatus: post.tradeStatus ?? null, // P22 W2 闲置交易状态
      isTrade: post.board?.groupId === TRADE_GROUP_ID, // P22 W2 版块归属闲置交易分区
      hasVote: !!post.vote, // P0-31 帖子卡投票小标识（列表仅存在性；完整数据详情接口另查）
      vote: null, // P0-31 完整投票数据仅详情接口返回
    };
  }

  // ===== cursor 编解码（base64url JSON {t, id, lc?, vc?}，与广场/表白墙模式一致）=====
  private encodeCursor(t: Date, id: string, extra?: { lc?: number; vc?: number }): string {
    const payload: Record<string, unknown> = { t: t.toISOString(), id };
    if (extra?.lc !== undefined) payload.lc = extra.lc;
    if (extra?.vc !== undefined) payload.vc = extra.vc;
    return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  }

  private decodeCursor(cursor: string): {
    createdAt: Date;
    id: string;
    likeCount?: number;
    viewCount?: number;
  } | null {
    try {
      const raw = Buffer.from(cursor, 'base64url').toString('utf8');
      const parsed = JSON.parse(raw) as { t?: string; id?: string; lc?: unknown; vc?: unknown };
      if (!parsed.t || !parsed.id) return null;
      const createdAt = new Date(parsed.t);
      if (Number.isNaN(createdAt.getTime())) return null;
      const likeCount = typeof parsed.lc === 'number' && Number.isFinite(parsed.lc) ? parsed.lc : undefined;
      const viewCount = typeof parsed.vc === 'number' && Number.isFinite(parsed.vc) ? parsed.vc : undefined;
      return { createdAt, id: parsed.id, likeCount, viewCount };
    } catch {
      return null;
    }
  }
}
