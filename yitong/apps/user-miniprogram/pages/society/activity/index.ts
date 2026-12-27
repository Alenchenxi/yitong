import type { AppInstance } from '../../../app';
import { getActivityPublishScope } from '../../../services/activity';
import {
  getSocietyActivityFeed,
  getSocietyList,
  type SocietyActivityVo,
  type SocietyVo,
} from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

const STATUS_TEXT: Record<string, string> = {
  PUBLISHED: '报名中',
  UPCOMING: '待开始',
  ONGOING: '进行中',
  ENDED: '已结束',
};

const FORMAT_TEXT: Record<string, string> = {
  OFFLINE: '线下',
  ONLINE: '线上',
  HYBRID: '线上+线下',
};

interface ActivityView extends SocietyActivityVo {
  statusText: string;
  formatText: string;
  timeText: string;
  societyLabel: string;
}

Page({
  data: {
    ...themePageInitData(),
    societyId: '',
    societies: [] as Array<{ id: string; name: string }>,
    activities: [] as ActivityView[],
    loading: false,
    canPublish: false,
    refreshing: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const societyId = query.societyId ?? '';
    this.setData({ societyId });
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
    this.setData({ loading: true });
    try {
      getActivityPublishScope()
        .then((scope) => this.setData({ canPublish: scope.platform || scope.communities.length > 0 }))
        .catch(() => {});
      const [societyRes, feedRes] = await Promise.all([
        getSocietyList({ limit: 100 }),
        getSocietyActivityFeed(this.data.societyId || undefined),
      ]);
      this.setData({
        societies: societyRes.list.map((s: SocietyVo) => ({ id: s.id, name: s.name })),
        activities: feedRes.list.map(toActivityView),
      });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  async onSelectSociety(e: WechatMiniprogram.TouchEvent) {
    const societyId = String(e.currentTarget.dataset.id ?? '');
    if (societyId === this.data.societyId) return;
    this.setData({ societyId });
    try {
      const feedRes = await getSocietyActivityFeed(societyId || undefined);
      this.setData({ activities: feedRes.list.map(toActivityView) });
    } catch {
      /* toast */
    }
  },

  openDetail(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/activity/detail/index?id=${encodeURIComponent(id)}` });
  },

  goAllActivities() {
    wx.navigateTo({ url: '/pages/activity/index' });
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/activity/publish/index' });
  },

  goSociety(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/society/homepage/index?societyId=${encodeURIComponent(id)}` });
  },
});

function toActivityView(a: SocietyActivityVo): ActivityView {
  return {
    ...a,
    statusText: STATUS_TEXT[a.status] ?? a.status,
    formatText: FORMAT_TEXT[a.format] ?? a.format,
    timeText: formatRange(a.startTime, a.endTime),
    societyLabel: a.societyName ?? '社团活动',
  };
}

function formatRange(start: string | null, end: string | null): string {
  const fmt = (s: string | null) => {
    if (!s) return '';
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const a = fmt(start);
  const b = fmt(end);
  if (a && b) return `${a} - ${b}`;
  if (a) return `${a} 开始`;
  if (b) return `截至 ${b}`;
  return '长期活动';
}
