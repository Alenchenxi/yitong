import type { AppInstance } from '../../../app';
import { listAnonGroups, listMyAnonGroups, type AnonGroupVo } from '../../../services/treehole';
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

type SortTab = 'recommend' | 'latest' | 'hot';
type GroupListItem = AnonGroupVo & { initial: string };

// WXML 不支持方法调用：首字符在 TS 预计算，空值兜底
function firstChar(value: string | null | undefined, fallback: string): string {
  const text = (value ?? '').trim();
  return text ? Array.from(text)[0] ?? fallback : fallback;
}

Page({
  data: {
    ...themePageInitData(),
    groups: [] as GroupListItem[],
    myGroups: [] as AnonGroupVo[],
    activeSort: 'recommend' as SortTab,
    loading: false,
    refreshing: false, // P29 scroll-view 下拉刷新受控态
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindSocialModulePageGuard(this);
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (!await requireAnonymousContentVisibility()) return;
    if (!(await requireSocialModuleVisibility())) return;
    bindAnonymousContentPageGuard(this);
    if (this.data.groups.length === 0) await this.load();
    await this.loadMy();
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    this.setData({ loading: true });
    try {
      const groups = await listAnonGroups(this.data.activeSort);
      this.setData({ groups: groups.map((g) => ({ ...g, initial: firstChar(g.name, '群') })) });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  async loadMy() {
    try {
      const myGroups = await listMyAnonGroups();
      this.setData({ myGroups });
    } catch {
      /* ignore */
    }
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await Promise.all([this.load(), this.loadMy()]);
    } finally {
      this.setData({ refreshing: false });
    }
  },

  switchSort(e: WechatMiniprogram.TouchEvent) {
    const sort = (e.currentTarget.dataset.sort as SortTab) ?? 'recommend';
    if (sort === this.data.activeSort) return;
    this.setData({ activeSort: sort, groups: [] });
    this.load();
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/treehole/group-create/index' });
  },

  goGroup(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/treehole/group-detail/index?id=${id}` });
  },

  goMyGroups() {
    wx.navigateTo({ url: '/pages/treehole/my-groups/index' });
  },
});
