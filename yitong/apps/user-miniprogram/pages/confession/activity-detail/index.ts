import type { AppInstance } from '../../../app';
import { getActivityTopic, toggleLike, countPostShare, buildPostSharePath, type PostVo } from '../../../services/confession';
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
    topic: null as { id: string; title: string; description: string | null; coverUrl: string | null } | null,
    posts: [] as PostVo[],
    loading: false,
    anonymousContentEnabled: false,
    singlePage: false, // 朋友圈单页模式（scene 1154）：展示兜底引导
  },
  topicId: '',
  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { id?: string }) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (isSinglePageMode()) {
      this.setData({ singlePage: true });
      return;
    }
    bindAnonymousContentVisibility(this, (enabled) => {
      this.updateAnonymousContentVisibility(enabled);
    });
    if (!options?.id) {
      wx.showToast({ title: '参数错误', icon: 'none' });
      return;
    }
    this.topicId = options.id;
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
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.updateAnonymousContentVisibility(await app.getAnonymousContentVisibility());
    if (this.topicId) await this.load();
  },

  async load() {
    this.setData({ loading: true });
    try {
      const r = await getActivityTopic(this.topicId);
      this.setData({
        topic: r.topic,
        posts: this.data.anonymousContentEnabled
          ? r.posts
          : r.posts.filter((post) => !post.isAnonymous),
      });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  async onLike(e: WechatMiniprogram.CustomEvent) {
    const { id } = e.detail as { id: string };
    const idx = this.data.posts.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const p = this.data.posts[idx];
    const nextLiked = !p.liked;
    this.setData({
      [`posts[${idx}].liked`]: nextLiked,
      [`posts[${idx}].likeCount`]: Math.max(0, p.likeCount + (nextLiked ? 1 : -1)),
    });
    try {
      await toggleLike(id);
    } catch {
      this.setData({ [`posts[${idx}].liked`]: p.liked, [`posts[${idx}].likeCount`]: p.likeCount });
    }
  },

  // 转发给微信好友：post-card 转发按钮触发（data-id 定位）；P14 分享带 snsId+shareFrom=openid 并上报分享计数，无 id 时 fallback 本页
  onShareAppMessage(e: { target?: { dataset?: { id?: string } } }) {
    const id = e?.target?.dataset?.id ?? '';
    const title = this.data.topic?.title ? `#${this.data.topic.title}#` : '活动专题';
    if (id) {
      void countPostShare(id).catch(() => undefined);
      void reportShareTask('post', id).catch(() => undefined);
      return { title, path: buildPostSharePath(id) };
    }
    return { title, path: `/pages/confession/activity-detail/index?id=${this.topicId}` };
  },

  // 分享到朋友圈：仅 Android 右上角入口，打开为单页模式
  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    return {
      title: this.data.topic?.title ? `#${this.data.topic.title}#` : '活动专题',
      query: `id=${this.topicId}`,
    };
  },
});
