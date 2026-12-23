import type { AppInstance } from '../../app';
import { bindThemePage, themePageInitData } from '../../stores/theme';

interface NotificationsViewInstance {
  refresh?: () => Promise<void> | void;
}

// 消息页薄壳：列表逻辑在 components/notifications-view，宿主 onShow/onReady 调 refresh。
// 首次进入 onShow 与 onReady 都可能触发刷新，重叠调用复用同一在途 promise，避免重复请求/竞态。
Page({
  data: { ...themePageInitData() },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onShow() {
    getApp<AppInstance>().syncThemeChrome();
    void this.refreshNotifications();
  },
  onReady() {
    // 首次渲染完成 notifications-view 已 attached，补一次刷新（onShow 时可能尚未 attached）
    void this.refreshNotifications();
  },
  // 下拉刷新：页面 json 已开 enablePullDownRefresh，刷新组件列表后收尾停止刷新动画
  async onPullDownRefresh() {
    try {
      await this.refreshNotifications();
    } finally {
      wx.stopPullDownRefresh();
    }
  },
  refreshNotifications(): Promise<void> {
    if (this._refreshPromise) return this._refreshPromise;
    const view = this.selectComponent('#nv') as NotificationsViewInstance | null;
    const refresh = view?.refresh;
    if (!refresh) return Promise.resolve();
    let inFlight: Promise<void>;
    inFlight = Promise.resolve()
      .then(() => refresh())
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        if (this._refreshPromise === inFlight) this._refreshPromise = null;
      });
    this._refreshPromise = inFlight;
    return inFlight;
  },
  // 报名处理提醒 -> 商家 shell 候选人 tab（merchant_candidates 是商家通知；用户端薄壳理论上不触发，防御性处理）
  onOpenCandidates() {
    const app = getApp<AppInstance>();
    if (app.globalData.currentRole === 'MERCHANT') {
      wx.reLaunch({ url: '/pages/merchant/index?tab=candidates' });
    }
  },
  _refreshPromise: null as Promise<void> | null,
});
