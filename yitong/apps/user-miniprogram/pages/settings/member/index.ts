// P24-06 会员开通页（参考逆向 pages/social/member + packagesA/vip）：
// 会员状态/到期日/权益展示/档位选择/立即开通/支付/购买记录；平台主题 token，无新增图片。
import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  bindSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../utils/social-module';
import { formatTime, updateCachedUser } from '../../../utils/auth';
import {
  createMemberOrder,
  disableMemberAutoRenew,
  enableMemberAutoRenew,
  getMemberAutoRenew,
  getMemberPlans,
  getMemberStatus,
  listMemberOrders,
  type MemberAutoRenewStatusVo,
  type MemberBenefitVo,
  type MemberOrderVo,
  type MemberRenewRecordVo,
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
  autoRenew: boolean;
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

interface RenewRecordView {
  id: string;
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

const RENEW_STATUS_TEXT: Record<string, string> = {
  PENDING: '扣款中',
  SUCCESS: '续费成功',
  FAILED: '扣款失败',
  CANCELLED: '已取消',
  REFUNDED: '已退款',
};

// P26-W3 会员页常见问题（静态说明，仅描述现有会员/自动续费/支付行为，不新增付费权益）
const MEMBER_FAQS: Array<{ question: string; answer: string }> = [
  {
    question: '开通会员后多久生效？',
    answer: '选择套餐并完成支付后立即生效，有效期内可使用页面展示的全部会员权益；续费将在当前到期日基础上顺延。',
  },
  {
    question: '自动续费是怎么扣款的？',
    answer: '开启自动续费后，由微信支付委托代扣在会员到期前自动扣款续费对应套餐；可在本页随时关闭，关闭后当前会员到期不再扣款。',
  },
  {
    question: '关闭自动续费后会员还能用吗？',
    answer: '可以。关闭后已开通的会员权益仍可使用至到期日，到期后不会自动续费扣款。',
  },
  {
    question: '会员开通后可以退款吗？',
    answer: '会员属于虚拟服务，开通后不支持自助退款；如遇支付异常或重复扣款，请通过「我的-意见反馈」联系客服处理。',
  },
  {
    question: 'iOS 用户支付/续费有什么不同？',
    answer: 'iOS 用户的支付与自动续费以微信虚拟支付页及微信支付签约页展示为准，也可在本页查看和关闭自动续费。',
  },
];

interface MemberFaqView {
  question: string;
  answer: string;
  open: boolean;
}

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
    autoRenew: !!plan.autoRenew,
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
    autoRenewEnabled: false,
    autoRenewStatus: 'NONE',
    autoRenewPlanName: '',
    autoRenewAmountText: '',
    autoRenewDaysText: '',
    autoRenewNextDate: '',
    autoRenewFailureText: '',
    autoRenewRetryText: '',
    autoRenewRecords: [] as RenewRecordView[],
    autoRenewBusy: false,
    autoRenewMock: false,
    autoRenewNotice: '开启即同意《自动续费服务协议》，由微信支付委托代扣在会员到期前自动扣款；可随时在本页关闭，关闭后当前会员到期不再续费。',
    autoRenewIosTip: 'iOS 用户自动续费以微信支付签约页展示为准，可随时在本页关闭。',
    isIos: false,
    faqList: [] as MemberFaqView[],
    faqAllExpanded: false,
    benefitsDetailVisible: false,
    socialEnabled: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindSocialModuleVisibility(this, (enabled) => {
      this.setData({ socialEnabled: enabled });
    });
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const state = app.getThemeState();
    let platform = '';
    try {
      platform = wx.getDeviceInfo ? wx.getDeviceInfo().platform : wx.getSystemInfoSync().platform;
    } catch {
      platform = '';
    }
    this.setData({
      theme: state.theme,
      themeColorName: state.themeColorName,
      isIos: platform === 'ios',
      faqList: MEMBER_FAQS.map((faq) => ({ ...faq, open: false })),
    });
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const state = app.getThemeState();
    this.setData({ theme: state.theme, themeColorName: state.themeColorName });
    this.setData({ socialEnabled: await app.getSocialModuleVisibility() });
    // P28：每次 onShow 都重新拉取会员档位/状态，管理端改价后前台实时生效（不缓存价格）
    void this.loadAll();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    unbindSocialModuleVisibility(this);
  },

  async loadAll() {
    try {
      const [plansResp, status, ordersResp, autoResp] = await Promise.all([
        getMemberPlans(),
        getMemberStatus(),
        listMemberOrders(1, 10),
        getMemberAutoRenew().catch(() => null),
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
      const autoRenew = this.buildAutoRenewView(autoResp, planNameMap);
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
        ...autoRenew,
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

  buildAutoRenewView(auto: MemberAutoRenewStatusVo | null, planNameMap: Record<string, string>) {
    if (!auto) {
      return {
        autoRenewEnabled: false,
        autoRenewStatus: 'NONE',
        autoRenewPlanName: '',
        autoRenewAmountText: '',
        autoRenewDaysText: '',
        autoRenewNextDate: '',
        autoRenewFailureText: '',
        autoRenewRetryText: '',
        autoRenewRecords: [] as RenewRecordView[],
        autoRenewMock: false,
      };
    }
    const records = (auto.records || []).map((r: MemberRenewRecordVo) => ({
      id: r.id,
      planName: planNameMap[r.planCode] || '会员续费',
      amountText: `¥${r.amount}`,
      statusText: RENEW_STATUS_TEXT[r.status] || r.status,
      statusClass: r.status === 'SUCCESS' ? 'order-paid' : 'order-other',
      timeText: formatTime(r.chargedAt || r.failedAt || r.scheduledFor || r.createdAt),
    }));
    return {
      autoRenewEnabled: !!auto.enabled,
      autoRenewStatus: auto.status || 'NONE',
      autoRenewPlanName: auto.planName || (auto.planCode ? planNameMap[auto.planCode] || auto.planCode : ''),
      autoRenewAmountText: auto.amount ? `¥${auto.amount}` : '',
      autoRenewDaysText: auto.days ? `${auto.days} 天` : '',
      autoRenewNextDate: auto.nextChargeDate || '',
      autoRenewFailureText: auto.lastFailureReason ? `最近扣款失败：${auto.lastFailureReason}` : '',
      autoRenewRetryText: auto.nextRetryAt ? `将于 ${formatTime(auto.nextRetryAt)} 自动重试` : '',
      autoRenewRecords: records,
      autoRenewMock: !!auto.mockMode,
    };
  },

  onToggleAutoRenew() {
    if (this.data.paying || this.data.autoRenewBusy) return;
    if (this.data.autoRenewEnabled) {
      this.onCloseAutoRenew();
      return;
    }
    const plan = this.data.plans.find((p) => p.code === this.data.selectedPlanCode);
    if (!plan) {
      wx.showToast({ title: '请先选择套餐', icon: 'none' });
      return;
    }
    if (!plan.autoRenew) {
      wx.showModal({
        title: '暂不支持自动续费',
        content: '当前套餐暂不支持自动续费，请选择标有「可自动续费」的月卡/季卡/年卡',
        showCancel: false,
        confirmText: '我知道了',
      });
      return;
    }
    const content = this.data.isVip
      ? `签约微信支付委托代扣后，当前会员将于 ${this.data.vipExpireDate || '到期日'} 到期，届时自动扣款 ${plan.priceText} 续费 ${plan.days} 天；可随时关闭，关闭后到期不再续费。`
      : `签约微信支付委托代扣并立即扣首期 ${plan.priceText} 开通 ${plan.name}（${plan.days} 天），之后到期自动续费；可随时关闭，关闭后到期不再续费。`;
    wx.showModal({
      title: '开启自动续费',
      content,
      confirmText: '同意并开启',
      cancelText: '取消',
      success: (r) => {
        if (r.confirm) void this.doEnableAutoRenew(plan.code);
      },
    });
  },

  async doEnableAutoRenew(planCode: string) {
    if (this.data.autoRenewBusy) return;
    this.setData({ autoRenewBusy: true });
    try {
      const res = await enableMemberAutoRenew(planCode);
      if (res.charged) {
        wx.showToast({ title: '已开通并开启自动续费', icon: 'success' });
      } else if (res.failureReason) {
        wx.showModal({
          title: '已签约，首次扣款失败',
          content: `${res.failureReason}，系统将自动重试，也可手动续费`,
          showCancel: false,
          confirmText: '我知道了',
        });
      } else {
        wx.showToast({ title: '已开启自动续费', icon: 'success' });
      }
      await this.loadAll();
    } catch (e) {
      const msg = (e as { message?: string })?.message || '开启失败，请稍后重试';
      wx.showModal({ title: '开启自动续费失败', content: msg, showCancel: false, confirmText: '我知道了' });
    } finally {
      this.setData({ autoRenewBusy: false });
    }
  },

  onCloseAutoRenew() {
    if (this.data.autoRenewBusy) return;
    wx.showModal({
      title: '关闭自动续费',
      content: '关闭后当前会员到期将不再自动扣款，已开通的会员权益仍可使用至到期日。',
      confirmText: '确认关闭',
      cancelText: '再想想',
      success: (r) => {
        if (r.confirm) void this.doDisableAutoRenew();
      },
    });
  },

  async doDisableAutoRenew() {
    if (this.data.autoRenewBusy) return;
    this.setData({ autoRenewBusy: true });
    try {
      await disableMemberAutoRenew('user_closed');
      wx.showToast({ title: '已关闭自动续费', icon: 'success' });
      await this.loadAll();
    } catch (e) {
      const msg = (e as { message?: string })?.message || '关闭失败，请稍后重试';
      wx.showModal({ title: '关闭自动续费失败', content: msg, showCancel: false, confirmText: '我知道了' });
    } finally {
      this.setData({ autoRenewBusy: false });
    }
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

  // P26-W3 会员页：常见问题折叠 + 权益详情弹层（静态说明，不新增付费权益）
  toggleFaq(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= this.data.faqList.length) return;
    const faqList = this.data.faqList.map((item, i) => (i === index ? { ...item, open: !item.open } : item));
    this.setData({ faqList, faqAllExpanded: faqList.every((item) => item.open) });
  },

  toggleAllFaq() {
    const open = !this.data.faqAllExpanded;
    const faqList = this.data.faqList.map((item) => ({ ...item, open }));
    this.setData({ faqList, faqAllExpanded: open });
  },

  openBenefitsDetail() {
    this.setData({ benefitsDetailVisible: true });
  },

  closeBenefitsDetail() {
    this.setData({ benefitsDetailVisible: false });
  },

  noop() {},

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
