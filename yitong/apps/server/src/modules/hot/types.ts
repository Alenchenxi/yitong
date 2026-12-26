// P0-33 热榜模块 VO（用户端 GET /hot/ten、/hot/boards、/hot/history）
// 交互对照 reverse/out/duoduo/src/pages/classify 原版实现：
// - 校内十大：排名 + meta（评论/点赞/阅读）+ 标题 + 封面 + 版块标签 + 作者头像/相对时间
// - 热门版块：TOP 徽章 + 版块名 + 活跃度（近 24h 发帖 + 近 24h 评论）+ 最新帖摘要
// - 历史热帖：进入过校内十大前三的帖子（everTop3At 打标），按打标时间倒序、时间机器快照回看

/** 热榜帖子项（校内十大 / 历史热帖共用） */
export interface HotPostItemVo {
  id: string;
  /** 正文（前端单行/两行截断展示，不另做摘要字段，避免丢失内容） */
  content: string;
  /** 封面图：首图优先，其次视频封面；无图 null */
  cover: string | null;
  /** P21-04 视频字段透出（列表/搜索角标用） */
  videoUrl: string | null;
  videoCover: string | null;
  isVideo: boolean;
  isAnonymous: boolean;
  /** 匿名帖恒为空串，不泄露真实作者 id */
  authorId: string;
  authorNickname: string;
  /** 匿名帖恒为 null */
  authorAvatarUrl: string | null;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  rewardCount: number;
  /** 服务端统一热度分（保留 1 位小数），排序依据 */
  heat: number;
  createdAt: string;
  boardId: string | null;
  boardName: string | null;
}

/** 历史热帖项：在热榜帖基础上带打标时间（用于按日分组与时间机器快照） */
export interface HotHistoryItemVo extends HotPostItemVo {
  /** 首次进入校内十大前三的时间（ISO） */
  everTop3At: string;
}

/** 校内十大结果（固定 Top 10） */
export interface HotTenResult {
  list: HotPostItemVo[];
}

/** 热门版块项（活跃度 = 近 24h 新帖 + 近 24h 评论，原版 dailyData.total_amount 口径） */
export interface HotBoardItemVo {
  id: string;
  name: string;
  /** P21-04 版块 logo 图 URL；为空时前端用版块名首字占位 */
  logo: string | null;
  groupId: string;
  groupName: string;
  /** 当前圈子口径下版块（含启用子版块）的已审核公开帖子总数 */
  postCount: number;
  /** 近 24h 新增帖子数 */
  recentPostCount: number;
  /** 近 24h 评论数 */
  recentCommentCount: number;
  /** 活跃度 = recentPostCount + recentCommentCount */
  activityScore: number;
  /** 该版块（含子版块）最新一条帖子 id / 内容 / 时间；无帖为 null */
  lastPostId: string | null;
  lastPostContent: string | null;
  lastPostAt: string | null;
}

export interface HotBoardsResult {
  list: HotBoardItemVo[];
}

/** 历史热帖分页结果（按 everTop3At 倒序，游标分页） */
export interface HotHistoryResult {
  list: HotHistoryItemVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

// ===== P23-01 内容运营深化：趋势榜单（话题 / 活动 / 圈子）=====

/** 热门话题项（校园话题近 7 天帖子热度聚合，仅统计当前圈可见公开已审核帖） */
export interface HotTopicItemVo {
  id: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  /** 当前圈可见公开已审核帖总数（全时段） */
  postCount: number;
  /** 近 7 天新增可见公开帖数 */
  recentPostCount: number;
  /** 近 7 天帖子统一热度分之和（computeHeat，保留 1 位小数） */
  heat: number;
  /** 运营置顶（AppConfig hot.trend_pinned.topics 顺序优先） */
  pinned: boolean;
}

export interface HotTopicsResult {
  list: HotTopicItemVo[];
}

/** 热门活动项（感兴趣 + 报名 + 近期发布加权，仅当前圈可见的公开有效活动） */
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
  /** 标记感兴趣（INTERESTED）人数 */
  interestCount: number;
  /** 正式报名（APPROVED）人数 */
  approvedCount: number;
  /** 活动热度 = 感兴趣×3 + 报名×2 + 近 7 天发布 5 */
  heat: number;
  publishedAt: string | null;
  pinned: boolean;
}

export interface HotActivitiesResult {
  list: HotActivityItemVo[];
}

/** 热门圈子项（仅 ACTIVE 且未删除的公开圈子） */
export interface HotCommunityItemVo {
  id: string;
  name: string;
  logo: string | null;
  category: string;
  description: string | null;
  memberCount: number;
  postCount: number;
  /** 近 7 天新增可见公开帖数 */
  recentPostCount: number;
  /** 圈子活跃度 = 近 7 天新帖×3 + 成员数×0.1（保留 1 位小数） */
  activityScore: number;
  pinned: boolean;
}

export interface HotCommunitiesResult {
  list: HotCommunityItemVo[];
}
