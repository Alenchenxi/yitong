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

// vm 沙箱内对象与宿主对象原型不同，逐字段比较节日主题配置
function assertFestivalConfig(actual, expected, label) {
  assert.ok(actual && typeof actual === 'object', `${label}：缺少配置对象`);
  assert.equal(actual.festivalThemeEnabled, expected.festivalThemeEnabled, `${label}：festivalThemeEnabled`);
  assert.equal(actual.forcedFestivalKey, expected.forcedFestivalKey, `${label}：forcedFestivalKey`);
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
// P32 取消不新增图片约束：主题页选中态改用 assets/icons 勾选图标
assert.ok(!/<image[^>]*src="(?!\/assets\/icons\/)/.test(themeWxml) && !/<image/.test(settingsWxml), '主题页仅使用 assets/icons 图标素材，设置页不新增图片');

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

// 设置入口：节日名 + 节日限定/运营指定（强制模式）
assert.match(
  settingsWxml,
  /wx:if="\{\{festivalActive\}\}"[^>]*class="festival-entry-tag">\{\{festivalForced \? '运营指定' : '节日限定'\}\}</,
  '设置入口标签区分运营指定/节日限定',
);
assert.match(settingsWxml, /\{\{themeEntryName\}\}/, '设置入口展示节日名/原主题名');
assert.match(settingsTs, /themeEntryName:\s*state\.festivalActive \? state\.festivalName : state\.themeColorText/, '设置入口文案：节日期间取节日名');
assert.match(settingsTs, /festivalName:\s*state\.festivalName/, '设置入口同步 festivalName');
assert.match(settingsTs, /festivalForced:\s*false/, '设置入口 data 初始化 festivalForced');
assert.match(settingsTs, /festivalForced:\s*state\.festivalForced === true/, '设置入口同步 festivalForced');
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

// ===== 1.1 管理端节日主题远程配置静态契约 =====
const appConfigServiceSource = read('services/app-config.ts');
assert.match(appConfigServiceSource, /FESTIVAL_THEME_CONFIG_CACHE_KEY = 'yitong_festival_theme_config'/, '节日主题缓存键固定');
assert.match(appConfigServiceSource, /url: '\/app-config\/festival-theme'/, '公开拉取接口路径');
assert.match(appConfigServiceSource, /data: \{ cacheBust: Date\.now\(\) \}/, '节日主题请求带 cacheBust');
assert.match(appConfigServiceSource, /'Cache-Control': 'no-cache'/, '节日主题请求禁缓存');

// 主题页强制模式文案（非强制保留原自动恢复文案）
assert.match(themeWxml, /festivalForced \? '运营指定' : '节日限定'/, '主题页提示条区分运营指定/节日限定');
assert.match(themeWxml, /当前为运营指定的\{\{festivalName\}\}主题，恢复时间以管理端设置为准/, '强制模式提示以管理端设置为准');
assert.match(themeWxml, /wx:if="\{\{festivalForced\}\}"/, '强制模式提示分支受 festivalForced 控制');
assert.match(themeTs, /festivalForced:\s*state\.festivalForced/, '主题页同步 festivalForced');
assert.match(themeTs, /当前为运营指定的\$\{name\}主题，恢复时间以管理端设置为准/, '强制模式拦截 toast 区分文案');

// app.ts：远程配置初始化 / 三处 buildThemeState 传参 / onShow 拉取 / 本地同步方法
assert.match(appTs, /festivalForced: initialThemeState\.festivalForced === true/, 'globalData 初始化 festivalForced');
assert.match(appTs, /festivalThemeConfig: cachedFestivalThemeConfig/, 'globalData 初始化 festivalThemeConfig');
assert.match(appTs, /festivalForced: this\.globalData\.festivalForced === true/, 'getThemeState 透传 festivalForced');
assert.match(appTs, /this\.globalData\.festivalForced = state\.festivalForced === true/, 'applyThemeState 回写 festivalForced');
assert.match(appTs, /onShow\(options\)[\s\S]*?this\.refreshFestivalThemeConfig\(\)/, 'onShow 拉取节日主题远程配置');
assert.equal((appTs.match(/fetchFestivalThemeConfig\(\)/g) ?? []).length, 1, '节日主题配置接口只能由统一刷新方法调用');
assert.match(appTs, /setFestivalThemeConfig\(config: FestivalThemeConfig\)/, '提供管理端保存后本地同步方法');
assert.equal((appTs.match(/buildThemeState\(/g) ?? []).length, 3, 'app.ts 三处 buildThemeState 调用');
assert.match(appTs, /buildThemeState\(\s*readThemePrefs\(\)[\s\S]*?cachedFestivalThemeConfig/, '冷启动 buildThemeState 传缓存配置');
assert.match(appTs, /buildThemeState\(\s*\{ \.\.\.prefs, colorName \}[\s\S]*?this\.globalData\.festivalThemeConfig/, 'refreshThemeState 传入远程配置');
assert.match(appTs, /buildThemeState\(\s*prefs,\s*systemTheme[\s\S]*?this\.globalData\.festivalThemeConfig/, 'applyResolvedSystemTheme 传入远程配置');

// 管理端 ops 系统设置：节日主题分区
const opsTs = read('components/admin-panels/ops/index.ts');
const opsWxml = read('components/admin-panels/ops/index.wxml');
assertBalancedWxml('components/admin-panels/ops/index.wxml', opsWxml);
assertWxmlClean('components/admin-panels/ops/index.wxml', opsWxml);
assert.match(opsWxml, /<view class="adm-section-title">节日主题<\/view>/, 'ops 设置新增节日主题分区');
assert.match(opsWxml, /bindchange="toggleFestivalTheme"/, 'ops 设置提供自动应用开关');
assert.match(opsWxml, /bindchange="onFestivalForcedChange"/, 'ops 设置提供强制指定节日 picker');
assert.match(opsWxml, /range="\{\{festivalForcedOptions\}\}"/, 'picker 选项由 TS 预计算');
assert.match(opsWxml, /\{\{festivalForcedLabel\}\}/, 'picker 显示文案 TS 预计算');
assert.match(opsWxml, /disabled="\{\{[^"]*togglingFestivalTheme \|\| savingFestivalForced\}\}"/, '新控件受 busy 守卫禁用');
assert.match(opsTs, /'theme\.festival_enabled'/, '开关写 theme.festival_enabled');
assert.match(opsTs, /'theme\.festival_forced_key'/, 'picker 写 theme.festival_forced_key');
assert.match(opsTs, /setFestivalThemeConfig\(/, '保存后同步小程序本地配置');
assert.match(opsTs, /不会在节后自动恢复/, '强制指定变更确认文案说明不自动恢复');
assert.match(opsTs, /toggleFestivalTheme\(e: WechatMiniprogram\.SwitchChange\)/, '开关方法');
assert.match(opsTs, /onFestivalForcedChange\(e: WechatMiniprogram\.PickerChange\)/, 'picker 变更方法');
assert.match(opsTs, /festivalThemeEnabled:\s*true/, '开关默认开启');
assert.match(opsTs, /festivalForcedLabel:\s*'跟随日期自动'/, 'picker 默认跟随日期自动');
assert.match(opsTs, /theme\.festival_enabled'[\s\S]*?theme\.festival_forced_key'|item\.key === 'theme\.festival_enabled'[\s\S]*?item\.key === 'theme\.festival_forced_key'/, '回显两 key');

// 白名单交叉校验：服务端白名单 = 小程序 FESTIVAL_RULES = 管理端 picker 选项
const serverRoot = path.resolve(root, '../server');
const serverRead = (rel) => fs.readFileSync(path.join(serverRoot, rel), 'utf8');
const serverFestivalTheme = serverRead('src/modules/app-config/festival-theme.ts');
const serverService = serverRead('src/modules/app-config/app-config.service.ts');
const serverController = serverRead('src/modules/app-config/app-config.controller.ts');
const serverAdmin = serverRead('src/modules/admin/admin.service.ts');
const serverKeyBlock = serverFestivalTheme.match(/FESTIVAL_THEME_KEYS\s*=\s*\[([\s\S]*?)\]/);
assert.ok(serverKeyBlock, '服务端导出 FESTIVAL_THEME_KEYS');
const serverKeys = [...serverKeyBlock[1].matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
const miniRulesBlock = festivalSource().match(/export const FESTIVAL_RULES[^=]*=\s*\[([\s\S]*?)\];/);
assert.ok(miniRulesBlock, '小程序导出 FESTIVAL_RULES');
const miniKeys = [...miniRulesBlock[1].matchAll(/key:\s*'([a-z-]+)'/g)].map((m) => m[1]);
const opsOptionBlock = opsTs.match(/const FESTIVAL_FORCED_OPTIONS[^=]*=\s*\[([\s\S]*?)\];/);
assert.ok(opsOptionBlock, '管理端预计算 FESTIVAL_FORCED_OPTIONS');
const opsKeys = [...opsOptionBlock[1].matchAll(/key:\s*'([a-z-]*)'/g)]
  .map((m) => m[1])
  .filter((key) => key !== '');
assert.deepEqual(serverKeys, miniKeys, '服务端节日白名单必须与小程序 FESTIVAL_RULES key 一致');
assert.deepEqual(serverKeys, opsKeys, '管理端 picker 节日 key 必须与服务端白名单一致');
assert.equal(serverKeys.length, 10, '白名单固定 10 个节日');
assert.match(serverService, /FESTIVAL_THEME_ENABLED_KEY = 'theme\.festival_enabled'/, '服务端开关 key');
assert.match(serverService, /FESTIVAL_THEME_FORCED_KEY = 'theme\.festival_forced_key'/, '服务端强制节日 key');
assert.match(serverController, /@Get\('festival-theme'\)[\s\S]*?@Public\(\)[\s\S]*?getFestivalThemeConfig/, '公开 GET /app-config/festival-theme');
assert.match(serverAdmin, /节日主题开关必须为布尔值/, '服务端开关校验文案');
assert.match(serverAdmin, /节日主题指定值无效/, '服务端强制节日校验文案');
function festivalSource() {
  return read('stores/festival-theme.ts');
}

// ===== 2. 运行时：日期表解析（注入日期） =====
const storage = new Map();
const storageWrites = [];
const navCalls = [];
const bgCalls = [];
function makeWx(store = storage, writes = storageWrites) {
  return {
    getStorageSync: (key) => (store.has(key) ? store.get(key) : ''),
    setStorageSync: (key, value) => {
      store.set(key, value);
      writes.push([key, value]);
    },
    removeStorageSync: (key) => {
      store.delete(key);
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

// 2028 农历预置表（2028 年闰五月；正月初一 2028-01-26）
expectFestival(2028, 1, 24, null);
const spring2028 = expectFestival(2028, 1, 25, 'spring-festival');
assert.equal(spring2028.name, '春节');
assert.equal(spring2028.palette, 'red-gold');
assert.equal(spring2028.startDate, '2028-01-25');
assert.equal(spring2028.endDate, '2028-02-01');
assert.equal(spring2028.endText, '2月1日');
expectFestival(2028, 2, 1, 'spring-festival');
expectFestival(2028, 2, 2, null);
const lantern2028 = expectFestival(2028, 2, 9, 'lantern-festival');
assert.equal(lantern2028.palette, 'gold-orange');
assert.equal(lantern2028.endText, '2月9日');
expectFestival(2028, 2, 8, null);
expectFestival(2028, 2, 10, null);
const dragon2028 = expectFestival(2028, 5, 28, 'dragon-boat');
assert.equal(dragon2028.palette, 'teal-green');
assert.equal(dragon2028.endText, '5月28日');
expectFestival(2028, 5, 27, null);
expectFestival(2028, 5, 29, null);
const qixi2028 = expectFestival(2028, 8, 26, 'qixi');
assert.equal(qixi2028.palette, 'pink');
assert.equal(qixi2028.endText, '8月26日');
expectFestival(2028, 8, 25, null);
// 2028 中秋 10-03 与国庆 10-01~10-07 重叠：开始日期升序裁决日期命中取国庆；中秋可强制指定
expectFestival(2028, 10, 2, 'national-day');
expectFestival(2028, 10, 3, 'national-day');
expectFestival(2028, 10, 7, 'national-day');
expectFestival(2028, 10, 8, null);
const forcedMid2028 = festival.resolveFestivalTheme(d(2028, 10, 3), 'mid-autumn');
assert.equal(forcedMid2028 && forcedMid2028.key, 'mid-autumn', '2028 中秋可强制指定');
assert.equal(forcedMid2028 && forcedMid2028.startDate, '2028-10-03');
assert.equal(forcedMid2028 && forcedMid2028.endText, '10月3日');
assert.equal(forcedMid2028 && forcedMid2028.forced, true);
// 2028 年强制/调试按当前年份取 2028 窗口（非 2027 主窗口）
const forcedSpring2028 = festival.resolveFestivalTheme(d(2028, 12, 26), 'spring-festival');
assert.equal(forcedSpring2028 && forcedSpring2028.endText, '2月1日', '2028 年强制春节取 2028 窗口');
assert.equal(forcedSpring2028 && forcedSpring2028.forced, true);
const remoteSpring2028 = festival.resolveFestivalTheme(
  d(2028, 12, 26),
  undefined,
  { festivalThemeEnabled: true, forcedFestivalKey: 'spring-festival' },
);
assert.equal(remoteSpring2028 && remoteSpring2028.key, 'spring-festival');
assert.equal(remoteSpring2028 && remoteSpring2028.endText, '2月1日', '2028 年远程强制春节取 2028 窗口');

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

// 远程配置：默认开启/关闭/强制/未知回落/调试键优先
const remoteEnabled = { festivalThemeEnabled: true, forcedFestivalKey: '' };
const remoteDisabled = { festivalThemeEnabled: false, forcedFestivalKey: '' };
const remoteForced = { festivalThemeEnabled: true, forcedFestivalKey: 'spring-festival' };
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 24), undefined, remoteEnabled).key, 'christmas', '远程默认跟随日期表');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 24), undefined, remoteEnabled).forced, false, '日期命中非强制');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 24), undefined, remoteDisabled), null, '远程关闭不应用任何节日覆盖');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 24), undefined, { festivalThemeEnabled: false, forcedFestivalKey: 'christmas' }), null, '关闭优先于强制');
const remoteForcedRes = festival.resolveFestivalTheme(d(2026, 12, 26), undefined, remoteForced);
assert.equal(remoteForcedRes.key, 'spring-festival', '远程强制指定节日（不受日期限制）');
assert.equal(remoteForcedRes.forced, true, '远程强制标记 forced');
assert.equal(remoteForcedRes.endText, '2月12日');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 24), undefined, { festivalThemeEnabled: true, forcedFestivalKey: 'unknown' }).key, 'christmas', '远程未知 key 回落日期表');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 26), undefined, { festivalThemeEnabled: true, forcedFestivalKey: 'unknown' }), null, '远程未知 key 无日期命中则不生效');
// 调试键 > 远程配置
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 26), 'off', remoteForced), null, '调试键 off 优先于远程强制');
const debugForcedRes = festival.resolveFestivalTheme(d(2026, 12, 26), 'valentine', remoteForced);
assert.equal(debugForcedRes.key, 'valentine', '调试键优先于远程强制');
assert.equal(debugForcedRes.forced, true, '调试强制也标记 forced');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 26), 'valentine', remoteDisabled).key, 'valentine', '调试键优先于远程关闭');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 26), 'not-a-festival', remoteForced).key, 'spring-festival', '未知调试值回落远程强制');
assert.equal(festival.resolveFestivalTheme(d(2026, 12, 26), 'not-a-festival', remoteDisabled), null, '未知调试值回落远程关闭');

