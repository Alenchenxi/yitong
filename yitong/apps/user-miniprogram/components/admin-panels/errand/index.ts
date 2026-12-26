// 管理 shell「跑腿」panel（P22-04 跑腿管理：订单审核/平台下架/关单审核/跑者资格/计价规则）
// 权限：errand.manage（平台管理员默认拥有）；写操作由后端记录管理员审计
import type { AppInstance } from '../../../app';
import {
  listErrandOrdersAdmin,
  getErrandOrderAdmin,
  takedownErrandOrderAdmin,
  reviewErrandCloseAdmin,
  listErrandRunnersAdmin,
  reviewErrandRunnerAdmin,
  getErrandPricingAdmin,
  updateErrandPricingAdmin,
  type AdminErrandOrderVo,
  type AdminErrandRunnerVo,
  type AdminErrandPricingRules,
  type AdminErrandState,
  type AdminErrandType,
  type AdminErrandRunnerAction,
  type AdminErrandAddressSnapshot,
} from '../../../services/admin';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

// root-portal 脱离页面主题根节点，弹层需自行挂主题类才能拿到当前主题变量
const themeUnsubscribers = new WeakMap<object, () => void>();

type Sub = 'orders' | 'runners' | 'pricing';
const SUBS: Sub[] = ['orders', 'runners', 'pricing'];
const SUB_LABELS: Record<Sub, string> = {
  orders: '订单',
  runners: '跑者',
  pricing: '计价配置',
};

const ORDER_STATE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'PENDING_PAY', label: '待支付' },
  { value: 'WAITING_TAKE', label: '待接单' },
  { value: 'WAITING_PICKUP', label: '待取货' },
  { value: 'DELIVERING', label: '配送中' },
  { value: 'WAITING_CONFIRM', label: '待确认' },
  { value: 'CLOSE_AUDIT', label: '关单审核' },
  { value: 'COMPLETED', label: '已完成' },
  { value: 'CANCELLED', label: '已取消' },
];

const ORDER_TYPE_OPTIONS: Array<{ value: AdminErrandType | ''; label: string }> = [
  { value: '', label: '全部类型' },
  { value: 'ERRAND', label: '跑腿' },
  { value: 'HELP', label: '代办' },
];

const ORDER_STATE_TEXT: Record<string, string> = {
  PENDING_PAY: '待支付',
  WAITING_TAKE: '待接单',
  WAITING_PICKUP: '待取货',
  DELIVERING: '配送中',
  WAITING_CONFIRM: '待确认',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  CLOSE_AUDIT: '关单审核中',
};

// 状态色复用 admin-common 的 adm-status--* token
const ORDER_STATE_CLASS: Record<string, string> = {
  PENDING_PAY: 'adm-status--pending',
  WAITING_TAKE: 'adm-status--pending',
  WAITING_PICKUP: 'adm-status--published',
  DELIVERING: 'adm-status--published',
  WAITING_CONFIRM: 'adm-status--pending',
  CLOSE_AUDIT: 'adm-status--pending',
  COMPLETED: 'adm-status--approved',
  CANCELLED: 'adm-status--neutral',
};

const ORDER_TYPE_TEXT: Record<string, string> = {
  ERRAND: '校内跑腿',
  HELP: '代办小事',
};

const CARGO_TYPE_TEXT: Record<string, string> = {
  express: '快递',
  takeout: '外卖',
  other: '其他',
};

const GENDER_TEXT: Record<number, string> = {
  0: '不限',
  1: '仅男',
  2: '仅女',
};

const RUNNER_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'PENDING', label: '待审核' },
  { value: 'APPROVED', label: '已通过' },
  { value: 'REJECTED', label: '已驳回' },
  { value: 'DISABLED', label: '已停用' },
];

const RUNNER_STATUS_TEXT: Record<string, string> = {
  PENDING: '待审核',
  APPROVED: '已通过',
  REJECTED: '已驳回',
  DISABLED: '已停用',
};

const RUNNER_STATUS_CLASS: Record<string, string> = {
  PENDING: 'adm-status--pending',
  APPROVED: 'adm-status--approved',
  REJECTED: 'adm-status--rejected',
  DISABLED: 'adm-status--neutral',
};

const RUNNER_ACTIONS: AdminErrandRunnerAction[] = ['APPROVE', 'REJECT', 'DISABLE', 'ENABLE'];
const RUNNER_ACTION_META: Record<AdminErrandRunnerAction, { title: string; placeholder: string; toast: string }> = {
  APPROVE: { title: '通过跑者资格', placeholder: '审核备注（可选）', toast: '已通过' },
  REJECT: { title: '驳回跑者申请', placeholder: '驳回原因（可选）', toast: '已驳回' },
  DISABLE: { title: '停用接单资格', placeholder: '停用原因（可选）', toast: '已停用' },
  ENABLE: { title: '启用接单资格', placeholder: '启用备注（可选）', toast: '已启用' },
};

