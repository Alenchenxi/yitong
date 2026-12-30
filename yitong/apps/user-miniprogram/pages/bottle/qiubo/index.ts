import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../utils/social-module';
import {
  genderText,
  getMyQiuboCode,
  getQiuboConfig,
  getQiuboStatistics,
  getQiuboUnread,
  setQiuboCode,
  type BottleCardVo,
  type QiuboConfigResp,
  type QiuboMyCodeResp,
  type QiuboStatistics,
} from '../../../services/bottle';

interface CardView {
  nickname: string;
  avatarUrl: string;
  avatarText: string;
  genderLabel: string;
  school: string;
  mbti: string;
}

interface StatItem {
  label: string;
  value: number;
}

function toCardView(card: BottleCardVo | null): CardView | null {
  if (!card) return null;
  return {
    nickname: card.nickname || '匿名同学',
    avatarUrl: /^\/assets\//.test(card.avatar || '') ? card.avatar || '' : '',
    avatarText: (card.nickname || '').slice(0, 1) || '匿',
    genderLabel: genderText(card.gender),
    school: card.school || '',
    mbti: card.mbti || '',
  };
}

Page({
  data: {
    ...themePageInitData(),
    loading: true,
    loaded: false,
    config: null as QiuboConfigResp | null,
    hasCode: false,
    code: '',
    enrollYear: 0,
    initials: '',
    genderTag: '',
    guessCount: 0,
    applaudCount: 0,
    sendCount: 0,
    card: null as CardView | null,
    posterLines: [] as string[],
    unreadCount: 0,
    statsItems: [] as StatItem[],
    enrollYearInput: '2024',
    initialsInput: '',
    setting: false,
    setTip: '',
    codeFormatTip: '',
    freeSendTip: '',
    guessTip: '',
    introExpanded: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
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
    await this.loadAll();
  },

  applyCode(resp: QiuboMyCodeResp) {
    this.setData({
      hasCode: !!resp.hasCode,
      code: resp.code || '',
      enrollYear: resp.enrollYear || 0,
      initials: resp.initials || '',
      genderTag: resp.genderTag || '',
      guessCount: resp.guessCount || 0,
      applaudCount: resp.applaudCount || 0,
      sendCount: resp.sendCount || 0,
      card: toCardView(resp.card),
      posterLines: resp.poster && resp.poster.lines ? resp.poster.lines : [],
      unreadCount: resp.unreadCount || 0,
    });
  },

  async loadAll() {
    try {
      const [config, myCode, stats, unread] = await Promise.all([
        getQiuboConfig(),
        getMyQiuboCode(),
        getQiuboStatistics(),
        getQiuboUnread(),
      ]);
      const statsItems: StatItem[] = [
        { label: '暗号总数', value: stats.allCount },
        { label: '猜码次数', value: stats.guessCount },
        { label: '猜中次数', value: stats.matchCount },
        { label: '发出秋波', value: stats.sendCount },
        { label: '鼓掌总数', value: stats.applaudCount },
      ];
      this.setData({
        config,
        statsItems,
        codeFormatTip: config.codeFormat,
        freeSendTip: `每月免费发送 ${config.monthlyFreeSend} 次，超出每次 ${config.extraSendCostBeans} 豆`,
        guessTip: `每日免费猜 ${config.freeGuessDaily} 次，超出每次 ${config.guessCostBeans} 豆`,
        unreadCount: unread.unreadCount || myCode.unreadCount || 0,
        loading: false,
        loaded: true,
      });
      this.applyCode({ ...myCode, unreadCount: unread.unreadCount || myCode.unreadCount || 0 });
    } catch {
      this.setData({ loading: false, loaded: true });
    }
  },

  onYearInput(e: WechatMiniprogram.Input) {
    this.setData({ enrollYearInput: e.detail.value || '' });
  },

  onInitialsInput(e: WechatMiniprogram.Input) {
    this.setData({ initialsInput: e.detail.value || '' });
  },

  async submitCode() {
    if (this.data.setting) return;
    const year = Number(this.data.enrollYearInput);
    const initials = this.data.initialsInput.trim();
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      wx.showToast({ title: '请输入有效入学年份', icon: 'none' });
      return;
    }
    if (!/^[A-Za-z]{1,4}$/.test(initials)) {
      wx.showToast({ title: '姓名首字母需为 1-4 位字母', icon: 'none' });
      return;
    }
    this.setData({ setting: true });
    try {
      const resp = await setQiuboCode(year, initials);
      this.applyCode(resp);
      wx.showToast({ title: '暗号已设置，不可修改', icon: 'none' });
      await this.loadAll();
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ setting: false });
    }
  },

  copyCode() {
    if (!this.data.code) return;
    wx.setClipboardData({ data: this.data.code });
  },

  toggleIntro() {
    this.setData({ introExpanded: !this.data.introExpanded });
  },

  goSend() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/send/index' });
  },

  goReceived() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/received/index' });
  },

  goGuess() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/guess/index' });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/search/index' });
  },

  goLeaderboard() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/leaderboard/index' });
  },

  goHome() {
    wx.navigateTo({ url: '/pages/bottle/home/index' });
  },

  goAccount() {
    wx.navigateTo({ url: '/pages/bottle/account/index' });
  },
});
