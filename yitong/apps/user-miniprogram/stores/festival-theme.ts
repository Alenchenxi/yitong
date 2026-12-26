// 节日主题日期表与解析（纯本地、无 Storage 读写；Storage 调试键由 stores/theme.ts 读取）。
// 只覆盖主题色系，不覆盖亮/暗模式与用户原主题选择；覆盖层不写回 yt_theme_* prefs。
// 色值与 app.wxss 的 .theme-color-festival-<palette> 一一对应（浅色主色 vs #1D2129 >= 4.5，
// 暗色变体 vs #E8E8F0 >= 4.5）。

export type FestivalPaletteKey = 'red-gold' | 'pink' | 'gold-orange' | 'teal-green' | 'pine-green';

export interface FestivalPaletteColors {
  light: { color: string; dark: string; light: string; lighter: string };
  dark: { color: string; dark: string; lightRgba: string; lighterRgba: string };
}

export const FESTIVAL_PALETTES: Record<FestivalPaletteKey, FestivalPaletteColors> = {
  'red-gold': {
    light: { color: '#EE5B54', dark: '#8F1D17', light: '#FCECEB', lighter: '#FEF6F5' },
    dark: { color: '#7A2620', dark: '#5E1C17', lightRgba: 'rgba(238, 91, 84, 0.18)', lighterRgba: 'rgba(238, 91, 84, 0.08)' },
  },
  pink: {
    light: { color: '#F07CA0', dark: '#9C2F55', light: '#FDEBF0', lighter: '#FEF6F8' },
    dark: { color: '#7A3A56', dark: '#5C2B40', lightRgba: 'rgba(240, 124, 160, 0.18)', lighterRgba: 'rgba(240, 124, 160, 0.08)' },
  },
  'gold-orange': {
    light: { color: '#F5A623', dark: '#7A4A00', light: '#FEF1DF', lighter: '#FFF9F2' },
    dark: { color: '#7A4A12', dark: '#5C370D', lightRgba: 'rgba(245, 166, 35, 0.18)', lighterRgba: 'rgba(245, 166, 35, 0.08)' },
  },
  'teal-green': {
    light: { color: '#2BB6A3', dark: '#0E5E52', light: '#E3F5F2', lighter: '#F2FAF9' },
    dark: { color: '#14564C', dark: '#0E4039', lightRgba: 'rgba(43, 182, 163, 0.18)', lighterRgba: 'rgba(43, 182, 163, 0.08)' },
  },
  'pine-green': {
    light: { color: '#34A873', dark: '#145C3A', light: '#E4F3EC', lighter: '#F2F9F5' },
    dark: { color: '#1B4D35', dark: '#143A28', lightRgba: 'rgba(52, 168, 115, 0.18)', lighterRgba: 'rgba(52, 168, 115, 0.08)' },
  },
};

export interface FestivalRule {
  key: string;
  name: string;
  palette: FestivalPaletteKey;
  // 有 year：仅该年生效（农历节日按公历日期预置）；无 year：公历节日每年生效。
  year?: number;
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
}

// 首批节日（2026-12-26）：公历节日 + 2027 农历预置（除夕至初七 / 元宵 / 端午 / 七夕 / 中秋）。
// 2028 农历预置见下方 FESTIVAL_LUNAR_EXTRA_WINDOWS（key 与白名单不变）。
// 元旦窗口含 12-31 与次年 01-01~01-03（跨年合并）；圣诞 12-24~12-25。
export const FESTIVAL_RULES: FestivalRule[] = [
  { key: 'new-year', name: '跨年/元旦', palette: 'red-gold', startMonth: 12, startDay: 31, endMonth: 1, endDay: 3 },
  { key: 'spring-festival', name: '春节', palette: 'red-gold', year: 2027, startMonth: 2, startDay: 5, endMonth: 2, endDay: 12 },
  { key: 'valentine', name: '情人节', palette: 'pink', startMonth: 2, startDay: 14, endMonth: 2, endDay: 14 },
  { key: 'lantern-festival', name: '元宵节', palette: 'gold-orange', year: 2027, startMonth: 2, startDay: 20, endMonth: 2, endDay: 20 },
  { key: 'labor-day', name: '劳动节', palette: 'red-gold', startMonth: 5, startDay: 1, endMonth: 5, endDay: 5 },
  { key: 'dragon-boat', name: '端午节', palette: 'teal-green', year: 2027, startMonth: 6, startDay: 9, endMonth: 6, endDay: 9 },
  { key: 'qixi', name: '七夕节', palette: 'pink', year: 2027, startMonth: 8, startDay: 8, endMonth: 8, endDay: 8 },
  { key: 'mid-autumn', name: '中秋节', palette: 'gold-orange', year: 2027, startMonth: 9, startDay: 15, endMonth: 9, endDay: 15 },
  { key: 'national-day', name: '国庆节', palette: 'red-gold', startMonth: 10, startDay: 1, endMonth: 10, endDay: 7 },
  { key: 'christmas', name: '圣诞节', palette: 'pine-green', startMonth: 12, startDay: 24, endMonth: 12, endDay: 25 },
];

