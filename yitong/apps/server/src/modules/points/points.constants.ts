import { PointSource } from '@prisma/client';

// 人品积分体系常量（规则见 .claude/scratch/plan-2026-12-23-duoduo-alignment.md P1）
export const POINTS_INITIAL_BALANCE = 100;
export const POINTS_DAILY_CAP = 100; // 每日获取上限（北京时间自然日 0 点重置）

export const POINTS_REWARD = {
  CHECKIN_BASE: 5, // 每日签到 +5
  CHECKIN_STREAK_BONUS: 15, // 连续签到第 7 天（每满 7 天）额外 +15
  CHECKIN_STREAK_BONUS_EVERY: 7,
  CHECKIN_MAKEUP_CARD_EVERY: 30, // 连续签到每满 30 天送 1 张补签卡
  COMMENT: 5, // 评论（≥5 字未删）+5
  COMMENT_DAILY_MAX: 3, // 每日最多 3 条
  COMMENT_MIN_LENGTH: 5,
  SHARE: 5, // 分享帖子/小程序首次（每日）+5
  BROWSE: 5, // 浏览 5 条不同帖子 +5
  BROWSE_POSTS_REQUIRED: 5,
  POST: 20, // 发帖（审核通过）+20
  POST_DAILY_MAX: 2, // 每日最多 2 条
  VOTE: 2, // 投票 1 次（每日）+2
  PROFILE: 50, // 完善个人资料（一次性）+50
  FIRST_POST: 10, // 首次发帖（一次性）+10
} as const;

// 计入每日上限（100/天）的收入来源；INITIAL/ADMIRE_INCOME/PARTY 等非任务获取不计入
export const POINTS_EARNING_SOURCES: PointSource[] = [
  PointSource.CHECKIN,
  PointSource.CHECKIN_STREAK_BONUS,
  PointSource.COMMENT,
  PointSource.SHARE,
  PointSource.BROWSE,
  PointSource.POST,
  PointSource.VOTE,
  PointSource.PROFILE,
  PointSource.FIRST_POST,
];

// 人品错误码段（81xxx，与现有 10001~90003 不冲突）
export const POINTS_ERR = {
  INSUFFICIENT: [81001, '校园豆不足'] as const,
  MAKEUP_DATE_INVALID: [81002, '补签日期不合法'] as const,
  MAKEUP_ALREADY_CHECKED: [81003, '该日期已签到，无需补签'] as const,
  MAKEUP_CARD_INSUFFICIENT: [81004, '补签卡不足'] as const,
  AMOUNT_INVALID: [81005, '校园豆变动数量无效'] as const,
  TRANSFER_SELF: [81006, '不能给自己转赠校园豆'] as const,
  MONTH_INVALID: [81007, '月份格式不正确，应为 YYYY-MM'] as const,
};

export const POINTS_TASK_MESSAGES = {
  DAILY_CAP_REACHED: '今日校园豆已达上限',
} as const;

// ===== P7 人品赞赏 =====
// 预设档位（对齐逆向 components/admireRP：20/66/99/233）+ 自定义金额
export const ADMIRE_PRESETS = [20, 66, 99, 233] as const;
export const ADMIRE_AMOUNT_MIN = 1;
export const ADMIRE_AMOUNT_MAX = 999999;
// 流水 bizType：帖子/评论共用 PointLedger.bizId 关联目标 ID
export const ADMIRE_BIZ_TYPE = {
  POST: 'admire_post',
  COMMENT: 'admire_comment',
  ANON_POST: 'admire_anon_post', // P24 树洞匿名帖赞赏（流水 bizType；不新增枚举值）
  ANON_COMMENT: 'admire_anon_comment', // P26 树洞匿名评论赞赏（流水 bizType；不新增枚举值）
} as const;
export type AdmireTargetType = 'POST' | 'COMMENT';
export const ADMIRE_TARGET_TYPES: AdmireTargetType[] = ['POST', 'COMMENT'];
// 读路径上限：赞赏墙头像最多 50 个；按流水倒序多取 3 倍扫描量以容忍同一用户多次赞赏后再去重截断
export const ADMIRE_WALL_AVATAR_LIMIT = 50;
export const ADMIRE_RECENT_SCAN_FACTOR = 3;
// 赞赏余额不足提示（沿用 81001 错误码段，与 P1 余额不足同码）
export const ADMIRE_INSUFFICIENT_MESSAGE = '校园豆不足';

// 每日 0 点重置按北京时间（UTC+8，无夏令时）
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 取某时刻对应的北京时间自然日（以 UTC 00:00 的 Date 表示，供 @db.Date 使用） */
export function shanghaiDateOnly(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() + SHANGHAI_OFFSET_MS);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()),
  );
}

/** Date -> YYYY-MM-DD */
export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** 解析 YYYY-MM-DD 为 date-only Date；非法/不存在的日期返回 null */
export function parseDateOnly(input: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  const date = new Date(`${input}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  return formatDateOnly(date) === input ? date : null;
}

/** 解析 YYYY-MM 为自然月范围 [start, end)；非法返回 null */
export function parseMonthRange(input: string): { start: Date; end: Date; days: number } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(input);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start, end, days };
}
