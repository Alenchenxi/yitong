import type { AppInstance } from '../../../app';
import { getSocietyLeaderboard, type SocietyLeaderboardItemVo } from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

interface PodiumItem extends SocietyLeaderboardItemVo {
  place: number;
  placeText: string;
}

interface RankItem extends SocietyLeaderboardItemVo {
  rank: number;
}

Page({
  data: {
    ...themePageInitData(),
    type: 'hot' as 'hot' | 'track',
    typeName: '人气',
    societyId: '',
    podium: [] as PodiumItem[],
    otherList: [] as RankItem[],
    bottom: null as RankItem | null,
    loading: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    this.setData({ societyId: query.societyId ?? '' });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.loadBoard();
  },

  async switchType(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type as 'hot' | 'track';
    if (type === this.data.type) return;
    this.setData({ type, typeName: type === 'hot' ? '人气' : '关注' });
    await this.loadBoard();
  },

  async loadBoard() {
    this.setData({ loading: true });
    try {
      const res = await getSocietyLeaderboard(this.data.type, 100);
      const list = res.list;
      const first = list[0];
      const second = list[1];
      const third = list[2];
      const podium: PodiumItem[] = [];
      if (second) podium.push({ ...second, place: 2, placeText: '亚军' });
      if (first) podium.push({ ...first, place: 1, placeText: '冠军' });
      if (third) podium.push({ ...third, place: 3, placeText: '季军' });
      const otherList: RankItem[] = list.slice(3).map((item, idx) => ({ ...item, rank: idx + 4 }));
      const targetId = this.data.societyId;
      const bottomItem = targetId ? list.find((item) => item.id === targetId) : undefined;
      const bottom = bottomItem
        ? { ...bottomItem, rank: list.findIndex((item) => item.id === targetId) + 1 }
        : null;
      this.setData({ podium, otherList: bottom ? otherList.filter((item) => item.id !== bottom.id) : otherList, bottom });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  openSociety(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/society/homepage/index?societyId=${encodeURIComponent(id)}` });
  },
});
