import { request } from './request';

// P0-33 热榜（交互对照 reverse/out/duoduo/src/pages/classify 原版实现）：
// - /hot/ten      校内十大（近 7 天热度 Top 10）
// - /hot/boards   热门版块（活跃度 = 近 24h 新帖 + 近 24h 评论）
// - /hot/history  历史热帖（进入过校内十大前三的帖子按打标时间倒序分页；timestamp 为时间机器榜单快照秒级时间戳）

export interface HotPostItemVo {
  id: string;
  content: string;
  cover: string | null;
  /** P21-04 视频字段（角标用） */
  videoUrl: string | null;
  videoCover: string | null;
  isVideo: boolean;
  isAnonymous: boolean;
  authorId: string;
  authorNickname: string;
  authorAvatarUrl: string | null;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  rewardCount: number;
  heat: number;
  createdAt: string;
  boardId: string | null;
  boardName: string | null;
}

export interface HotHistoryItemVo extends HotPostItemVo {
  everTop3At: string;
}

export interface HotTenResult {
  list: HotPostItemVo[];
}

export interface HotBoardItemVo {
  id: string;
  name: string;
  /** P21-04 版块 logo 图 URL；为空时用版块名首字占位 */
  logo: string | null;
  groupId: string;
  groupName: string;
  postCount: number;
  recentPostCount: number;
  recentCommentCount: number;
  activityScore: number;
  lastPostId: string | null;
  lastPostContent: string | null;
  lastPostAt: string | null;
}

export interface HotBoardsResult {
  list: HotBoardItemVo[];
}

export interface HotHistoryResult {
  list: HotHistoryItemVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

/** 校内十大：近 7 天热度 Top 10（服务端计算热度并把进入前三的帖子打标进历史热帖） */
export function getHotTen(communityId?: string): Promise<HotTenResult> {
  const qs = communityId ? `?communityId=${encodeURIComponent(communityId)}` : '';
  return request<HotTenResult>({ url: `/hot/ten${qs}` });
}

/** 热门版块：按活跃度（近 24h 新帖 + 近 24h 评论）排序 Top N */
export function getHotBoards(limit = 10, communityId?: string): Promise<HotBoardsResult> {
  const qs = `?limit=${limit}${communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''}`;
  return request<HotBoardsResult>({ url: `/hot/boards${qs}` });
}

/**
 * 历史热帖（含时间机器）：
 * @param cursor 上一页 nextCursor（首页不传）
 * @param timestamp 时间机器快照（Unix 秒）；不传 = 近期默认历史热帖
 */
export function getHotHistory(
  cursor?: string,
  timestamp?: number,
  limit = 20,
  communityId?: string,
): Promise<HotHistoryResult> {
  let qs = `?limit=${limit}`;
  if (cursor) qs += `&cursor=${encodeURIComponent(cursor)}`;
  if (timestamp !== undefined) qs += `&timestamp=${timestamp}`;
  if (communityId) qs += `&communityId=${encodeURIComponent(communityId)}`;
  return request<HotHistoryResult>({ url: `/hot/history${qs}` });
}
