// P10 攒局前端口径（对齐逆向 packagesParty/releaseParty + partyDetail）

export const PARTY_FREE_COST_TAGS = ['拼车', '拼单', '运动', '旅行'];
export const PARTY_DEFAULT_MALE = 2;
export const PARTY_DEFAULT_FEMALE = 2;
export const PARTY_DEFAULT_FREE_TOTAL = 4;
export const PARTY_MAX_TOTAL = 12;
export const PARTY_MAX_IMAGES = 9;

// 举报原因（P13 后续可改为后台配置化；此处先与内置常见原因一致）
export const PARTY_REPORT_REASONS = ['广告引流', '辱骂骚扰', '色情低俗', '违法诈骗', '人身攻击', '其他'];

export function isFreeCostTag(tagName: string): boolean {
  return PARTY_FREE_COST_TAGS.indexOf(tagName) >= 0;
}

// 发布/修改页人品消耗预估（服务端仍按 AppConfig 权威计算，不信任前端金额）
export interface PartyCostConfig {
  publishCost: number;
  extraCost: number;
  refreshCost: number;
  earlyLeaveCost: number;
  leaveFreeHours: number;
}

export function estimateCreateCost(
  cfg: PartyCostConfig,
  tagName: string,
  genderFree: boolean,
  male: number,
  female: number,
  freeAll: number,
): number {
  let cost = cfg.publishCost;
  if (isFreeCostTag(tagName)) return cost;
  if (genderFree) {
    if (freeAll !== PARTY_DEFAULT_FREE_TOTAL) cost += cfg.extraCost;
  } else if (male !== PARTY_DEFAULT_MALE || female !== PARTY_DEFAULT_FEMALE) {
    cost += cfg.extraCost;
  }
  return cost;
}

export function estimateUpdateCost(
  cfg: PartyCostConfig,
  tagName: string,
  hasExtraCost: boolean,
  original: { genderFree: boolean; male: number; female: number; total: number },
  next: { genderFree: boolean; male: number; female: number; total: number },
): number {
  if (hasExtraCost || isFreeCostTag(tagName)) return 0;
  if (original.genderFree !== next.genderFree) return cfg.extraCost;
  if (next.genderFree) return original.total !== next.total ? cfg.extraCost : 0;
  return original.male !== next.male || original.female !== next.female ? cfg.extraCost : 0;
}

export function genderToPartyCode(gender: string | null | undefined): number {
  if (gender === 'male') return 1;
  if (gender === 'female') return 2;
  return 0;
}

export function partySeatGenderLabel(gender: string | null | undefined): string {
  if (gender === 'male') return '男';
  if (gender === 'female') return '女';
  return '不限';
}

export function maskNumber(n: number): string {
  return n > 0 ? String(n) : '';
}
