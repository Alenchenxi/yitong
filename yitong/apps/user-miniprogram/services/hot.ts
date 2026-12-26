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

// ===== P23-01 趋势榜单（话题 / 活动 / 圈子）=====
export interface HotTopicItemVo {
  id: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  postCount: number;
  recentPostCount: number;
  heat: number;
  pinned: boolean;
}

export interface HotTopicsResult {
  list: HotTopicItemVo[];
}

export interface HotActivityItemVo {
  id: string;
  title: string;
  coverImage: string | null;
  summary: string;
  format: string;
  status: string;
  scope: string;
  communityId: string | null;
  communityName: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  interestCount: number;
  approvedCount: number;
  heat: number;
  publishedAt: string | null;
  pinned: boolean;
}

export interface HotActivitiesResult {
  list: HotActivityItemVo[];
}

export interface HotCommunityItemVo {
  id: string;
  name: string;
  logo: string | null;
  category: string;
  description: string | null;
  memberCount: number;
  postCount: number;
  recentPostCount: number;
  activityScore: number;
  pinned: boolean;
}

export interface HotCommunitiesResult {
  list: HotCommunityItemVo[];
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

/** P23-01 热门话题：近 7 天帖子热度聚合 Top N（仅当前圈可见公开帖） */
export function getHotTopics(limit = 10, communityId?: string): Promise<HotTopicsResult> {
  const qs = `?limit=${limit}${communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''}`;
  return request<HotTopicsResult>({ url: `/hot/topics${qs}` });
}

/** P23-01 热门活动：感兴趣 + 报名 + 近期发布加权 Top N（当前圈可见公开有效活动） */
export function getHotActivities(limit = 10, communityId?: string): Promise<HotActivitiesResult> {
  const qs = `?limit=${limit}${communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''}`;
  return request<HotActivitiesResult>({ url: `/hot/activities${qs}` });
}

/** P23-01 热门圈子：公开圈子成员 / 近 7 天活跃 Top N */
export function getHotCommunities(limit = 10): Promise<HotCommunitiesResult> {
  return request<HotCommunitiesResult>({ url: `/hot/communities?limit=${limit}` });
}
