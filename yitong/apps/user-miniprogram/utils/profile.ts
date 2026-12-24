// P12 资料主页前端口径（对齐 duoduo packagesParty/personalInfo）：
// 7 类爱好、16 型 MBTI、身高/体重范围、性别映射、诚意度前端实时预算。

export interface HobbyCategoryItem {
  type: number;
  name: string;
  tagName: string;
  value: string[];
}

export const HOBBY_CATEGORIES: ReadonlyArray<{ type: number; name: string; tagName: string }> = [
  { type: 1, name: '电影/电影人', tagName: '电影' },
  { type: 2, name: '音乐/音乐人', tagName: '音乐' },
  { type: 3, name: '书籍/作家', tagName: '书籍' },
  { type: 4, name: '美食', tagName: '美食' },
  { type: 5, name: '旅行地', tagName: '旅游' },
  { type: 6, name: '运动', tagName: '运动' },
  { type: 7, name: '日常爱好', tagName: '爱好' },
];

export const MBTI_LIST: string[] = [
  'ISTJ', 'ISFJ', 'INFJ', 'INTJ',
  'ISTP', 'ISFP', 'INFP', 'INTP',
  'ESTP', 'ESFP', 'ENFP', 'ENTP',
  'ESTJ', 'ESFJ', 'ENFJ', 'ENTJ',
];

export const GENDERS: ReadonlyArray<{ value: 'male' | 'female'; label: string }> = [
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
];

export const HEIGHT_RANGE: number[] = Array.from({ length: 200 }, (_, i) => 100 + i); // 100-299cm（对齐后端 HEIGHT_MAX）
export const WEIGHT_RANGE: number[] = Array.from({ length: 120 }, (_, i) => 30 + i); // 30-149kg（对齐后端 WEIGHT_MAX）

export const MAX_HOBBY_TAGS = 20;
export const MAX_HOBBY_TAG_LEN = 20;
export const MAX_SIGNATURE_LEN = 140;

export function genderLabel(value: string | null | undefined): string {
  if (value === 'male') return '男';
  if (value === 'female') return '女';
  if (value === 'other') return '其他';
  return '';
}

export function isValidBirthday(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// 诚意度（与服务端 computeSincerity 同口径，满分 100 封顶）
export function computeSincerity(input: {
  birthday?: string | null;
  hometown?: string | null;
  height?: number | null;
  weight?: number | null;
  mbti?: string | null;
  hobbies?: HobbyCategoryItem[];
  signature?: string | null;
}): number {
  let score = 0;
  if (input.birthday && isValidBirthday(input.birthday)) score += 10;
  if (input.hometown && input.hometown.trim()) score += 10;
  if (typeof input.height === 'number') score += 5;
  if (typeof input.weight === 'number') score += 5;
  if (input.mbti && MBTI_LIST.includes(input.mbti.toUpperCase())) score += 5;
  for (const category of input.hobbies ?? []) {
    if (Array.isArray(category.value) && category.value.length > 0) score += 10;
  }
  if (input.signature && input.signature.trim()) score += 15;
  return Math.min(100, score);
}

// 最近访客时间：今天 HH:mm / 昨天 HH:mm / MM-DD HH:mm
export function formatVisitTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
  if (sameDay) return `今天 ${hm}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (
    d.getFullYear() === yesterday.getFullYear()
    && d.getMonth() === yesterday.getMonth()
    && d.getDate() === yesterday.getDate()
  ) {
    return `昨天 ${hm}`;
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}
