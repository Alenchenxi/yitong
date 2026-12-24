import type { AppInstance } from '../../../../app';
import { getUsersetting, updateAccount } from '../../../../services/account';
import { updateCachedUser } from '../../../../utils/auth';
import { bindThemePage, themePageInitData } from '../../../../stores/theme';

// P12 学校设置（不做校园认证，仅展示名；留空回落当前圈子名）
Page({
  data: {
    ...themePageInitData(),
    school: '',
    defaultSchool: '',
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
      const s = await getUsersetting();
      this.setData({ school: s.school, defaultSchool: s.school });
    } catch {
      /* toast */
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ school: e.detail.value });
  },

  async onSave() {
    if (this.data.saving) return;
    const school = this.data.school.trim();
    if (school.length > 50) {
      wx.showToast({ title: '学校名称不超过 50 字', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    try {
      await updateAccount({ school });
      updateCachedUser(getApp<AppInstance>(), { school: school || null });
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 400);
    } catch {
      /* toast */
    } finally {
      this.setData({ saving: false });
    }
  },
});
