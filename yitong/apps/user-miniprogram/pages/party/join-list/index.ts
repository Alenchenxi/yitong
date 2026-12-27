import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  getPartyMeta,
  listJoinedParties,
  type PartyCardVo,
  type PartyTagVo,
} from '../../../services/party';

Page({
  data: {
    ...themePageInitData(),
    tags: [] as PartyTagVo[],
    activeTagId: -1,
    list: [] as PartyCardVo[],
    loading: false,
    loaded: false,
    refreshing: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  requestSeq: 0,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.reload();
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.reload();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  async reload() {
    try {
      const meta = await getPartyMeta();
      this.setData({ tags: meta.tags });
    } catch {
      /* toast */
    }
    await this.loadList();
  },

  async loadList() {
    const seq = ++this.requestSeq;
    this.setData({ loading: true });
    try {
      const res = await listJoinedParties({
        tagId: this.data.activeTagId > 0 ? this.data.activeTagId : undefined,
        page: 1,
        pageSize: 50,
      });
      if (seq !== this.requestSeq) return;
      this.setData({ list: res.list, loaded: true });
    } catch {
      this.setData({ loaded: true });
    } finally {
      if (seq === this.requestSeq) this.setData({ loading: false });
    }
  },

  onTagTap(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id ?? -1);
    if (id === this.data.activeTagId) return;
    this.setData({ activeTagId: id });
    void this.loadList();
  },

  onCardSelect(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const id = e.detail?.id;
    if (id) wx.navigateTo({ url: `/pages/party/detail/index?id=${encodeURIComponent(id)}` });
  },

  onHostTap(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const id = e.detail?.id;
    if (id) {
      wx.navigateTo({
        url: `/pages/party/detail/index?id=${encodeURIComponent(id)}&hostCard=1`,
      });
    }
  },

  goHome() {
    wx.switchTab({ url: '/pages/party/index' });
  },
});
