import type { AppInstance } from '../../../app';
import {
  getRandomSocieties,
  getSocietyAdminSession,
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

interface LeaderPage {
  key: string;
  rows: LeaderRow[];
}

interface TrackedItem {
  id: string;
  name: string;
  logo: string;
  slogan: string | null;
  level: number;
}

const LEADER_ROW_HEIGHT = 120;

Page({
  data: {
    ...themePageInitData(),
    tags: [] as SocietyTagVo[],
    curTagId: 'all',
    tracked: [] as TrackedItem[],
    randomList: [] as SocietyVo[],
    leaderType: 'hot' as 'hot' | 'track',
    leaderPages: [] as LeaderPage[],
    leaderSwiperCurrent: 0,
    leaderSwiperHeight: 0,
    allSocietyList: [] as TrackedItem[],
    loading: false,
    randomLoading: false,
    randomLoadingAni: false,
    societyReqSeq: 0,
    leaderReqSeq: 0,
    refreshing: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  randomTimer: null as ReturnType<typeof setTimeout> | null,
  destroyed: false,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.destroyed = true;
    if (this.randomTimer) {
      clearTimeout(this.randomTimer);
      this.randomTimer = null;
    }
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.reload();
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.reload();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  async reload() {
    const startLeaderSeq = this.data.leaderReqSeq;
    const startLeaderType = this.data.leaderType;
    this.setData({ loading: true });
    try {
      const [trackedRes, tagsRes, leaderRes, randomRes] = await Promise.all([
        getTrackedSocieties(),
        getSocietyTags(),
        getSocietyLeaderboard(startLeaderType, 9),
        getRandomSocieties(3),
      ]);
      if (this.destroyed) return;
      const tags = tagsRes.list;
      const hasCur = tags.some((t) => t.id === this.data.curTagId);
      const curTagId = hasCur ? this.data.curTagId : (tags[0]?.id ?? 'all');
      const patch: Record<string, unknown> = {
        tracked: trackedRes.list.slice(0, 15).map(toItem),
        tags,
        curTagId,
        randomList: randomRes.list,
      };
      // 仅当期间未切换榜单时才回写榜单，避免旧类型响应覆盖新选择
      if (this.data.leaderReqSeq === startLeaderSeq && this.data.leaderType === startLeaderType) {
        const leader = toLeaderData(leaderRes.list);
        patch.leaderPages = leader.pages;
        patch.leaderSwiperHeight = leader.height;
        patch.leaderSwiperCurrent = this.data.leaderSwiperCurrent;
      }
      this.setData(patch);
      await this.loadSocietyList(curTagId);
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      if (!this.destroyed) this.setData({ loading: false });
    }
  },

  async loadSocietyList(category: string) {
    const seq = this.data.societyReqSeq + 1;
    this.setData({ societyReqSeq: seq });
    try {
      const res = await getSocietyList({ category });
      if (this.destroyed || this.data.societyReqSeq !== seq || this.data.curTagId !== category) return;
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
    const seq = this.data.leaderReqSeq + 1;
    this.setData({
      leaderType: type,
      leaderReqSeq: seq,
      leaderSwiperCurrent: 0,
      leaderPages: [],
      leaderSwiperHeight: 0,
    });
    try {
      const res = await getSocietyLeaderboard(type, 9);
      if (this.destroyed || this.data.leaderReqSeq !== seq || this.data.leaderType !== type) return;
      const leader = toLeaderData(res.list);
      this.setData({
        leaderPages: leader.pages,
        leaderSwiperHeight: leader.height,
        leaderSwiperCurrent: 0,
      });
    } catch {
      /* toast */
    }
  },

  onLeaderSwiperChange(e: WechatMiniprogram.SwiperChange) {
    this.setData({ leaderSwiperCurrent: e.detail.current });
  },

  async refreshRandom() {
    if (this.data.randomLoading) return;
    if (this.randomTimer) {
      clearTimeout(this.randomTimer);
      this.randomTimer = null;
    }
    this.setData({ randomLoading: true, randomLoadingAni: true });
    try {
      const res = await getRandomSocieties(3);
      this.setData({ randomList: res.list });
    } catch {
      /* toast */
    } finally {
      if (this.destroyed) return;
      // 保证旋转动画至少可见一次，避免本地 mock 返回过快导致无反馈
      this.randomTimer = setTimeout(() => {
        this.randomTimer = null;
        if (this.destroyed) return;
        this.setData({ randomLoading: false, randomLoadingAni: false });
      }, 350);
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
    // P24-05：进入管理入口时读取本设备社团管理员登录态，命中直接进入管理列表
    if (getSocietyAdminSession()) {
      wx.navigateTo({ url: '/pages/society/admin-life/index' });
      return;
    }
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

function toLeaderData(list: SocietyLeaderboardItemVo[]): { pages: LeaderPage[]; height: number } {
  const rows: LeaderRow[] = list.map((item, idx) => ({ ...item, rank: idx + 1 }));
  const pages: LeaderPage[] = [];
  for (let i = 0; i < rows.length; i += 3) {
    const slice = rows.slice(i, i + 3);
    pages.push({ key: slice[0]?.id ?? `page-${i}`, rows: slice });
  }
  const visibleRows = Math.min(3, rows.length);
  return {
    pages,
    height: visibleRows > 0 ? visibleRows * LEADER_ROW_HEIGHT + 8 : 0,
  };
}
