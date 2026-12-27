import { request } from './request';
import { toReportPayload, type ReportReasonPayload } from './report';

// 表白墙接口类型（与后端 PostVo/CommentVo/FeedResult/PageResult 对齐）
export interface Circle {
  id: string;
  name: string;
  icon: string | null;
}

export type PostVisibility = 'PUBLIC' | 'PRIVATE' | 'DRAFT';

// P0-30 陪诊版块结构化信息（纯信息发布，无接单/支付；仅 boardId=陪诊版块的帖子携带）
export interface PeizhenInfo {
  hospital: string | null; // 就诊医院 ≤50
  visitDate: string | null; // 就诊日期 YYYY-MM-DD
  visitTime: string | null; // 就诊时间 HH:MM
  department: string | null; // 科室 ≤30
  services: string[]; // 需要的服务（挂号/取药/陪同问诊/取报告/接送）
  reward: string | null; // 报酬 ≤30（如「面议」「100元/半天」）
}

export interface PostVo {
  id: string;
  circleId: string;
  authorId: string;
  authorNickname: string;
  authorAvatarUrl: string | null;
  content: string;
  images: string[];
  tags: string[];
  isAnonymous: boolean;
  videoUrl: string | null;
  videoCover: string | null;
  likeCount: number;
  shareCount?: number; // P14 分享次数（转发好友/朋友圈计数）
  liked: boolean;
  hateCount?: number; // P27 踩/反对计数（confession 读路径透出）
  hated?: boolean; // P27 当前用户是否已踩/反对
  commentCount: number;
  viewCount: number; // 累计浏览数（PV），详情接口 fire-and-forget 自增
  visibility: PostVisibility;
  status?: 'PENDING' | 'APPROVED' | 'REJECTED'; // P23-06 审核状态（异步图片审核中=PENDING，仅作者可见）
  pinned: boolean; // P2-05 置顶
  featured: boolean; // P2-05 加精
  boosted: boolean; // 内容推广：付费置顶曝光中
  boostUntil: string | null; // 推广到期时间 ISO
  publishAt: string | null; // P2-06 定时发布时间（P24-01 已下线，历史数据兼容字段）
  allowComment: boolean; // P3 开放评论（false=作者关闭评论）
  createdAt: string;
  updatedAt?: string; // CR-008 排序用更新时间（编辑时刷新；列表排序键）
  editedAt: string | null; // P1-10
  platformPublished: boolean;
  boardId: string | null; // P0-30 版块归属；null=未选版块（进「全部」流）
  boardName: string | null; // P0-30 版块名标签
  peizhenInfo: PeizhenInfo | null; // P0-30 陪诊结构化信息（非陪诊帖恒 null）
  tradeStatus?: 'ON_SALE' | 'SOLD' | null; // P22 W2 闲置交易状态（存量/非闲置 null，视为在售）
  isTrade?: boolean; // P22 W2 版块归属闲置交易分区 bg_xianzhi
  hasVote?: boolean; // P0-31 是否带投票（帖子卡小标识；列表/详情均有）
  vote?: PostVoteVo | null; // P0-31 投票详情（仅详情接口返回；列表恒 null）
  recentLikers?: RecentLikerVo[]; // P0-31 点赞墙：最近 8 个点赞者（仅详情接口返回）
  recentRewarders?: RecentRewarderVo[]; // P0-32 赞赏墙：最近 8 个赞赏者头像（仅详情接口返回）
  // P7 人品赞赏（帖子维度，与 P0-32 人民币 PostReward 隔离）
  admireCount?: number; // 赞赏人数（去重）
  admireTotal?: number; // 累计获得人品赞赏
  admired?: boolean; // 当前用户已赞赏该帖
  recentAdmirers?: RecentAdmirerVo[]; // 最近 8 个赞赏者公开资料（仅详情接口返回）
  isAuthor?: boolean; // 当前用户是否帖子作者（仅详情接口返回；匿名帖 authorId 为空时仍可判定本人）
  canManage?: boolean; // P24-05 平台管理员或帖子所属社团 ADMIN（详情接口返回；评论/帖子管理删除入口）
}