// ===== 2.1 运行时：services/app-config 节日主题缓存/请求归一化 =====
const appConfigStorage = new Map();
const appConfigWrites = [];
const requestCalls = [];
let requestResponse = { festivalThemeEnabled: true, forcedFestivalKey: '' };
const appConfigModule = { exports: {} };
vm.runInNewContext(compile('services/app-config.ts'), {
  module: appConfigModule,
  exports: appConfigModule.exports,
  console,
  Date,
  wx: {
    getStorageSync: (key) => (appConfigStorage.has(key) ? appConfigStorage.get(key) : ''),
    setStorageSync: (key, value) => {
      appConfigStorage.set(key, value);
      appConfigWrites.push([key, value]);
    },
  },
  require(id) {
    if (id === './request') {
      return {
        request: async (opts) => {
          requestCalls.push(opts);
          return requestResponse;
        },
      };
    }
    throw new Error(`Unexpected app-config module: ${id}`);
  },
}, { filename: 'services/app-config.ts' });
const appConfigSvc = appConfigModule.exports;
assertFestivalConfig(appConfigSvc.readFestivalThemeConfigCache(), { festivalThemeEnabled: true, forcedFestivalKey: '' }, '无缓存默认开启+跟随日期');
appConfigSvc.persistFestivalThemeConfig({ festivalThemeEnabled: false, forcedFestivalKey: '  christmas  ' });
const persistedEntry = appConfigWrites.at(-1);
assert.equal(persistedEntry[0], 'yitong_festival_theme_config', '缓存键固定');
assertFestivalConfig(persistedEntry[1], { festivalThemeEnabled: false, forcedFestivalKey: 'christmas' }, '缓存写入归一化');
assertFestivalConfig(appConfigSvc.readFestivalThemeConfigCache(), { festivalThemeEnabled: false, forcedFestivalKey: 'christmas' }, '读回缓存');
appConfigStorage.set('yitong_festival_theme_config', { festivalThemeEnabled: 'false', forcedFestivalKey: 123 });
assertFestivalConfig(appConfigSvc.readFestivalThemeConfigCache(), { festivalThemeEnabled: true, forcedFestivalKey: '' }, '脏缓存宽松回落');
appConfigStorage.set('yitong_festival_theme_config', 'not-an-object');
assertFestivalConfig(appConfigSvc.readFestivalThemeConfigCache(), { festivalThemeEnabled: true, forcedFestivalKey: '' }, '非对象缓存回落默认');
requestResponse = { festivalThemeEnabled: false, forcedFestivalKey: 'spring-festival' };
assertFestivalConfig(await appConfigSvc.fetchFestivalThemeConfig(), { festivalThemeEnabled: false, forcedFestivalKey: 'spring-festival' }, '拉取归一化');
const festivalReq = requestCalls.at(-1);
assert.equal(festivalReq.url, '/app-config/festival-theme');
assert.equal(festivalReq.silent, true);
assert.equal(festivalReq.header['Cache-Control'], 'no-cache');
assert.equal(typeof festivalReq.data.cacheBust, 'number');
requestResponse = { festivalThemeEnabled: 'no', forcedFestivalKey: 1 };
assertFestivalConfig(
  await appConfigSvc.fetchFestivalThemeConfig(),
  { festivalThemeEnabled: true, forcedFestivalKey: '' },
  '响应脏值回落默认',
);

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

