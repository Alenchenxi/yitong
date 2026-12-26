// 主题状态与持久化（对齐 duoduo model/themeManager + app-service themeColor 定义）
// 组成：9 种纯色主题（每日随机 + 默认平台主色 #F9C801）+ 个性/VIP 主题 + 亮/暗模式（手动/跟随微信）。
// 全部状态落本地 Storage（不依赖后端 User 字段），页面通过 app.setTheme / selectThemeColor /
// selectRandomTheme / setThemeSettingType 操作，app.subscribeThemeState 广播同步。

import { resolveFestivalTheme, type FestivalRemoteConfig } from './festival-theme';

export type ThemeMode = 'light' | 'dark';
export type ThemeSettingType = 'manual' | 'system';

export interface ThemeColorOption {
  name: string;
  classPrefix: string;
  color: string;
  darkColor?: string;
  vip?: boolean;
  personality?: boolean;
  noRandom?: boolean;
}

export interface ThemePrefs {
  settingType: ThemeSettingType;
  manualValue: ThemeMode;
  colorName: string;
  randomFlag: boolean;
}

export interface ThemeState {
  theme: ThemeMode;
  onDark: boolean;
  themeColorName: string;
  themeColor: string;
  themeColorText: string;
  themeIndex: number;
  rootBackgroundColor: string;
  settingThemeType: ThemeSettingType;
  settingThemeManualValue: ThemeMode;
  randomThemeFlag: boolean;
  isVip: boolean;
  // 节日主题覆盖层（只影响运行时配色，不写回 prefs；节后自动恢复用户原主题）
  festivalActive: boolean;
  festivalKey: string;
  festivalName: string;
  festivalEndText: string;
  festivalForced: boolean;
  userThemeColorName: string;
  userThemeColorText: string;
}

export interface ThemePageData {
  theme: ThemeMode;
  onDark: boolean;
  themeColorName: string;
  themeColor: string;
  rootBackgroundColor: string;
}

// 主题定义来源：duoduo unpacked/__APP__/app-service.js themeColor；纯色 9 项（默认色改用平台主色 #F9C801）
// + 个性 21 项（vip 标记沿用逆向；新年红 eve 为无 VIP 个性主题且不参与每日随机）。
export const DEFAULT_THEME_NAME = 'yellow';
export const DEFAULT_THEME_COLOR = '#F9C801';
export const LIGHT_ROOT_BG = '#F6F7FB';
export const DARK_ROOT_BG = '#10101C';

