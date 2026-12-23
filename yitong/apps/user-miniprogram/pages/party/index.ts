import type { AppInstance } from '../../app';
import { syncCustomTabBar } from '../../utils/custom-tabbar';
import { bindThemePage, themePageInitData } from '../../stores/theme';

// 攒局 tab 占位页（P2 建立 5 槽 tabBar 入口；攒局列表/发布/详情等 P10 填充）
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

  async onShow() {
    syncCustomTabBar(this, '/pages/party/index');
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    app.requireAuth();
  },
});
