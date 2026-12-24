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

/** 单个版块详情（介绍弹窗用） */
export interface BoardDetailVo extends BoardVo {
  groupId: string;
  groupName: string;
  parentId: string | null;
  parentName: string | null;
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
}

/**
 * 版块帖子流：该版块 + 启用子版块的表白墙帖（APPROVED/PUBLIC/未删除/当前圈作用域），
 * 游标分页（base64url JSON，与广场/表白墙同构）；支持排序与子版块过滤。
 */
export function listBoardPosts(
  boardId: string,
  options: ListBoardPostsOptions = {},
): Promise<BoardPostsResult> {
  const { cursor, limit = 20, communityId, sort = 'hot', childId } = options;
  const qs = `?limit=${limit}&sort=${sort}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${
    childId ? `&childId=${encodeURIComponent(childId)}` : ''
  }${communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''}`;
  return request<BoardPostsResult>({ url: `/board/${encodeURIComponent(boardId)}/posts${qs}` });
}
