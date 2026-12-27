import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  getPartyMeta,
  listParties,
  type PartyCardVo,
  type PartyTagVo,
} from '../../../services/party';
import { genderToPartyCode } from '../../../utils/party';

const PAGE_SIZE = 20;

Page({
  data: {
    ...themePageInitData(),
    inputValue: '',
    keyword: '',
    tags: [] as PartyTagVo[],
    activeTagId: -1,
    freeOnly: false,
    list: [] as PartyCardVo[],
    page: 1,
    hasMore: false,
    loading: false,
    searched: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  requestSeq: 0,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    void this.loadTags();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onShow() {
    getApp<AppInstance>().syncThemeChrome();
  },

  async loadTags() {
    try {
      const meta = await getPartyMeta();
      const tags: PartyTagVo[] = [
        { id: -1, name: '热门', color: '#F9C801', badge: '热', count: 0 },
        ...meta.tags,
      ];
      this.setData({ tags });
    } catch {
      /* toast */
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ inputValue: e.detail.value });
  },

  onClear() {
    this.setData({ inputValue: '', keyword: '' });
  },

  onConfirm(e: WechatMiniprogram.Input) {
    const keyword = (e.detail.value || '').trim();
    if (!keyword) {
      wx.showToast({ title: '请输入关键字', icon: 'none' });
      return;
    }
    this.setData({ keyword, inputValue: keyword, page: 1 });
    void this.loadList(true);
  },

  onTagTap(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id ?? -1);
    if (id === this.data.activeTagId && this.data.searched) return;
    this.setData({ activeTagId: id });
    void this.loadList(true);
  },

  onToggleFree() {
    this.setData({ freeOnly: !this.data.freeOnly });
    void this.loadList(true);
  },

  // P29 scroll-view 触底加载
  onScrollLower() {
    if (this.data.hasMore && !this.data.loading) void this.loadList(false);
  },

  async loadList(reset: boolean) {
    const seq = ++this.requestSeq;
    const nextPage = reset ? 1 : this.data.page + 1;
    this.setData({ loading: true });
    try {
      const app = getApp<AppInstance>();
      const res = await listParties({
        keyword: this.data.keyword || undefined,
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
        searched: true,
      });
    } catch {
      /* toast */
    } finally {
      if (seq === this.requestSeq) this.setData({ loading: false });
    }
  },

  onCardSelect(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const id = e.detail?.id;
    if (id) wx.navigateTo({ url: `/pages/party/detail/index?id=${encodeURIComponent(id)}` });
  },

  onHostTap(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const id = e.detail?.id;
    if (id) {
      wx.navigateTo({
        url: `/pages/party/detail/index?id=${encodeURIComponent(id)}&hostCard=1`,
      });
    }
  },
});
