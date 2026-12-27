import { request } from './request';
import type { PostVo } from './confession';

// P0-28 版块体系（duoduo classify/board 数据源）：
// 分区/版块由服务端下发，前端不写死；帖子计数为当前圈子作用域。
// P0-29 版块帖子流：GET /board/:id/posts（含子版块聚合，游标分页）。

/** 分区列表项（GET /board/groups） */
export interface BoardGroupVo {
  id: string;
  name: string;
  intro: string | null;
  sortOrder: number;
  /** P17：分区下全部启用版块帖子总数（getBoardGroupBoards 返回） */
  postCount?: number;
}

/** 子版块项（第三级） */
export interface SubBoardVo {
  id: string;
  name: string;
  intro: string | null;
  postCount: number;
}

/** 版块项（第二级；postCount 已含子版块） */
export interface BoardVo {
  id: string;
  name: string;
  intro: string | null;
  postCount: number;
  children: SubBoardVo[];
}

/** 某分区下的版块列表（对应 duoduo getTopicsInGroup） */
export interface BoardGroupBoardsVo {
  group: BoardGroupVo;
  boards: BoardVo[];
}

/** 单个版块详情（版块页头部） */
export interface BoardDetailVo extends BoardVo {
  groupId: string;
  groupName: string;
  parentId: string | null;
  parentName: string | null;
  /** P17 关注（Favorite targetType=board_follow） */
  followed: boolean;
  userCount: number;
}

/** 分区列表（顶部分区切换条） */
export function listBoardGroups(): Promise<BoardGroupVo[]> {
  return request<BoardGroupVo[]>({ url: '/board/groups' });
}

/** P3 发帖器版块/话题选择页：全部分区 + 版块（含子版块，无帖子计数） */
export function listReleaseTopics(): Promise<BoardGroupBoardsVo[]> {
  return request<BoardGroupBoardsVo[]>({ url: '/board/topics' });
}

/**
 * 某分区下的版块列表（duoduo getTopicsInGroup 语义：分区信息 + 版块 + 介绍 + 子版块 + 当前圈子帖子数）
 * @param communityId 圈子作用域（缺省服务端取当前圈子）
 */
export function getBoardGroupBoards(groupId: string, communityId?: string): Promise<BoardGroupBoardsVo> {
  const qs = communityId ? `?communityId=${encodeURIComponent(communityId)}` : '';
  return request<BoardGroupBoardsVo>({ url: `/board/groups/${encodeURIComponent(groupId)}/boards${qs}` });
}

/** 单个版块详情（版块介绍弹窗 / 版块页头部） */
export function getBoardDetail(boardId: string, communityId?: string): Promise<BoardDetailVo> {
  const qs = communityId ? `?communityId=${encodeURIComponent(communityId)}` : '';
  return request<BoardDetailVo>({ url: `/board/${encodeURIComponent(boardId)}${qs}` });
}

/** 版块帖子流排序（服务端默认 hot） */
export type BoardPostsSort = 'hot' | 'latest';