// 远程配置（buildThemeState 第 5 参）：强制/关闭/未知回落/调试键优先
const remoteForcedConfig = { festivalThemeEnabled: true, forcedFestivalKey: 'spring-festival' };
const remoteDisabledConfig = { festivalThemeEnabled: false, forcedFestivalKey: '' };
const autoConfig = { festivalThemeEnabled: true, forcedFestivalKey: '' };
const autoState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 24), autoConfig);
assert.equal(autoState.festivalActive, true);
assert.equal(autoState.festivalForced, false, '日期自动模式非强制');
const remoteForcedState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 26), remoteForcedConfig);
assert.equal(remoteForcedState.festivalActive, true, '远程强制生效');
assert.equal(remoteForcedState.festivalForced, true, '远程强制标记 festivalForced');
assert.equal(remoteForcedState.festivalKey, 'spring-festival');
assert.equal(remoteForcedState.festivalName, '春节');
assert.equal(remoteForcedState.festivalEndText, '2月12日');
assert.equal(remoteForcedState.themeColorName, 'festival-red-gold');
assert.equal(remoteForcedState.themeColor, '#EE5B54');
assert.equal(remoteForcedState.userThemeColorName, 'blue', '强制覆盖不写回用户原主题');
const remoteDisabledState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 24), remoteDisabledConfig);
assert.equal(remoteDisabledState.festivalActive, false, '远程关闭不应用节日覆盖');
assert.equal(remoteDisabledState.festivalForced, false);
assert.equal(remoteDisabledState.themeColorName, 'blue');
assert.equal(remoteDisabledState.themeColor, '#5D81D0');
const remoteUnknownState = themeStore.buildThemeState(
  lightPrefs,
  'light',
  null,
  d(2026, 12, 24),
  { festivalThemeEnabled: true, forcedFestivalKey: 'unknown-key' },
);
assert.equal(remoteUnknownState.festivalActive, true, '远程未知 key 回落日期表');
assert.equal(remoteUnknownState.festivalKey, 'christmas');
assert.equal(remoteUnknownState.festivalForced, false);
const remoteUnknownPlain = themeStore.buildThemeState(
  lightPrefs,
  'light',
  null,
  d(2026, 12, 26),
  { festivalThemeEnabled: true, forcedFestivalKey: 'unknown-key' },
);
assert.equal(remoteUnknownPlain.festivalActive, false);