export interface FestivalWindow {
  year: number;
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
}

// 2028 农历节日公历日期预置（2028 年闰五月；正月初一 2028-01-26，除夕 01-25）：
// 春节 01-25~02-01（除夕至初七，与 2027 同为 8 天）/ 元宵 02-09 / 端午 05-28 / 七夕 08-26 / 中秋 10-03。
// key 与 FESTIVAL_RULES / 服务端白名单一致（白名单固定 10 个 key，不新增 key）。
// 2028-10-03 中秋落在国庆 10-01~10-07 窗口内，按「开始日期升序」冲突裁决日期命中取国庆；
// 中秋仍可经调试键或管理端强制指定生效。
export const FESTIVAL_LUNAR_EXTRA_WINDOWS: Record<string, FestivalWindow[]> = {
  'spring-festival': [{ year: 2028, startMonth: 1, startDay: 25, endMonth: 2, endDay: 1 }],
  'lantern-festival': [{ year: 2028, startMonth: 2, startDay: 9, endMonth: 2, endDay: 9 }],
  'dragon-boat': [{ year: 2028, startMonth: 5, startDay: 28, endMonth: 5, endDay: 28 }],
  'qixi': [{ year: 2028, startMonth: 8, startDay: 26, endMonth: 8, endDay: 26 }],
  'mid-autumn': [{ year: 2028, startMonth: 10, startDay: 3, endMonth: 10, endDay: 3 }],
};

export interface FestivalOccurrence {
  rule: FestivalRule;
  start: Date;
  end: Date;
}

export interface FestivalThemeResolution {
  key: string;
  name: string;
  palette: FestivalPaletteKey;
  colors: FestivalPaletteColors;
  startDate: string;
  endDate: string;
  endText: string;
  lightColor: string;
  darkColor: string;
  // true=强制指定（调试键或管理端强制指定），不按日期自动到期，主题页提示文案区分
  forced: boolean;
}

