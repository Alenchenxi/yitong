import type { AppInstance } from '../../app';
import { bindThemePage, themePageInitData } from '../../stores/theme';

Page({
  data: {
    ...themePageInitData(),
    isMerchant: false,
    active: 'service', // service / privacy / posting
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 协议按角色区分：商家端三 tab（服务规则/隐私/发布规范），用户/管理端仅隐私说明
    const role = getApp<AppInstance>().globalData.currentRole;
    const isMerchant = role === 'MERCHANT';
    this.setData({ isMerchant, active: isMerchant ? 'service' : 'privacy' });
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onTabTap(e: WechatMiniprogram.TouchEvent) {
    const active = e.currentTarget.dataset.tab as 'service' | 'privacy' | 'posting';
    this.setData({ active });
  },
});