// 调试键 > 远程配置
storage.set('yt_theme_festival_debug', 'off');
const debugOffRemoteState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 26), remoteForcedConfig);
assert.equal(debugOffRemoteState.festivalActive, false, '调试键 off 优先于远程强制');
storage.set('yt_theme_festival_debug', 'valentine');
const debugWinState = themeStore.buildThemeState(lightPrefs, 'light', null, d(2026, 12, 26), remoteForcedConfig);
assert.equal(debugWinState.festivalKey, 'valentine', '调试键优先于远程强制');
assert.equal(debugWinState.festivalForced, true);
storage.delete('yt_theme_festival_debug');

// 解析签名（app 判断远端变化是否影响生效结果）
assert.equal(typeof themeStore.resolveFestivalSignature, 'function', '导出 resolveFestivalSignature');
assert.equal(themeStore.resolveFestivalSignature(remoteForcedConfig, d(2026, 12, 26)), 'spring-festival:forced');
assert.equal(themeStore.resolveFestivalSignature(remoteDisabledConfig, d(2026, 12, 24)), '');
assert.equal(themeStore.resolveFestivalSignature(autoConfig, d(2026, 12, 24)), 'christmas:auto');
assert.deepEqual(storageWrites, [], '远程配置 buildThemeState 同样不写 Storage');

