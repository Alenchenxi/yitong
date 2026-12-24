import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  listPartyMessages,
  readAllPartyMessages,
  readPartyMessages,
  type PartyMessageItemVo,
} from '../../../services/party';

Page({
  data: {
    ...themePageInitData(),
    list: [] as PartyMessageItemVo[],
    loading: false,
    loaded: false,
    hasUnread: false,
  },

  themeUnsubscribe: null as (() => void) | null,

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

  async onPullDownRefresh() {
    await this.reload();
    wx.stopPullDownRefresh();
  },

  async reload() {
    this.setData({ loading: true });
    try {
      const res = await listPartyMessages();
      const hasUnread = res.list.some((item) => item.unreadCount > 0);
      this.setData({ list: res.list, hasUnread, loaded: true });
    } catch {
      this.setData({ loaded: true });
    } finally {
      this.setData({ loading: false });
    }
  },

  async onItemTap(e: WechatMiniprogram.TouchEvent) {
    const partyId = String(e.currentTarget.dataset.partyId ?? '');
    if (!partyId) return;
    try {
      await readPartyMessages(partyId);
    } catch {
      /* 忽略已读失败，不阻断跳转 */
    }
    wx.navigateTo({
      url: `/pages/party/detail/index?id=${encodeURIComponent(partyId)}&tab=private`,
    });
  },

  async onReadAll() {
    if (!this.data.hasUnread) return;
    try {
      await readAllPartyMessages();
      this.setData({
        list: this.data.list.map((item) => ({ ...item, unreadCount: 0 })),
        hasUnread: false,
      });
    } catch {
      /* toast */
    }
  },
});
