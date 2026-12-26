import type { AppInstance } from '../../app';
import { getMyReferralCode, getMyReferralStats, type ReferralRecordVo } from '../../services/referral';
import { reportShareTask } from '../../services/points';
import { bindThemePage, themePageInitData } from '../../stores/theme';

Page({
  data: {
    ...themePageInitData(),
    code: '',
    inviteCount: 0,
    records: [] as ReferralRecordVo[],
    loading: true,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({
      menus: ['shareAppMessage', 'shareTimeline'],
    });
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    await this.load();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    this.setData({ loading: true });
    try {
      const [codeResp, statsResp] = await Promise.all([getMyReferralCode(), getMyReferralStats()]);
      this.setData({
        code: codeResp.code,
        inviteCount: statsResp.count,
        records: statsResp.records,
      });
    } catch {
      wx.showToast({ title: '加载失败', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  onCopyCode() {
    if (!this.data.code) return;
    wx.setClipboardData({
      data: this.data.code,
      success: () => wx.showToast({ title: '已复制邀请码', icon: 'success' }),
    });
  },

  // 分享给好友（携带邀请码）
  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const code = this.data.code;
    return {
      title: '来温州大学校园墙找家教/兼职吧！输入我的邀请码 ' + code + ' 一起玩',
      path: `/pages/square/index?referralCode=${code}`,
    };
  },

  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const code = this.data.code;
    return {
      title: '来温州大学校园墙找家教/兼职吧！邀请码 ' + code,
      query: `referralCode=${code}`,
    };
  },
});