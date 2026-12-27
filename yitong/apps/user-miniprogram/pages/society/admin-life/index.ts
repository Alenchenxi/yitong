import type { AppInstance } from '../../../app';
import {
  getManagedSocieties,
  getSocietyAdminSession,
  setSocietyAdminSession,
  type ManagedSocietyVo,
} from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

interface AdminItem {
  id: string;
  name: string;
  logo: string;
  slogan: string;
  category: string;
  memberCount: number;
  postCount: number;
  isCurrent: boolean;
}

// P24-05 adminLife：多社团管理入口（平台管理员 / 圈子管理员 / 社团后台 ADMIN 均可进入）
Page({
  data: {
    ...themePageInitData(),
    list: [] as AdminItem[],
    loading: false,
    hasLoaded: false,
    hasSession: false,
    sessionName: '',
    refreshing: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  destroyed: false,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.destroyed = true;
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    this.refreshSession();
    await this.loadList();
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    this.refreshSession();
    try {
      await this.loadList();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  refreshSession() {
    const session = getSocietyAdminSession();
    this.setData({
      hasSession: !!session,
      sessionName: session?.societyName ?? '',
    });
  },

  async loadList() {
    this.setData({ loading: true });
    try {
      const res = await getManagedSocieties();
      if (this.destroyed) return;
      const current = getSocietyAdminSession();
      const list = res.list.map((s: ManagedSocietyVo) => ({
        id: s.id,
        name: s.name,
        logo: s.logo,
        slogan: s.slogan ?? '',
        category: s.category,
        memberCount: s.memberCount,
        postCount: s.postCount,
        isCurrent: !!current && current.societyId === s.id,
      }));
      this.setData({ list, hasLoaded: true });
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      if (!this.destroyed) this.setData({ loading: false });
    }
  },

  openSociety(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    const target = this.data.list.find((s) => s.id === id);
    if (!target) return;
    // 写入当前设备社团管理员登录态，供主页管理入口读取
    setSocietyAdminSession({ societyId: target.id, societyName: target.name });
    wx.navigateTo({ url: `/pages/society/homepage/index?societyId=${encodeURIComponent(target.id)}` });
  },

  goStream(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    const target = this.data.list.find((s) => s.id === id);
    if (!target) return;
    wx.navigateTo({
      url: `/pages/society/stream/index?societyId=${encodeURIComponent(target.id)}&name=${encodeURIComponent(target.name)}`,
    });
  },

  goLogin() {
    wx.navigateTo({ url: '/pages/society/login/index' });
  },
});
