// 表白墙视图对象（脱去内部字段，时间转 ISO 字符串）
// 匿名帖：authorId 置空、authorNickname=anonName、authorAvatarUrl=null（真实 uid 仅后台可追溯）
export type PostVisibility = 'PUBLIC' | 'PRIVATE' | 'DRAFT';

// P22 W2 闲置交易状态（仅闲置交易分区 bg_xianzhi 下的帖子有意义；null=未标记/存量帖，前端视为在售）
export type TradeStatusVo = 'ON_SALE' | 'SOLD';

// P0-30 陪诊版块结构化信息（纯信息发布，无接单/支付；映射器见 peizhen.ts）
export type PeizhenInfoVo = {
  hospital: string | null;
  visitDate: string | null;
  visitTime: string | null;
  department: string | null;
  services: string[];
  reward: string | null;
};

export interface PostVo {
  id: string;
  circleId: string;
  platformPublished: boolean;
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
  hateCount?: number; // P27 踩/反对计数（confession 读路径恒透出；board/square 列表副本未带时缺省）
  shareCount: number; // P14 分享次数（转发好友/朋友圈计数）
  liked: boolean; // 当前用户是否已赞
  hated?: boolean; // P27 当前用户是否已踩/反对（confession 读路径恒透出；board/square 列表副本未带时缺省）
  commentCount: number;
  viewCount: number; // 累计浏览数（PV），详情接口 fire-and-forget 自增
  visibility: PostVisibility; // P1-11
  status?: 'PENDING' | 'APPROVED' | 'REJECTED'; // P23-06 审核状态（异步图片审核中=PENDING，仅作者可见；board/square 公开流副本可不带）
  pinned: boolean; // P2-05 置顶
  featured: boolean; // P2-05 加精
  boosted: boolean; // 内容推广：付费置顶曝光中（boostUntil > now）
  boostUntil: string | null; // 推广到期时间 ISO
  publishAt: string | null; // P2-06 定时发布时间
  allowComment: boolean; // P3 开放评论（false=作者关闭评论）
  createdAt: string;
  updatedAt?: string; // CR-008 排序用更新时间（编辑时刷新；列表排序键）
  editedAt: string | null; // P1-10 最后编辑时间
  boardId: string | null; // P0-30 版块归属；null=未选版块（旧帖/发「全部」流）
  boardName: string | null; // P0-30 版块名（帖子卡标签；版块被删 SetNull 后为 null）
  peizhenInfo: PeizhenInfoVo | null; // P0-30 陪诊结构化信息（非陪诊帖恒 null）
  // P22 W2 闲置交易：tradeStatus 仅闲置分区帖子可能为 ON_SALE/SOLD（存量/非闲置为 null）；isTrade=版块归属闲置交易分区
  // 字段可选（存量调用方如 square.service 副本未带时缺省），confession/board/search 读路径均会透出
  tradeStatus?: TradeStatusVo | null;
  isTrade?: boolean;
  hasVote: boolean; // P0-31 是否带投票（帖子卡小标识用；列表恒有）
  vote?: PostVoteVo | null; // P0-31 投票详情（仅详情接口返回完整数据；列表恒 null）
  recentLikers?: RecentLikerVo[]; // P0-31 点赞墙：最近 8 个点赞者头像（仅详情接口返回）
  rewardCount?: number; // P0-32 赞赏人数（详情接口返回；square/board 列表副本可不带）
  rewardAmount?: string; // P0-32 累计赞赏金额（元，字符串避免精度问题；详情接口返回）
  recentRewarders?: RecentRewarderVo[]; // P0-32 赞赏墙：最近 8 个赞赏者头像（仅详情接口返回）
  // P7 人品赞赏（帖子维度，来源 PointLedger ADMIRE/ADMIRE_INCOME，与人民币 PostReward 隔离）
  admireCount?: number; // 赞赏人数（去重）
  admireTotal?: number; // 累计获得人品赞赏
  admired?: boolean; // 当前用户已赞赏该帖
  recentAdmirers?: RecentAdmirerVo[]; // 最近 8 个赞赏者公开资料（仅详情接口返回）
  isAuthor?: boolean; // 当前用户是否帖子作者（仅详情接口返回；匿名帖 authorId 置空时仍可判定本人，隐藏赞赏入口）
  canManage?: boolean; // P24-05 当前用户是否可管理该帖内容（平台管理员或帖子所属社团 ADMIN；仅详情接口返回，用于评论/帖子管理入口）
}

