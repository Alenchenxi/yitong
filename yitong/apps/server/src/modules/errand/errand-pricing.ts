import {
  ERRAND_DEFAULT_PRICING,
  ERRAND_PRICE_TYPE_NAME,
  type ErrandPricingRules,
} from './errand.constants';

export interface NormalizedCargo {
  type: 'express' | 'takeout' | 'other';
  express: { small: number; medium: number; large: number };
  takeout: number;
  otherDesc: string;
  weight: number;
}

export interface NormalizedRequirement {
  gender: number; // 0 不限 / 1 男 / 2 女
  upstairs: number; // 0/1
  elevator: number; // 0/1
  floors: string;
}

export interface ComputePriceInput {
  type: 'ERRAND' | 'HELP';
  cargo?: NormalizedCargo | null;
  requirement?: NormalizedRequirement | null;
  distanceMeters: number;
  bountyFen: number;
  now?: Date;
}

export interface PriceBreakdownItem {
  key: string;
  name: string;
  value: string;
}

export interface ComputedPrice {
  type: 'ERRAND' | 'HELP';
  distance: number;
  distanceKm: string;
  initPrice: string;
  cargoPrice: string;
  distancePrice: string;
  floorPrice: string;
  weightPrice: string;
  timePrice: string;
  bounty: string;
  totalPrice: string;
  totalFen: number;
  runnerIncomeFen: number;
  runnerIncome: string;
  // P26-W3 详情页「平台服务费 x%」：随订单 pricing 快照落库（0~0.5）
  platformFeeRate: number;
  priceList: PriceBreakdownItem[];
  breakdown: {
    initPriceFen: number;
    cargoPriceFen: number;
    distancePriceFen: number;
    floorPriceFen: number;
    weightPriceFen: number;
    timePriceFen: number;
    bountyFen: number;
  };
}

export function fenToYuan(fen: number): string {
  return (Math.round(fen) / 100).toFixed(2);
}

export function yuanToFen(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100);
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

// 读取/保存计价规则时宽松归一化：缺省/脏值回落默认；金额非负且有上限，防止脏配置把单价写成负数或超大值
export function normalizePricingRules(raw: unknown): ErrandPricingRules {
  const src = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const cargoRaw = typeof src.cargoTypeFee === 'object' && src.cargoTypeFee !== null
    ? (src.cargoTypeFee as Record<string, unknown>)
    : {};
  const parcelRaw = typeof src.parcelFee === 'object' && src.parcelFee !== null
    ? (src.parcelFee as Record<string, unknown>)
    : {};
  const d = ERRAND_DEFAULT_PRICING;
  return {
    initPrice: clampNumber(src.initPrice, d.initPrice, 0, 200),
    freeDistanceMeters: Math.round(clampNumber(src.freeDistanceMeters, d.freeDistanceMeters, 0, 50_000)),
    perKmPrice: clampNumber(src.perKmPrice, d.perKmPrice, 0, 50),
    cargoTypeFee: {
      express: clampNumber(cargoRaw.express, d.cargoTypeFee.express, 0, 100),
      takeout: clampNumber(cargoRaw.takeout, d.cargoTypeFee.takeout, 0, 100),
      other: clampNumber(cargoRaw.other, d.cargoTypeFee.other, 0, 100),
    },
    parcelFee: {
      small: clampNumber(parcelRaw.small, d.parcelFee.small, 0, 100),
      medium: clampNumber(parcelRaw.medium, d.parcelFee.medium, 0, 100),
      large: clampNumber(parcelRaw.large, d.parcelFee.large, 0, 100),
    },
    takeoutFeePerItem: clampNumber(src.takeoutFeePerItem, d.takeoutFeePerItem, 0, 100),
    freeWeightKg: clampNumber(src.freeWeightKg, d.freeWeightKg, 0, 100),
    perKgPrice: clampNumber(src.perKgPrice, d.perKgPrice, 0, 50),
    floorPricePerFloor: clampNumber(src.floorPricePerFloor, d.floorPricePerFloor, 0, 50),
    specialTimeFee: clampNumber(src.specialTimeFee, d.specialTimeFee, 0, 100),
    specialTimeStart: Math.round(clampNumber(src.specialTimeStart, d.specialTimeStart, 0, 23)),
    specialTimeEnd: Math.round(clampNumber(src.specialTimeEnd, d.specialTimeEnd, 0, 23)),
    platformFeeRate: clampNumber(src.platformFeeRate, d.platformFeeRate, 0, 0.5),
  };
}

