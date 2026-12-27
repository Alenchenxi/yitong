// P24-06 会员体系：档位权益 / 聊天皮肤与装饰目录（前端 utils/chat-theme.ts 保持同 id）

// 错误码（沿用 5xxxx 支付/权益段）
export const MEMBER_ERROR_CODES = {
  PLAN_NOT_FOUND: 56001,
  VIP_ONLY_COSMETIC: 56002,
  COSMETIC_INVALID: 56003,
  // P25 自动续费：档位不支持自动续费 / 合同状态异常或扣款失败
  AUTO_RENEW_PLAN_UNSUPPORTED: 56004,
  AUTO_RENEW_CHARGE_FAILED: 56005,
} as const;

// P25 会员自动续费规则常量
export const MEMBER_AUTO_RENEW_RULES = {
  // 到期前提前多少小时进入扣款窗口（到期前 1 天检查/扣款，覆盖「到期前/到期日续费」）
  ADVANCE_HOURS: 24,
  // 单个周期最大扣款尝试次数（1 次首扣 + 2 次重试）
  MAX_ATTEMPTS: 3,
  // 重试退避（小时）：第 1 次失败后 6h、第 2 次失败后 24h
  RETRY_BACKOFF_HOURS: [6, 24] as const,
  // 扣款失败通知文案
  RETRY_EXHAUSTED_TEXT: '自动续费已停止，当前会员到期后将不再自动扣款',
} as const;

export interface MemberBenefit {
  key: string;
  title: string;
  desc: string;
}

// 会员权益（与前端会员页展示一致；消费逻辑分布在漂流瓶/聊天模块，按 isVipActive 判定）
export const MEMBER_BENEFITS: MemberBenefit[] = [
  { key: 'chat_skin', title: '会员聊天气泡皮肤', desc: '解锁全部聊天气泡皮肤与专属背景' },
  { key: 'chat_deco', title: '头像框 / 气泡挂件 / 称号', desc: '聊天页展示会员专属头像框、气泡装饰与称号' },
  { key: 'match_discount', title: '漂流瓶匹配池 5 折', desc: '匹配池付费匹配消耗校园豆 5 折（25 豆/次）' },
  { key: 'badge', title: '会员标识', desc: '个人主页展示会员标识，可在设置中关闭展示' },
  { key: 'beans_bonus', title: '开通赠校园豆', desc: '购买会员档位额外赠送校园豆，月/季/年卡分别赠 300/900/3650 豆' },
];

export interface ChatSkinDef {
  id: string;
  name: string;
  vipOnly: boolean;
}

// 与 apps/user-miniprogram/utils/chat-theme.ts CHAT_SKINS 对齐
export const CHAT_SKIN_CATALOG: ChatSkinDef[] = [
  { id: 'default', name: '简约白', vipOnly: false },
  { id: 'sakura', name: '樱花粉', vipOnly: false },
  { id: 'ocean', name: '晴空蓝', vipOnly: true },
  { id: 'matcha', name: '抹茶绿', vipOnly: true },
  { id: 'sunset', name: '落日橘', vipOnly: true },
  { id: 'night', name: '星夜黑', vipOnly: true },
  { id: 'royal', name: '鎏金', vipOnly: true },
];

export interface ChatDecoDef {
  id: string;
  name: string;
  symbol: string;
  vipOnly: boolean;
}

export const AVATAR_FRAME_CATALOG: ChatDecoDef[] = [
  { id: 'frame-none', name: '无头像框', symbol: '', vipOnly: false },
  { id: 'frame-gold', name: '鎏金头像框', symbol: '👑', vipOnly: true },
  { id: 'frame-spark', name: '星耀头像框', symbol: '✨', vipOnly: true },
];

export const BUBBLE_DECO_CATALOG: ChatDecoDef[] = [
  { id: 'deco-none', name: '无气泡装饰', symbol: '', vipOnly: false },
  { id: 'deco-star', name: '星光气泡', symbol: '✨', vipOnly: true },
  { id: 'deco-crown', name: '皇冠气泡', symbol: '👑', vipOnly: true },
];

export const VIP_TITLE_CATALOG: ChatDecoDef[] = [
  { id: 'title-none', name: '无称号', symbol: '', vipOnly: false },
  { id: 'title-vip', name: '会员', symbol: 'VIP', vipOnly: true },
  { id: 'title-star', name: '星耀会员', symbol: '★VIP', vipOnly: true },
];

export const DEFAULT_SKIN_ID = 'default';
export const DEFAULT_AVATAR_FRAME = 'frame-none';
export const DEFAULT_BUBBLE_DECO = 'deco-none';
export const DEFAULT_TITLE = 'title-none';

export function findChatSkin(id: string | null | undefined): ChatSkinDef | undefined {
  if (!id) return undefined;
  return CHAT_SKIN_CATALOG.find((s) => s.id === id);
}

export function findAvatarFrame(id: string | null | undefined): ChatDecoDef | undefined {
  if (!id) return undefined;
  return AVATAR_FRAME_CATALOG.find((s) => s.id === id);
}

export function findBubbleDeco(id: string | null | undefined): ChatDecoDef | undefined {
  if (!id) return undefined;
  return BUBBLE_DECO_CATALOG.find((s) => s.id === id);
}

export function findVipTitle(id: string | null | undefined): ChatDecoDef | undefined {
  if (!id) return undefined;
  return VIP_TITLE_CATALOG.find((s) => s.id === id);
}

export interface ResolvedCosmetics {
  skinId: string;
  avatarFrame: string;
  bubbleDeco: string;
  title: string;
}

// 按会员状态计算实际生效装扮：非会员回落到免费默认项（数据库保留用户历史选择）
export function resolveEffectiveCosmetics(
  raw: { skinId?: string | null; avatarFrame?: string | null; bubbleDeco?: string | null; title?: string | null },
  isVip: boolean,
): ResolvedCosmetics {
  const skin = findChatSkin(raw.skinId);
  const frame = findAvatarFrame(raw.avatarFrame);
  const deco = findBubbleDeco(raw.bubbleDeco);
  const title = findVipTitle(raw.title);
  return {
    skinId: skin && (isVip || !skin.vipOnly) ? skin.id : DEFAULT_SKIN_ID,
    avatarFrame: frame && (isVip || !frame.vipOnly) ? frame.id : DEFAULT_AVATAR_FRAME,
    bubbleDeco: deco && (isVip || !deco.vipOnly) ? deco.id : DEFAULT_BUBBLE_DECO,
    title: title && (isVip || !title.vipOnly) ? title.id : DEFAULT_TITLE,
  };
}

export function normalizeCosmeticsRaw(raw: {
  skinId?: string | null;
  avatarFrame?: string | null;
  bubbleDeco?: string | null;
  title?: string | null;
}): ResolvedCosmetics {
  const skin = findChatSkin(raw.skinId);
  const frame = findAvatarFrame(raw.avatarFrame);
  const deco = findBubbleDeco(raw.bubbleDeco);
  const title = findVipTitle(raw.title);
  return {
    skinId: skin?.id ?? DEFAULT_SKIN_ID,
    avatarFrame: frame?.id ?? DEFAULT_AVATAR_FRAME,
    bubbleDeco: deco?.id ?? DEFAULT_BUBBLE_DECO,
    title: title?.id ?? DEFAULT_TITLE,
  };
}
