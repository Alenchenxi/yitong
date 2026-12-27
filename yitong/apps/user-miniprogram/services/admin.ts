import { request } from './request';

export type AdminModerationScope = 'PLATFORM' | 'COMMUNITY';

export type AdminJobSource = 'TUTOR' | 'LOCAL';

export interface ModerationContextsVo {
  scopes: Array<{ scope: AdminModerationScope; label: string }>;
  communities: Array<{ id: string; name: string }>;
}

export interface ModerationQuery {
  scope?: AdminModerationScope;
  communityId?: string;
  jobSource?: AdminJobSource;
}

export function getModerationContexts() {
  return request<ModerationContextsVo>({ url: '/admin/moderation-contexts' });
}

export interface AdminQueueVo {
  merchants: Array<{
    id: string;
    shopName: string;
    licenseNo: string;
    contactPhone: string;
    status: string;
    userId: string;
    userNickname: string;
    createdAt: string;
  }>;
}

export interface PricingVo {
  duration: 'D30' | 'D90';
  price: string;
  updatedAt: string;
}

export function getQueue() {
  return request<AdminQueueVo>({ url: '/admin/queue' });
}
export function approveMerchant(id: string, reason?: string) {
  return request({ url: `/admin/merchants/${id}/approve`, method: 'POST', data: { reason } });
}
export function rejectMerchant(id: string, reason?: string) {
  return request({ url: `/admin/merchants/${id}/reject`, method: 'POST', data: { reason } });
}
export function batchMerchants(ids: string[], action: 'approve' | 'reject', reason?: string) {
  return request({ url: '/admin/merchants/batch', method: 'POST', data: { ids, action, reason } });
}
// 商家审核只读详情（不含 userId/openid）
export interface AdminMerchantDetailVo {
  id: string;
  shopName: string;
  licenseNo: string;
  contactPhone: string;
  contactWechat: string | null;
  status: string;
  createdAt: string;
  userNickname: string;
}
export function getAdminMerchantDetail(id: string) {
  return request<AdminMerchantDetailVo>({ url: `/admin/merchants/${id}` });
}
export function takedownPost(id: string, reason?: string) {
  return request({ url: `/admin/posts/${id}/takedown`, method: 'POST', data: { reason } });
}
export function takedownAnonPost(id: string, reason?: string) {
  return request({ url: `/admin/anon-posts/${id}/takedown`, method: 'POST', data: { reason } });
}
export function getPricing() {
  return request<PricingVo[]>({ url: '/admin/pricing' });
}

// 内容推广档位（付费置顶曝光）价格配置
export interface BoostPlanVo {
  code: string;
  name: string;
  durationHours: number;
  price: string;
  enabled: boolean;
}
export function getBoostPlans() {
  return request<BoostPlanVo[]>({ url: '/admin/boost-plans' });
}
export function updateBoostPlanPrice(code: string, price: number) {
  return request({ url: `/admin/boost-plans/${code}`, method: 'PUT', data: { price } });
}

// ===== P28 虚拟支付档位：漂流瓶充值套餐 / 会员档位（改价后端自动触发 XPAY 道具同步） =====
export interface BottlePackageAdminVo {
  code: string;
  name: string;
  kind: string;
  price: string;
  beans: number;
  tempBeans: number;
  flyCards: number;
  vipDays: number;
  bonusBeans: number;
  sortOrder: number;
  enabled: boolean;
  xpayProductId: string | null;
  xpayPropStatus: string | null;
  xpaySyncStep: string | null;
  xpaySyncError: string | null;
  xpayPublishedAt: string | null;
  updatedAt: string | null;
}
export type UpdateBottlePackagePayload = {
  price: number;
  name?: string;
  enabled?: boolean;
  beans?: number;
  tempBeans?: number;
  flyCards?: number;
  vipDays?: number;
  bonusBeans?: number;
  sortOrder?: number;
};
export function getBottlePackagesAdmin() {
  return request<BottlePackageAdminVo[]>({ url: '/admin/bottle-packages' });
}
export function updateBottlePackageAdmin(code: string, data: UpdateBottlePackagePayload) {
  return request<BottlePackageAdminVo>({ url: `/admin/bottle-packages/${code}`, method: 'PUT', data });
}

export interface VipPlanAdminVo {
  code: string;
  name: string;
  days: number;
  price: string;
  bonusBeans: number;
  tag: string | null;
  description: string | null;
  autoRenew: boolean;
  sortOrder: number;
  enabled: boolean;
  xpayProductId: string | null;
  xpayPropStatus: string | null;
  xpaySyncStep: string | null;
  xpaySyncError: string | null;
  xpayPublishedAt: string | null;
  updatedAt: string | null;
}
export type UpdateVipPlanPayload = {
  price: number;
  name?: string;
  days?: number;
  bonusBeans?: number;
  tag?: string;
  description?: string;
  autoRenew?: boolean;
  enabled?: boolean;
  sortOrder?: number;
};
export function getVipPlansAdmin() {
  return request<VipPlanAdminVo[]>({ url: '/admin/vip-plans' });
}
export function updateVipPlanAdmin(code: string, data: UpdateVipPlanPayload) {
  return request<VipPlanAdminVo>({ url: `/admin/vip-plans/${code}`, method: 'PUT', data });
}

export interface DashboardStats {
  overview: {
    totalUsers: number;
    totalMerchants: number;
    totalPosts: number;
    totalAnonPosts: number;
    totalJobPosts: number;
    publishedJobPosts: number;
    totalApplications: number;
    totalReviews: number;
  };
  today: {
    newPosts: number;
    newAnonPosts: number;
    newApplications: number;
    newUsers: number;
  };
  trend: Array<{ date: string; posts: number; applications: number; newUsers: number }>;
}

export function getStats() {
  return request<DashboardStats>({ url: '/admin/stats' });
}
export function updatePricing(data: { duration: 'D30' | 'D90'; price: number }) {
  return request({ url: '/admin/pricing', method: 'PUT', data });
}

