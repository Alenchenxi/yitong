import type { AppInstance } from '../../../app';
import { listTodayHit, toggleLike, countPostShare, buildPostSharePath, type PostVo } from '../../../services/confession';
import { reportShareTask } from '../../../services/points';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import { isSinglePageMode } from '../../../utils/single-page';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

Page({
  data: {
    ...themePageInitData(),
    posts: [] as PostVo[],
    page: 1,
    pageSize: 20,
    total: 0,
    loading: false,
    hasMore: true,
    anonymousContentEnabled: false,
    singlePage: false, // 朋友圈单页模式（scene 1154）：展示兜底引导
  },

  themeUnsubscribe: null as (() => void) | null,

  async onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (isSinglePageMode()) {
      this.setData({ singlePage: true });
      return;
    }
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.updateAnonymousContentVisibility(enabled);
      if (changed && this._anonymousContentVisibilityReady) void this.reload();
    });
    this.updateAnonymousContentVisibility(await app.getAnonymousContentVisibility());
    await this.reload();
    this._anonymousContentVisibilityReady = true;
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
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

  async reload() {
    this.setData({ posts: [], page: 1, hasMore: true });
    await this.loadMore();
  },

  async loadMore() {
    if (this.data.loading || !this.data.hasMore) return;
    this.setData({ loading: true });
    try {
      const resp = await listTodayHit(this.data.page, this.data.pageSize);
      const visiblePosts = this.data.anonymousContentEnabled
        ? resp.list
        : resp.list.filter((post) => !post.isAnonymous);
      const currentPage = this.data.page;
      this.setData({
        posts: [...this.data.posts, ...visiblePosts],
        total: resp.total,
        page: currentPage + 1,
        hasMore: resp.list.length > 0 && currentPage * this.data.pageSize < resp.total,
      });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  onPullDownRefresh() {
    this.reload();
  },

  onReachBottom() {
    this.loadMore();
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
      return { title: '今日上头 · 表白墙', path: buildPostSharePath(id) };
    }
    return { title: '今日上头 · 表白墙', path: '/pages/confession/today-hit/index' };
  },

  // 分享到朋友圈：仅 Android 右上角入口，打开为单页模式
  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    return { title: '今日上头 · 表白墙', query: '' };
  },

  _anonymousContentVisibilityReady: false,
});
