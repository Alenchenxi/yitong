import { bindThemePage, themePageInitData } from '../../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../../utils/anonymous-content';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../../utils/social-module';
import {
  getMyQiuboCode,
  getQiuboConfig,
  sendQiubo,
  type QiuboConfigResp,
} from '../../../../services/bottle';

const CODE_RE = /^\d{4}-[A-Z]{1,4}-(XJJ|XGG)$/;

Page({
  data: {
    ...themePageInitData(),
    toCode: '',
    fromCode: '',
    myCode: '',
    hasMyCode: false,
    content: '',
    contentLen: 0,
    maxLength: 200,
    sending: false,
    loaded: false,
    costTip: '',
    matchVisible: false,
    matchFromCode: '',
    matchToCode: '',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { code?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    this.setData({ toCode: options.code ? decodeURIComponent(options.code) : '' });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await requireSocialModuleVisibility())) return;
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
    try {
      const mine = await getMyQiuboCode();
      const myCode = mine.hasCode && mine.code ? mine.code : '';
      this.setData({
        hasMyCode: !!myCode,
        myCode,
        fromCode: this.data.fromCode || myCode,
      });
    } catch {
      /* request 已提示 */
    }
  },

  onToCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ toCode: e.detail.value || '' });
  },

  onFromCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ fromCode: e.detail.value || '' });
  },

  fillMyCode() {
    if (!this.data.myCode) {
      wx.showToast({ title: '请先设置我的秋波暗号', icon: 'none' });
      return;
    }
    this.setData({ fromCode: this.data.myCode });
  },

  onContentInput(e: WechatMiniprogram.Input) {
    const value = e.detail.value || '';
    this.setData({ content: value, contentLen: value.length });
  },

  async submit() {
    if (this.data.sending) return;
    if (!this.data.hasMyCode) {
      wx.showToast({ title: '请先设置我的秋波暗号', icon: 'none' });
      return;
    }
    const toCode = this.data.toCode.trim().toUpperCase();
    const fromCode = this.data.fromCode.trim().toUpperCase();
    const content = this.data.content.trim();
    if (!CODE_RE.test(toCode)) {
      wx.showToast({ title: '请输入正确的对方秋波暗号', icon: 'none' });
      return;
    }
    if (!fromCode) {
      wx.showToast({ title: '请填入我的秋波暗号', icon: 'none' });
      return;
    }
    if (content.length > this.data.maxLength) {
      wx.showToast({ title: `内容最多 ${this.data.maxLength} 字`, icon: 'none' });
      return;
    }
    this.setData({ sending: true });
    const requestId = `qs_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    try {
      const resp = await sendQiubo({
        toCode,
        fromCode,
        ...(content ? { content } : {}),
        requestId,
      });
      if (resp.matched) {
        this.setData({
          matchVisible: true,
          matchFromCode: resp.fromCode,
          matchToCode: resp.toCode,
          content: '',
          contentLen: 0,
        });
        return;
      }
      const costText = resp.usedFree ? '已使用本月免费次数' : `已消耗 ${resp.costBeans} 校园豆`;
      wx.showToast({ title: `暗送成功，${costText}`, icon: 'none' });
      this.setData({ content: '', contentLen: 0 });
      setTimeout(() => wx.navigateBack(), 800);
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ sending: false });
    }
  },

  closeMatch() {
    this.setData({ matchVisible: false });
  },

  noop() {
    /* 阻止弹层点击冒泡关闭 */
  },

  goReceived() {
    this.setData({ matchVisible: false });
    wx.navigateTo({ url: '/pages/bottle/qiubo/received/index' });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/search/index' });
  },

  goSetCode() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/index' });
  },
});