// 管理端远程配置（services/app-config 下发）：enabled=false 关闭全部节日覆盖；forcedFestivalKey 非空强制该节日
export interface FestivalRemoteConfig {
  festivalThemeEnabled?: boolean;
  forcedFestivalKey?: string;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function localDate(year: number, month: number, day: number): Date {
  return new Date(year, month - 1, day);
}

function crossesYear(rule: FestivalRule): boolean {
  return rule.startMonth > rule.endMonth || (rule.startMonth === rule.endMonth && rule.startDay > rule.endDay);
}

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatMonthDayText(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function windowCrossesYear(window: FestivalWindow): boolean {
  return (
    window.startMonth > window.endMonth
    || (window.startMonth === window.endMonth && window.startDay > window.endDay)
  );
}

function occurrenceFromWindow(rule: FestivalRule, window: FestivalWindow): FestivalOccurrence {
  const start = localDate(window.year, window.startMonth, window.startDay);
  const end = localDate(
    windowCrossesYear(window) ? window.year + 1 : window.year,
    window.endMonth,
    window.endDay,
  );
  return { rule, start, end };
}

// 有 year 的农历节日：主窗口在 rule 字段 + 额外年份窗口在 FESTIVAL_LUNAR_EXTRA_WINDOWS
function lunarWindowsFor(rule: FestivalRule): FestivalWindow[] {
  if (rule.year === undefined) return [];
  const windows: FestivalWindow[] = [{
    year: rule.year,
    startMonth: rule.startMonth,
    startDay: rule.startDay,
    endMonth: rule.endMonth,
    endDay: rule.endDay,
  }];
  const extra = FESTIVAL_LUNAR_EXTRA_WINDOWS[rule.key];
  if (extra) windows.push(...extra);
  return windows;
}

function occurrenceFor(rule: FestivalRule, date: Date): FestivalOccurrence | null {
  const today = startOfDay(date);
  if (rule.year !== undefined) {
    for (const window of lunarWindowsFor(rule)) {
      const occurrence = occurrenceFromWindow(rule, window);
      if (today.getTime() >= occurrence.start.getTime() && today.getTime() <= occurrence.end.getTime()) {
        return occurrence;
      }
    }
    return null;
  }
  const y = today.getFullYear();
  // 公历节日每年生效；跨年窗口（元旦）需同时看去年与今年
  for (const year of [y, y - 1, y + 1]) {
    const start = localDate(year, rule.startMonth, rule.startDay);
    const end = localDate(crossesYear(rule) ? year + 1 : year, rule.endMonth, rule.endDay);
    if (today.getTime() >= start.getTime() && today.getTime() <= end.getTime()) {
      return { rule, start, end };
    }
  }
  return null;
}

// 冲突裁决：按开始日期升序取第一条；开始日期相同按表内顺序取首条（sort 稳定）。
export function selectActiveFestival(date: Date = new Date(), rules: FestivalRule[] = FESTIVAL_RULES): FestivalOccurrence | null {
  const matches: FestivalOccurrence[] = [];
  for (const rule of rules) {
    const occurrence = occurrenceFor(rule, date);
    if (occurrence) matches.push(occurrence);
  }
  if (matches.length === 0) return null;
  matches.sort((a, b) => a.start.getTime() - b.start.getTime());
  return matches[0] ?? null;
}

function buildForcedOccurrence(rule: FestivalRule, date: Date): FestivalOccurrence {
  const today = startOfDay(date);
  let year: number;
  if (rule.year !== undefined) {
    // 多年度农历窗口：优先取当前年份窗口（如 2028 年强制春节显示 2028 档期），否则回主窗口
    const windows = lunarWindowsFor(rule);
    const selected = windows.find((window) => window.year === today.getFullYear()) ?? windows[0];
    if (selected) return occurrenceFromWindow(rule, selected);
    year = rule.year;
  } else {
    year = today.getFullYear();
    // 调试强制跨年窗口且当前处于年初时，归到上一年窗口，结束日文本保持一致
    if (crossesYear(rule) && today.getMonth() + 1 < rule.startMonth) year -= 1;
  }
  const start = localDate(year, rule.startMonth, rule.startDay);
  const end = localDate(crossesYear(rule) ? year + 1 : year, rule.endMonth, rule.endDay);
  return { rule, start, end };
}

// 优先级：本地调试键 > 管理端远程配置 > 默认日期表。
// debugValue：'off' 关闭节日覆盖；等于某节日 key 时强制该节日；其他值忽略继续看远程/日期。
// remoteConfig.enabled=false：不应用任何节日覆盖；forcedFestivalKey 命中白名单时强制该节日（未知 key 回落日期表）。
export function resolveFestivalTheme(
  date: Date = new Date(),
  debugValue?: string,
  remoteConfig?: FestivalRemoteConfig | null,
): FestivalThemeResolution | null {
  const debug = typeof debugValue === 'string' ? debugValue.trim() : '';
  if (debug === 'off') return null;
  let occurrence: FestivalOccurrence | null = null;
  let forced = false;
  if (debug) {
    const forcedRule = FESTIVAL_RULES.find((rule) => rule.key === debug);
    if (forcedRule) {
      occurrence = buildForcedOccurrence(forcedRule, date);
      forced = true;
    }
  }
  if (!occurrence && remoteConfig) {
    if (remoteConfig.festivalThemeEnabled === false) return null;
    const remoteKey = typeof remoteConfig.forcedFestivalKey === 'string'
      ? remoteConfig.forcedFestivalKey.trim()
      : '';
    if (remoteKey) {
      const remoteRule = FESTIVAL_RULES.find((rule) => rule.key === remoteKey);
      if (remoteRule) {
        occurrence = buildForcedOccurrence(remoteRule, date);
        forced = true;
      }
    }
  }
  if (!occurrence) occurrence = selectActiveFestival(date);
  if (!occurrence) return null;
  const { rule, start, end } = occurrence;
  const colors = FESTIVAL_PALETTES[rule.palette];
  return {
    key: rule.key,
    name: rule.name,
    palette: rule.palette,
    colors,
    startDate: formatDateKey(start),
    endDate: formatDateKey(end),
    endText: formatMonthDayText(end),
    lightColor: colors.light.color,
    darkColor: colors.dark.color,
    forced,
  };
}