// 楼层解析："2~3楼" / "3楼" / "301" / "12栋301" → 取合理楼层（上限 60）；无法解析返回 0
export function parseFloorNumber(floors: string | undefined | null): number {
  if (!floors) return 0;
  const text = String(floors);
  const clampFloor = (n: number) => (Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 60) : 0);
  const explicit: number[] = [];
  for (const m of text.matchAll(/(\d+)\s*(?:[-~～至到]\s*(\d+)\s*)?楼/g)) {
    if (m[1]) explicit.push(Number(m[1]));
    if (m[2]) explicit.push(Number(m[2]));
  }
  if (explicit.length) return clampFloor(Math.max(...explicit));
  const roomAfterBuilding = text.match(/(?:栋|幢|号楼|单元)\s*(\d{3,4})\b/);
  if (roomAfterBuilding?.[1]) return clampFloor(Math.floor(Number(roomAfterBuilding[1]) / 100));
  const nums = (text.match(/\d+/g) ?? []).map(Number).filter((n) => Number.isFinite(n));
  if (!nums.length) return 0;
  let maxFloor = 0;
  for (const raw of nums) {
    const floor = raw >= 100 ? Math.floor(raw / 100) : raw;
    if (floor > maxFloor) maxFloor = floor;
  }
  return clampFloor(maxFloor);
}

// 北京时区（UTC+8）小时，用于特殊时段费判定
export function shanghaiHour(now: Date): number {
  return (now.getUTCHours() + 8) % 24;
}

function isSpecialTime(rules: ErrandPricingRules, now: Date): boolean {
  const hour = shanghaiHour(now);
  const start = rules.specialTimeStart;
  const end = rules.specialTimeEnd;
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  // 跨零点，如 22 ~ 6
  return hour >= start || hour < end;
}

export function haversineMeters(
  lat1: number | null | undefined,
  lng1: number | null | undefined,
  lat2: number | null | undefined,
  lng2: number | null | undefined,
): number {
  if (
    lat1 === null || lat1 === undefined || lng1 === null || lng1 === undefined
    || lat2 === null || lat2 === undefined || lng2 === null || lng2 === undefined
  ) {
    return 0;
  }
  if (![lat1, lng1, lat2, lng2].every((n) => Number.isFinite(n))) return 0;
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
}