// ===== 4. 运行时：app.ts 透传 + 跨天刷新 + 导航/窗口背景同步 =====
let festivalRemoteConfig = { festivalThemeEnabled: true, forcedFestivalKey: '' };
let festivalFetchCalls = 0;
let festivalFetchMode = 'ok';
let heldFestivalFetchResolve = null;

function createAppRequire(store, writes) {
  return function requireApp(id) {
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
        fetchSocialModuleVisibility: async () => false,
        persistSocialModuleVisibility: () => {},
        readSocialModuleVisibilityCache: () => false,
        fetchMpReleaseNotes: async () => [],
        persistMpReleaseNotes: () => {},
        readFestivalThemeConfigCache: () => {
          const raw = store.get('yitong_festival_theme_config');
          if (!raw || typeof raw !== 'object') return { festivalThemeEnabled: true, forcedFestivalKey: '' };
          return {
            festivalThemeEnabled: raw.festivalThemeEnabled !== false,
            forcedFestivalKey: typeof raw.forcedFestivalKey === 'string' ? raw.forcedFestivalKey : '',
          };
        },
        persistFestivalThemeConfig: (config) => {
          store.set('yitong_festival_theme_config', config);
          writes.push(['yitong_festival_theme_config', config]);
        },
        fetchFestivalThemeConfig: async () => {
          festivalFetchCalls += 1;
          if (festivalFetchMode === 'fail') throw new Error('network error');
          if (festivalFetchMode === 'hold') {
            return new Promise((resolve) => {
              heldFestivalFetchResolve = resolve;
            });
          }
          return festivalRemoteConfig;
        },
      };
    }
    if (id === './services/admin') return { getAdminAccess: async () => null };
    if (id === './services/im') return { onSubscriptionWord: () => () => {} };
    if (id === './utils/update') return { refreshUpdateModalLogs: () => {}, setupUpdateManager: () => {} };
    if (id === './utils/single-page') return { isSinglePageMode: () => false };
    if (id === './stores/theme') return themeStore;
    throw new Error(`Unexpected app module: ${id}`);
  };
}