export const THEME_COLORS: ThemeColorOption[] = [
  { name: '朵朵粉', color: '#EC7A77', classPrefix: 'pink', darkColor: '#5E3130' },
  { name: '呆呆蓝', color: '#5D81D0', classPrefix: 'blue', darkColor: '#253453' },
  { name: '果粒橙', color: '#F3764C', classPrefix: 'orange', darkColor: '#612F1E' },
  { name: '左牵黄', color: '#F9C801', classPrefix: 'yellow', darkColor: '#5E4421' },
  { name: '原谅绿', color: '#01A968', classPrefix: 'green', darkColor: '#00442A' },
  { name: '云天青', color: '#41B8B3', classPrefix: 'cyan', darkColor: '#1A4A48' },
  { name: '我太蓝', color: '#006BA9', classPrefix: 'navy', darkColor: '#002B44' },
  { name: '韵味紫', color: '#564D5E', classPrefix: 'purple', darkColor: '#221F26' },
  { name: '高级黑', color: '#30363E', classPrefix: 'black', darkColor: '#30363E' },
  { name: '清凉一夏', color: '#5EB7E8', darkColor: '#26495D', classPrefix: 'icecream', vip: true, personality: true },
  { name: '阳光海浪', color: '#099CDD', darkColor: '#06648D', classPrefix: 'seaside', vip: true, personality: true },
  { name: '万圣节', color: '#430056', darkColor: '#1B0022', classPrefix: 'halloween', vip: true, personality: true },
  { name: '动物园', color: '#FF8F27', darkColor: '#663910', classPrefix: 'zoo', vip: true, personality: true },
  { name: '贩卖机', color: '#7557CB', darkColor: '#2f2351', classPrefix: 'vending', vip: true, personality: true },
  { name: '绿茵场', color: '#46922B', darkColor: '#1c3a11', classPrefix: 'green_field', vip: true, personality: true },
  { name: '坚果', color: '#B9522A', darkColor: '#4a2111', classPrefix: 'nut', vip: true, personality: true },
  { name: '动物乐园', color: '#EA6868', darkColor: '#5e2a2a', classPrefix: 'animal', vip: true, personality: true },
  { name: '像素游戏', color: '#BC6574', darkColor: '#4b282e', classPrefix: 'pixel', vip: true, personality: true },
  { name: '新年红', color: '#E74A43', darkColor: '#5c1e1b', classPrefix: 'eve', noRandom: true, personality: true },
  { name: '霓虹', color: '#4A515A', darkColor: '#1e2024', classPrefix: 'neon', vip: true, personality: true },
  { name: '赛博朋克', color: '#416984', darkColor: '#1a2a35', classPrefix: 'cyberpunk', vip: true, personality: true },
  { name: '可爱', color: '#F7B95C', darkColor: '#634a25', classPrefix: 'cute', vip: true, personality: true },
  { name: '复古游戏', color: '#706E6E', darkColor: '#2d2c2c', classPrefix: 'game', vip: true, personality: true },
  { name: '极简 - 暖', color: '#EC9B9E', darkColor: '#5e3e3f', classPrefix: 'simple_warm', vip: true, personality: true },
  { name: '极简 - 冷', color: '#8A9BAC', darkColor: '#373e45', classPrefix: 'simple_cold', vip: true, personality: true },
  { name: '乳制品', color: '#65AADE', darkColor: '#284459', classPrefix: 'milk', vip: true, personality: true },
  { name: '岁岁平安', color: '#EC7A78', darkColor: '#5e3130', classPrefix: 'break', vip: true, personality: true },
  { name: '纵享丝滑', color: '#A06749', darkColor: '#40291d', classPrefix: 'sihua', vip: true, personality: true },
  { name: 'V我50', color: '#5F0906', darkColor: '#260402', classPrefix: 'hamburger', vip: true, personality: true },
  { name: '爱吃寿司', color: '#2A366B', darkColor: '#11162B', classPrefix: 'sushi', vip: true, personality: true },
];

export const PURE_THEMES: ThemeColorOption[] = THEME_COLORS.filter((item) => !item.personality);
export const PERSONALITY_THEMES: ThemeColorOption[] = THEME_COLORS.filter((item) => item.personality);

const STORAGE_THEME = 'yt_theme'; // 旧键：解析后的 light/dark，保留兼容
const STORAGE_THEME_TYPE = 'yt_theme_type';
const STORAGE_THEME_MANUAL = 'yt_theme_manual_value';
const STORAGE_THEME_COLOR = 'yt_theme_color_name';
const STORAGE_RANDOM_FLAG = 'yt_theme_random_flag';
const STORAGE_RANDOM_LIST = 'yt_theme_random_list';
const STORAGE_RANDOM_INDEX = 'yt_theme_random_index';
const STORAGE_RANDOM_DAY = 'yt_theme_random_day';
const STORAGE_VIP_STATE = 'yt_vip_state';
// 隐藏调试键：'off' 关闭节日覆盖；填节日 key 强制该节日生效（仅本地调试用）
const STORAGE_FESTIVAL_DEBUG = 'yt_theme_festival_debug';

export function getThemeOption(name: string): ThemeColorOption | undefined {
  return THEME_COLORS.find((item) => item.classPrefix === name);
}

export function getThemeIndex(name: string): number {
  const index = THEME_COLORS.findIndex((item) => item.classPrefix === name);
  return index < 0 ? 0 : index;
}

