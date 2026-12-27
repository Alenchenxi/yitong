import { bindThemePage, themePageInitData } from '../../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../../utils/anonymous-content';
import {
  getQiuboConfig,
  sendQiubo,
  type QiuboConfigResp,
} from '../../../../services/bottle';

Page({
  data: {
    ...themePageInitData(),
    code: '',
    content: '',
    contentLen: 0,
    maxLength: 200,
    sending: false,
    loaded: false,
    costTip: '',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { code?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    this.setData({ code: options.code ? decodeURIComponent(options.code) : '' });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    try {
      const config: QiuboConfigResp = await getQiuboConfig();
      this.setData({
        maxLength: config.maxContentLength || 200,
        costTip: `每月免费发送 ${config.monthlyFreeSend} 次，超出每次消耗 ${config.extraSendCostBeans} 校园豆`,
        loaded: true,
      });
    } catch {
      this.setData({ loaded: true });
    }
  },

  onCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ code: e.detail.value || '' });
  },

  onContentInput(e: WechatMiniprogram.Input) {
    const value = e.detail.value || '';
    this.setData({ content: value, contentLen: value.length });
  },

  async submit() {
    if (this.data.sending) return;
    const code = this.data.code.trim().toUpperCase();
    const content = this.data.content.trim();
    if (!code) {
      wx.showToast({ title: '请输入对方秋波暗号', icon: 'none' });
      return;
    }
    if (!content) {
      wx.showToast({ title: '请输入秋波内容', icon: 'none' });
      return;
    }
    this.setData({ sending: true });
    const requestId = `qs_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    try {
      const resp = await sendQiubo({ code, content, requestId });
      const costText = resp.usedFree ? '已使用本月免费次数' : `已消耗 ${resp.costBeans} 校园豆`;
      wx.showToast({ title: `秋波已送出，${costText}`, icon: 'none' });
      this.setData({ content: '', contentLen: 0 });
      setTimeout(() => wx.navigateBack(), 800);
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ sending: false });
    }
  },

  goReceived() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/received/index' });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/search/index' });
  },
});
