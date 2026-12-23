import type { AppInstance } from '../../../app';
import {
  toggleLike,
  listSearchSubscriptions,
  createSearchSubscription,
  deleteSearchSubscription,
  getSearchSubscriptionTimeline,
  type PostVo,
  type SearchSubscriptionVo,
} from '../../../services/confession';
import { connectIm, getImToken, getImStatus, isLoggedIn } from '../../../services/im';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  getSearchSubscriptionTemplateId,
  requestSearchSubscription,
} from '../../../services/subscribe-message';

// 搜索补齐 阶段4：订阅关键词页（关键词列表 + 添加/删除 + 订阅通知按钮）
// 同一页面兼作订阅词命中帖流（?id=<订阅id 或 all>&keyword=<词>）：帖子卡片 + 游标翻页。
// 配色只用 --color-* 主题变量（主色 #F9C801）；无底部固定操作栏。
// WXML 零方法调用 / 零数组对象字面量；原生 input 位于顶层 fixed 弹层内，自绘 placeholder + 几何隔离。

const MAX_SUBSCRIPTIONS = 10;
const MAX_KEYWORD_LEN = 30;

type Theme = 'light' | 'dark';
type ViewMode = 'list' | 'timeline';

function decodeQuery(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

Page({
  data: {
    theme: 'light' as Theme,
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    mode: 'list' as ViewMode,
    loading: false,
    subscriptions: [] as SearchSubscriptionVo[],
    // 添加关键词弹层
    addVisible: false,
    keywordInput: '',
    keywordCount: 0,
    adding: false,
    // 命中帖流
    timelineKeyword: '',
    timelinePosts: [] as PostVo[],
    timelineNextCursor: null as string | null,
    timelineHasMore: false,
    timelineLoading: false,
    timelineLoadingMore: false,
    anonymousContentEnabled: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  subscriptionId: '',
  timelineLoaded: false,
  _timelineSeq: 0,

  onLoad(options: Record<string, string | undefined>) {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });

    const id = options?.id ? decodeQuery(options.id) : '';
    if (!id) return;
    this.subscriptionId = id;
    const keyword = options?.keyword ? decodeQuery(options.keyword) : '';
    const timelineKeyword = keyword || (id === 'all' ? '全部' : '关键词');
    this.setData({ mode: 'timeline', timelineKeyword });
    wx.setNavigationBarTitle({ title: id === 'all' ? '全部订阅帖流' : `关键词：${timelineKeyword}` });

    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.setData({
        anonymousContentEnabled: enabled,
        ...(enabled ? {} : { timelinePosts: this.data.timelinePosts.filter((post) => !post.isAnonymous) }),
      });
      // 匿名内容开关打开后需重新拉取以补回之前被过滤的匿名帖
      if (changed && enabled && this.timelineLoaded) void this.reloadTimeline();
    });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    unbindAnonymousContentVisibility(this);
  },

  async onShow() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    // 经 services/im.ts 单连接幂等接入（已连接/连接中不重复建连，不影响聊天 handler）
    void this.ensureImConnected(app);
    if (this.data.mode === 'timeline') {
      if (!this.timelineLoaded) {
        this.timelineLoaded = true;
        await this.reloadTimeline();
      }
      return;
    }
    await this.loadSubscriptions();
  },

  async ensureImConnected(app: AppInstance) {
    const status = getImStatus();
    if (isLoggedIn() || status === 'connecting' || status === 'connected' || status === 'reconnecting') return;
    try {
      const cred = await getImToken(app);
      await connectIm(cred);
    } catch {
      // WS 连接失败静默：页面数据走 HTTP 接口，不影响使用
    }
  },

  onPullDownRefresh() {
    if (this.data.mode === 'timeline') {
      void this.reloadTimeline();
      return;
    }
    void this.loadSubscriptions().finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (this.data.mode === 'timeline') void this.loadMoreTimeline();
  },

  async loadSubscriptions() {
    this.setData({ loading: true });
    try {
      const list = await listSearchSubscriptions();
      this.setData({ subscriptions: list, loading: false });
    } catch {
      // request 层已 toast
      this.setData({ loading: false });
    }
  },

  // ===== 关键词列表：进命中帖流 / 删除 / 添加 / 订阅通知 =====

  openTimeline(e: WechatMiniprogram.TouchEvent) {
    const id = (e.currentTarget.dataset.id as string) ?? '';
    const keyword = (e.currentTarget.dataset.keyword as string) ?? '';
    if (!id) return;
    wx.navigateTo({
      url: `/pages/search/subscribe/index?id=${encodeURIComponent(id)}&keyword=${encodeURIComponent(keyword)}`,
    });
  },

  async onDeleteTap(e: WechatMiniprogram.TouchEvent) {
    // 「全部」不可删（无删除按钮），此处兜底拦截
    const id = (e.currentTarget.dataset.id as string) ?? '';
    const keyword = (e.currentTarget.dataset.keyword as string) ?? '';
    if (!id || id === 'all') return;
    const res = await wx.showModal({
      title: '删除关键词',
      content: `确定删除订阅关键词「${keyword}」吗？删除后不再接收该词的新帖提醒。`,
      confirmText: '删除',
      confirmColor: '#F53F3F',
    });
    if (!res.confirm) return;
    try {
      await deleteSearchSubscription(id);
      wx.showToast({ title: '已删除', icon: 'none' });
      await this.loadSubscriptions();
    } catch {
      // request 层已 toast
    }
  },

  openAdd() {
    if (this.data.subscriptions.length >= MAX_SUBSCRIPTIONS) {
      wx.showToast({ title: `最多订阅 ${MAX_SUBSCRIPTIONS} 个关键词`, icon: 'none' });
      return;
    }
    this.setData({ addVisible: true, keywordInput: '', keywordCount: 0 });
  },

  closeAdd() {
    if (this.data.adding) return;
    this.setData({ addVisible: false });
  },

  // 弹层内容区 catchtap 占位：阻止冒泡到遮罩关闭
  noop() {},

  onKeywordInput(e: WechatMiniprogram.Input) {
    const value = e.detail.value ?? '';
    this.setData({ keywordInput: value, keywordCount: value.length });
  },

  async onAddConfirm() {
    if (this.data.adding) return;
    const keyword = this.data.keywordInput.trim();
    if (!keyword) {
      wx.showToast({ title: '请输入关键词', icon: 'none' });
      return;
    }
    if (keyword.length > MAX_KEYWORD_LEN) {
      wx.showToast({ title: `关键词最多 ${MAX_KEYWORD_LEN} 个字`, icon: 'none' });
      return;
    }
    if (this.data.subscriptions.some((item) => item.keyword === keyword)) {
      wx.showToast({ title: '已订阅该关键词', icon: 'none' });
      return;
    }
    if (this.data.subscriptions.length >= MAX_SUBSCRIPTIONS) {
      wx.showToast({ title: `最多订阅 ${MAX_SUBSCRIPTIONS} 个关键词`, icon: 'none' });
      return;
    }
    this.setData({ adding: true });
    try {
      await createSearchSubscription(keyword);
      this.setData({ addVisible: false, keywordInput: '', keywordCount: 0, adding: false });
      wx.showToast({ title: '订阅成功', icon: 'none' });
      await this.loadSubscriptions();
    } catch {
      // request 层已 toast（含超上限 / 内容安全命中等业务错误）
      this.setData({ adding: false });
    }
  },

  // 订阅通知：模板未配置时静默降级为提示，不阻断页面
  async onSubscribeNotify() {
    const tmplId = await getSearchSubscriptionTemplateId();
    if (!tmplId) {
      wx.showToast({ title: '订阅消息模板暂未配置，站内与实时提醒仍会通知你', icon: 'none' });
      return;
    }
    if (!wx.requestSubscribeMessage) {
      wx.showToast({ title: '当前微信版本不支持订阅通知', icon: 'none' });
      return;
    }
    const accepted = await requestSearchSubscription();
    wx.showToast({ title: accepted ? '已开启订阅通知' : '未开启订阅通知', icon: 'none' });
  },

  // ===== 订阅词命中帖流（游标翻页） =====

  filterTimelinePosts(list: PostVo[]): PostVo[] {
    return this.data.anonymousContentEnabled ? list : list.filter((post) => !post.isAnonymous);
  },

  async reloadTimeline() {
    if (!this.subscriptionId) return;
    const seq = ++this._timelineSeq;
    this.setData({
      timelineLoading: true,
      timelineLoadingMore: false,
      timelinePosts: [],
      timelineNextCursor: null,
      timelineHasMore: false,
    });
    try {
      const r = await getSearchSubscriptionTimeline(this.subscriptionId, undefined, 20);
      if (seq !== this._timelineSeq) return;
      const nextCursor = r.nextCursor ?? null;
      this.setData({
        timelinePosts: this.filterTimelinePosts(r.list ?? []),
        timelineNextCursor: nextCursor,
        timelineHasMore: !!r.hasMore || !!nextCursor,
      });
    } catch {
      if (seq !== this._timelineSeq) return;
      wx.showToast({ title: '加载失败', icon: 'none' });
    } finally {
      if (seq === this._timelineSeq) this.setData({ timelineLoading: false });
      wx.stopPullDownRefresh();
    }
  },

  async loadMoreTimeline() {
    if (this.data.timelineLoading || this.data.timelineLoadingMore) return;
    if (!this.data.timelineHasMore) return;
    const cursor = this.data.timelineNextCursor;
    if (!cursor) return;
    const seq = this._timelineSeq;
    this.setData({ timelineLoadingMore: true });
    try {
      const r = await getSearchSubscriptionTimeline(this.subscriptionId, cursor, 20);
      if (seq !== this._timelineSeq) return;
      const nextCursor = r.nextCursor ?? null;
      this.setData({
        timelinePosts: [...this.data.timelinePosts, ...this.filterTimelinePosts(r.list ?? [])],
        timelineNextCursor: nextCursor,
        timelineHasMore: !!r.hasMore || !!nextCursor,
        timelineLoadingMore: false,
      });
    } catch {
      if (seq !== this._timelineSeq) return;
      wx.showToast({ title: '加载失败', icon: 'none' });
      this.setData({ timelineLoadingMore: false });
    }
  },

  async onLike(e: WechatMiniprogram.CustomEvent) {
    const { id } = e.detail as { id: string };
    const idx = this.data.timelinePosts.findIndex((post) => post.id === id);
    if (idx < 0) return;
    const post = this.data.timelinePosts[idx];
    if (!post) return;
    const nextLiked = !post.liked;
    this.setData({
      [`timelinePosts[${idx}].liked`]: nextLiked,
      [`timelinePosts[${idx}].likeCount`]: Math.max(0, post.likeCount + (nextLiked ? 1 : -1)),
    });
    try {
      await toggleLike(id);
    } catch {
      this.setData({
        [`timelinePosts[${idx}].liked`]: post.liked,
        [`timelinePosts[${idx}].likeCount`]: post.likeCount,
      });
    }
  },
});