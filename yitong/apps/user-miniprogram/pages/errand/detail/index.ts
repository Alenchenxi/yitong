import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  cancelErrandOrder,
  closeErrandOrder,
  confirmErrandOrder,
  deliverErrandOrder,
  errCode,
  errMsg,
  ERRAND_AGREEMENT_SECTIONS,
  ERRAND_AGREEMENT_TITLE,
  formatErrandTime,
  getErrandContact,
  getErrandOrder,
  payErrandOrder,
  pickUpErrandOrder,
  syncErrandPayment,
  takeErrandOrder,
  uploadErrandImage,
  type ErrandAddressSnapshot,
  type ErrandOrderVo,
  type ErrandPriceItem,
  type ErrandWxPayParams,
} from '../../../services/errand';

const CARGO_TYPE_TEXT: Record<string, string> = {
  express: '快递',
  takeout: '外卖',
  other: '其他',
};

// P26-W3 服务协议入口：静态说明（对齐实际下单/接单/取货/确认/退款流程，不造假外部协议页）
// P30 文案统一收敛到 services/errand.ts，与「我的跑腿」页共用

function genderText(gender: number | undefined): string {
  if (gender === 1) return '男';
  if (gender === 2) return '女';
  return '不限';
}

function cargoCountText(cargo: ErrandOrderVo['cargo']): string {
  if (!cargo) return '';
  if (cargo.type === 'express') {
    const small = cargo.express?.small?.count ?? 0;
    const medium = cargo.express?.medium?.count ?? 0;
    const large = cargo.express?.large?.count ?? 0;
    const total = small + medium + large;
    const parts: string[] = [];
    if (small) parts.push(`小件×${small}`);
    if (medium) parts.push(`中件×${medium}`);
    if (large) parts.push(`大件×${large}`);
    return parts.length ? `共${total}件（${parts.join(' ')}）` : '';
  }
  if (cargo.type === 'takeout') {
    return `共${cargo.takeout?.count ?? 0}份`;
  }
  return '';
}

function formatAddress(addr: ErrandAddressSnapshot | null, full: boolean): string {
  if (!addr) return '';
  if (!full) return addr.addressName || '';
  const parts = [addr.addressName, addr.address, addr.detail].filter((p) => !!p);
  return parts.join(' ') || '地址待补充';
}

function formatContact(addr: ErrandAddressSnapshot | null): string {
  if (!addr) return '';
  const parts: string[] = [];
  if (addr.username) parts.push(addr.username);
  if (addr.gender) parts.push(genderText(addr.gender));
  if (addr.phone) parts.push(addr.phone);
  return parts.join(' · ');
}

