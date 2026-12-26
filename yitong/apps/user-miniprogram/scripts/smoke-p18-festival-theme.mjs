import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

// P18 节日主题静态契约 + 运行时行为 smoke（日期注入 / 调试键 / State 覆盖 / prefs 不落盘 / app 透传）
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function compile(file) {
  const source = read(file);
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
}

function assertBalancedWxml(name, src) {
  const noComments = src.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(noComments)) !== null) {
    const [, closing, tag, , selfClose] = m;
    if (selfClose === '/') continue;
    if (closing === '/') {
      const top = stack.pop();
      assert.equal(top, tag, `${name} WXML 标签不平衡：期望 </${top}> 实际 </${tag}>`);
    } else {
      stack.push(tag);
    }
  }
  assert.deepEqual(stack, [], `${name} WXML 标签未闭合：${stack.join(',')}`);
}

function assertWxmlClean(name, src) {
  assert.ok(
    !/\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(src)
      && !src.includes('|| []')
      && !src.includes('|| {}'),
    `${name} WXML 不得包含方法调用/数组对象字面量`,
  );
}

function hexToRgb(hex) {
  const n = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16));
}

function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ===== 1. 静态契约 =====
const appTs = read('app.ts');
const appWxss = read('app.wxss');
const themeWxml = read('pages/settings/theme/index.wxml');
const themeTs = read('pages/settings/theme/index.ts');
const themeWxss = read('pages/settings/theme/index.wxss');
const settingsWxml = read('pages/settings/index.wxml');
const settingsTs = read('pages/settings/index.ts');
const settingsWxss = read('pages/settings/index.wxss');

assertBalancedWxml('pages/settings/theme/index.wxml', themeWxml);
assertWxmlClean('pages/settings/theme/index.wxml', themeWxml);
assertBalancedWxml('pages/settings/index.wxml', settingsWxml);
assertWxmlClean('pages/settings/index.wxml', settingsWxml);
assert.ok(!/<image/.test(themeWxml) && !/<image/.test(settingsWxml), '节日主题不新增图片');