function runAppWithStorage(store, writes) {
  let cfg = null;
  vm.runInNewContext(compile('app.ts'), {
    App(config) {
      cfg = config;
    },
    getCurrentPages: () => [{}],
    module: { exports: {} },
    exports: {},
    console,
    Promise,
    setTimeout,
    clearTimeout,
    wx: makeWx(store, writes),
    require: createAppRequire(store, writes),
  }, { filename: 'app.ts' });
  return cfg;
}

const appConfig = runAppWithStorage(storage, storageWrites);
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

// ===== 5. 远程配置：管理端关闭/强制、失败保缓存、并发去重、version 防回写 =====
storage.delete('yt_theme_festival_debug');
navCalls.length = 0;
bgCalls.length = 0;

// 管理端关闭：setFestivalThemeConfig 同步本地并立即生效
appConfig.setFestivalThemeConfig({ festivalThemeEnabled: false, forcedFestivalKey: '' });
assertFestivalConfig(
  appConfig.globalData.festivalThemeConfig,
  { festivalThemeEnabled: false, forcedFestivalKey: '' },
  'setFestivalThemeConfig 更新 globalData',
);
assertFestivalConfig(
  storage.get('yitong_festival_theme_config'),
  { festivalThemeEnabled: false, forcedFestivalKey: '' },
  'setFestivalThemeConfig 持久化到缓存键',
);
assert.equal(appConfig.globalData.festivalActive, false, '管理端关闭后不应用节日主题');
assert.equal(appConfig.globalData.festivalForced, false);
assert.equal(appConfig.globalData.themeColorName, 'blue');

