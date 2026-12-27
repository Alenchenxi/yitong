import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { bindJobModulePageGuard, requireJobModuleVisibility } from '../../../utils/job-module';
import {
  JOB_CATEGORY_LABELS,
  listJobViewHistory,
  type JobViewHistoryItemVo,
} from '../../../services/job';

// P24-10 兼职浏览历史：当前登录求职者最近浏览岗位（按岗位去重、最新在前，服务端脱敏）
type HistoryItemView = JobViewHistoryItemVo & { categoryLabel: string };

Page({
  data: {
    ...themePageInitData(),
    list: [] as HistoryItemView[],
    total: 0,
    page: 1,
    pageSize: 20,
    loading: false,
    hasMore: true,
    refreshing: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 兼职板块平台开关：关闭时 user 角色退出本页
    bindJobModulePageGuard(this);
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    if (!(await requireJobModuleVisibility())) return;
    await this.load(1);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load(page: number) {
    if (page > 1 && (this.data.loading || !this.data.hasMore)) return;
    this.setData({ loading: true });
    try {
      const resp = await listJobViewHistory(page, this.data.pageSize);
      const views: HistoryItemView[] = resp.list.map((item) => ({
        ...item,
        categoryLabel:
          item.customCategory || (item.category ? JOB_CATEGORY_LABELS[item.category] : ''),
      }));
      const list = page === 1 ? views : [...this.data.list, ...views];
      this.setData({
        list,
        total: resp.total,
        page,
        hasMore: list.length < resp.total,
      });
    } catch {
      /* request 层统一提示 */
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  onRefresherRefresh() {
    this.setData({ refreshing: true });
    void this.load(1).finally(() => this.setData({ refreshing: false }));
  },

  onScrollToLower() {
    if (this.data.hasMore) void this.load(this.data.page + 1);
  },

  onPullDownRefresh() {
    void this.load(1);
  },

  onReachBottom() {
    if (this.data.hasMore) void this.load(this.data.page + 1);
  },

  goDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/job/detail/index?id=${id}` });
  },
});
