import type { AppInstance } from '../../../app';
import {
  getSocietyAdminSession,
  getSocietyLoginList,
  loginSociety,
  setSocietyAdminSession,
  type SocietyAdminSession,
  type SocietyVo,
} from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

// 解析进入参数中的社团登录码：支持 ?code= 与 scene（code=xxx 或纯登录码）
function parseLoginCode(query: Record<string, string>): string {
  let code = query.code ?? '';
  if (!code && query.scene) {
    let scene = query.scene;
    try {
      scene = decodeURIComponent(scene);
    } catch {
      /* 保留原值 */
    }
    const matched = /(?:code=)([^&]*)/.exec(scene);
    if (matched && matched[1]) {
      code = matched[1];
    } else if (/^[A-Za-z0-9_-]{6,64}$/.test(scene)) {
      // 兼容小程序码 scene 直接承载登录码
      code = scene;
    }
  }
  return code;
}

Page({
  data: {
    ...themePageInitData(),
    code: '',
    codeInput: '',
    societyList: [] as SocietyVo[],
    loading: false,
    hasLoaded: false,
    session: null as SocietyAdminSession | null,
    hasSession: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const code = parseLoginCode(query);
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
    this.refreshSession();
    await this.loadList(this.data.code);
  },

  refreshSession() {
    const session = getSocietyAdminSession();
    this.setData({ session, hasSession: !!session });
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

  async onClearCode() {
    this.setData({ code: '', codeInput: '' });
    await this.loadList('');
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
    const prev = this.data.session;
    const tip = prev && prev.societyId !== target.id
      ? `确认切换到「${target.name}」社团后台？当前设备已登录「${prev.societyName}」。`
      : `确认登录「${target.name}」社团后台？`;
    wx.showModal({
      title: '社团后台登录',
      content: tip,
      success: (res) => {
        if (res.confirm) void this.doLogin(target);
      },
    });
  },

  async doLogin(target: SocietyVo) {
    try {
      const res = await loginSociety(target.id, this.data.code || undefined);
      const session: SocietyAdminSession = { societyId: res.society.id, societyName: res.society.name };
      setSocietyAdminSession(session);
      this.setData({ session, hasSession: true });
      wx.showModal({
        title: '登录成功',
        content: `已登录「${res.society.name}」社团后台，本设备将保持管理员登录态`,
        showCancel: false,
        confirmText: '进入管理',
        success: () => {
          wx.redirectTo({ url: '/pages/society/admin-life/index' });
        },
      });
    } catch {
      /* toast 已提示无权限 */
    }
  },

  goAdminLife() {
    wx.navigateTo({ url: '/pages/society/admin-life/index' });
  },

  onLogoutSession() {
    setSocietyAdminSession(null);
    this.refreshSession();
    wx.showToast({ title: '已退出管理员登录态', icon: 'none' });
  },
});