// 计价表单字段（key 与后端 ErrandPricingRules 平铺路径一致，校验范围对齐 UpdateErrandPricingDto / normalizePricingRules）
interface PricingFieldDef {
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  integer?: boolean;
  inputType: 'digit' | 'number';
}
interface PricingFieldItem extends PricingFieldDef {
  value: string;
}

const PRICING_FIELDS: PricingFieldDef[] = [
  { key: 'initPrice', label: '基础服务费', unit: '元', min: 0, max: 200, inputType: 'digit' },
  { key: 'freeDistanceMeters', label: '免费配送距离', unit: '米', min: 0, max: 50000, integer: true, inputType: 'number' },
  { key: 'perKmPrice', label: '超距单价', unit: '元/公里', min: 0, max: 50, inputType: 'digit' },
  { key: 'cargoTypeFee.express', label: '物品附加费 · 快递', unit: '元', min: 0, max: 100, inputType: 'digit' },
  { key: 'cargoTypeFee.takeout', label: '物品附加费 · 外卖', unit: '元', min: 0, max: 100, inputType: 'digit' },
  { key: 'cargoTypeFee.other', label: '物品附加费 · 其他', unit: '元', min: 0, max: 100, inputType: 'digit' },
  { key: 'parcelFee.small', label: '快递小件单价', unit: '元/件', min: 0, max: 100, inputType: 'digit' },
  { key: 'parcelFee.medium', label: '快递中件单价', unit: '元/件', min: 0, max: 100, inputType: 'digit' },
  { key: 'parcelFee.large', label: '快递大件单价', unit: '元/件', min: 0, max: 100, inputType: 'digit' },
  { key: 'takeoutFeePerItem', label: '外卖每件附加费', unit: '元/件', min: 0, max: 100, inputType: 'digit' },
  { key: 'freeWeightKg', label: '免费重量', unit: 'kg', min: 0, max: 100, inputType: 'digit' },
  { key: 'perKgPrice', label: '超重单价', unit: '元/kg', min: 0, max: 50, inputType: 'digit' },
  { key: 'floorPricePerFloor', label: '无电梯楼层费', unit: '元/层', min: 0, max: 50, inputType: 'digit' },
  { key: 'specialTimeFee', label: '特殊时段费', unit: '元', min: 0, max: 100, inputType: 'digit' },
  { key: 'specialTimeStart', label: '特殊时段开始', unit: '时（0-23）', min: 0, max: 23, integer: true, inputType: 'number' },
  { key: 'specialTimeEnd', label: '特殊时段结束', unit: '时（0-23）', min: 0, max: 23, integer: true, inputType: 'number' },
  { key: 'platformFeeRate', label: '平台费率', unit: '比例（0~0.5）', min: 0, max: 0.5, inputType: 'digit' },
];

// 与服务端 ERRAND_DEFAULT_PRICING 保持一致（恢复默认时直接保存）
const DEFAULT_ERRAND_PRICING: AdminErrandPricingRules = {
  initPrice: 3,
  freeDistanceMeters: 500,
  perKmPrice: 1,
  cargoTypeFee: { express: 1, takeout: 0.5, other: 1 },
  parcelFee: { small: 0.3, medium: 0.5, large: 1 },
  takeoutFeePerItem: 0.3,
  freeWeightKg: 2,
  perKgPrice: 1,
  floorPricePerFloor: 0.5,
  specialTimeFee: 2,
  specialTimeStart: 22,
  specialTimeEnd: 6,
  platformFeeRate: 0,
};

function pad2(n: number) {
  return n < 10 ? `0${n}` : String(n);
}

function formatDetailTime(value: string | null | undefined) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

interface DetailRow {
  label: string;
  value: string;
}
interface DetailSection {
  title: string;
  rows: DetailRow[];
}
interface ImageGroup {
  label: string;
  urls: string[];
}
interface OrderDetailView {
  id: string;
  orderNo: string;
  typeText: string;
  stateText: string;
  stateClass: string;
  summary: string;
  takenDown: boolean;
  canTakedown: boolean;
  canReviewClose: boolean;
  sections: DetailSection[];
  imageGroups: ImageGroup[];
  images: string[];
}

interface OrderListItem extends AdminErrandOrderVo {
  stateClass: string;
  canTakedown: boolean;
  canCloseReview: boolean;
  authorText: string;
  runnerText: string;
  summaryText: string;
  timeText: string;
}

interface RunnerListItem extends AdminErrandRunnerVo {
  statusText: string;
  statusClass: string;
  userNickname: string;
  studentNoText: string;
  agreedAtText: string;
  createdText: string;
  canApprove: boolean;
  canReject: boolean;
  canDisable: boolean;
  canEnable: boolean;
}

function pushRow(rows: DetailRow[], label: string, value: string | number | null | undefined) {
  if (value === null || value === undefined) return;
  const text = String(value).trim();
  if (!text) return;
  rows.push({ label, value: text });
}