// P7 人品赞赏者公开信息（头像昵称 + isMe；无 phone/wechat）
export interface RecentAdmirerVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isMe: boolean;
}

// P0-31 点赞者公开信息（实名帖点赞者展示公开资料；不返回 phone/wechat 等私密字段）
export interface RecentLikerVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isMe: boolean; // 当前请求用户已点赞标识（头像墙高亮用）
}

// P0-31 点赞用户列表分页结果（游标 = 点赞时间倒序）
export interface PostLikersResult {
  list: RecentLikerVo[];
  total: number; // 帖子点赞总数（与 Post.likeCount 同源）
  nextCursor: string | null;
  hasMore: boolean;
}

// P0-32 赞赏者公开信息（实名/匿名帖均返回赞赏者公开头像昵称：打赏对象是帖子、收款方是平台，不构成作者去匿名化——已确认设计）
export interface RecentRewarderVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isMe: boolean; // 当前请求用户已赞赏标识（头像墙高亮用）
}

// P0-32 赞赏用户列表分页结果（游标 = 赞赏时间倒序；形态与点赞墙一致）
export interface PostRewardersResult {
  list: RecentRewarderVo[];
  total: number; // 帖子赞赏总人数（与 Post.rewardCount 同源）
  nextCursor: string | null;
  hasMore: boolean;
}

// P0-31/P3 投票详情 VO（百分比/过期态均在服务端算好，前端零表达式）
export interface PostVoteOptionVo {
  index: number; // 选项下标（投票提交回传）
  text: string; // 选项文案
  image: string | null; // P3 选项图 URL（null=无图）
  count: number; // 该项票数
  percent: number; // 该项百分比（0-100 整数；总票数 0 时恒 0）
}

export interface PostVoteVo {
  title: string; // 投票主题（存量/未填兜底空串）
  type: 1 | 2; // P3 投票类型：1=单选 2=多选
  multiple: boolean; // type === 2
  options: PostVoteOptionVo[];
  totalCount: number; // 总投票人数（去重用户数）
  myOptionIndex: number | null; // 当前用户的选择（兼容旧前端：单选/多选首选项；null=未投）
  myOptionIndexes: number[]; // P3 当前用户的选择下标列表（多选为多值）
  status: 'active' | 'ended'; // 过期态由 expireAt 派生
  expired: boolean; // status === 'ended'
  expireAt: string | null; // 截止时间 ISO（null=永久有效）
  createdAt: string;
}

export interface CommentVo {
  id: string;
  postId: string;
  authorId: string;
  authorNickname: string;
  authorAvatarUrl: string | null;
  content: string;
  image: string | null; // P6 评论图片 URL（null=无图）
  deleted: boolean; // P6 评论软删占位（true=已删除，content 已被替换为占位文案）
  parentId: string | null; // P0-10 所属顶级评论；null=顶级评论
  replyToNickname: string | null; // P0-10 被回复用户昵称（"回复@user"展示）；null=回复顶级评论作者或顶级评论本身
  replies: CommentVo[]; // 顶级评论：预览回复（最多 3 条，时间升序）；回复：空数组
  replyCount: number; // P1-01 回复总数（顶级评论有效，回复恒为 0）
  likeCount: number; // P1-02 评论点赞数
  liked: boolean; // P1-02 当前用户是否已赞
  pinned: boolean; // P1-04 热评置顶（true=被自动/人工置顶）
  admireCount: number; // P7 人品赞赏人数（去重）
  admireTotal: number; // P7 累计获得人品赞赏
  admired: boolean; // P7 当前用户已赞赏该评论
  createdAt: string;
}

// P1-01 跳转定位：目标评论所属顶级评论 + 其在顶级分页中的页码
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

export interface HateResult {
  hated: boolean;
  hateCount: number;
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

// P14 分享单页（scene 1154）公开内容结果：帖子（脱敏）+ 评论（脱敏，顶级评论第一页）
export interface SharePostResult {
  post: PostVo;
  comments: CommentVo[];
  total: number; // 顶级评论总数
  page: number;
  pageSize: number;
}

// P14 分享计数结果（对齐逆向 onTimelineShare 的 share_times_increment 语义）
export interface ShareCountResult {
  shareCount: number;
  shareTimesIncrement: number;
}
