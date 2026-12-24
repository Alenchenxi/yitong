import type { AppInstance } from '../../../../app';
import { getAccount, updateAccount } from '../../../../services/account';
import { bindThemePage, themePageInitData } from '../../../../stores/theme';

// P12 手机号绑定（仅用于账号联系，不对外展示；不做短信验证码）
function maskPhone(phone: string): string {
  if (phone.length !== 11) return phone;
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

Page({
  data: {
    ...themePageInitData(),
    phone: '',
    maskedPhone: '',
    bound: false,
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
      const phone = a.phone ?? '';
      this.setData({ phone, maskedPhone: phone ? maskPhone(phone) : '', bound: !!phone });
    } catch {
      /* toast */
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ phone: e.detail.value });
  },

  async onSave() {
    if (this.data.saving) return;
    const phone = this.data.phone.trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) {
      wx.showToast({ title: '手机号格式不正确', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    try {
      await updateAccount({ phone });
      this.setData({ maskedPhone: maskPhone(phone), bound: true });
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 400);
    } catch {
      /* toast */
    } finally {
      this.setData({ saving: false });
    }
  },
});
