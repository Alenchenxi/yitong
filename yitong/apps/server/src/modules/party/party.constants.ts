// P10 攒局常量（对齐逆向 pages/party + packagesParty）
// 攒局与 Activity 不共模型：轻量帖 + 席位；人品消耗走 points.service（P1 账户/流水，不透支）

export interface PartyTagDef {
  id: number;
  name: string;
  color: string;
  badge: string;
}

// 对齐逆向 releaseParty 的「活动主题」标签与特别加价口径：
// 拼车/拼单/运动/旅行 不触发人数修改加价；其余标签修改默认人数（男2女2 / 不限4）需额外人品
export const PARTY_TAGS: readonly PartyTagDef[] = [
  { id: 1, name: '拼车', color: '#F3764C', badge: '车' },
  { id: 2, name: '拼单', color: '#F9C801', badge: '单' },
  { id: 3, name: '运动', color: '#01A968', badge: '动' },
  { id: 4, name: '旅行', color: '#41B8B3', badge: '旅' },
  { id: 5, name: '自习', color: '#5D81D0', badge: '学' },
  { id: 6, name: '电影', color: '#EC7A77', badge: '影' },
  { id: 7, name: '聚餐', color: '#F3764C', badge: '餐' },
  { id: 8, name: '游戏', color: '#7557CB', badge: '游' },
];

export const PARTY_FREE_COST_TAGS: readonly string[] = ['拼车', '拼单', '运动', '旅行'];
export const PARTY_DEFAULT_MALE = 2;
export const PARTY_DEFAULT_FEMALE = 2;
export const PARTY_DEFAULT_FREE_TOTAL = 4;
export const PARTY_MIN_TOTAL = 2;
export const PARTY_MAX_TOTAL = 12;
export const PARTY_MAX_IMAGES = 9;
export const PARTY_MAX_CONTENT_LEN = 999;
export const PARTY_MAX_COMMENT_LEN = 500;
export const PARTY_MAX_SUPPLEMENT_LEN = 500;
export const PARTY_MAX_SUPPLEMENTS = 20;
export const PARTY_SUPPLEMENT_RATE_LIMIT = 5; // 同一用户 60 秒内最多发布补充条数
export const PARTY_MAX_REFRESH_TIMES = 3;

// P24-07 群聊形态：DOT 红点提醒 / NUM 数字提醒（默认 NUM 与现有「攒局新增 N 条消息」一致）
export const PARTY_CHAT_MODES = ['DOT', 'NUM'] as const;
export type PartyChatModeValue = (typeof PARTY_CHAT_MODES)[number];
export const PARTY_DEFAULT_CHAT_MODE: PartyChatModeValue = 'NUM';

// P24-07b 用户级攒局消息提示方式（对齐逆向「攒局通知形式」红点/数字/不显示，默认 NUM）
// 用户级 partyChatsForm 优先；旧 Party.chatMode 字段保留兼容但不再作为用户展示主口径
export const PARTY_CHATS_FORMS = ['DOT', 'NUM', 'NONE'] as const;
export type PartyChatsFormValue = (typeof PARTY_CHATS_FORMS)[number];
export const PARTY_DEFAULT_CHATS_FORM: PartyChatsFormValue = 'NUM';

// AppConfig 可配置项（后台 /admin/settings 白名单内可改）
export const PARTY_CONFIG_KEYS = {
  PUBLISH_COST: 'party.publish_cost',
  EXTRA_COST: 'party.extra_cost',
  REFRESH_COST: 'party.refresh_cost',
  EARLY_LEAVE_COST: 'party.early_leave_cost',
  LEAVE_FREE_HOURS: 'party.leave_free_hours',
  BANNER_URL: 'party.banner_url',
  BANNER_TITLE: 'party.banner_title',
} as const;

export const PARTY_CONFIG_DEFAULTS = {
  publishCost: 10,
  extraCost: 20,
  refreshCost: 50,
  earlyLeaveCost: 100,
  leaveFreeHours: 24,
  bannerUrl: '',
  bannerTitle: '攒局广场',
} as const;

export const PARTY_BANNER_URL_MAX_LEN = 500;
export const PARTY_BANNER_TITLE_MAX_LEN = 40;

// 攒局错误码段（72001-72015；已检索全库确认未占用；不占用 81xxx 人品段）
export const PARTY_ERR = {
  NOT_FOUND: [72001, '攒局不存在'] as const,
  NO_PERMISSION: [72002, '仅局长可执行该操作'] as const,
  STATE_INVALID: [72003, '当前局状态不可操作'] as const,
  FULL: [72004, '该局人已满'] as const,
  ALREADY_IN: [72005, '已在局中'] as const,
  SEAT_INVALID: [72006, '该位置不可加入或性别不符'] as const,
  NOT_MEMBER: [72007, '你不在该局中'] as const,
  HOST_CANNOT_LEAVE: [72008, '局长不能退局，可选择解散'] as const,
  PROFILE_INCOMPLETE: [72009, '入局前需要完善个人资料（性别）'] as const,
  REFRESH_LIMIT: [72010, '最多擦亮三次'] as const,
  COMMENT_NOT_FOUND: [72011, '评论不存在'] as const,
  CONTENT_EMPTY: [72012, '请填写内容'] as const,
  COUNT_INVALID: [72013, '人数设置不合法'] as const,
  SEAT_OCCUPIED: [72014, '该位置已有人'] as const,
  EXPEL_INVALID: [72015, '无法踢出该成员'] as const,
  KICKED: [72017, '你已被移出该攒局'] as const,
  CHAT_FORM_INVALID: [72018, '攒局消息提示方式不合法'] as const,
  SUPPLEMENT_NOT_FOUND: [72019, '补充内容不存在'] as const,
  SUPPLEMENT_LIMIT: [72020, '补充条数已达上限'] as const,
  SUPPLEMENT_TOO_FREQUENT: [72021, '补充过于频繁，请稍后再试'] as const,
} as const;

export function findPartyTag(tagId: number): PartyTagDef | undefined {
  return PARTY_TAGS.find((t) => t.id === tagId);
}

export function isFreeCostTag(tagName: string): boolean {
  return PARTY_FREE_COST_TAGS.includes(tagName);
}

// 发送者性别归一化：仅 male/female 可参与性别限制局（逆向 partyInfo.gender 1 男 / 2 女）
export function partyGenderOf(gender: string | null | undefined): 'male' | 'female' | null {
  if (gender === 'male' || gender === 'female') return gender;
  return null;
}