// ===== P1-28 举报处理 =====
export interface AdminReportVo {
  id: string;
  targetType: string;
  targetId: string;
  targetSummary: string;
  reason: string | null;
  status: string;
  result: string | null;
  reporterId: string | null;
  reporterNickname: string;
  reviewerId: string | null;
  resolvedAt: string | null;
  createdAt: string;
}
export function listReports(status?: string, page = 1, pageSize = 20, query: ModerationQuery = {}) {
  const qs = `?page=${page}&pageSize=${pageSize}${status ? `&status=${status}` : ''}${query.scope ? `&scope=${query.scope}` : ''}${query.communityId ? `&communityId=${encodeURIComponent(query.communityId)}` : ''}`;
  return request<{ list: AdminReportVo[]; total: number; page: number; pageSize: number }>({ url: `/admin/reports${qs}` });
}
export function resolveReport(id: string, action: 'approve' | 'reject', result?: string, takedown?: boolean) {
  return request({ url: `/admin/reports/${id}/resolve`, method: 'POST', data: { action, result, takedown } });
}
// P2-95 举报详情（队列条目点击查看完整举报信息 + 目标全文）
export interface AdminReportDetailVo extends AdminReportVo {
  targetContent: string;
}
export function getReportDetail(id: string): Promise<AdminReportDetailVo> {
  return request({ url: `/admin/reports/${id}` });
}

// P13 举报原因配置（后台可增删；「其他」固定保留）
export function getReportReasonsAdmin(): Promise<{ reasons: string[] }> {
  return request<{ reasons: string[] }>({ url: '/admin/report-reasons' });
}
export function updateReportReasonsAdmin(reasons: string[]): Promise<{ reasons: string[] }> {
  return request<{ reasons: string[] }>({
    url: '/admin/report-reasons',
    method: 'PUT',
    data: { reasons },
  });
}

// P21-05 管理员操作记录（cursor 分页 + 筛选）
export interface AdminAuditLogVo {
  id: string;
  actorAdminId: string | null;
  actorOpenid: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  details: unknown;
  createdAt: string;
  actor: { username: string } | null;
}
export interface AdminAuditLogsPageVo {
  list: AdminAuditLogVo[];
  nextCursor: string | null;
  hasMore: boolean;
}
export interface AdminAuditLogsQuery {
  limit?: number;
  cursor?: string;
  action?: string;
  targetType?: string;
  actorAdminId?: string;
  keyword?: string;
}
export function getAuditLogsAdmin(query: AdminAuditLogsQuery = {}): Promise<AdminAuditLogsPageVo> {
  const params: string[] = [];
  if (query.limit !== undefined) params.push(`limit=${encodeURIComponent(String(query.limit))}`);
  if (query.cursor) params.push(`cursor=${encodeURIComponent(query.cursor)}`);
  if (query.action) params.push(`action=${encodeURIComponent(query.action)}`);
  if (query.targetType) params.push(`targetType=${encodeURIComponent(query.targetType)}`);
  if (query.actorAdminId) params.push(`actorAdminId=${encodeURIComponent(query.actorAdminId)}`);
  if (query.keyword) params.push(`keyword=${encodeURIComponent(query.keyword)}`);
  return request<AdminAuditLogsPageVo>({
    url: `/admin/audit-logs${params.length ? `?${params.join('&')}` : ''}`,
  });
}

// ===== P2-05 置顶/加精 + P2-15 兼职精品 =====
export function pinPost(id: string, pinned: boolean) {
  return request({ url: `/admin/posts/${id}/pin`, method: 'POST', data: { pinned } });
}
export function featurePost(id: string, featured: boolean) {
  return request({ url: `/admin/posts/${id}/feature`, method: 'POST', data: { featured } });
}
export function featureJob(id: string, featured: boolean) {
  return request({ url: `/admin/job-posts/${id}/feature`, method: 'POST', data: { featured } });
}
// R4 岗位下架（管理员主动处置，不依赖举报）
export function takedownJobPost(id: string, reason?: string) {
  return request({ url: `/admin/job-posts/${id}/takedown`, method: 'POST', data: { reason } });
}

// ===== C 帖子分页管理（getQueue 精简后独立分页接口）=====
export interface AdminPostVo {
  id: string;
  content: string;
  status: string;
  authorNickname: string;
  circleName: string;
  pinned: boolean;
  featured: boolean;
  createdAt: string;
  communityId: string;
  publisherScope: AdminModerationScope;
  moderationAuthority: AdminModerationScope | null;
  moderationVersion: number;
}
export interface AdminAnonPostVo {
  id: string;
  content: string;
  anonId: string;
  status: string;
  images: string[];
  videoUrl: string | null; // P2-83 视频发布（管理端 UI 渲染后续接入）
  videoCover: string | null;
  mood: string | null;
  createdAt: string;
  communityId: string;
  publisherScope: AdminModerationScope;
  moderationAuthority: AdminModerationScope | null;
  moderationVersion: number;
}
export function listPostsAdmin(page = 1, pageSize = 20, keyword?: string, status?: string, query: ModerationQuery = {}) {
  const qs = `?page=${page}&pageSize=${pageSize}${keyword ? `&keyword=${encodeURIComponent(keyword)}` : ''}${status ? `&status=${status}` : ''}${query.scope ? `&scope=${query.scope}` : ''}${query.communityId ? `&communityId=${encodeURIComponent(query.communityId)}` : ''}`;
  return request<{ list: AdminPostVo[]; total: number; page: number; pageSize: number }>({ url: `/admin/posts${qs}` });
}
export function listAnonPostsAdmin(page = 1, pageSize = 20, query: ModerationQuery = {}) {
  const qs = `?page=${page}&pageSize=${pageSize}${query.scope ? `&scope=${query.scope}` : ''}${query.communityId ? `&communityId=${encodeURIComponent(query.communityId)}` : ''}`;
  return request<{ list: AdminAnonPostVo[]; total: number; page: number; pageSize: number }>({ url: `/admin/anon-posts${qs}` });
}

