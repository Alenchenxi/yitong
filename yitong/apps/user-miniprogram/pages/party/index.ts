import type { AppInstance } from '../../app';
import { syncCustomTabBar } from '../../utils/custom-tabbar';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import {
  getPartyBanner,
  getPartyMeta,
  getPartyStats,
  listParties,
  type PartyBannerVo,
  type PartyCardVo,
  type PartyTagVo,
} from '../../services/party';
import { genderToPartyCode } from '../../utils/party';

const PAGE_SIZE = 20;

Page({
  data: {
    ...themePageInitData(),
    banner: { title: '', imageUrl: '', detailUrl: '' } as PartyBannerVo,
    gatheredCount: 0,
    tags: [] as PartyTagVo[],
    activeTagId: -1,
    freeOnly: false,
    list: [] as PartyCardVo[],
    loading: false,
    loadingMore: false,
    page: 1,
    hasMore: false,
    loaded: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  requestSeq: 0,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    syncCustomTabBar(this, '/pages/party/index');
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.reloadAll();
  },

  async onPullDownRefresh() {
    await this.reloadAll();
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loadingMore) void this.loadList(false);
  },

  async reloadAll() {
    await Promise.all([this.loadMeta(), this.loadList(true)]);
    this.setData({ loaded: true });
  },

  async loadMeta() {
    try {
      const [meta, banner, stats] = await Promise.all([
        getPartyMeta(),
        getPartyBanner(),
        getPartyStats(),
      ]);
      this.setData({
        tags: meta.tags,
        banner,
        gatheredCount: stats.gatheredCount,
      });
    } catch {
      /* toast 由 request 处理 */
    }
  },

  async loadList(reset: boolean) {
    const seq = ++this.requestSeq;
    const nextPage = reset ? 1 : this.data.page + 1;
    if (reset) this.setData({ loading: true });
    else this.setData({ loadingMore: true });
    try {
      const app = getApp<AppInstance>();
      const res = await listParties({
        tagId: this.data.activeTagId > 0 ? this.data.activeTagId : undefined,
        free: this.data.freeOnly,
        gender: genderToPartyCode(app.globalData.user?.gender),
        page: nextPage,
        pageSize: PAGE_SIZE,
      });
      if (seq !== this.requestSeq) return;
      this.setData({
        list: reset ? res.list : [...this.data.list, ...res.list],
        page: nextPage,
        hasMore: res.hasMore,
      });
    } catch {
      /* toast */
    } finally {
      if (seq === this.requestSeq) {
        this.setData({ loading: false, loadingMore: false });
      }
    }
  },

  onTagTap(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id ?? -1);
    const nextId = this.data.activeTagId === id ? -1 : id;
    this.setData({ activeTagId: nextId });
    void this.loadList(true);
  },

  onToggleFree() {
    this.setData({ freeOnly: !this.data.freeOnly });
    void this.loadList(true);
  },

  onCardSelect(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const id = e.detail?.id;
    if (id) wx.navigateTo({ url: `/pages/party/detail/index?id=${encodeURIComponent(id)}` });
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/party/search/index' });
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/party/publish/index' });
  },

  goJoinList() {
    wx.navigateTo({ url: '/pages/party/join-list/index' });
  },

  goMessages() {
    wx.navigateTo({ url: '/pages/party/messages/index' });
  },

  goBanner() {
    const banner = this.data.banner;
    if (!banner.imageUrl) {
      wx.showToast({ title: '暂无攒局活动海报', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: `/pages/party/banner/index?title=${encodeURIComponent(banner.title)}&url=${encodeURIComponent(banner.imageUrl)}`,
    });
  },
});