// 管理端强制指定：不受日期限制立即生效
appConfig.setFestivalThemeConfig({ festivalThemeEnabled: true, forcedFestivalKey: 'spring-festival' });
assert.equal(appConfig.globalData.festivalActive, true, '管理端强制后立即生效');
assert.equal(appConfig.globalData.festivalForced, true, '强制标记透传');
assert.equal(appConfig.globalData.festivalKey, 'spring-festival');
assert.equal(appConfig.globalData.festivalName, '春节');
assert.equal(appConfig.globalData.festivalEndText, '2月12日');
assert.equal(appConfig.globalData.themeColorName, 'festival-red-gold');
assert.equal(appConfig.getThemeState().festivalForced, true, 'getThemeState 透传 festivalForced');
assert.equal(navCalls[navCalls.length - 1].backgroundColor, '#EE5B54', '强制后导航栏取节日主色');

// 调试键 off 优先于本地远程配置
storage.set('yt_theme_festival_debug', 'off');
appConfig.refreshThemeState();
assert.equal(appConfig.globalData.festivalActive, false, '调试键 off 优先于远程强制');
assert.equal(appConfig.globalData.festivalForced, false);
storage.delete('yt_theme_festival_debug');
appConfig.refreshThemeState();
assert.equal(appConfig.globalData.festivalActive, true, '清除调试键后恢复远程强制');

// refreshFestivalThemeConfig：成功且生效结果变化才 refreshThemeState
let refreshCount = 0;
const originalRefreshThemeState = appConfig.refreshThemeState;
appConfig.refreshThemeState = (...args) => {
  refreshCount += 1;
  return originalRefreshThemeState.apply(appConfig, args);
};
festivalFetchMode = 'ok';
festivalRemoteConfig = { festivalThemeEnabled: true, forcedFestivalKey: 'spring-festival' };
assertFestivalConfig(
  await appConfig.refreshFestivalThemeConfig(),
  { festivalThemeEnabled: true, forcedFestivalKey: 'spring-festival' },
  '远端配置未变化',
);
assert.equal(refreshCount, 0, '远端配置与生效结果未变化时不重复 refreshThemeState');

festivalRemoteConfig = { festivalThemeEnabled: true, forcedFestivalKey: 'christmas' };
assertFestivalConfig(
  await appConfig.refreshFestivalThemeConfig(),
  { festivalThemeEnabled: true, forcedFestivalKey: 'christmas' },
  '远端配置变化',
);
assert.equal(refreshCount, 1, '远端配置变化时 refreshThemeState 一次');
assert.equal(appConfig.globalData.festivalName, '圣诞节');
assert.equal(appConfig.globalData.festivalForced, true);
assertFestivalConfig(
  storage.get('yitong_festival_theme_config'),
  { festivalThemeEnabled: true, forcedFestivalKey: 'christmas' },
  '成功拉取后写入缓存',
);