// 主题页：顶部提示条（限时生效中 + 结束日 + 恢复原主题名）+ 节日限定
assert.match(themeWxml, /wx:if="\{\{festivalActive\}\}"[\s\S]*?festival-banner/, '主题页顶部提示条受 festivalActive 控制');
assert.match(themeWxml, /节日限定/, '主题页提示条展示「节日限定」');
assert.match(themeWxml, /限时生效中/, '主题页提示条展示「限时生效中」');
assert.match(themeWxml, /\{\{festivalEndText\}\}/, '主题页提示条展示结束日');
assert.match(themeWxml, /\{\{userThemeColorText\}\}/, '主题页提示条展示恢复的原主题名');
assert.match(themeWxml, /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, '主题页根类主题契约保留');
assert.ok(!/#f9c801/i.test(themeWxss), '主题页 wxss 不残留主色 hex');

// 主题页：拦截色块 / 每日随机 / 个性主题使用并 toast；外观模式/切换方式/预览保留
assert.match(themeTs, /生效中，节日结束后自动恢复原主题/, '拦截 toast 文案一致');
assert.match(themeTs, /onThemeTap\(e: WechatMiniprogram\.TouchEvent\)\s*\{[\s\S]*?if \(this\.data\.festivalActive\)[\s\S]*?showFestivalLockedToast\(\)/, '色块点选被拦截');
assert.match(themeTs, /onRandomTap\(\)\s*\{[\s\S]*?if \(this\.data\.festivalActive\)[\s\S]*?showFestivalLockedToast\(\)/, '每日随机被拦截');
assert.match(themeTs, /onDetailConfirm\(\)\s*\{[\s\S]*?if \(this\.data\.festivalActive\)\s*\{\s*this\.showFestivalLockedToast\(\);\s*return;\s*\}/, '个性主题使用被拦截');
assert.match(themeTs, /onManualTap\(e: WechatMiniprogram\.TouchEvent\)\s*\{[\s\S]*?app\.setThemeManual\(theme\)/, '外观模式仍可切换');
assert.match(themeTs, /onThemeTypeTap\(\)\s*\{[\s\S]*?app\.setThemeSettingType\(/, '切换方式仍可切换');
assert.match(themeTs, /onVipTap\(e: WechatMiniprogram\.TouchEvent\)\s*\{[\s\S]*?this\.openDetail\(name\)/, '个性主题仍可预览');
assert.match(themeTs, /festivalActive:\s*false/, '主题页 data 初始化 festivalActive');
assert.match(themeTs, /userThemeColorText:\s*state\.userThemeColorText/, '主题页同步原主题名');

// 设置入口：节日名 + 节日限定
assert.match(settingsWxml, /wx:if="\{\{festivalActive\}\}"[^>]*class="festival-entry-tag">节日限定</, '设置入口展示「节日限定」');
assert.match(settingsWxml, /\{\{themeEntryName\}\}/, '设置入口展示节日名/原主题名');
assert.match(settingsTs, /themeEntryName:\s*state\.festivalActive \? state\.festivalName : state\.themeColorText/, '设置入口文案：节日期间取节日名');
assert.match(settingsTs, /festivalName:\s*state\.festivalName/, '设置入口同步 festivalName');
assert.ok(!/[#][0-9a-fA-F]{3,6}\b/.test(settingsWxss), '设置页 wxss 新增样式仅用主题 token');

// app.ts：globalData / getThemeState 透传，applyThemeState / onShow 刷新
for (const field of [
  'themeColorText',
  'festivalActive',
  'festivalKey',
  'festivalName',
  'festivalEndText',
  'userThemeColorName',
  'userThemeColorText',
]) {
  assert.match(appTs, new RegExp(`${field}: initialThemeState\\.${field}`), `app globalData 初始化 ${field}`);
  assert.match(appTs, new RegExp(`${field}: this\\.globalData\\.${field}`), `app getThemeState 透传 ${field}`);
  assert.match(appTs, new RegExp(`this\\.globalData\\.${field} =`), `app applyThemeState 回写 ${field}`);
}
assert.match(appTs, /onShow\(options\)[\s\S]*?this\.refreshThemeState\(true\)/, 'onShow 跨天刷新主题（重新解析节日覆盖）');
assert.match(appTs, /refreshThemeState[\s\S]*?buildThemeState\(/, 'refreshThemeState 通过 buildThemeState 重新解析覆盖层');
assert.match(themeTs, /userThemeColorText:\s*state\.userThemeColorText/, '主题页同步 userThemeColorText');

// app.wxss：既有 30 套主题 + 节日 5 套（浅/暗各一段，含 5 个变量）连续且不互相覆盖
const lightClasses = [...appWxss.matchAll(/^\.theme-color-([a-z0-9_-]+)\s*\{/gm)].map((m) => m[1]);
const darkClasses = [...appWxss.matchAll(/^\.theme-dark\.theme-color-([a-z0-9_-]+)\s*\{/gm)].map((m) => m[1]);
const baseLight = lightClasses.filter((n) => !n.startsWith('festival-'));
const baseDark = darkClasses.filter((n) => !n.startsWith('festival-'));
assert.equal(baseLight.length, 30, '既有 30 套浅色主题类保留');
assert.equal(baseDark.length, 30, '既有 30 套暗色主题类保留');
const palettes = ['red-gold', 'pink', 'gold-orange', 'teal-green', 'pine-green'];
for (const palette of palettes) {
  const lightRe = new RegExp(
    `^\\.theme-color-festival-${palette}\\s*\\{([^}]*)\\}`,
    'm',
  );
  const darkRe = new RegExp(
    `^\\.theme-dark\\.theme-color-festival-${palette}\\s*\\{([^}]*)\\}`,
    'm',
  );
  const lm = appWxss.match(lightRe);
  const dm = appWxss.match(darkRe);
  assert.ok(lm && dm, `app.wxss 缺 festival-${palette} 浅/暗类`);
  for (const block of [lm[1], dm[1]]) {
    for (const v of ['--color-theme', '--yt-primary', '--yt-primary-dark', '--yt-primary-light', '--yt-primary-lighter']) {
      assert.ok(block.includes(v), `festival-${palette} 缺变量 ${v}`);
    }
  }
  assert.match(dm[1], /--yt-primary-light:\s*rgba\([^)]*0\.18\)/, `festival-${palette} 暗色 primary-light 用 rgba .18`);
  assert.match(dm[1], /--yt-primary-lighter:\s*rgba\([^)]*0\.08\)/, `festival-${palette} 暗色 primary-lighter 用 rgba .08`);
}

// ===== 2. 运行时：日期表解析（注入日期） =====
const storage = new Map();
const storageWrites = [];
const navCalls = [];
const bgCalls = [];
function makeWx() {
  return {
    getStorageSync: (key) => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key, value) => {
      storage.set(key, value);
      storageWrites.push([key, value]);
    },
    removeStorageSync: (key) => {
      storage.delete(key);
    },
    getSystemInfoSync: () => ({ theme: 'light' }),
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    getLaunchOptionsSync: () => ({ query: {} }),
    onThemeChange: () => {},
    setNavigationBarColor: (opts) => navCalls.push(opts),
    setBackgroundColor: (opts) => bgCalls.push(opts),
    reLaunch: () => {},
    showModal: () => {},
    showToast: () => {},
  };
}

const festivalModule = { exports: {} };
vm.runInNewContext(compile('stores/festival-theme.ts'), {
  module: festivalModule,
  exports: festivalModule.exports,
  console,
  Date,
}, { filename: 'stores/festival-theme.ts' });
const festival = festivalModule.exports;
assert.ok(typeof festival.resolveFestivalTheme === 'function', '导出 resolveFestivalTheme');
assert.ok(typeof festival.selectActiveFestival === 'function', '导出 selectActiveFestival');

const d = (y, m, day) => new Date(y, m - 1, day);
const expectFestival = (y, m, day, key) => {
  const res = festival.resolveFestivalTheme(d(y, m, day));
  assert.equal(res ? res.key : null, key, `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')} 期望 ${key}`);
  return res;
};

// 当前日期无命中 + 圣诞节前/节中/节后
expectFestival(2026, 12, 23, null);
const christmas = expectFestival(2026, 12, 24, 'christmas');
assert.equal(christmas.name, '圣诞节');
assert.equal(christmas.palette, 'pine-green');
assert.equal(christmas.endText, '12月25日');
assert.equal(christmas.endDate, '2026-12-25');
expectFestival(2026, 12, 25, 'christmas');
expectFestival(2026, 12, 26, null);
expectFestival(2026, 12, 30, null);

// 跨年/元旦窗口：12-31 + 次年 01-01~01-03
const nyStart = expectFestival(2026, 12, 31, 'new-year');
assert.equal(nyStart.palette, 'red-gold');
assert.equal(nyStart.startDate, '2026-12-31');
assert.equal(nyStart.endDate, '2027-01-03');
assert.equal(nyStart.endText, '1月3日');
const nyJan = expectFestival(2027, 1, 2, 'new-year');
assert.equal(nyJan.startDate, '2026-12-31');
assert.equal(nyJan.endDate, '2027-01-03');
expectFestival(2027, 1, 3, 'new-year');
expectFestival(2027, 1, 4, null);

// 公历节日
expectFestival(2026, 2, 13, null);
expectFestival(2026, 2, 14, 'valentine');
expectFestival(2026, 2, 15, null);
expectFestival(2026, 4, 30, null);
expectFestival(2026, 5, 1, 'labor-day');
expectFestival(2026, 5, 5, 'labor-day');
expectFestival(2026, 5, 6, null);
expectFestival(2026, 9, 30, null);
expectFestival(2026, 10, 1, 'national-day');
expectFestival(2026, 10, 7, 'national-day');
expectFestival(2026, 10, 8, null);

// 2027 农历预置表
expectFestival(2026, 2, 5, null);
const spring = expectFestival(2027, 2, 5, 'spring-festival');
assert.equal(spring.name, '春节');
assert.equal(spring.palette, 'red-gold');
assert.equal(spring.endText, '2月12日');
expectFestival(2027, 2, 12, 'spring-festival');
expectFestival(2027, 2, 13, null);
const lantern = expectFestival(2027, 2, 20, 'lantern-festival');
assert.equal(lantern.palette, 'gold-orange');
expectFestival(2027, 2, 19, null);
expectFestival(2027, 2, 21, null);
const dragon = expectFestival(2027, 6, 9, 'dragon-boat');
assert.equal(dragon.palette, 'teal-green');
expectFestival(2027, 6, 8, null);
const qixi = expectFestival(2027, 8, 8, 'qixi');
assert.equal(qixi.palette, 'pink');
expectFestival(2027, 8, 7, null);
const mid = expectFestival(2027, 9, 15, 'mid-autumn');
assert.equal(mid.palette, 'gold-orange');
expectFestival(2027, 9, 14, null);
expectFestival(2028, 2, 6, null);

// 冲突裁决：按开始日期排序取第一条；同开始日期取表内首条
const conflictRules = [
  { key: 'late', name: '后开始', palette: 'pink', startMonth: 3, startDay: 5, endMonth: 3, endDay: 12 },
  { key: 'early', name: '先开始', palette: 'teal-green', startMonth: 3, startDay: 1, endMonth: 3, endDay: 10 },
];
assert.equal(festival.selectActiveFestival(d(2026, 3, 6), conflictRules).rule.key, 'early', '冲突按开始日期取更早者');
const sameStartRules = [
  { key: 'first', name: '首条', palette: 'pink', startMonth: 4, startDay: 1, endMonth: 4, endDay: 5 },
  { key: 'second', name: '次条', palette: 'gold-orange', startMonth: 4, startDay: 1, endMonth: 4, endDay: 5 },
];
assert.equal(festival.selectActiveFestival(d(2026, 4, 2), sameStartRules).rule.key, 'first', '开始日期相同取首条');

// 调试键：off / 指定 festival key / 未知值忽略
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 26), 'off'), null);
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 25), 'off'), null, 'off 可关闭节日覆盖');
const forced = festival.resolveFestivalTheme(d(2026, 12, 26), 'spring-festival');
assert.equal(forced && forced.key, 'spring-festival', '调试键可强制节日');
assert.equal(forced.endText, '2月12日');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 26), 'not-a-festival'), null, '未知调试值按日期解析');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 24), 'not-a-festival').key, 'christmas', '未知调试值回落日期解析');

