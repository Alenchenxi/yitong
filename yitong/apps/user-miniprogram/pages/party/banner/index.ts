import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { getPartyBanner } from '../../../services/party';

Page({
  data: {
    ...themePageInitData(),
    title: '攒局活动',
    imageUrl: '',
    loaded: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const title = query.title ? decodeURIComponent(query.title) : '';
    const url = query.url ? decodeURIComponent(query.url) : '';
    if (title) this.setData({ title });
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
      this.setData({
        title: banner.title || this.data.title,
        imageUrl: banner.imageUrl,
        loaded: true,
      });
    } catch {
      this.setData({ loaded: true });
    }
  },

  onPreview() {
    if (!this.data.imageUrl) return;
    wx.previewImage({ current: this.data.imageUrl, urls: [this.data.imageUrl] });
  },

  onShareAppMessage() {
    const url = this.data.imageUrl;
    return {
      title: this.data.title,
      path: `/pages/party/banner/index?title=${encodeURIComponent(this.data.title)}&url=${encodeURIComponent(url)}`,
      imageUrl: url || undefined,
    };
  },
});