function formatAddressLine(addr: AdminErrandAddressSnapshot) {
  return [addr.addressName, addr.address, addr.detail].filter(Boolean).join(' ');
}

function buildOrderDetailView(o: AdminErrandOrderVo): OrderDetailView {
  const sections: DetailSection[] = [];

  const basic: DetailRow[] = [];
  pushRow(basic, '订单号', o.orderNo);
  pushRow(basic, '订单 ID', o.id);
  pushRow(basic, '类型', o.typeText || ORDER_TYPE_TEXT[o.type] || o.type);
  pushRow(basic, '摘要', o.summary);
  pushRow(
    basic,
    '发单人',
    o.author ? `${o.author.nickname || '未设置昵称'}（${o.authorId}）` : o.authorId,
  );
  pushRow(
    basic,
    '跑者',
    o.runnerId
      ? (o.runner ? `${o.runner.nickname || '未设置昵称'}（${o.runnerId}）` : o.runnerId)
      : '未接单',
  );
  sections.push({ title: '基本信息', rows: basic });

  const cargoRows: DetailRow[] = [];
  const cargo = o.cargo;
  if (cargo) {
    pushRow(cargoRows, '物品类型', CARGO_TYPE_TEXT[cargo.type] || cargo.type);
    if (cargo.type === 'express') {
      const ex = cargo.express;
      pushRow(
        cargoRows,
        '快递件数',
        `小件 ${ex?.small?.count ?? 0} / 中件 ${ex?.medium?.count ?? 0} / 大件 ${ex?.large?.count ?? 0}`,
      );
    } else if (cargo.type === 'takeout') {
      pushRow(cargoRows, '外卖件数', `${cargo.takeout?.count ?? 0}`);
    } else if (cargo.type === 'other') {
      pushRow(cargoRows, '物品说明', cargo.other?.desc || '未填写');
    }
    if (typeof cargo.weight === 'number') pushRow(cargoRows, '物品重量', `${cargo.weight} kg`);
  }
  const req = o.deliveryRequirement;
  if (req) {
    pushRow(cargoRows, '性别要求', GENDER_TEXT[req.gender ?? 0] || '不限');
    pushRow(cargoRows, '是否上楼', req.upstairs === 1 ? '需要上楼' : '不需要上楼');
    pushRow(cargoRows, '电梯情况', req.elevator === 1 ? '有电梯' : '无电梯');
    pushRow(cargoRows, '楼层', req.floors || '未填写');
  }
  if (cargoRows.length > 0) sections.push({ title: '物品与配送要求', rows: cargoRows });

  const addressRows: DetailRow[] = [];
  const start = o.startPoint;
  if (start) {
    pushRow(addressRows, '取货联系人', start.username || '未填写');
    pushRow(addressRows, '取货电话', start.phone || '未填写');
    pushRow(addressRows, '取货地址', formatAddressLine(start) || '未填写');
  }
  const end = o.endPoint;
  if (end) {
    pushRow(addressRows, '送达联系人', end.username || '未填写');
    pushRow(addressRows, '送达电话', end.phone || '未填写');
    pushRow(addressRows, '送达地址', formatAddressLine(end) || '未填写');
  }
  if (addressRows.length > 0) sections.push({ title: '取送地址与联系方式', rows: addressRows });

  const priceRows: DetailRow[] = [];
  pushRow(priceRows, '实付金额', `￥${o.amount}`);
  pushRow(priceRows, '悬赏金', `￥${o.bounty}`);
  pushRow(priceRows, '跑者收入', o.runnerIncome ? `￥${o.runnerIncome}` : '');
  sections.push({ title: '费用与计价', rows: priceRows });

  const rawPriceList = o.pricing && Array.isArray(o.pricing.priceList) ? o.pricing.priceList : [];
  if (rawPriceList.length > 0) {
    const itemRows: DetailRow[] = [];
    for (const item of rawPriceList) {
      if (!item) continue;
      pushRow(itemRows, item.name || item.key || '计价项', item.value || '');
    }
    if (o.pricing?.totalPrice) pushRow(itemRows, '计价合计', `￥${o.pricing.totalPrice}`);
    if (itemRows.length > 0) sections.push({ title: '服务端计价明细', rows: itemRows });
  }

  const remarkRows: DetailRow[] = [];
  pushRow(remarkRows, '备注', o.remark);
  pushRow(remarkRows, '私密信息', o.privateInfo?.content);
  if (remarkRows.length > 0) sections.push({ title: '备注与私密信息', rows: remarkRows });

  const timeRows: DetailRow[] = [];
  pushRow(timeRows, '下单时间', formatDetailTime(o.createdAt));
  pushRow(timeRows, '支付时间', formatDetailTime(o.paidAt));
  pushRow(timeRows, '接单时间', formatDetailTime(o.takenAt));
  pushRow(timeRows, '取货时间', formatDetailTime(o.pickUpTime));
  pushRow(timeRows, '送达时间', formatDetailTime(o.deliveryTime));
  pushRow(timeRows, '完成时间', formatDetailTime(o.finishTime));
  pushRow(timeRows, '过期时间', formatDetailTime(o.expireAt));
  pushRow(timeRows, '取消时间', formatDetailTime(o.cancelTime));
  pushRow(timeRows, '结算时间', formatDetailTime(o.settledAt));
  pushRow(timeRows, '待接单有效期', o.expiredHour !== undefined ? `${o.expiredHour} 小时` : '');
  pushRow(timeRows, '是否已结算', o.settled !== undefined ? (o.settled ? '已结算' : '未结算') : '');
  pushRow(timeRows, '支付订单 ID', o.paymentOrderId);
  if (timeRows.length > 0) sections.push({ title: '时间与结算', rows: timeRows });

  const disposeRows: DetailRow[] = [];
  pushRow(disposeRows, '下架时间', formatDetailTime(o.takenDownAt));
  pushRow(disposeRows, '下架原因', o.takenDownReason);
  pushRow(disposeRows, '下架操作人', o.takenDownBy);
  pushRow(disposeRows, '关单原因', o.closeReason);
  if (o.closePrevState) {
    pushRow(disposeRows, '关单申请前状态', ORDER_STATE_TEXT[o.closePrevState] || o.closePrevState);
  }
  pushRow(disposeRows, '关单审核备注', o.closeReviewNote);
  pushRow(disposeRows, '关单人', o.closedBy);
  pushRow(disposeRows, '取消原因', o.cancelReason);
  if (disposeRows.length > 0) sections.push({ title: '关单与下架记录', rows: disposeRows });

  const imageGroups: ImageGroup[] = [];
  const addGroup = (label: string, urls: Array<string | null | undefined> | undefined) => {
    const list = (urls || []).filter((url): url is string => typeof url === 'string' && !!url);
    if (list.length > 0) imageGroups.push({ label, urls: list });
  };
  addGroup('私密图片', o.privateInfo?.images);
  addGroup('取货照片', [o.pickUpImage]);
  addGroup('送达照片', [o.deliveryImage]);
  addGroup('关单凭证', [o.closeImage]);
  const images: string[] = [];
  imageGroups.forEach((group) => {
    group.urls.forEach((url) => images.push(url));
  });

  return {
    id: o.id,
    orderNo: o.orderNo,
    typeText: o.typeText || ORDER_TYPE_TEXT[o.type] || o.type,
    stateText: o.stateText || ORDER_STATE_TEXT[o.state] || o.state,
    stateClass: ORDER_STATE_CLASS[o.state] || 'adm-status--neutral',
    summary: o.summary || '',
    takenDown: !!o.takenDownAt,
    canTakedown: o.state !== 'COMPLETED' && !o.takenDownAt,
    canReviewClose: o.state === 'CLOSE_AUDIT',
    sections,
    imageGroups,
    images,
  };
}

