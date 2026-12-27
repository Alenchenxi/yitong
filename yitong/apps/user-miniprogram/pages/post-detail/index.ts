import type { AppInstance } from '../../app';
import {
  getPost,
  listComments,
  listReplies,
  locateComment,
  createComment,
  deleteComment,
  reportComment,
  setCommentTop,
  toggleLike,
  toggleCommentLike,
  reportPost,
  editPost,
  deletePost,
  updatePostTradeStatus,
  listPostLikers,
  castVote,
  type PostVo,
  type CommentVo,
  type CommentSort,
  type PostVoteVo,
  type RecentLikerVo,
  type RecentAdmirerVo,
  getSharePost,
  countPostShare,
  getSharePosterQrcode,
  buildPostSharePath,
  buildPostShareQuery,
} from '../../services/confession';
import {
  ADMIRE_PRESETS,
  getPointsSummary,
  admirePost,
  admireComment,
  type AdmireTargetType,
  type AdmireResultVo,
} from '../../services/reward';
import { checkFavorite, toggleFavorite } from '../../services/favorite';
import { reportShareTask } from '../../services/points';
import { toggleFollow } from '../../services/follow';
import { uploadImage } from '../../services/upload';
import { formatTime } from '../../utils/auth';
import { isSinglePageMode } from '../../utils/single-page';
import {
  drawPostPoster,
  planPostPosterHeight,
  resolvePosterCanvas,
  resolvePosterPalette,
  resolvePosterQrFile,
  showPosterActionSheet,
  type PostPosterInput,
  type PosterHost,
} from '../../utils/poster';
import type { ReportSheetInstance, ReportSubmitDetail } from '../../services/report';

// 行内四档评论排序（对齐逆向）：后端仅支持 hot / time_asc / time_desc，赞数与评论均映射 hot 降级
const COMMENT_SORT_TABS: Array<{ tab: number; label: string; sort: CommentSort }> = [
  { tab: 1, label: '赞数', sort: 'hot' },
  { tab: 2, label: '评论', sort: 'hot' },
  { tab: 3, label: '最早', sort: 'time_asc' },
  { tab: 4, label: '最新', sort: 'time_desc' },
];

// P0-30 陪诊信息小卡：TS 预计算展示行（WXML 无表达式，标签+值拼好整行透出）
// P0-31 投票卡视图：myOptionIndex/votable/expired 在 TS 预计算；barStyle 拼好 width 百分比串
interface VoteOptionView {
  index: number;
  text: string;
  image: string | null; // P3 选项图 URL（null=无图）
  count: number;
  percent: number;
  barStyle: string; // 'width:42%'（WXML 禁对象字面量/方法调用，TS 拼好）
  mine: boolean; // 我的选项
  selected: boolean; // P3 多选预选态（未提交前）
  result: boolean; // 批2阶段5：投后/截止展示进度条+序号+百分比；否则 radio 形态
  label: string; // 预计算展示文案（result ? '1. 选项' : '选项'）
  percentText: string; // 预计算百分比串（'42%'）
}
interface VoteCardView {
  title: string; // 批2阶段5 投票主题（空则「投票」）
  multiple: boolean; // P3 是否多选
  options: VoteOptionView[];
  totalCount: number;
  totalText: string; // 预计算「N人参与」
  voted: boolean; // 当前用户已投（myOptionIndexes 非空）
  votable: boolean; // 未投 && 未截止（可点选投票）
  expired: boolean;
  statusText: string; // 单选 / 多选 / 已投 / 已截止
  expireText: string; // '' / 'N 天后截止' / '已于 x 截止'
}
type PostVoView = Omit<PostVo, 'vote'> & {
  timeText: string;
  updatedText: string;
  imgLayout: '' | 'one' | 'two' | 'three';
  favorited?: boolean;
  tracked?: boolean; // P6 马住（post_track）
  following?: boolean;
  peizhenLines: string[];
  vote: VoteCardView | null; // P0-31 投票卡视图
  recentLikers: RecentLikerVo[]; // P0-31 点赞墙最近头像（后端已带 isMe）
  recentAdmirers: RecentAdmirerVo[]; // P7 人品赞赏墙最近头像（后端已带 isMe）
  admireSummaryText: string; // P7 「N 人已赞赏 · 共获得 X 人品赞赏」（WXML 零表达式，TS 预计算）
  admireActionText: string; // P7 操作栏「已赞赏 X / 赞赏 X / 赞赏」
  admireBarText: string; // P18-1 操作栏对齐逆向：有数显数字，无数显「赞赏」
  shareActionText: string; // P14 操作栏分享数（>0 显示格式化数量，否则「分享」）
  likeCountText: string; // P18-1 点赞数展示（超千 1.2k，TS 预计算）
  likeWallVisible: boolean; // P18-1 点赞墙可见（likeCount > 0）
  arrowClass: string; // P18-1 操作栏箭头类名：点赞墙可见指向点赞墙，否则 comment-arrow 指向评论区
  isSold: boolean; // P22 W2 闲置交易：已售出（置灰 + 标记）
  isTrade: boolean; // P22 W2 版块归属闲置交易分区（作者显示交易状态切换）
  tradeActionText: string; // P22 W2 作者操作按钮文案：标记已售出 / 重新上架
  tradeStatusText: string; // P22 W2 交易状态文案：已售出 / 在售
  auditBannerText: string; // P23-06 异步图片审核提示文案（非作者/已通过为空串）
  auditBannerType: '' | 'pending' | 'rejected'; // P23-06 审核提示样式类型
};

// P1-01 回复分页：replyPage=下一个待加载页（1=尚未展开，先拉第 1 页替换预览）；replyLoading=展开加载中
interface CommentView {
  id: string;
  postId: string;
  authorId: string;
  authorNickname: string;
  authorAvatarUrl: string | null;
  content: string;
  image: string | null; // P6 评论图片
  deleted: boolean; // P6 评论软删占位
  parentId: string | null;
  replyToNickname: string | null;
  replies: CommentView[];
  replyCount: number;
  likeCount: number;
  liked: boolean;
  pinned: boolean;
  admireCount: number; // P7 人品赞赏人数（去重）
  admireTotal: number; // P7 累计获得人品赞赏
  admired: boolean; // P7 当前用户已赞赏该评论
  admireActionText: string; // P7 评论操作行「已赞赏 X / 赞赏 X / 赞赏」
  replyPage: number;
  replyLoading: boolean;
  createdAt: string;
  timeText: string;
  isPostAuthor: boolean; // P18-1 评论/回复作者是否为帖子作者（「楼主」标签）
  likeCountText: string; // P18-1 点赞数展示（超千 1.2k，TS 预计算）
}

// P0-10 回复态：parentId=顶级评论；replyToId=被回复的具体评论（回复顶级评论作者时 undefined）；nickname=展示用
interface ReplyState {
  parentId: string;
  replyToId?: string;
  nickname: string;
}

interface PageData {
  theme: 'light' | 'dark'; // P4 主题骨架：根节点 theme-{{theme}} 驱动 --color-* / --yt-* 变量
  onDark: boolean;
  themeColorName: string;
  themeColor: string;
  posterCanvasWidth: number; // P24-04 离屏海报画布（按 windowWidth 换算 px）
  posterCanvasHeight: number;
  bodyScrollTop: number; // 几何隔离骨架：scroll-view 内滚位置（锚点定位走 scroll-top）
  post: PostVoView | null;
  commentList: CommentView[];
  page: number;
  pageSize: number;
  total: number; // 顶级评论数（分页用）
  hasMore: boolean;
  loading: boolean;
  tradeStatusUpdating: boolean; // P22 W2 交易状态切换提交中
  commentText: string;
  sending: boolean;
  focus: boolean;
  reply: ReplyState | null;
  anchorId: string; // P1-01 定位高亮的评论/回复 id
  isAuthor: boolean; // P1-10 当前用户是否为帖子作者
  canManage: boolean; // P24-05 平台管理员/帖子所属社团管理员（评论/帖子管理删除入口）
  singlePage: boolean; // P14 朋友圈单页模式（scene 1154）：免登录只读正文
  notFound: boolean; // P0-31 分享进入的帖子已删除/下架（20003）明确状态
  singlePageGuide: boolean; // P14 单页模式缺少 snsId/id 时的兜底引导
  hideComment: boolean; // P14 单页未登录且评论≥3：隐藏评论列表显示「查看全部评论须授权登录」授权墙
  loadError: boolean; // P14 单页公开接口非 20003 加载失败：展示错误态与重试按钮
  likersVisible: boolean; // P0-31 点赞用户列表半屏弹层
  likersList: RecentLikerVo[];
  likersTotal: number;
  likersLoading: boolean;
  likersHasMore: boolean;
  likersNextCursor: string;
  voting: boolean; // P0-31 投票请求中（防连点）
  voteRefreshing: boolean; // 批2阶段5 投票结果刷新/加载中
  voteRefreshFailed: boolean; // 批2阶段5 投票结果刷新失败（展示重试按钮）
  // P7 人品赞赏（逆向 components/admireRP：预设 20/66/99/233 + 自定义金额）
  admireSheetVisible: boolean;
  admireSheetTitle: string;
  admireTargetType: AdmireTargetType;
  admireTargetId: string;
  admirePresets: number[];
  selectedAdmireIndex: number; // -1 = 自定义金额
  customAdmireValue: string;
  admireAllScore: number; // 当前用户人品余额
  admireScoreLoaded: boolean;
  admiring: boolean; // 请求中防连点
  // P6 评论排序 / 大字号 / 评论图片 / 当前用户 id
  commentSort: CommentSort;
  commentSortText: string;
  commentSortTab: number; // 行内四档排序高亮：1 赞数 / 2 评论 / 3 最早 / 4 最新
  bigFont: boolean;
  commentImageUrl: string;
  uploadingCommentImage: boolean;
  myUserId: string;
  reportSheetVisible: boolean; // P13 返工：举报弹层打开时隐藏底部原生输入栏
  likeWallExpanded: boolean; // P18-1 点赞墙展开全部头像（默认收起单行 7 个）
}