// 对比度：浅色主色 vs #1D2129 >= 4.5；暗色变体 vs #E8E8F0 >= 4.5；并与 app.wxss 数值一致
for (const palette of palettes) {
  const colors = festival.FESTIVAL_PALETTES[palette];
  assert.ok(colors, `FESTIVAL_PALETTES 缺 ${palette}`);
  assert.ok(contrast(colors.light.color, '#1D2129') >= 4.5, `${palette} 浅色主色对比度不足 4.5`);
  assert.ok(contrast(colors.dark.color, '#E8E8F0') >= 4.5, `${palette} 暗色变体对比度不足 4.5`);
  const lightBlock = appWxss.match(new RegExp(`^\\.theme-color-festival-${palette}\\s*\\{([^}]*)\\}`, 'm'))[1];
  const darkBlock = appWxss.match(new RegExp(`^\\.theme-dark\\.theme-color-festival-${palette}\\s*\\{([^}]*)\\}`, 'm'))[1];
  for (const value of [colors.light.color, colors.light.dark, colors.light.light, colors.light.lighter]) {
    assert.ok(lightBlock.includes(value), `app.wxss festival-${palette} 浅色与 TS 不一致：缺 ${value}`);
  }
  for (const value of [colors.dark.color, colors.dark.dark, colors.dark.lightRgba, colors.dark.lighterRgba]) {
    assert.ok(darkBlock.includes(value), `app.wxss festival-${palette} 暗色与 TS 不一致：缺 ${value}`);
  }
}

