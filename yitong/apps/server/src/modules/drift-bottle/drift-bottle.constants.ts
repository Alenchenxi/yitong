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

// ===== P24-03 漂流瓶完整版：钱包 / 匹配状态机 / 飞行卡 / 秋波暗号 / 掉马解冻 =====

// 错误码（沿用 3xxxx 树洞匿名段）
export const BOTTLE_FULL_ERROR_CODES = {
  BEAN_INSUFFICIENT: 30020,
  FLY_CARD_INSUFFICIENT: 30021,
  MATCH_RECORD_INVALID: 30022,
  MATCH_STATE_INVALID: 30023,
  QIU_BO_CODE_IMMUTABLE: 30024,
  QIU_BO_CODE_NOT_FOUND: 30025,
  QIU_BO_CODE_INVALID: 30026,
  QIU_BO_APPLAUD_LIMIT: 30027,
  WALLET_CONFLICT: 30028,
  TASK_NOT_COMPLETED: 30029,
  TASK_ALREADY_CLAIMED: 30030,
  UNLOCK_COOLDOWN: 30031,
  UNLOCK_PENDING: 30032,
  UNLOCK_NOT_ALLOWED: 30033,
  QIU_BO_CODE_TAKEN: 30034,
} as const;

// 临时豆每日 4:00（北京时间）清空
export const TEMP_BEAN_EXPIRE_HOUR = 4;

// 飞行卡：豆兑换飞行卡（1 张 = 100 豆）；单次最多兑换 10 张
export const BOTTLE_FLY_EXCHANGE_COST_BEANS = 100;
export const BOTTLE_FLY_EXCHANGE_MAX = 10;

// 匹配状态机：每日免费次数 / 扣豆（VIP 折扣）/ 扩大范围（飞行卡优先，否则扣豆）/ 轮询有效期
export const BOTTLE_MATCH_FREE_DAILY = 1;
export const BOTTLE_MATCH_COST_BEANS = 50;
export const BOTTLE_MATCH_VIP_COST_BEANS = 25;
export const BOTTLE_MATCH_EXPAND_COST_FLY_CARD = 1;
export const BOTTLE_MATCH_EXPAND_COST_BEANS = 50;
export const BOTTLE_MATCH_SEARCH_TTL_MS = 30_000;
export const BOTTLE_MATCH_RECORD_TTL_MS = 10 * 60_000;

// 快问快答 5 题（每题 5 秒，前端计时；服务端只校验答题结构并落库）
export interface MatchExamItem {
  id: string;
  question: string;
  options: Array<{ key: string; label: string }>;
  seconds: number;
}

export const BOTTLE_MATCH_EXAMS: readonly MatchExamItem[] = [
  {
    id: 'q1',
    question: '周末更想怎么过？',
    options: [
      { key: 'A', label: '宅在宿舍追剧' },
      { key: 'B', label: '出门散步拍照' },
      { key: 'C', label: '约朋友吃顿好的' },
      { key: 'D', label: '去图书馆安静一天' },
    ],
    seconds: 5,
  },
  {
    id: 'q2',
    question: '认识新朋友时你通常？',
    options: [
      { key: 'A', label: '主动开口' },
      { key: 'B', label: '等对方先说' },
      { key: 'C', label: '看眼缘' },
      { key: 'D', label: '默默观察' },
    ],
    seconds: 5,
  },
  {
    id: 'q3',
    question: '更喜欢哪种聊天节奏？',
    options: [
      { key: 'A', label: '秒回不停聊' },
      { key: 'B', label: '慢慢回但认真' },
      { key: 'C', label: '偶尔冒个泡' },
      { key: 'D', label: '语音更自在' },
    ],
    seconds: 5,
  },
  {
    id: 'q4',
    question: '你更看重对方的？',
    options: [
      { key: 'A', label: '有趣好玩' },
      { key: 'B', label: '温柔体贴' },
      { key: 'C', label: '三观合拍' },
      { key: 'D', label: '共同爱好' },
    ],
    seconds: 5,
  },
  {
    id: 'q5',
    question: '理想中的第一次见面是？',
    options: [
      { key: 'A', label: '食堂吃顿饭' },
      { key: 'B', label: '操场一起走走' },
      { key: 'C', label: '咖啡店聊聊天' },
      { key: 'D', label: '先线上多聊聊' },
    ],
    seconds: 5,
  },
];