function calcImgLayout(n: number): '' | 'one' | 'two' | 'three' {
  if (n <= 0) return '';
  if (n === 1) return 'one';
  if (n <= 4) return 'two';
  return 'three';
}

// P0-31/P3 投票卡视图：数值/文案全在 TS 算好（百分比串、状态、截止文案；多选/选项图对齐 DuoRelease）
function toVoteView(v: PostVoteVo | null | undefined): VoteCardView | null {
  if (!v) return null;
  const multiple = v.multiple === true || v.type === 2;
  const mineIndexes =
    v.myOptionIndexes && v.myOptionIndexes.length > 0
      ? v.myOptionIndexes
      : v.myOptionIndex !== null && v.myOptionIndex !== undefined
        ? [v.myOptionIndex]
        : [];
  const voted = mineIndexes.length > 0;
  const votable = !v.expired && !voted;
  const showResult = voted || v.expired; // 投后/截止展示结果；未投且未截止展示 radio 选项
  const statusText = v.expired ? '已截止' : voted ? '已投' : multiple ? '多选' : '单选';
  let expireText = '';
  if (v.expireAt) {
    expireText = v.expired ? `已于 ${formatTime(v.expireAt)} 截止` : `${formatTime(v.expireAt)} 截止`;
  }
  return {
    title: (v.title ?? '').trim() || '投票',
    multiple,
    options: v.options.map((o) => ({
      index: o.index,
      text: o.text,
      image: o.image ?? null,
      count: o.count,
      percent: o.percent,
      barStyle: `width:${o.percent}%`,
      mine: mineIndexes.includes(o.index),
      selected: false,
      result: showResult,
      label: showResult ? `${o.index + 1}. ${o.text}` : o.text,
      percentText: `${o.percent}%`,
    })),
    totalCount: v.totalCount,
    totalText: `${v.totalCount}人参与`,
    voted,
    votable,
    expired: v.expired,
    statusText,
    expireText,
  };
}

