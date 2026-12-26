import type { AppInstance } from '../../../app';
import { getFaqData, type FaqItem } from '../../../services/faq-data';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

Page({
  data: {
    ...themePageInitData(),
    items: [] as FaqItem[],
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 按角色加载报名相关 FAQ（商家：报名处理规则；用户：兼职报名指南）
    const role = getApp<AppInstance>().globalData.currentRole;
    const { list } = getFaqData(role);
    this.setData({ items: list.filter((f) => f.category === 'apply_rules') });
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },
});