// ===== 3. 运行时：ThemeState 覆盖层（不写 prefs） =====
const themeModule = { exports: {} };
vm.runInNewContext(compile('stores/theme.ts'), {
  module: themeModule,
  exports: themeModule.exports,
  console,
  Date,
  getCurrentPages: () => [{}],
  wx: makeWx(),
  require(id) {
    if (id === './festival-theme') return festival;
    throw new Error(`Unexpected theme module: ${id}`);
  },
}, { filename: 'stores/theme.ts' });
const themeStore = themeModule.exports;

storage.clear();
storage.set('yt_theme_type', 'manual');
storage.set('yt_theme_manual_value', 'light');
storage.set('yt_theme_color_name', 'blue');
storageWrites.length = 0;

const lightPrefs = { settingType: 'manual', manualValue: 'light', colorName: 'blue', randomFlag: true };
const lightState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 24));
assert.equal(lightState.festivalActive, true, '节日覆盖生效');
assert.equal(lightState.festivalKey, 'christmas');
assert.equal(lightState.festivalName, '圣诞节');
assert.equal(lightState.festivalEndText, '12月25日');
assert.equal(lightState.themeColorName, 'festival-pine-green', '主题色名走 festival-<配色key>');
assert.equal(lightState.themeColor, '#34A873', '浅色取节日浅色主色');
assert.equal(lightState.themeColorText, '圣诞节');
assert.equal(lightState.userThemeColorName, 'blue', '保留用户原主题名');
assert.equal(lightState.userThemeColorText, '呆呆蓝');
assert.equal(lightState.theme, 'light', '不覆盖亮暗');
assert.equal(lightState.onDark, false);
assert.equal(lightState.rootBackgroundColor, themeStore.LIGHT_ROOT_BG);
assert.equal(lightState.settingThemeType, 'manual');
assert.equal(lightState.settingThemeManualValue, 'light');
assert.equal(lightState.randomThemeFlag, true, '每日随机标记保留');
assert.equal(lightState.isVip, false);