/** 版块帖子流（P0-29：含子版块聚合，游标分页） */
export interface BoardPostsResult {
  list: PostVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

/** 版块帖子流查询参数 */
export interface ListBoardPostsOptions {
  /** 上一页 nextCursor（首页不传） */
  cursor?: string;
  /** 每页条数（服务端 clamp 1-50） */
  limit?: number;
  /** 圈子作用域（缺省服务端取当前圈子） */
  communityId?: string;
  /** 排序：hot（默认）| latest */
  sort?: BoardPostsSort;
  /** 子版块 ID；缺省 = 版块自身 + 全部启用子版块聚合，传值 = 仅该子版块 */
  childId?: string;
  /** P17 只看本校（默认 true；false = 全网） */
  onlyLocal?: boolean;
}

/**
 * 版块帖子流：该版块 + 启用子版块的表白墙帖（APPROVED/PUBLIC/未删除/当前圈作用域），
 * 游标分页（base64url JSON，与广场/表白墙同构）；支持排序与子版块过滤。
 */
export function listBoardPosts(
  boardId: string,
  options: ListBoardPostsOptions = {},
): Promise<BoardPostsResult> {
  const { cursor, limit = 20, communityId, sort = 'hot', childId, onlyLocal = true } = options;
  const qs = `?limit=${limit}&sort=${sort}&onlyLocal=${onlyLocal ? 'true' : 'false'}${
    cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
  }${childId ? `&childId=${encodeURIComponent(childId)}` : ''}${
    communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''
  }`;
  return request<BoardPostsResult>({ url: `/board/${encodeURIComponent(boardId)}/posts${qs}` });
}

/** P17 分区帖子流查询参数（blockGroupIndex：分区/版块/子版块聚合） */
export interface ListBoardGroupPostsOptions {
  cursor?: string;
  limit?: number;
  communityId?: string;
  /** 排序：latest（默认，对齐 blockGroupIndex）| hot */
  sort?: BoardPostsSort;
  /** 版块（话题）ID；缺省 = 分区下全部启用版块 */
  topicId?: string;
  /** 子版块（子话题）ID，须属于 topicId */
  subTopicId?: string;
  /** 只看本校（默认 true） */
  onlyLocal?: boolean;
}

/** P17 分区帖子流（GET /board/groups/:id/posts） */
export function listBoardGroupPosts(
  groupId: string,
  options: ListBoardGroupPostsOptions = {},
): Promise<BoardPostsResult> {
  const {
    cursor,
    limit = 20,
    communityId,
    sort = 'latest',
    topicId,
    subTopicId,
    onlyLocal = true,
  } = options;
  const qs = `?limit=${limit}&sort=${sort}&onlyLocal=${onlyLocal ? 'true' : 'false'}${
    cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
  }${topicId ? `&topicId=${encodeURIComponent(topicId)}` : ''}${
    subTopicId ? `&subTopicId=${encodeURIComponent(subTopicId)}` : ''
  }${communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''}`;
  return request<BoardPostsResult>({
    url: `/board/groups/${encodeURIComponent(groupId)}/posts${qs}`,
  });
}

/** P17 版块关注/取消关注 */
export function toggleBoardFollow(
  boardId: string,
): Promise<{ followed: boolean; userCount: number }> {
  return request<{ followed: boolean; userCount: number }>({
    url: `/board/${encodeURIComponent(boardId)}/follow`,
    method: 'POST',
  });
}

// ===== P24-10 版块贡献榜 / 媒体流 =====

/** 版块贡献榜条目（匿名聚合项 userId 为空串、anonymous=true，不泄露真实身份） */
export interface BoardLeaderboardItemVo {
  rank: number;
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  anonymous: boolean;
  postCount: number;
  commentCount: number;
  likeCount: number;
  score: number;
}

export interface BoardLeaderboardResult {
  boardId: string | null;
  boardName: string;
  days: number;
  since: string;
  list: BoardLeaderboardItemVo[];
  me: BoardLeaderboardItemVo | null;
}

/** 版块贡献榜（近 N 天发帖/评论/获赞聚合 Top 用户；boardId 缺省 = 全站启用版块） */
export function getBoardLeaderboard(options: {
  boardId?: string;
  days?: number;
  limit?: number;
  communityId?: string;
} = {}): Promise<BoardLeaderboardResult> {
  const { boardId, days = 7, limit = 20, communityId } = options;
  const qs = `?days=${days}&limit=${limit}${
    boardId ? `&boardId=${encodeURIComponent(boardId)}` : ''
  }${communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''}`;
  return request<BoardLeaderboardResult>({ url: `/board/leaderboard${qs}` });
}

/** 版块媒体流查询参数（仅 images/video 非空的帖子） */
export interface ListBoardMediaOptions {
  cursor?: string;
  limit?: number;
  communityId?: string;
  sort?: BoardPostsSort;
  /** 版块 ID；缺省 = 全站启用版块 */
  boardId?: string;
  onlyLocal?: boolean;
}

/** 版块媒体流（GET /board/media，hot/latest 游标分页） */
export function listBoardMedia(options: ListBoardMediaOptions = {}): Promise<BoardPostsResult> {
  const {
    cursor,
    limit = 20,
    communityId,
    sort = 'hot',
    boardId,
    onlyLocal = true,
  } = options;
  const qs = `?limit=${limit}&sort=${sort}&onlyLocal=${onlyLocal ? 'true' : 'false'}${
    cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
  }${boardId ? `&boardId=${encodeURIComponent(boardId)}` : ''}${
    communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''
  }`;
  return request<BoardPostsResult>({ url: `/board/media${qs}` });
}