// 失败保留缓存/默认，不抛错不阻塞
refreshCount = 0;
festivalFetchMode = 'fail';
assertFestivalConfig(
  await appConfig.refreshFestivalThemeConfig(),
  { festivalThemeEnabled: true, forcedFestivalKey: 'christmas' },
  '拉取失败保留缓存配置',
);
assert.equal(refreshCount, 0, '拉取失败不触发主题刷新');
assert.equal(appConfig.globalData.festivalKey, 'christmas', '失败后主题保持缓存生效');
assertFestivalConfig(
  storage.get('yitong_festival_theme_config'),
  { festivalThemeEnabled: true, forcedFestivalKey: 'christmas' },
  '失败不覆盖缓存',
);

// 并发去重：多个 onShow 共享同一在途请求
festivalFetchMode = 'hold';
festivalFetchCalls = 0;
heldFestivalFetchResolve = null;
const pendingA = appConfig.refreshFestivalThemeConfig();
const pendingB = appConfig.refreshFestivalThemeConfig();
assert.equal(festivalFetchCalls, 1, '并发刷新共享一次请求');
assert.equal(pendingA, pendingB, '返回同一 Promise');
festivalRemoteConfig = { festivalThemeEnabled: false, forcedFestivalKey: '' };
heldFestivalFetchResolve(festivalRemoteConfig);
await pendingA;
await pendingB;
assert.equal(appConfig.globalData.festivalThemeConfig.festivalThemeEnabled, false);
assert.equal(appConfig.globalData.festivalActive, false, '关闭配置生效');
assert.equal(refreshCount, 1, '关闭配置导致生效结果变化刷新一次');

// version 防回写：在途旧响应不得覆盖管理端刚保存的新配置
festivalFetchMode = 'hold';
heldFestivalFetchResolve = null;
festivalRemoteConfig = { festivalThemeEnabled: true, forcedFestivalKey: 'valentine' };
const stalePromise = appConfig.refreshFestivalThemeConfig();
assert.ok(heldFestivalFetchResolve, '旧请求处于在途');
appConfig.setFestivalThemeConfig({ festivalThemeEnabled: true, forcedFestivalKey: 'national-day' });
assert.equal(appConfig.globalData.festivalKey, 'national-day');
heldFestivalFetchResolve(festivalRemoteConfig);
await stalePromise;
assertFestivalConfig(
  appConfig.globalData.festivalThemeConfig,
  { festivalThemeEnabled: true, forcedFestivalKey: 'national-day' },
  '旧响应不得回写新配置',
);
assert.equal(appConfig.globalData.festivalKey, 'national-day', '旧响应不得覆盖主题状态');
assertFestivalConfig(
  storage.get('yitong_festival_theme_config'),
  { festivalThemeEnabled: true, forcedFestivalKey: 'national-day' },
  '旧响应不得覆盖本地缓存',
);
festivalFetchMode = 'ok';
festivalRemoteConfig = { festivalThemeEnabled: true, forcedFestivalKey: 'national-day' };
appConfig.refreshThemeState = originalRefreshThemeState;

// ===== 6. 冷启动：先用缓存配置（无需网络） =====
storage.delete('yt_theme_festival_debug');
const coldStorage = new Map();
coldStorage.set('yt_theme_type', 'manual');
coldStorage.set('yt_theme_manual_value', 'light');
coldStorage.set('yt_theme_color_name', 'blue');
coldStorage.set('yitong_festival_theme_config', { festivalThemeEnabled: true, forcedFestivalKey: 'spring-festival' });
const coldWrites = [];
const coldApp = runAppWithStorage(coldStorage, coldWrites);
assertFestivalConfig(
  coldApp.globalData.festivalThemeConfig,
  { festivalThemeEnabled: true, forcedFestivalKey: 'spring-festival' },
  '冷启动读取缓存配置',
);
assert.equal(coldApp.globalData.festivalActive, true, '冷启动按缓存强制节日生效');
assert.equal(coldApp.globalData.festivalForced, true);
assert.equal(coldApp.globalData.festivalName, '春节');
assert.equal(coldApp.globalData.themeColorName, 'festival-red-gold');

console.log('smoke-p18-festival-theme: ALL PASS');