// 审核面板只读详情（表白墙 / 树洞：按记录自身发布范围校验权限）
export interface AdminPostDetailVo {
  id: string;
  content: string;
  images: string[];
  tags: string[];
  isAnonymous: boolean;
  anonName: string | null;
  authorNickname: string;
  videoUrl: string | null;
  videoCover: string | null;
  circleName: string;
  boardName: string;
  status: string;
  visibility: string;
  publisherScope: AdminModerationScope;
  communityId: string;
  moderationAuthority: AdminModerationScope | null;
  moderationVersion: number;
  pinned: boolean;
  featured: boolean;
  allowComment: boolean;
  likeCount: number;
  peizhenInfo: unknown;
  tradeStatus: 'ON_SALE' | 'SOLD' | null; // P22 W2 闲置交易状态（存量/非闲置 null）
  createdAt: string;
  editedAt: string | null;
}
export function getAdminPostDetail(id: string) {
  return request<AdminPostDetailVo>({ url: `/admin/posts/${id}` });
}

export interface AdminAnonPostDetailVo {
  id: string;
  anonId: string;
  content: string;
  images: string[];
  videoUrl: string | null;
  videoCover: string | null;
  mood: string | null;
  locationCity: string | null;
  locationDistrict: string | null;
  status: string;
  visibility: string;
  publisherScope: AdminModerationScope;
  communityId: string;
  moderationAuthority: AdminModerationScope | null;
  moderationVersion: number;
  likeCount: number;
  createdAt: string;
  editedAt: string | null;
}
export function getAdminAnonPostDetail(id: string) {
  return request<AdminAnonPostDetailVo>({ url: `/admin/anon-posts/${id}` });
}
export function restorePost(id: string, expectedVersion: number) {
  return request({ url: `/admin/posts/${id}/restore`, method: 'POST', data: { expectedVersion } });
}
export function restoreAnonPost(id: string, expectedVersion: number) {
  return request({ url: `/admin/anon-posts/${id}/restore`, method: 'POST', data: { expectedVersion } });
}

// ===== F 评论管理（人工置顶）=====
export interface AdminCommentVo {
  id: string;
  content: string;
  postId: string;
  postTitle: string;
  likeCount: number;
  pinned: boolean;
  createdAt: string;
}
export function listCommentsAdmin(
  postId?: string,
  page = 1,
  pageSize = 20,
  keyword?: string,
  authorId?: string,
  authorNickname?: string,
  postTitleKw?: string,
) {
  const qs = `?page=${page}&pageSize=${pageSize}${postId ? `&postId=${encodeURIComponent(postId)}` : ''}${keyword ? `&keyword=${encodeURIComponent(keyword)}` : ''}${authorId ? `&authorId=${encodeURIComponent(authorId)}` : ''}${authorNickname ? `&authorNickname=${encodeURIComponent(authorNickname)}` : ''}${postTitleKw ? `&postTitleKw=${encodeURIComponent(postTitleKw)}` : ''}`;
  return request<{ list: AdminCommentVo[]; total: number; page: number; pageSize: number }>({ url: `/admin/comments${qs}` });
}
export function pinComment(id: string, pinned: boolean) {
  return request({ url: `/admin/comments/${id}/pin`, method: 'POST', data: { pinned } });
}
// 评论只读详情（不含 authorId/replyToUserId/openid/userId）
export interface AdminCommentDetailVo {
  id: string;
  content: string;
  image: string | null;
  postId: string;
  postTitle: string;
  postStatus: string;
  authorNickname: string;
  replyToNickname: string | null;
  likeCount: number;
  pinned: boolean;
  pinSource: string | null;
  deletedAt: string | null;
  createdAt: string;
}
export function getAdminCommentDetail(id: string) {
  return request<AdminCommentDetailVo>({ url: `/admin/comments/${id}` });
}

// ===== P23-06/P25 异步图片审核任务（mediaCheckAsync v2）管理端 =====
export type AdminMediaCheckStatus = 'PENDING' | 'APPROVED' | 'RISKY' | 'FAILED' | 'EXPIRED';
export type AdminMediaCheckBizType =
  | 'post'
  | 'anon_post'
  | 'post_edit'
  | 'anon_post_edit'
  | 'post_comment'
  | 'anon_comment'
  | 'party'
  | 'party_comment'
  | 'activity'
  | 'activity_enrollment'
  | 'community'
  | 'errand_order'
  | 'chat_message'
  | 'user_profile'
  | 'drift_bottle';
export interface AdminMediaCheckTaskVo {
  id: string;
  traceId: string;
  type: 'image' | 'voice';
  url: string | null;
  mediaUrl: string;
  status: AdminMediaCheckStatus;
  suggest: string | null;
  errno: number | null;
  bizType: AdminMediaCheckBizType;
  bizId: string;
  retryCount: number;
  expireAt: string;
  createdAt: string;
  updatedAt: string;
}
export function listMediaChecksAdmin(params: {
  status?: AdminMediaCheckStatus | '';
  bizType?: AdminMediaCheckBizType | '';
  page?: number;
  pageSize?: number;
}) {
  const qs: string[] = [];
  if (params.status) qs.push(`status=${encodeURIComponent(params.status)}`);
  if (params.bizType) qs.push(`bizType=${encodeURIComponent(params.bizType)}`);
  qs.push(`page=${params.page ?? 1}`);
  qs.push(`pageSize=${params.pageSize ?? 20}`);
  return request<{
    list: AdminMediaCheckTaskVo[];
    total: number;
    page: number;
    pageSize: number;
  }>({ url: `/admin/media-checks?${qs.join('&')}` });
}
export function resolveMediaCheckAdmin(id: string, action: 'approve' | 'reject', reason?: string) {
  return request<{ id: string; status: AdminMediaCheckStatus; effect: string }>({
    url: `/admin/media-checks/${id}/resolve`,
    method: 'POST',
    data: { action, reason },
  });
}

// ===== P27 学生证件认证审核（content.moderate 权限）=====
export type AdminCredentialStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export interface AdminCredentialVo {
  id: string;
  userId: string;
  userNickname: string;
  userAvatarUrl: string | null;
  studentVerified: boolean;
  realName: string;
  studentNo: string;
  school: string | null;
  imageUrl: string;
  status: AdminCredentialStatus;
  reason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}
