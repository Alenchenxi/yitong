// P24-06 会员开通页（参考逆向 pages/social/member + packagesA/vip）：
// 会员状态/到期日/权益展示/档位选择/立即开通/支付/购买记录；平台主题 token，无新增图片。
import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime, updateCachedUser } from '../../../utils/auth';
import {
  createMemberOrder,
  getMemberPlans,
  getMemberStatus,
  listMemberOrders,
  type MemberBenefitVo,
  type MemberOrderVo,
  type VipPlanVo,
} from '../../../services/member';
import { syncOrderStatus, type VirtualPayParams } from '../../../services/payment';

interface PlanView {
  code: string;
  name: string;
  days: number;
  priceText: string;
  perDayText: string;
  bonusText: string;
  tag: string;
  description: string;
  selected: boolean;
}

interface OrderView {
  orderId: string;
  planName: string;
  amountText: string;
  statusText: string;
  statusClass: string;
  timeText: string;
}

const ORDER_STATUS_TEXT: Record<string, string> = {
  PENDING: '待支付',
  PAID: '已支付',
  REFUNDING: '退款中',
  REFUNDED: '已退款',
  CLOSED: '已关闭',
};

function toPlanView(plan: VipPlanVo, selectedCode: string): PlanView {
  const price = Number(plan.price) || 0;
  const perDay = plan.days > 0 ? (price / plan.days).toFixed(1) : '0';
  return {
    code: plan.code,
    name: plan.name,
    days: plan.days,
    priceText: `¥${plan.price}`,
    perDayText: `约 ¥${perDay}/天`,
    bonusText: plan.bonusBeans > 0 ? `赠 ${plan.bonusBeans} 校园豆` : '',
    tag: plan.tag || '',
    description: plan.description || `开通 ${plan.days} 天会员权益`,
    selected: plan.code === selectedCode,
  };
}

Page({
  data: {
    ...themePageInitData(),
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    loading: true,
    paying: false,
    nickname: '同学',
    avatarUrl: '',
    avatarChar: '我',
    isVip: false,
    vipExpireDate: '',
    daysRemaining: 0,
    expiringSoon: false,
    expired: false,
    renewTip: '',
    plans: [] as PlanView[],
    selectedPlanCode: '',
    selectedPlanName: '',
    selectedPriceText: '',
    benefits: [] as MemberBenefitVo[],
    orders: [] as OrderView[],
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const state = app.getThemeState();
    this.setData({ theme: state.theme, themeColorName: state.themeColorName });
    void this.loadAll();
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    const state = app.getThemeState();
    this.setData({ theme: state.theme, themeColorName: state.themeColorName });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async loadAll() {
    try {
      const [plansResp, status, ordersResp] = await Promise.all([
        getMemberPlans(),
        getMemberStatus(),
        listMemberOrders(1, 10),
      ]);
      const planNameMap: Record<string, string> = {};
      (plansResp.list || []).forEach((p) => {
        planNameMap[p.code] = p.name;
      });
      const selectedCode = this.data.selectedPlanCode
        || (plansResp.list || []).find((p) => p.code === 'VIP_MONTH')?.code
        || (plansResp.list || [])[0]?.code
        || '';
      const plans = (plansResp.list || []).map((p) => toPlanView(p, selectedCode));
      const selected = plans.find((p) => p.code === selectedCode);
      const orders = (ordersResp.list || []).map((o: MemberOrderVo) => {
        const statusText = ORDER_STATUS_TEXT[o.status] || o.status;
        return {
          orderId: o.orderId,
          planName: (o.planCode && planNameMap[o.planCode]) || '会员套餐',
          amountText: `¥${o.amount}`,
          statusText,
          statusClass: o.status === 'PAID' ? 'order-paid' : 'order-other',
          timeText: formatTime(o.createdAt),
        };
      });
      this.setData({
        loading: false,
        nickname: status.nickname || '同学',
        avatarUrl: status.avatarUrl || '',
        avatarChar: (status.nickname || '我').slice(0, 1),
        isVip: status.isVip,
        vipExpireDate: status.vipExpireDate || '',
        daysRemaining: status.daysRemaining,
        expiringSoon: status.expiringSoon,
        expired: status.expired,
        renewTip: status.renewTip,
        benefits: status.benefits || plansResp.benefits || [],
        plans,
        selectedPlanCode: selectedCode,
        selectedPlanName: selected ? `${selected.name} · ${selected.days}天` : '',
        selectedPriceText: selected ? selected.priceText : '',
        orders,
      });
      // 同步登录缓存里的会员标识（个人主页/主题门槛即时生效）
      const app = getApp<AppInstance>();
      updateCachedUser(app, { isVip: status.isVip, vipLevel: status.vipLevel } as never);
    } catch {
      this.setData({ loading: false });
    }
  },

  onSelectPlan(e: WechatMiniprogram.TouchEvent) {
    const code = String((e.currentTarget.dataset as { code?: string }).code ?? '');
    if (!code || code === this.data.selectedPlanCode) return;
    const plans = this.data.plans.map((p) => ({ ...p, selected: p.code === code }));
    const selected = plans.find((p) => p.code === code);
    this.setData({
      plans,
      selectedPlanCode: code,
      selectedPlanName: selected ? `${selected.name} · ${selected.days}天` : '',
      selectedPriceText: selected ? selected.priceText : '',
    });
  },

  requestVirtualPay(params: VirtualPayParams): Promise<void> {
    return new Promise((resolve, reject) => {
      wx.requestVirtualPayment({
        signData: params.signData,
        paySig: params.paySig,
        signature: params.signature,
        mode: params.mode,
        success: () => resolve(),
        fail: (err) => reject(err),
      });
    });
  },

  async onPay() {
    if (this.data.paying || !this.data.selectedPlanCode) return;
    this.setData({ paying: true });
    try {
      const result = await createMemberOrder(this.data.selectedPlanCode);
      if (!result.virtualPayParams) {
        wx.showToast({ title: '开通成功', icon: 'success' });
        await this.loadAll();
        return;
      }
      try {
        await this.requestVirtualPay(result.virtualPayParams);
      } catch {
        try {
          await syncOrderStatus(result.orderId);
        } catch {
          /* 微信取消后可能未返回最终状态，保留订单供重试 */
        }
        wx.showToast({ title: '支付未完成', icon: 'none' });
        return;
      }
      try {
        const synced = await syncOrderStatus(result.orderId);
        if (synced.status === 'PAID') {
          wx.showToast({ title: '开通成功', icon: 'success' });
        } else {
          wx.showToast({ title: synced.message || '支付确认中', icon: 'none' });
        }
      } catch {
        wx.showToast({ title: '支付成功，状态确认中', icon: 'none' });
      }
      await this.loadAll();
    } catch (e) {
      const msg = (e as { message?: string })?.message || '下单失败，请稍后重试';
      wx.showModal({ title: '开通失败', content: msg, showCancel: false, confirmText: '我知道了' });
    } finally {
      this.setData({ paying: false });
    }
  },

  goChatTheme() {
    wx.navigateTo({ url: '/pages/treehole/chat-theme/index' });
  },

  goBottle() {
    wx.navigateTo({ url: '/pages/bottle/home/index' });
  },

  goBack() {
    if (getCurrentPages().length > 1) wx.navigateBack();
  },
});
