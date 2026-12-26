import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  createErrandOrder,
  quoteErrandPrice,
  syncErrandPayment,
  uploadErrandImage,
  type ErrandAddressVo,
  type ErrandCargoPayload,
  type ErrandCargoType,
  type ErrandCreatePayload,
  type ErrandPriceVo,
  type ErrandQuotePayload,
  type ErrandType,
  type ErrandWxPayParams,
} from '../../../services/errand';

const CARGO_TYPES: Array<{ value: ErrandCargoType; label: string }> = [
  { value: 'express', label: '快递' },
  { value: 'takeout', label: '外卖' },
  { value: 'other', label: '其他' },
];

const GENDER_OPTIONS = [
  { value: 0, label: '不限' },
  { value: 1, label: '男' },
  { value: 2, label: '女' },
];

const UPSTAIRS_OPTIONS = [
  { value: 0, label: '无需上楼' },
  { value: 1, label: '需要上楼' },
];

const ELEVATOR_OPTIONS = [
  { value: 1, label: '有电梯' },
  { value: 0, label: '无电梯' },
];

const EXPIRED_OPTIONS = [
  { value: 1, label: '1 小时未接单自动退款' },
  { value: 2, label: '2 小时未接单自动退款' },
  { value: 4, label: '4 小时未接单自动退款' },
  { value: 8, label: '8 小时未接单自动退款' },
  { value: 12, label: '12 小时未接单自动退款' },
  { value: 24, label: '24 小时未接单自动退款' },
  { value: 48, label: '48 小时未接单自动退款' },
  { value: 72, label: '72 小时未接单自动退款' },
];

const ERRAND_BOUNTY = [
  { value: 0, label: '无' },
  { value: 2, label: '+2元' },
  { value: 5, label: '+5元' },
  { value: 10, label: '+10元' },
];

const HELP_BOUNTY = [
  { value: 5, label: '5元' },
  { value: 10, label: '10元' },
  { value: 20, label: '20元' },
  { value: 50, label: '50元' },
];

const PRIVATE_QUICK_ERRAND = ['放门口', '放快递柜', '到了打电话', '当面交付', '轻拿轻放'];
const PRIVATE_QUICK_HELP = ['帮取快递', '帮买饭', '帮打印', '帮排队', '帮送东西'];

const MAX_PRIVATE_IMAGES = 6;

interface CargoBuild {
  cargo?: ErrandCargoPayload;
  error?: string;
}

function clampCount(value: string | number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(99, Math.max(0, Math.trunc(n)));
}