export function listCredentialsAdmin(params: {
  status?: AdminCredentialStatus | '';
  page?: number;
  pageSize?: number;
}) {
  const qs: string[] = [];
  if (params.status) qs.push(`status=${encodeURIComponent(params.status)}`);
  qs.push(`page=${params.page ?? 1}`);
  qs.push(`pageSize=${params.pageSize ?? 20}`);
  return request<{
    list: AdminCredentialVo[];
    total: number;
    page: number;
    pageSize: number;
  }>({ url: `/admin/credentials?${qs.join('&')}` });
}
export function approveCredentialAdmin(id: string) {
  return request<{ id: string; userId: string; status: AdminCredentialStatus; studentVerified: boolean }>({
    url: `/admin/credentials/${encodeURIComponent(id)}/approve`,
    method: 'POST',
  });
}
export function rejectCredentialAdmin(id: string, reason?: string) {
  return request<{ id: string; userId: string; status: AdminCredentialStatus; reason: string }>({
    url: `/admin/credentials/${encodeURIComponent(id)}/reject`,
    method: 'POST',
    data: reason ? { reason } : {},
  });
}

// ===== P2-03 活动专题 =====
export interface ActivityTopicVo {
  id: string;
  title: string;
  coverUrl: string | null;
  description: string | null;
  status: string;
  sortOrder: number;
  createdAt: string;
}
export function listActivityTopicsAdmin() {
  return request<ActivityTopicVo[]>({ url: '/admin/activity-topics' });
}
export function createActivityTopic(data: { title: string; coverUrl?: string; description?: string; status?: string; sortOrder?: number }) {
  return request({ url: '/admin/activity-topics', method: 'POST', data });
}
export function updateActivityTopicAdmin(
  id: string,
  data: Partial<{ title: string; coverUrl: string | null; description: string | null; status: string; sortOrder: number }>,
) {
  return request<ActivityTopicVo>({ url: `/admin/activity-topics/${id}`, method: 'PUT', data });
}
export function deleteActivityTopic(id: string) {
  return request({ url: `/admin/activity-topics/${id}`, method: 'DELETE' });
}
// P23-02 活动专题关联帖子：添加/移除（管理端接口）+ 查看（P25 改走管理端列表接口，含草稿/各状态，分页+搜索）
export interface AdminTopicLinkedPostVo {
  id: string;
  content: string;
  authorNickname?: string;
  communityName?: string;
  status?: string;
  visibility?: string;
  pinned?: boolean;
  featured?: boolean;
  deletedAt?: string | null;
  sortOrder?: number;
  createdAt: string;
}
export function addActivityTopicPostAdmin(id: string, postId: string, sortOrder = 0) {
  return request<{ topicId: string; postId: string; sortOrder: number }>({
    url: `/admin/activity-topics/${id}/posts`,
    method: 'POST',
    data: { postId, sortOrder },
  });
}
export function removeActivityTopicPostAdmin(id: string, postId: string) {
  return request<{ topicId: string; postId: string; removed: boolean }>({
    url: `/admin/activity-topics/${id}/posts/${postId}`,
    method: 'DELETE',
  });
}
export function listActivityTopicPostsAdmin(id: string, page = 1, pageSize = 20, keyword = '') {
  const kw = keyword.trim();
  return request<{
    topic: ActivityTopicVo;
    posts: { list: AdminTopicLinkedPostVo[]; total: number; page: number; pageSize: number };
  }>({
    url: `/admin/activity-topics/${id}/posts?page=${page}&pageSize=${pageSize}${kw ? `&keyword=${encodeURIComponent(kw)}` : ''}`,
  });
}

// ===== P2-04 话题 =====
export interface TopicVo {
  id: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  status: string;
  sortOrder: number;
  createdAt: string;
}
export function listTopicsAdmin() {
  return request<TopicVo[]>({ url: '/admin/topics' });
}
export function createTopic(data: { name: string; description?: string; coverUrl?: string; status?: string; sortOrder?: number }) {
  return request({ url: '/admin/topics', method: 'POST', data });
}
export function updateTopicAdmin(
  id: string,
  data: Partial<{ name: string; description: string | null; coverUrl: string | null; status: string; sortOrder: number }>,
) {
  return request<TopicVo>({ url: `/admin/topics/${id}`, method: 'PUT', data });
}
export function deleteTopic(id: string) {
  return request({ url: `/admin/topics/${id}`, method: 'DELETE' });
}
// P23-02 话题关联帖子：帖子归入/移出话题（setPostTopic）；P25 查看改走管理端列表接口（含草稿/各状态，分页+搜索）
export function setPostTopicAdmin(postId: string, topicId: string | null) {
  return request<{ postId: string; topicId: string | null }>({
    url: `/admin/posts/${postId}/topic`,
    method: 'POST',
    data: { topicId },
  });
}
export function listTopicPostsAdmin(id: string, page = 1, pageSize = 20, keyword = '') {
  const kw = keyword.trim();
  return request<{
    topic: { id: string; name: string; postCount: number };
    posts: { list: AdminTopicLinkedPostVo[]; total: number; page: number; pageSize: number };
  }>({
    url: `/admin/topics/${id}/posts?page=${page}&pageSize=${pageSize}${kw ? `&keyword=${encodeURIComponent(kw)}` : ''}`,
  });
}

// ===== P2-20 工单 =====
export interface AdminTicketVo {
  id: string;
  userId: string;
  userNickname: string;
  role: string;
  title: string;
  content: string;
  status: string;
  reply: string | null;
  repliedAt: string | null;
  createdAt: string;
}
export function listTickets(status?: string) {
  const qs = status ? `?status=${status}` : '';
  return request<AdminTicketVo[]>({ url: `/admin/tickets${qs}` });
}
export function replyTicket(id: string, reply: string, close: boolean) {
  return request({ url: `/admin/tickets/${id}/reply`, method: 'POST', data: { reply, close } });
}
export function reopenTicket(id: string) {
  return request({ url: `/admin/tickets/${id}/reopen`, method: 'POST' });
}

