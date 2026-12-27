import type { AppInstance } from '../../app';
import { feed, toggleLike, countPostShare, buildPostSharePath, type PostVo } from '../../services/confession';
import { reportShareTask } from '../../services/points';
import { listAnnouncements, type AnnouncementVo } from '../../services/announcement';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import { isSinglePageMode } from '../../utils/single-page';
import { bindThemePage, themePageInitData } from '../../stores/theme';

type MainTab = 'recommend' | 'latest' | 'hot' | 'follow' | 'nearby';

interface NearbyPeopleComponent {
  refresh(): void;
  loadMore(): void;
}

interface PageData {
  posts: PostVo[];
  nextCursor: string | null;
  hasMore: boolean;
  loading: boolean;
  activeMainTab: MainTab;
  announcements: AnnouncementVo[];
  anonymousContentEnabled: boolean;
  singlePage: boolean;
  refreshing: boolean;
}

Page({
  data: {
    ...themePageInitData(),
    posts: [],
    nextCursor: null,
    hasMore: true,
    loading: false,
    activeMainTab: 'recommend',
    announcements: [],
    anonymousContentEnabled: false,
    singlePage: false, // 朋友圈单页模式（scene 1154）：展示兜底引导
    refreshing: false, // P29 scroll-view 下拉刷新受控态
  } as PageData,

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.updateAnonymousContentVisibility(enabled);
      if (changed && this.data.posts.length > 0) void this.reloadFeed();
    });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    this.setData({
      anonymousContentEnabled: enabled,
      posts: enabled ? this.data.posts : this.data.posts.filter((post) => !post.isAnonymous),
    });
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    if (isSinglePageMode()) {
      this.setData({ singlePage: true });
      return;
    }
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const anonymousContentEnabled = await app.getAnonymousContentVisibility();
    const visibilityChanged = anonymousContentEnabled !== this.data.anonymousContentEnabled;
    this.updateAnonymousContentVisibility(anonymousContentEnabled);
    if (this.data.activeMainTab === 'nearby') {
      wx.nextTick(() => this.getNearbyComponent()?.refresh());
    } else if (visibilityChanged || this.data.posts.length === 0) {
      this.reloadFeed();
    }
    listAnnouncements()
      .then((a) => this.setData({ announcements: a }))
      .catch(() => {});
  },

  async reloadFeed() {
    this.setData({ posts: [], nextCursor: null, hasMore: true });
    await this.loadMore();
  },

  async loadMore() {
    if (this.data.loading || !this.data.hasMore || this.data.activeMainTab === 'nearby') return;
    this.setData({ loading: true });
    try {
      const resp = await feed(this.data.nextCursor ?? undefined, 20, this.data.activeMainTab);
      const visiblePosts = this.data.anonymousContentEnabled
        ? resp.list
        : resp.list.filter((post) => !post.isAnonymous);
      this.setData({
        posts: [...this.data.posts, ...visiblePosts],
        nextCursor: resp.nextCursor,
        hasMore: resp.hasMore,
      });
    } catch {
      // toast 已在 request 内
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      if (this.data.activeMainTab === 'nearby') {
        this.getNearbyComponent()?.refresh();
      } else {
        await this.reloadFeed();
      }
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // scroll-view bindscrolltolower 触底加载（同时保留附近的人组件委托）
  onReachBottom() {
    if (this.data.activeMainTab === 'nearby') {
      this.getNearbyComponent()?.loadMore();
      return;
    }
    this.loadMore();
  },

  switchMainTab(e: WechatMiniprogram.TouchEvent) {
    if (this.data.singlePage) return; // 单页模式禁跳转，避免无效请求与误导 toast
    const tab = (e.currentTarget.dataset.tab as MainTab) ?? 'recommend';
    if (tab === this.data.activeMainTab) return;
    this.setData({ activeMainTab: tab });
    if (tab !== 'nearby') this.reloadFeed();
  },

  getNearbyComponent() {
    return this.selectComponent('#confession-nearby') as unknown as NearbyPeopleComponent | null;
  },

  goSearch() {
    // P31 搜索收口：统一进入内容搜索页（旧 confession-search 路由保留但不再从入口进入）
    wx.navigateTo({ url: '/pages/content-search/index' });
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/post-create/index' });
  },

  goPostDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/post-detail/index?id=${id}` });
  },

  async onLike(e: WechatMiniprogram.CustomEvent) {
    const { id } = e.detail as { id: string };
    const idx = this.data.posts.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const p = this.data.posts[idx];
    const nextLiked = !p.liked;
    const nextCount = p.likeCount + (nextLiked ? 1 : -1);
    this.setData({
      [`posts[${idx}].liked`]: nextLiked,
      [`posts[${idx}].likeCount`]: Math.max(0, nextCount),
    });
    try {
      await toggleLike(id);
    } catch {
      this.setData({
        [`posts[${idx}].liked`]: p.liked,
        [`posts[${idx}].likeCount`]: p.likeCount,
      });
    }
  },

  // 转发给微信好友：post-card 转发按钮触发（data-id 定位）；P14 分享带 snsId+shareFrom=openid 并上报分享计数，无 id 时 fallback 本页
  onShareAppMessage(e: { target?: { dataset?: { id?: string } } }) {
    const id = e?.target?.dataset?.id ?? '';
    if (id) {
      void countPostShare(id).catch(() => undefined);
      void reportShareTask('post', id).catch(() => undefined);
      return { title: '表白墙', path: buildPostSharePath(id) };
    }
    return { title: '表白墙', path: '/pages/confession/index' };
  },

  // 分享到朋友圈：仅 Android 右上角入口，打开为单页模式
  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    return { title: '表白墙', query: '' };
  },
});
