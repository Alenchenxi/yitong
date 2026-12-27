import { request } from './request';
import { persistAnonToken } from '../utils/auth';
import { handleResponseAuth } from './auth-error';
import { toReportPayload, type ReportReasonPayload } from './report';

// 树洞匿名接口：用 anonToken 鉴权（独立于 user access token）

export interface AnonPostVo {
  id: string;
  anonId: string;
  content: string;
  images: string[];
  videoUrl: string | null; // P2-83 视频发布（与图片互斥）
  videoCover: string | null;
  mood: string | null; // P0-13 情绪分类
  locationCity: string | null; // CR-006 发布地·市（纯展示文本，服务端从选点地址解析；不存坐标）
  locationDistrict: string | null; // CR-006 发布地·区（地址无区县命中时 null）
  visibility: 'PUBLIC' | 'PRIVATE'; // CR-007 公开/私密（私密仅作者可见）
  allowComment?: boolean; // P24 开放评论（false=作者关闭评论；缺省按 true 兼容）
  status?: 'PENDING' | 'APPROVED' | 'REJECTED'; // P23-06 审核状态（异步图片审核中=PENDING，仅作者可见）
  editedAt: string | null; // CR-007 最后编辑时间 ISO
  likeCount: number;
  liked: boolean;
  commentCount: number; // 评论数（动态 _count）
  viewCount: number; // 累计浏览数（PV），详情接口 fire-and-forget 自增
  boosted: boolean; // 内容推广：付费置顶曝光中
  boostUntil: string | null; // 推广到期时间 ISO
  createdAt: string;
  updatedAt?: string; // CR-008 排序用更新时间（编辑时刷新；列表排序键）
  platformPublished: boolean;
}

// 树洞评论 VO（匿名，区分楼主；0 真实 uid / P24-10 二级回复 + 图片 + 软删占位）
export interface AnonCommentVo {
  id: string;
  postId: string;
  authorAnonId: string; // 评论者匿名 id（0 真实 uid）
  content: string;
  images: string[]; // P24-10 评论图片（软删后为空数组）
  likeCount: number;
  liked: boolean;
  isLZ: boolean; // 楼主标记：authorAnonId === post.anonId
  parentId: string | null; // P24-10 所属顶层评论 id；null=顶层
  replyToAnonId: string | null; // P24-10 被回复匿名对象 anonId（0 真实 uid）
  replyToNickname: string | null; // P24-10 被回复匿名昵称
  deleted: boolean; // P24-10 软删占位
  replies: AnonCommentVo[]; // P24-10 顶层评论预览回复（最多 3 条，时间正序）
  replyCount: number; // P24-10 顶层评论回复总数
  createdAt: string;
  admireCount: number; // P26 评论赞赏人数（软删恒 0）
  admireTotal: number; // P26 评论累计校园豆（软删恒 0）
  admired: boolean; // P26 当前匿名态是否已赞赏该评论
}

export type AnonCommentSort = 'hot' | 'latest' | 'time_asc' | 'time_desc';

// 本地分页结果（与后端 PageResult<T> 对齐）
export interface PageResult<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AnonTokenResp {
  anonId: string;
  anonToken: string;
  nickname: string;
}

export interface ImCredential {
  loginUserId: string;
  loginToken: string;
  wsUrl: string;
}

export interface MatchResp {
  matchId?: string;
  peerAnonId?: string;
  imCredential?: ImCredential;
  waiting: boolean;
  matchKind?: 'RANDOM' | 'DIRECT';
  matchScore?: number;   // P1-15 规则匹配度 0-100
  matchedTags?: string[]; // P1-15 命中标签
  peerTags?: string[];    // P1-15 peer 展示标签
  expireAt?: string | null; // P1-17 过期时间 ISO
  // P0-27 握手收敛（仅树洞作者直聊 startAnonAuthorChat 返回）：
  // 'chat'=已有会话可直聊；'pending'=已发申请待对方回复；'passed'=本次触发互同意可直聊；
  // 'none'=view 意图且无匹配（仅打开历史，不产生申请）
  status?: 'chat' | 'pending' | 'passed' | 'none';
  duplicated?: boolean; // pending 时是否此前已申请过（幂等重入，不重投）
}

