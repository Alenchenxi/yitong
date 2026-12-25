import type { AppInstance } from '../../app';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import {
  getJobPublishPricing,
  publishJob,
  syncOrderStatus,
  type PublishOrderVo,
  type VirtualPayParams,
  type JobPublishPriceVo,
} from '../../services/payment';

Page({
  data: {
    ...themePageInitData(),
    jobPostId: '',
    selectedDuration: 'D30' as 'D30' | 'D90',
    price: { D30: 0, D90: 0 } as Record<'D30' | 'D90', number>,
    perDayPrice: { D30: '0.00', D90: '0.00' } as Record<'D30' | 'D90', string>,
    currentPrice: '',
    noticeOpen: false,
    paying: false,
    result: null as PublishOrderVo | null,
    failed: false,
    message: '',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { jobPostId?: string; duration?: string }) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const duration = (options.duration as 'D30' | 'D90') ?? 'D30';
    this.setData({
      jobPostId: options.jobPostId ?? '',
      selectedDuration: duration,
    });
    this.loadPrice();
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  // 抓两档价格(按当前 PricingConfig 真值填充,失败用 0 占位)
  async loadPrice() {
    try {
      const list: JobPublishPriceVo[] = await getJobPublishPricing();
      const out = { D30: 0, D90: 0 } as Record<'D30' | 'D90', number>;
      list.forEach((p) => {
        if (p && (p.duration === 'D30' || p.duration === 'D90'))
          out[p.duration] = Number(p.price) || 0;
      });
      const perDay = {
        D30: out.D30 > 0 ? (out.D30 / 30).toFixed(2) : '0.00',
        D90: out.D90 > 0 ? (out.D90 / 90).toFixed(2) : '0.00',
      } as Record<'D30' | 'D90', string>;
      this.setData({
        price: out,
        perDayPrice: perDay,
        currentPrice: String(out[this.data.selectedDuration]),
      });
    } catch {
      /* 价格预览失败不阻塞支付 */
    }
  },

  // 切换套餐档(月卡 30 / 季卡 90)
  onPickDuration(e: WechatMiniprogram.TouchEvent) {
    const d = e.currentTarget.dataset.d as 'D30' | 'D90';
    this.setData({
      selectedDuration: d,
      currentPrice: String(this.data.price[d]),
    });
  },

  // 切换购买须知折叠
  toggleNotice() {
    this.setData({ noticeOpen: !this.data.noticeOpen });
  },

  // 立即支付
  async onPay() {
    if (this.data.paying || !this.data.jobPostId) return;
    this.setData({ paying: true, failed: false, message: '' });
    try {
      const result = await publishJob({
        jobPostId: this.data.jobPostId,
        duration: this.data.selectedDuration,
      });
      // dev mock:直接完成,无 virtualPayParams
      if (!result.virtualPayParams) {
        this.setData({ result });
        wx.showToast({ title: '支付成功', icon: 'success' });
        setTimeout(() => wx.reLaunch({ url: '/pages/merchant/index?tab=jobs' }), 1200);
        return;
      }
      // 生产:拉起微信虚拟支付(道具直购,仅真机支持)
      this.setData({ result });
      try {
        await this.requestVirtualPay(result.virtualPayParams);
      } catch {
        let message = '支付未完成,可稍后在订单页刷新状态';
        try {
          const synced = await syncOrderStatus(result.orderId);
          message = synced.message || message;
          this.setData({
            result: {
              ...result,
              status: synced.status,
              jobPostStatus: synced.status === 'PAID' ? 'PUBLISHED' : result.jobPostStatus,
            },
          });
        } catch {
          // 微信取消后可能暂未返回最终状态，保留订单供后续重试复用。
        }
        this.setData({ failed: true, message });
        wx.showToast({ title: '支付未完成', icon: 'none' });
        return;
      }
      // 支付成功后调 sync 兜底
      try {
        const synced = await syncOrderStatus(result.orderId);
        this.setData({
          result: {
            ...result,
            status: synced.status,
            jobPostStatus: synced.status === 'PAID' ? 'PUBLISHED' : result.jobPostStatus,
          },
          message: synced.message,
        });
        if (synced.status === 'PAID') {
          wx.showToast({ title: '支付成功', icon: 'success' });
          setTimeout(() => wx.reLaunch({ url: '/pages/merchant/index?tab=jobs' }), 1200);
        } else {
          wx.showToast({ title: synced.message || '支付确认中', icon: 'none' });
        }
      } catch {
        this.setData({ message: '支付成功,状态确认中' });
        wx.showToast({ title: '支付成功,状态确认中', icon: 'none' });
      }
    } catch (e) {
      const msg = (e as { message?: string })?.message || '提交失败';
      wx.showModal({ title: '支付失败', content: msg, showCancel: false, confirmText: '我知道了' });
    } finally {
      this.setData({ paying: false });
    }
  },

  // 兼容旧模板引用 pay()
  pay() {
    return this.onPay();
  },

  // 虚拟支付拉起：三要素原样透传（signData 禁止重新序列化），发货确认由后端消息推送或下方 sync 兜底
  requestVirtualPay(params: VirtualPayParams): Promise<void> {
    return new Promise((resolve, reject) => {
      wx.requestVirtualPayment({
        signData: params.signData,
        paySig: params.paySig,
        signature: params.signature,
        mode: params.mode,
        success: () => resolve(),
        fail: (e) => reject(e),
      });
    });
  },

  goOrders() {
    wx.navigateTo({ url: '/pages/merchant/orders/index' });
  },

  goBack() {
    wx.navigateBack();
  },
});
