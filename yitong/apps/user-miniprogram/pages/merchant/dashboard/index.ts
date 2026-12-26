import type { AppInstance } from '../../../app';
import {
  getMerchantDashboard,
  type DashboardRange,
  type MerchantDashboardVo,
} from '../../../services/job';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

const RANGE_TABS: Array<{ key: DashboardRange; label: string }> = [
  { key: 'day', label: '今日' },
  { key: 'week', label: '近 7 天' },
  { key: 'month', label: '近 30 天' },
  { key: 'all', label: '全部' },
];

Page({
  data: {
    ...themePageInitData(),
    range: 'all' as DashboardRange,
    tabs: RANGE_TABS,
    data: null as MerchantDashboardVo | null,
    loading: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    this.load();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    this.setData({ loading: true });
    try {
      const d = await getMerchantDashboard(this.data.range);
      this.setData({ data: d });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  switchRange(e: WechatMiniprogram.TouchEvent) {
    const r = e.currentTarget.dataset.range as DashboardRange;
    if (r === this.data.range) return;
    this.setData({ range: r });
    this.load();
  },
});