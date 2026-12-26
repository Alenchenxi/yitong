import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  formatErrandTime,
  formatMoneyText,
  getErrandWallet,
  listErrandWalletLogs,
  refreshWithdrawErrand,
  retryWithdrawErrand,
  withdrawErrand,
  type ErrandWalletLogVo,
  type ErrandWalletVo,
} from '../../../services/errand';

const FILTER_TABS = [
  { value: '', label: '全部' },
  { value: 'INCOME', label: '收入' },
  { value: 'WITHDRAW', label: '提现' },
  { value: 'REFUND', label: '退款' },
];

const STATUS_TEXT: Record<string, string> = {
  SUCCESS: '成功',
  FAILED: '失败',
  PROCESSING: '处理中',
};

interface LogItem extends ErrandWalletLogVo {
  amountText: string;
  statusText: string;
  timeText: string;
  refreshText: string;
  showRefresh: boolean;
}

interface ConfirmPayload {
  needConfirm?: boolean;
  packageInfo?: string | null;
  mchId?: string | null;
  appId?: string | null;
}

function decorateLog(log: ErrandWalletLogVo): LogItem {
  const abs = formatMoneyText(String(log.amount || '0').replace('-', ''));
  const sign = log.type === 'WITHDRAW' ? '-' : '+';
  const showRefresh = log.type === 'WITHDRAW' && log.status === 'PROCESSING';
  return {
    ...log,
    amountText: `${sign}¥${abs}`,
    statusText: STATUS_TEXT[log.status] || log.status || '',
    timeText: formatErrandTime(log.createdAt),
    showRefresh,
    refreshText: log.needConfirm ? '去确认收款' : '刷新进度',
  };
}

