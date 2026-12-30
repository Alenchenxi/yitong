import { bindThemePage, themePageInitData } from '../../../../stores/theme';
import { formatTime } from '../../../../utils/auth';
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
  genderText,
  getQiuboConfig,
  getQiuboRecords,
  guessQiubo,
  type BottleCardVo,
  type QiuboConfigResp,
} from '../../../../services/bottle';

interface ResultView {
  matched: boolean;
  code: string;
  guessCount: number;
  costText: string;
  nickname: string;
  avatarUrl: string;
  avatarText: string;
  genderLabel: string;
  school: string;
  mbti: string;
  tags: string[];
}

interface GuessRecordView {
  id: string;
  code: string;
  matchedText: string;
  timeText: string;
}

function cardFields(card: BottleCardVo | null | undefined) {
  if (!card) {
    return { nickname: '匿名同学', avatarUrl: '', avatarText: '匿', genderLabel: '', school: '', mbti: '', tags: [] as string[] };
  }
  return {
    nickname: card.nickname || '匿名同学',
    avatarUrl: /^\/assets\//.test(card.avatar || '') ? card.avatar || '' : '',
    avatarText: (card.nickname || '').slice(0, 1) || '匿',
    genderLabel: genderText(card.gender),
    school: card.school || '',
    mbti: card.mbti || '',
    tags: card.tags || [],
  };
}

Page({
  data: {
    ...themePageInitData(),
    code: '',
    guessing: false,
    loaded: false,
    costTip: '',
    result: null as ResultView | null,
    guesses: [] as GuessRecordView[],
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { code?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    this.setData({ code: options.code ? decodeURIComponent(options.code) : '' });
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
    await this.loadMeta();
  },

  async loadMeta() {
    try {
      const config: QiuboConfigResp = await getQiuboConfig();
      this.setData({
        costTip: `每日免费猜 ${config.freeGuessDaily} 次，超出每次消耗 ${config.guessCostBeans} 校园豆`,
        loaded: true,
      });
    } catch {
      this.setData({ loaded: true });
    }
    await this.loadRecords();
  },

  async loadRecords() {
    try {
      const records = await getQiuboRecords();
      this.setData({
        guesses: (records.guesses || []).map((g) => ({
          id: g.id,
          code: g.code,
          matchedText: g.matched ? '已猜中' : '未猜中',
          timeText: formatTime(g.createdAt),
        })),
      });
    } catch {
      /* request 已提示 */
    }
  },

  onCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ code: e.detail.value || '' });
  },

  async submitGuess() {
    if (this.data.guessing) return;
    const code = this.data.code.trim().toUpperCase();
    if (!code) {
      wx.showToast({ title: '请输入秋波暗号', icon: 'none' });
      return;
    }
    this.setData({ guessing: true, result: null });
    try {
      const resp = await guessQiubo(code);
      const fields = cardFields(resp.card);
      const costText = resp.usedFree ? '使用今日免费次数' : `消耗 ${resp.costBeans} 校园豆`;
      this.setData({
        result: {
          matched: !!resp.matched,
          code: resp.code,
          guessCount: resp.guessCount || 0,
          costText,
          ...fields,
        },
      });
      if (!resp.matched) {
        wx.showToast({ title: '没有找到这个暗号，再猜猜？', icon: 'none' });
      }
      await this.loadRecords();
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ guessing: false });
    }
  },

  goSend() {
    const code = this.data.result ? this.data.result.code : this.data.code.trim().toUpperCase();
    wx.navigateTo({
      url: `/pages/bottle/qiubo/send/index${code ? `?code=${encodeURIComponent(code)}` : ''}`,
    });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/search/index' });
  },
});
