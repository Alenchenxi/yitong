import { ErrandState, ErrandType } from '@prisma/client';

// P22-04 跑腿悬赏错误码段（API §3 七段：72xxx 攒局 → 73xxx 跑腿）
export const ERRAND_ERR = {
  ORDER_NOT_FOUND: 73001,
  FORBIDDEN: 73002,
  STATE_CONFLICT: 73003,
  NOT_RUNNER: 73004,
  CANNOT_TAKE_OWN: 73005,
  GENDER_MISMATCH: 73006,
  EXPIRED: 73007,
  ADDRESS_NOT_FOUND: 73008,
  ADDRESS_LIMIT: 73009,
  BALANCE_NOT_ENOUGH: 73010,
  WITHDRAW_INVALID: 73011,
  WITHDRAW_LOG_INVALID: 73012,
  AGREEMENT_OUTDATED: 73013,
  RUNNER_DISABLED: 73014,
  CONTACT_UNAVAILABLE: 73015,
  INVALID_INPUT: 73016,
  PRICING_INVALID: 73017,
  HIDDEN: 73018,
} as const;

// 状态文案（与逆向 packagesPao helper getStateText 一致；另附数字码供前端兼容弱依赖）
export const ERRAND_STATE_TEXT: Record<ErrandState, string> = {
  PENDING_PAY: '待支付',
  WAITING_TAKE: '待接单',
  WAITING_PICKUP: '待取货',
  DELIVERING: '配送中',
  WAITING_CONFIRM: '待确认',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  CLOSE_AUDIT: '关单审核中',
};

export const ERRAND_STATE_CODE: Record<ErrandState, number> = {
  PENDING_PAY: 0,
  WAITING_TAKE: 1,
  WAITING_PICKUP: 2,
  DELIVERING: 3,
  WAITING_CONFIRM: 4,
  COMPLETED: 5,
  CANCELLED: -1,
  CLOSE_AUDIT: -2,
};

export const ERRAND_TYPE_TEXT: Record<ErrandType, string> = {
  ERRAND: '校内跑腿',
  HELP: '代办小事',
};

export const ERRAND_ACTIVE_STATES: ErrandState[] = [
  ErrandState.WAITING_TAKE,
  ErrandState.WAITING_PICKUP,
  ErrandState.DELIVERING,
  ErrandState.WAITING_CONFIRM,
  ErrandState.CLOSE_AUDIT,
];

export const ERRAND_CARGO_TYPE_TEXT: Record<string, string> = {
  express: '快递',
  takeout: '外卖',
  other: '其他',
};

export const ERRAND_GENDER_TEXT: Record<number, string> = {
  1: '男',
  2: '女',
};

// 允许发单人主动取消的状态；跑者仅可在待取货时取消（逆向：author [0,1,2] / taker [2]）
export const ERRAND_AUTHOR_CANCEL_STATES: ErrandState[] = [
  ErrandState.PENDING_PAY,
  ErrandState.WAITING_TAKE,
  ErrandState.WAITING_PICKUP,
];
export const ERRAND_RUNNER_CANCEL_STATES: ErrandState[] = [ErrandState.WAITING_PICKUP];
// 申请关闭（进入关单审核）：author 配送中/待确认；runner 仅配送中（逆向）
export const ERRAND_AUTHOR_CLOSE_STATES: ErrandState[] = [
  ErrandState.DELIVERING,
  ErrandState.WAITING_CONFIRM,
];
export const ERRAND_RUNNER_CLOSE_STATES: ErrandState[] = [ErrandState.DELIVERING];

// 跑者协议（协议版本随文案更新递增；入驻申请必须带当前版本）
export const ERRAND_AGREEMENT_VERSION = '2026-12-v1';
export const ERRAND_AGREEMENT_TITLE = '校园跑腿代办服务协议';
export const ERRAND_AGREEMENT_CONTENT = [
  '一、服务说明：本平台为校园内同学之间提供跑腿代办信息撮合与担保支付服务，跑腿员以个人身份自愿接单。',
  '二、接单规范：接单后应按约定时间取货、配送，并按要求上传取货/送达照片；不得私自加价、转单或挪作他用。',
  '三、物品安全：取件前核对物品，配送过程中妥善保管；因个人过失造成物品损坏或丢失的，应主动与发单人协商赔偿。',
  '四、费用结算：订单完成后，服务费结算至跑腿员钱包；提现至微信零钱，打款失败可在账户明细中重试。',
  '五、禁止事项：严禁代取违禁品、危险品、法律法规及学校规定禁止的物品；违规订单平台有权下架并取消，情节严重的停用接单资格。',
  '六、隐私保护：接单后才可查看对方联系方式与详细地址，不得泄露、传播或用于与本单无关的用途。',
  '七、协议变更：协议版本更新后，跑腿员需重新阅读并同意方可继续接单。',
].join('\n');

export const ERRAND_MAX_PRIVATE_IMAGES = 6;
export const ERRAND_MAX_ADDRESSES = 20;
export const ERRAND_MIN_BOUNTY = 1;
export const ERRAND_MAX_BOUNTY = 500;
export const ERRAND_MAX_WEIGHT_KG = 100;

// 计价规则默认值（可经管理端改 AppConfig key=errand.pricing 覆盖；金额单位：元）
export interface ErrandPricingRules {
  initPrice: number;
  freeDistanceMeters: number;
  perKmPrice: number;
  cargoTypeFee: { express: number; takeout: number; other: number };
  parcelFee: { small: number; medium: number; large: number };
  takeoutFeePerItem: number;
  freeWeightKg: number;
  perKgPrice: number;
  floorPricePerFloor: number;
  specialTimeFee: number;
  specialTimeStart: number;
  specialTimeEnd: number;
  platformFeeRate: number;
}

export const ERRAND_PRICING_KEY = 'errand.pricing';

export const ERRAND_DEFAULT_PRICING: ErrandPricingRules = {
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

export const ERRAND_PRICE_TYPE_NAME: Record<string, string> = {
  bounty: '悬赏金',
  cargoPrice: '物品附加费',
  distancePrice: '距离附加费',
  floorPrice: '楼层附加费',
  initPrice: '基础服务费',
  timePrice: '特殊时段费',
  weightPrice: '重量附加费',
};