// ===== P1-13 树洞标签 =====
export interface AnonTagVo {
  id: string;
  name: string;
  category: string;
  sortOrder: number;
  active: boolean;
}
export function listAnonTagsAdmin(category?: string) {
  const qs = category ? `?category=${category}` : '';
  return request<AnonTagVo[]>({ url: `/admin/anon-tags${qs}` });
}
export function createAnonTag(data: { name: string; category: string; sortOrder?: number; active?: boolean }) {
  return request({ url: '/admin/anon-tags', method: 'POST', data });
}
export function deleteAnonTag(id: string) {
  return request({ url: `/admin/anon-tags/${id}`, method: 'DELETE' });
}
export function updateAnonTag(id: string, data: { name?: string; sortOrder?: number; active?: boolean }) {
  return request({ url: `/admin/anon-tags/${id}`, method: 'PUT', data });
}

// ===== 兼职岗位列表（admin，精品管理）=====
export interface AdminJobPostVo {
  id: string;
  title: string;
  status: string;
  urgent: boolean;
  featured: boolean;
  merchantShopName: string;
  createdAt: string;
  communityId: string;
  publisherScope: AdminModerationScope;
  moderationAuthority: AdminModerationScope | null;
  moderationVersion: number;
  applyMode: 'IN_APP' | 'CONTACT_ONLY';
  publisherName: string | null;
  source: AdminJobSource;
}
export function listJobPostsAdmin(page = 1, pageSize = 20, query: ModerationQuery = {}) {
  const qs = `?page=${page}&pageSize=${pageSize}${query.scope ? `&scope=${query.scope}` : ''}${query.communityId ? `&communityId=${encodeURIComponent(query.communityId)}` : ''}${query.jobSource ? `&jobSource=${query.jobSource}` : ''}`;
  return request<{ list: AdminJobPostVo[]; total: number; page: number; pageSize: number }>({ url: `/admin/job-posts${qs}` });
}
export function restoreJobPost(id: string, expectedVersion: number) {
  return request({ url: `/admin/job-posts/${id}/restore`, method: 'POST', data: { expectedVersion } });
}

// 审核面板只读岗位详情（联系方式按用户端口径解析；不含商家 id / 经纬度）
export interface AdminJobPostDetailVo {
  id: string;
  title: string;
  description: string;
  requirements: string | null;
  contactPhone: string | null;
  contactWechat: string | null;
  // 仅外部家教岗返回：用户端实际展示的圈子负责人/管理员联系方式
  userContactPhone?: string | null;
  userContactWechat?: string | null;
  salary: string;
  location: string;
  locationCity: string | null;
  category: string | null;
  customCategory: string | null;
  settlement: string | null;
  workDates: string[];
  workPeriods: string[];
  headcount: number;
  urgent: boolean;
  featured: boolean;
  online: boolean;
  questions: string[];
  duration: 'D30' | 'D90';
  applyMode: 'IN_APP' | 'CONTACT_ONLY';
  publisherName: string | null;
  source: AdminJobSource;
  merchantShopName: string;
  status: string;
  publisherScope: AdminModerationScope;
  communityId: string;
  moderationAuthority: AdminModerationScope | null;
  moderationVersion: number;
  publishedAt: string | null;
  expireAt: string | null;
  takenDownAt: string | null;
  createdAt: string;
}
export function getAdminJobPostDetail(id: string) {
  return request<AdminJobPostDetailVo>({ url: `/admin/job-posts/${id}` });
}

// ===== 用户管理 =====
export interface AdminUserVo {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  banned: boolean;
  banAuthority: AdminModerationScope | null;
  scope: AdminModerationScope;
  communityId: string | null;
  mutedUntil: string | null;
  createdAt: string;
}
export function listUsers(keyword?: string, query: ModerationQuery = {}) {
  const qs = `?limit=100${keyword ? `&keyword=${encodeURIComponent(keyword)}` : ''}${query.scope ? `&scope=${query.scope}` : ''}${query.communityId ? `&communityId=${encodeURIComponent(query.communityId)}` : ''}`;
  return request<AdminUserVo[]>({ url: `/admin/users${qs}` });
}
export function banUser(id: string, data: { scope: AdminModerationScope; communityId?: string; reason?: string }) {
  return request({ url: `/admin/users/${id}/ban`, method: 'POST', data });
}
export function unbanUser(id: string, data: { scope: AdminModerationScope; communityId?: string }) {
  return request({ url: `/admin/users/${id}/unban`, method: 'POST', data });
}
export function muteUser(id: string, days: number) {
  return request({ url: `/admin/users/${id}/mute`, method: 'POST', data: { days } });
}

// ===== P2-30 管理员自助管理 =====
export interface AdminAccessVo {
  adminId: string;
  openid: string;
  adminTypeId: string;
  adminTypeName: string;
  isPlatform: boolean;
  allCommunities: boolean;
  communityIds: string[];
  permissions: string[];
}
export function getAdminAccess() {
  return request<AdminAccessVo>({ url: '/admin/access/me' });
}

export interface AdminTypeVo {
  id: string;
  name: string;
  code: string;
  description: string | null;
  active: boolean;
  isPlatform: boolean;
  systemProtected: boolean;
  permissionCodes: string[];
  adminCount: number;
  createdAt: string;
}

export interface AdminPermissionVo {
  code: string;
  module: string;
  name: string;
  description: string;
  sortOrder: number;
}

