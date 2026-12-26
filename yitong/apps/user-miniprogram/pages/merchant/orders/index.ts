import type { AppInstance } from '../../../app';
import { getMerchantOrders, type MerchantOrderVo } from '../../../services/merchant';
import { syncOrderStatus } from '../../../services/payment';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

const STATUS_TEXT: Record<string, string> = {
  PENDING: '待支付', PAID: '已支付', REFUNDING: '退款中', REFUNDED: '已退款', CLOSED: '已关闭',
};

type OrderRow = MerchantOrderVo & { statusText: string };

Page({
  data: { ...themePageInitData(), orders: [] as OrderRow[], loading: false },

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
      const orders = await getMerchantOrders();
      this.setData({ orders: orders.map(o => ({ ...o, statusText: STATUS_TEXT[o.status] ?? o.status })) });
    } catch {} finally { this.setData({ loading: false }); }
  },

  // M6-05 兜底刷新：按微信真实状态对账本地
  async onSync(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.showLoading({ title: '刷新中…' });
    try {
      const res = await syncOrderStatus(id);
      wx.hideLoading();
      wx.showToast({ title: res.message || '已刷新', icon: 'none' });
      this.load();
    } catch {
      wx.hideLoading();
      wx.showToast({ title: '刷新失败', icon: 'none' });
    }
  },
});
