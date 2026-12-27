import { request } from './request';

// P11 社团 + 社团活动 API（对齐逆向 packagesA/society）

export interface SocietyVo {
  id: string;
  communityId: string;
  name: string;
  abbr: string | null;
  logo: string;
  coverImage: string | null;
  slogan: string | null;
  intro: string | null;
  category: string;
  popularity: number;
  followerCount: number;
  postCount: number;
  level: number; // -1 未关注；0/1/2 已关注提醒级别
  canManage: boolean;
  loginCode: string | null;
  createdAt: string;
}

export interface SocietyLeaderboardItemVo {
  id: string;
  name: string;
  logo: string;
  score: number;
  popularity: number;
  followerCount: number;
}

export interface SocietyTagVo {
  id: string;
  name: string;
}

export interface SocietyPostVo {
  id: string;
  content: string;
  images: string[];
  createdAt: string;
  likeCount: number;
  hateCount: number; // P27 踩/反对计数
  commentCount: number;
  // P26-W3 流水页互动态（复用帖子点赞 / 人品赞赏）
  liked: boolean;
  hated: boolean; // P27 当前用户是否已踩/反对
  admireCount: number;
  admireTotal: number;
  admired: boolean;
  isAuthor: boolean;
  authorId: string | null; // 匿名帖为 null
  authorNickname: string | null; // 匿名帖为 null
  authorAvatarUrl: string | null;
  boardName: string | null;
}

export interface SocietyActivityVo {
  id: string;
  societyId: string | null;
  societyName: string | null;
  title: string;
  coverImage: string;
  summary: string;
  format: 'OFFLINE' | 'ONLINE' | 'HYBRID';
  startTime: string | null;
  endTime: string | null;
  status: string;
  approvedCount: number;
}

