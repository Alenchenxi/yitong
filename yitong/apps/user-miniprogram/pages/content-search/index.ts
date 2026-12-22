import type { AppInstance } from '../../app';
import { searchPosts, hotKeywords, type PostVo, type PostSearchSort } from '../../services/confession';
import {
  listPosts as listTreeholePosts,
  getAnonymousToken,
  hasAnonToken,
  type AnonPostVo,
} from '../../services/treehole';
import { listJobPosts, type JobPostVo } from '../../services/job';
import { addHistory, getHistory, clearHistory } from '../../utils/search-history';
import { formatTime } from '../../utils/auth';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import {
  bindJobModuleVisibility,
  unbindJobModuleVisibility,
} from '../../utils/job-module';

// 内容搜索页（广场搜索栏落地页）：表白墙 / 树洞 / 兼职，按当前圈子作用域
type Tab = 'confession' | 'treehole' | 'job';
type Sort = PostSearchSort;

const ALL_TABS: Array<{ key: Tab; label: string; anonymousOnly?: boolean; jobOnly?: boolean }> = [
  { key: 'confession', label: '表白墙' },
  { key: 'treehole', label: '树洞', anonymousOnly: true },
  { key: 'job', label: '兼职', jobOnly: true },
];

// 表白墙搜索结果排序（原版搜索：最新=time / 热度=hot）
const SORTS: Array<{ key: Sort; label: string }> = [
  { key: 'latest', label: '最新' },
  { key: 'hot', label: '热度' },
];

