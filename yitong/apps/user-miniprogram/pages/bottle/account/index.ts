import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../utils/social-module';
import {
  claimBottleTask,
  createBottleRechargeOrder,
  getBottleAccount,
  mockPayBottleOrder,
  syncBottleOrder,
  type BottleAgreementVo,
  type BottleCustomerServiceVo,
  type BottlePackageVo,
  type BottleRechargeOrderResp,
  type BottleTaskVo,
  type BottleWalletLogVo,
  type BottleWalletVo,
} from '../../../services/bottle';
import type { VirtualPayParams } from '../../../services/payment';

interface PackageView extends BottlePackageVo {
  priceText: string;
  kindText: string;
  desc: string;
  selected: boolean;
}

interface TaskView extends BottleTaskVo {
  rewardText: string;
  periodText: string;
  statusText: string;
}

interface HistoryView extends BottleWalletLogVo {
  title: string;
  deltaText: string;
  assetText: string;
  timeText: string;
}

function detectIos(): boolean {
  try {
    const platform = wx.getDeviceInfo ? wx.getDeviceInfo().platform : wx.getSystemInfoSync().platform;
    return (platform || '').toLowerCase() === 'ios';
  } catch {
    return false;
  }
}

function packageDesc(pkg: BottlePackageVo): string {
  const parts: string[] = [];
  if (pkg.beans > 0) parts.push(`永久豆 ${pkg.beans}`);
  if (pkg.bonusBeans > 0) parts.push(`赠送 ${pkg.bonusBeans}`);
  if (pkg.tempBeans > 0) parts.push(`临时豆 ${pkg.tempBeans}（次日 4 点过期）`);
  if (pkg.flyCards > 0) parts.push(`飞行卡 ${pkg.flyCards} 张`);
  if (pkg.vipDays > 0) parts.push(`会员 ${pkg.vipDays} 天`);
  return parts.length > 0 ? parts.join(' · ') : '校园豆套餐';
}

function packageKindText(kind: string): string {
  if (kind === 'FLY_CARD') return '飞行卡';
  if (kind === 'VIP') return '会员';
  return '校园豆';
}

function toPackageView(pkg: BottlePackageVo, selectedCode: string): PackageView {
  return {
    ...pkg,
    priceText: `¥${pkg.price}`,
    kindText: packageKindText(pkg.kind),
    desc: packageDesc(pkg),
    selected: pkg.code === selectedCode,
  };
}

function toTaskView(task: BottleTaskVo): TaskView {
  return {
    ...task,
    rewardText: `+${task.rewardBeans} 豆`,
    periodText: task.period === 'daily' ? '每日' : '一次性',
    statusText: task.claimed ? '已领取' : task.done ? '可领取' : '未完成',
  };
}

function toHistoryView(log: BottleWalletLogVo): HistoryView {
  const assetText = log.asset === 'FLY_CARD' ? '飞行卡' : '校园豆';
  return {
    ...log,
    title: log.remark || '充值到账',
    deltaText: `${log.delta > 0 ? '+' : ''}${log.delta} ${assetText}`,
    assetText,
    timeText: formatTime(log.createdAt),
  };
}