// P7 人品赞赏者公开信息（头像昵称 + isMe；无 phone/wechat）
export interface RecentAdmirerVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isMe: boolean;
}

// P0-32 赞赏者公开信息（实名/匿名帖均返回公开头像昵称 + isMe，无 phone/wechat）
export interface RecentRewarderVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isMe: boolean;
}

// P0-32 赞赏用户列表分页结果（游标 = 赞赏时间倒序）
export interface PostRewardersResult {
  list: RecentRewarderVo[];
  total: number;
  nextCursor: string | null;
  hasMore: boolean;
}

// P0-31 点赞者公开信息（后端只透出 id/昵称/头像 + isMe 高亮标识，无 phone/wechat）
export interface RecentLikerVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isMe: boolean;
}

// P0-31 点赞用户列表分页结果（游标 = 点赞时间倒序）
export interface PostLikersResult {
  list: RecentLikerVo[];
  total: number;
  nextCursor: string | null;
  hasMore: boolean;
}

// P0-31/P3 投票详情（百分比/过期态后端算好，前端零表达式）
export interface PostVoteOptionVo {
  index: number;
  text: string;
  image?: string | null; // P3 选项图 URL（null=无图）
  count: number;
  percent: number;
}

export interface PostVoteVo {
  title?: string; // 投票主题（服务端 PostVote.title，旧数据为空串；前端空则兜底「投票」）
  type?: 1 | 2; // P3 投票类型：1=单选 2=多选（旧数据兜底 1）
  multiple?: boolean; // P3 type === 2
  options: PostVoteOptionVo[];
  totalCount: number;
  myOptionIndex: number | null;
  myOptionIndexes?: number[]; // P3 多选选择下标列表
  status: 'active' | 'ended';
  expired: boolean;
  expireAt: string | null;
  createdAt: string;
}

// P0-31/P3 发起投票载荷（2~6 个选项、每项 ≤20 字；expireAt 不传=服务端默认 7 天）
// P3 对齐 DuoRelease：type 1 单选 / 2 多选；optionImages 与 options 下标对齐（空串=无图）；有效期前端按 1~30 天换算 expireAt
export interface PostVotePayload {
  title?: string;
  type?: 1 | 2;
  options: string[];
  optionImages?: string[];
  expireAt?: string;
}

export interface CreatePostPayload {
  content: string;
  images?: string[];
  tags?: string[];
  isAnonymous?: boolean;
  videoUrl?: string;
  videoCover?: string;
  visibility?: PostVisibility; // P1-11（P24-01 起前端仅传 PUBLIC/PRIVATE，草稿走本地 Storage）
  allowComment?: boolean; // P3 开放评论（默认 true）
  boardId?: string | null; // P0-30/P3 版块归属（必选；编辑可省略保持）
  peizhenInfo?: PeizhenInfo | null; // P0-30 陪诊结构化信息（仅陪诊版块；null=清空）
  vote?: PostVotePayload | null; // P0-31 发起投票（仅实名帖；编辑仅可给无投票的帖新增）
  societyId?: string; // P25-W2 社团主页发帖：同时挂到社团（仅创建；服务端校验成员/管理员权限）
}

