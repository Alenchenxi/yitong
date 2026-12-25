import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { getPartyBanner } from '../../../services/party';
import { reportShareTask } from '../../../services/points';

Page({
  data: {
    ...themePageInitData(),
    title: '攒局活动',
    imageUrl: '',
    imageHeight: 750,
    loaded: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const title = query.title ? decodeURIComponent(query.title) : '';
    const url = query.url ? decodeURIComponent(query.url) : '';
    if (title) {
      this.setData({ title });
      wx.setNavigationBarTitle({ title });
    }
    if (url) {
      this.setData({ imageUrl: url, loaded: true });
      return;
    }
    void this.loadBanner();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onShow() {
    getApp<AppInstance>().syncThemeChrome();
  },

  async loadBanner() {
    try {
      const banner = await getPartyBanner();
      const title = banner.title || this.data.title;
      if (banner.title) wx.setNavigationBarTitle({ title });
      this.setData({
        title,
        imageUrl: banner.imageUrl,
        loaded: true,
      });
    } catch {
      this.setData({ loaded: true });
    }
  },

  onImageLoad(e: WechatMiniprogram.CustomEvent<{ width: number; height: number }>) {
    const { width, height } = e.detail || { width: 0, height: 0 };
    if (!width || !height) return;
    this.setData({ imageHeight: Math.round((750 * height) / width) });
  },

  onPreview() {
    if (!this.data.imageUrl) return;
    wx.previewImage({ current: this.data.imageUrl, urls: [this.data.imageUrl] });
  },

  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const url = this.data.imageUrl;
    return {
      title: this.data.title,
      path: `/pages/party/banner/index?title=${encodeURIComponent(this.data.title)}&url=${encodeURIComponent(url)}`,
      imageUrl: url || undefined,
    };
  },
});