// 列表里的"管理员账号" Vo；区别于上方的 AdminUserVo（那是用户封禁业务的 User）
export interface ManagerVo {
  id: string;
  username: string;
  openid: string | null;
  createdAt: string;
  linkedUser: { id: string; nickname: string; avatarUrl: string | null } | null;
  isSelf: boolean;
  adminType: { id: string; name: string; code: string; active: boolean; isPlatform: boolean };
  allCommunities: boolean;
  communities: Array<{ id: string; name: string }>;
}
// 搜索候选 User（添加弹窗用）：昵称模糊 + 排除已是 admin + 排除封禁
export interface CandidateUserVo {
  id: string;
  nickname: string;
  avatarUrl: string | null;
}
export function listAdmins(keyword?: string) {
  const qs = keyword ? `?keyword=${encodeURIComponent(keyword)}` : '';
  return request<ManagerVo[]>({ url: `/admin/admins${qs}` });
}
export function searchCandidateUsers(keyword: string) {
  return request<CandidateUserVo[]>({ url: `/admin/users/search?keyword=${encodeURIComponent(keyword)}` });
}
export function createAdmin(
  userId: string,
  adminTypeId: string,
  allCommunities: boolean,
  communityIds: string[],
) {
  return request<ManagerVo>({
    url: '/admin/admins',
    method: 'POST',
    data: { userId, adminTypeId, allCommunities, communityIds },
  });
}
export function updateAdmin(
  id: string,
  adminTypeId: string,
  allCommunities: boolean,
  communityIds: string[],
) {
  return request<{ id: string; updated: boolean }>({
    url: `/admin/admins/${id}`,
    method: 'PUT',
    data: { adminTypeId, allCommunities, communityIds },
  });
}
export function deleteAdmin(id: string) {
  return request<{ id: string; deleted: boolean }>({ url: `/admin/admins/${id}`, method: 'DELETE' });
}
export function listAdminTypes() {
  return request<AdminTypeVo[]>({ url: '/admin/admin-types' });
}
export function listAdminPermissions() {
  return request<AdminPermissionVo[]>({ url: '/admin/permissions' });
}
export function createAdminType(data: {
  name: string;
  code: string;
  description?: string;
  permissionCodes: string[];
}) {
  return request<AdminTypeVo>({ url: '/admin/admin-types', method: 'POST', data });
}
export function updateAdminType(
  id: string,
  data: Partial<{ name: string; description: string; active: boolean; permissionCodes: string[] }>,
) {
  return request<{ id: string; updated: boolean }>({
    url: `/admin/admin-types/${id}`,
    method: 'PUT',
    data,
  });
}
export function deleteAdminType(id: string) {
  return request<{ id: string; deleted: boolean }>({
    url: `/admin/admin-types/${id}`,
    method: 'DELETE',
  });
}

// ===== 广告位 Banner 管理 =====
export interface AdminBannerTargetVo {
  id: string;
  communityId: string;
  community: { name: string };
}
export interface AdminBannerVo {
  id: string;
  title: string;
  imageUrl: string;
  linkUrl: string | null;
  /** P0-29 跳转类型：PAGE=站内路径 / MINI_PROGRAM=外部小程序 / H5=网页链接 */
  targetType: 'PAGE' | 'MINI_PROGRAM' | 'H5';
  /** P0-29 仅 MINI_PROGRAM 用：外部小程序 appId */
  appId: string | null;
  communityId: string;
  community: { name: string };
  allCommunities: boolean;
  targets: AdminBannerTargetVo[];
  sortOrder: number;
  status: 'ENABLED' | 'DISABLED';
  createdAt: string;
}
export function listBannersAdmin(communityId?: string, keyword?: string) {
  const params: string[] = [];
  if (communityId) params.push(`communityId=${encodeURIComponent(communityId)}`);
  if (keyword) params.push(`keyword=${encodeURIComponent(keyword)}`);
  return request<AdminBannerVo[]>({ url: `/admin/banners${params.length ? `?${params.join('&')}` : ''}` });
}
export function createBannerAdmin(data: {
  title: string;
  imageUrl: string;
  linkUrl?: string | null;
  targetType?: 'PAGE' | 'MINI_PROGRAM' | 'H5';
  appId?: string | null;
  communityId?: string;
  communityIds?: string[];
  allCommunities?: boolean;
  sortOrder?: number;
}) {
  return request<AdminBannerVo>({ url: '/admin/banners', method: 'POST', data });
}
export function updateBannerAdmin(
  id: string,
  data: Partial<{ title: string; imageUrl: string; linkUrl: string | null; targetType: 'PAGE' | 'MINI_PROGRAM' | 'H5'; appId: string | null; communityId: string; communityIds: string[]; allCommunities: boolean; sortOrder: number; status: string }>,
) {
  return request<AdminBannerVo>({ url: `/admin/banners/${id}`, method: 'PUT', data });
}
export function deleteBannerAdmin(id: string) {
  return request<{ id: string; deleted: boolean }>({ url: `/admin/banners/${id}`, method: 'DELETE' });
}
export function toggleBannerAdmin(id: string, enabled: boolean) {
  return request<AdminBannerVo>({ url: `/admin/banners/${id}/toggle`, method: 'POST', data: { enabled } });
}

// ===== 圈子（Community）管理 =====
export interface AdminCommunityVo {
  id: string;
  name: string;
  logo: string | null;
  backgroundImage: string | null;
  description: string | null;
  ownerId: string | null;             // P2-26
  status: 'ACTIVE' | 'DISABLED' | 'PENDING'; // P2-26 加 PENDING
  memberCount: number;
  postCount: number;
  rejectReason: string | null;        // P2-26
  reviewedBy: string | null;          // P2-26
  reviewedAt: string | null;          // P2-26
  createdAt: string;
}
export function listCommunitiesAdmin(status?: string, keyword?: string) {
  const params: string[] = [];
  if (status) params.push(`status=${status}`);
  if (keyword) params.push(`keyword=${encodeURIComponent(keyword)}`);
  return request<AdminCommunityVo[]>({ url: `/admin/communities${params.length ? `?${params.join('&')}` : ''}` });
}
export function disableCommunityAdmin(id: string) {
  return request<AdminCommunityVo>({ url: `/admin/communities/${id}/disable`, method: 'POST' });
}
export function enableCommunityAdmin(id: string) {
  return request<AdminCommunityVo>({ url: `/admin/communities/${id}/enable`, method: 'POST' });
}
export function deleteCommunityAdmin(id: string) {
  return request<{ id: string; deleted: boolean; deletedAt: string }>({
    url: `/admin/communities/${id}`,
    method: 'DELETE',
  });
}
export function updateCommunityAdmin(
  id: string,
  data: Partial<{ name: string; logo: string; backgroundImage: string; description: string }>,
) {
  return request<AdminCommunityVo>({
    url: `/admin/communities/${id}`,
    method: 'PUT',
    data,
  });
}

