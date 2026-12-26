import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  applyErrandRunner,
  formatErrandTime,
  getRunnerAgreement,
  getRunnerMe,
  toggleErrandRunner,
  type ErrandRunnerAgreementVo,
  type ErrandRunnerVo,
} from '../../../services/errand';

const PHONE_RE = /^1\d{10}$/;

function statusTextOf(runner: ErrandRunnerVo | null): string {
  if (!runner || !runner.hasApplied) return '未入驻';
  if (runner.status === 'DISABLED') return '接单资格已停用';
  if (runner.status === 'PENDING') return '申请审核中';
  if (runner.status === 'REJECTED') return '申请未通过';
  if (runner.status === 'APPROVED') return runner.enabled ? '接单中' : '已暂停接单';
  return '未入驻';
}

Page({
  data: {
    ...themePageInitData(),
    agreement: null as ErrandRunnerAgreementVo | null,
    runner: null as ErrandRunnerVo | null,
    loading: true,
    error: false,
    showForm: true,
    agreementExpanded: true,
    realName: '',
    phone: '',
    studentNo: '',
    agreed: false,
    submitting: false,
    toggling: false,
    statusText: '未入驻',
    agreedAtText: '',
    canToggle: false,
    isDisabled: false,
    footerText: '提交申请',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    void this.load();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    this.setData({ error: false });
    try {
      const [agreement, runner] = await Promise.all([getRunnerAgreement(), getRunnerMe()]);
      this.applyState(agreement, runner);
    } catch {
      this.setData({ error: true, loading: false });
    }
  },

  applyState(agreement: ErrandRunnerAgreementVo, runner: ErrandRunnerVo) {
    const showForm = !runner.hasApplied || runner.agreementOutdated;
    const canToggle = runner.status === 'APPROVED' && !runner.agreementOutdated;
    let footerText = '提交申请';
    if (!showForm) {
      if (canToggle) footerText = '查看我的接单';
      else footerText = '返回任务大厅';
    }
    this.setData({
      agreement,
      runner,
      loading: false,
      showForm,
      agreementExpanded: showForm,
      realName: this.data.realName || runner.realName || '',
      phone: this.data.phone || runner.phone || '',
      studentNo: this.data.studentNo || runner.studentNo || '',
      statusText: statusTextOf(runner),
      agreedAtText: formatErrandTime(runner.agreedAt),
      canToggle,
      isDisabled: runner.status === 'DISABLED',
      footerText,
    });
  },

  onFieldInput(e: WechatMiniprogram.Input) {
    const key = e.currentTarget.dataset.key as string;
    this.setData({ [key]: e.detail.value });
  },

  toggleAgreed() {
    this.setData({ agreed: !this.data.agreed });
  },

  toggleAgreement() {
    this.setData({ agreementExpanded: !this.data.agreementExpanded });
  },

  async submitApply() {
    if (this.data.submitting) return;
    const agreement = this.data.agreement;
    const realName = this.data.realName.trim();
    const phone = this.data.phone.trim();
    const studentNo = this.data.studentNo.trim();
    if (!realName) {
      wx.showToast({ title: '请填写真实姓名', icon: 'none' });
      return;
    }
    if (!PHONE_RE.test(phone)) {
      wx.showToast({ title: '请填写正确的手机号', icon: 'none' });
      return;
    }
    if (studentNo.length > 30) {
      wx.showToast({ title: '学号最多 30 位', icon: 'none' });
      return;
    }
    if (!agreement) {
      wx.showToast({ title: '协议加载中，请稍后重试', icon: 'none' });
      return;
    }
    if (!this.data.agreed) {
      wx.showToast({ title: '请先阅读并同意服务协议', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    try {
      const runner = await applyErrandRunner({
        realName,
        phone,
        studentNo: studentNo || undefined,
        agreementVersion: agreement.version,
      });
      wx.showToast({ title: '入驻成功', icon: 'success' });
      this.applyState(agreement, runner);
      if (runner.status === 'DISABLED') {
        wx.showModal({
          title: '接单资格已停用',
          content: '你的接单资格已被平台停用，申请资料已更新，请联系平台管理员恢复。',
          showCancel: false,
          confirmText: '知道了',
        });
      }
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setData({ submitting: false });
    }
  },

  async onToggleSwitch() {
    if (this.data.toggling) return;
    const runner = this.data.runner;
    if (!runner || !this.data.canToggle) return;
    const target = !runner.enabled;
    this.setData({ toggling: true });
    try {
      const updated = await toggleErrandRunner(target);
      const agreement = this.data.agreement;
      if (agreement) this.applyState(agreement, updated);
      else this.setData({ runner: updated, statusText: statusTextOf(updated) });
      wx.showToast({ title: target ? '已开启接单' : '已暂停接单', icon: 'none' });
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setData({ toggling: false });
    }
  },

  onFooterTap() {
    if (this.data.showForm) {
      void this.submitApply();
      return;
    }
    if (this.data.canToggle) {
      wx.redirectTo({ url: '/pages/errand/mine/index?identity=taker' });
      return;
    }
    wx.redirectTo({ url: '/pages/errand/home/index' });
  },

  goWallet() {
    wx.navigateTo({ url: '/pages/errand/wallet/index' });
  },

  goMyOrders() {
    wx.navigateTo({ url: '/pages/errand/mine/index?identity=taker' });
  },

  goAddress() {
    wx.navigateTo({ url: '/pages/errand/address/index' });
  },
});
