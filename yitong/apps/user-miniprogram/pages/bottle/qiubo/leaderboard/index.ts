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
  genderText,
  getQiuboLeaderboard,
  getQiuboLeaderboardTypes,
  getQiuboStatistics,
  type QiuboLeaderboardItem,
  type QiuboLeaderboardTypeVo,
  type QiuboStatistics,
} from '../../../../services/bottle';

interface RankView {
  rank: number;
  rankTop: boolean;
  code: string;
  nickname: string;
  avatarUrl: string;
  avatarText: string;
  genderLabel: string;
  school: string;
  mbti: string;
  applaudCount: number;
  guessCount: number;
  sendCount: number;
}

interface StatItem {
  label: string;
  value: number;
}

function toRankView(item: QiuboLeaderboardItem): RankView {
  const card = item.card;
  return {
    rank: item.rank,
    rankTop: item.rank <= 3,
    code: item.code,
    nickname: card ? card.nickname || '匿名同学' : '匿名同学',
    avatarUrl: card && /^\/assets\//.test(card.avatar || '') ? card.avatar || '' : '',
    avatarText: card && card.nickname ? card.nickname.slice(0, 1) : '匿',
    genderLabel: card ? genderText(card.gender) : '',
    school: card && card.school ? card.school : '',
    mbti: card && card.mbti ? card.mbti : '',
    applaudCount: item.applaudCount,
    guessCount: item.guessCount,
    sendCount: item.sendCount,
  };
}

function toStatsItems(stats: QiuboStatistics): StatItem[] {
  return [
    { label: '暗号总数', value: stats.allCount },
    { label: '猜码次数', value: stats.guessCount },
    { label: '猜中次数', value: stats.matchCount },
    { label: '发出秋波', value: stats.sendCount },
    { label: '鼓掌总数', value: stats.applaudCount },
  ];
}

Page({
  data: {
    ...themePageInitData(),
    types: [] as QiuboLeaderboardTypeVo[],
    activeType: 'applaud',
    activeName: '',
    activeDesc: '',
    list: [] as RankView[],
    statsItems: [] as StatItem[],
    loading: true,
    loaded: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    wx.showShareMenu({ menus: ['shareAppMessage'] });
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

  async loadAll() {
    try {
      const typesResp = await getQiuboLeaderboardTypes();
      const types = typesResp.types || [];
      if (types.length > 0) {
        this.setData({ types });
      }
      await this.loadBoard(this.data.activeType);
      const stats = await getQiuboStatistics();
      this.setData({ statsItems: toStatsItems(stats), loading: false, loaded: true });
    } catch {
      this.setData({ loading: false, loaded: true });
    }
  },

  async loadBoard(type: string) {
    const meta = this.data.types.find((item) => item.key === type);
    this.setData({
      activeType: type,
      activeName: meta ? meta.name : '排行榜',
      activeDesc: meta ? meta.description : '',
    });
    try {
      const resp = await getQiuboLeaderboard(type, 20);
      this.setData({ list: (resp.list || []).map(toRankView) });
    } catch {
      this.setData({ list: [] });
    }
  },

  switchType(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type as string;
    if (!type || type === this.data.activeType) return;
    void this.loadBoard(type);
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/search/index' });
  },

  goQiubo() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/index' });
  },

  onShareTap() {
    // noop：仅阻止冒泡，分享由 button open-type="share" 触发
  },

  onShareAppMessage() {
    const name = this.data.activeName || '秋波排行榜';
    return {
      title: `${name} · 看看谁的人气最旺`,
      path: '/pages/bottle/qiubo/leaderboard/index',
    };
  },
});
