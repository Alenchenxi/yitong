import type { AppInstance } from '../../app';
import { themePageInitData } from '../../stores/theme';

Page({
  data: {
    ...themePageInitData(),
    themeName: '左牵黄',
    festivalActive: false,
    festivalForced: false,
    festivalName: '',
    themeEntryName: '左牵黄',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    const app = getApp<AppInstance>();
    this.themeUnsubscribe = app.subscribeThemeState((state) => {
      this.setData({
        theme: state.theme,
        onDark: state.onDark,
        themeColorName: state.themeColorName,
        themeColor: state.themeColor,
        rootBackgroundColor: state.rootBackgroundColor,
        themeName: state.themeColorText,
        festivalActive: state.festivalActive,
        festivalForced: state.festivalForced === true,
        festivalName: state.festivalName,
        themeEntryName: state.festivalActive ? state.festivalName : state.themeColorText,
      });
    });
  },

  onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  goAgreement() {
    wx.navigateTo({ url: '/pages/agreement/index' });
  },

  goAccountSecurity() {
    wx.navigateTo({ url: '/pages/account-security/index' });
  },

  // P31 学生证件认证通用入口（除瓶子首页外的设置入口）
  goCredential() {
    wx.navigateTo({ url: '/pages/settings/credential/index' });
  },

  // P12 个人设置（usersetting：头像/昵称/学校/手机/数字 ID/资料卡/展示开关）
  goPersonalSettings() {
    wx.navigateTo({ url: '/pages/settings/account/index' });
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