const darkState = themeStore.buildThemeState({ ...lightPrefs, manualValue: 'dark' }, 'dark', null, d(2026, 12, 24));
assert.equal(darkState.theme, 'dark');
assert.equal(darkState.onDark, true);
assert.equal(darkState.themeColorName, 'festival-pine-green');
assert.equal(darkState.themeColor, '#1B4D35', '暗色取节日暗色变体');
assert.equal(darkState.themeColorText, '圣诞节');
assert.equal(darkState.rootBackgroundColor, themeStore.DARK_ROOT_BG);
assert.equal(darkState.festivalActive, true);

// VIP 照常生效；节日不改变 VIP 皮肤回退结果
const vipState = themeStore.buildThemeState(
  { settingType: 'manual', manualValue: 'light', colorName: 'zoo', randomFlag: false },
  'light',
  { vip: true },
  d(2026, 12, 24),
);
assert.equal(vipState.isVip, true);
assert.equal(vipState.userThemeColorName, 'zoo', 'VIP 用户原主题记录为 VIP 皮肤');
assert.equal(vipState.themeColorName, 'festival-pine-green');
const nonVipState = themeStore.buildThemeState(
  { settingType: 'manual', manualValue: 'light', colorName: 'zoo', randomFlag: false },
  'light',
  null,
  d(2026, 12, 24),
);
assert.equal(nonVipState.isVip, false);
assert.equal(nonVipState.userThemeColorName, 'yellow', '非 VIP 回退原主题记录为默认色');

// 无节日日期：覆盖层关闭，字段回到用户原主题
const plainState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 26));
assert.equal(plainState.festivalActive, false);
assert.equal(plainState.festivalKey, '');
assert.equal(plainState.festivalName, '');
assert.equal(plainState.festivalEndText, '');
assert.equal(plainState.themeColorName, 'blue');
assert.equal(plainState.themeColor, '#5D81D0');
assert.equal(plainState.themeColorText, '呆呆蓝');
assert.equal(plainState.userThemeColorName, 'blue');
assert.equal(plainState.userThemeColorText, '呆呆蓝');

// buildThemeState 不写 Storage，prefs 不被节日值覆盖
assert.deepEqual(storageWrites, [], 'buildThemeState 不得写 Storage（不落盘）');
assert.equal(storage.get('yt_theme_color_name'), 'blue', 'yt_theme_color_name 保持用户原选择');

// 调试键读取：off 关闭覆盖；指定节日 key 强制生效
storage.set('yt_theme_festival_debug', 'off');
const offState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 24));
assert.equal(offState.festivalActive, false, '调试键 off 关闭节日覆盖');
assert.equal(offState.themeColorName, 'blue');
storage.set('yt_theme_festival_debug', 'spring-festival');
const forcedState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 26));
assert.equal(forcedState.festivalActive, true, '调试键可强制指定节日');
assert.equal(forcedState.festivalName, '春节');
assert.equal(forcedState.themeColorName, 'festival-red-gold');
assert.equal(forcedState.themeColor, '#EE5B54');
assert.equal(forcedState.festivalEndText, '2月12日');
storage.delete('yt_theme_festival_debug');
storageWrites.length = 0;

// ===== 4. 运行时：app.ts 透传 + 跨天刷新 + 导航/窗口背景同步 =====
let appConfig;
const appSandbox = {
  App(config) {
    appConfig = config;
  },
  getCurrentPages: () => [{}],
  module: { exports: {} },
  exports: {},
  console,
  Promise,
  setTimeout,
  clearTimeout,
  wx: makeWx(),
  require(id) {
    if (id === './utils/auth') {
      return {
        loginWithRole: async () => {},
        switchRole: async () => {},
        restoreAuth: () => false,
        clearAuth: () => {},
        clearManualLogout: () => {},
        isManualLogout: () => false,
        markManualLogout: () => {},
      };
    }
    if (id === './services/treehole') return { getAnonymousToken: async () => '' };
    if (id === './services/app-config') {
      return {
        fetchAnonymousContentVisibility: async () => false,
        persistAnonymousContentVisibility: () => {},
        readAnonymousContentVisibilityCache: () => false,
        fetchJobModuleVisibility: async () => false,
        persistJobModuleVisibility: () => {},
        readJobModuleVisibilityCache: () => false,
        fetchMpReleaseNotes: async () => [],
        persistMpReleaseNotes: () => {},
      };
    }
    if (id === './services/admin') return { getAdminAccess: async () => null };
    if (id === './services/im') return { onSubscriptionWord: () => () => {} };
    if (id === './utils/update') return { refreshUpdateModalLogs: () => {}, setupUpdateManager: () => {} };
    if (id === './utils/single-page') return { isSinglePageMode: () => false };
    if (id === './stores/theme') return themeStore;
    throw new Error(`Unexpected app module: ${id}`);
  },
};
vm.runInNewContext(compile('app.ts'), appSandbox, { filename: 'app.ts' });
assert.ok(appConfig, 'app.ts 注册应用');