// 服务端计价核心（纯函数，不信前端金额）：
// ERRAND = 基础服务费 + 物品类型附加 + 快递/外卖件数附加 + 距离附加（超出免费距离按公里向上取整）
//          + 重量附加（超出免费重量按 kg 向上取整） + 楼层附加（无电梯爬楼按层） + 特殊时段费 + 可选悬赏小费
// HELP   = 悬赏金（发单方明码标价，仅校验区间）
export function computeErrandPrice(rules: ErrandPricingRules, input: ComputePriceInput): ComputedPrice {
  const now = input.now ?? new Date();
  const bountyFen = Math.max(0, Math.round(input.bountyFen));

  if (input.type === 'HELP') {
    const totalFen = bountyFen;
    return buildResult(rules, {
      type: 'HELP',
      distance: 0,
      initFen: 0,
      cargoFen: 0,
      distanceFen: 0,
      floorFen: 0,
      weightFen: 0,
      timeFen: 0,
      bountyFen,
      totalFen,
    });
  }

  const cargo = input.cargo;
  const requirement = input.requirement;

  const initFen = yuanToFen(rules.initPrice);

  let cargoFen = 0;
  if (cargo) {
    cargoFen += yuanToFen(rules.cargoTypeFee[cargo.type] ?? 0);
    if (cargo.type === 'express') {
      cargoFen += cargo.express.small * yuanToFen(rules.parcelFee.small);
      cargoFen += cargo.express.medium * yuanToFen(rules.parcelFee.medium);
      cargoFen += cargo.express.large * yuanToFen(rules.parcelFee.large);
    } else if (cargo.type === 'takeout') {
      cargoFen += cargo.takeout * yuanToFen(rules.takeoutFeePerItem);
    }
  }

  const distanceMeters = Math.max(0, Math.round(input.distanceMeters || 0));
  const extraDistance = Math.max(0, distanceMeters - rules.freeDistanceMeters);
  const extraKm = Math.ceil(extraDistance / 1000);
  const distanceFen = extraKm * yuanToFen(rules.perKmPrice);

  let weightFen = 0;
  if (cargo && cargo.weight > rules.freeWeightKg) {
    const extraKg = Math.ceil(cargo.weight - rules.freeWeightKg);
    weightFen = extraKg * yuanToFen(rules.perKgPrice);
  }

  let floorFen = 0;
  if (requirement && requirement.upstairs === 1 && requirement.elevator !== 1) {
    const floorNumber = parseFloorNumber(requirement.floors);
    const climbFloors = Math.max(0, floorNumber - 1);
    floorFen = climbFloors * yuanToFen(rules.floorPricePerFloor);
  }

  const timeFen = isSpecialTime(rules, now) ? yuanToFen(rules.specialTimeFee) : 0;

  const totalFen = initFen + cargoFen + distanceFen + weightFen + floorFen + timeFen + bountyFen;

  return buildResult(rules, {
    type: 'ERRAND',
    distance: distanceMeters,
    initFen,
    cargoFen,
    distanceFen,
    floorFen,
    weightFen,
    timeFen,
    bountyFen,
    totalFen,
  });
}

function buildResult(
  rules: ErrandPricingRules,
  p: {
    type: 'ERRAND' | 'HELP';
    distance: number;
    initFen: number;
    cargoFen: number;
    distanceFen: number;
    floorFen: number;
    weightFen: number;
    timeFen: number;
    bountyFen: number;
    totalFen: number;
  },
): ComputedPrice {
  const distanceKm = (p.distance / 1000).toFixed(1);
  const priceList: PriceBreakdownItem[] = [];
  const add = (key: keyof typeof ERRAND_PRICE_TYPE_NAME, fen: number, suffix = '') => {
    priceList.push({
      key,
      name: `${ERRAND_PRICE_TYPE_NAME[key]}${suffix}`,
      value: `￥${fenToYuan(fen)}`,
    });
  };
  if (p.type === 'HELP') {
    add('bounty', p.bountyFen);
  } else {
    add('initPrice', p.initFen);
    add('cargoPrice', p.cargoFen);
    add('distancePrice', p.distanceFen, `（${distanceKm}公里）`);
    add('floorPrice', p.floorFen);
    add('weightPrice', p.weightFen);
    add('timePrice', p.timeFen);
    add('bounty', p.bountyFen);
  }

  const runnerIncomeFen = Math.max(0, Math.round(p.totalFen * (1 - rules.platformFeeRate)));

  return {
    type: p.type,
    distance: p.distance,
    distanceKm,
    initPrice: fenToYuan(p.initFen),
    cargoPrice: fenToYuan(p.cargoFen),
    distancePrice: fenToYuan(p.distanceFen),
    floorPrice: fenToYuan(p.floorFen),
    weightPrice: fenToYuan(p.weightFen),
    timePrice: fenToYuan(p.timeFen),
    bounty: fenToYuan(p.bountyFen),
    totalPrice: fenToYuan(p.totalFen),
    totalFen: p.totalFen,
    runnerIncomeFen,
    runnerIncome: fenToYuan(runnerIncomeFen),
    platformFeeRate: rules.platformFeeRate,
    priceList,
    breakdown: {
      initPriceFen: p.initFen,
      cargoPriceFen: p.cargoFen,
      distancePriceFen: p.distanceFen,
      floorPriceFen: p.floorFen,
      weightPriceFen: p.weightFen,
      timePriceFen: p.timeFen,
      bountyFen: p.bountyFen,
    },
  };
}
