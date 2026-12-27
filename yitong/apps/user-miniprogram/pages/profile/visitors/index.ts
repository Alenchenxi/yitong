import type { AppInstance } from '../../../app';
import { myVisitors, type MyVisitorItem } from '../../../services/follow';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatVisitTime } from '../../../utils/profile';

// P12 最近访客（对齐 duoduo packagesA/homepage/visitorList）：仅本人可见
// 三态渲染：accessible 可点 / 不可访问且非隐身昵称模糊 / 隐身置灰+头像脱敏+不可点
interface VisitorView {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  avatarChar: string;
  visitTimeText: string;
  visitCount: number;
  accessible: boolean;
  isIncognito: boolean;
  btnText: string;
}

function toVisitorView(item: MyVisitorItem): VisitorView {
  const nickname = item.nickname ?? '';
  const isIncognito = !!item.isIncognito;
  return {
    userId: item.userId,
    nickname,
    avatarUrl: item.avatarUrl,
    avatarChar: isIncognito || !nickname ? '?' : nickname.slice(0, 1),
    visitTimeText: formatVisitTime(item.lastVisitAt),
    visitCount: item.visitCount,
    // 兼容后端当前写死 accessible:true；显式 false 才视为不可访问
    accessible: item.accessible !== false,
    isIncognito,
    btnText: (item.btnText ?? '').trim() || '查看主页',
  };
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
    refreshing: false,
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

  onRefresherRefresh() {
    this.setData({ refreshing: true });
    this.loadPage().finally(() => {
      this.setData({ refreshing: false });
      wx.stopPullDownRefresh();
    });
  },

  onScrollToLower() {
    this.loadMore();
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
      const list = res.list.map(toVisitorView);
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
      const more = res.list.map(toVisitorView);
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
    const hit = this.data.list.find((v) => v.userId === userId);
    // 隐身访客与不可访问访客不可点
    if (!hit || !hit.accessible || hit.isIncognito) return;
    wx.navigateTo({ url: `/pages/user-profile/index?id=${encodeURIComponent(userId)}` });
  },

  async reload() {
    await this.loadPage(true);
  },
});