// P18-1 计数格式化：满千显示 1.2k（TS 预计算，WXML 零方法调用）
function formatCount(n: number): string {
  const safe = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  if (safe >= 1000) return `${(safe / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(safe);
}

// P18-1 点赞墙可见性 / 操作栏箭头类名（点赞墙可见时指向点赞墙，否则指向评论区）
function buildLikeFields(likeCount: number): { likeCountText: string; likeWallVisible: boolean; arrowClass: string } {
  const visible = likeCount > 0;
  return {
    likeCountText: formatCount(likeCount),
    likeWallVisible: visible,
    arrowClass: visible ? '' : 'comment-arrow',
  };
}

// P22 W2 闲置交易：已售出标记 / 作者操作文案（WXML 零表达式，TS 预计算；存量 null 视为在售）
function buildTradeFields(tradeStatus: 'ON_SALE' | 'SOLD' | null | undefined): {
  isSold: boolean;
  tradeActionText: string;
  tradeStatusText: string;
} {
  const isSold = tradeStatus === 'SOLD';
  return {
    isSold,
    tradeActionText: isSold ? '重新上架' : '标记已售出',
    tradeStatusText: isSold ? '已售出' : '在售',
  };
}

function toPostView(p: PostVo, favorited?: boolean, tracked?: boolean): PostVoView {
  const isUpdated = !!p.updatedAt && p.updatedAt !== p.createdAt;
  // P0-30 陪诊信息小卡行（标签+值拼好；字段可空，只显示已填项）
  const info = p.peizhenInfo;
  const peizhenLines: string[] = [];
  if (info) {
    if (info.hospital) peizhenLines.push(`就诊医院：${info.hospital}`);
    if (info.visitDate || info.visitTime) {
      peizhenLines.push(`就诊时间：${info.visitDate ?? ''}${info.visitDate && info.visitTime ? ' ' : ''}${info.visitTime ?? ''}`);
    }
    if (info.department) peizhenLines.push(`科室：${info.department}`);
    if (info.services && info.services.length > 0) peizhenLines.push(`需要的服务：${info.services.join('、')}`);
    if (info.reward) peizhenLines.push(`报酬：${info.reward}`);
  }
  return {
    ...p,
    favorited,
    tracked,
    timeText: formatTime(p.createdAt),
    updatedText: isUpdated && p.updatedAt ? formatTime(p.updatedAt) : '', // CR-008 编辑过的帖子所有人可见更新时间
    imgLayout: calcImgLayout(p.images.length),
    peizhenLines,
    vote: toVoteView(p.vote), // P0-31 投票卡视图
    recentLikers: p.recentLikers ?? [], // P0-31 点赞墙最近头像
    recentAdmirers: p.recentAdmirers ?? [], // P7 人品赞赏墙最近头像
    admireActionText: buildAdmireActionText(p.admireTotal ?? 0, p.admired === true),
    admireBarText: buildAdmireBarText(p.admireTotal ?? 0),
    admireSummaryText: buildAdmireSummaryText(p.admireCount ?? 0, p.admireTotal ?? 0),
    shareActionText: buildShareActionText(p.shareCount ?? 0),
    ...buildLikeFields(p.likeCount ?? 0),
    ...buildTradeFields(p.tradeStatus),
    auditBannerText:
      p.status === 'PENDING'
        ? '图片审核中，审核通过后其他同学才能看到这条内容'
        : p.status === 'REJECTED'
          ? '内容未通过审核，当前仅自己可见；请修改后重新发布'
          : '',
    auditBannerType: p.status === 'PENDING' ? 'pending' : p.status === 'REJECTED' ? 'rejected' : '',
    isTrade: p.isTrade === true,
  };
}

// P14 分享计数展示（对齐逆向 timelineOperate：shareTimes > 0 显示数字，否则「分享」）
function buildShareActionText(count: number): string {
  return count > 0 ? formatCount(count) : '分享';
}

// P24-04 小程序码 scene：p=<postId>（兼容历史 snsId=<postId>），URL 解码后取值
function parsePostScene(scene?: string): string {
  if (!scene) return '';
  let raw = scene;
  try {
    raw = decodeURIComponent(scene);
  } catch {
    raw = scene;
  }
  const match = /^(?:p|snsId)=([A-Za-z0-9_-]{1,28})$/.exec(raw);
  return match ? match[1] ?? '' : '';
}

// P24-04 海报输入：匿名帖传空头像，海报只展示匿名昵称+主题色首字头像
function buildPostPosterInput(p: PostVoView): PostPosterInput {
  return {
    content: p.content,
    images: p.images ?? [],
    videoUrl: p.videoUrl,
    videoCover: p.videoCover,
    vote: p.vote
      ? {
          title: p.vote.title,
          totalText: p.vote.totalText,
          options: p.vote.options.map((o) => ({ text: o.text, percentText: o.percentText })),
        }
      : null,
    boardName: p.boardName,
    tags: p.tags ?? [],
    authorName: p.authorNickname,
    authorAvatarUrl: p.isAnonymous ? null : p.authorAvatarUrl,
    isAnonymous: p.isAnonymous,
    timeText: p.timeText,
    statsText: p.vote
      ? `${p.vote.totalCount} 人投票`
      : (p.viewCount > 0 ? `${p.viewCount} 人围观` : ''),
  };
}

// P7 人品赞赏操作/汇总文案（WXML 零表达式，TS 预计算）
function buildAdmireActionText(total: number, admired: boolean): string {
  if (total <= 0) return '赞赏';
  return admired ? `已赞赏 ${total}` : `赞赏 ${total}`;
}

// P18-1 操作栏赞赏文案对齐逆向：有数字显数字，无数显「赞赏」（已赞赏态由 active 色表达）
function buildAdmireBarText(total: number): string {
  return total > 0 ? formatCount(total) : '赞赏';
}

function buildAdmireSummaryText(count: number, total: number): string {
  if (count <= 0) return '';
  return `${count} 人已赞赏 · 共获得 ${total} 校园豆赞赏`;
}

function toCommentView(c: CommentVo, postAuthorId = ''): CommentView {
  const admireCount = c.admireCount ?? 0;
  const admireTotal = c.admireTotal ?? 0;
  const admired = c.admired === true;
  return {
    ...c,
    image: c.image ?? null,
    deleted: c.deleted === true,
    admireCount,
    admireTotal,
    admired,
    admireActionText: buildAdmireActionText(admireTotal, admired),
    timeText: formatTime(c.createdAt),
    isPostAuthor: !!postAuthorId && c.authorId === postAuthorId,
    likeCountText: formatCount(c.likeCount ?? 0),
    replyPage: 1,
    replyLoading: false,
    replies: (c.replies ?? []).map((r) => toCommentView(r, postAuthorId)),
  };
}

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    onDark: false,
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    posterCanvasWidth: 375,
    posterCanvasHeight: 500,
    bodyScrollTop: 0,
    post: null,
    commentList: [],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: true,
    loading: false,
    tradeStatusUpdating: false,
    commentText: '',
    sending: false,
    focus: false,
    reply: null,
    anchorId: '',
    isAuthor: false,
    canManage: false, // P24-05 管理员删评/删帖入口
    singlePage: false, // 朋友圈单页模式（scene 1154）：免登录只读正文
    singlePageGuide: false, // 单页模式缺少 snsId/id 的兜底引导
    hideComment: false, // 单页未登录且评论≥3 授权墙
    loadError: false, // 单页加载失败错误态
    notFound: false,
    likersVisible: false,
    likersList: [] as RecentLikerVo[],
    likersTotal: 0,
    likersLoading: false,
    likersHasMore: false,
    likersNextCursor: '',
    voting: false,
    voteRefreshing: false,
    voteRefreshFailed: false,
    // P7 人品赞赏
    admireSheetVisible: false,
    admireSheetTitle: '赞赏',
    admireTargetType: 'POST' as AdmireTargetType,
    admireTargetId: '',
    admirePresets: ADMIRE_PRESETS,
    selectedAdmireIndex: 0,
    customAdmireValue: '',
    admireAllScore: 0,
    admireScoreLoaded: false,
    admiring: false,
    // P6 评论排序 / 大字号 / 评论图片 / 当前用户 id
    commentSort: 'hot' as CommentSort,
    commentSortText: '赞数',
    commentSortTab: 1,
    bigFont: false,
    commentImageUrl: '',
    uploadingCommentImage: false,
    myUserId: '',
    reportSheetVisible: false,
    likeWallExpanded: false,
  } as PageData,

  postId: '',
  posterBusy: false, // P24-04 海报生成中防连点
  anchorCommentId: '',
  shareFrom: '', // P14 分享来源 openid（分享参数 shareFrom，仅单页公开接口透传）
  themeUnsubscribe: null as (() => void) | null,
  currentScrollTop: 0,
  myUserId: '',
  postAuthorId: '', // P18-1 帖子作者 id（评论「楼主」标签预计算用；匿名/单页为空）
  sortLongPressedAt: 0,
  requestedSort: 'hot' as CommentSort, // 排序切换请求序号/目标态（防竞态）
  commentSortSeq: 0,
  admireRequestId: '', // P7 赞赏幂等键（同一笔提交重试复用；金额/目标变更或成功后重置）
  pendingReport: null as { type: 'post' } | { type: 'comment'; commentId: string } | null,

  openReportSheet(title: string, pending: { type: 'post' } | { type: 'comment'; commentId: string }) {
    this.pendingReport = pending;
    const sheet = this.selectComponent('#reportSheet') as unknown as ReportSheetInstance | null;
    if (sheet) void sheet.open({ title });
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: e.detail.visible === true });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<ReportSubmitDetail>) {
    const pending = this.pendingReport;
    this.pendingReport = null;
    if (!pending) return;
    try {
      if (pending.type === 'post') {
        await reportPost(this.postId, e.detail);
      } else {
        await reportComment(pending.commentId, e.detail);
      }
      wx.showToast({ title: '举报成功', icon: 'none' });
    } catch {
      // 服务层已 toast
    }
  },

  onLoad(options: { id?: string; snsId?: string; scene?: string; shareFrom?: string; focus?: string; commentId?: string }) {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    const app = getApp<AppInstance>();
    // P4 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({
        theme,
        onDark: themeState.onDark,
        themeColorName: themeState.themeColorName,
        themeColor: themeState.themeColor,
      });
      app.syncThemeChrome();
    });
    // P14 保留既有 id= 链接兼容，同时接受分享新参数 snsId（+shareFrom=openid）
    const postId = options?.id || options?.snsId || '';
    // P24-04 小程序码扫描进入时 scene 为 p=<postId>（URL 编码），与 id/snsId 兼容
    const resolvedPostId = postId || parsePostScene(options?.scene) || '';
    this.shareFrom = options?.shareFrom ?? '';
    if (isSinglePageMode()) {
      // P14 朋友圈单页模式（scene 1154）：未登录只读拉正文，评论≥3 时展示授权墙
      this.setData({ singlePage: true });
      if (!resolvedPostId) {
        this.setData({ singlePageGuide: true });
        return;
      }
      this.postId = resolvedPostId;
      void this.loadShare();
      return;
    }
    if (!resolvedPostId) {
      wx.showToast({ title: '参数错误', icon: 'none' });
      return;
    }
    this.postId = resolvedPostId;
    this.requestedSort = this.data.commentSort;
    if (options.focus === '1') {
      this.setData({ focus: true });
    }
    // P1-01 跳转定位：从消息/我的评论进入时带 commentId
    this.anchorCommentId = options.commentId ?? '';
    this.load();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  // P1-10 作者编辑帖子
  onEdit() {
    if (this.guardSinglePage()) return;
    const p = this.data.post;
    if (!p) return;
    wx.setStorageSync('yitong_edit_post_draft', { ...p });
    wx.navigateTo({ url: `/pages/post-create/index?editId=${p.id}` });
  },

  // 内容推广：作者提升曝光（付费置顶）
  onBoost() {
    if (this.guardSinglePage()) return;
    const p = this.data.post;
    if (!p) return;
    wx.navigateTo({ url: `/pages/boost/index?type=post&id=${p.id}` });
  },

  // P1-10 作者删除帖子（软删）
  onDelete() {
    if (this.guardSinglePage()) return;
    const p = this.data.post;
    if (!p) return;
    wx.showModal({
      title: '删除帖子',
      content: '确定删除吗？删除后无法恢复（仅你可见，已下架）。',
      success: async (r) => {
        if (r.confirm) {
          try {
            await deletePost(p.id);
            wx.showToast({ title: '已删除', icon: 'success' });
            setTimeout(() => wx.navigateBack({ delta: 1 }), 600);
          } catch {
            wx.showToast({ title: '删除失败', icon: 'none' });
          }
        }
      },
    });
  },

  // P22 W2 闲置交易：作者标记已售出 / 重新上架（仅闲置交易分区帖；纯信息发布不接支付）
  onToggleTradeStatus() {
    if (this.guardSinglePage()) return;
    const p = this.data.post;
    if (!p || !p.isTrade || this.data.tradeStatusUpdating) return;
    const next: 'ON_SALE' | 'SOLD' = p.isSold ? 'ON_SALE' : 'SOLD';
    if (next === 'SOLD') {
      wx.showModal({
        title: '标记为已售出',
        content: '标记后帖子将显示「已售出」，其他同学仍可浏览。确定标记吗？',
        confirmText: '标记已售出',
        confirmColor: '#F9C801',
        success: (r) => {
          if (r.confirm) void this.doUpdateTradeStatus(next);
        },
      });
      return;
    }
    void this.doUpdateTradeStatus(next);
  },

  async doUpdateTradeStatus(next: 'ON_SALE' | 'SOLD') {
    const p = this.data.post;
    if (!p || this.data.tradeStatusUpdating) return;
    this.setData({ tradeStatusUpdating: true });
    try {
      const r = await updatePostTradeStatus(p.id, next);
      const isSold = r.tradeStatus === 'SOLD';
      this.setData({
        tradeStatusUpdating: false,
        'post.tradeStatus': r.tradeStatus,
        'post.isSold': isSold,
        'post.tradeActionText': isSold ? '重新上架' : '标记已售出',
        'post.tradeStatusText': isSold ? '已售出' : '在售',
      });
      wx.showToast({ title: isSold ? '已标记为已售出' : '已重新上架', icon: 'none' });
    } catch {
      this.setData({ tradeStatusUpdating: false });
    }
  },

  async onShow() {
    if (this.data.singlePage) return; // P14 单页模式只读免登录，不走鉴权与常规刷新
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (this.postId && this.data.post) {
      // 返回时刷新点赞/评论数
      this.refreshPost();
    }
  },

  // P14 分享单页公开内容（scene 1154）：免登录只读拉正文+评论；
  // 单页上下文视为未登录：评论≥3 时隐藏评论列表并展示「查看全部评论须授权登录」授权墙（对齐逆向 hideComment）
  async loadShare() {
    this.setData({ loading: true, loadError: false });
    try {
      const resp = await getSharePost(this.postId, this.shareFrom);
      const authorId = resp.post.authorId || '';
      this.postAuthorId = authorId;
      const comments = (resp.comments ?? []).map((c) => toCommentView(c, authorId));
      this.setData({
        post: toPostView(resp.post, false, false),
        commentList: comments,
        total: resp.total ?? comments.length,
        page: 1,
        hasMore: false,
        isAuthor: false,
        canManage: false,
        myUserId: '',
        hideComment: comments.length >= 3,
        loadError: false,
      });
    } catch (e) {
      const code = e && typeof e === 'object' && 'code' in e ? Number((e as { code?: unknown }).code) : null;
      if (code === 20003) {
        this.setData({ notFound: true });
      } else {
        // 非 20003（网络/服务异常）：展示错误态 + 重试按钮，避免单页空白
        this.setData({ loadError: true });
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  // P14 单页加载失败重试
  retryLoadShare() {
    if (this.data.loading) return;
    void this.loadShare();
  },

  // P14 单页模式交互守卫：单页不支持登录与页面跳转（对齐逆向单页 toast）
  guardSinglePage(): boolean {
    if (!this.data.singlePage) return false;
    wx.showToast({ title: '请点击右下角“前往小程序”使用完整服务', icon: 'none' });
    return true;
  },

  // P14 单页授权墙点击：单页无法登录，引导前往小程序
  toLogin() {
    if (this.guardSinglePage()) return;
    getApp<AppInstance>().requireAuth();
  },

  async load() {
    this.setData({ loading: true });
    try {
      const post = await getPost(this.postId);
      const anonymousContentEnabled = await getApp<AppInstance>().getAnonymousContentVisibility();
      if (post.isAnonymous && !anonymousContentEnabled) {
        wx.showToast({ title: '匿名内容暂未开放', icon: 'none' });
        wx.navigateTo({ url: '/pages/confession/index' });
        return;
      }
      const commentsResp = await listComments(this.postId, 1, this.data.pageSize, this.data.commentSort);
      const [favorite, track] = await Promise.all([
        checkFavorite('post', this.postId).catch(() => null),
        checkFavorite('post_track', this.postId).catch(() => null),
      ]);
      const meId = (getApp<AppInstance>().globalData.user?.id ?? '') as string;
      this.myUserId = meId;
      this.postAuthorId = post.authorId || '';
      this.setData({
        post: toPostView(post, favorite?.favorited ?? false, track?.favorited ?? false),
        commentList: commentsResp.list.map((c) => toCommentView(c, this.postAuthorId)),
        total: commentsResp.total,
        page: 1,
        hasMore: commentsResp.list.length < commentsResp.total,
        // 匿名帖 authorId 对外置空：以后端回传的 isAuthor 兜底判定本人（隐藏赞赏入口/展示作者操作）
        isAuthor: post.isAuthor === true || (!!post.authorId && post.authorId === meId),
        canManage: post.canManage === true,
        myUserId: meId,
      });
      if (this.anchorCommentId) {
        await this.locateAnchor(this.anchorCommentId);
      }
    } catch (e) {
      // P0-31 分享深链进入已删除/下架帖：20003 → 明确状态页；其他错误 → toast
      const code = e && typeof e === 'object' && 'code' in e ? Number((e as { code?: unknown }).code) : null;
      if (code === 20003) {
        this.setData({ notFound: true });
      } else {
        wx.showToast({ title: '加载失败，请稍后重试', icon: 'none' });
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  // P1-01 定位：locate 找到目标评论所属顶级评论 -> 补齐分页直到该顶级评论出现 -> 展开全部回复 -> 滚动高亮
  async locateAnchor(commentId: string) {
    try {
      const loc = await locateComment(this.postId, commentId, this.data.pageSize);
      // P6 排序三态下顶级评论顺序随 sort 变化：loc.page 仅作参考，按当前排序继续翻页直到命中目标 thread
      let found = this.data.commentList.some((c) => c.id === loc.threadRootId);
      while (!found && this.data.hasMore) {
        const nextPage = this.data.page + 1;
        const resp = await listComments(this.postId, nextPage, this.data.pageSize, this.data.commentSort);
        if (resp.list.length === 0) break;
        const nextList = [...this.data.commentList, ...resp.list.map((c) => toCommentView(c, this.postAuthorId))];
        this.setData({
          commentList: nextList,
          page: nextPage,
          total: resp.total,
          hasMore: nextList.length < resp.total,
        });
        found = nextList.some((c) => c.id === loc.threadRootId);
      }
      if (!found) {
        wx.showToast({ title: '评论不存在或已删除', icon: 'none' });
        return;
      }
      // 展开目标 thread 的全部回复
      await this.expandAllReplies(loc.threadRootId);
      this.setData({ anchorId: commentId });
      // 等渲染后滚动到锚点（几何隔离骨架下改用 scroll-view scroll-top，wx.pageScrollTo 对 scroll-view 无效）
      setTimeout(() => {
        this.scrollToAnchor(commentId);
      }, 300);
    } catch {
      wx.showToast({ title: '评论不存在或已删除', icon: 'none' });
    }
  },

  // P1-01 展开某顶级评论的全部回复（分页拉取直至完整）
  async expandAllReplies(threadRootId: string) {
    const thread = this.data.commentList.find((c) => c.id === threadRootId);
    if (!thread) return;
    const views: CommentView[] = [];
    let page = 1;
    for (;;) {
      const resp = await listReplies(this.postId, threadRootId, page, 10);
      views.push(...resp.list.map((r) => toCommentView(r, this.postAuthorId)));
      if (views.length >= resp.total || resp.list.length === 0) break;
      page += 1;
    }
    this.setData({
      commentList: this.data.commentList.map((c) =>
        c.id === threadRootId ? { ...c, replies: views, replyPage: page + 1 } : c,
      ),
    });
  },

  // P1-01 回复分页：查看全部 / 展开更多回复
  async loadMoreReplies(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const { id } = e.currentTarget.dataset as { id: string };
    const thread = this.data.commentList.find((c) => c.id === id);
    if (!thread || thread.replyLoading) return;
    this.setData({
      commentList: this.data.commentList.map((c) =>
        c.id === id ? { ...c, replyLoading: true } : c,
      ),
    });
    try {
      // replyPage=1 时拉第 1 页替换预览（预览仅前 3 条），否则追加
      const resp = await listReplies(this.postId, id, thread.replyPage, 10);
      const fetched = resp.list.map((r) => toCommentView(r, this.postAuthorId));
      const replies = thread.replyPage === 1 ? fetched : [...thread.replies, ...fetched];
      this.setData({
        commentList: this.data.commentList.map((c) =>
          c.id === id ? { ...c, replies, replyPage: c.replyPage + 1, replyLoading: false } : c,
        ),
      });
    } catch {
      this.setData({
        commentList: this.data.commentList.map((c) =>
          c.id === id ? { ...c, replyLoading: false } : c,
        ),
      });
    }
  },

  async refreshPost() {
    try {
      const p = await getPost(this.postId);
      const anonymousContentEnabled = await getApp<AppInstance>().getAnonymousContentVisibility();
      if (p.isAnonymous && !anonymousContentEnabled) {
        wx.navigateTo({ url: '/pages/confession/index' });
        return;
      }
      const favorite = await checkFavorite('post', this.postId).catch(() => null);
      const track = await checkFavorite('post_track', this.postId).catch(() => null);
      const meId = (getApp<AppInstance>().globalData.user?.id ?? '') as string;
      this.myUserId = meId;
      this.postAuthorId = p.authorId || '';
      this.setData({
        post: toPostView(
          p,
          favorite?.favorited ?? this.data.post?.favorited ?? false,
          track?.favorited ?? this.data.post?.tracked ?? false,
        ),
        isAuthor: p.isAuthor === true || (!!p.authorId && p.authorId === meId),
        canManage: p.canManage === true,
        myUserId: meId,
      });
    } catch {
      // ignore
    }
  },

  previewImage(e: WechatMiniprogram.TouchEvent) {
    const { src } = e.currentTarget.dataset as { src: string };
    const imgs = this.data.post?.images ?? [];
    wx.previewImage({ current: src, urls: imgs });
  },

  async loadMore() {
    if (this.guardSinglePage()) return;
    if (this.data.loading || !this.data.hasMore || this.data.sending) return;
    const seq = this.commentSortSeq;
    const sort = this.data.commentSort;
    this.setData({ loading: true });
    try {
      const nextPage = this.data.page + 1;
      const resp = await listComments(this.postId, nextPage, this.data.pageSize, sort);
      if (seq !== this.commentSortSeq) return; // 排序切换期间丢弃旧排序翻页结果
      const newViews = resp.list.map((c) => toCommentView(c, this.postAuthorId));
      this.setData({
        commentList: [...this.data.commentList, ...newViews],
        page: nextPage,
        total: resp.total,
        hasMore: this.data.commentList.length + newViews.length < resp.total,
      });
    } catch {
      // ignore
    } finally {
      if (seq === this.commentSortSeq) this.setData({ loading: false });
    }
  },

  onReachBottom() {
    if (this.data.singlePage) return; // 单页只读不翻页，避免触底误弹单页提示
    this.loadMore();
  },

  // 几何隔离骨架：内容区 scroll-view 滚动跟踪（锚点定位/触底加载走 scroll-view 事件）
  onBodyScroll(e: WechatMiniprogram.ScrollViewScroll) {
    this.currentScrollTop = e.detail.scrollTop;
  },

  // 锚点定位滚动：测量目标评论相对 scroll-view 可视区的位置，换算 scroll-top
  scrollToAnchor(commentId: string) {
    const q = wx.createSelectorQuery();
    q.select('.page-body').boundingClientRect();
    q.select('.page-body').scrollOffset();
    q.select(`#c-${commentId}`).boundingClientRect();
    q.exec((res) => {
      const box = res[0] as { top?: number } | null;
      const offset = res[1] as { scrollTop?: number } | null;
      const rect = res[2] as { top?: number } | null;
      if (!box || !offset || !rect) return;
      if (typeof box.top !== 'number' || typeof offset.scrollTop !== 'number' || typeof rect.top !== 'number') return;
      // P18-1 操作栏吸顶 83rpx，锚点定位需额外避开吸顶高度
      const windowWidth = wx.getSystemInfoSync().windowWidth || 375;
      const stickyOffset = Math.ceil((83 * windowWidth) / 750) + 10;
      const delta = rect.top - box.top - stickyOffset;
      let next = Math.max(0, offset.scrollTop + delta);
      // 相同 scroll-top 值不会触发 scroll-view 更新，错开 1px 保证重复定位同一评论也能滚动
      if (Math.abs(next - this.data.bodyScrollTop) < 1) next += 1;
      this.currentScrollTop = next;
      this.setData({ bodyScrollTop: next });
    });
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ commentText: e.detail.value });
  },

  // P0-10 回复：点"回复"设回复态（parentId=顶级评论；回复某条回复时带 replyToId）
  startReply(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const { parentId, replyToId, nickname } = e.currentTarget.dataset as {
      parentId: string;
      replyToId?: string;
      nickname: string;
    };
    this.setData({ reply: { parentId, replyToId, nickname }, focus: true });
  },
  cancelReply() {
    this.setData({ reply: null });
  },

  async sendComment() {
    if (this.guardSinglePage()) return;
    const text = this.data.commentText.trim();
    const image = this.data.commentImageUrl;
    if ((!text && !image) || this.data.sending) return;
    // P3 开放评论：作者关闭评论时前端拦截（服务端同口径 20015）
    if (this.data.post && this.data.post.allowComment === false) {
      wx.showToast({ title: '作者已关闭评论', icon: 'none' });
      return;
    }
    const reply = this.data.reply;
    this.setData({ sending: true });
    try {
      const c = await createComment(this.postId, text, {
        parentId: reply?.parentId,
        replyToId: reply?.replyToId,
        image: image || undefined,
      });
      const view = toCommentView(c, this.postAuthorId);
      const post = this.data.post;
      if (reply) {
        // 回复：追加到对应顶级评论的 replies 并更新回复总数
        const list = this.data.commentList.map((item) =>
          item.id === reply.parentId
            ? { ...item, replies: [...item.replies, view], replyCount: item.replyCount + 1 }
            : item,
        );
        this.setData({
          commentList: list,
          commentText: '',
          commentImageUrl: '',
          reply: null,
          post: post ? { ...post, commentCount: post.commentCount + 1 } : post,
        });
      } else {
        // 顶级评论：正序 append；热门/倒序 insert 到置顶评论之后（置顶恒排最前）
        let list: CommentView[];
        if (this.data.commentSort === 'time_asc') {
          list = [...this.data.commentList, view];
        } else {
          const pinCount = this.data.commentList.findIndex((c) => !c.pinned);
          const insertAt = pinCount === -1 ? this.data.commentList.length : pinCount;
          list = [...this.data.commentList.slice(0, insertAt), view, ...this.data.commentList.slice(insertAt)];
        }
        this.setData({
          commentList: list,
          total: this.data.total + 1,
          commentText: '',
          commentImageUrl: '',
          post: post ? { ...post, commentCount: post.commentCount + 1 } : post,
        });
      }
      wx.showToast({ title: '评论成功', icon: 'success' });
    } catch {
      // toast
    } finally {
      this.setData({ sending: false });
    }
  },

  // ===== P6 评论图片 =====

  chooseCommentImage() {
    if (this.guardSinglePage()) return;
    if (this.data.uploadingCommentImage) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: async (res) => {
        const file = res.tempFiles?.[0];
        if (!file?.tempFilePath) return;
        this.setData({ uploadingCommentImage: true });
        wx.showLoading({ title: '上传中', mask: true });
        try {
          const url = await uploadImage(file.tempFilePath, 'common');
          this.setData({ commentImageUrl: url });
        } catch {
          // 服务层已 toast
        } finally {
          wx.hideLoading();
          this.setData({ uploadingCommentImage: false });
        }
      },
    });
  },

  removeCommentImage() {
    this.setData({ commentImageUrl: '' });
  },

  // 评论图片预览：汇总当前已加载评论中的图片，支持左右切换
  previewCommentImage(e: WechatMiniprogram.TouchEvent) {
    const src = (e.currentTarget.dataset as { src?: string }).src;
    if (!src) return;
    const urls: string[] = [];
    for (const c of this.data.commentList) {
      if (!c.deleted && c.image) urls.push(c.image);
      for (const r of c.replies) {
        if (!r.deleted && r.image) urls.push(r.image);
      }
    }
    wx.previewImage({ current: src, urls: urls.length > 0 ? urls : [src] });
  },

  // ===== P6 评论排序 / 大字号 / 长按菜单 =====

  // 行内四档排序（对齐逆向 pages/post/detail/detail.wxml：赞数/评论/最早/最新）
  // 后端仅支持 hot / time_asc / time_desc：赞数与评论均映射 hot（hot 先按 likeCount 再按回复数降序），
  // 最早→time_asc，最新→time_desc；无独立「评论数」排序时降级复用 hot。
  onSelectSortTab(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const tab = Number((e.currentTarget.dataset as { tab?: number | string }).tab);
    const chosen = COMMENT_SORT_TABS.find((t) => t.tab === tab);
    if (!chosen || chosen.tab === this.data.commentSortTab) return;
    if (chosen.sort === this.requestedSort) {
      // 同一后端排序（赞数/评论均映射 hot）：只切换高亮，不重复请求
      this.setData({ commentSortTab: chosen.tab, commentSortText: chosen.label });
      return;
    }
    // P6 返工：不先改高亮；请求成功后与列表一并更新，失败保持原排序，连点以最后一次请求为准
    this.requestedSort = chosen.sort;
    this.commentSortSeq += 1;
    void this.reloadComments(chosen.sort, chosen.label, chosen.tab, this.commentSortSeq);
  },

  // 长按排序按钮：切换大字号评论模式（对齐 duoduo onLongClickSort）
  onLongPressSort() {
    if (this.guardSinglePage()) return;
    this.sortLongPressedAt = Date.now();
    const bigFont = !this.data.bigFont;
    this.setData({ bigFont });
    wx.showToast({ title: bigFont ? '大字号评论模式' : '标准字号模式', icon: 'none', duration: 1500 });
  },

  async reloadComments(sort: CommentSort, text: string, tab: number, seq: number) {
    if (seq === this.commentSortSeq) this.setData({ loading: true });
    try {
      const resp = await listComments(this.postId, 1, this.data.pageSize, sort);
      if (seq !== this.commentSortSeq) return; // 已被更新的排序请求覆盖
      const list = resp.list.map((c) => toCommentView(c, this.postAuthorId));
      if (this.data.commentSort !== sort || this.data.commentSortTab !== tab) {
        // 切换排序并刷新列表，清掉旧排序下的锚点/回复态高亮
        this.setData({
          commentSort: sort,
          commentSortText: text,
          commentSortTab: tab,
          commentList: list,
          page: 1,
          total: resp.total,
          hasMore: list.length < resp.total,
          anchorId: '',
        });
      } else {
        this.setData({
          commentList: list,
          page: 1,
          total: resp.total,
          hasMore: list.length < resp.total,
        });
      }
    } catch {
      // 服务层已 toast；失败时回退请求目标态为当前生效排序
      if (seq === this.commentSortSeq) this.requestedSort = this.data.commentSort;
    } finally {
      if (seq === this.commentSortSeq) this.setData({ loading: false });
    }
  },

  // 评论/回复长按菜单：回复 / 复制 / 赞赏 / 举报 / 删除（本人）/ 置顶（帖子作者 + 顶级评论）
  onCommentLongPress(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const id = (e.currentTarget.dataset as { id?: string }).id;
    if (!id) return;
    const comment = this.data.commentList.find((c) => c.id === id);
    if (!comment || comment.deleted) return;
    this.openCommentMenu(comment, null);
  },

  onReplyLongPress(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const id = (e.currentTarget.dataset as { id?: string }).id;
    if (!id) return;
    for (const c of this.data.commentList) {
      const r = c.replies.find((x) => x.id === id);
      if (r) {
        if (!r.deleted) this.openCommentMenu(r, c);
        return;
      }
    }
  },

  openCommentMenu(comment: CommentView, parent: CommentView | null) {
    const items: Array<{ key: string; label: string }> = [];
    const myId = this.myUserId || this.data.myUserId;
    // P6 返工：所属顶级评论已删除时不再提供回复入口（后端回复已删顶级评论会 20005）
    if (!(parent && parent.deleted)) items.push({ key: 'reply', label: '回复' });
    items.push({ key: 'copy', label: '复制' });
    // P7：不能赞赏自己的评论（对齐逆向 commentContent：本人评论菜单不出现「赞赏」）
    if (comment.authorId !== myId) items.push({ key: 'admire', label: '赞赏' });
    items.push({ key: 'report', label: '举报' });
    // P24-05：本人或管理员（平台管理员/帖子所属社团管理员）可删除评论
    if (comment.authorId === myId || this.data.canManage) items.push({ key: 'delete', label: '删除' });
    if (!parent && this.data.isAuthor) items.push({ key: 'setTop', label: comment.pinned ? '取消置顶' : '置顶' });
    wx.showActionSheet({
      itemList: items.map((i) => i.label),
      success: (res) => {
        const item = items[res.tapIndex];
        if (item) void this.handleCommentAction(item.key, comment, parent);
      },
    });
  },

  async handleCommentAction(key: string, comment: CommentView, parent: CommentView | null) {
    if (this.guardSinglePage()) return;
    switch (key) {
      case 'reply':
        if (parent && parent.deleted) {
          wx.showToast({ title: '该评论所在楼层已删除', icon: 'none' });
          break;
        }
        if (parent) {
          this.setData({ reply: { parentId: parent.id, replyToId: comment.id, nickname: comment.authorNickname }, focus: true });
        } else {
          this.setData({ reply: { parentId: comment.id, nickname: comment.authorNickname }, focus: true });
        }
        break;
      case 'copy':
        wx.setClipboardData({
          data: comment.content,
          success: () => wx.showToast({ title: '已复制', icon: 'none' }),
        });
        break;
      case 'admire':
        if (comment.authorId === (this.myUserId || this.data.myUserId)) {
          wx.showToast({ title: '不能赞赏自己的评论', icon: 'none' });
          break;
        }
        await this.openAdmireSheet('COMMENT', comment.id);
        break;
      case 'report':
        this.openReportSheet('举报评论', { type: 'comment', commentId: comment.id });
        break;
      case 'delete':
        wx.showModal({
          title: '删除评论',
          content: '确定删除这条评论吗？删除后不可恢复。',
          confirmText: '删除',
          confirmColor: '#E63946',
          success: async (r) => {
            if (!r.confirm) return;
            try {
              await deleteComment(comment.id);
              this.markCommentDeleted(comment.id);
              wx.showToast({ title: '已删除', icon: 'success' });
            } catch {
              // 服务层已 toast
            }
          },
        });
        break;
      case 'setTop':
        await this.onSetCommentTop(comment);
        break;
      default:
        break;
    }
  },

  // 本地软删占位（与后端 toCommentVo 口径一致）
  markCommentDeleted(id: string) {
    const commentList = this.data.commentList.map((c) => {
      if (c.id === id) return { ...c, deleted: true, content: '该评论已删除', image: null, pinned: false };
      if (c.replies.some((r) => r.id === id)) {
        return {
          ...c,
          replies: c.replies.map((r) =>
            r.id === id ? { ...r, deleted: true, content: '该评论已删除', image: null } : r,
          ),
        };
      }
      return c;
    });
    this.setData({
      commentList,
      ...(this.data.reply && (this.data.reply.parentId === id || this.data.reply.replyToId === id) ? { reply: null } : {}),
    });
  },

  // 置顶/取消置顶：置顶后仅保留该条置顶并排到最前
  async onSetCommentTop(comment: CommentView) {
    const next = !comment.pinned;
    try {
      const r = await setCommentTop(comment.id, next);
      const list = this.data.commentList.map((c) => ({
        ...c,
        pinned: c.id === comment.id ? r.pinned : r.pinned ? false : c.pinned,
      }));
      list.sort((a, b) => Number(b.pinned) - Number(a.pinned));
      this.setData({ commentList: list });
      wx.showToast({ title: r.pinned ? '置顶成功' : '已取消置顶', icon: 'none' });
    } catch {
      // 服务层已 toast
    }
  },

  // P0-31 notFound 状态页：逛逛表白墙
  goConfession() {
    if (this.guardSinglePage()) return;
    wx.navigateTo({ url: '/pages/confession/index' });
  },

  // ===== P0-31 点赞墙 / 投票 =====

  // 点赞墙「查看全部」：打开半屏弹层并拉第一页
  async openLikers() {
    if (this.guardSinglePage()) return;
    const p = this.data.post;
    if (!p) return;
    this.setData({ likersVisible: true, likersList: [], likersTotal: p.likeCount, likersHasMore: false, likersNextCursor: '' });
    await this.loadLikers(true);
  },

  closeLikers() {
    this.setData({ likersVisible: false });
  },

  // P18-1 点赞墙展开/收起（默认单行最多 7 个头像；箭头 catchtap 防冒泡到查看全部弹层）
  toggleLikeWall() {
    this.setData({ likeWallExpanded: !this.data.likeWallExpanded });
  },

  stopBubble() {},

  // 点赞用户列表分页（游标 = 点赞时间倒序）
  async loadLikers(reset: boolean) {
    if (this.data.likersLoading) return;
    this.setData({ likersLoading: true });
    try {
      const cursor = reset ? undefined : this.data.likersNextCursor || undefined;
      const r = await listPostLikers(this.postId, cursor, 30);
      this.setData({
        likersList: reset ? r.list : [...this.data.likersList, ...r.list],
        likersTotal: r.total,
        likersHasMore: r.hasMore,
        likersNextCursor: r.nextCursor ?? '',
      });
    } catch {
      // 服务层已 toast
    } finally {
      this.setData({ likersLoading: false });
    }
  },

  async loadMoreLikers() {
    if (!this.data.likersHasMore || this.data.likersLoading) return;
    await this.loadLikers(false);
  },

  // ===== P7 人品赞赏（帖子/评论共用弹层 + 独立赞赏墙） =====

  // 帖子操作栏「赞赏」入口
  async openPostAdmire() {
    if (this.guardSinglePage()) return;
    const p = this.data.post;
    if (!p || this.data.isAuthor) return; // 自己帖不展示/不赞赏（服务端 81006 双保险）
    await this.openAdmireSheet('POST', p.id);
  },

  // 评论操作行 / 长按菜单「赞赏」入口
  async openCommentAdmire(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const id = (e.currentTarget.dataset as { id?: string }).id;
    if (!id) return;
    const target = this.findCommentById(id);
    if (!target || target.deleted) return;
    if (target.authorId === (this.myUserId || this.data.myUserId)) {
      wx.showToast({ title: '不能赞赏自己的评论', icon: 'none' });
      return;
    }
    await this.openAdmireSheet('COMMENT', id);
  },

  findCommentById(id: string): CommentView | null {
    for (const c of this.data.commentList) {
      if (c.id === id) return c;
      const r = c.replies.find((x) => x.id === id);
      if (r) return r;
    }
    return null;
  },

  // 打开人品赞赏半屏弹层（对齐逆向 components/admireRP：预设 20/66/99/233 + 自定义 + 赞赏墙入口）
  async openAdmireSheet(targetType: AdmireTargetType, targetId: string) {
    this.admireRequestId = '';
    this.setData({
      admireSheetVisible: true,
      admireSheetTitle: targetType === 'POST' ? '赞赏帖子' : '赞赏评论',
      admireTargetType: targetType,
      admireTargetId: targetId,
      selectedAdmireIndex: 0,
      customAdmireValue: '',
      admireAllScore: 0,
      admireScoreLoaded: false,
    });
    try {
      const summary = await getPointsSummary();
      if (this.data.admireSheetVisible && this.data.admireTargetId === targetId) {
        this.setData({ admireAllScore: summary.balance ?? 0, admireScoreLoaded: true });
      }
    } catch {
      // 服务层已提示；仍可尝试提交，由后端做余额校验
    }
  },

  closeAdmireSheet() {
    if (this.data.admiring) return; // 请求中不允许关闭（防重复提交）
    this.admireRequestId = '';
    this.setData({ admireSheetVisible: false });
  },

  selectAdmirePreset(e: WechatMiniprogram.TouchEvent) {
    const index = Number((e.currentTarget.dataset as { index?: unknown }).index);
    if (!Number.isInteger(index) || index < 0 || index >= ADMIRE_PRESETS.length) return;
    this.admireRequestId = '';
    this.setData({ selectedAdmireIndex: index, customAdmireValue: '' });
  },

  onFocusCustomAdmire() {
    if (this.data.selectedAdmireIndex !== -1) {
      this.admireRequestId = '';
      this.setData({ selectedAdmireIndex: -1 });
    }
  },

  onCustomAdmireInput(e: WechatMiniprogram.Input) {
    const value = String(e.detail.value ?? '').replace(/[^0-9]/g, '').slice(0, 6);
    this.admireRequestId = '';
    this.setData({ selectedAdmireIndex: -1, customAdmireValue: value });
    return value;
  },

  resolveAdmireAmount(): number {
    if (this.data.selectedAdmireIndex >= 0) {
      return ADMIRE_PRESETS[this.data.selectedAdmireIndex] ?? 0;
    }
    return parseInt(this.data.customAdmireValue, 10) || 0;
  },

  // 确认人品赞赏：余额不足提示「人品值不足」；自定义金额二次确认（对齐逆向）；requestId 幂等防重复提交
  async confirmAdmire() {
    if (this.data.admiring) return;
    const targetType = this.data.admireTargetType;
    const targetId = this.data.admireTargetId;
    if (!targetId) return;
    const amount = this.resolveAdmireAmount();
    if (!Number.isInteger(amount) || amount <= 0) {
      wx.showToast({ title: '请选择数值', icon: 'none' });
      return;
    }
    if (this.data.admireScoreLoaded && amount > this.data.admireAllScore) {
      wx.showToast({ title: '校园豆不足', icon: 'none' });
      return;
    }
    if (targetType === 'POST' && this.data.isAuthor) {
      wx.showToast({ title: '不能赞赏自己的帖子', icon: 'none' });
      return;
    }
    const submit = async () => {
      if (!this.admireRequestId) {
        this.admireRequestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      }
      const requestId = this.admireRequestId;
      this.setData({ admiring: true });
      try {
        const result =
          targetType === 'POST'
            ? await admirePost(targetId, amount, requestId)
            : await admireComment(targetId, amount, requestId);
        this.admireRequestId = '';
        wx.showToast({ title: '赞赏成功', icon: 'success' });
        this.setData({
          admireSheetVisible: false,
          admiring: false,
          admireAllScore: result.balance,
          admireScoreLoaded: true,
        });
        this.applyAdmireResult(targetType, targetId, result);
      } catch {
        // 服务层已 toast（81001「人品值不足」/ 81006 自赞 / 限流）；保留 requestId 供同金额重试幂等
        this.setData({ admiring: false });
      }
    };
    if (this.data.selectedAdmireIndex === -1) {
      wx.showModal({
        title: '确认赞赏',
        content: `确认赞赏 ${amount} 校园豆?`,
        confirmColor: this.data.themeColor,
        success: (r) => {
          if (r.confirm) void submit();
          else this.admireRequestId = '';
        },
      });
    } else {
      await submit();
    }
  },

  // 赞赏成功后就地更新帖子/评论的已赞态与 number（后续再拉详情对齐）
  applyAdmireResult(targetType: AdmireTargetType, targetId: string, result: AdmireResultVo) {
    const actionText = buildAdmireActionText(result.total, true);
    if (targetType === 'POST') {
      const p = this.data.post;
      if (!p || p.id !== targetId) return;
      this.setData({
        post: {
          ...p,
          admireCount: result.count,
          admireTotal: result.total,
          admired: true,
          admireActionText: actionText,
          admireBarText: buildAdmireBarText(result.total),
          admireSummaryText: buildAdmireSummaryText(result.count, result.total),
        },
      });
      // 刷新最近赞赏者头像（失败不影响本次结果）
      void this.refreshPost();
      return;
    }
    const patchComment = (c: CommentView): CommentView => ({
      ...c,
      admireCount: result.count,
      admireTotal: result.total,
      admired: true,
      admireActionText: actionText,
    });
    let touched = false;
    const commentList = this.data.commentList.map((c) => {
      if (c.id === targetId) {
        touched = true;
        return patchComment(c);
      }
      if (c.replies.some((r) => r.id === targetId)) {
        touched = true;
        return {
          ...c,
          replies: c.replies.map((r) => (r.id === targetId ? patchComment(r) : r)),
        };
      }
      return c;
    });
    if (touched) this.setData({ commentList });
  },

  // 帖子赞赏墙：跳转独立赞赏墙页（反面/评论由 targetType 区分）
  goPostAdmireWall() {
    if (this.guardSinglePage()) return;
    wx.navigateTo({
      url: `/pages/post-detail/admire-wall?targetType=POST&targetId=${encodeURIComponent(this.postId)}`,
    });
  },

  // 弹层右上角「赞赏墙 ＞」：按当前赞赏目标进入独立赞赏墙页
  goAdmireWallFromSheet() {
    if (this.guardSinglePage()) return;
    const { admireTargetType, admireTargetId } = this.data;
    if (!admireTargetId) return;
    wx.navigateTo({
      url: `/pages/post-detail/admire-wall?targetType=${admireTargetType}&targetId=${encodeURIComponent(admireTargetId)}`,
    });
  },

  // 投一票（P3：单选点击即投；多选先勾选再点「确认投票」）；votable 才可点；成功后用服务端最新 VO 替换渲染
  // 批2阶段5：失败/响应丢失走 refreshVote 刷新结果（含加载/重试态）
  async onVoteOption(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const post = this.data.post;
    if (!post || !post.vote || !post.vote.votable) return;
    const idx = Number((e.currentTarget.dataset as { index?: unknown }).index);
    if (!Number.isInteger(idx)) return;
    if (post.vote.multiple) {
      // 多选：本地切换选中态，点「确认投票」统一提交
      const options = post.vote.options.map((o) => (o.index === idx ? { ...o, selected: !o.selected } : { ...o }));
      this.setData({ 'post.vote.options': options } as Record<string, unknown>);
      return;
    }
    if (this.data.voting) return; // 防连点
    await this.submitVote([idx]);
  },

  /** 多选确认投票 */
  async onVoteConfirm() {
    if (this.guardSinglePage()) return;
    const post = this.data.post;
    if (!post || !post.vote || !post.vote.votable || this.data.voting) return;
    const selected = post.vote.options.filter((o) => o.selected).map((o) => o.index);
    if (selected.length === 0) {
      wx.showToast({ title: '请选择投票选项', icon: 'none' });
      return;
    }
    await this.submitVote(selected);
  },

  async submitVote(indexes: number[]) {
    this.setData({ voting: true, voteRefreshFailed: false } as Partial<PageData>);
    try {
      const vo = await castVote(this.postId, indexes.length > 1 || this.data.post?.vote?.multiple ? indexes : indexes[0]!);
      this.setData({ 'post.vote': toVoteView(vo) } as Record<string, unknown>);
      wx.showToast({ title: '投票成功', icon: 'success' });
    } catch {
      // 服务层已 toast（20011 已截止 / 20012 已投过 / 20013 选项无效）；拉最新结果对齐
      await this.refreshVote();
    } finally {
      this.setData({ voting: false } as Partial<PageData>);
    }
  },

  // 批2阶段5 刷新投票结果（投后刷新 / 失败重试 / 投票卡加载不出来时重新拉取详情）
  async refreshVote() {
    if (this.guardSinglePage()) return;
    if (this.data.voteRefreshing) return;
    this.setData({ voteRefreshing: true, voteRefreshFailed: false } as Partial<PageData>);
    try {
      const p = await getPost(this.postId);
      if (p.vote) {
        this.setData({ 'post.vote': toVoteView(p.vote) } as Record<string, unknown>);
      } else {
        this.setData({ voteRefreshFailed: true } as Partial<PageData>);
      }
    } catch {
      this.setData({ voteRefreshFailed: true } as Partial<PageData>);
    } finally {
      this.setData({ voteRefreshing: false } as Partial<PageData>);
    }
  },

  // 批2阶段5 投票结果重试按钮
  async retryVote() {
    if (this.data.voting || this.data.voteRefreshing) return;
    await this.refreshVote();
  },

  async onLike() {
    if (this.guardSinglePage()) return;
    if (!this.data.post) return;
    const p = this.data.post;
    const nextLiked = !p.liked;
    const nextCount = Math.max(0, p.likeCount + (nextLiked ? 1 : -1));
    const nextLike = buildLikeFields(nextCount);
    this.setData({
      'post.liked': nextLiked,
      'post.likeCount': nextCount,
      'post.likeCountText': nextLike.likeCountText,
      'post.likeWallVisible': nextLike.likeWallVisible,
      'post.arrowClass': nextLike.arrowClass,
    } as Record<string, unknown>);
    try {
      await toggleLike(p.id);
      // P0-31 点赞/取消后刷新点赞墙最近头像（轻量接口失败不阻塞）
      void this.refreshRecentLikers();
    } catch {
      const prevLike = buildLikeFields(p.likeCount);
      this.setData({
        'post.liked': p.liked,
        'post.likeCount': p.likeCount,
        'post.likeCountText': prevLike.likeCountText,
        'post.likeWallVisible': prevLike.likeWallVisible,
        'post.arrowClass': prevLike.arrowClass,
      } as Record<string, unknown>);
    }
  },

  // P0-31 刷新详情的点赞墙头像（不动其余字段）
  async refreshRecentLikers() {
    try {
      const p = await getPost(this.postId);
      if (p.recentLikers) {
        const likeFields = buildLikeFields(p.likeCount ?? 0);
        this.setData({
          'post.recentLikers': p.recentLikers,
          'post.likeCount': p.likeCount,
          'post.likeCountText': likeFields.likeCountText,
          'post.likeWallVisible': likeFields.likeWallVisible,
          'post.arrowClass': likeFields.arrowClass,
        } as Record<string, unknown>);
      }
    } catch {
      // ignore
    }
  },

  // P1-02 评论点赞（含回复）。乐观更新 + 失败回滚

  // P1-02 评论点赞（含回复）。乐观更新 + 失败回滚
  async onCommentLike(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const { id } = e.currentTarget.dataset as { id: string };
    const list = this.data.commentList;
    const update = (arr: CommentView[]): { next: CommentView[]; found: { liked: boolean; likeCount: number } | null } => {
      let found: { liked: boolean; likeCount: number } | null = null;
      const next = arr.map((c) => {
        if (c.id === id && c.parentId === null) {
          const liked = !c.liked;
          const likeCount = Math.max(0, c.likeCount + (liked ? 1 : -1));
          found = { liked, likeCount };
          return { ...c, liked, likeCount, likeCountText: formatCount(likeCount) };
        }
        if (c.replies.length > 0) {
          let touched = false;
          const replies = c.replies.map((r) => {
            if (r.id === id) {
              const liked = !r.liked;
              const likeCount = Math.max(0, r.likeCount + (liked ? 1 : -1));
              found = { liked, likeCount };
              touched = true;
              return { ...r, liked, likeCount, likeCountText: formatCount(likeCount) };
            }
            return r;
          });
          if (touched) return { ...c, replies };
        }
        return c;
      });
      return { next, found };
    };
    const { next, found } = update(list);
    if (!found) return;
    this.setData({ commentList: next });
    try {
      const r = await toggleCommentLike(id);
      // 用服务端返回值对齐（防并发偏差）
      const align = (arr: CommentView[]): CommentView[] =>
        arr.map((c) => {
          if (c.id === id && c.parentId === null) return { ...c, liked: r.liked, likeCount: r.likeCount, likeCountText: formatCount(r.likeCount) };
          if (c.replies.length > 0) {
            const replies = c.replies.map((rr) =>
              rr.id === id ? { ...rr, liked: r.liked, likeCount: r.likeCount, likeCountText: formatCount(r.likeCount) } : rr,
            );
            return { ...c, replies };
          }
          return c;
        });
      this.setData({ commentList: align(this.data.commentList) });
    } catch {
      // 回滚到乐观更新之前
      this.setData({ commentList: list });
    }
  },

  async onFavorite() {
    if (this.guardSinglePage()) return;
    if (!this.data.post) return;
    const p = this.data.post;
    try {
      const r = await toggleFavorite({ targetType: 'post', targetId: p.id });
      this.setData({ 'post.favorited': r.favorited });
      wx.showToast({ title: r.favorited ? '已收藏' : '已取消', icon: 'success' });
    } catch {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  // P6 马住（Favorite 表 post_track kind，独立于收藏）
  async onTrack() {
    if (this.guardSinglePage()) return;
    if (!this.data.post) return;
    const p = this.data.post;
    try {
      const r = await toggleFavorite({ targetType: 'post_track', targetId: p.id });
      this.setData({ 'post.tracked': r.favorited });
      wx.showToast({ title: r.favorited ? '已马住' : '已取消马住', icon: 'none' });
    } catch {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  async onFollow() {
    if (this.guardSinglePage()) return;
    if (!this.data.post || !this.data.post.authorId) return;
    try {
      const r = await toggleFollow(this.data.post.authorId);
      this.setData({ 'post.following': r.following });
      wx.showToast({ title: r.following ? '已关注' : '已取关', icon: 'none' });
    } catch {
      /* toast */
    }
  },

  openUserProfile(e: WechatMiniprogram.TouchEvent) {
    if (this.guardSinglePage()) return;
    const userId = e.currentTarget.dataset.id as string;
    if (!userId) return;
    wx.navigateTo({
      url: `/pages/user-profile/index?id=${encodeURIComponent(userId)}`,
    });
  },

  onReport() {
    if (this.guardSinglePage()) return;
    this.openReportSheet('举报', { type: 'post' });
  },

  // P26-W3 帖子操作菜单（更多 › 生成海报）：入口从帖子头迁移到操作栏更多菜单
  onOpenMoreMenu() {
    if (this.guardSinglePage()) return;
    const items = [{ key: 'poster', label: '生成海报' }];
    wx.showActionSheet({
      itemList: items.map((item) => item.label),
      success: (res) => {
        const item = items[res.tapIndex];
        if (item?.key === 'poster') void this.onOpenPoster();
      },
    });
  },

  // P24-04 帖子长图分享海报：文字/多图/视频封面/投票/版块/作者/品牌/小程序码（匿名帖仅用匿名名+首字头像）
  async onOpenPoster() {
    if (this.guardSinglePage()) return;
    const p = this.data.post;
    if (!p || this.posterBusy) return;
    this.posterBusy = true;
    wx.showLoading({ title: '海报生成中', mask: true });
    let mockHint = '';
    try {
      const qr = await getSharePosterQrcode('post', p.id).catch(() => null);
      if (qr?.mock) mockHint = qr.hint || '开发环境未配置小程序码，已用搜索引导替代';
      const qrPath = await resolvePosterQrFile(`post-${p.id}`, qr);
      const palette = resolvePosterPalette(this.data.themeColor, this.data.onDark);
      const input = buildPostPosterInput(p);
      const size = resolvePosterCanvas(planPostPosterHeight(input));
      await new Promise<void>((resolve) => {
        this.setData({ posterCanvasWidth: size.width, posterCanvasHeight: size.height }, () => resolve());
      });
      const path = await drawPostPoster(
        {
          canvasId: 'postPoster',
          host: this as unknown as PosterHost,
          width: size.width,
          height: size.height,
          palette,
          qrPath,
        },
        input,
      );
      wx.hideLoading();
      if (mockHint) wx.showToast({ title: mockHint, icon: 'none' });
      showPosterActionSheet(path, { saveOnly: true });
    } catch {
      wx.hideLoading();
      wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
    } finally {
      this.posterBusy = false;
    }
  },

  // P0-31 分享标题带上下文：{作者昵称}：{内容前 20 字}（匿名帖 authorNickname 即匿名昵称）；
  // 卡片图取帖子首图（视频帖取封面，无图不传走微信默认截图）
  sharePayload() {
    const p = this.data.post;
    const title = p ? `${p.authorNickname}：${p.content.slice(0, 20)}` : '温州大学校园墙';
    const imageUrl = p ? (p.images[0] || p.videoCover || undefined) : undefined;
    return { title, imageUrl };
  },

  // P14 分享计数（对齐逆向 onTimelineShare / timelineAddShareTimes）：静默上报，成功后就地更新操作栏分享数
  async addShareTimes() {
    if (!this.postId || this.data.singlePage) return;
    if (!getApp<AppInstance>().globalData.token) return;
    // P1 分享任务上报：每日首次分享帖子 +5（静默失败不影响分享计数）
    void reportShareTask('post', this.postId).catch(() => undefined);
    try {
      const r = await countPostShare(this.postId);
      const p = this.data.post;
      if (p && p.id === this.postId) {
        this.setData({
          post: { ...p, shareCount: r.shareCount, shareActionText: buildShareActionText(r.shareCount) },
        });
      }
    } catch {
      // 分享计数失败不影响分享主流程
    }
  },

  // P14 转发给微信好友：分享带 snsId + shareFrom=openid（对齐逆向 timelineOnShareAppMessage），并上报分享计数；
  // 旧 id= 链接仍由 onLoad 兼容
  onShareAppMessage() {
    const { title, imageUrl } = this.sharePayload();
    if (this.data.post) void this.addShareTimes();
    return {
      title,
      path: buildPostSharePath(this.postId),
      imageUrl,
    };
  },

  // P14 分享到朋友圈：仅 Android 右上角入口，打开为单页模式（scene 1154）；同样带 snsId+shareFrom 并计数
  onShareTimeline() {
    const { title, imageUrl } = this.sharePayload();
    if (this.data.post) void this.addShareTimes();
    return {
      title,
      query: buildPostShareQuery(this.postId),
      imageUrl,
    };
  },
});
