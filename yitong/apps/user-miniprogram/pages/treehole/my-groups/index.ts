import type { AppInstance } from '../../../app';
import { listMyAnonGroups, type AnonGroupVo } from '../../../services/treehole';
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
    loading: false,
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
    await this.load();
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
      const groups = await listMyAnonGroups();
      this.setData({ groups: groups.map((g) => ({ ...g, initial: firstChar(g.name, '群') })) });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  onPullDownRefresh() {
    this.load();
  },

  goGroup(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/treehole/group-detail/index?id=${id}` });
  },
});
