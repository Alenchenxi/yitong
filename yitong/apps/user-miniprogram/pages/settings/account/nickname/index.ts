import type { AppInstance } from '../../../../app';
import { getAccount, updateAccount } from '../../../../services/account';
import { updateCachedUser } from '../../../../utils/auth';
import { bindThemePage, themePageInitData } from '../../../../stores/theme';

// P12 昵称修改（duoduo packagesMy/usersetting/nickname）
Page({
  data: {
    ...themePageInitData(),
    nickname: '',
    saving: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    try {
      const a = await getAccount();
      this.setData({ nickname: a.nickname });
    } catch {
      /* toast */
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ nickname: e.detail.value });
  },

  clearInput() {
    this.setData({ nickname: '' });
  },

  async onSave() {
    if (this.data.saving) return;
    const nickname = this.data.nickname.trim();
    if (!nickname) {
      wx.showToast({ title: '昵称不能为空', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    try {
      await updateAccount({ nickname });
      updateCachedUser(getApp<AppInstance>(), { nickname });
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 400);
    } catch {
      /* toast */
    } finally {
      this.setData({ saving: false });
    }
  },
});