storage.clear();
storage.set('yt_theme_type', 'manual');
storage.set('yt_theme_manual_value', 'light');
storage.set('yt_theme_color_name', 'blue');
storage.set('yt_theme_festival_debug', 'christmas');
navCalls.length = 0;
bgCalls.length = 0;

const appState = appConfig.refreshThemeState();
assert.equal(appState.festivalActive, true, 'app 刷新解析节日覆盖');
assert.equal(appState.festivalName, '圣诞节');
assert.equal(appState.themeColorName, 'festival-pine-green');
assert.equal(appConfig.globalData.festivalActive, true, 'globalData 透传 festivalActive');
assert.equal(appConfig.globalData.festivalName, '圣诞节');
assert.equal(appConfig.globalData.festivalEndText, '12月25日');
assert.equal(appConfig.globalData.themeColorName, 'festival-pine-green');
assert.equal(appConfig.globalData.themeColor, '#34A873');
assert.equal(appConfig.globalData.themeColorText, '圣诞节');
assert.equal(appConfig.globalData.userThemeColorName, 'blue');
assert.equal(appConfig.globalData.userThemeColorText, '呆呆蓝');
const appStateRead = appConfig.getThemeState();
assert.equal(appStateRead.festivalActive, true, 'getThemeState 透传 festivalActive');
assert.equal(appStateRead.festivalKey, 'christmas');
assert.equal(appStateRead.festivalName, '圣诞节');
assert.equal(appStateRead.festivalEndText, '12月25日');
assert.equal(appStateRead.userThemeColorName, 'blue');
assert.equal(appStateRead.userThemeColorText, '呆呆蓝');
assert.equal(appStateRead.themeColorText, '圣诞节');
assert.equal(appStateRead.themeIndex, themeStore.getThemeIndex('blue'), 'themeIndex 仍按用户原主题计算');
assert.equal(storage.get('yt_theme_color_name'), 'blue', '节日覆盖不写回 yt_theme_color_name');
for (const [, value] of storage.entries()) {
  assert.ok(!String(value).includes('festival-'), 'Storage 不得写入 festival-* 覆盖值');
}
const lastNav = navCalls[navCalls.length - 1];
assert.ok(lastNav, '导航栏颜色已同步');
assert.equal(lastNav.backgroundColor, '#34A873', '导航栏背景取节日浅色主色');
assert.equal(lastNav.frontColor, '#ffffff', '导航栏前景按既有亮度规则计算');
const lastBg = bgCalls[bgCalls.length - 1];
assert.ok(lastBg, '窗口背景已同步');
assert.equal(lastBg.backgroundColor, themeStore.LIGHT_ROOT_BG);

// 跨天/切换调试键 off：恢复用户原主题 + 导航/背景同步回原色
storage.set('yt_theme_festival_debug', 'off');
const restored = appConfig.refreshThemeState();
assert.equal(restored.festivalActive, false, '退出节日覆盖');
assert.equal(appConfig.globalData.festivalActive, false);
assert.equal(appConfig.globalData.festivalName, '');
assert.equal(appConfig.globalData.themeColorName, 'blue');
assert.equal(appConfig.globalData.themeColor, '#5D81D0');
assert.equal(appConfig.globalData.themeColorText, '呆呆蓝');
assert.equal(appConfig.getThemeState().festivalActive, false);
assert.equal(navCalls[navCalls.length - 1].backgroundColor, '#5D81D0', '导航栏恢复用户原主题色');
assert.equal(storage.get('yt_theme_color_name'), 'blue', '刷新后 yt_theme_color_name 仍为用户原选择');

console.log('smoke-p18-festival-theme: ALL PASS');
