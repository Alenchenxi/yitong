import type { AppInstance } from '../../app';
import { syncCustomTabBar } from '../../utils/custom-tabbar';

// 攒局 tab 占位页（P2 建立 5 槽 tabBar 入口；攒局列表/发布/详情等 P10 填充）
Page({
  data: {},

  async onShow() {
    syncCustomTabBar(this, '/pages/party/index');
    const app = getApp<AppInstance>();
    app.requireAuth();
  },
});
