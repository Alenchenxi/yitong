import type { Prisma } from '@prisma/client';

// P12 资料主页领域工具（auth 用户设置 / follow 个人主页共用）
// 仅做纯函数：字段归一化、校验、年龄/诚意度/VIP 计算、数字 ID 脱敏。

export interface HobbyCategory {
  type: number;
  name: string;
  tagName: string;
  value: string[];
}

// duoduo personalInfo 的 7 个爱好分类（固定 type 1-7）
export const HOBBY_CATEGORIES: ReadonlyArray<{ type: number; name: string; tagName: string }> = [
  { type: 1, name: '电影/电影人', tagName: '电影' },
  { type: 2, name: '音乐/音乐人', tagName: '音乐' },
  { type: 3, name: '书籍/作家', tagName: '书籍' },
  { type: 4, name: '美食', tagName: '美食' },
  { type: 5, name: '旅行地', tagName: '旅游' },
  { type: 6, name: '运动', tagName: '运动' },
  { type: 7, name: '日常爱好', tagName: '爱好' },
];

export const MBTI_LIST: readonly string[] = [
  'ISTJ', 'ISFJ', 'INFJ', 'INTJ',
  'ISTP', 'ISFP', 'INFP', 'INTP',
  'ESTP', 'ESFP', 'ENFP', 'ENTP',
  'ESTJ', 'ESFJ', 'ENFJ', 'ENTJ',
];

export const GENDERS = ['male', 'female', 'other'] as const;

export const HEIGHT_MIN = 100;
export const HEIGHT_MAX = 299;
export const WEIGHT_MIN = 30;
export const WEIGHT_MAX = 149;
export const MAX_HOBBY_TAGS = 20;
export const MAX_HOBBY_TAG_LEN = 20;
export const MAX_HOMETOWN_LEN = 50;
export const MAX_SIGNATURE_LEN = 140;
export const MAX_SCHOOL_LEN = 50;

const BIRTHDAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function shanghaiToday(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function isValidGender(value: string | null | undefined): boolean {
  return typeof value === 'string' && (GENDERS as readonly string[]).includes(value.trim());
}

export function isValidMbti(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  return MBTI_LIST.includes(value.trim().toUpperCase());
}

// 生日：合法 YYYY-MM-DD，不早于 1900-01-01，不晚于今天（北京时间）
export function isValidBirthday(value: string | null | undefined): boolean {
  if (typeof value !== 'string' || !BIRTHDAY_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y
    || dt.getUTCMonth() !== m - 1
    || dt.getUTCDate() !== d
  ) {
    return false;
  }
  if (value < '1900-01-01') return false;
  return value <= shanghaiToday();
}

export function computeAge(birthday: string | null | undefined, now = new Date()): number | null {
  if (!isValidBirthday(birthday)) return null;
  const [y, m, d] = (birthday as string).split('-').map(Number);
  const nowShanghai = new Date(now.getTime() + 8 * 3600 * 1000);
  const ny = nowShanghai.getUTCFullYear();
  const nm = nowShanghai.getUTCMonth() + 1;
  const nd = nowShanghai.getUTCDate();
  let age = ny - (y as number);
  if (nm < (m as number) || (nm === m && nd < (d as number))) age -= 1;
  if (age < 0 || age > 150) return null;
  return age;
}

// 爱好 JSON 归一化：只保留合法分类、去重、裁剪长度
export function normalizeHobbies(raw: Prisma.JsonValue | null | undefined): HobbyCategory[] {
  if (!Array.isArray(raw)) return [];
  const map = new Map<number, HobbyCategory>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const type = typeof rec.type === 'number' ? rec.type : Number(rec.type);
    const preset = HOBBY_CATEGORIES.find((c) => c.type === type);
    if (!preset) continue;
    const values = Array.isArray(rec.value)
      ? rec.value
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim().slice(0, MAX_HOBBY_TAG_LEN))
          .filter(Boolean)
      : [];
    const unique = Array.from(new Set(values)).slice(0, MAX_HOBBY_TAGS);
    const existing = map.get(preset.type);
    if (existing) {
      existing.value = Array.from(new Set([...existing.value, ...unique])).slice(0, MAX_HOBBY_TAGS);
    } else {
      map.set(preset.type, { ...preset, value: unique });
    }
  }
  return HOBBY_CATEGORIES
    .map((preset) => map.get(preset.type))
    .filter((item): item is HobbyCategory => !!item);
}

export interface SincerityInput {
  birthday?: string | null;
  hometown?: string | null;
  height?: number | null;
  weight?: number | null;
  mbti?: string | null;
  hobbies?: HobbyCategory[];
  signature?: string | null;
}

// 诚意度（对齐 duoduo basicInfo 口径，满分 100 封顶）：
// 生日 10 + 家乡 10 + 身高 5 + 体重 5 + MBTI 5 + 每类已填爱好 10 + 签名 15
export function computeSincerity(profile: SincerityInput): number {
  let score = 0;
  if (isValidBirthday(profile.birthday)) score += 10;
  if (profile.hometown && profile.hometown.trim()) score += 10;
  if (typeof profile.height === 'number') score += 5;
  if (typeof profile.weight === 'number') score += 5;
  if (isValidMbti(profile.mbti)) score += 5;
  for (const category of profile.hobbies ?? []) {
    if (Array.isArray(category.value) && category.value.length > 0) score += 10;
  }
  if (profile.signature && profile.signature.trim()) score += 15;
  return Math.min(100, score);
}

// VIP 生效判断：与 P4 主题 isVipUser 字段口径兼容（vipLevel > 0 且未过期）
export function isVipActive(
  user: { vipLevel?: number | null; vipExpireAt?: Date | null },
  now = new Date(),
): boolean {
  if (!user.vipLevel || user.vipLevel <= 0) return false;
  if (user.vipExpireAt && user.vipExpireAt.getTime() <= now.getTime()) return false;
  return true;
}

// 数字 ID 脱敏展示：隐藏中间位（保留首 3 位与末 2 位），前端含 * 不可复制
export function maskNumberId(numberId: number | null | undefined): string {
  if (numberId === null || numberId === undefined) return '';
  const raw = String(numberId);
  if (raw.length <= 4) return `${raw.slice(0, 1)}***`;
  return `${raw.slice(0, 3)}***${raw.slice(-2)}`;
}
