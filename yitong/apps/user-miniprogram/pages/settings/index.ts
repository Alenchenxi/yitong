import type { AppInstance } from '../../app';

Page({
  goAgreement() {
    wx.navigateTo({ url: '/pages/agreement/index' });
  },

  goAccountSecurity() {
    wx.navigateTo({ url: '/pages/account-security/index' });
  },

  // 主题骨架入口：light/dark 双主题切换页
  goTheme() {
    wx.navigateTo({ url: '/pages/settings/theme/index' });
  },

  logout() {
    wx.showModal({
      title: '退出登录',
      content: '将返回角色选择页',
      success: (r) => {
        if (r.confirm) {
          getApp<AppInstance>().logout();
        }
      },
    });
  },
});