function decorateOrder(row: AdminErrandOrderVo): OrderListItem {
  return {
    ...row,
    stateClass: ORDER_STATE_CLASS[row.state] || 'adm-status--neutral',
    canTakedown: row.state !== 'COMPLETED' && !row.takenDownAt,
    canCloseReview: row.state === 'CLOSE_AUDIT',
    authorText: row.author?.nickname || row.authorId,
    runnerText: row.runnerId ? (row.runner?.nickname || row.runnerId) : '未接单',
    summaryText: row.summary || '（无摘要）',
    timeText: formatDetailTime(row.createdAt),
  };
}

function decorateRunner(row: AdminErrandRunnerVo): RunnerListItem {
  const status = row.status;
  const agreementOk = !row.agreementOutdated;
  return {
    ...row,
    statusText: RUNNER_STATUS_TEXT[status] || status,
    statusClass: RUNNER_STATUS_CLASS[status] || 'adm-status--neutral',
    userNickname: row.user?.nickname || row.userId,
    studentNoText: row.studentNo || '未填写',
    agreedAtText: formatDetailTime(row.agreedAt),
    createdText: formatDetailTime(row.createdAt),
    canApprove: agreementOk && (status === 'PENDING' || status === 'REJECTED'),
    canReject: status === 'PENDING',
    canDisable: status === 'APPROVED' && row.enabled,
    canEnable: agreementOk && (status === 'DISABLED' || (status === 'APPROVED' && !row.enabled)),
  };
}

