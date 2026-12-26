import type { AppInstance } from '../../../app';
import { listTopics, type TopicVo } from '../../../services/confession';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

Page({
  data: {
    ...themePageInitData(),
    topics: [] as TopicVo[],
    loading: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  async onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    await this.load();
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    this.setData({ loading: true });
    try {
      const topics = await listTopics();
      this.setData({ topics });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  onPullDownRefresh() {
    this.load();
  },

  goTopic(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/confession/topic-detail/index?id=${id}` });
  },
});