// 匿名钱包任务（已有条件可校验的最小实现）
export interface BottleTaskDef {
  code: string;
  name: string;
  description: string;
  rewardBeans: number;
  period: 'once' | 'daily';
}

export const BOTTLE_TASK_DEFS: readonly BottleTaskDef[] = [
  { code: 'AUTH_BIND', name: '绑定联系方式', description: '绑定手机号或微信号', rewardBeans: 10, period: 'once' },
  { code: 'PROFILE_COMPLETE', name: '完善资料', description: '填写头像、签名、学校与 MBTI', rewardBeans: 20, period: 'once' },
  { code: 'VIP_ACTIVE', name: '开通会员', description: '当前处于会员有效期内', rewardBeans: 50, period: 'once' },
  { code: 'DAILY_CHECKIN', name: '每日签到', description: '今日完成人品签到', rewardBeans: 5, period: 'daily' },
  { code: 'INVITE_FRIEND', name: '邀请好友', description: '成功邀请至少 1 位好友', rewardBeans: 50, period: 'once' },
];

// 秋波暗号：每月免费发送 1 次（超出扣豆）/ 每日免费猜 1 次（超出扣豆）/ 鼓掌每日上限
export const QIU_BO_MONTHLY_FREE_SEND = 1;
export const QIU_BO_EXTRA_SEND_COST_BEANS = 20;
export const QIU_BO_FREE_GUESS_DAILY = 1;
export const QIU_BO_GUESS_COST_BEANS = 10;
export const QIU_BO_APPLAUD_DAILY_LIMIT = 10;
export const QIU_BO_MAX_CONTENT_LENGTH = 200;
export const QIU_BO_CODE_RE = /^\d{4}-[A-Z]{1,4}-(XJJ|XGG)$/;
export const QIU_BO_INITIALS_RE = /^[A-Za-z]{1,4}$/;

export const QIU_BO_LEADERBOARD_TYPES = [
  { key: 'applaud', name: '人气榜', description: '被鼓掌最多的暗号' },
  { key: 'guess', name: '揭秘榜', description: '被猜中次数最多的暗号' },
  { key: 'send', name: '心动榜', description: '收到秋波最多的暗号' },
] as const;
export type QiuBoLeaderboardType = (typeof QIU_BO_LEADERBOARD_TYPES)[number]['key'];

// 掉马 / 解冻：请求冷却 1h；同意解锁 24h；付费永久解冻扣豆
export const BOTTLE_UNLOCK_COOLDOWN_MS = 60 * 60_000;
export const BOTTLE_UNLOCK_DURATION_MS = 24 * 60 * 60_000;
export const BOTTLE_PERPETUATE_COST_BEANS = 100;

// 钱包页静态文案数据（客服 / 协议）
export const BOTTLE_WALLET_CUSTOMER_SERVICE = {
  name: '燚桐校园客服',
  wechat: 'yitong-campus',
  workTime: '每天 9:00-21:00',
  note: '如遇充值未到账，请提供订单号联系客服处理',
} as const;

export const BOTTLE_WALLET_AGREEMENT = {
  rechargeTitle: '校园豆充值协议',
  rechargeContent:
    '校园豆为燚桐校园虚拟道具，仅用于漂流瓶匹配、飞行卡兑换、秋波暗号等站内功能，不可提现、不可转让。虚拟道具充值到账后不支持自助退款。',
  privacyTitle: '匿名隐私说明',
  privacyContent:
    '漂流瓶、匹配池与秋波暗号对外仅展示匿名身份标识；付费解冻需经双方同意或在站内消耗校园豆发起，解冻后仅对话双方可见真实资料，不会公开展示。',
} as const;

// 北京时间自然月起点（UTC 16:00 上月末）
export function startOfShanghaiMonth(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000);
  const startUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1);
  return new Date(startUtc - 8 * 3600 * 1000);
}

// 下一个北京时间 4:00（临时豆过期时间点，严格晚于 now）
export function nextShanghaiFourAm(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000);
  let expireUtc =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), TEMP_BEAN_EXPIRE_HOUR, 0, 0) -
    8 * 3600 * 1000;
  if (expireUtc <= now.getTime()) expireUtc += 24 * 3600 * 1000;
  return new Date(expireUtc);
}
