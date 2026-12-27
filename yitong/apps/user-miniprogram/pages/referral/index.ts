import type { AppInstance } from '../../app';
import { getMyReferralCode, getMyReferralStats, type ReferralRecordVo } from '../../services/referral';
import { getSharePosterQrcode } from '../../services/confession';
import { reportShareTask } from '../../services/points';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import {
  drawReferralPoster,
  planReferralPosterHeight,
  resolvePosterCanvas,
  resolvePosterPalette,
  resolvePosterQrFile,
  showPosterActionSheet,
  type PosterHost,
  type ReferralPosterInput,
} from '../../utils/poster';

// P24-04 小程序码 scene：r=<邀请码>（URL 解码后取值）
function parseReferralScene(scene?: string): string {
  if (!scene) return '';
  let raw = scene;
  try {
    raw = decodeURIComponent(scene);
  } catch {
    raw = scene;
  }
  const match = /^r=([A-Z0-9]{4,12})$/.exec(raw);
  return match ? match[1] ?? '' : '';
}

Page({
  data: {
    ...themePageInitData(),
    code: '',
    inviteCount: 0,
    records: [] as ReferralRecordVo[],
    loading: true,
    inviterCode: '', // P24-04 扫描邀请海报小程序码进入时携带的好友邀请码
    posterCanvasWidth: 375, // P24-04 邀请海报离屏画布
    posterCanvasHeight: 560,
  },

  themeUnsubscribe: null as (() => void) | null,
  posterBusy: false,

  onLoad(options: Record<string, string | undefined>) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({
      menus: ['shareAppMessage', 'shareTimeline'],
    });
    // P24-04 扫码进入：记录好友邀请码；未登录时写入待用邀请码（新用户自动注册时携带）
    const inviterCode = parseReferralScene(options?.scene);
    if (inviterCode) {
      try {
        const app = getApp<AppInstance>();
        if (!app.globalData.token) app.globalData.pendingReferralCode = inviterCode;
      } catch {
        // 拿不到 app 实例不影响页面展示
      }
      this.setData({ inviterCode });
    }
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

  onCopyInviterCode() {
    if (!this.data.inviterCode) return;
    wx.setClipboardData({
      data: this.data.inviterCode,
      success: () => wx.showToast({ title: '已复制邀请码', icon: 'success' }),
    });
  },

  // P24-04 邀请注册海报：品牌 + 邀请码 + 小程序码（不可用时降级为搜索引导），保存相册 / 转发好友
  async onOpenPoster() {
    if (!this.data.code || this.posterBusy) return;
    this.posterBusy = true;
    wx.showLoading({ title: '海报生成中', mask: true });
    let mockHint = '';
    try {
      const qr = await getSharePosterQrcode('referral').catch(() => null);
      if (qr?.mock) mockHint = qr.hint || '开发环境未配置小程序码，已用搜索引导替代';
      const qrPath = await resolvePosterQrFile(`referral-${this.data.code}`, qr);
      const palette = resolvePosterPalette(this.data.themeColor, this.data.onDark);
      const app = getApp<AppInstance>();
      const input: ReferralPosterInput = {
        code: this.data.code,
        nickname: app.globalData.user?.nickname ?? '',
      };
      const size = resolvePosterCanvas(planReferralPosterHeight());
      await new Promise<void>((resolve) => {
        this.setData({ posterCanvasWidth: size.width, posterCanvasHeight: size.height }, () => resolve());
      });
      const path = await drawReferralPoster(
        {
          canvasId: 'referralPoster',
          host: this as unknown as PosterHost,
          width: size.width,
          height: size.height,
          palette,
          qrPath,
        },
        input,
      );
      wx.hideLoading();
      if (mockHint) wx.showToast({ title: mockHint, icon: 'none' });
      showPosterActionSheet(path, { saveOnly: true });
    } catch {
      wx.hideLoading();
      wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
    } finally {
      this.posterBusy = false;
    }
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