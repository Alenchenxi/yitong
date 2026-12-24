import type { AppInstance } from '../../../app';
import {
  getSocietyLoginList,
  loginSociety,
  setSocietyAdminSession,
  type SocietyVo,
} from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

Page({
  data: {
    ...themePageInitData(),
    code: '',
    codeInput: '',
    societyList: [] as SocietyVo[],
    loading: false,
    hasLoaded: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    let code = query.code ?? '';
    if (!code && query.scene) {
      const scene = decodeURIComponent(query.scene);
      const matched = /(?:code=)([^&]*)/.exec(scene);
      if (matched && matched[1]) code = matched[1];
    }
    this.setData({ code, codeInput: code });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.loadList(this.data.code);
  },

  onCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ codeInput: e.detail.value });
  },

  async onQueryCode() {
    const code = this.data.codeInput.trim();
    if (!code) {
      wx.showToast({ title: '请输入社团登录码', icon: 'none' });
      return;
    }
    this.setData({ code });
    await this.loadList(code);
  },

  async loadList(code: string) {
    this.setData({ loading: true });
    try {
      const res = await getSocietyLoginList(code || undefined);
      this.setData({ societyList: res.list, hasLoaded: true });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  onClickLogin(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    const target = this.data.societyList.find((s) => s.id === id);
    if (!target) return;
    wx.showModal({
      title: '社团后台登录',
      content: `确认登录「${target.name}」社团后台？`,
      success: (res) => {
        if (res.confirm) void this.doLogin(target);
      },
    });
  },

  async doLogin(target: SocietyVo) {
    try {
      const res = await loginSociety(target.id, this.data.code || undefined);
      setSocietyAdminSession({ societyId: res.society.id, societyName: res.society.name });
      wx.showModal({
        title: '登录成功',
        content: `已登录「${res.society.name}」社团后台`,
        showCancel: false,
        confirmText: '返回社团',
        success: () => {
          wx.redirectTo({ url: `/pages/society/homepage/index?societyId=${encodeURIComponent(res.society.id)}` });
        },
      });
    } catch {
      /* toast 已提示无权限 */
    }
  },
});