function rulesToFieldValues(rules: AdminErrandPricingRules): Record<string, string> {
  return {
    initPrice: String(rules.initPrice),
    freeDistanceMeters: String(rules.freeDistanceMeters),
    perKmPrice: String(rules.perKmPrice),
    'cargoTypeFee.express': String(rules.cargoTypeFee.express),
    'cargoTypeFee.takeout': String(rules.cargoTypeFee.takeout),
    'cargoTypeFee.other': String(rules.cargoTypeFee.other),
    'parcelFee.small': String(rules.parcelFee.small),
    'parcelFee.medium': String(rules.parcelFee.medium),
    'parcelFee.large': String(rules.parcelFee.large),
    takeoutFeePerItem: String(rules.takeoutFeePerItem),
    freeWeightKg: String(rules.freeWeightKg),
    perKgPrice: String(rules.perKgPrice),
    floorPricePerFloor: String(rules.floorPricePerFloor),
    specialTimeFee: String(rules.specialTimeFee),
    specialTimeStart: String(rules.specialTimeStart),
    specialTimeEnd: String(rules.specialTimeEnd),
    platformFeeRate: String(rules.platformFeeRate),
  };
}

function buildPricingFields(rules: AdminErrandPricingRules): PricingFieldItem[] {
  const values = rulesToFieldValues(rules);
  return PRICING_FIELDS.map((def) => ({ ...def, value: values[def.key] ?? '' }));
}

function collectPricingRules(fields: PricingFieldItem[]): AdminErrandPricingRules {
  const values: Record<string, number> = {};
  fields.forEach((field) => {
    values[field.key] = Number(field.value);
  });
  return {
    initPrice: values['initPrice'] ?? 0,
    freeDistanceMeters: values['freeDistanceMeters'] ?? 0,
    perKmPrice: values['perKmPrice'] ?? 0,
    cargoTypeFee: {
      express: values['cargoTypeFee.express'] ?? 0,
      takeout: values['cargoTypeFee.takeout'] ?? 0,
      other: values['cargoTypeFee.other'] ?? 0,
    },
    parcelFee: {
      small: values['parcelFee.small'] ?? 0,
      medium: values['parcelFee.medium'] ?? 0,
      large: values['parcelFee.large'] ?? 0,
    },
    takeoutFeePerItem: values['takeoutFeePerItem'] ?? 0,
    freeWeightKg: values['freeWeightKg'] ?? 0,
    perKgPrice: values['perKgPrice'] ?? 0,
    floorPricePerFloor: values['floorPricePerFloor'] ?? 0,
    specialTimeFee: values['specialTimeFee'] ?? 0,
    specialTimeStart: values['specialTimeStart'] ?? 0,
    specialTimeEnd: values['specialTimeEnd'] ?? 0,
    platformFeeRate: values['platformFeeRate'] ?? 0,
  };
}

function validatePricingFields(fields: PricingFieldItem[]): string {
  for (const field of fields) {
    const raw = String(field.value ?? '').trim();
    if (!raw) return `${field.label}不能为空`;
    const num = Number(raw);
    if (!Number.isFinite(num)) return `${field.label}需填写数字`;
    if (num < field.min || num > field.max) return `${field.label}需在 ${field.min}~${field.max} 之间`;
    if (field.integer && !Number.isInteger(num)) return `${field.label}需为整数`;
  }
  return '';
}