export interface AnonAuthorVo {
  anonId: string;
  nickname: string;
  avatar: string | null;
  personalityTags: string[];
  interestTags: string[];
  moodState: string | null;
  postCount: number;
  isSelf: boolean;
  following: boolean;
  followerCount: number;
  followingCount: number;
}

export interface AnonFollowItem {
  anonId: string;
  nickname: string;
  avatar: string | null;
  followedAt: string;
}

export interface AnonFollowListResult {
  list: AnonFollowItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PartyResp {
  roomId: string;
  imCredential: ImCredential;
}

export interface AnonMessageVo {
  id: string;
  fromId: string;
  toId: string;
  content: string;
  type: string; // P0-14 text / image；P1-18 + voice；P8 握手系统消息（对应用户端 TYPE=3，后端落库 type=3）
  duration: number | null; // P1-18 语音时长（秒），仅 type=voice
  deleted: boolean; // 是否已撤回（服务端 deletedAt 标记）
  createdAt: string;
}

let anonToken = '';
let anonId = '';

interface AppLike {
  globalData: { apiBase: string; anonToken?: string };
}

export function hasAnonToken() {
  // CR-001: 优先从 globalData 读（持久化恢复），fallback 模块级变量
  const app = getApp<AppLike>();
  return !!(app.globalData.anonToken || anonToken);
}
export function getAnonId() {
  const app = getApp<{ globalData: { anonId?: string } }>();
  return app.globalData.anonId || anonId;
}
export function clearAnonToken() {
  anonToken = '';
  anonId = '';
  const app = getApp<{ globalData: { anonToken?: string; anonId?: string } }>();
  if (app.globalData.anonToken !== undefined) app.globalData.anonToken = '';
  if (app.globalData.anonId !== undefined) app.globalData.anonId = '';
}

// 换匿名 token（用 user access token 调）
export function getAnonymousToken(): Promise<AnonTokenResp> {
  return new Promise((resolve, reject) => {
    const app = getApp<AppLike>();
    const requestToken = (getApp() as any).globalData.token;
    wx.request({
      url: `${app.globalData.apiBase}/treehole/anonymous-token`,
      method: 'POST',
      header: { 'Content-Type': 'application/json', Authorization: `Bearer ${(getApp() as any).globalData.token}` },
      success: (r) => {
        const b = r.data as { code: number; data?: AnonTokenResp; message?: string };
        if (b.code === 0 && b.data) {
          anonToken = b.data.anonToken;
          anonId = b.data.anonId;
          // CR-001: 持久化到 globalData + storage（广场混合流双 token 共用）
          try { persistAnonToken(getApp(), b.data.anonToken, b.data.anonId); } catch { /* 非关键 */ }
          resolve(b.data);
        } else {
          wx.showToast({ title: b.message ?? '匿名态获取失败', icon: 'none' });
          handleResponseAuth(b, requestToken);
          reject(new Error(b.message ?? 'fail'));
        }
      },
      fail: () => {
        wx.showToast({ title: '网络异常', icon: 'none' });
        reject(new Error('network'));
      },
    });
  });
}

export function anonRequest<T>(opts: { url: string; method: 'GET' | 'POST' | 'PUT' | 'DELETE'; data?: unknown }): Promise<T> {
  return new Promise((resolve, reject) => {
    const app = getApp<AppLike>();
    const requestAnonToken = app.globalData.anonToken || anonToken;
    wx.request({
      url: `${app.globalData.apiBase}${opts.url}`,
      method: opts.method,
      data: opts.data as WechatMiniprogram.IAnyObject | undefined,
      header: { 'Content-Type': 'application/json', Authorization: `Bearer ${requestAnonToken}` },
      success: (r) => {
        const b = r.data as { code: number; data?: T; message?: string };
        if (b.code === 0 && b.data !== undefined) {
          resolve(b.data as T);
        } else {
          wx.showToast({ title: b.message ?? '请求失败', icon: 'none' });
          reject(new Error(b.message ?? 'fail'));
        }
      },
      fail: () => {
        wx.showToast({ title: '网络异常', icon: 'none' });
        reject(new Error('network'));
      },
    });
  });
}

export function listPosts(
  cursor?: string,
  sort?: 'latest' | 'recommend',
  mood?: string,
  communityId?: string,
  keyword?: string,
): Promise<{ list: AnonPostVo[]; nextCursor: string | null; hasMore: boolean }> {
  const params = ['limit=20'];
  if (cursor) params.push(`cursor=${encodeURIComponent(cursor)}`);
  if (sort) params.push(`sort=${sort}`);
  if (mood) params.push(`mood=${encodeURIComponent(mood)}`);
  if (communityId) params.push(`communityId=${encodeURIComponent(communityId)}`);
  if (keyword) params.push(`keyword=${encodeURIComponent(keyword)}`);
  return anonRequest({ url: `/treehole/posts?${params.join('&')}`, method: 'GET' });
}

export function getPost(id: string): Promise<AnonPostVo> {
  return anonRequest({ url: `/treehole/posts/${id}`, method: 'GET' });
}

export function getAnonAuthor(targetAnonId: string): Promise<AnonAuthorVo> {
  return anonRequest({ url: `/treehole/authors/${encodeURIComponent(targetAnonId)}`, method: 'GET' });
}

export function toggleAnonAuthorFollow(
  targetAnonId: string,
): Promise<{ following: boolean; followerCount: number }> {
  return anonRequest({
    url: `/treehole/authors/${encodeURIComponent(targetAnonId)}/follow`,
    method: 'POST',
  });
}

export function listAnonFollowing(page = 1, pageSize = 30): Promise<AnonFollowListResult> {
  return anonRequest({
    url: `/treehole/authors/me/following?page=${page}&pageSize=${pageSize}`,
    method: 'GET',
  });
}

export function listAnonAuthorPosts(
  targetAnonId: string,
  cursor?: string,
): Promise<{ list: AnonPostVo[]; nextCursor: string | null; hasMore: boolean }> {
  const qs = cursor ? `?limit=20&cursor=${encodeURIComponent(cursor)}` : '?limit=20';
  return anonRequest({
    url: `/treehole/authors/${encodeURIComponent(targetAnonId)}/posts${qs}`,
    method: 'GET',
  });
}

// P8 直聊入口意图：view=只查 ACTIVE 匹配（打开会话/看历史，不产生握手副作用）；apply=发起私聊申请
export type AnonDirectChatIntent = 'view' | 'apply';
export function startAnonAuthorChat(
  targetAnonId: string,
  intent: AnonDirectChatIntent = 'apply',
): Promise<MatchResp> {
  return anonRequest({
    url: `/treehole/authors/${encodeURIComponent(targetAnonId)}/chat`,
    method: 'POST',
    data: { intent },
  });
}

export function createPost(data: {
  content: string;
  images?: string[];
  mood?: string;
  videoUrl?: string; // P2-83 与图片互斥（服务端强校验）
  videoCover?: string;
  locationAddress?: string; // CR-006 发布地：选点地址文本（服务端解析市/区）
  visibility?: 'PUBLIC' | 'PRIVATE'; // CR-007 公开/私密（私密仅作者可见）
  allowComment?: boolean; // P24 开放评论（默认 true）
}): Promise<AnonPostVo> {
  return anonRequest({ url: '/treehole/posts', method: 'POST', data });
}

// CR-007 编辑树洞帖（仅作者；anonToken 鉴权；全量提交，未传 locationAddress 保持原值）
export function updateAnonPost(
  id: string,
  data: {
    content: string;
    images?: string[];
    mood?: string;
    videoUrl?: string;
    videoCover?: string;
    locationAddress?: string;
    visibility?: 'PUBLIC' | 'PRIVATE';
    allowComment?: boolean; // P24 开放评论
  },
): Promise<AnonPostVo> {
  return anonRequest({ url: `/treehole/posts/${encodeURIComponent(id)}`, method: 'PUT', data });
}

// CR-007 删除树洞帖（仅作者软删）
export function deleteAnonPost(id: string): Promise<{ deleted: boolean }> {
  return anonRequest({ url: `/treehole/posts/${encodeURIComponent(id)}`, method: 'DELETE' });
}

export function matchAnon(): Promise<MatchResp> {
  return anonRequest({ url: '/treehole/match', method: 'POST' });
}

// P1-16 匹配历史
export interface MatchHistoryItem {
  id: string;
  kind: 'RANDOM' | 'DIRECT';
  peerAnonId: string;
  peerNickname: string;
  peerAvatar: string | null;
  peerTags: string[];
  matchScore: number;
  matchedTags: string[];
  status: string;
  expireAt: string | null; // P1-17
  createdAt: string;
}
export interface MatchHistoryResult {
  list: MatchHistoryItem[];
  total: number;
  page: number;
  pageSize: number;
}

export function listAnonMatches(page = 1, pageSize = 20): Promise<MatchHistoryResult> {
  return anonRequest({ url: `/treehole/matches?page=${page}&pageSize=${pageSize}`, method: 'GET' });
}

export function resumeAnonMatch(matchId: string): Promise<MatchResp> {
  return anonRequest({ url: `/treehole/matches/${encodeURIComponent(matchId)}/resume`, method: 'GET' });
}

// P1-16 跳过/不喜欢当前匹配 + 重新匹配
export function skipAnonMatch(matchId: string): Promise<MatchResp> {
  return anonRequest({ url: `/treehole/matches/${matchId}/skip`, method: 'POST' });
}

export function toggleAnonPostLike(postId: string): Promise<{ liked: boolean; likeCount: number }> {
  return anonRequest({ url: `/treehole/posts/${postId}/like`, method: 'POST' });
}

// P24 匿名帖校园豆赞赏（anonToken 鉴权；名单仅匿名昵称/头像，0 真实 uid）
export interface AnonPostAdmirerVo {
  nickname: string;
  avatar: string | null;
  amount: number;
  isMe: boolean;
  createdAt: string;
}

export interface AnonPostAdmireInfoVo {
  postId: string;
  count: number;
  total: number;
  admired: boolean;
  list: AnonPostAdmirerVo[];
}

export interface AnonPostAdmireResultVo {
  postId: string;
  amount: number;
  total: number;
  count: number;
  admired: boolean;
  balance: number;
  already: boolean;
}

export function getAnonPostAdmireInfo(postId: string): Promise<AnonPostAdmireInfoVo> {
  return anonRequest({
    url: `/treehole/posts/${encodeURIComponent(postId)}/admire`,
    method: 'GET',
  });
}

// requestId 为客户端幂等键（重复提交/网络重试复用同一值）
export function admireAnonPost(
  postId: string,
  amount: number,
  requestId: string,
): Promise<AnonPostAdmireResultVo> {
  return anonRequest({
    url: `/treehole/posts/${encodeURIComponent(postId)}/admire`,
    method: 'POST',
    data: { amount, requestId },
  });
}

// P26 匿名评论校园豆赞赏（anonToken 鉴权；名单仅匿名昵称/头像，0 真实 uid）
export interface AnonCommentAdmirerVo {
  nickname: string;
  avatar: string | null;
  amount: number;
  isMe: boolean;
  createdAt: string;
}

export interface AnonCommentAdmireInfoVo {
  commentId: string;
  count: number;
  total: number;
  admired: boolean;
  list: AnonCommentAdmirerVo[];
}

export interface AnonCommentAdmireResultVo {
  commentId: string;
  amount: number;
  total: number;
  count: number;
  admired: boolean;
  balance: number;
  already: boolean;
}

export function getAnonCommentAdmireInfo(commentId: string): Promise<AnonCommentAdmireInfoVo> {
  return anonRequest({
    url: `/treehole/comments/${encodeURIComponent(commentId)}/admire`,
    method: 'GET',
  });
}

// requestId 为客户端幂等键（重复提交/网络重试复用同一值）
export function admireAnonComment(
  commentId: string,
  amount: number,
  requestId: string,
): Promise<AnonCommentAdmireResultVo> {
  return anonRequest({
    url: `/treehole/comments/${encodeURIComponent(commentId)}/admire`,
    method: 'POST',
    data: { amount, requestId },
  });
}

// P2-94 举报树洞帖（举报人 anonId；P13 统一原因入参 reasonId/customReason，后端内容安全审核）
export function reportAnonPost(postId: string, payload?: ReportReasonPayload): Promise<{ reported: boolean }> {
  return anonRequest({ url: `/treehole/posts/${postId}/report`, method: 'POST', data: toReportPayload(payload) });
}

// P13 举报私聊消息/对方匿名用户（举报人 anonId，不落真实 uid）
export function reportAnonChat(peerAnonId: string, payload?: ReportReasonPayload): Promise<{ reported: boolean }> {
  return anonRequest({
    url: `/treehole/chats/${encodeURIComponent(peerAnonId)}/report`,
    method: 'POST',
    data: toReportPayload(payload),
  });
}

// ===== 树洞评论（anonToken 鉴权，与帖点赞同一匿名态）=====
export function listAnonComments(
  postId: string,
  page = 1,
  pageSize = 20,
  sort: AnonCommentSort = 'latest',
): Promise<PageResult<AnonCommentVo>> {
  return anonRequest({
    url: `/treehole/posts/${postId}/comments?page=${page}&pageSize=${pageSize}&sort=${sort}`,
    method: 'GET',
  });
}

// P24-10 顶层评论的回复分页
export function listAnonCommentReplies(
  postId: string,
  commentId: string,
  page = 1,
  pageSize = 10,
): Promise<PageResult<AnonCommentVo>> {
  return anonRequest({
    url: `/treehole/posts/${postId}/comments/${commentId}/replies?page=${page}&pageSize=${pageSize}`,
    method: 'GET',
  });
}

// P24-10 发布评论/回复（opts.images ≤9；opts.parentId 回复顶层；opts.replyToId 回复楼中楼）
export function createAnonComment(
  postId: string,
  content: string,
  opts?: { images?: string[]; parentId?: string; replyToId?: string },
): Promise<AnonCommentVo> {
  const data: { content: string; images?: string[]; parentId?: string; replyToId?: string } = { content };
  if (opts?.images && opts.images.length > 0) data.images = opts.images;
  if (opts?.parentId) data.parentId = opts.parentId;
  if (opts?.replyToId) data.replyToId = opts.replyToId;
  return anonRequest({ url: `/treehole/posts/${postId}/comments`, method: 'POST', data });
}

export function toggleAnonCommentLike(commentId: string): Promise<{ liked: boolean; likeCount: number }> {
  return anonRequest({ url: `/treehole/comments/${commentId}/like`, method: 'POST' });
}

// P24-10 删除本人评论（软删占位；anonToken 鉴权，服务端按 anonId 校验）
export function deleteAnonComment(commentId: string): Promise<{ deleted: boolean }> {
  return anonRequest({ url: `/treehole/comments/${commentId}`, method: 'DELETE' });
}

// P24-10 举报评论（进入管理端举报队列 targetType=anon-comment；匿名红线仅 anonId）
export function reportAnonComment(
  commentId: string,
  payload?: ReportReasonPayload,
): Promise<{ reported: boolean }> {
  return anonRequest({
    url: `/treehole/comments/${commentId}/report`,
    method: 'POST',
    data: toReportPayload(payload),
  });
}

export function joinParty(): Promise<PartyResp> {
  return anonRequest({ url: '/treehole/party/join', method: 'POST' });
}

// ===== P2-07~P2-09 树洞群聊 =====
export interface AnonGroupVo {
  id: string;
  name: string;
  avatarUrl: string | null;
  description: string | null;
  tags: string[];
  maxMembers: number;
  isPrivate: boolean;
  ownerAnonId: string;
  status: string;
  memberCount: number;
  isMember: boolean;
  createdAt: string;
}

export interface AnonGroupMemberVo {
  anonId: string;
  nickname: string;
  avatar: string | null;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  mutedUntil: string | null;
  joinedAt: string;
}

export interface AnonGroupDetailVo extends AnonGroupVo {
  announcement: string | null;
  imCredential: ImCredential | null; // P2-11 成员连 WS 用
  members: AnonGroupMemberVo[];
}

export function listAnonGroups(sort: 'recommend' | 'latest' | 'hot' = 'recommend', tag?: string, limit = 20): Promise<AnonGroupVo[]> {
  const qs = `?sort=${sort}&limit=${limit}${tag ? `&tag=${encodeURIComponent(tag)}` : ''}`;
  return anonRequest({ url: `/treehole/groups${qs}`, method: 'GET' });
}

export function createAnonGroup(data: {
  name: string;
  avatarUrl?: string;
  description?: string;
  tags?: string[];
  announcement?: string;
  maxMembers?: number;
  isPrivate?: boolean;
}): Promise<AnonGroupVo> {
  return anonRequest({ url: '/treehole/groups', method: 'POST', data });
}

export function getAnonGroup(id: string): Promise<AnonGroupDetailVo> {
  return anonRequest({ url: `/treehole/groups/${id}`, method: 'GET' });
}

export function joinAnonGroup(id: string): Promise<{ joined: boolean }> {
  return anonRequest({ url: `/treehole/groups/${id}/join`, method: 'POST' });
}

export function leaveAnonGroup(id: string): Promise<{ left: boolean; disbanded?: boolean }> {
  return anonRequest({ url: `/treehole/groups/${id}/leave`, method: 'POST' });
}

// B3 群主转交
export function transferGroupOwner(id: string, targetAnonId: string): Promise<{ newOwner: string }> {
  return anonRequest({ url: `/treehole/groups/${id}/transfer`, method: 'POST', data: { targetAnonId } });
}

// P2-10 群成员管理
export function setGroupMemberRole(id: string, anonId: string, role: 'ADMIN' | 'MEMBER'): Promise<{ anonId: string; role: string }> {
  return anonRequest({ url: `/treehole/groups/${id}/members/${anonId}/role`, method: 'POST', data: { role } });
}

export function kickGroupMember(id: string, anonId: string): Promise<{ kicked: boolean; anonId: string }> {
  return anonRequest({ url: `/treehole/groups/${id}/members/${anonId}/kick`, method: 'POST' });
}

// days=0 解除禁言
export function muteGroupMember(id: string, anonId: string, days: number): Promise<{ mutedUntil: string | null }> {
  return anonRequest({ url: `/treehole/groups/${id}/members/${anonId}/mute`, method: 'POST', data: { days } });
}

export function listMyAnonGroups(): Promise<AnonGroupVo[]> {
  return anonRequest({ url: '/treehole/groups/mine', method: 'GET' });
}

// ===== P2-11 群聊消息 =====
export interface GroupMessageVo {
  id: string;
  fromId: string;
  toId: string | null;
  content: string;
  type: string; // text / image / system
  duration: number | null;
  groupId: string | null;
  deleted: boolean;
  createdAt: string;
}

export function sendGroupMessage(groupId: string, content: string, type = 'text'): Promise<GroupMessageVo> {
  return anonRequest({ url: `/treehole/groups/${groupId}/messages`, method: 'POST', data: { content, type } });
}

export function listGroupMessages(
  groupId: string,
  cursor?: string,
  limit = 50,
): Promise<{ list: GroupMessageVo[]; nextCursor: string | null; hasMore: boolean }> {
  const qs = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  return anonRequest({ url: `/treehole/groups/${groupId}/messages${qs}`, method: 'GET' });
}

export function revokeGroupMessage(groupId: string, msgId: string): Promise<GroupMessageVo> {
  return anonRequest({ url: `/treehole/groups/${groupId}/messages/${msgId}/revoke`, method: 'POST' });
}

// 1v1 匿名聊天撤回（chatId 路径占位）
export function revokeAnonChatMessage(chatId: string, msgId: string): Promise<AnonMessageVo> {
  return anonRequest({ url: `/treehole/chats/${chatId}/messages/${msgId}/revoke`, method: 'POST' });
}

// 进入 1v1 聊天时调：清零对方会话未读
export function readAnonChat(peerAnonId: string): Promise<void> {
  return anonRequest({ url: `/treehole/chats/${peerAnonId}/read`, method: 'POST' });
}

export function sendAnonMessage(
  peerAnonId: string,
  content: string,
  type?: string,
  duration?: number,
): Promise<AnonMessageVo> {
  return anonRequest({ url: '/treehole/messages', method: 'POST', data: { peerAnonId, content, type, duration } });
}

export function listAnonMessages(
  peerAnonId: string,
  cursor?: string,
): Promise<{ list: AnonMessageVo[]; nextCursor: string | null; hasMore: boolean; peerReadAt: string | null }> {
  const qs = `?peerAnonId=${encodeURIComponent(peerAnonId)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  return anonRequest({ url: `/treehole/messages${qs}`, method: 'GET' });
}

// ===== P8 私聊握手协议（duoduo TYPE=3：`ACTION|||<anonId>`，APPLY / PASS_APPLY，无拒绝按钮与 REJECT）=====
// 申请后对端直接回复即自动同意（服务端 autoConsentIfPendingApply），前端不提供同意/拒绝按钮。

// 发起私聊申请：status=pending 待对方处理；passed=对端此前也向我申请过，本次即互相同意
export function applyAnonDirectChat(peerAnonId: string): Promise<{ status: 'pending' | 'passed' }> {
  return anonRequest({ url: '/chat/apply', method: 'POST', data: { peerId: peerAnonId } });
}

// 开场白（duoduo getChatPrologue 语义）：返回 { prologues, prologue }
// prologue = 首条（兼容旧客户端）；prologues 为「兜底文案 + 预设池」，前端一次展示 2 条、换一批轮转、点击追加
export interface AnonChatPrologueResp {
  prologues?: string[];
  prologue?: string;
}
export function getAnonChatPrologue(peerAnonId: string): Promise<AnonChatPrologueResp> {
  return anonRequest({ url: `/chat/prologue?peerId=${encodeURIComponent(peerAnonId)}`, method: 'GET' });
}

// ===== P8 会话列表 / 聊天设置（duoduo chatIndex / chatSetting）=====
export interface AnonChatSessionVo {
  peerId: string;
  peerNickname: string;
  peerAvatar: string | null;
  lastMessage: string;
  lastAt: string;
  unreadCount: number;
}

export function listAnonChatSessions(): Promise<AnonChatSessionVo[]> {
  return anonRequest({ url: '/treehole/chats', method: 'GET' });
}

// P21-06 私聊未读汇总：仅已有匿名 token 时静默拉取会话列表汇总 unreadCount，
// 无 token 直接返回 0（不新建匿名身份），失败静默返回 0（不弹 toast）。
export function fetchAnonChatUnreadTotal(): Promise<number> {
  const app = getApp<AppLike>();
  const token = app.globalData.anonToken || anonToken;
  if (!token) return Promise.resolve(0);
  return new Promise((resolve) => {
    wx.request({
      url: `${app.globalData.apiBase}/treehole/chats`,
      method: 'GET',
      header: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      success: (r) => {
        const b = r.data as { code: number; data?: AnonChatSessionVo[] };
        if (b.code === 0 && Array.isArray(b.data)) {
          const total = b.data.reduce(
            (sum, item) => sum + (Number.isFinite(item.unreadCount) ? Math.max(0, item.unreadCount) : 0),
            0,
          );
          resolve(total);
        } else {
          resolve(0);
        }
      },
      fail: () => resolve(0),
    });
  });
}

// 清空我的私聊会话列表（仅删自己的会话行，不删消息、不删对端会话）
export function clearAnonChatSessions(): Promise<{ deletedSessions: number }> {
  return anonRequest({ url: '/treehole/chats/clear', method: 'POST' });
}

// P24-06 左滑删除单个私聊会话（仅删自己的会话行，不删消息、不删对端会话；对端再发消息会重建）
export function deleteAnonChatSession(peerAnonId: string): Promise<{ deleted: boolean }> {
  return anonRequest({ url: `/treehole/chats/${encodeURIComponent(peerAnonId)}`, method: 'DELETE' });
}

// 接受私聊方式：0=需要通过申请，-1=拒绝所有申请
export type ChatAcceptMode = 0 | -1;
export function getAnonChatSetting(): Promise<{ mode: ChatAcceptMode }> {
  return anonRequest({ url: '/treehole/chat-setting', method: 'GET' });
}
export function setAnonChatSetting(mode: ChatAcceptMode): Promise<{ mode: ChatAcceptMode }> {
  return anonRequest({ url: '/treehole/chat-setting', method: 'POST', data: { mode } });
}

// P0-16 黑名单/屏蔽（anonToken 鉴权）：屏蔽 / 取消屏蔽 / 我的屏蔽列表
export interface AnonBlockVo {
  blockedAnonId: string;
  createdAt: string;
}

export function blockAnon(blockedAnonId: string): Promise<{ blocked: boolean }> {
  return anonRequest({ url: '/treehole/blocks', method: 'POST', data: { blockedAnonId } });
}

export function unblockAnon(blockedAnonId: string): Promise<{ blocked: boolean }> {
  return anonRequest({ url: `/treehole/blocks/${encodeURIComponent(blockedAnonId)}`, method: 'DELETE' });
}

export function listAnonBlocks(): Promise<{ list: AnonBlockVo[] }> {
  return anonRequest({ url: '/treehole/blocks', method: 'GET' });
}

// 我的匿名帖（用 user access token，非 anon）
export function listMyAnonPosts() {
  return request<{ list: AnonPostVo[] }>({ url: '/treehole/posts/mine' });
}

// P0-12 匿名身份资料（用 user access token，非 anon）
export interface AnonProfileVo {
  nickname: string;
  avatar: string | null;
  personalityTags: string[];
  interestTags: string[];
  moodState: string | null;
}

export function getAnonProfile(): Promise<AnonProfileVo> {
  return request<AnonProfileVo>({ url: '/treehole/profile' });
}

export function updateAnonProfile(data: {
  nickname?: string;
  avatar?: string;
  personalityTags?: string[];
  interestTags?: string[];
  moodState?: string;
}): Promise<AnonProfileVo> {
  return request<AnonProfileVo>({
    url: '/treehole/profile',
    method: 'PUT',
    data: {
      nickname: data.nickname,
      avatar: data.avatar,
      personalityTags: data.personalityTags,
      interestTags: data.interestTags,
      moodState: data.moodState,
    },
  });
}

// P1-13 树洞标签库（个性/兴趣/心情三类，按 category 分组）
export interface AnonTagItem {
  id: string;
  name: string;
  sortOrder: number;
}
export interface AnonTagLibrary {
  personality: AnonTagItem[];
  interest: AnonTagItem[];
  mood: AnonTagItem[];
}

export function getAnonTags(): Promise<AnonTagLibrary> {
  return request<AnonTagLibrary>({ url: '/treehole/tags' });
}

// P1-14 问卷
export type QuestionnaireType = 'personality' | 'interest' | 'values' | 'mood';

export interface QuizOption { id: string; text: string; tags: string[]; }
export interface QuizQuestion { id: string; text: string; options: QuizOption[]; }
export interface QuizBank {
  type: QuestionnaireType;
  title: string;
  desc: string;
  questions: QuizQuestion[];
}

export function getQuestionnaire(type: QuestionnaireType): Promise<QuizBank> {
  return request<QuizBank>({ url: `/treehole/questionnaire?type=${type}` });
}

export interface QuizSubmitResult {
  type: string;
  resultTags: string[];
  profile: AnonProfileVo;
}

export function submitQuestionnaire(
  type: QuestionnaireType,
  answers: { questionId: string; optionId: string }[],
): Promise<QuizSubmitResult> {
  return request<QuizSubmitResult>({
    url: '/treehole/questionnaire/submit',
    method: 'POST',
    data: { type, answers },
  });
}