export interface CommentVo {
  id: string;
  postId: string;
  authorId: string;
  authorNickname: string;
  authorAvatarUrl: string | null;
  content: string;
  image?: string | null; // P6 评论图片（null=无图）
  deleted?: boolean; // P6 评论软删占位（true=已删除）
  parentId: string | null; // P0-10 所属顶级评论；null=顶级评论
  replyToNickname: string | null; // P0-10 被回复用户昵称（"回复@user"）
  replies: CommentVo[]; // 顶级评论：预览回复（最多 3 条，时间升序）；回复：空
  replyCount: number; // P1-01 回复总数（顶级评论有效，回复恒为 0）
  likeCount: number; // P1-02 评论点赞数
  liked: boolean; // P1-02 当前用户是否已赞
  pinned: boolean; // P1-04 热评置顶
  admireCount?: number; // P7 人品赞赏人数（去重）
  admireTotal?: number; // P7 累计获得人品赞赏
  admired?: boolean; // P7 当前用户已赞赏该评论
  createdAt: string;
}

// P6 评论排序（热门/正序/倒序）
export type CommentSort = 'hot' | 'time_asc' | 'time_desc';

// P1-02 评论点赞结果
export interface CommentLikeResult {
  liked: boolean;
  likeCount: number;
}

// P1-05 搜索帖子结果（批次2：新增 nextCursor 游标分页；排序 latest=最新 / hot=热度）
export type PostSearchSort = 'latest' | 'hot';
export interface PostSearchResult { list: PostVo[]; nextCursor: string | null; }
// P1-06 搜索用户结果
export interface UserSearchItem { id: string; nickname: string; avatarUrl: string | null; }
export interface UserSearchResult { list: UserSearchItem[]; }
// P1-07 搜索话题/标签结果
export interface TagSearchItem { tag: string; postCount: number; }
export interface TagSearchResult { list: TagSearchItem[]; }
// P1-07 热搜词
export interface HotKeyword { keyword: string; count: number; isBusiness: boolean; }
export interface HotKeywordsResult { list: HotKeyword[]; }

// P5 搜索聚合（对齐校友圈 8 类型 / 4 排序 / 本校-全网范围）
export type SearchAggregateType =
  | 'timeline'
  | 'trade'
  | 'party'
  | 'media'
  | 'job'
  | 'society'
  | 'file'
  | 'ymt';
export type SearchAggregateSort =
  | 'time'
  | 'hot'
  | 'favor'
  | 'comment_count'
  | 'download_count'
  | 'rate';
export type SearchAggregateRange = 'local' | 'all';
export interface SearchJobItem {
  id: string;
  title: string;
  description: string;
  salary: string;
  location: string;
  merchantShopName: string;
  updatedAt: string;
  platformPublished: boolean;
}
// P11 社团搜索结果（与后端 SearchSocietyItemVo 同构）
export interface SearchSocietyItem {
  id: string;
  name: string;
  logo: string;
  slogan: string | null;
  category: string;
  popularity: number;
  followerCount: number;
  postCount: number;
}
export interface SearchAggregateResult<T = PostVo | SearchJobItem> {
  type: SearchAggregateType;
  sort: SearchAggregateSort;
  range: SearchAggregateRange;
  keyword: string;
  list: T[];
  nextCursor: string | null;
  hasMore: boolean;
  pending?: boolean;
  hint?: string;
  /** P21-04 本校内容不足：range=local 首页结果为空时服务端回退全网结果并置 true */
  localFallback?: boolean;
}

// P1-01 跳转定位结果
export interface LocateResult {
  threadRootId: string;
  page: number;
  pageSize: number;
}

