import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P18-14 全局壳层静态契约 smoke：update-modal 主题化 / post-card 与 square 徽章暗色 /
// app.wxss 徽章与 root-portal 弹层 token 兼容 / custom-tab-bar 暗色 accent / 用户可见「树洞」残留扫描
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function rule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `缺少 ${selector} 样式规则`);
  return match[1];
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
  let c = hex.replace('#', '');
  if (c.length === 3) c = c.split('').map((x) => x + x).join('');
  return [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));
}

function luminance([r, g, b]) {
  const v = [r, g, b]
    .map((x) => x / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

function contrast(a, b) {
  const l1 = luminance(typeof a === 'string' ? hexToRgb(a) : a);
  const l2 = luminance(typeof b === 'string' ? hexToRgb(b) : b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function composite(fgHex, alpha, bgHex) {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  return fg.map((v, i) => Math.round(v * alpha + bg[i] * (1 - alpha)));
}

// ===== 1. update-modal：主题订阅 + 根类 + token 化 + 版本弹窗逻辑保留 =====
const umWxml = read('components/update-modal/index.wxml');
const umTs = read('components/update-modal/index.ts');
const umWxss = read('components/update-modal/index.wxss');

assert.match(
  umWxml,
  /class="um-mask[^"]*theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"/,
  'update-modal 遮罩根节点必须挂 theme-{{theme}} theme-color-{{themeColorName}}',
);
assert.match(
  umWxml,
  /class="um-modal[^"]*theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"/,
  'update-modal 卡片节点必须挂主题类',
);
assert.match(umWxml, /wx:if="\{\{rendered\}\}"/, '保留 rendered 挂载态');
assert.match(umWxml, /um-mask--on/, '保留遮罩入场动画类');
assert.match(umWxml, /um-modal--on/, '保留卡片入场动画类');
assert.match(umWxml, /catchtouchmove="noop"/, '保留遮罩滚动穿透拦截');
assert.match(umWxml, /catchtap="onLater"/, '保留「稍后」按钮');
assert.match(umWxml, /catchtap="onReload"/, '保留「重新加载」按钮');
assert.match(umWxml, /wx:for="\{\{updateLogs\}\}"/, '保留更新日志列表');
// P32 取消不新增图片约束：弹窗装饰改为 assets/icons 图标素材
assert.ok(!/<image[^>]*src="(?!\/assets\/icons\/)/.test(umWxml), 'update-modal 仅使用 assets/icons 图标素材');
assertWxmlClean('components/update-modal/index.wxml', umWxml);
assertBalancedWxml('components/update-modal/index.wxml', umWxml);

assert.match(umTs, /import type \{ AppInstance \} from '\.\.\/\.\.\/app';/, 'TS 引入 AppInstance 类型');
assert.match(umTs, /theme:\s*'light' as 'light' \| 'dark'/, 'data 初始化 theme');
assert.match(umTs, /themeColorName:\s*'yellow'/, 'data 初始化 themeColorName');
assert.match(umTs, /getApp<AppInstance>\(\)/, 'attached 取全局 app');
assert.match(umTs, /subscribeThemeState\(/, 'attached 订阅全局主题态');
assert.match(
  umTs,
  /this\.data\.theme === state\.theme && this\.data\.themeColorName === state\.themeColorName/,
  '主题态同值不重复 setData（74 页复用防抖动）',
);
assert.match(umTs, /unsubscribeThemeState/, 'detached 退订主题');
assert.match(umTs, /subscribeUpdateModal\(/, '保留版本更新广播订阅');
assert.match(umTs, /dismissUpdateModal\(\)/, '保留稍后关闭广播逻辑');
assert.match(umTs, /applyMpUpdate\(\)/, '保留重新加载逻辑');
assert.match(umTs, /getUpdateModalSnapshot\(\)/, '保留补显快照逻辑');

const umRootVars = rule(umWxss, '.um-mask');
assert.match(umRootVars, /--yt-primary:\s*#F9C801/i, '浅色根节点保留品牌黄主色');
assert.match(umRootVars, /--yt-primary-light:\s*#FFF7D1/i, '浅色根节点声明浅黄 token');
assert.match(umRootVars, /--color-bg-1:\s*#FFFFFF/i, '浅色根节点声明卡片底 token');
assert.match(umRootVars, /--color-mask:\s*rgba\(0, 0, 0, 0\.45\)/, '浅色遮罩保留 0.45');
const umDarkVars = rule(umWxss, '.um-mask.theme-dark');
assert.match(umDarkVars, /--color-bg-1:\s*#1A1A2A/i, '暗色卡片底覆写');
assert.match(umDarkVars, /--yt-text-main:\s*#E8E8F0/i, '暗色主文字覆写');
assert.match(umDarkVars, /--yt-primary-light:\s*rgba\(249, 200, 1, 0\.18\)/i, '暗色浅黄底改透明黄');
assert.match(umDarkVars, /--color-mask:\s*rgba\(0, 0, 0, 0\.6\)/, '暗色遮罩加深');
assert.match(umDarkVars, /--um-accent-text:\s*#F9C801/i, '暗色强调文字提亮');
assert.match(umWxss, /\.um-mask\s*\{[^}]*background:\s*var\(--color-mask\)/s, '遮罩背景走 token');
assert.match(umWxss, /\.um-modal\s*\{[^}]*background:\s*var\(--color-bg-1\)/s, '卡片背景走 token');
assert.match(umWxss, /\.um-visual\s*\{[^}]*linear-gradient\(180deg,\s*var\(--yt-primary-lighter\) 0%,\s*var\(--color-bg-1\) 100%\)/s, '顶部渐变走 token');
assert.match(umWxss, /\.um-card\s*\{[^}]*background:\s*var\(--yt-primary-light\)/s, '信息卡背景走 token');
assert.match(umWxss, /\.um-title\s*\{[^}]*color:\s*var\(--color-text-base\)/s, '标题文字走 token');
assert.match(umWxss, /\.um-btn--later\s*\{[^}]*background:\s*var\(--yt-primary-lighter\)[^}]*color:\s*var\(--um-accent-text\)[^}]*border:\s*2rpx solid var\(--um-accent-border\)/s, '稍后按钮走 token');
assert.match(umWxss, /\.um-btn--reload\s*\{[^}]*background:\s*var\(--yt-primary\)[^}]*color:\s*var\(--um-on-primary\)/s, '主按钮保留品牌黄 + 深色字');
assert.match(umWxss, /\.um-actions\s*\{[^}]*padding-bottom:\s*calc\(40rpx \+ env\(safe-area-inset-bottom\)\)/s, '保留底部安全区几何');
assert.match(umWxss, /transition:\s*transform 0\.24s ease, opacity 0\.24s ease;/, '保留卡片动效');
assert.ok(!/background:\s*#ffffff\b/i.test(umWxss), '不得残留硬编码白色背景');
assert.ok(!/color:\s*#1D2129\b/i.test(umWxss), '不得残留硬编码主文字色');
assert.ok(!/color:\s*#4E5969\b/i.test(umWxss), '不得残留硬编码正文色');
assert.ok(!/color:\s*#86909C\b/i.test(umWxss), '不得残留硬编码次要文字色');
assert.ok(!/background:\s*#FFF7D1\b/i.test(umWxss), '不得残留硬编码浅黄背景');
assert.ok(!/linear-gradient\(180deg,\s*#FFFBEA/i.test(umWxss), '不得残留硬编码渐变');

// ===== 2. post-card 徽章暗色/对比修正 =====
const pcWxss = read('components/post-card/post-card.wxss');
const badgePlatform = rule(pcWxss, '.badge-platform');
assert.match(badgePlatform, /background:\s*var\(--yt-primary-light,\s*#FFF7D1\)/, 'badge-platform 背景走主题 token');
assert.match(badgePlatform, /color:\s*var\(--yt-text-main,\s*#735700\)/, 'badge-platform 文字走主题 token');
assert.match(badgePlatform, /border:\s*1rpx solid var\(--yt-primary-dark,\s*#E3BD22\)/, 'badge-platform 边框走主题 token');
const badgePin = rule(pcWxss, '.badge-pin');
assert.match(badgePin, /background:\s*var\(--yt-primary-light,\s*#FFF7D1\)/, 'badge-pin 背景走主题浅底 token');
assert.match(badgePin, /color:\s*var\(--yt-text-main,\s*#1D2129\)/, 'badge-pin 文字走主题 token');
const badgeFeature = rule(pcWxss, '.badge-feature');
assert.match(badgeFeature, /background:\s*#D92B4B/i, 'badge-feature 改深红底');
assert.match(badgeFeature, /color:\s*#FFFFFF/i, 'badge-feature 保持白字');
assert.ok(contrast('#D92B4B', '#FFFFFF') >= 4.5, 'badge-feature 白字对比度 ≥4.5');
const badgeBoost = rule(pcWxss, '.badge-boost');
assert.match(badgeBoost, /background:\s*#C59A00/i, 'badge-boost 保持品牌深黄底');
assert.match(badgeBoost, /color:\s*#1D2129/i, 'badge-boost 改深色字');
assert.ok(contrast('#C59A00', '#1D2129') >= 4.5, 'badge-boost 深色字对比度 ≥4.5');
const pcAnonBadge = rule(pcWxss, '.anon-badge');
assert.match(pcAnonBadge, /background:\s*var\(--yt-primary-light,\s*#FFF7D1\)/, 'post-card 匿名徽章背景走主题 token');
assert.match(pcAnonBadge, /color:\s*var\(--yt-text-main\)/, 'post-card 匿名徽章文字走主题 token');
assert.ok(!/background:\s*#FFF7D1\b/i.test(pcAnonBadge), '匿名徽章不得残留浅黄硬编码');
// 暗色 token 组合对比校验：rgba(249,200,1,0.18) 叠 #1A1A2A 上的浅底 + #E8E8F0 文字
const darkChipBg = composite('#F9C801', 0.18, '#1A1A2A');
assert.ok(contrast(darkChipBg, '#E8E8F0') >= 4.5, '暗色浅黄底 token + 浅色字对比度 ≥4.5');
assert.ok(contrast('#FFF7D1', '#1D2129') >= 4.5, '浅色浅黄底 token + 深色字对比度 ≥4.5');

// ===== 3. square 热榜/匿名徽章 token 化 =====
const sqWxml = read('pages/square/index.wxml');
const sqWxss = read('pages/square/index.wxss');
assert.match(
  sqWxml,
  /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}">/,
  'square 根类保留主题契约',
);
const sqHotBadge = rule(sqWxss, '.hot-badge');
assert.match(sqHotBadge, /background:\s*var\(--yt-primary-light/, 'hot-badge 背景走主题 token');
assert.match(sqHotBadge, /color:\s*var\(--yt-text-main/, 'hot-badge 文字走主题 token');
assert.ok(!/background:\s*rgba\(/.test(sqHotBadge), 'hot-badge 不得裸用 rgba 亮黄底');
const sqAnonBadge = rule(sqWxss, '.anon-badge');
assert.match(sqAnonBadge, /background:\s*var\(--yt-primary-light,\s*#FFF7D1\)/, 'square 匿名徽章背景走主题 token');
assert.match(sqAnonBadge, /color:\s*var\(--yt-text-main/, 'square 匿名徽章文字走主题 token');
assert.ok(!/background:\s*#FFF7D1\b/i.test(sqAnonBadge), 'square 匿名徽章不得残留浅黄硬编码');
assertWxmlClean('pages/square/index.wxml', sqWxml);
assertBalancedWxml('pages/square/index.wxml', sqWxml);

// ===== 4. app.wxss：徽章 token + root-portal 弹层兼容 =====
const appCss = read('app.wxss');
const ytBadge = rule(appCss, '.yt-platform-badge');
assert.match(ytBadge, /border:\s*1rpx solid var\(--yt-primary-dark,\s*#E3BD22\)/, 'yt-platform-badge 边框 token + fallback');
assert.match(ytBadge, /background:\s*var\(--yt-primary-light,\s*#FFF7D1\)/, 'yt-platform-badge 背景 token + fallback');
assert.match(ytBadge, /color:\s*var\(--yt-text-main,\s*#735700\)/, 'yt-platform-badge 文字 token + fallback');
const admBadge = rule(appCss, '.adm-platform-badge');
assert.match(admBadge, /border:\s*1rpx solid var\(--yt-primary-dark,\s*#E3BD22\)/, 'adm-platform-badge 边框 token + fallback');
assert.match(admBadge, /background:\s*var\(--yt-primary-light,\s*#FFF7D1\)/, 'adm-platform-badge 背景 token + fallback');
assert.match(admBadge, /color:\s*var\(--yt-text-main,\s*#735700\)/, 'adm-platform-badge 文字 token + fallback');
const admDialog = rule(appCss, '.adm-dialog');
assert.match(admDialog, /--yt-card:\s*#FFFFFF/i, 'root-portal 弹层自持 --yt-card');
assert.match(admDialog, /--yt-text-main:\s*#1D2129/i, 'root-portal 弹层自持 --yt-text-main');
assert.match(admDialog, /--yt-primary-light:\s*#FFF7D1/i, 'root-portal 弹层自持 --yt-primary-light');
assert.match(admDialog, /--yt-primary-dark:\s*#C59A00/i, 'root-portal 弹层自持 --yt-primary-dark');
assert.match(admDialog, /--yt-mask:\s*rgba\(0, 0, 0, 0\.5\)/, 'root-portal 弹层自持遮罩 token');
const admPanel = rule(appCss, '.adm-dialog-panel');
assert.match(admPanel, /background-color:\s*var\(--yt-card,\s*#FFFFFF\)/, '弹层面板保持 --yt-card fallback（P18-1）');
const admMask = rule(appCss, '.adm-dialog-mask');
assert.match(admMask, /background-color:\s*var\(--yt-mask,\s*rgba\(0, 0, 0, 0\.5\)\)/, '弹层遮罩 token + 原值 fallback');
assert.ok(!/\.circle-switch\b/.test(appCss), 'app.wxss 无旧 circle-switch 残留');
assert.ok(!/\.menu-mask\b/.test(appCss), 'app.wxss 无旧 menu-mask 残留');
assert.ok(!/\.menu-sheet\b/.test(appCss), 'app.wxss 无旧 menu-sheet 残留');
assert.ok(!/\.sheet-/.test(appCss), 'app.wxss 无旧 sheet-* 残留');

// ===== 5. 广场无旧圈子切换/菜单入口残留 =====
assert.ok(!/circle-switch/.test(sqWxml), 'square 无 circle-switch 残留');
assert.ok(!/menu-mask|menu-sheet/.test(sqWxml), 'square 无旧菜单弹层残留');
assert.ok(!/goSwitch|goCommunityList|showCommunityMenu|hideCommunityMenu/.test(sqWxml), 'square 无旧切换事件残留');

// ===== 6. custom-tab-bar 暗色 accent 策略（保留 #b8862b，对比度 ≥4.5） =====
const tbWxss = read('custom-tab-bar/index.wxss');
const tbWxml = read('custom-tab-bar/index.wxml');
const tbTs = read('custom-tab-bar/index.ts');
assert.match(rule(tbWxss, '.tabbar'), /--tb-accent:\s*#f9c801/i, 'tabbar 浅色 accent 为品牌黄');
const tbDark = rule(tbWxss, '.tabbar.theme-dark');
assert.match(tbDark, /--tb-bg:\s*#1a1a2a/i, 'tabbar 暗色底保持');
assert.match(tbDark, /--tb-accent:\s*#b8862b/i, 'tabbar 暗色 accent 保持提亮金 #b8862b');
assert.ok(contrast('#b8862b', '#1a1a2a') >= 4.5, 'tabbar 暗色 accent 对底色对比 ≥4.5');
assert.match(tbWxml, /class="tabbar \{\{theme === 'dark' \? 'theme-dark' : ''\}\}"/, 'tabbar 根节点挂暗色类');
assert.match(tbTs, /subscribeThemeState\(/, 'tabbar 订阅全局主题态');
assert.match(tbTs, /accentStyle:\s*state\.onDark \? '' : `--tb-accent: \$\{state\.themeColor\};`/, 'tabbar 暗色不注入暗变体主题色');
for (const p of ['/pages/square/index', '/pages/notifications/index', '/pages/party/index', '/pages/profile/index']) {
  assert.ok(tbTs.includes(p), `tabbar 路径保持 ${p}`);
}

// ===== 7. 用户可见「树洞」残留扫描（仅允许注释/内部白名单） =====
// 白名单：内部更新日志 emoji 归类（不上屏），以及源码注释中的内部命名。
const SHT_HOLE_WHITELIST = new Set(['utils/update.ts']);
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}
function stripComments(src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}
function scanTreehole(dir) {
  const hits = [];
  for (const full of walk(path.join(root, dir))) {
    const rel = path.relative(root, full).replace(/\\/g, '/');
    if (SHT_HOLE_WHITELIST.has(rel)) continue;
    if (!/\.(wxml|ts|json)$/.test(rel)) continue;
    const raw = fs.readFileSync(full, 'utf8');
    const cleaned = rel.endsWith('.ts') || rel.endsWith('.wxml') ? stripComments(raw) : raw;
    if (cleaned.includes('树洞')) hits.push(rel);
  }
  return hits;
}
const treeholeHits = [
  ...scanTreehole('pages'),
  ...scanTreehole('components'),
  ...scanTreehole('custom-tab-bar'),
  ...scanTreehole('utils'),
];
assert.deepEqual(treeholeHits, [], `用户可见「树洞」残留（非注释）：${treeholeHits.join(', ')}`);
const appJsonRaw = read('app.json');
assert.ok(!appJsonRaw.includes('树洞'), 'app.json 无用户可见「树洞」残留');
assert.match(appJsonRaw, /"update-modal":\s*"\/components\/update-modal\/index"/, 'update-modal 保持全局注册');

console.log('smoke-p18-shell: ALL PASS');
