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
  listPostLikers,
  castVote,
  type PostVo,
  type CommentVo,
  type CommentSort,
  type PostVoteVo,
  type RecentLikerVo,
  type RecentRewarderVo,
} from '../../services/confession';
import {
  listRewardPlans,
  createPostReward,
  listPostRewarders,
  type RewardPlanVo,
} from '../../services/reward';
import { syncOrderStatus, type WxPayParams } from '../../services/payment';
import { checkFavorite, toggleFavorite } from '../../services/favorite';
import { toggleFollow } from '../../services/follow';
import { uploadImage } from '../../services/upload';
import { formatTime } from '../../utils/auth';
import { isSinglePageMode } from '../../utils/single-page';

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
  recentRewarders: RecentRewarderVo[]; // P0-32 赞赏墙最近头像（后端已带 isMe）
  rewardSummaryText: string; // P0-32 「N 人赞赏 · 共 X 元」（WXML 零表达式，TS 预计算）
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
  replyPage: number;
  replyLoading: boolean;
  createdAt: string;
  timeText: string;
}

// P0-10 回复态：parentId=顶级评论；replyToId=被回复的具体评论（回复顶级评论作者时 undefined）；nickname=展示用
interface ReplyState {
  parentId: string;
  replyToId?: string;
  nickname: string;
}

interface PageData {
  theme: 'light' | 'dark'; // P4 主题骨架：根节点 theme-{{theme}} 驱动 --color-* / --yt-* 变量
  themeColorName: string;
  themeColor: string;
  bodyScrollTop: number; // 几何隔离骨架：scroll-view 内滚位置（锚点定位走 scroll-top）
  post: PostVoView | null;
  commentList: CommentView[];
  page: number;
  pageSize: number;
  total: number; // 顶级评论数（分页用）
  hasMore: boolean;
  loading: boolean;
  commentText: string;
  sending: boolean;
  focus: boolean;
  reply: ReplyState | null;
  anchorId: string; // P1-01 定位高亮的评论/回复 id
  isAuthor: boolean; // P1-10 当前用户是否为帖子作者
  notFound: boolean; // P0-31 分享进入的帖子已删除/下架（20003）明确状态
  likersVisible: boolean; // P0-31 点赞用户列表半屏弹层
  likersList: RecentLikerVo[];
  likersTotal: number;
  likersLoading: boolean;
  likersHasMore: boolean;
  likersNextCursor: string;
  voting: boolean; // P0-31 投票请求中（防连点）
  voteRefreshing: boolean; // 批2阶段5 投票结果刷新/加载中
  voteRefreshFailed: boolean; // 批2阶段5 投票结果刷新失败（展示重试按钮）
  // P0-32 帖子赞赏
  rewardSheetVisible: boolean; // 档位选择半屏弹层
  rewardPlans: RewardPlanVo[];
  selectedRewardCode: string;
  rewarding: boolean; // 下单/支付请求中（防连点）
  rewardersVisible: boolean; // 赞赏用户列表半屏弹层
  rewardersList: RecentRewarderVo[];
  rewardersTotal: number;
  rewardersLoading: boolean;
  rewardersHasMore: boolean;
  rewardersNextCursor: string;
  // P6 评论排序 / 大字号 / 评论图片 / 当前用户 id
  commentSort: CommentSort;
  commentSortText: string;
  bigFont: boolean;
  commentImageUrl: string;
  uploadingCommentImage: boolean;
  myUserId: string;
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
    recentRewarders: p.recentRewarders ?? [], // P0-32 赞赏墙最近头像
    // P0-32 「N 人赞赏 · 共 X 元」：金额字符串转数字去尾零（10.00 → 10），WXML 零表达式
    rewardSummaryText: p.rewardCount
      ? `${p.rewardCount} 人赞赏 · 共 ${formatYuan(p.rewardAmount)} 元`
      : '',
  };
}

// P0-32 金额展示（元）：字符串转数字再转回串（去 Decimal 尾零；NaN 兜底 0）
function formatYuan(amount: string | undefined): string {
  const n = Number(amount ?? 0);
  return Number.isFinite(n) ? String(n) : '0';
}