// ===== P2-26 圈子审核 =====
export function approveCommunityAdmin(id: string) {
  return request<AdminCommunityVo>({ url: `/admin/communities/${id}/approve`, method: 'POST' });
}
export function rejectCommunityAdmin(id: string, reason: string) {
  return request<AdminCommunityVo>({
    url: `/admin/communities/${id}/reject`,
    method: 'POST',
    data: { reason },
  });
}

// ===== P2-26 全局配置 =====
export interface AppConfigVo {
  key: string;
  value: unknown;
  updatedAt: string;
  updatedBy: string | null;
}
export function getAppSettings(): Promise<AppConfigVo[]> {
  return request<AppConfigVo[]>({ url: '/admin/settings' });
}
export function updateAppSetting(key: string, value: unknown): Promise<AppConfigVo> {
  return request<AppConfigVo>({
    url: `/admin/settings/${encodeURIComponent(key)}`,
    method: 'PUT',
    data: { value },
  });
}

// ===== P0-28 版块体系管理（分区 BoardGroup + 版块 Board 树，全局配置） =====
export interface AdminBoardNodeVo {
  id: string;
  name: string;
  intro: string | null;
  logo: string | null;
  parentId: string | null;
  sortOrder: number;
  status: 'ENABLED' | 'DISABLED';
  createdAt: string;
  children: AdminBoardNodeVo[];
}
export interface AdminBoardGroupVo {
  id: string;
  name: string;
  intro: string | null;
  sortOrder: number;
  status: 'ENABLED' | 'DISABLED';
  createdAt: string;
  boards: AdminBoardNodeVo[];
}
export function listBoardsAdmin(): Promise<AdminBoardGroupVo[]> {
  return request<AdminBoardGroupVo[]>({ url: '/admin/boards' });
}
export function createBoardGroupAdmin(data: { name: string; intro?: string | null; sortOrder?: number }) {
  return request<AdminBoardGroupVo>({ url: '/admin/board-groups', method: 'POST', data });
}
export function updateBoardGroupAdmin(
  id: string,
  data: Partial<{ name: string; intro: string | null; sortOrder: number; status: string }>,
) {
  return request<AdminBoardGroupVo>({ url: `/admin/board-groups/${id}`, method: 'PUT', data });
}
export function toggleBoardGroupAdmin(id: string, enabled: boolean) {
  return request<AdminBoardGroupVo>({ url: `/admin/board-groups/${id}/toggle`, method: 'POST', data: { enabled } });
}
export function createBoardAdmin(data: {
  groupId: string;
  parentId?: string | null;
  name: string;
  intro?: string | null;
  logo?: string | null;
  sortOrder?: number;
}) {
  return request<AdminBoardNodeVo>({ url: '/admin/boards', method: 'POST', data });
}
export function updateBoardAdmin(
  id: string,
  data: Partial<{ groupId: string; parentId: string | null; name: string; intro: string | null; logo: string | null; sortOrder: number; status: string }>,
) {
  return request<AdminBoardNodeVo>({ url: `/admin/boards/${id}`, method: 'PUT', data });
}
export function toggleBoardAdmin(id: string, enabled: boolean) {
  return request<AdminBoardNodeVo>({ url: `/admin/boards/${id}/toggle`, method: 'POST', data: { enabled } });
}

// ===== P21-04 热搜词商业标记（管理端配置 business 圆点，GLOBAL_OPERATIONS） =====
export interface AdminHotSearchVo {
  id: string;
  keyword: string;
  count: number;
  isBusiness: boolean;
  updatedAt: string;
}
export function listHotSearchesAdmin(keyword?: string) {
  const qs = keyword ? `?keyword=${encodeURIComponent(keyword)}` : '';
  return request<AdminHotSearchVo[]>({ url: `/admin/hot-searches${qs}` });
}
export function updateHotSearchBusinessAdmin(id: string, isBusiness: boolean) {
  return request<AdminHotSearchVo>({
    url: `/admin/hot-searches/${id}/business`,
    method: 'PUT',
    data: { isBusiness },
  });
}

// ===== P22-04 跑腿管理（权限 errand.manage：订单下架 / 关单审核 / 跑者资格 / 计价规则） =====
export type AdminErrandState =
  | 'PENDING_PAY'
  | 'WAITING_TAKE'
  | 'WAITING_PICKUP'
  | 'DELIVERING'
  | 'WAITING_CONFIRM'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'CLOSE_AUDIT';
export type AdminErrandType = 'ERRAND' | 'HELP';
export type AdminErrandCargoType = 'express' | 'takeout' | 'other';
export type AdminErrandRunnerStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED';
export type AdminErrandRunnerAction = 'APPROVE' | 'REJECT' | 'DISABLE' | 'ENABLE';

export interface AdminErrandUserVo {
  id: string;
  nickname: string;
  avatarUrl: string | null;
}

export interface AdminErrandCargo {
  type: AdminErrandCargoType;
  express?: {
    small?: { count?: number } | null;
    medium?: { count?: number } | null;
    large?: { count?: number } | null;
  } | null;
  takeout?: { count?: number } | null;
  other?: { desc?: string } | null;
  weight?: number;
}

export interface AdminErrandDeliveryRequirement {
  gender?: number;
  upstairs?: number;
  elevator?: number;
  floors?: string;
}

