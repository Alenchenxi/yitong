import type { AppInstance } from '../../app';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import { clearManualLogout, isManualLogout } from '../../utils/auth';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import {
  bindJobModuleVisibility,
  unbindJobModuleVisibility,
} from '../../utils/job-module';

// 用户角色描述随两个平台开关变化（树洞受匿名内容开关、兼职受兼职板块开关控制）
function userRoleDesc(anonymousContentEnabled: boolean, jobModuleEnabled: boolean): string {
  const parts = ['表白墙'];
  if (anonymousContentEnabled) parts.push('秘密校园');
  if (jobModuleEnabled) parts.push('兼职');
  return parts.join(' · ');
}

Page({
  data: {
    ...themePageInitData(),
    loading: false,
    pendingRole: '',
    referralCode: '',
    referralTip: '',
    anonymousContentEnabled: false,
    jobModuleEnabled: false,
    userRoleDesc: '表白墙',
  },

  themeUnsubscribe: null as (() => void) | null,

  async onLoad(options: { referralCode?: string }) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 兜底守卫：仅主动退出登录后才允许停留角色选择页，旧链接/缓存/分享误入统一回广场
    if (!isManualLogout()) {
      this.redirectToSquareOnce();
      return;
    }
    const applyDesc = (anonymousContentEnabled: boolean, jobModuleEnabled: boolean) => {
      this.setData({
        anonymousContentEnabled,
        jobModuleEnabled,
        userRoleDesc: userRoleDesc(anonymousContentEnabled, jobModuleEnabled),
      });
    };
    bindAnonymousContentVisibility(this, (enabled) => {
      applyDesc(enabled, this.data.jobModuleEnabled);
    });
    bindJobModuleVisibility(this, (enabled) => {
      applyDesc(this.data.anonymousContentEnabled, enabled);
    });
    const app = getApp<AppInstance>();
    const [anonymousContentEnabled, jobModuleEnabled] = await Promise.all([
      app.getAnonymousContentVisibility(),
      app.getJobModuleVisibility(),
    ]);
    applyDesc(anonymousContentEnabled, jobModuleEnabled);
    // 分享落地：携带 referralCode（仅对新用户首次注册生效）
    if (options?.referralCode) {
      this.setData({
        referralCode: options.referralCode,
        referralTip: `你通过邀请码 ${options.referralCode} 进入`,
      });
    }
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 兜底守卫：非主动退出（含已登录后返回/切后台再回来）不滞留角色选择页
    if (!isManualLogout()) {
      this.redirectToSquareOnce();
    }
  },

  // onLoad/onShow 可能都触发守卫，只允许一次 reLaunch 广场
  redirectToSquareOnce() {
    if (this._redirectingToSquare) return;
    this._redirectingToSquare = true;
    wx.reLaunch({ url: '/pages/square/index' });
  },

  _redirectingToSquare: false,

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    unbindAnonymousContentVisibility(this);
    unbindJobModuleVisibility(this);
  },

  async chooseRole(e: WechatMiniprogram.TouchEvent) {
    const role = e.currentTarget.dataset.role as 'user' | 'merchant' | 'admin';
    if (this.data.loading) return;
    this.setData({ loading: true, pendingRole: role });
    const app = getApp<AppInstance>();
    try {
      await app.loginWithRole(role, this.data.referralCode || undefined);
      clearManualLogout();
      // 按角色分流落地页（与 onLaunch 恢复登录态共用 routeToRoleHome，避免逻辑漂移）
      app.routeToRoleHome(role);
    } catch (err) {
      // 商家资质未过审（60003）：与「我的」页「去入驻」引导同口径——改以用户身份登录后
      // 进商家端，由 shell「我的」tab 认证状态卡展示审核进度/驳回原因
      //（商家接口只校验 merchants 行存在、不校验 JWT role，用户 token 可正常用 shell）。
      if (role === 'merchant' && (err as { code?: number })?.code === 60003) {
        try {
          await app.loginWithRole('user', this.data.referralCode || undefined);
          clearManualLogout();
          wx.reLaunch({ url: '/pages/merchant/index?tab=profile' });
          return;
        } catch {
          // 兜底登录也失败：toast 已在 loginWithRole 内，停留本页
        }
      }
      // toast 已在 loginWithRole 内
    } finally {
      this.setData({ loading: false, pendingRole: '' });
    }
  },
});
