import type { AppInstance } from '../../../app';
import { getSocietyLeaderboard, type SocietyLeaderboardItemVo } from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

interface RankItem extends SocietyLeaderboardItemVo {
  rank: number;
}

interface PodiumSlot {
  place: 1 | 2 | 3;
  hasItem: boolean;
  anchorId: string;
  medal: string;
  id: string;
  name: string;
  logo: string;
  score: number;
}

const PLACE_MEDALS: Record<number, string> = { 1: '/assets/icons/ui-medal-1.png', 2: '/assets/icons/ui-medal-2.png', 3: '/assets/icons/ui-medal-3.png' };

function buildPodiumSlots(list: SocietyLeaderboardItemVo[]): PodiumSlot[] {
  // 领奖台固定 2-1-3 位置：缺失名次以空槽占位，<3 条时不塌陷
  const defs: Array<{ place: 1 | 2 | 3; item: SocietyLeaderboardItemVo | undefined }> = [
    { place: 2, item: list[1] },
    { place: 1, item: list[0] },
    { place: 3, item: list[2] },
  ];
  return defs.map(({ place, item }) => ({
    place,
    hasItem: !!item,
    anchorId: item ? `leaderboard-idx-${item.id}` : '',
    medal: PLACE_MEDALS[place] ?? '',
    id: item?.id ?? '',
    name: item?.name ?? '',
    logo: item?.logo ?? '',
    score: item?.score ?? 0,
  }));
}

Page({
  data: {
    ...themePageInitData(),
    type: 'hot' as 'hot' | 'track',
    typeName: '人气',
    societyId: '',
    hasBoard: false,
    podiumSlots: [] as PodiumSlot[],
    otherList: [] as RankItem[],
    bottom: null as RankItem | null,
    loading: true,
    reqSeq: 0,
  },

  themeUnsubscribe: null as (() => void) | null,
  destroyed: false,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    this.setData({ societyId: query.societyId ?? '' });
  },

  onUnload() {
    this.destroyed = true;
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) {
      this.setData({ loading: false });
      return;
    }
    await this.loadBoard();
  },

  async switchType(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type as 'hot' | 'track';
    if (type === this.data.type) return;
    this.setData({
      type,
      typeName: type === 'hot' ? '人气' : '关注',
      hasBoard: false,
      podiumSlots: [],
      otherList: [],
      bottom: null,
    });
    await this.loadBoard();
  },

  async loadBoard() {
    const seq = this.data.reqSeq + 1;
    const type = this.data.type;
    this.setData({ reqSeq: seq, loading: true });
    try {
      const res = await getSocietyLeaderboard(type, 100);
      if (this.destroyed || this.data.reqSeq !== seq || this.data.type !== type) return;
      const list = res.list;
      const podiumSlots = buildPodiumSlots(list);
      const otherList: RankItem[] = list.slice(3).map((item, idx) => ({ ...item, rank: idx + 4 }));
      const targetId = this.data.societyId;
      const targetIdx = targetId ? list.findIndex((item) => item.id === targetId) : -1;
      const bottom = targetIdx >= 0
        ? { ...list[targetIdx]!, rank: targetIdx + 1 }
        : null;
      // societyId 对应行保留在列表/领奖台中，仅由底部固定条触发滚动定位
      this.setData({ hasBoard: list.length > 0, podiumSlots, otherList, bottom });
    } catch {
      /* toast */
    } finally {
      if (!this.destroyed && this.data.reqSeq === seq) this.setData({ loading: false });
    }
  },

  scrollToBottom() {
    const bottom = this.data.bottom;
    if (!bottom) return;
    wx.pageScrollTo({
      selector: `#leaderboard-idx-${bottom.id}`,
      offsetTop: -16,
      duration: 300,
    });
  },

  openSociety(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/society/homepage/index?societyId=${encodeURIComponent(id)}` });
  },
});
