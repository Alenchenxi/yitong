import { getActivityPublishScope, listActivities, type ActivityListVo } from '../../services/activity';
import { bindThemePage, themePageInitData } from '../../stores/theme';

const STATUS_TABS: Array<{ key: string; label: string; value?: string }> = [
  { key: 'open', label: '可报名' },
  { key: 'upcoming', label: '待开始', value: 'UPCOMING' },
  { key: 'ongoing', label: '进行中', value: 'ONGOING' },
  { key: 'ended', label: '已结束', value: 'ENDED' },
];

const STATUS_TEXT: Record<string, string> = {
  PUBLISHED: '报名中',
  UPCOMING: '待开始',
  ONGOING: '进行中',
  ENDED: '已结束',
  CANCELLED: '已取消',
  DELISTED: '已下架',
};

const FORMAT_TEXT: Record<string, string> = {
  OFFLINE: '线下',
  ONLINE: '线上',
  HYBRID: '线上+线下',
};

Page({
  data: {
    ...themePageInitData(),
    tabs: STATUS_TABS,
    activeTab: 'open',
    list: [] as Array<ActivityListVo & { statusText: string; formatText: string; timeText: string }>,
    loading: false,
    searchKey: '',
    canPublish: false,
    refreshing: false,
  },

  rawList: [] as Array<ActivityListVo & { statusText: string; formatText: string; timeText: string }>,
  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onSearchInput(e: WechatMiniprogram.Input) {
    this.setData({ searchKey: e.detail.value });
    this.applyFilter();
  },

  /** 前端过滤已加载列表（列表上限 50 条，无需后端查询） */
  applyFilter() {
    const key = this.data.searchKey.trim().toLowerCase();
    if (!key) {
      this.setData({ list: this.rawList });
      return;
    }
    this.setData({
      list: this.rawList.filter((a) => a.title.toLowerCase().includes(key) || a.summary.toLowerCase().includes(key)),
    });
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 发布入口按角色显示：仅圈管理员/平台管理员可见（服务端 publish-scope 同源口径）；每次显示刷新，角色变更切回即生效
    getActivityPublishScope()
      .then((scope) => this.setData({ canPublish: scope.platform || scope.communities.length > 0 }))
      .catch(() => {});
    await this.reload();
    // 冷启动上新弹窗（组件自带冷启动门闩，前后台切换不重复）
    const arrivals = this.selectComponent('#activityArrivals') as unknown as { maybeShow: () => void } | null;
    arrivals?.maybeShow?.();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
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

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as string;
    if (key === this.data.activeTab) return;
    this.setData({ activeTab: key });
    void this.reload();
  },

  async reload() {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const tab = STATUS_TABS.find((t) => t.key === this.data.activeTab);
      // 可报名 = 报名中；其余按状态过滤
      const status = tab?.value ?? 'PUBLISHED';
      const res = await listActivities(status);
      this.rawList = res.list.map((a) => ({
        ...a,
        statusText: STATUS_TEXT[a.status] ?? a.status,
        formatText: FORMAT_TEXT[a.format] ?? a.format,
        timeText: formatRange(a.startTime, a.endTime),
      }));
      this.applyFilter();
    } catch {
      /* toast 已在 request 内 */
    } finally {
      this.setData({ loading: false });
    }
  },

  goSocietyActivities() {
    wx.navigateTo({ url: '/pages/society/activity/index' });
  },

  openDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    wx.navigateTo({ url: `/pages/activity/detail/index?id=${id}` });
  },

  goMine() {
    wx.navigateTo({ url: '/pages/activity/my/index' });
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/activity/publish/index' });
  },
});

function formatRange(start: string | null, end: string | null): string {
  if (!start) return '长期活动';
  const s = new Date(start);
  const pad = (n: number) => `${n}`.padStart(2, '0');
  const base = `${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())} ${pad(s.getHours())}:${pad(s.getMinutes())}`;
  if (!end) return base;
  const e = new Date(end);
  const sameDay = s.toDateString() === e.toDateString();
  const endTime = sameDay
    ? `${pad(e.getHours())}:${pad(e.getMinutes())}`
    : `${e.getFullYear()}-${pad(e.getMonth() + 1)}-${pad(e.getDate())} ${pad(e.getHours())}:${pad(e.getMinutes())}`;
  return `${base} ~ ${endTime}`;
}
