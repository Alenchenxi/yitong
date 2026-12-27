import type { AppInstance } from '../../app';
import { syncCustomTabBar } from '../../utils/custom-tabbar';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import {
  getPartyBanner,
  getPartyMeta,
  getPartyStats,
  listParties,
  listPartyMessages,
  type PartyBannerVo,
  type PartyCardVo,
  type PartyChatsForm,
  type PartyTagVo,
} from '../../services/party';
import { genderToPartyCode } from '../../utils/party';
import { getNavigationLayout } from '../../utils/navigation';

const PAGE_SIZE = 20;
const FLIP_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function toDigits(count: number): number[] {
  return String(Math.max(0, Math.floor(count || 0)))
    .split('')
    .map((d) => Number(d));
}

function toBadgeText(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

Page({
  data: {
    ...themePageInitData(),
    banner: { title: '', imageUrl: '', detailUrl: '' } as PartyBannerVo,
    gatheredCount: 0,
    gatheredDigits: [0] as number[],
    flipDigits: FLIP_DIGITS,
    msgUnread: 0,
    msgUnreadText: '',
    msgForm: 'NUM' as PartyChatsForm,
    msgHasDot: false,
    navTop: 0,
    navHeight: 44,
    tags: [] as PartyTagVo[],
    activeTagId: -1,
    freeOnly: false,
    list: [] as PartyCardVo[],
    loading: false,
    loadingMore: false,
    page: 1,
    hasMore: false,
    loaded: false,
    refreshing: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  requestSeq: 0,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    const layout = getNavigationLayout();
    this.setData({ navTop: layout.navTop, navHeight: layout.navHeight });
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

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.reloadAll();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // P29 scroll-view 触底加载
  onScrollLower() {
    if (this.data.hasMore && !this.data.loadingMore) void this.loadList(false);
  },

  async reloadAll() {
    await Promise.all([this.loadMeta(), this.loadList(true), this.loadMsgUnread()]);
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
        gatheredDigits: toDigits(stats.gatheredCount),
      });
    } catch {
      /* toast 由 request 处理 */
    }
  },

  async loadMsgUnread() {
    try {
      const res = await listPartyMessages();
      const form: PartyChatsForm = res.chatForm === 'DOT' || res.chatForm === 'NONE' ? res.chatForm : 'NUM';
      const count = res.list.reduce((sum, item) => sum + (item.unreadCount || 0), 0);
      // P24-07b 按用户级提示方式：DOT 红点 / NUM 数字 / NONE 不提示
      this.setData({
        msgForm: form,
        msgUnread: form === 'NUM' ? count : 0,
        msgUnreadText: form === 'NUM' ? toBadgeText(count) : '',
        msgHasDot: form === 'DOT' && count > 0,
      });
    } catch {
      /* 角标失败不阻断首页 */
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

  // 局长名点击：跳详情并自动打开局长卡（详情页按 hostCard=1 处理）
  onHostTap(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const id = e.detail?.id;
    if (id) {
      wx.navigateTo({
        url: `/pages/party/detail/index?id=${encodeURIComponent(id)}&hostCard=1`,
      });
    }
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
