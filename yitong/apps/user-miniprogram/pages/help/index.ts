import type { AppInstance } from '../../app';
import { getFaqData, type FaqItem, type HelpCategory } from '../../services/faq-data';
import { bindThemePage, themePageInitData } from '../../stores/theme';

interface HelpTab {
  id: string;
  title: string;
  items: FaqItem[];
}

Page({
  data: {
    ...themePageInitData(),
    keyword: '',
    categories: [] as HelpCategory[],
    tabs: [] as HelpTab[],
    active: 0,
    faqList: [] as FaqItem[],
    searchResults: [] as FaqItem[],
    searching: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 按角色加载帮助内容：商家看商家向，用户看用户向
    const role = getApp<AppInstance>().globalData.currentRole;
    const { list, categories } = getFaqData(role);
    const tabs: HelpTab[] = categories.map((c) => ({
      id: c.id,
      title: c.title,
      items: list.filter((f) => f.category === c.id),
    }));
    this.setData({ faqList: list, categories, tabs });
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  changePage(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (Number.isNaN(index) || index === this.data.active) return;
    this.setData({ active: index });
  },

  onSwipePage(e: WechatMiniprogram.SwiperChange) {
    const current = e.detail.current;
    if (current !== this.data.active) this.setData({ active: current });
  },

  onInput(e: WechatMiniprogram.Input) {
    const keyword = e.detail.value.trim();
    this.setData({ keyword, searching: keyword.length > 0 });
    if (keyword) {
      const lower = keyword.toLowerCase();
      this.setData({
        searchResults: this.data.faqList.filter(
          (f) => f.q.toLowerCase().includes(lower) || f.a.toLowerCase().includes(lower),
        ),
      });
    } else {
      this.setData({ searchResults: [] });
    }
  },

  clearInput() {
    this.setData({ keyword: '', searching: false, searchResults: [] });
  },

  tapResult(e: WechatMiniprogram.TouchEvent) {
    // 搜索结果点击：清空搜索并切到对应分类 tab
    const id = e.currentTarget.dataset.id as string;
    const item = this.data.faqList.find((f) => f.id === id);
    if (!item) return;
    const tabIndex = this.data.tabs.findIndex((t) => t.id === item.category);
    this.setData({
      keyword: '',
      searching: false,
      searchResults: [],
      active: tabIndex >= 0 ? tabIndex : this.data.active,
    });
  },
});