Component({
  options: { addGlobalClass: true },

  lifetimes: {
    attached() {
      if (!themeUnsubscribers.has(this)) {
        themeUnsubscribers.set(this, bindThemePage(this));
      }
    },
    detached() {
      themeUnsubscribers.get(this)?.();
      themeUnsubscribers.delete(this);
      this.triggerEvent('lockscroll', { locked: false });
    },
  },

  properties: {
    params: {
      type: Object,
      value: {},
      observer(n) {
        this.onParams((n || {}) as Record<string, unknown>);
      },
    },
  },

  data: {
    ...themePageInitData(),
    sub: 'orders' as Sub,
    subs: SUBS,
    subLabels: SUB_LABELS,
    // 订单
    orderStateOptions: ORDER_STATE_OPTIONS,
    orderState: '',
    orderTypeOptions: ORDER_TYPE_OPTIONS,
    orderType: '' as AdminErrandType | '',
    orderKeyword: '',
    orders: [] as OrderListItem[],
    orderPage: 0,
    orderTotal: 0,
    orderHasMore: false,
    // 跑者
    runnerStatusOptions: RUNNER_STATUS_OPTIONS,
    runnerStatus: '',
    runnerKeyword: '',
    runners: [] as RunnerListItem[],
    runnerPage: 0,
    runnerTotal: 0,
    runnerHasMore: false,
    reviewingRunnerId: '',
    // 计价
    pricingFields: [] as PricingFieldItem[],
    pricingLoaded: false,
    pricingLoading: false,
    savingPricing: false,
    resettingPricing: false,
    // 订单详情弹层
    orderDetailView: null as OrderDetailView | null,
    orderDetailLoading: false,
    orderDetailRequestVersion: 0,
    takingDown: false,
    reviewingClose: false,
    loading: false,
    loadingMore: false,
    loadError: '',
    requestVersion: 0,
  },

  methods: {
    noop() {},

    // shell 注入 params（带 _ts nonce）；支持 sub 预选
    onParams(params: Record<string, unknown>) {
      const sub = params.sub as Sub | undefined;
      if (sub && SUBS.includes(sub)) {
        this.setData({ sub, ...this.closedOrderDetailPatch() });
      }
    },

    // 等价原 onShow：requireAuth + errand.manage 权限校验 + 加载当前 sub
    onPanelShow() {
      const app = getApp<AppInstance>();
      if (!app.requireAuth()) return;
      const access = app.globalData.adminAccess;
      if (!access) return;
      const allowed = access.isPlatform || access.permissions.includes('errand.manage');
      if (!allowed) return;
      this.setData(this.closedOrderDetailPatch());
      void this.load();
    },

    onPanelReachBottom() {
      if (this.data.sub === 'orders') void this.loadOrders(false);
      else if (this.data.sub === 'runners') void this.loadRunners(false);
    },

    onPanelPullDown() {
      return this.load().finally(() => wx.stopPullDownRefresh());
    },

    beginRequest() {
      const requestVersion = this.data.requestVersion + 1;
      this.setData({ requestVersion, loading: false, loadingMore: false });
      return requestVersion;
    },

    isCurrentRequest(requestVersion: number) {
      return requestVersion === this.data.requestVersion;
    },

    async load() {
      const sub = this.data.sub;
      if (sub === 'orders') {
        await this.loadOrders(true);
      } else if (sub === 'runners') {
        await this.loadRunners(true);
      } else {
        await this.loadPricing();
      }
    },

    switchSub(e: WechatMiniprogram.TouchEvent) {
      const next = e.currentTarget.dataset.sub as Sub;
      if (!SUBS.includes(next) || next === this.data.sub) return;
      this.setData({ sub: next, loadError: '', ...this.closedOrderDetailPatch() });
      void this.load();
    },

    retryLoad() {
      void this.load();
    },

    // ===== 订单列表 =====
    onOrderKeywordInput(e: WechatMiniprogram.Input) {
      this.setData({ orderKeyword: e.detail.value });
    },

    switchOrderState(e: WechatMiniprogram.TouchEvent) {
      const state = e.currentTarget.dataset.state as string;
      if (state === this.data.orderState) return;
      this.setData({ orderState: state });
      void this.loadOrders(true);
    },

    switchOrderType(e: WechatMiniprogram.TouchEvent) {
      const type = e.currentTarget.dataset.type as AdminErrandType | '';
      if (type === this.data.orderType) return;
      this.setData({ orderType: type });
      void this.loadOrders(true);
    },

    searchOrders() {
      void this.loadOrders(true);
    },

    loadMoreOrders() {
      void this.loadOrders(false);
    },

    async loadOrders(reset: boolean) {
      if (!reset && (this.data.loading || this.data.loadingMore || !this.data.orderHasMore)) return;
      const requestVersion = reset ? this.beginRequest() : this.data.requestVersion;
      const page = reset ? 1 : this.data.orderPage + 1;
      const pageSize = 20;
      if (reset) this.setData({ loading: true, loadError: '' });
      else this.setData({ loadingMore: true });
      try {
        const res = await listErrandOrdersAdmin({
          state: this.data.orderState || undefined,
          type: this.data.orderType || undefined,
          keyword: this.data.orderKeyword.trim() || undefined,
          page,
          pageSize,
        });
        if (!this.isCurrentRequest(requestVersion)) return;
        const decorated = res.list.map(decorateOrder);
        const currentPage = res.page || page;
        this.setData({
          orders: reset ? decorated : [...this.data.orders, ...decorated],
          orderPage: currentPage,
          orderTotal: res.total,
          orderHasMore: currentPage * pageSize < res.total,
        });
      } catch {
        if (reset && this.isCurrentRequest(requestVersion)) this.setData({ loadError: '加载失败，点击重试' });
      } finally {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loading: false, loadingMore: false });
      }
    },

    // ===== 订单详情弹层 =====
    closedOrderDetailPatch() {
      if (this.data.orderDetailView) this.triggerEvent('lockscroll', { locked: false });
      return {
        orderDetailView: null as OrderDetailView | null,
        orderDetailLoading: false,
        orderDetailRequestVersion: this.data.orderDetailRequestVersion + 1,
      };
    },

    openOrderDetailTap(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      void this.openOrderDetail(id);
    },

    async openOrderDetail(id: string) {
      if (!id || this.data.orderDetailLoading) return;
      const requestVersion = this.data.orderDetailRequestVersion + 1;
      this.setData({ orderDetailRequestVersion: requestVersion, orderDetailLoading: true });
      try {
        const detail = await getErrandOrderAdmin(id);
        if (this.data.orderDetailRequestVersion !== requestVersion) return;
        this.setData({ orderDetailView: buildOrderDetailView(detail) });
        this.triggerEvent('lockscroll', { locked: true });
      } catch {
        /* 失败 toast 已由 request 统一弹出 */
      } finally {
        if (this.data.orderDetailRequestVersion === requestVersion) {
          this.setData({ orderDetailLoading: false });
        }
      }
    },

    closeOrderDetail() {
      this.setData(this.closedOrderDetailPatch());
    },

    previewOrderImage(e: WechatMiniprogram.TouchEvent) {
      const current = e.currentTarget.dataset.url as string;
      const urls = this.data.orderDetailView?.images ?? [];
      if (!current || urls.length === 0) return;
      wx.previewImage({ urls, current });
    },

    async refreshOrderDetail(id: string) {
      const detail = await getErrandOrderAdmin(id);
      if (!this.data.orderDetailView || this.data.orderDetailView.id !== id) return;
      this.setData({ orderDetailView: buildOrderDetailView(detail) });
    },

    async afterOrderMutation(id: string) {
      const tasks: Array<Promise<void>> = [this.loadOrders(true)];
      if (this.data.orderDetailView && this.data.orderDetailView.id === id) {
        tasks.push(this.refreshOrderDetail(id));
      }
      await Promise.all(tasks);
    },

    // 平台下架（原因必填 + 审计由后端记录）
    takedownTap(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      this.askTakedown(id);
    },

    takedownDetailTap() {
      const id = this.data.orderDetailView?.id;
      if (id) this.askTakedown(id);
    },

    askTakedown(id: string) {
      if (!id || this.data.takingDown || this.data.reviewingClose) return;
      wx.showModal({
        title: '平台下架订单',
        editable: true,
        placeholderText: '下架原因（必填，将通知发单人与跑者）',
        success: (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!reason) {
            wx.showToast({ title: '请填写下架原因', icon: 'none' });
            return;
          }
          void this.submitTakedown(id, reason);
        },
      });
    },

    async submitTakedown(id: string, reason: string) {
      if (this.data.takingDown) return;
      this.setData({ takingDown: true });
      try {
        const res = await takedownErrandOrderAdmin(id, reason);
        const status = res.refundStatus || '';
        const detailStatus = res.refundDetailStatus || '';
        let title = '已下架';
        if (detailStatus === 'SUCCESS' || status === 'REFUNDED') title = '已下架并退款';
        else if (status === 'REFUNDING' || detailStatus === 'PROCESSING' || detailStatus === 'PROCESSED') {
          title = '已下架，退款处理中';
        }
        wx.showToast({ title, icon: 'none' });
        await this.afterOrderMutation(id);
      } catch {
        /* 失败 toast 已由 request 统一弹出 */
      } finally {
        this.setData({ takingDown: false });
      }
    },

    // 关单审核（通过 -> 取消并退款；驳回 -> 恢复履约）
    approveCloseTap() {
      this.askCloseReview(true);
    },

    rejectCloseTap() {
      this.askCloseReview(false);
    },

    askCloseReview(approve: boolean) {
      const id = this.data.orderDetailView?.id;
      if (!id || this.data.reviewingClose || this.data.takingDown) return;
      wx.showModal({
        title: approve ? '通过关单申请' : '驳回关单申请',
        editable: true,
        placeholderText: approve
          ? '审核备注（可选）；通过后将取消订单并退款'
          : '驳回备注（可选）；驳回后订单恢复履约',
        success: (r) => {
          if (!r.confirm) return;
          void this.submitCloseReview(id, approve, (r.content || '').trim() || undefined);
        },
      });
    },

    async submitCloseReview(id: string, approve: boolean, note?: string) {
      if (this.data.reviewingClose) return;
      this.setData({ reviewingClose: true });
      try {
        const res = await reviewErrandCloseAdmin(id, approve, note);
        let title = approve ? '已通过关单申请' : '已驳回，订单恢复履约';
        if (approve) {
          const status = res.refundStatus || '';
          const detailStatus = res.refundDetailStatus || '';
          if (detailStatus === 'SUCCESS' || status === 'REFUNDED') title = '已通过并退款';
          else if (status === 'REFUNDING' || detailStatus === 'PROCESSING' || detailStatus === 'PROCESSED') {
            title = '已通过，退款处理中';
          }
        }
        wx.showToast({ title, icon: 'none' });
        await this.afterOrderMutation(id);
      } catch {
        /* 失败 toast 已由 request 统一弹出 */
      } finally {
        this.setData({ reviewingClose: false });
      }
    },

    // ===== 跑者列表与审核 =====
    onRunnerKeywordInput(e: WechatMiniprogram.Input) {
      this.setData({ runnerKeyword: e.detail.value });
    },

    switchRunnerStatus(e: WechatMiniprogram.TouchEvent) {
      const status = e.currentTarget.dataset.status as string;
      if (status === this.data.runnerStatus) return;
      this.setData({ runnerStatus: status });
      void this.loadRunners(true);
    },

    searchRunners() {
      void this.loadRunners(true);
    },

    loadMoreRunners() {
      void this.loadRunners(false);
    },

    async loadRunners(reset: boolean) {
      if (!reset && (this.data.loading || this.data.loadingMore || !this.data.runnerHasMore)) return;
      const requestVersion = reset ? this.beginRequest() : this.data.requestVersion;
      const page = reset ? 1 : this.data.runnerPage + 1;
      const pageSize = 20;
      if (reset) this.setData({ loading: true, loadError: '' });
      else this.setData({ loadingMore: true });
      try {
        const res = await listErrandRunnersAdmin({
          status: this.data.runnerStatus || undefined,
          keyword: this.data.runnerKeyword.trim() || undefined,
          page,
          pageSize,
        });
        if (!this.isCurrentRequest(requestVersion)) return;
        const decorated = res.list.map(decorateRunner);
        const currentPage = res.page || page;
        this.setData({
          runners: reset ? decorated : [...this.data.runners, ...decorated],
          runnerPage: currentPage,
          runnerTotal: res.total,
          runnerHasMore: currentPage * pageSize < res.total,
        });
      } catch {
        if (reset && this.isCurrentRequest(requestVersion)) this.setData({ loadError: '加载失败，点击重试' });
      } finally {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loading: false, loadingMore: false });
      }
    },

    runnerReviewTap(e: WechatMiniprogram.TouchEvent) {
      const { id, action } = e.currentTarget.dataset as { id?: string; action?: AdminErrandRunnerAction };
      if (!id || !action || !RUNNER_ACTIONS.includes(action) || this.data.reviewingRunnerId) return;
      const meta = RUNNER_ACTION_META[action];
      wx.showModal({
        title: meta.title,
        editable: true,
        placeholderText: meta.placeholder,
        success: (r) => {
          if (!r.confirm) return;
          void this.submitRunnerReview(id, action, (r.content || '').trim() || undefined);
        },
      });
    },

    async submitRunnerReview(id: string, action: AdminErrandRunnerAction, note?: string) {
      if (this.data.reviewingRunnerId) return;
      this.setData({ reviewingRunnerId: id });
      try {
        await reviewErrandRunnerAdmin(id, action, note);
        wx.showToast({ title: RUNNER_ACTION_META[action].toast, icon: 'none' });
        await this.loadRunners(true);
      } catch {
        /* 失败 toast 已由 request 统一弹出 */
      } finally {
        this.setData({ reviewingRunnerId: '' });
      }
    },

    // ===== 计价配置 =====
    async loadPricing() {
      const requestVersion = this.beginRequest();
      this.setData({ loading: true, loadError: '', pricingLoading: true });
      try {
        const rules = await getErrandPricingAdmin();
        if (!this.isCurrentRequest(requestVersion)) return;
        this.setData({ pricingFields: buildPricingFields(rules), pricingLoaded: true });
      } catch {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loadError: '加载失败，点击重试' });
      } finally {
        if (this.isCurrentRequest(requestVersion)) {
          this.setData({ loading: false, pricingLoading: false });
        }
      }
    },

    onPricingInput(e: WechatMiniprogram.Input) {
      const key = e.currentTarget.dataset.key as string;
      const value = e.detail.value;
      if (!key || typeof value !== 'string') return;
      const index = this.data.pricingFields.findIndex((item) => item.key === key);
      if (index < 0) return;
      const next = this.data.pricingFields.map((item, i) => (
        i === index ? { ...item, value } : item
      ));
      this.setData({ pricingFields: next });
    },

    async savePricing() {
      if (this.data.savingPricing || this.data.resettingPricing || this.data.pricingLoading) return;
      const message = validatePricingFields(this.data.pricingFields);
      if (message) {
        wx.showToast({ title: message, icon: 'none' });
        return;
      }
      this.setData({ savingPricing: true });
      try {
        const rules = await updateErrandPricingAdmin(collectPricingRules(this.data.pricingFields));
        this.setData({ pricingFields: buildPricingFields(rules), pricingLoaded: true });
        wx.showToast({ title: '已保存', icon: 'success' });
      } catch {
        /* 失败 toast 已由 request 统一弹出 */
      } finally {
        this.setData({ savingPricing: false });
      }
    },

    resetPricingTap() {
      if (this.data.savingPricing || this.data.resettingPricing || this.data.pricingLoading) return;
      wx.showModal({
        title: '恢复默认计价',
        content: '将恢复系统默认计价参数并立即保存，是否继续？',
        success: (r) => {
          if (r.confirm) void this.submitResetPricing();
        },
      });
    },

    async submitResetPricing() {
      if (this.data.resettingPricing) return;
      this.setData({ resettingPricing: true });
      try {
        const rules = await updateErrandPricingAdmin(DEFAULT_ERRAND_PRICING);
        this.setData({ pricingFields: buildPricingFields(rules), pricingLoaded: true });
        wx.showToast({ title: '已恢复默认', icon: 'none' });
      } catch {
        /* 失败 toast 已由 request 统一弹出 */
      } finally {
        this.setData({ resettingPricing: false });
      }
    },
  },
});