function readStorage<T>(key: string): T | '' {
  try {
    return wx.getStorageSync(key) as T | '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: unknown): void {
  try {
    wx.setStorageSync(key, value);
  } catch {
    // 容错：Storage 写入失败不阻断主题切换
  }
}

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark';
}

export function resolveSystemTheme(): ThemeMode {
  try {
    const info = wx.getSystemInfoSync() as { theme?: string };
    return info.theme === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveThemeMode(type: ThemeSettingType, manualValue: ThemeMode, systemTheme?: ThemeMode): ThemeMode {
  if (type === 'system') return systemTheme ?? resolveSystemTheme();
  return isThemeMode(manualValue) ? manualValue : 'light';
}

// VIP 判定：P12 接入 VIP 字段后按字段（vip / isVip / vipState / vip_state / vipLevel）生效；
// 用户字段与本地 yt_vip_state 均无 VIP 标记时 fail-closed 返回 false（不默认放行 VIP 皮肤），
// 本地可写 yt_vip_state 覆盖仅作开发预览用。
export function isVipUser(user: unknown): boolean {
  if (user && typeof user === 'object') {
    const record = user as Record<string, unknown>;
    const raw = record.vip ?? record.isVip ?? record.vipState ?? record.vip_state ?? record.vipLevel;
    if (raw !== undefined && raw !== null) {
      if (typeof raw === 'boolean') return raw;
      if (typeof raw === 'number') return raw > 0;
      if (typeof raw === 'string') return raw === 'true' || raw === '1' || Number(raw) > 0;
    }
  }
  const stored = readStorage<unknown>(STORAGE_VIP_STATE);
  if (stored !== '' && stored !== undefined && stored !== null) {
    if (typeof stored === 'boolean') return stored;
    if (typeof stored === 'number') return stored > 0;
    if (typeof stored === 'string') return stored === 'true' || stored === '1' || Number(stored) > 0;
  }
  return false;
}

export function readThemePrefs(): ThemePrefs {
  const rawType = readStorage<string>(STORAGE_THEME_TYPE);
  const settingType: ThemeSettingType = rawType === 'system' ? 'system' : 'manual';
  const rawManual = readStorage<string>(STORAGE_THEME_MANUAL);
  const legacyResolved = readStorage<string>(STORAGE_THEME);
  const manualValue: ThemeMode = isThemeMode(rawManual)
    ? rawManual
    : (legacyResolved === 'dark' ? 'dark' : 'light');
  const rawColor = readStorage<string>(STORAGE_THEME_COLOR);
  const colorName = typeof rawColor === 'string' && getThemeOption(rawColor) ? rawColor : DEFAULT_THEME_NAME;
  const randomFlag = readStorage<boolean>(STORAGE_RANDOM_FLAG) === true;
  return { settingType, manualValue, colorName, randomFlag };
}

export function writeThemePrefs(prefs: ThemePrefs): void {
  writeStorage(STORAGE_THEME_TYPE, prefs.settingType);
  writeStorage(STORAGE_THEME_MANUAL, prefs.manualValue);
  writeStorage(STORAGE_THEME_COLOR, prefs.colorName);
  writeStorage(STORAGE_RANDOM_FLAG, prefs.randomFlag);
}

export function readFestivalDebugValue(): string {
  const raw = readStorage<unknown>(STORAGE_FESTIVAL_DEBUG);
  return typeof raw === 'string' ? raw : '';
}

// 当前远程配置 + 调试键下的节日解析签名：供 app 判断远端配置变化是否真正影响生效结果
export function resolveFestivalSignature(
  config: FestivalRemoteConfig | null,
  now: Date = new Date(),
): string {
  const festival = resolveFestivalTheme(now, readFestivalDebugValue(), config);
  if (!festival) return '';
  return `${festival.key}:${festival.forced ? 'forced' : 'auto'}`;
}

// 节日覆盖层：只改主题色系（浅/暗各自变体）与展示名，亮暗/背景/VIP/随机标记保留用户原值；
// 不写任何 Storage，节后（或调试键 off / 远程关闭）自动回落到用户原主题。
function applyFestivalTheme(
  base: ThemeState,
  now: Date,
  festivalConfig?: FestivalRemoteConfig | null,
): ThemeState {
  const festival = resolveFestivalTheme(now, readFestivalDebugValue(), festivalConfig);
  if (!festival) {
    return {
      ...base,
      festivalActive: false,
      festivalKey: '',
      festivalName: '',
      festivalEndText: '',
      festivalForced: false,
      userThemeColorName: base.themeColorName,
      userThemeColorText: base.themeColorText,
    };
  }
  return {
    ...base,
    themeColorName: `festival-${festival.palette}`,
    themeColor: base.onDark ? festival.darkColor : festival.lightColor,
    themeColorText: festival.name,
    festivalActive: true,
    festivalKey: festival.key,
    festivalName: festival.name,
    festivalEndText: festival.endText,
    festivalForced: festival.forced === true,
    userThemeColorName: base.themeColorName,
    userThemeColorText: base.themeColorText,
  };
}

export function buildThemeState(
  prefs: ThemePrefs,
  systemTheme: ThemeMode,
  user: unknown,
  now: Date = new Date(),
  festivalConfig?: FestivalRemoteConfig | null,
): ThemeState {
  const theme = resolveThemeMode(prefs.settingType, prefs.manualValue, systemTheme);
  const vip = isVipUser(user);
  let option = getThemeOption(prefs.colorName) ?? getThemeOption(DEFAULT_THEME_NAME)!;
  if (option.vip && !vip) {
    option = getThemeOption(DEFAULT_THEME_NAME)!;
  }
  const themeColor = theme === 'dark' && option.darkColor ? option.darkColor : option.color;
  const base: ThemeState = {
    theme,
    onDark: theme === 'dark',
    themeColorName: option.classPrefix,
    themeColor,
    themeColorText: option.name,
    themeIndex: getThemeIndex(option.classPrefix),
    rootBackgroundColor: theme === 'dark' ? DARK_ROOT_BG : LIGHT_ROOT_BG,
    settingThemeType: prefs.settingType,
    settingThemeManualValue: prefs.manualValue,
    randomThemeFlag: prefs.randomFlag,
    isVip: vip,
    festivalActive: false,
    festivalKey: '',
    festivalName: '',
    festivalEndText: '',
    festivalForced: false,
    userThemeColorName: option.classPrefix,
    userThemeColorText: option.name,
  };
  return applyFestivalTheme(base, now, festivalConfig);
}

export function getRandomEligibleNames(): string[] {
  return THEME_COLORS
    .filter((item) => !item.vip && !item.noRandom)
    .map((item) => item.classPrefix);
}

export function shuffle<T>(list: T[]): T[] {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}

export function todayKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// 用户主动开启「每日随机」：重洗纯色池并从第 1 个开始
export function startRandomTheme(): string {
  const list = shuffle(getRandomEligibleNames());
  const picked = list[0] ?? DEFAULT_THEME_NAME;
  writeStorage(STORAGE_RANDOM_LIST, list);
  writeStorage(STORAGE_RANDOM_INDEX, 0);
  writeStorage(STORAGE_RANDOM_DAY, todayKey());
  writeStorage(STORAGE_RANDOM_FLAG, true);
  return picked;
}

// 每日随机推进：跨天后按打乱后的纯色池顺次取下一个（池子用完重洗），当天不变
export function advanceDailyRandomIfNeeded(now: Date = new Date()): string | null {
  const flag = readStorage<boolean>(STORAGE_RANDOM_FLAG) === true;
  if (!flag) return null;
  const eligible = getRandomEligibleNames();
  if (eligible.length === 0) return null;
  const today = todayKey(now);
  const lastDay = readStorage<string>(STORAGE_RANDOM_DAY);
  let list = readStorage<string[]>(STORAGE_RANDOM_LIST);
  if (!Array.isArray(list)) list = [];
  list = list.filter((name) => eligible.includes(name));
  if (list.length === 0) {
    list = shuffle(eligible);
    writeStorage(STORAGE_RANDOM_LIST, list);
    writeStorage(STORAGE_RANDOM_INDEX, 0);
    writeStorage(STORAGE_RANDOM_DAY, today);
    return list[0] ?? null;
  }
  let index = Number(readStorage<number>(STORAGE_RANDOM_INDEX));
  if (!Number.isInteger(index) || index < 0 || index >= list.length) index = 0;
  if (!lastDay) {
    writeStorage(STORAGE_RANDOM_DAY, today);
  } else if (lastDay !== today) {
    if (index >= list.length - 1) {
      list = shuffle(eligible);
      index = 0;
      writeStorage(STORAGE_RANDOM_LIST, list);
    } else {
      index += 1;
    }
    writeStorage(STORAGE_RANDOM_INDEX, index);
    writeStorage(STORAGE_RANDOM_DAY, today);
  }
  return list[index] ?? list[0] ?? null;
}

// 导航栏标题颜色按背景色亮度选择黑/白（浅色纯色主题取黑字，深色主题取白字）
function resolveNavFrontColor(color: string, onDark: boolean): '#ffffff' | '#000000' {
  const normalized = color.replace('#', '');
  if (normalized.length === 6) {
    const r = parseInt(normalized.slice(0, 2), 16);
    const g = parseInt(normalized.slice(2, 4), 16);
    const b = parseInt(normalized.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      return luminance > 170 ? '#000000' : '#ffffff';
    }
  }
  return onDark ? '#ffffff' : '#000000';
}

export function applyThemeChrome(state: Pick<ThemeState, 'themeColor' | 'onDark' | 'rootBackgroundColor'>): void {
  // 无页面栈时（App onLaunch 阶段）跳过，避免 setNavigationBarColor fail 告警
  try {
    if (typeof getCurrentPages !== 'function' || getCurrentPages().length === 0) return;
  } catch {
    return;
  }
  const frontColor = resolveNavFrontColor(state.themeColor, state.onDark);
  try {
    wx.setNavigationBarColor({
      frontColor,
      backgroundColor: state.themeColor,
      animation: { duration: 0, timingFunc: 'linear' },
    });
  } catch {
    // 忽略非页面上下文调用
  }
  try {
    wx.setBackgroundColor({
      backgroundColor: state.rootBackgroundColor,
      backgroundColorTop: state.rootBackgroundColor,
      backgroundColorBottom: state.rootBackgroundColor,
    });
  } catch {
    // 低版本基础库容错
  }
}

export function themePageInitData(): ThemePageData {
  return {
    theme: 'light',
    onDark: false,
    themeColorName: DEFAULT_THEME_NAME,
    themeColor: DEFAULT_THEME_COLOR,
    rootBackgroundColor: LIGHT_ROOT_BG,
  };
}

interface ThemeAppLike {
  getThemeState(): ThemeState;
  subscribeThemeState(listener: (state: ThemeState) => void): () => void;
}

// 页面接入：onLoad 绑定，onUnload 调用返回的退订函数；同步主题数据 + 导航栏/窗口背景
export function bindThemePage(page: { setData: (data: Record<string, unknown>) => void }): () => void {
  const app = getApp<ThemeAppLike>();
  const apply = (state: ThemeState): void => {
    page.setData({
      theme: state.theme,
      onDark: state.onDark,
      themeColorName: state.themeColorName,
      themeColor: state.themeColor,
      rootBackgroundColor: state.rootBackgroundColor,
    });
    applyThemeChrome(state);
  };
  return app.subscribeThemeState(apply);
}

export { STORAGE_THEME };