function toCommentView(c: CommentVo): CommentView {
  return {
    ...c,
    image: c.image ?? null,
    deleted: c.deleted === true,
    timeText: formatTime(c.createdAt),
    replyPage: 1,
    replyLoading: false,
    replies: (c.replies ?? []).map((r) => toCommentView(r)),
  };
}

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    bodyScrollTop: 0,
    post: null,
    commentList: [],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: true,
    loading: false,
    commentText: '',
    sending: false,
    focus: false,
    reply: null,
    anchorId: '',
    isAuthor: false,
    singlePage: false, // 朋友圈单页模式（scene 1154）：展示兜底引导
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
    // P0-32 帖子赞赏
    rewardSheetVisible: false,
    rewardPlans: [] as RewardPlanVo[],
    selectedRewardCode: '',
    rewarding: false,
    rewardersVisible: false,
    rewardersList: [] as RecentRewarderVo[],
    rewardersTotal: 0,
    rewardersLoading: false,
    rewardersHasMore: false,
    rewardersNextCursor: '',
    // P6 评论排序 / 大字号 / 评论图片 / 当前用户 id
    commentSort: 'hot' as CommentSort,
    commentSortText: '热门',
    bigFont: false,
    commentImageUrl: '',
    uploadingCommentImage: false,
    myUserId: '',
  } as PageData,

  postId: '',
  anchorCommentId: '',
  themeUnsubscribe: null as (() => void) | null,
  currentScrollTop: 0,
  myUserId: '',
  sortLongPressedAt: 0,
  requestedSort: 'hot' as CommentSort, // 排序切换请求序号/目标态（防竞态）
  commentSortSeq: 0,

  onLoad(options: { id?: string; focus?: string; commentId?: string }) {
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    const app = getApp<AppInstance>();
    // P4 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });
    if (isSinglePageMode()) {
      this.setData({ singlePage: true });
      return;
    }
    if (!options?.id) {
      wx.showToast({ title: '参数错误', icon: 'none' });
      return;
    }
    this.postId = options.id;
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
    const p = this.data.post;
    if (!p) return;
    wx.setStorageSync('yitong_edit_post_draft', { ...p });
    wx.navigateTo({ url: `/pages/post-create/index?editId=${p.id}` });
  },

  // 内容推广：作者提升曝光（付费置顶）
  onBoost() {
    const p = this.data.post;
    if (!p) return;
    wx.navigateTo({ url: `/pages/boost/index?type=post&id=${p.id}` });
  },

  // P1-10 作者删除帖子（软删）
  onDelete() {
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

  async onShow() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (this.postId && this.data.post) {
      // 返回时刷新点赞/评论数
      this.refreshPost();
    }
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
      this.setData({
        post: toPostView(post, favorite?.favorited ?? false, track?.favorited ?? false),
        commentList: commentsResp.list.map(toCommentView),
        total: commentsResp.total,
        page: 1,
        hasMore: commentsResp.list.length < commentsResp.total,
        isAuthor: !!post.authorId && post.authorId === meId,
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
        const nextList = [...this.data.commentList, ...resp.list.map(toCommentView)];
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
      views.push(...resp.list.map((r) => toCommentView(r)));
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
      const fetched = resp.list.map((r) => toCommentView(r));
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
      this.setData({
        post: toPostView(
          p,
          favorite?.favorited ?? this.data.post?.favorited ?? false,
          track?.favorited ?? this.data.post?.tracked ?? false,
        ),
        isAuthor: !!p.authorId && p.authorId === meId,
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
    if (this.data.loading || !this.data.hasMore || this.data.sending) return;
    const seq = this.commentSortSeq;
    const sort = this.data.commentSort;
    this.setData({ loading: true });
    try {
      const nextPage = this.data.page + 1;
      const resp = await listComments(this.postId, nextPage, this.data.pageSize, sort);
      if (seq !== this.commentSortSeq) return; // 排序切换期间丢弃旧排序翻页结果
      const newViews = resp.list.map(toCommentView);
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
      const delta = rect.top - box.top - 12;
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
      const view = toCommentView(c);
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

  onClickSort() {
    if (Date.now() - this.sortLongPressedAt < 600) return; // 长按切换大字号后不弹排序面板
    const options: Array<{ label: string; sort: CommentSort; text: string }> = [
      { label: '热门排序', sort: 'hot', text: '热门' },
      { label: '时间正序', sort: 'time_asc', text: '正序' },
      { label: '时间倒序', sort: 'time_desc', text: '倒序' },
    ];
    wx.showActionSheet({
      itemList: options.map((o) => o.label),
      success: (res) => {
        const chosen = options[res.tapIndex];
        if (!chosen || chosen.sort === this.requestedSort) return;
        // P6 返工：不先改文案；请求成功后与列表一并更新，失败保持原排序，连点以最后一次请求为准
        this.requestedSort = chosen.sort;
        this.commentSortSeq += 1;
        void this.reloadComments(chosen.sort, chosen.text, this.commentSortSeq);
      },
    });
  },

  // 长按排序按钮：切换大字号评论模式（对齐 duoduo onLongClickSort）
  onLongPressSort() {
    this.sortLongPressedAt = Date.now();
    const bigFont = !this.data.bigFont;
    this.setData({ bigFont });
    wx.showToast({ title: bigFont ? '大字号评论模式' : '标准字号模式', icon: 'none', duration: 1500 });
  },

  async reloadComments(sort: CommentSort, text: string, seq: number) {
    if (seq === this.commentSortSeq) this.setData({ loading: true });
    try {
      const resp = await listComments(this.postId, 1, this.data.pageSize, sort);
      if (seq !== this.commentSortSeq) return; // 已被更新的排序请求覆盖
      const list = resp.list.map(toCommentView);
      if (this.data.commentSort !== sort) {
        // 切换排序并刷新列表，清掉旧排序下的锚点/回复态高亮
        this.setData({
          commentSort: sort,
          commentSortText: text,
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

  // 评论/回复长按菜单：回复 / 复制 / 赞赏（P7 接入占位）/ 举报 / 删除（本人）/ 置顶（帖子作者 + 顶级评论）
  onCommentLongPress(e: WechatMiniprogram.TouchEvent) {
    const id = (e.currentTarget.dataset as { id?: string }).id;
    if (!id) return;
    const comment = this.data.commentList.find((c) => c.id === id);
    if (!comment || comment.deleted) return;
    this.openCommentMenu(comment, null);
  },

  onReplyLongPress(e: WechatMiniprogram.TouchEvent) {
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
    // P6 返工：所属顶级评论已删除时不再提供回复入口（后端回复已删顶级评论会 20005）
    if (!(parent && parent.deleted)) items.push({ key: 'reply', label: '回复' });
    items.push(
      { key: 'copy', label: '复制' },
      { key: 'admire', label: '赞赏' },
      { key: 'report', label: '举报' },
    );
    const myId = this.myUserId || this.data.myUserId;
    if (comment.authorId === myId) items.push({ key: 'delete', label: '删除' });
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
        // P7 接入人品赞赏
        wx.showToast({ title: '评论赞赏即将上线', icon: 'none' });
        break;
      case 'report':
        wx.showModal({
          title: '举报评论',
          editable: true,
          placeholderText: '选填：举报原因（如辱骂/广告）',
          confirmText: '举报',
          confirmColor: '#E63946',
          success: async (r) => {
            if (!r.confirm) return;
            try {
              await reportComment(comment.id, r.content || undefined);
              wx.showToast({ title: '已举报，平台将核实', icon: 'success' });
            } catch {
              // 服务层已 toast
            }
          },
        });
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
    wx.navigateTo({ url: '/pages/confession/index' });
  },

  // ===== P0-31 点赞墙 / 投票 =====

  // 点赞墙「查看全部」：打开半屏弹层并拉第一页
  async openLikers() {
    const p = this.data.post;
    if (!p) return;
    this.setData({ likersVisible: true, likersList: [], likersTotal: p.likeCount, likersHasMore: false, likersNextCursor: '' });
    await this.loadLikers(true);
  },

  closeLikers() {
    this.setData({ likersVisible: false });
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

  // ===== P0-32 帖子赞赏 =====

  // 打开档位选择半屏弹层：拉启用档位并默认选中第一档（1 元）
  async openRewardSheet() {
    const p = this.data.post;
    if (!p || this.data.isAuthor) return; // 自己帖不显示赞赏入口（双保险，服务端同样校验 20014）
    this.setData({ rewardSheetVisible: true, rewardPlans: [], selectedRewardCode: '' });
    try {
      const plans = await listRewardPlans(this.postId);
      this.setData({ rewardPlans: plans, selectedRewardCode: plans[0]?.code ?? '' });
    } catch {
      // 服务层已 toast；弹层留在空态可关闭
    }
  },

  closeRewardSheet() {
    if (this.data.rewarding) return; // 支付进行中不允许关闭（防重复下单）
    this.setData({ rewardSheetVisible: false });
  },

  selectRewardPlan(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    if (code) this.setData({ selectedRewardCode: code });
  },

  // 确认赞赏：下单（金额服务端按档位算，前端只传 planCode）→
  // dev mock 直接完成（wxPayParams=null）→ 刷新详情；生产 wx.requestPayment 原样透传参数 → 成功刷新详情，
  // 失败/取消走 syncOrderStatus 兜底对账（与 boost 页同模式）
  async confirmReward() {
    const p = this.data.post;
    if (!p || !this.data.selectedRewardCode || this.data.rewarding) return;
    this.setData({ rewarding: true });
    try {
      const result = await createPostReward(this.postId, this.data.selectedRewardCode);
      // dev mock：订单已直接完成（无 wxPayParams）
      if (!result.wxPayParams) {
        wx.showToast({ title: '赞赏成功', icon: 'success' });
        this.setData({ rewardSheetVisible: false });
        await this.refreshPost();
        return;
      }
      // 生产：拉起微信支付（V3 JSAPI，参数后端算好原样透传）
      try {
        await this.requestWxPay(result.wxPayParams);
        // 微信侧成功：sync 兜底对账（回调可能稍有延迟），失败不阻塞
        await syncOrderStatus(result.orderId).catch(() => undefined);
        wx.showToast({ title: '赞赏成功', icon: 'success' });
        this.setData({ rewardSheetVisible: false });
        await this.refreshPost();
      } catch {
        // 取消/失败：对账订单状态，保留弹层可重试（复用 PENDING 订单）
        let message = '支付未完成，可稍后重试';
        try {
          const synced = await syncOrderStatus(result.orderId);
          if (synced.message) message = synced.message;
        } catch {
          // 微信取消后可能暂未返回最终状态，保留订单供后续重试复用
        }
        wx.showToast({ title: message, icon: 'none' });
      }
    } catch {
      // 服务层已 toast（50009 档位下架 / 20003 帖子不存在 / 20014 自己帖 / 限流 429）
    } finally {
      this.setData({ rewarding: false });
    }
  },

  // 微信支付拉起（V3 JSAPI 五要素原样透传）
  requestWxPay(params: WxPayParams): Promise<void> {
    return new Promise((resolve, reject) => {
      wx.requestPayment({
        timeStamp: params.timeStamp,
        nonceStr: params.nonceStr,
        package: params.package,
        signType: params.signType,
        paySign: params.paySign,
        success: () => resolve(),
        fail: (e) => reject(e),
      });
    });
  },

  // 赞赏墙「查看全部」：打开半屏弹层并拉第一页（形态与点赞墙弹层一致）
  async openRewarders() {
    const p = this.data.post;
    if (!p) return;
    this.setData({ rewardersVisible: true, rewardersList: [], rewardersTotal: p.rewardCount ?? 0, rewardersHasMore: false, rewardersNextCursor: '' });
    await this.loadRewarders(true);
  },

  closeRewarders() {
    this.setData({ rewardersVisible: false });
  },

  // 赞赏用户列表分页（游标 = 赞赏时间倒序）
  async loadRewarders(reset: boolean) {
    if (this.data.rewardersLoading) return;
    this.setData({ rewardersLoading: true });
    try {
      const cursor = reset ? undefined : this.data.rewardersNextCursor || undefined;
      const r = await listPostRewarders(this.postId, cursor, 30);
      this.setData({
        rewardersList: reset ? r.list : [...this.data.rewardersList, ...r.list],
        rewardersTotal: r.total,
        rewardersHasMore: r.hasMore,
        rewardersNextCursor: r.nextCursor ?? '',
      });
    } catch {
      // 服务层已 toast
    } finally {
      this.setData({ rewardersLoading: false });
    }
  },

  async loadMoreRewarders() {
    if (!this.data.rewardersHasMore || this.data.rewardersLoading) return;
    await this.loadRewarders(false);
  },

  // 投一票（P3：单选点击即投；多选先勾选再点「确认投票」）；votable 才可点；成功后用服务端最新 VO 替换渲染
  // 批2阶段5：失败/响应丢失走 refreshVote 刷新结果（含加载/重试态）
  async onVoteOption(e: WechatMiniprogram.TouchEvent) {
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
    if (!this.data.post) return;
    const p = this.data.post;
    const nextLiked = !p.liked;
    const nextCount = p.likeCount + (nextLiked ? 1 : -1);
    this.setData({
      'post.liked': nextLiked,
      'post.likeCount': Math.max(0, nextCount),
    });
    try {
      await toggleLike(p.id);
      // P0-31 点赞/取消后刷新点赞墙最近头像（轻量接口失败不阻塞）
      void this.refreshRecentLikers();
    } catch {
      this.setData({ 'post.liked': p.liked, 'post.likeCount': p.likeCount });
    }
  },

  // P0-31 刷新详情的点赞墙头像（不动其余字段）
  async refreshRecentLikers() {
    try {
      const p = await getPost(this.postId);
      if (p.recentLikers) {
        this.setData({ 'post.recentLikers': p.recentLikers } as Record<string, unknown>);
        this.setData({ 'post.likeCount': p.likeCount } as Record<string, unknown>);
      }
    } catch {
      // ignore
    }
  },

  // P1-02 评论点赞（含回复）。乐观更新 + 失败回滚

  // P1-02 评论点赞（含回复）。乐观更新 + 失败回滚
  async onCommentLike(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id: string };
    const list = this.data.commentList;
    const update = (arr: CommentView[]): { next: CommentView[]; found: { liked: boolean; likeCount: number } | null } => {
      let found: { liked: boolean; likeCount: number } | null = null;
      const next = arr.map((c) => {
        if (c.id === id && c.parentId === null) {
          const liked = !c.liked;
          const likeCount = Math.max(0, c.likeCount + (liked ? 1 : -1));
          found = { liked, likeCount };
          return { ...c, liked, likeCount };
        }
        if (c.replies.length > 0) {
          let touched = false;
          const replies = c.replies.map((r) => {
            if (r.id === id) {
              const liked = !r.liked;
              const likeCount = Math.max(0, r.likeCount + (liked ? 1 : -1));
              found = { liked, likeCount };
              touched = true;
              return { ...r, liked, likeCount };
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
          if (c.id === id && c.parentId === null) return { ...c, liked: r.liked, likeCount: r.likeCount };
          if (c.replies.length > 0) {
            const replies = c.replies.map((rr) => (rr.id === id ? { ...rr, liked: r.liked, likeCount: r.likeCount } : rr));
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
    const userId = e.currentTarget.dataset.id as string;
    if (!userId) return;
    wx.navigateTo({
      url: `/pages/user-profile/index?id=${encodeURIComponent(userId)}`,
    });
  },

  onReport() {
    wx.showModal({
      title: '举报',
      editable: true,
      placeholderText: '选填：举报原因（如虚假信息/违规）',
      confirmText: '举报',
      confirmColor: '#E63946',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await reportPost(this.postId, r.content || undefined);
          wx.showToast({ title: '已举报，平台将核实', icon: 'success' });
        } catch {
          /* toast */
        }
      },
    });
  },

  // P0-31 分享标题带上下文：{作者昵称}：{内容前 20 字}（匿名帖 authorNickname 即匿名昵称）；
  // 卡片图取帖子首图（视频帖取封面，无图不传走微信默认截图）；path 沿用 id 参数保持兼容
  sharePayload() {
    const p = this.data.post;
    const title = p ? `${p.authorNickname}：${p.content.slice(0, 20)}` : '温州大学校园墙';
    const imageUrl = p ? (p.images[0] || p.videoCover || undefined) : undefined;
    return { title, imageUrl };
  },

  // 转发给微信好友：详情页转发按钮 + 右上角菜单分享都走这里
  onShareAppMessage() {
    const { title, imageUrl } = this.sharePayload();
    return {
      title,
      path: `/pages/post-detail/index?id=${this.postId}`,
      imageUrl,
    };
  },

  // 分享到朋友圈：仅 Android 右上角入口，打开为单页模式
  onShareTimeline() {
    const { title, imageUrl } = this.sharePayload();
    return {
      title,
      query: `id=${this.postId}`,
      imageUrl,
    };
  },
});