Page({
  data: {
    ...themePageInitData(),
    loading: true,
    loaded: false,
    isIos: false,
    wallet: null as BottleWalletVo | null,
    tempExpireText: '',
    isVip: false,
    vipLevel: 0,
    vipText: '',
    packages: [] as PackageView[],
    selectedCode: '',
    tasks: [] as TaskView[],
    history: [] as HistoryView[],
    historyTotal: 0,
    customerService: null as BottleCustomerServiceVo | null,
    agreement: null as BottleAgreementVo | null,
    paying: false,
    claimingCode: '',
    payTip: '',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    this.setData({ isIos: detectIos() });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await requireSocialModuleVisibility())) return;
    await this.loadAccount();
  },

  applyAccount(resp: Awaited<ReturnType<typeof getBottleAccount>>) {
    const selectedCode = this.data.selectedCode || resp.packages[0]?.code || '';
    const tempExpireAt = resp.wallet.tempExpireAt;
    const tempExpireText =
      resp.wallet.beanTemp > 0 && tempExpireAt
        ? `临时豆 ${resp.wallet.beanTemp} 将于 ${formatTime(tempExpireAt)} 过期`
        : '';
    const vipText =
      resp.isVip && resp.vipExpireAt
        ? `会员有效期至 ${formatTime(resp.vipExpireAt)}`
        : '当前未开通会员';
    this.setData({
      wallet: resp.wallet,
      tempExpireText,
      isVip: !!resp.isVip,
      vipLevel: resp.vipLevel || 0,
      vipText,
      packages: (resp.packages || []).map((pkg) => toPackageView(pkg, selectedCode)),
      selectedCode,
      tasks: (resp.tasks || []).map(toTaskView),
      history: (resp.rechargeHistory.list || []).map(toHistoryView),
      historyTotal: resp.rechargeHistory.list ? resp.rechargeHistory.list.length : 0,
      customerService: resp.customerService,
      agreement: resp.agreement,
      loading: false,
      loaded: true,
      payTip: this.data.isIos ? 'iOS 端暂不支持虚拟充值，请使用安卓端充值' : '',
    });
  },

  async loadAccount() {
    try {
      const resp = await getBottleAccount();
      this.applyAccount(resp);
    } catch {
      this.setData({ loading: false, loaded: true });
    }
  },

  selectPackage(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    if (!code) return;
    this.setData({
      selectedCode: code,
      packages: this.data.packages.map((pkg) => ({
        ...pkg,
        selected: pkg.code === code,
      })),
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
        fail: (e) => reject(e),
      });
    });
  },

  async finishOrder(order: BottleRechargeOrderResp) {
    if (order.status === 'PAID') {
      wx.showToast({ title: `${order.packageName} 充值成功`, icon: 'success' });
      await this.loadAccount();
      return;
    }
    if (order.mock) {
      await mockPayBottleOrder(order.orderId).catch(() => undefined);
      wx.showToast({ title: `${order.packageName} 充值成功`, icon: 'success' });
      await this.loadAccount();
      return;
    }
    if (!order.virtualPayParams) {
      wx.showToast({ title: '支付参数缺失，请稍后重试', icon: 'none' });
      return;
    }
    try {
      await this.requestVirtualPay(order.virtualPayParams);
      const synced = await syncBottleOrder(order.orderId).catch(() => null);
      if (synced && synced.status === 'PAID') {
        wx.showToast({ title: '支付成功', icon: 'success' });
      } else {
        wx.showToast({ title: '支付确认中，稍后自动到账', icon: 'none' });
      }
      await this.loadAccount();
    } catch {
      let message = '支付未完成，可稍后重试';
      try {
        const synced = await syncBottleOrder(order.orderId);
        if (synced.message) message = synced.message;
      } catch {
        /* 取消支付保留订单 */
      }
      wx.showToast({ title: message, icon: 'none' });
    }
  },

  async pay() {
    if (this.data.paying) return;
    if (this.data.isIos) {
      wx.showModal({
        title: 'iOS 暂不支持充值',
        content: '受平台规范限制，iOS 端暂不支持虚拟道具充值，请使用安卓端设备完成充值。',
        showCancel: false,
        confirmText: '我知道了',
      });
      return;
    }
    if (!this.data.selectedCode) {
      wx.showToast({ title: '请选择充值套餐', icon: 'none' });
      return;
    }
    this.setData({ paying: true });
    try {
      const order = await createBottleRechargeOrder(this.data.selectedCode);
      await this.finishOrder(order);
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ paying: false });
    }
  },

  async claimTask(e: WechatMiniprogram.TouchEvent) {
    const code = e.currentTarget.dataset.code as string;
    const task = this.data.tasks.find((t) => t.code === code);
    if (!task || !task.claimable || this.data.claimingCode) return;
    this.setData({ claimingCode: code });
    try {
      const resp = await claimBottleTask(code);
      wx.showToast({ title: `已领取 ${resp.rewardBeans} 校园豆`, icon: 'none' });
      await this.loadAccount();
    } catch {
      /* request 已提示 */
    } finally {
      this.setData({ claimingCode: '' });
    }
  },

  copyWechat() {
    const cs = this.data.customerService;
    if (!cs) return;
    wx.setClipboardData({ data: cs.wechat });
  },

  goHistory() {
    wx.navigateTo({ url: '/pages/bottle/recharge-history/index' });
  },

  goFly() {
    wx.navigateTo({ url: '/pages/bottle/fly-group/index' });
  },

  goBeforeMatch() {
    wx.navigateTo({ url: '/pages/bottle/before-match/index' });
  },

  goQiubo() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/index' });
  },
});