export interface FeedResult {
  list: PostVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PageResult<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface LikeResult {
  liked: boolean;
  likeCount: number;
}

// P27 踩/反对 toggle 结果
export interface HateResult {
  hated: boolean;
  hateCount: number;
}

// P14 分享单页（scene 1154）公开内容结果：帖子（脱敏）+ 评论（脱敏）
export interface SharePostResult {
  post: PostVo;
  comments: CommentVo[];
  total: number;
  page: number;
  pageSize: number;
}

// P14 分享计数结果（onShareTimeline / onShareAppMessage）
export interface ShareCountResult {
  shareCount: number;
  shareTimesIncrement: number;
}

// 圈子
export function listCircles() {
  return request<Circle[]>({ url: '/circles' });
}

// 发帖
export function createPost(circleId: string, payload: CreatePostPayload) {
  return request<PostVo>({
    url: `/circles/${circleId}/posts`,
    method: 'POST',
    data: {
      content: payload.content,
      images: payload.images,
      tags: payload.tags,
      isAnonymous: payload.isAnonymous,
      videoUrl: payload.videoUrl,
      videoCover: payload.videoCover,
      visibility: payload.visibility,
      allowComment: payload.allowComment, // P3 开放评论
      boardId: payload.boardId, // P0-30/P3 版块归属
      peizhenInfo: payload.peizhenInfo, // P0-30 陪诊结构化信息
      vote: payload.vote, // P0-31 发起投票（可空）
      ...(payload.societyId ? { societyId: payload.societyId } : {}), // P25-W2 社团主页发帖（仅传非空）
    },
  });
}

// 圈子内帖子列表
export function listCirclePosts(circleId: string, cursor?: string, limit = 20) {
  const qs = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  return request<FeedResult>({ url: `/circles/${circleId}/posts${qs}` });
}

// 发现流（sort: latest 最新 / hot 热门 / recommend 推荐 / follow 关注流）
// communityId 可选：按圈子过滤（广场表白墙 tab 用）
export function feed(cursor?: string, limit = 20, sort?: 'latest' | 'hot' | 'recommend' | 'follow', communityId?: string) {
  const qs = `?limit=${limit}${sort ? `&sort=${sort}` : ''}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${
    communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''
  }`;
  return request<FeedResult>({ url: `/posts/feed${qs}` });
}

// P2-01 置顶最热帖子（首页顶部横向滚动，全时段 top N）
export function listHotTop(limit = 10) {
  return request<{ list: PostVo[] }>({ url: `/posts/hot-top?limit=${limit}` });
}

// P2-02 今日上头（近 24h 最热，page 分页）
export function listTodayHit(page = 1, pageSize = 20) {
  return request<PageResult<PostVo>>({ url: `/posts/today-hit?page=${page}&pageSize=${pageSize}` });
}

// P2-03 活动专题
export interface ActivityTopicVo {
  id: string;
  title: string;
  coverUrl: string | null;
  description: string | null;
  sortOrder: number;
  createdAt: string;
}
export function listActivityTopics() {
  return request<ActivityTopicVo[]>({ url: '/activity-topics' });
}
export function getActivityTopic(id: string) {
  return request<{ topic: ActivityTopicVo; posts: PostVo[] }>({ url: `/activity-topics/${id}` });
}

// P2-04 校园话题
export interface TopicVo {
  id: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  postCount: number;
  sortOrder: number;
  createdAt: string;
}
export function listTopics() {
  return request<TopicVo[]>({ url: '/topics' });
}
export function getTopic(id: string, page = 1, pageSize = 20) {
  return request<{ topic: TopicVo; posts: PageResult<PostVo> }>({ url: `/topics/${id}?page=${page}&pageSize=${pageSize}` });
}

// 帖子详情
export function getPost(id: string) {
  return request<PostVo>({ url: `/posts/${id}` });
}

// P14 分享单页公开内容（scene 1154 免登录只读；后端复用 visibility，仅返回公开已审核未删帖且脱敏）
export function getSharePost(id: string, shareFrom?: string) {
  const qs = shareFrom ? `?shareFrom=${encodeURIComponent(shareFrom)}` : '';
  return request<SharePostResult>({ url: `/posts/${id}/share${qs}`, silent: true });
}

// P14 分享计数（转发好友/朋友圈调用；返回最新总数与本次增量）
export function countPostShare(id: string) {
  return request<ShareCountResult>({ url: `/posts/${id}/share`, method: 'POST', silent: true });
}

// P24-04 分享海报小程序码（白名单场景：post / party / referral）
// 后端校验目标可见性；scene 仅编码 postId / partyId / 当前用户邀请码，不含作者真实 uid。
export interface SharePosterQrcodeVo {
  type: 'post' | 'party' | 'referral';
  page: string;
  scene: string;
  available: boolean;
  mock: boolean;
  imageBase64: string | null;
  mimeType: 'image/png' | null;
  hint: string;
}

export function getSharePosterQrcode(
  type: 'post' | 'party' | 'referral',
  targetId?: string,
): Promise<SharePosterQrcodeVo> {
  return request<SharePosterQrcodeVo>({
    url: '/share/poster/qrcode',
    method: 'POST',
    data: targetId ? { type, targetId } : { type },
    silent: true,
  });
}

// P14 分享来源参数：对齐逆向分享带 snsId + shareFrom=openid（无 share_token/public_info）
export function getShareFromOpenid(): string {
  try {
    const app = getApp<{ globalData: { user?: { openid?: string } | null } }>();
    return app?.globalData?.user?.openid ?? '';
  } catch {
    return '';
  }
}

export function buildPostSharePath(postId: string): string {
  return `/pages/post-detail/index?snsId=${encodeURIComponent(postId)}&shareFrom=${encodeURIComponent(getShareFromOpenid())}`;
}

export function buildPostShareQuery(postId: string): string {
  return `snsId=${encodeURIComponent(postId)}&shareFrom=${encodeURIComponent(getShareFromOpenid())}`;
}

// 点赞 toggle
export function toggleLike(postId: string) {
  return request<LikeResult>({ url: `/posts/${postId}/like`, method: 'POST' });
}

// P27 踩/反对 toggle（返回最新 hated/hateCount）
export function toggleHate(postId: string) {
  return request<HateResult>({ url: `/posts/${postId}/hate`, method: 'POST' });
}

// P0-31 点赞用户列表（游标分页，点赞时间倒序）
export function listPostLikers(postId: string, cursor?: string, limit = 20) {
  const qs = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  return request<PostLikersResult>({ url: `/posts/${postId}/likers${qs}` });
}

// P0-31/P3 投票（单选传 number 兼容旧调用；多选传 number[]；返回最新投票 VO）
export function castVote(postId: string, optionIndex: number | number[]) {
  const data = Array.isArray(optionIndex) ? { optionIndexes: optionIndex } : { optionIndex };
  return request<PostVoteVo>({ url: `/posts/${postId}/vote`, method: 'POST', data });
}

export function reportPost(postId: string, payload?: ReportReasonPayload) {
  return request({ url: `/posts/${postId}/report`, method: 'POST', data: toReportPayload(payload) });
}

// 评论（P0-10：opts.parentId 回复顶级评论；opts.replyToId 回复具体评论/回复；P6 opts.image 评论图片）
export function createComment(
  postId: string,
  content: string,
  opts?: { parentId?: string; replyToId?: string; image?: string },
) {
  return request<CommentVo>({
    url: `/posts/${postId}/comments`,
    method: 'POST',
    data: {
      content,
      image: opts?.image,
      parentId: opts?.parentId,
      replyToId: opts?.replyToId,
    },
  });
}

// 评论列表（P6 sort：hot 热门 / time_asc 正序 / time_desc 倒序）
export function listComments(postId: string, page = 1, pageSize = 20, sort: CommentSort = 'hot') {
  return request<PageResult<CommentVo>>({
    url: `/posts/${postId}/comments?page=${page}&pageSize=${pageSize}&sort=${sort}`,
  });
}

// P6 删除自己的评论（软删占位）
export function deleteComment(commentId: string) {
  return request<{ deleted: boolean }>({ url: `/comments/${commentId}`, method: 'DELETE' });
}

// P6 举报评论（写入举报队列）；P13 统一原因入参 reasonId/customReason
export function reportComment(commentId: string, payload?: ReportReasonPayload) {
  return request<{ reported: boolean }>({
    url: `/comments/${commentId}/report`,
    method: 'POST',
    data: toReportPayload(payload),
  });
}

// P6 作者置顶/取消置顶评论（仅帖子作者、仅顶级评论）
export function setCommentTop(commentId: string, pinned: boolean) {
  return request<{ id: string; pinned: boolean }>({
    url: `/comments/${commentId}/top`,
    method: 'POST',
    data: { pinned },
  });
}

// P1-01 顶级评论的回复分页（时间升序）
export function listReplies(postId: string, commentId: string, page = 1, pageSize = 10) {
  return request<PageResult<CommentVo>>({
    url: `/posts/${postId}/comments/${commentId}/replies?page=${page}&pageSize=${pageSize}`,
  });
}

// P1-01 评论跳转定位（返回所属顶级评论与所在分页页码）
export function locateComment(postId: string, commentId: string, pageSize = 20) {
  return request<LocateResult>({
    url: `/posts/${postId}/comments/locate?commentId=${encodeURIComponent(commentId)}&pageSize=${pageSize}`,
  });
}

// P1-10 编辑帖子（PUT）
export function editPost(postId: string, payload: CreatePostPayload) {
  return request<PostVo>({
    url: `/posts/${postId}`,
    method: 'PUT',
    data: {
      content: payload.content,
      images: payload.images,
      tags: payload.tags,
      isAnonymous: payload.isAnonymous,
      videoUrl: payload.videoUrl,
      videoCover: payload.videoCover,
      visibility: payload.visibility,
      allowComment: payload.allowComment, // P3 开放评论
      boardId: payload.boardId, // P0-30/P3 版块归属（undefined=不变，null 拒绝 40021）
      peizhenInfo: payload.peizhenInfo, // P0-30 陪诊结构化信息
      vote: payload.vote, // P0-31 发起投票（可空）
    },
  });
}

// P1-10 删除帖子（软删）
export function deletePost(postId: string) {
  return request<{ deleted: boolean }>({ url: `/posts/${postId}`, method: 'DELETE' });
}

// P22 W2 闲置交易：作者标记已售出（SOLD）/ 重新上架（ON_SALE）；仅闲置交易分区帖子
export function updatePostTradeStatus(postId: string, status: 'ON_SALE' | 'SOLD') {
  return request<{ id: string; tradeStatus: 'ON_SALE' | 'SOLD' }>({
    url: `/posts/${postId}/trade-status`,
    method: 'POST',
    data: { status },
  });
}

// 我的表白墙（当前用户发的帖）
export function listMyPosts() {
  return request<{ list: PostVo[] }>({ url: '/posts/mine' });
}

// P1-11 我的草稿 / 私密（P24-01：服务端不再新建草稿，此接口仅兼容读取历史 DRAFT 数据）
export function listMyDrafts(page = 1, pageSize = 20) {
  return request<PageResult<PostVo>>({ url: `/posts/mine/drafts?page=${page}&pageSize=${pageSize}` });
}
export function listMyPrivate(page = 1, pageSize = 20) {
  return request<PageResult<PostVo>>({ url: `/posts/mine/private?page=${page}&pageSize=${pageSize}` });
}

// P1-08 我点赞的帖
export function listMyLikedPosts(page = 1, pageSize = 20) {
  return request<PageResult<PostVo>>({ url: `/posts/mine/liked?page=${page}&pageSize=${pageSize}` });
}
// P1-08 我评论过的帖
export function listMyCommentedPosts(page = 1, pageSize = 20) {
  return request<PageResult<PostVo>>({ url: `/posts/mine/commented?page=${page}&pageSize=${pageSize}` });
}

// P1-02 评论点赞 toggle
export function toggleCommentLike(commentId: string) {
  return request<CommentLikeResult>({ url: `/comments/${commentId}/like`, method: 'POST' });
}

// P1-05/06/07 搜索：帖子 / 用户 / 话题 / 热搜词
export function searchPosts(
  q: string,
  limit = 20,
  communityId?: string,
  sort: PostSearchSort = 'latest',
  cursor?: string,
  filters?: { mediaOnly?: boolean; tradeOnly?: boolean },
) {
  const cid = communityId ? `&communityId=${encodeURIComponent(communityId)}` : '';
  const cur = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
  const media = filters?.mediaOnly ? '&mediaOnly=true' : '';
  const trade = filters?.tradeOnly ? '&tradeOnly=true' : '';
  return request<PostSearchResult>({
    url: `/posts/search?q=${encodeURIComponent(q)}&limit=${limit}&sort=${sort}${cid}${cur}${media}${trade}`,
  });
}
export function searchUsers(q: string, limit = 20) {
  return request<UserSearchResult>({
    url: `/users/search?q=${encodeURIComponent(q)}&limit=${limit}`,
  });
}
export function searchTags(q: string, limit = 20) {
  return request<TagSearchResult>({
    url: `/tags/search?q=${encodeURIComponent(q)}&limit=${limit}`,
  });
}
export function hotKeywords() {
  return request<HotKeywordsResult>({ url: '/search/hot' });
}

// P5 8 类型聚合搜索：type 8 类型 / sort 4 排序（file 另有 download_count/rate）/ range local|all
export function searchAggregate<T = PostVo | SearchJobItem>(
  q: string,
  params: {
    type: SearchAggregateType;
    sort?: SearchAggregateSort;
    range?: SearchAggregateRange;
    communityId?: string;
    cursor?: string;
    limit?: number;
  },
) {
  const parts = [
    `q=${encodeURIComponent(q)}`,
    `type=${encodeURIComponent(params.type)}`,
    `limit=${params.limit ?? 20}`,
  ];
  if (params.sort) parts.push(`sort=${encodeURIComponent(params.sort)}`);
  if (params.range) parts.push(`range=${encodeURIComponent(params.range)}`);
  if (params.communityId) parts.push(`communityId=${encodeURIComponent(params.communityId)}`);
  if (params.cursor) parts.push(`cursor=${encodeURIComponent(params.cursor)}`);
  return request<SearchAggregateResult<T>>({ url: `/search/result?${parts.join('&')}` });
}

// 搜索补齐 阶段4：关键词订阅（列表 / 新增 / 删除）与订阅词命中帖流（游标分页）
export interface SearchSubscriptionVo {
  id: string;
  keyword: string;
  createdAt: string;
}
// 列表接口兼容两种返回形态：直接数组，或 { list: [...] }（后端契约冻结前的兜底归一）
export type SearchSubscriptionListResponse = SearchSubscriptionVo[] | { list: SearchSubscriptionVo[] };

export async function listSearchSubscriptions(): Promise<SearchSubscriptionVo[]> {
  const r = await request<SearchSubscriptionListResponse>({ url: '/search/subscriptions' });
  if (Array.isArray(r)) return r;
  return r && Array.isArray(r.list) ? r.list : [];
}
// 新增关键词：后端幂等（重复返回已有条目）；超上限 / 命中内容安全抛业务错误由 request 层提示
export function createSearchSubscription(keyword: string) {
  return request<SearchSubscriptionVo>({
    url: '/search/subscriptions',
    method: 'POST',
    data: { keyword },
  });
}
// 删除关键词：仅本人可删；id=all 由前端禁止删除
export function deleteSearchSubscription(id: string) {
  return request<{ deleted?: boolean }>({
    url: `/search/subscriptions/${encodeURIComponent(id)}`,
    method: 'DELETE',
  });
}
// 订阅词命中帖流：id 传 'all' 表示全部订阅词聚合流；游标分页（nextCursor / hasMore）
export function getSearchSubscriptionTimeline(id: string, cursor?: string, limit = 20) {
  const qs = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  return request<FeedResult>({
    url: `/search/subscriptions/${encodeURIComponent(id)}/timeline${qs}`,
  });
}
