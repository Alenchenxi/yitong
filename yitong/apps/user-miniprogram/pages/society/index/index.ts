import type { AppInstance } from '../../../app';
import {
  getRandomSocieties,
  getSocietyLeaderboard,
  getSocietyList,
  getSocietyTags,
  getTrackedSocieties,
  trackSociety,
  type SocietyLeaderboardItemVo,
  type SocietyTagVo,
  type SocietyVo,
} from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

interface LeaderRow extends SocietyLeaderboardItemVo {
  rank: number;
}

interface TrackedItem {
  id: string;
  name: string;
  logo: string;
  slogan: string | null;
  level: number;
}

Page({
  data: {
    ...themePageInitData(),
    tags: [] as SocietyTagVo[],
    curTagId: 'all',
    tracked: [] as TrackedItem[],
    randomList: [] as SocietyVo[],
    leaderType: 'hot' as 'hot' | 'track',
    leaderList: [] as LeaderRow[],
    allSocietyList: [] as TrackedItem[],
    loading: false,
    randomLoading: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.reload();
  },

  async onPullDownRefresh() {
    await this.reload();
    wx.stopPullDownRefresh();
  },

  async reload() {
    this.setData({ loading: true });
    try {
      const [trackedRes, tagsRes, leaderRes, randomRes] = await Promise.all([
        getTrackedSocieties(),
        getSocietyTags(),
        getSocietyLeaderboard(this.data.leaderType, 9),
        getRandomSocieties(3),
      ]);
      const tags = tagsRes.list;
      const hasCur = tags.some((t) => t.id === this.data.curTagId);
      const curTagId = hasCur ? this.data.curTagId : (tags[0]?.id ?? 'all');
      this.setData({
        tracked: trackedRes.list.slice(0, 15).map(toItem),
        tags,
        curTagId,
        leaderList: leaderRes.list.map((item, idx) => ({ ...item, rank: idx + 1 })),
        randomList: randomRes.list,
      });
      await this.loadSocietyList(curTagId);
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadSocietyList(category: string) {
    try {
      const res = await getSocietyList({ category });
      this.setData({ allSocietyList: res.list.map(toItem) });
    } catch {
      /* toast */
    }
  },

  async onTagTap(e: WechatMiniprogram.TouchEvent) {
    const tagId = String(e.currentTarget.dataset.id ?? 'all');
    if (tagId === this.data.curTagId) return;
    this.setData({ curTagId: tagId });
    await this.loadSocietyList(tagId);
  },

  async onLeaderType(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type as 'hot' | 'track';
    if (type === this.data.leaderType) return;
    this.setData({ leaderType: type });
    try {
      const res = await getSocietyLeaderboard(type, 9);
      this.setData({ leaderList: res.list.map((item, idx) => ({ ...item, rank: idx + 1 })) });
    } catch {
      /* toast */
    }
  },

  async refreshRandom() {
    if (this.data.randomLoading) return;
    this.setData({ randomLoading: true });
    try {
      const res = await getRandomSocieties(3);
      this.setData({ randomList: res.list });
    } catch {
      /* toast */
    } finally {
      this.setData({ randomLoading: false });
    }
  },

  async onFollow(e: WechatMiniprogram.CustomEvent<{ id: string; level: number }>) {
    const { id, level } = e.detail;
    const followed = level !== -1;
    try {
      if (followed) {
        await trackSociety(id, 'untrack');
      } else {
        await trackSociety(id, 'track', 1);
      }
      const [trackedRes, listRes] = await Promise.all([
        getTrackedSocieties(),
        getSocietyList({ category: this.data.curTagId }),
      ]);
      this.setData({
        tracked: trackedRes.list.slice(0, 15).map(toItem),
        allSocietyList: listRes.list.map(toItem),
      });
    } catch {
      /* toast */
    }
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/society/search/index' });
  },

  goLeaderboard() {
    wx.navigateTo({ url: '/pages/society/leaderboard/index' });
  },

  goActivities() {
    wx.navigateTo({ url: '/pages/society/activity/index' });
  },

  goLogin() {
    wx.navigateTo({ url: '/pages/society/login/index' });
  },

  goTrackedAll() {
    wx.navigateTo({ url: '/pages/society/search/index?onlyTracked=1' });
  },

  openSociety(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/society/homepage/index?societyId=${encodeURIComponent(id)}` });
  },
});

function toItem(s: SocietyVo): TrackedItem {
  return { id: s.id, name: s.name, logo: s.logo, slogan: s.slogan, level: s.level };
}
