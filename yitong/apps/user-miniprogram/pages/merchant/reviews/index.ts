import type { AppInstance } from '../../../app';
import { getMerchantReviews, type MerchantReviewVo } from '../../../services/merchant';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

Page({
  data: { ...themePageInitData(), reviews: [] as Array<MerchantReviewVo & { stars: string }>, loading: false },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.load();
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    this.setData({ loading: true });
    try {
      const reviews = await getMerchantReviews();
      this.setData({ reviews: reviews.map((r) => ({ ...r, stars: '★'.repeat(r.rating) })) });
    } catch {} finally { this.setData({ loading: false }); }
  },
});
