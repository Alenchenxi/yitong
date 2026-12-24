import type { AppInstance } from '../../../app';
import { myVisitors } from '../../../services/follow';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatVisitTime } from '../../../utils/profile';

// P12 最近访客（对齐 duoduo packagesA/homepage/visitorList）：仅本人可见
interface VisitorView {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  visitTimeText: string;
  visitCount: number;
}

Page({
  data: {
    ...themePageInitData(),
    list: [] as VisitorView[],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: false,
    loading: true,
    loadingMore: false,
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
    await this.loadPage(this.data.list.length > 0);
  },

  onPullDownRefresh() {
    this.loadPage().finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    this.loadMore();
  },

  async loadPage(silent = false) {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (!silent) this.setData({ loading: true });
    try {
      const res = await myVisitors(1, this.data.pageSize);
      const list = res.list.map((item) => ({
        userId: item.userId,
        nickname: item.nickname,
        avatarUrl: item.avatarUrl,
        visitTimeText: formatVisitTime(item.lastVisitAt),
        visitCount: item.visitCount,
      }));
      this.setData({
        list,
        page: 1,
        total: res.total,
        hasMore: list.length < res.total,
      });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadMore() {
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore) return;
    this.setData({ loadingMore: true });
    try {
      const nextPage = this.data.page + 1;
      const res = await myVisitors(nextPage, this.data.pageSize);
      const more = res.list.map((item) => ({
        userId: item.userId,
        nickname: item.nickname,
        avatarUrl: item.avatarUrl,
        visitTimeText: formatVisitTime(item.lastVisitAt),
        visitCount: item.visitCount,
      }));
      const list = [...this.data.list, ...more];
      this.setData({
        list,
        page: nextPage,
        total: res.total,
        hasMore: list.length < res.total,
      });
    } catch {
      /* toast */
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  openProfile(e: WechatMiniprogram.TouchEvent) {
    const userId = String(e.currentTarget.dataset.id ?? '');
    if (!userId) return;
    wx.navigateTo({ url: `/pages/user-profile/index?id=${encodeURIComponent(userId)}` });
  },

  async reload() {
    await this.loadPage(true);
  },
});