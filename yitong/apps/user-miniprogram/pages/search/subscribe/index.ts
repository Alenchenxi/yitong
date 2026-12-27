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
// P18-10：对照逆向 packagesA/subscribeKeyword 改单页结构（aligned）：
// - 标题+订阅通知 / 关键词 chips（全部+各词+添加）/ 分隔线提示（含消息通知权限 wx.openSetting）/ 帖流
// - selectedId（all 或订阅 id）+ selectKeyword 只改状态并用 _timelineSeq 重拉帖流，不 navigateTo
// - 兼容旧入口 ?id=&keyword=；删除当前选中词回退全部；新增成功选中新词
// - 添加关键词改底部半屏弹层（取消/保存），focus 使用独立变量 inputFocus
// - 配色只用 --color-* 主题变量（主色 #F9C801）；WXML 零方法调用 / 零数组对象字面量

const MAX_SUBSCRIPTIONS = 10;
const MAX_KEYWORD_LEN = 30;
const EMPTY_HINT = '还没有订阅关键词，点击「添加关键词」试试';

type Theme = 'light' | 'dark';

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
    loading: false,
    subscriptions: [] as SearchSubscriptionVo[],
    selectedId: 'all',
    selectedKeyword: '全部',
    // 添加关键词半屏弹层（focus 用独立变量，避免与弹层显隐互相牵制）
    addVisible: false,
    keywordInput: '',
    keywordCount: 0,
    adding: false,
    inputFocus: false,
    // 命中帖流
    timelinePosts: [] as PostVo[],
    timelineNextCursor: null as string | null,
    timelineHasMore: false,
    timelineLoading: false,
    timelineLoadingMore: false,
    placeholderText: '',
    anonymousContentEnabled: false,
    refreshing: false, // P29 scroll-view 下拉刷新受控态
  },

  themeUnsubscribe: null as (() => void) | null,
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

    // 兼容旧入口 ?id=<订阅id 或 all>&keyword=<词>：直接选中对应词（仍为单页，不再跳转）
    const rawId = options?.id ? decodeQuery(options.id) : '';
    if (rawId) {
      const keyword = options?.keyword ? decodeQuery(options.keyword) : '';
      const selectedKeyword = rawId === 'all' ? '全部' : keyword || '关键词';
      this.setData({ selectedId: rawId, selectedKeyword });
      wx.setNavigationBarTitle({ title: rawId === 'all' ? '全部订阅帖流' : `关键词：${selectedKeyword}` });
    }

    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.setData(
        {
          anonymousContentEnabled: enabled,
          ...(enabled ? {} : { timelinePosts: this.data.timelinePosts.filter((post) => !post.isAnonymous) }),
        },
        () => this.updatePlaceholder(),
      );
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
    const selectionChanged = await this.loadSubscriptions();
    if (!this.timelineLoaded) {
      this.timelineLoaded = true;
      await this.reloadTimeline();
      return;
    }
    if (selectionChanged) await this.reloadTimeline();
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

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.reloadTimeline();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // scroll-view bindscrolltolower 触底加载
  onReachBottom() {
    void this.loadMoreTimeline();
  },

  // 分隔线占位文案（加载中 / 空态 / 没有更多，TS 预计算，WXML 零方法调用）
  updatePlaceholder() {
    const { subscriptions, timelineLoading, timelineLoadingMore, timelinePosts, timelineHasMore } = this.data;
    let text = '';
    if (timelineLoading) text = '加载中…';
    else if (subscriptions.length === 0) text = EMPTY_HINT;
    else if (timelineLoadingMore) text = '加载中…';
    else if (timelinePosts.length === 0) text = '暂无命中内容';
    else if (!timelineHasMore) text = '没有更多内容';
    this.setData({ placeholderText: text });
  },

  async loadSubscriptions(): Promise<boolean> {
    this.setData({ loading: true });
    try {
      const list = await listSearchSubscriptions();
      const currentId = this.data.selectedId;
      let nextId = currentId;
      let nextKeyword = this.data.selectedKeyword;
      if (currentId !== 'all') {
        const found = list.find((item) => item.id === currentId);
        if (found) {
          nextKeyword = found.keyword;
        } else {
          // 当前选中的订阅词被删除（含其他端删除）→ 回退「全部」
          nextId = 'all';
          nextKeyword = '全部';
        }
      }
      const selectionChanged = nextId !== currentId;
      this.setData(
        {
          subscriptions: list,
          selectedId: nextId,
          selectedKeyword: nextKeyword,
          loading: false,
        },
        () => this.updatePlaceholder(),
      );
      return selectionChanged;
    } catch {
      // request 层已 toast
      this.setData({ loading: false }, () => this.updatePlaceholder());
      return false;
    }
  },

  // ===== 关键词 chips：切换（不跳页）/ 删除 / 添加弹层 / 订阅通知 =====

  selectKeyword(e: WechatMiniprogram.TouchEvent) {
    const id = (e.currentTarget.dataset.id as string) ?? '';
    const keyword = (e.currentTarget.dataset.keyword as string) ?? '';
    if (!id || id === this.data.selectedId) return;
    const selectedKeyword = id === 'all' ? '全部' : keyword || '关键词';
    this.setData({ selectedId: id, selectedKeyword });
    void this.reloadTimeline();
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
    const wasSelected = this.data.selectedId === id;
    try {
      await deleteSearchSubscription(id);
      wx.showToast({ title: '已删除', icon: 'none' });
      await this.loadSubscriptions();
      if (wasSelected) await this.reloadTimeline();
    } catch {
      // request 层已 toast
    }
  },

  openAdd() {
    if (this.data.subscriptions.length >= MAX_SUBSCRIPTIONS) {
      wx.showToast({ title: `最多订阅 ${MAX_SUBSCRIPTIONS} 个关键词`, icon: 'none' });
      return;
    }
    this.setData({ addVisible: true, keywordInput: '', keywordCount: 0, inputFocus: false }, () => {
      this.setData({ inputFocus: true });
    });
  },

  closeAdd() {
    if (this.data.adding) return;
    this.setData({ addVisible: false, inputFocus: false });
  },

  // 半屏弹层内容区 catchtap 占位：阻止冒泡到遮罩关闭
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
      const created = await createSearchSubscription(keyword);
      this.setData({
        addVisible: false,
        keywordInput: '',
        keywordCount: 0,
        adding: false,
        inputFocus: false,
      });
      wx.showToast({ title: '订阅成功', icon: 'none' });
      await this.loadSubscriptions();
      const createdId = created && created.id ? created.id : '';
      const found = createdId
        ? this.data.subscriptions.find((item) => item.id === createdId)
        : this.data.subscriptions.find((item) => item.keyword === keyword);
      if (found) {
        this.setData({ selectedId: found.id, selectedKeyword: found.keyword });
        await this.reloadTimeline();
      }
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

  // 分隔线提示中的「消息通知权限」→ 打开小程序设置页（对齐逆向 onClickSetting）
  onOpenSetting() {
    wx.openSetting({});
  },

  // ===== 订阅词命中帖流（游标翻页，selectedId 切换用 _timelineSeq 防竞态） =====

  filterTimelinePosts(list: PostVo[]): PostVo[] {
    return this.data.anonymousContentEnabled ? list : list.filter((post) => !post.isAnonymous);
  },

  async reloadTimeline() {
    const seq = ++this._timelineSeq;
    this.setData({
      timelineLoading: true,
      timelineLoadingMore: false,
      timelinePosts: [],
      timelineNextCursor: null,
      timelineHasMore: false,
      placeholderText: '加载中…',
    });
    try {
      const r = await getSearchSubscriptionTimeline(this.data.selectedId, undefined, 20);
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
      if (seq === this._timelineSeq) {
        this.setData({ timelineLoading: false }, () => this.updatePlaceholder());
        wx.stopPullDownRefresh();
      }
    }
  },

  async loadMoreTimeline() {
    if (this.data.timelineLoading || this.data.timelineLoadingMore) return;
    if (!this.data.timelineHasMore) return;
    const cursor = this.data.timelineNextCursor;
    if (!cursor) return;
    const seq = this._timelineSeq;
    const id = this.data.selectedId;
    this.setData({ timelineLoadingMore: true }, () => this.updatePlaceholder());
    try {
      const r = await getSearchSubscriptionTimeline(id, cursor, 20);
      if (seq !== this._timelineSeq) return;
      const nextCursor = r.nextCursor ?? null;
      this.setData({
        timelinePosts: [...this.data.timelinePosts, ...this.filterTimelinePosts(r.list ?? [])],
        timelineNextCursor: nextCursor,
        timelineHasMore: !!r.hasMore || !!nextCursor,
      });
    } catch {
      if (seq !== this._timelineSeq) return;
      wx.showToast({ title: '加载失败', icon: 'none' });
    } finally {
      if (seq === this._timelineSeq) {
        this.setData({ timelineLoadingMore: false }, () => this.updatePlaceholder());
      }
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
      const curIdx = this.data.timelinePosts.findIndex((item) => item.id === id);
      if (curIdx < 0) return;
      this.setData({
        [`timelinePosts[${curIdx}].liked`]: post.liked,
        [`timelinePosts[${curIdx}].likeCount`]: post.likeCount,
      });
    }
  },
});
