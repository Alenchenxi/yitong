import { bindThemePage, themePageInitData } from '../../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../../utils/anonymous-content';
import {
  applaudQiubo,
  genderText,
  searchQiubo,
  type QiuboSearchItem,
} from '../../../../services/bottle';

interface SearchView {
  code: string;
  genderTag: string;
  applaudCount: number;
  guessCount: number;
  sendCount: number;
  nickname: string;
  avatarText: string;
  genderLabel: string;
  school: string;
  mbti: string;
  posterLines: string[];
  applauded: boolean;
}

function toView(item: QiuboSearchItem): SearchView {
  const card = item.card;
  return {
    code: item.code,
    genderTag: item.genderTag,
    applaudCount: item.applaudCount,
    guessCount: item.guessCount,
    sendCount: item.sendCount,
    nickname: card ? card.nickname || '匿名同学' : '匿名同学',
    avatarText: card && card.avatar ? card.avatar : '🌊',
    genderLabel: card ? genderText(card.gender) : '',
    school: card && card.school ? card.school : '',
    mbti: card && card.mbti ? card.mbti : '',
    posterLines: item.poster && item.poster.lines ? item.poster.lines : [],
    applauded: false,
  };
}

Page({
  data: {
    ...themePageInitData(),
    keyword: '',
    searching: false,
    searched: false,
    list: [] as SearchView[],
    total: 0,
    applaudingCode: '',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    await requireAnonymousContentVisibility();
  },

  onKeywordInput(e: WechatMiniprogram.Input) {
    this.setData({ keyword: e.detail.value || '' });
  },

  async doSearch() {
    if (this.data.searching) return;
    const keyword = this.data.keyword.trim();
    if (!keyword) {
      wx.showToast({ title: '请输入暗号关键词', icon: 'none' });
      return;
    }
    this.setData({ searching: true });
    try {
      const resp = await searchQiubo(keyword);
      this.setData({
        list: (resp.list || []).map(toView),
        total: resp.total || 0,
        searched: true,
      });
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ searching: false });
    }
  },

  async applaud(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    if (!code || this.data.applaudingCode) return;
    const hit = this.data.list.find((item) => item.code === code);
    if (hit && hit.applauded) {
      wx.showToast({ title: '已为 TA 鼓掌过了', icon: 'none' });
      return;
    }
    this.setData({ applaudingCode: code });
    try {
      const resp = await applaudQiubo(code);
      this.setData({
        list: this.data.list.map((item) =>
          item.code === code
            ? { ...item, applauded: true, applaudCount: resp.applaudCount }
            : item,
        ),
      });
      wx.showToast({
        title: resp.already ? '已为 TA 鼓掌过了' : '鼓掌成功',
        icon: 'none',
      });
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ applaudingCode: '' });
    }
  },

  goSend(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    wx.navigateTo({
      url: `/pages/bottle/qiubo/send/index${code ? `?code=${encodeURIComponent(code)}` : ''}`,
    });
  },

  goGuess(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    wx.navigateTo({
      url: `/pages/bottle/qiubo/guess/index${code ? `?code=${encodeURIComponent(code)}` : ''}`,
    });
  },

  goLeaderboard() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/leaderboard/index' });
  },
});