export interface SocietyPostListVo {
  list: SocietyPostVo[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

// P24-05 管理列表（adminLife）：在社团 VO 上附加成员数
export interface ManagedSocietyVo extends SocietyVo {
  memberCount: number;
}

// P24-05 社团流水（blockStream）：同社团帖子 VO + 游标分页
export interface SocietyStreamResultVo {
  list: SocietyPostVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface SaveSocietyPayload {
  name: string;
  abbr?: string;
  logo: string;
  coverImage?: string;
  slogan?: string;
  intro?: string;
  category?: string;
  popularity?: number;
  loginCode?: string;
  communityId?: string;
}

export function getSocietyList(params?: {
  category?: string;
  keyword?: string;
  onlyTracked?: boolean;
  communityId?: string;
  limit?: number;
}): Promise<{ list: SocietyVo[] }> {
  const query: string[] = [];
  if (params?.category && params.category !== 'all') query.push(`category=${encodeURIComponent(params.category)}`);
  if (params?.keyword) query.push(`keyword=${encodeURIComponent(params.keyword)}`);
  if (params?.onlyTracked) query.push('onlyTracked=1');
  if (params?.communityId) query.push(`communityId=${encodeURIComponent(params.communityId)}`);
  if (params?.limit) query.push(`limit=${params.limit}`);
  return request<{ list: SocietyVo[] }>({ url: `/societies${query.length ? `?${query.join('&')}` : ''}` });
}

export function getTrackedSocieties(): Promise<{ list: SocietyVo[] }> {
  return request<{ list: SocietyVo[] }>({ url: '/societies/tracked' });
}

export function getSocietyTags(): Promise<{ list: SocietyTagVo[] }> {
  return request<{ list: SocietyTagVo[] }>({ url: '/societies/tags' });
}

export function getSocietyLeaderboard(type: 'hot' | 'track', limit = 9): Promise<{ list: SocietyLeaderboardItemVo[] }> {
  return request<{ list: SocietyLeaderboardItemVo[] }>({
    url: `/societies/leaderboard?type=${type}&limit=${limit}`,
  });
}

export function getRandomSocieties(limit = 3): Promise<{ list: SocietyVo[] }> {
  return request<{ list: SocietyVo[] }>({ url: `/societies/random?limit=${limit}` });
}

export function getSocietyDetail(id: string): Promise<SocietyVo> {
  return request<SocietyVo>({ url: `/societies/${encodeURIComponent(id)}` });
}

export function trackSociety(
  id: string,
  op: 'track' | 'untrack',
  level?: number,
): Promise<{ level: number; followerCount: number; tracked: boolean }> {
  return request<{ level: number; followerCount: number; tracked: boolean }>({
    url: `/societies/${encodeURIComponent(id)}/track`,
    method: 'POST',
    data: level === undefined ? { op } : { op, level },
  });
}

export function getSocietyPosts(
  id: string,
  params?: { type?: 'timeline' | 'photo'; sort?: 'hot' | 'time'; page?: number; pageSize?: number },
): Promise<SocietyPostListVo> {
  const query: string[] = [];
  if (params?.type) query.push(`type=${params.type}`);
  if (params?.sort) query.push(`sort=${params.sort}`);
  if (params?.page) query.push(`page=${params.page}`);
  if (params?.pageSize) query.push(`pageSize=${params.pageSize}`);
  return request<SocietyPostListVo>({
    url: `/societies/${encodeURIComponent(id)}/posts${query.length ? `?${query.join('&')}` : ''}`,
  });
}

export function createSociety(payload: SaveSocietyPayload): Promise<SocietyVo> {
  return request<SocietyVo>({ url: '/societies', method: 'POST', data: { ...payload } });
}

export function updateSociety(id: string, payload: Partial<SaveSocietyPayload>): Promise<SocietyVo> {
  return request<SocietyVo>({ url: `/societies/${encodeURIComponent(id)}`, method: 'PUT', data: { ...payload } });
}

export function removeSociety(id: string): Promise<{ disabled: boolean }> {
  return request<{ disabled: boolean }>({ url: `/societies/${encodeURIComponent(id)}`, method: 'DELETE' });
}

export function getSocietyLoginList(code?: string): Promise<{ list: SocietyVo[] }> {
  const q = code ? `?code=${encodeURIComponent(code)}` : '';
  return request<{ list: SocietyVo[] }>({ url: `/societies/login-list${q}` });
}

export function loginSociety(id: string, code?: string): Promise<{ society: SocietyVo; role: 'ADMIN' }> {
  return request<{ society: SocietyVo; role: 'ADMIN' }>({
    url: `/societies/${encodeURIComponent(id)}/login`,
    method: 'POST',
    data: code ? { code } : {},
  });
}

export function getSocietyActivities(id: string): Promise<{ list: SocietyActivityVo[] }> {
  return request<{ list: SocietyActivityVo[] }>({ url: `/societies/${encodeURIComponent(id)}/activities` });
}

// P24-05 adminLife：我管理的社团（平台管理员/圈子管理员/社团后台 ADMIN），含成员数与帖子数
export function getManagedSocieties(communityId?: string): Promise<{ list: ManagedSocietyVo[] }> {
  const q = communityId ? `?communityId=${encodeURIComponent(communityId)}` : '';
  return request<{ list: ManagedSocietyVo[] }>({ url: `/societies/managed${q}` });
}

// P24-05 社团流水（blockStream）：sort=hot|time + cursor 分页
export function getSocietyStream(
  id: string,
  params?: { sort?: 'hot' | 'time'; cursor?: string | null; limit?: number },
): Promise<SocietyStreamResultVo> {
  const query: string[] = [];
  if (params?.sort) query.push(`sort=${params.sort}`);
  if (params?.cursor) query.push(`cursor=${encodeURIComponent(params.cursor)}`);
  if (params?.limit) query.push(`limit=${params.limit}`);
  return request<SocietyStreamResultVo>({
    url: `/societies/${encodeURIComponent(id)}/stream${query.length ? `?${query.join('&')}` : ''}`,
  });
}

export function getSocietyActivityFeed(societyId?: string): Promise<{ list: SocietyActivityVo[] }> {
  const q = societyId ? `?societyId=${encodeURIComponent(societyId)}` : '';
  return request<{ list: SocietyActivityVo[] }>({ url: `/societies/activity-feed${q}` });
}

// 社团后台登录态（本地持久化：当前登录的社团 id）
const SOCIETY_ADMIN_KEY = 'yt_society_admin';

export interface SocietyAdminSession {
  societyId: string;
  societyName: string;
}

export function getSocietyAdminSession(): SocietyAdminSession | null {
  try {
    const raw = wx.getStorageSync(SOCIETY_ADMIN_KEY) as SocietyAdminSession | '';
    return raw && raw.societyId ? raw : null;
  } catch {
    return null;
  }
}

export function setSocietyAdminSession(session: SocietyAdminSession | null): void {
  try {
    if (session) wx.setStorageSync(SOCIETY_ADMIN_KEY, session);
    else wx.removeStorageSync(SOCIETY_ADMIN_KEY);
  } catch {
    /* ignore */
  }
}
