// 管理端节日主题配置：强制指定节日的 key 白名单。
// 与小程序 stores/festival-theme.ts FESTIVAL_RULES 的 key 一一对应（新增节日时两边同步，smoke 交叉校验）。
export const FESTIVAL_THEME_KEYS = [
  'new-year',
  'spring-festival',
  'valentine',
  'lantern-festival',
  'labor-day',
  'dragon-boat',
  'qixi',
  'mid-autumn',
  'national-day',
  'christmas',
] as const;

export type FestivalThemeKey = (typeof FESTIVAL_THEME_KEYS)[number];

export function isFestivalThemeKey(value: unknown): value is FestivalThemeKey {
  return typeof value === 'string' && (FESTIVAL_THEME_KEYS as readonly string[]).includes(value);
}