Page({
  data: {
    q: '',
    tabs: ALL_TABS.filter((item) => !item.anonymousOnly && !item.jobOnly),
    anonymousContentEnabled: false,
    jobModuleEnabled: false,
    tab: 'confession' as Tab,
    loading: false,
    history: [] as string[],
    hasSearched: false,
    sorts: SORTS,
    sort: 'latest' as Sort,
    hotWords: [] as string[],
    nextCursor: null as string | null,
    hasMore: false,
    loadingMore: false,
    postResults: [] as Array<PostVo & { timeText: string }>,
    treeholeResults: [] as Array<AnonPostVo & { timeText: string }>,
    jobResults: [] as JobPostVo[],
  },

  onLoad() {
    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.updateAnonymousContentVisibility(enabled);
      if (changed && this.data.hasSearched) void this.runSearch();
    });
    bindJobModuleVisibility(this, (enabled) => {
      const changed = enabled !== this.data.jobModuleEnabled;
      this.updateJobModuleVisibility(enabled);
      if (changed && this.data.hasSearched) void this.runSearch();
    });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindJobModuleVisibility(this);
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    const tab = !enabled && this.data.tab === 'treehole' ? 'confession' : this.data.tab;
    this.setData({
      anonymousContentEnabled: enabled,
      tab,
      tabs: ALL_TABS.filter((item) =>
        (enabled || !item.anonymousOnly) && (this.data.jobModuleEnabled || !item.jobOnly)),
      ...(!enabled ? { treeholeResults: [] } : {}),
    });
  },

  updateJobModuleVisibility(enabled: boolean) {
    const tab = !enabled && this.data.tab === 'job' ? 'confession' as Tab : this.data.tab;
    this.setData({
      jobModuleEnabled: enabled,
      tab,
      tabs: ALL_TABS.filter((item) =>
        (this.data.anonymousContentEnabled || !item.anonymousOnly) && (enabled || !item.jobOnly)),
      ...(!enabled ? { jobResults: [] } : {}),
    });
  },

  async onShow() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const anonymousContentEnabled = await app.getAnonymousContentVisibility();
    this.updateAnonymousContentVisibility(anonymousContentEnabled);
    const jobModuleEnabled = await app.getJobModuleVisibility();
    this.updateJobModuleVisibility(jobModuleEnabled);
    this.setData({
      history: getHistory(),
    });
    void this.loadHot();
  },

  async loadHot() {
    try {
      const r = await hotKeywords();
      this.setData({
        hotWords: r.list.map((item) => item.keyword).filter((kw) => !!kw),
      });
    } catch {
      // 热搜加载失败静默，不阻塞搜索
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ q: e.detail.value });
  },

  onConfirm() {
    this.runSearch();
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as Tab;
    this.setData({ tab });
    if (this.data.hasSearched) this.runSearch();
  },

  tapHistory(e: WechatMiniprogram.TouchEvent) {
    const kw = (e.currentTarget.dataset.kw as string) ?? '';
    this.setData({ q: kw });
    this.runSearch();
  },

  tapHot(e: WechatMiniprogram.TouchEvent) {
    const kw = (e.currentTarget.dataset.kw as string) ?? '';
    if (!kw) return;
    this.setData({ q: kw });
    this.runSearch();
  },

  // 最新/热度切换：仅表白墙结果支持排序，切换后重置并从头重拉（并发由 _searchSeq 保护）
  switchSort(e: WechatMiniprogram.TouchEvent) {
    const sort = e.currentTarget.dataset.sort as Sort | undefined;
    if (!sort || sort === this.data.sort) return;
    this.setData({ sort });
    if (this.data.hasSearched && this.data.tab === 'confession') void this.runSearch();
  },

  clearHistoryTap() {
    clearHistory();
    this.setData({ history: [] });
  },

  async runSearch() {
    const q = this.data.q.trim();
    if (!q) return;
    // 加载中也允许发起新搜索（切 tab / 切排序 / 点热搜或历史）：
    // 递增序号使旧请求的响应被丢弃，仅最新序号请求负责 loading 复位。
    const seq = ++this._searchSeq;
    this.setData({
      loading: true,
      hasSearched: true,
      postResults: [],
      nextCursor: null,
      hasMore: false,
      loadingMore: false,
    });
    addHistory(q);
    this.setData({ history: getHistory() });
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    try {
      if (this.data.tab === 'confession') {
        const r = await searchPosts(q, 20, communityId, this.data.sort);
        if (seq !== this._searchSeq) return;
        const visiblePosts = this.data.anonymousContentEnabled
          ? r.list
          : r.list.filter((post) => !post.isAnonymous);
        this.setData({
          postResults: visiblePosts.map((p) => ({ ...p, timeText: formatTime(p.createdAt) })),
          nextCursor: r.nextCursor ?? null,
          hasMore: !!r.nextCursor,
        });
      } else if (this.data.tab === 'treehole' && this.data.anonymousContentEnabled) {
        if (!hasAnonToken()) await getAnonymousToken().catch(() => {});
        const r = await listTreeholePosts(undefined, 'latest', undefined, communityId, q);
        if (seq !== this._searchSeq) return;
        this.setData({
          treeholeResults: r.list.map((post) => ({ ...post, timeText: formatTime(post.createdAt) })),
        });
      } else if (this.data.jobModuleEnabled) {
        const r = await listJobPosts({ keyword: q, communityId });
        if (seq !== this._searchSeq) return;
        this.setData({ jobResults: r.list });
      } else {
        this.setData({ jobResults: [] });
      }
    } catch {
      if (seq !== this._searchSeq) return;
      wx.showToast({ title: '搜索失败', icon: 'none' });
    } finally {
      if (seq === this._searchSeq) this.setData({ loading: false });
    }
  },

  onReachBottom() {
    void this.loadMorePosts();
  },

  // 表白墙搜索结果触底翻页：游标取后端 nextCursor，无更多即停
  async loadMorePosts() {
    if (this.data.tab !== 'confession' || this.data.loading || this.data.loadingMore) return;
    const q = this.data.q.trim();
    const cursor = this.data.nextCursor;
    if (!q || !this.data.hasSearched || !this.data.hasMore || !cursor) return;
    const seq = this._searchSeq;
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    this.setData({ loadingMore: true });
    try {
      const r = await searchPosts(q, 20, communityId, this.data.sort, cursor);
      if (seq !== this._searchSeq) return;
      const visiblePosts = this.data.anonymousContentEnabled
        ? r.list
        : r.list.filter((post) => !post.isAnonymous);
      this.setData({
        postResults: [
          ...this.data.postResults,
          ...visiblePosts.map((p) => ({ ...p, timeText: formatTime(p.createdAt) })),
        ],
        nextCursor: r.nextCursor ?? null,
        hasMore: !!r.nextCursor,
      });
    } catch {
      if (seq !== this._searchSeq) return;
      wx.showToast({ title: '加载失败', icon: 'none' });
    } finally {
      if (seq === this._searchSeq) this.setData({ loadingMore: false });
    }
  },

  openPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `/pages/post-detail/index?id=${id}` });
  },

  openTreehole(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id && this.data.anonymousContentEnabled) {
      wx.navigateTo({ url: `/pages/treehole/detail/index?id=${id}` });
    }
  },

  openJob(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id || !this.data.jobModuleEnabled) return;
    wx.navigateTo({ url: `/pages/job/detail/index?id=${id}` });
  },

  // 搜索请求序号：新搜索/排序切换递增，丢弃过期响应
  _searchSeq: 0,
});
