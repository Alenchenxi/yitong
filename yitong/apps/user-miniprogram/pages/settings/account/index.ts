import type { AppInstance } from '../../../app';
import { getUsersetting, updateAccount, updateUsersetting, type UsersettingVo } from '../../../services/account';
import { getVisitIncognito, setVisitIncognito } from '../../../services/follow';
import { uploadImage } from '../../../services/upload';
import { updateCachedUser } from '../../../utils/auth';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

// P12 usersetting 个人设置（对齐 duoduo packagesMy/usersetting）：
// 头像 / 昵称 / 学校 / 手机号 / 数字 ID / 修改个人资料卡片 / 展示开关；不做校园认证。
// 现有「介绍/标签/相册」保留在「编辑资料」入口。
Page({
  data: {
    ...themePageInitData(),
    avatarUrl: null as string | null,
    avatarChar: '?',
    nickname: '',
    schoolName: '',
    phoneBound: false,
    numberId: '',
    showInfo: true,
    showVipBadge: true,
    numberIdDisplay: true,
    visitIncognito: false,
    isVip: false,
    vipBadgeVisible: false,
    loading: true,
    updatingAvatar: false,
    settingSaving: false,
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
    await this.load();
  },

  async load() {
    try {
      const [s, incognito] = await Promise.all([
        getUsersetting(),
        getVisitIncognito().catch(() => null),
      ]);
      this.apply(s);
      if (incognito) this.setData({ visitIncognito: !!incognito.visitIncognito });
    } catch {
      /* request 层已 toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  apply(s: UsersettingVo) {
    this.setData({
      avatarUrl: s.avatarUrl,
      avatarChar: s.nickname ? s.nickname.slice(0, 1) : '?',
      nickname: s.nickname,
      schoolName: s.school,
      phoneBound: s.phoneBound,
      numberId: String(s.numberId ?? ''),
      showInfo: s.showInfo,
      showVipBadge: s.showVipBadge,
      numberIdDisplay: s.numberIdDisplay,
      isVip: s.isVip,
      vipBadgeVisible: s.isVip,
    });
  },

  // 头像：选图 → 上传 avatars → 落库 → 同步登录缓存
  onChooseAvatar() {
    if (this.data.updatingAvatar) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: async (res) => {
        const file = res.tempFiles[0];
        if (!file) return;
        this.setData({ updatingAvatar: true });
        wx.showLoading({ title: '修改头像', mask: true });
        try {
          const url = await uploadImage(file.tempFilePath, 'avatars');
          await updateAccount({ avatarUrl: url });
          updateCachedUser(getApp<AppInstance>(), { avatarUrl: url });
          this.setData({ avatarUrl: url });
          wx.showToast({ title: '头像已更新', icon: 'success' });
        } catch {
          /* upload / request 层已 toast */
        } finally {
          wx.hideLoading();
          this.setData({ updatingAvatar: false });
        }
      },
    });
  },

  onPreviewAvatar() {
    const url = this.data.avatarUrl;
    if (!url) return;
    wx.previewImage({ urls: [url] });
  },

  copyNumberId() {
    if (!this.data.numberId) return;
    wx.setClipboardData({ data: this.data.numberId });
  },

  goNickname() {
    wx.navigateTo({ url: '/pages/settings/account/nickname/index' });
  },

  goSchool() {
    wx.navigateTo({ url: '/pages/settings/account/school/index' });
  },

  goPhone() {
    wx.navigateTo({ url: '/pages/settings/account/phone/index' });
  },

  goCard() {
    wx.navigateTo({ url: '/pages/profile/card/index' });
  },

  goEditProfile() {
    wx.navigateTo({ url: '/pages/profile/edit/index' });
  },

  goVisitors() {
    wx.navigateTo({ url: '/pages/profile/visitors/index' });
  },

  // 三个展示开关：乐观更新，失败回滚
  async onShowInfoChange(e: WechatMiniprogram.SwitchChange) {
    const value = !!e.detail.value;
    const prev = this.data.showInfo;
    if (this.data.settingSaving) return;
    this.setData({ showInfo: value, settingSaving: true });
    try {
      await updateUsersetting({ showInfo: value });
    } catch {
      this.setData({ showInfo: prev });
    } finally {
      this.setData({ settingSaving: false });
    }
  },

  async onVipBadgeChange(e: WechatMiniprogram.SwitchChange) {
    const value = !!e.detail.value;
    const prev = this.data.showVipBadge;
    if (this.data.settingSaving) return;
    this.setData({ showVipBadge: value, settingSaving: true });
    try {
      await updateUsersetting({ showVipBadge: value });
    } catch {
      this.setData({ showVipBadge: prev });
    } finally {
      this.setData({ settingSaving: false });
    }
  },

  async onNumberIdDisplayChange(e: WechatMiniprogram.SwitchChange) {
    const value = !!e.detail.value;
    const prev = this.data.numberIdDisplay;
    if (this.data.settingSaving) return;
    this.setData({ numberIdDisplay: value, settingSaving: true });
    try {
      await updateUsersetting({ numberIdDisplay: value });
    } catch {
      this.setData({ numberIdDisplay: prev });
    } finally {
      this.setData({ settingSaving: false });
    }
  },

  // P21-06 隐身访问开关：乐观更新，失败回滚
  async onVisitIncognitoChange(e: WechatMiniprogram.SwitchChange) {
    const value = !!e.detail.value;
    const prev = this.data.visitIncognito;
    if (this.data.settingSaving) return;
    this.setData({ visitIncognito: value, settingSaving: true });
    try {
      const res = await setVisitIncognito(value);
      this.setData({ visitIncognito: !!res.visitIncognito });
    } catch {
      this.setData({ visitIncognito: prev });
    } finally {
      this.setData({ settingSaving: false });
    }
  },
});