Page({
  data: {
    ...themePageInitData(),
    wallet: { balance: '0.00', totalIncome: '0.00', withdrawMin: '1.00' } as ErrandWalletVo,
    amount: '',
    submitting: false,
    filterTabs: FILTER_TABS,
    activeType: '',
    logs: [] as LogItem[],
    nextCursor: '' as string | null,
    hasMore: false,
    logsLoading: false,
    logsLoadingMore: false,
    logsLoaded: false,
    logsError: false,
    retryingId: '',
    refreshingId: '',
  },

  themeUnsubscribe: null as (() => void) | null,
  logsSeq: 0,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    void this.reload();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onPullDownRefresh() {
    await this.reload();
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.logsLoadingMore) void this.loadLogs(false);
  },

  async reload() {
    await Promise.all([this.loadWallet(), this.loadLogs(true)]);
  },

  async loadWallet() {
    try {
      const wallet = await getErrandWallet();
      this.setData({ wallet });
    } catch {
      /* toast 已由 request 处理 */
    }
  },

  async loadLogs(reset: boolean) {
    const seq = ++this.logsSeq;
    if (reset) this.setData({ logsLoading: true, logsError: false });
    else this.setData({ logsLoadingMore: true });
    try {
      const res = await listErrandWalletLogs({
        cursor: reset ? undefined : (this.data.nextCursor || undefined),
        limit: 20,
        type: this.data.activeType || undefined,
      });
      if (seq !== this.logsSeq) return;
      const items = (res.list || []).map(decorateLog);
      this.setData({
        logs: reset ? items : [...this.data.logs, ...items],
        nextCursor: res.nextCursor,
        hasMore: res.hasMore,
        logsLoaded: true,
      });
    } catch {
      if (seq !== this.logsSeq) return;
      this.setData({ logsError: true, logsLoaded: true });
    } finally {
      if (seq === this.logsSeq) this.setData({ logsLoading: false, logsLoadingMore: false });
    }
  },

  onAmountInput(e: WechatMiniprogram.Input) {
    this.setData({ amount: e.detail.value });
  },

  withdrawAll() {
    const balance = Number(this.data.wallet.balance) || 0;
    if (balance < Number(this.data.wallet.withdrawMin || 1)) {
      wx.showToast({ title: '暂无可提现余额', icon: 'none' });
      return;
    }
    this.setData({ amount: formatMoneyText(this.data.wallet.balance) });
  },

  // 新版商家转账「待用户确认收款」：拉起微信确认页（基础库 >= 3.3.0）
  requestMerchantConfirm(payload: ConfirmPayload): Promise<'success' | 'fail' | 'unavailable' | 'skip'> {
    const { packageInfo, mchId, appId } = payload;
    if (!payload.needConfirm || !packageInfo || !mchId || !appId) return Promise.resolve('skip');
    if (typeof wx.requestMerchantTransfer !== 'function') {
      wx.showToast({ title: '当前微信版本不支持确认收款，请升级微信后重试', icon: 'none' });
      return Promise.resolve('unavailable');
    }
    return new Promise((resolve) => {
      wx.requestMerchantTransfer({
        mchId,
        appId,
        package: packageInfo,
        success: () => resolve('success'),
        fail: () => resolve('fail'),
      });
    });
  },

  // 处理待确认收款结果提示
  async finishConfirm(payload: ConfirmPayload): Promise<void> {
    const result = await this.requestMerchantConfirm(payload);
    if (result === 'success') {
      wx.showToast({ title: '确认成功，到账处理中', icon: 'none' });
    } else if (result === 'fail') {
      wx.showToast({ title: '未确认收款，可稍后在明细中继续确认', icon: 'none' });
    }
  },

  async submitWithdraw() {
    if (this.data.submitting) return;
    const amount = this.data.amount.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
      wx.showToast({ title: '请输入正确的提现金额（最多两位小数）', icon: 'none' });
      return;
    }
    const value = Number(amount);
    const min = Number(this.data.wallet.withdrawMin) || 1;
    const balance = Number(this.data.wallet.balance) || 0;
    if (!Number.isFinite(value) || value < min) {
      wx.showToast({ title: `单笔提现最低 ${min} 元`, icon: 'none' });
      return;
    }
    if (value > balance) {
      wx.showToast({ title: '提现金额超过账户余额', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    try {
      const res = await withdrawErrand(amount);
      this.setData({
        wallet: {
          balance: res.balance,
          totalIncome: res.totalIncome,
          withdrawMin: res.withdrawMin,
        },
        amount: '',
      });
      const status = res.log?.status;
      if (res.needConfirm && res.packageInfo) {
        await this.finishConfirm(res);
      } else if (status === 'SUCCESS') {
        wx.showToast({ title: '提现成功', icon: 'success' });
      } else if (status === 'FAILED') {
        wx.showModal({
          title: '提现失败',
          content: res.log?.detail || '打款失败，可在账户明细中重试',
          showCancel: false,
          confirmText: '知道了',
        });
      } else {
        wx.showToast({ title: '提现处理中，请稍后查看', icon: 'none' });
      }
      await this.loadLogs(true);
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setData({ submitting: false });
    }
  },

  pickType(e: WechatMiniprogram.TouchEvent) {
    const value = (e.currentTarget.dataset.value as string) ?? '';
    if (value === this.data.activeType) return;
    this.setData({ activeType: value, logs: [], logsLoaded: false });
    void this.loadLogs(true);
  },

  async retryLog(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id || this.data.retryingId) return;
    this.setData({ retryingId: id });
    try {
      const res = await retryWithdrawErrand(id);
      if (res.needConfirm && res.packageInfo) {
        await this.finishConfirm(res);
      } else if (res.log?.status === 'SUCCESS') {
        wx.showToast({ title: '提现成功', icon: 'success' });
      } else if (res.log?.status === 'PROCESSING') {
        wx.showToast({ title: '提现处理中，请稍后查看', icon: 'none' });
      } else {
        wx.showToast({ title: '打款仍失败，请稍后再试', icon: 'none' });
      }
      await Promise.all([this.loadWallet(), this.loadLogs(true)]);
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setData({ retryingId: '' });
    }
  },

  // 刷新待处理提现进度；需用户确认时重新拉起确认页
  async refreshLog(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id || this.data.refreshingId) return;
    this.setData({ refreshingId: id });
    try {
      const res = await refreshWithdrawErrand(id);
      if (res.needConfirm && res.packageInfo) {
        await this.finishConfirm(res);
      } else if (res.log?.status === 'SUCCESS') {
        wx.showToast({ title: '提现已到账', icon: 'success' });
      } else if (res.log?.status === 'FAILED') {
        wx.showToast({ title: '打款失败，可点击重试', icon: 'none' });
      } else {
        wx.showToast({ title: '仍在处理中，请稍后再试', icon: 'none' });
      }
      await Promise.all([this.loadWallet(), this.loadLogs(true)]);
    } catch {
      wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' });
    } finally {
      this.setData({ refreshingId: '' });
    }
  },

  onRetryLogs() {
    void this.loadLogs(true);
  },

  goRunner() {
    wx.navigateTo({ url: '/pages/errand/runner/index' });
  },
});