Page({
  data: {
    ...themePageInitData(),
    type: 'ERRAND' as ErrandType,
    cargoTypes: CARGO_TYPES,
    cargoType: 'express' as ErrandCargoType,
    expressSmall: 0,
    expressMedium: 0,
    expressLarge: 0,
    takeoutCount: 0,
    otherDesc: '',
    weight: '',
    genderOptions: GENDER_OPTIONS,
    gender: 0,
    upstairsOptions: UPSTAIRS_OPTIONS,
    upstairs: 0,
    elevatorOptions: ELEVATOR_OPTIONS,
    elevator: 1,
    floors: '',
    startAddress: null as ErrandAddressVo | null,
    endAddress: null as ErrandAddressVo | null,
    remark: '',
    remarkQuick: [] as string[],
    privateQuick: PRIVATE_QUICK_ERRAND,
    privateContent: '',
    privateImages: [] as string[],
    bountyOptions: ERRAND_BOUNTY,
    bountyIndex: 0,
    customBounty: '',
    expiredOptions: EXPIRED_OPTIONS,
    expiredIndex: 0,
    expiredHour: 1,
    expiredLabel: EXPIRED_OPTIONS[0]!.label,
    price: null as ErrandPriceVo | null,
    priceLoading: false,
    showPriceDetail: false,
    uploading: false,
    submitting: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  priceTimer: null as ReturnType<typeof setTimeout> | null,
  priceSeq: 0,

  onLoad(options: { type?: string }) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const type: ErrandType = options.type === 'HELP' ? 'HELP' : 'ERRAND';
    this.applyType(type);
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    if (this.priceTimer) clearTimeout(this.priceTimer);
    this.priceTimer = null;
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  applyType(type: ErrandType) {
    const isHelp = type === 'HELP';
    this.setData({
      type,
      remarkQuick: isHelp ? PRIVATE_QUICK_HELP : [],
      privateQuick: PRIVATE_QUICK_ERRAND,
      bountyOptions: isHelp ? HELP_BOUNTY : ERRAND_BOUNTY,
      bountyIndex: 0,
      customBounty: '',
      price: null,
      showPriceDetail: false,
    });
    wx.setNavigationBarTitle({ title: isHelp ? '发布代办小事' : '发布跑腿单' });
    this.scheduleQuote();
  },

  onTypeSwitch(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type as ErrandType;
    if (!type || type === this.data.type) return;
    this.applyType(type);
  },

  // ===== 表单输入 =====

  onCargoTypeTap(e: WechatMiniprogram.TouchEvent) {
    this.setData({ cargoType: e.currentTarget.dataset.value as ErrandCargoType });
    this.scheduleQuote();
  },

  onCountInput(e: WechatMiniprogram.Input) {
    const field = e.currentTarget.dataset.field as string;
    this.setData({ [field]: clampCount(e.detail.value) });
    this.scheduleQuote();
  },

  onStep(e: WechatMiniprogram.TouchEvent) {
    const field = e.currentTarget.dataset.field as string;
    const delta = Number(e.currentTarget.dataset.delta) || 0;
    const current = Number((this.data as unknown as Record<string, unknown>)[field]) || 0;
    this.setData({ [field]: clampCount(current + delta) });
    this.scheduleQuote();
  },

  onFieldInput(e: WechatMiniprogram.Input) {
    const key = e.currentTarget.dataset.key as string;
    this.setData({ [key]: e.detail.value });
    if (key === 'otherDesc' || key === 'weight' || key === 'floors' || key === 'customBounty') {
      this.scheduleQuote();
    }
  },

  pickGender(e: WechatMiniprogram.TouchEvent) {
    this.setData({ gender: Number(e.currentTarget.dataset.value) || 0 });
    this.scheduleQuote();
  },

  pickUpstairs(e: WechatMiniprogram.TouchEvent) {
    this.setData({ upstairs: Number(e.currentTarget.dataset.value) || 0 });
    this.scheduleQuote();
  },

  pickElevator(e: WechatMiniprogram.TouchEvent) {
    this.setData({ elevator: Number(e.currentTarget.dataset.value) || 0 });
    this.scheduleQuote();
  },

  onExpiredChange(e: WechatMiniprogram.PickerChange) {
    const index = Number(e.detail.value) || 0;
    const picked = EXPIRED_OPTIONS[index] ?? EXPIRED_OPTIONS[0]!;
    this.setData({ expiredIndex: index, expiredHour: picked.value, expiredLabel: picked.label });
  },

  pickBounty(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    this.setData({ bountyIndex: index });
    this.scheduleQuote();
  },

  onCustomBountyInput(e: WechatMiniprogram.Input) {
    this.setData({ customBounty: e.detail.value });
    this.scheduleQuote();
  },

  onQuickPrivate(e: WechatMiniprogram.TouchEvent) {
    const text = e.currentTarget.dataset.text as string;
    if (!text) return;
    const current = this.data.privateContent.trim();
    if (current.includes(text)) return;
    const next = current ? `${current}，${text}` : text;
    if (next.length > 300) {
      wx.showToast({ title: '隐私信息最多 300 字', icon: 'none' });
      return;
    }
    this.setData({ privateContent: next });
  },

  onQuickRemark(e: WechatMiniprogram.TouchEvent) {
    const text = e.currentTarget.dataset.text as string;
    if (!text) return;
    const current = this.data.remark.trim();
    if (current.includes(text)) return;
    const next = current ? `${current}，${text}` : text;
    if (next.length > 200) {
      wx.showToast({ title: '任务描述最多 200 字', icon: 'none' });
      return;
    }
    this.setData({ remark: next });
  },

  // ===== 地址选择 =====

  openStartAddress() {
    wx.navigateTo({
      url: '/pages/errand/address/index?select=1',
      events: {
        selectAddress: (addr: ErrandAddressVo) => {
          this.setData({ startAddress: addr });
          this.scheduleQuote();
        },
      },
    });
  },

  openEndAddress() {
    wx.navigateTo({
      url: '/pages/errand/address/index?select=1',
      events: {
        selectAddress: (addr: ErrandAddressVo) => {
          this.setData({ endAddress: addr });
          this.scheduleQuote();
        },
      },
    });
  },

  // ===== 隐私信息图片 =====

  async choosePrivateImage() {
    const remain = MAX_PRIVATE_IMAGES - this.data.privateImages.length;
    if (remain <= 0 || this.data.uploading) return;
    try {
      const res = await wx.chooseMedia({ count: remain, mediaType: ['image'] });
      const files = res.tempFiles || [];
      if (!files.length) return;
      this.setData({ uploading: true });
      const urls: string[] = [];
      for (const file of files) {
        // 顺序上传，失败即中止（toast 已由 uploadErrandImage 弹出）
        // eslint-disable-next-line no-await-in-loop
        const url = await uploadErrandImage(file.tempFilePath);
        urls.push(url);
      }
      this.setData({ privateImages: [...this.data.privateImages, ...urls].slice(0, MAX_PRIVATE_IMAGES) });
    } catch {
      /* 用户取消或上传失败 */
    } finally {
      this.setData({ uploading: false });
    }
  },

  removePrivateImage(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const images = this.data.privateImages.slice();
    images.splice(index, 1);
    this.setData({ privateImages: images });
  },

  previewPrivateImage(e: WechatMiniprogram.TouchEvent) {
    const current = e.currentTarget.dataset.url as string;
    const urls = this.data.privateImages;
    if (!current || !urls.length) return;
    wx.previewImage({ current, urls });
  },

  // ===== 计价 =====

  scheduleQuote() {
    if (this.priceTimer) clearTimeout(this.priceTimer);
    this.priceTimer = setTimeout(() => {
      this.priceTimer = null;
      void this.calcPrice();
    }, 350);
  },

  effectiveBounty(): number | null {
    const options = this.data.bountyOptions;
    const index = this.data.bountyIndex;
    if (index < options.length) return options[index]?.value ?? 0;
    const raw = this.data.customBounty.trim();
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    return Math.round(n * 100) / 100;
  },

  buildCargo(): CargoBuild {
    const cargoType = this.data.cargoType;
    const weightRaw = this.data.weight.trim();
    const weight = weightRaw ? Number(weightRaw) : 0;
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) {
      return { error: '物品重量需在 0~100kg 之间' };
    }
    if (cargoType === 'express') {
      const total = this.data.expressSmall + this.data.expressMedium + this.data.expressLarge;
      if (total < 1) return { error: '请填写快递件数' };
      return {
        cargo: {
          type: 'express',
          express: {
            small: { count: this.data.expressSmall },
            medium: { count: this.data.expressMedium },
            large: { count: this.data.expressLarge },
          },
          weight,
        },
      };
    }
    if (cargoType === 'takeout') {
      if (this.data.takeoutCount < 1) return { error: '请填写外卖份数' };
      return {
        cargo: {
          type: 'takeout',
          takeout: { count: this.data.takeoutCount },
          weight,
        },
      };
    }
    const desc = this.data.otherDesc.trim();
    if (!desc) return { error: '请填写物品详情' };
    return {
      cargo: {
        type: 'other',
        other: { desc },
        weight,
      },
    };
  },

  buildQuotePayload(): ErrandQuotePayload | null {
    const bounty = this.effectiveBounty();
    if (this.data.type === 'HELP') {
      if (bounty === null || bounty < 1 || bounty > 500) return null;
      return { type: 'HELP', bounty };
    }
    if (!this.data.startAddress || !this.data.endAddress) return null;
    const built = this.buildCargo();
    if (!built.cargo || built.error) return null;
    if (bounty !== null && (bounty < 0 || bounty > 500)) return null;
    const payload: ErrandQuotePayload = {
      type: 'ERRAND',
      cargo: built.cargo,
      deliveryRequirement: {
        gender: this.data.gender,
        upstairs: this.data.upstairs,
        elevator: this.data.elevator,
        floors: this.data.floors.trim(),
      },
      startAddressId: this.data.startAddress.id,
      endAddressId: this.data.endAddress.id,
    };
    if (bounty !== null && bounty > 0) payload.bounty = bounty;
    return payload;
  },

  async calcPrice() {
    const payload = this.buildQuotePayload();
    if (!payload) {
      this.priceSeq += 1;
      this.setData({ price: null, priceLoading: false });
      return;
    }
    const seq = ++this.priceSeq;
    this.setData({ priceLoading: true });
    try {
      const price = await quoteErrandPrice(payload, true);
      if (seq !== this.priceSeq) return;
      this.setData({ price });
    } catch {
      if (seq !== this.priceSeq) return;
      this.setData({ price: null });
    } finally {
      if (seq === this.priceSeq) this.setData({ priceLoading: false });
    }
  },

  togglePriceDetail() {
    if (!this.data.price) return;
    this.setData({ showPriceDetail: !this.data.showPriceDetail });
  },

  // ===== 提交 =====

  buildPrivateInfo(): { content?: string; images?: string[] } | undefined {
    const content = this.data.privateContent.trim();
    const images = this.data.privateImages;
    if (!content && !images.length) return undefined;
    return { content, images };
  },

  buildSubmitPayload(): { payload?: ErrandCreatePayload; error?: string } {
    const bounty = this.effectiveBounty();
    const privateInfo = this.buildPrivateInfo();
    if (this.data.type === 'HELP') {
      const remark = this.data.remark.trim();
      if (!remark) return { error: '请填写任务描述' };
      if (bounty === null || bounty < 1 || bounty > 500) {
        return { error: '悬赏金需在 1~500 元之间' };
      }
      const payload: ErrandCreatePayload = {
        type: 'HELP',
        deliveryRequirement: { gender: this.data.gender },
        bounty,
        remark,
        expiredHour: this.data.expiredHour,
      };
      if (privateInfo) payload.privateInfo = privateInfo;
      return { payload };
    }
    const built = this.buildCargo();
    if (!built.cargo) return { error: built.error || '请填写物品信息' };
    if (!this.data.startAddress) return { error: '请选择取货地址' };
    if (!this.data.endAddress) return { error: '请选择送达地址' };
    if (bounty === null) return { error: '请填写正确的悬赏金额' };
    if (bounty < 0 || bounty > 500) return { error: '悬赏金需在 0~500 元之间' };
    const payload: ErrandCreatePayload = {
      type: 'ERRAND',
      cargo: built.cargo,
      deliveryRequirement: {
        gender: this.data.gender,
        upstairs: this.data.upstairs,
        elevator: this.data.elevator,
        floors: this.data.floors.trim(),
      },
      startAddressId: this.data.startAddress.id,
      endAddressId: this.data.endAddress.id,
      remark: this.data.remark.trim(),
      expiredHour: this.data.expiredHour,
    };
    if (bounty > 0) payload.bounty = bounty;
    if (privateInfo) payload.privateInfo = privateInfo;
    return { payload };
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

  async submit() {
    if (this.data.submitting) return;
    const built = this.buildSubmitPayload();
    if (!built.payload) {
      wx.showToast({ title: built.error || '请完善信息', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    try {
      const res = await createErrandOrder(built.payload);
      const orderId = res.order?.id || '';
      const wxPayParams = res.payment?.wxPayParams;
      if (wxPayParams) {
        let paid = false;
        try {
          await this.requestWxPay(wxPayParams);
          paid = true;
        } catch {
          paid = false;
        }
        if (paid) {
          const paymentOrderId = res.payment?.paymentOrderId || '';
          const syncedStatus = await this.syncPaidOrder(paymentOrderId);
          if (syncedStatus === 'PAID') {
            wx.showToast({ title: '支付成功', icon: 'success' });
          } else {
            wx.showToast({ title: '支付成功，订单确认中', icon: 'none' });
          }
        } else {
          wx.showModal({
            title: '支付未完成',
            content: '订单已保存为待支付，可在订单详情继续支付',
            showCancel: false,
            confirmText: '查看订单',
          });
        }
      } else {
        wx.showToast({ title: '支付成功', icon: 'success' });
      }
      setTimeout(() => {
        if (orderId) {
          wx.redirectTo({ url: `/pages/errand/detail/index?id=${encodeURIComponent(orderId)}` });
        } else {
          wx.navigateBack();
        }
      }, 600);
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      this.setData({ submitting: false });
    }
  },
});
