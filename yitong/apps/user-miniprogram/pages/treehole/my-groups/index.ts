import type { AppInstance } from '../../../app';
import { listMyAnonGroups, type AnonGroupVo } from '../../../services/treehole';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';

type GroupListItem = AnonGroupVo & { initial: string };

// WXML 不支持方法调用：首字符在 TS 预计算，空值兜底
function firstChar(value: string | null | undefined, fallback: string): string {
  const text = (value ?? '').trim();
  return text ? Array.from(text)[0] ?? fallback : fallback;
}

Page({
  data: {
    groups: [] as GroupListItem[],
    loading: false,
  },

  async onShow() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (!await requireAnonymousContentVisibility()) return;
    bindAnonymousContentPageGuard(this);
    await this.load();
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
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
