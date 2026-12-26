// P23-04 校园漂流瓶常量（不含会员充值/飞行卡/求波暗号/付费掉马，范围见计划 W3）

// 频道：1=海（全平台） 2=河（同圈） 3=湖（同校）
export const BOTTLE_CHANNELS = [1, 2, 3] as const;
export type BottleChannel = (typeof BOTTLE_CHANNELS)[number];

export const BOTTLE_CHANNEL_LABELS: Record<BottleChannel, string> = {
  1: '海',
  2: '河',
  3: '湖',
};

export const BOTTLE_MAX_CONTENT_LENGTH = 300;
// 每日次数限制（按北京时间自然日）
export const BOTTLE_DAILY_THROW_LIMIT = 10;
export const BOTTLE_DAILY_PICK_LIMIT = 30;
// 单次候选池上限（随机抽样避免全表扫描）
export const BOTTLE_PICK_CANDIDATE_LIMIT = 100;
export const BOTTLE_MATCH_CANDIDATE_LIMIT = 100;
// 举报目标类型（管理端举报队列 / moderation 复用）
export const BOTTLE_REPORT_TARGET_TYPE = 'drift-bottle';

// 错误码（树洞匿名段 3xxxx 扩展）：30018 瓶子不存在 / 30019 今日次数已用完
export const BOTTLE_ERROR_CODES = {
  NOT_FOUND: 30018,
  DAILY_LIMIT: 30019,
} as const;

export function isBottleChannel(value: unknown): value is BottleChannel {
  return (BOTTLE_CHANNELS as readonly number[]).includes(value as number);
}

// 北京时间自然日起点（UTC 16:00 前一天）
export function startOfShanghaiDay(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000);
  const startUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(startUtc - 8 * 3600 * 1000);
}

export function normalizeMbti(raw: string | null | undefined): string | null {
  const value = raw?.trim().toUpperCase();
  return value ? value : null;
}