Page({
  data: {
    ...themePageInitData(),
    order: null as ErrandOrderVo | null,
    loading: true,
    error: false,
    actionLoading: false,
    startText: '',
    endText: '',
    startContactText: '',
    endContactText: '',
    startPhone: '',
    endPhone: '',
    cargoTypeText: '',
    cargoCountText: '',
    genderText: '不限',
    upstairsText: '',
    elevatorText: '',
    floorsText: '',
    priceList: [] as ErrandPriceItem[],
    platformFeeText: '',
    agreementExpanded: false,
    agreementTitle: ERRAND_AGREEMENT_TITLE,
    agreementSections: ERRAND_AGREEMENT_SECTIONS,
    amountText: '0.00',
    expireText: '',
    timeCreated: '',
    timePaid: '',
    timeTaken: '',
    timePickUp: '',
    timeDelivery: '',
    timeFinish: '',
    timeCancel: '',
    privateContent: '',
    privateImages: [] as string[],
    hasPrivateInfo: false,
    canShowTaken: false,
    showClose: false,
    closeReason: '',
    closeImage: '',
    closeSubmitting: false,
    closeUploading: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  orderId: '',
  requestSeq: 0,

  onLoad(options: { id?: string }) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.orderId = options.id ? decodeURIComponent(options.id) : '';
    if (!this.orderId) {
      this.setData({ loading: false, error: true });
      return;
    }
    void this.reload();
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async reload() {
    if (!this.orderId) return;
    const seq = ++this.requestSeq;
    this.setData({ error: false });
    try {
      const order = await getErrandOrder(this.orderId);
      if (seq !== this.requestSeq) return;
      this.applyOrder(order);
    } catch {
      if (seq !== this.requestSeq) return;
      this.setData({ error: true });
    } finally {
      if (seq === this.requestSeq) this.setData({ loading: false });
    }
  },

  applyOrder(order: ErrandOrderVo) {
    const req = order.deliveryRequirement || {};
    const cargo = order.cargo;
    const related = order.isRelated;
    const privateInfo = order.privateInfo;
    const images = privateInfo?.images || [];
    const content = privateInfo?.content || '';
    const hasExpire = order.expireAt && order.state === 'WAITING_TAKE';
    const feeRate = order.pricing?.platformFeeRate;
    const platformFeeText = typeof feeRate === 'number' && Number.isFinite(feeRate) && feeRate > 0
      ? `${Math.round(feeRate * 1000) / 10}%`
      : '';
    this.setData({
      order,
      loading: false,
      startText: formatAddress(order.startPoint, related),
      endText: formatAddress(order.endPoint, related),
      startContactText: related ? formatContact(order.startPoint) : '',
      endContactText: related ? formatContact(order.endPoint) : '',
      startPhone: order.contactAvailable ? (order.startPoint?.phone || '') : '',
      endPhone: order.contactAvailable ? (order.endPoint?.phone || '') : '',
      cargoTypeText: cargo ? (CARGO_TYPE_TEXT[cargo.type] || cargo.type) : '',
      cargoCountText: cargoCountText(cargo),
      genderText: genderText(req.gender),
      upstairsText: req.upstairs === 1 ? '需要上楼' : '无需上楼',
      elevatorText: req.elevator === 0 ? '无电梯' : '有电梯',
      floorsText: req.floors || '',
      priceList: order.pricing?.priceList || [],
      platformFeeText,
      amountText: order.amount || '0.00',
      expireText: hasExpire ? `${formatErrandTime(order.expireAt)} 前未接单自动退款` : '',
      timeCreated: formatErrandTime(order.createdAt),
      timePaid: formatErrandTime(order.paidAt),
      timeTaken: formatErrandTime(order.takenAt),
      timePickUp: formatErrandTime(order.pickUpTime),
      timeDelivery: formatErrandTime(order.deliveryTime),
      timeFinish: formatErrandTime(order.finishTime),
      timeCancel: formatErrandTime(order.cancelTime),
      privateContent: content,
      privateImages: images,
      hasPrivateInfo: !!content || images.length > 0,
      canShowTaken: !order.isAuthor && !order.runner && order.state !== 'WAITING_TAKE' && order.state !== 'PENDING_PAY',
    });
  },

  setActionLoading(loading: boolean) {
    this.setData({ actionLoading: loading });
  },

  requestWxPay(params: ErrandWxPayParams): Promise<void> {
    return new Promise((resolve, reject) => {
      wx.requestPayment({
        timeStamp: params.timeStamp,
        nonceStr: params.nonceStr,
        package: params.package,
        signType: params.signType,
        paySign: params.paySign,
        success: () => resolve(),
        fail: (e) => reject(e),
      });
    });
  },

  // 真实支付成功后调 sync 对账（最多 2 次，避免弱网长时间阻塞）；返回最终支付单状态
  async syncPaidOrder(paymentOrderId: string): Promise<string> {
    if (!paymentOrderId) return '';
    for (let i = 0; i < 2; i += 1) {
      try {
        const synced = await syncErrandPayment(paymentOrderId);
        if (synced.status !== 'PENDING') return synced.status;
      } catch {
        /* 回调可能先到或网络抖动，重试一次 */
      }
      if (i === 0) await new Promise<void>((resolve) => setTimeout(resolve, 600));
    }
    return '';
  },

  // ===== 操作按钮 =====

  async handlePay() {
    if (this.data.actionLoading) return;
    this.setActionLoading(true);
    try {
      const res = await payErrandOrder(this.orderId);
      const wxPayParams = res.payment?.wxPayParams;
      if (wxPayParams) {
        try {
          await this.requestWxPay(wxPayParams);
          const paymentOrderId = res.payment?.paymentOrderId || '';
          const syncedStatus = await this.syncPaidOrder(paymentOrderId);
          if (syncedStatus === 'PAID') {
            wx.showToast({ title: '支付成功', icon: 'success' });
          } else {
            wx.showToast({ title: '支付成功，订单确认中', icon: 'none' });
          }
        } catch {
          wx.showToast({ title: '支付未完成，可稍后重试', icon: 'none' });
        }
      } else {
        wx.showToast({ title: '支付成功', icon: 'success' });
      }
      await this.reload();
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setActionLoading(false);
    }
  },

  handleTake() {
    if (this.data.actionLoading) return;
    wx.showModal({
      title: '确认接单',
      content: '接单后请按时取货并配送，确认接单？',
      confirmText: '确认接单',
      success: (res) => {
        if (res.confirm) void this.doTake();
      },
    });
  },

  async doTake() {
    this.setActionLoading(true);
    try {
      await takeErrandOrder(this.orderId);
      wx.showToast({ title: '接单成功', icon: 'success' });
      await this.reload();
    } catch (e) {
      const code = errCode(e);
      if (code === 73004 || code === 73013 || code === 73014) {
        wx.showModal({
          title: '需要先成为接单员',
          content: errMsg(e, '请先完成跑者入驻并开启接单开关'),
          confirmText: '去入驻',
          success: (res) => {
            if (res.confirm) wx.navigateTo({ url: '/pages/errand/runner/index' });
          },
        });
      }
    } finally {
      this.setActionLoading(false);
    }
  },

  async handlePickUp() {
    await this.submitPhotoAction('pickup');
  },

  async handleDeliver() {
    await this.submitPhotoAction('deliver');
  },

  async submitPhotoAction(kind: 'pickup' | 'deliver') {
    if (this.data.actionLoading) return;
    let localPath = '';
    try {
      const res = await wx.chooseMedia({ count: 1, mediaType: ['image'] });
      localPath = res.tempFiles?.[0]?.tempFilePath || '';
    } catch {
      return;
    }
    if (!localPath) return;
    this.setActionLoading(true);
    try {
      const url = await uploadErrandImage(localPath);
      if (kind === 'pickup') {
        await pickUpErrandOrder(this.orderId, url);
        wx.showToast({ title: '已确认取货', icon: 'success' });
      } else {
        await deliverErrandOrder(this.orderId, url);
        wx.showToast({ title: '已确认送达', icon: 'success' });
      }
      await this.reload();
    } catch {
      /* toast 已由 upload/request 处理 */
    } finally {
      this.setActionLoading(false);
    }
  },

  handleConfirm() {
    if (this.data.actionLoading) return;
    wx.showModal({
      title: '确认完成',
      content: '确认已收到物品？确认后款项将结算给接单员',
      confirmText: '确认完成',
      success: (res) => {
        if (res.confirm) void this.doConfirm();
      },
    });
  },

  async doConfirm() {
    this.setActionLoading(true);
    try {
      await confirmErrandOrder(this.orderId);
      wx.showToast({ title: '订单已完成', icon: 'success' });
      await this.reload();
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setActionLoading(false);
    }
  },

  handleCancel() {
    if (this.data.actionLoading) return;
    wx.showModal({
      title: '取消订单',
      editable: true,
      placeholderText: '填写取消原因（选填）',
      confirmText: '确认取消',
      success: (res) => {
        if (!res.confirm) return;
        const reason = ((res as unknown as { content?: string }).content || '').trim();
        void this.doCancel(reason);
      },
    });
  },

  async doCancel(reason: string) {
    this.setActionLoading(true);
    try {
      await cancelErrandOrder(this.orderId, reason || undefined);
      wx.showToast({ title: '订单已取消', icon: 'success' });
      await this.reload();
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setActionLoading(false);
    }
  },

  openClose() {
    if (this.data.actionLoading) return;
    this.setData({ showClose: true, closeReason: '', closeImage: '', closeSubmitting: false, closeUploading: false });
  },

  closeClosePanel() {
    this.setData({ showClose: false });
  },

  onCloseReasonInput(e: WechatMiniprogram.Input) {
    this.setData({ closeReason: e.detail.value });
  },

  async chooseCloseImage() {
    if (this.data.closeUploading) return;
    let localPath = '';
    try {
      const res = await wx.chooseMedia({ count: 1, mediaType: ['image'] });
      localPath = res.tempFiles?.[0]?.tempFilePath || '';
    } catch {
      return;
    }
    if (!localPath) return;
    this.setData({ closeUploading: true });
    try {
      const url = await uploadErrandImage(localPath);
      this.setData({ closeImage: url });
    } catch {
      /* toast 已由 upload 处理 */
    } finally {
      this.setData({ closeUploading: false });
    }
  },

  removeCloseImage() {
    this.setData({ closeImage: '' });
  },

  async submitClose() {
    if (this.data.closeSubmitting) return;
    const reason = this.data.closeReason.trim();
    if (!reason) {
      wx.showToast({ title: '请填写申请关闭订单原因', icon: 'none' });
      return;
    }
    this.setData({ closeSubmitting: true });
    try {
      await closeErrandOrder(this.orderId, reason, this.data.closeImage || undefined);
      wx.showToast({ title: '已提交，等待平台审核', icon: 'none' });
      this.setData({ showClose: false });
      await this.reload();
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setData({ closeSubmitting: false });
    }
  },

  async handleContact() {
    try {
      const contact = await getErrandContact(this.orderId);
      const roleLabel = contact.role === 'runner' ? '接单员' : '发单人';
      const phone = contact.phone || '';
      const content = `${contact.name || roleLabel}${phone ? `：${phone}` : ''}`;
      wx.showModal({
        title: `联系${roleLabel}`,
        content,
        showCancel: !!phone,
        confirmText: phone ? '复制号码' : '知道了',
        success: (res) => {
          if (res.confirm && phone) {
            wx.setClipboardData({ data: phone });
          }
        },
      });
    } catch {
      /* toast 已由 request 处理 */
    }
  },

  callAddressPhone(e: WechatMiniprogram.TouchEvent) {
    const phone = e.currentTarget.dataset.phone as string;
    if (!phone) return;
    wx.makePhoneCall({ phoneNumber: phone }).catch(() => undefined);
  },

  copyOrderNo() {
    const orderNo = this.data.order?.orderNo;
    if (!orderNo) return;
    wx.setClipboardData({ data: orderNo });
  },

  previewPhoto(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string;
    if (!url) return;
    wx.previewImage({ current: url, urls: [url] });
  },

  toggleAgreement() {
    this.setData({ agreementExpanded: !this.data.agreementExpanded });
  },

  // 联系客服：复用现有意见反馈/客服工单入口（/pages/feedback/index → POST /support/tickets）
  goSupport() {
    wx.navigateTo({ url: '/pages/feedback/index' });
  },
});