export interface AdminErrandAddressSnapshot {
  username?: string;
  gender?: number;
  phone?: string;
  addressName?: string;
  address?: string;
  detail?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface AdminErrandPrivateInfo {
  content?: string;
  images?: string[];
}

export interface AdminErrandPriceItem {
  key: string;
  name: string;
  value: string;
}

export interface AdminErrandPricingSnapshot {
  type: AdminErrandType;
  distance: number;
  distanceKm: string;
  initPrice: string;
  cargoPrice: string;
  distancePrice: string;
  floorPrice: string;
  weightPrice: string;
  timePrice: string;
  bounty: string;
  totalPrice: string;
  totalFen: number;
  runnerIncomeFen: number;
  runnerIncome: string;
  priceList: AdminErrandPriceItem[];
}

export interface AdminErrandOrderVo {
  id: string;
  orderNo: string;
  type: AdminErrandType;
  typeText: string;
  state: AdminErrandState;
  stateText: string;
  stateCode: number;
  authorId: string;
  runnerId: string | null;
  author: AdminErrandUserVo | null;
  runner: AdminErrandUserVo | null;
  cargo: AdminErrandCargo | null;
  deliveryRequirement: AdminErrandDeliveryRequirement | null;
  startPoint: AdminErrandAddressSnapshot | null;
  endPoint: AdminErrandAddressSnapshot | null;
  amount: string;
  bounty: string;
  summary: string;
  expireAt: string | null;
  takenAt: string | null;
  finishTime: string | null;
  cancelReason: string | null;
  closeReason: string | null;
  takenDownAt: string | null;
  takenDownReason: string | null;
  createdAt: string;
  updatedAt: string;
  // 仅详情接口返回的完整审核字段
  runnerIncome?: string;
  pricing?: AdminErrandPricingSnapshot | null;
  remark?: string | null;
  privateInfo?: AdminErrandPrivateInfo | null;
  expiredHour?: number;
  paidAt?: string | null;
  pickUpImage?: string | null;
  pickUpTime?: string | null;
  deliveryImage?: string | null;
  deliveryTime?: string | null;
  cancelTime?: string | null;
  closeImage?: string | null;
  closePrevState?: AdminErrandState | null;
  closedBy?: string | null;
  closeReviewNote?: string | null;
  paymentOrderId?: string | null;
  settled?: boolean;
  settledAt?: string | null;
  takenDownBy?: string | null;
}

export interface AdminErrandOrderActionResult extends AdminErrandOrderVo {
  refundStatus?: string | null;
  refundDetailStatus?: string | null;
}

export interface AdminErrandOrderPageVo {
  list: AdminErrandOrderVo[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminErrandOrderListQuery {
  state?: string;
  type?: AdminErrandType;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export function listErrandOrdersAdmin(query: AdminErrandOrderListQuery = {}): Promise<AdminErrandOrderPageVo> {
  const params: string[] = [];
  if (query.state) params.push(`state=${encodeURIComponent(query.state)}`);
  if (query.type) params.push(`type=${encodeURIComponent(query.type)}`);
  if (query.keyword) params.push(`keyword=${encodeURIComponent(query.keyword)}`);
  if (query.page !== undefined) params.push(`page=${query.page}`);
  if (query.pageSize !== undefined) params.push(`pageSize=${query.pageSize}`);
  return request<AdminErrandOrderPageVo>({
    url: `/admin/errand/orders${params.length ? `?${params.join('&')}` : ''}`,
  });
}

export function getErrandOrderAdmin(id: string): Promise<AdminErrandOrderVo> {
  return request<AdminErrandOrderVo>({ url: `/admin/errand/orders/${encodeURIComponent(id)}` });
}

export function takedownErrandOrderAdmin(id: string, reason: string): Promise<AdminErrandOrderActionResult> {
  return request<AdminErrandOrderActionResult>({
    url: `/admin/errand/orders/${encodeURIComponent(id)}/takedown`,
    method: 'POST',
    data: { reason },
  });
}

export function reviewErrandCloseAdmin(
  id: string,
  approve: boolean,
  note?: string,
): Promise<AdminErrandOrderActionResult> {
  return request<AdminErrandOrderActionResult>({
    url: `/admin/errand/orders/${encodeURIComponent(id)}/close-review`,
    method: 'POST',
    data: { approve, note },
  });
}

export interface AdminErrandRunnerVo {
  id: string;
  userId: string;
  realName: string;
  phone: string;
  studentNo: string | null;
  status: AdminErrandRunnerStatus;
  enabled: boolean;
  agreementVersion: string;
  agreementOutdated: boolean;
  agreedAt: string;
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
  user?: AdminErrandUserVo;
}

export interface AdminErrandRunnerPageVo {
  list: AdminErrandRunnerVo[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminErrandRunnerListQuery {
  status?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export function listErrandRunnersAdmin(query: AdminErrandRunnerListQuery = {}): Promise<AdminErrandRunnerPageVo> {
  const params: string[] = [];
  if (query.status) params.push(`status=${encodeURIComponent(query.status)}`);
  if (query.keyword) params.push(`keyword=${encodeURIComponent(query.keyword)}`);
  if (query.page !== undefined) params.push(`page=${query.page}`);
  if (query.pageSize !== undefined) params.push(`pageSize=${query.pageSize}`);
  return request<AdminErrandRunnerPageVo>({
    url: `/admin/errand/runners${params.length ? `?${params.join('&')}` : ''}`,
  });
}

export function reviewErrandRunnerAdmin(
  id: string,
  action: AdminErrandRunnerAction,
  note?: string,
): Promise<AdminErrandRunnerVo> {
  return request<AdminErrandRunnerVo>({
    url: `/admin/errand/runners/${encodeURIComponent(id)}/review`,
    method: 'POST',
    data: { action, note },
  });
}

export interface AdminErrandPricingRules {
  initPrice: number;
  freeDistanceMeters: number;
  perKmPrice: number;
  cargoTypeFee: { express: number; takeout: number; other: number };
  parcelFee: { small: number; medium: number; large: number };
  takeoutFeePerItem: number;
  freeWeightKg: number;
  perKgPrice: number;
  floorPricePerFloor: number;
  specialTimeFee: number;
  specialTimeStart: number;
  specialTimeEnd: number;
  platformFeeRate: number;
}

export function getErrandPricingAdmin(): Promise<AdminErrandPricingRules> {
  return request<AdminErrandPricingRules>({ url: '/admin/errand/pricing' });
}

export function updateErrandPricingAdmin(rules: AdminErrandPricingRules): Promise<AdminErrandPricingRules> {
  return request<AdminErrandPricingRules>({
    url: '/admin/errand/pricing',
    method: 'PUT',
    data: rules as unknown as Record<string, unknown>,
  });
}
