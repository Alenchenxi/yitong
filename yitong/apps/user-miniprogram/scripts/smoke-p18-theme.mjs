import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P18-11 主题对齐与暗色缺口静态契约 smoke（W1：主题页 + 组 a/组 b 部分接入页）
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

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

// 1. 组 a：根类补 theme-color-*，删除行内两变量 style
const groupARoots = [
  ['hot', 'pages/hot/index.wxml', /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}">/],
  ['post-create/select-topic', 'pages/post-create/select-topic/index.wxml', /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}">/],
  ['search/subscribe', 'pages/search/subscribe/index.wxml', /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}">/],
  ['treehole/chat', 'pages/treehole/chat/index.wxml', /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\} skin-\{\{chatSkin\}\}[^"]*">/],
];
for (const [name, rel, re] of groupARoots) {
  const wxml = read(rel);
  assert.match(wxml, re, `${name} 根类必须挂 theme-color-{{themeColorName}}`);
  assert.ok(!/--color-theme:\s*\{\{themeColor\}\}/.test(wxml), `${name} 删除行内 --color-theme 变量`);
  assert.ok(!/--yt-primary:\s*\{\{themeColor\}\}/.test(wxml), `${name} 删除行内 --yt-primary 变量`);
  assertWxmlClean(rel, wxml);
  assertBalancedWxml(rel, wxml);
  const ts = read(rel.replace(/\.wxml$/, '.ts'));
  assert.match(ts, /themeColorName/, `${name} TS 必须提供 themeColorName 数据`);
}

// 2. 组 b：profile/edit 根类补 theme-color-* + 主色换 token
const editWxml = read('pages/profile/edit/index.wxml');
const editWxss = read('pages/profile/edit/index.wxss');
assert.match(
  editWxml,
  /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}">/,
  'profile/edit 根类必须补 theme-color-{{themeColorName}}',
);
assert.match(editWxss, /\.save-btn\s*\{[^}]*background:\s*var\(--color-theme\)/s, 'profile/edit 保存按钮背景走 --color-theme');
assert.ok(!/#f9c801/i.test(editWxss), 'profile/edit wxss 不得残留主色 hex');
assertWxmlClean('pages/profile/edit/index.wxml', editWxml);
assertBalancedWxml('pages/profile/edit/index.wxml', editWxml);

// 3. 组 b：treehole/chat-index|chat-setting|chat-theme 根类 + data/onShow themeColorName
const treeholeSubs = [
  ['pages/treehole/chat-index/index.wxml', 'pages/treehole/chat-index/index.ts'],
  ['pages/treehole/chat-setting/index.wxml', 'pages/treehole/chat-setting/index.ts'],
  ['pages/treehole/chat-theme/index.wxml', 'pages/treehole/chat-theme/index.ts'],
];
for (const [wxmlRel, tsRel] of treeholeSubs) {
  const wxml = read(wxmlRel);
  const ts = read(tsRel);
  assert.match(wxml, /<view class="page (?:page-theme-root )?theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, `${wxmlRel} 根类必须补 theme-color-{{themeColorName}}`);
  assertWxmlClean(wxmlRel, wxml);
  assertBalancedWxml(wxmlRel, wxml);
  assert.match(ts, /themeColorName:\s*'yellow'/, `${tsRel} data 必须补 themeColorName`);
  assert.match(ts, /onShow\(\)\s*\{[\s\S]*?themeColorName:\s*state\.themeColorName/, `${tsRel} onShow 必须同步 themeColorName`);
  assert.match(ts, /getThemeState\(\)/, `${tsRel} 必须从全局主题态取 themeColorName`);
}
const chatIndexTs = read('pages/treehole/chat-index/index.ts');
assert.match(chatIndexTs, /subscribeTheme\([\s\S]*?getThemeState\(\)[\s\S]*?themeColorName/, 'chat-index 订阅回调同步 themeColorName');

// 4. 主题页：预览浮层导航标题/底色/复原 + 尺寸 + 圆点内联色 + 提交锁
const themeWxml = read('pages/settings/theme/index.wxml');
const themeTs = read('pages/settings/theme/index.ts');
const themeWxss = read('pages/settings/theme/index.wxss');
const themeJson = JSON.parse(read('pages/settings/theme/index.json'));

assert.equal(themeJson.navigationBarTitleText, '主题设置', '主题页 json 标题保持「主题设置」');
assert.match(themeTs, /PAGE_TITLE = '主题设置'/, 'TS 保留默认页标题常量');
assert.match(themeTs, /function resolveNavFrontColor\(/, 'TS 必须按亮度计算导航前景色');
assert.match(themeTs, /0\.299 \* r \+ 0\.587 \* g \+ 0\.114 \* b/, '导航前景色亮度公式');
assert.match(themeTs, /applyPreviewNavChrome\(option: ThemeColorOption, state: ThemeState\)/, '预览导航取预览主题');
assert.match(themeTs, /const backgroundColor = state\.onDark && option\.darkColor \? option\.darkColor : option\.color;/, '预览导航底色：暗色取 darkColor，浅色取 color');
assert.match(themeTs, /wx\.setNavigationBarTitle\(\{ title: option\.name \}\)/, '预览浮层导航标题改为主题名');
assert.match(themeTs, /wx\.setNavigationBarColor\(\{[\s\S]*?frontColor: resolveNavFrontColor\(backgroundColor\)[\s\S]*?backgroundColor,/, '预览浮层导航栏底色取预览主题 + 前景按亮度');
assert.match(themeTs, /openDetail\(name: string\)[\s\S]*?applyPreviewNavChrome\(option, state\)/, 'openDetail 应用预览导航');
assert.match(themeTs, /onShow\(\)[\s\S]*?app\.syncThemeChrome\(\)[\s\S]*?applyPreviewNavChrome\(option, state\)/, 'onShow 先复原主题再按浮层态重应用预览导航');
assert.match(
  themeTs,
  /onCloseDetail\(\)\s*\{[\s\S]*?wx\.setNavigationBarTitle\(\{ title: PAGE_TITLE \}\)[\s\S]*?syncThemeChrome\(\)/,
  '关闭浮层恢复「主题设置」标题并调用 app.syncThemeChrome() 复原',
);
assert.match(themeTs, /detailSubmitting:\s*false/, 'data 提供提交锁字段');
assert.match(themeTs, /if \(this\.data\.detailSubmitting \|\| this\.data\.detailIsUsing\) return;/, 'onDetailConfirm 入口检查提交锁');
assert.match(themeTs, /this\.setData\(\{ detailSubmitting: true \}\);/, 'onDetailConfirm 上锁');
assert.match(themeTs, /detailSubmitTimer = setTimeout\(/, '提交锁延迟释放');
assert.match(themeTs, /detailDotStyle:\s*`background-color: \$\{option\.color\};`/, '选中圆点颜色取预览主题非暗色变体 color');
assert.ok(!/detailDotStyle:[\s\S]{0,80}darkColor/.test(themeTs), '选中圆点不得取 darkColor');
assert.match(themeWxml, /style="\{\{detailCurIndex === index \? detailDotStyle : ''\}\}"/, '选中圆点内联背景色走 TS 预计算');
// P32 取消不新增图片约束：主题选中态改用 assets/icons 勾选图标
assert.ok(!/<image[^>]*src="(?!\/assets\/icons\/)/.test(themeWxml), '主题页仅使用 assets/icons 图标素材');
assert.match(themeWxml, /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, '主题页根类主题契约保留');
assert.match(themeTs, /themePageInitData\(\)/, '主题页保留 themePageInitData 初始数据');
assertWxmlClean('pages/settings/theme/index.wxml', themeWxml);
assertBalancedWxml('pages/settings/theme/index.wxml', themeWxml);

assert.match(themeWxss, /\.swiper-box\s*\{[^}]*height:\s*1090rpx[^}]*margin-top:\s*60rpx/s, 'swiper-box 1090rpx + 上边距 60rpx');
assert.match(themeWxss, /\.swiper-item\s*\{[^}]*height:\s*1083rpx/s, 'swiper-item 1083rpx');
assert.match(themeWxss, /\.dot-box\s*\{[^}]*margin-top:\s*40rpx/s, 'dot-box 上边距 40rpx');
assert.match(themeWxss, /min-height:\s*800rpx/, '浮层最小高度 800rpx');
assert.ok(!/height:\s*960rpx/.test(themeWxss), '移除旧 960rpx 预览高度');
assert.ok(!/#f9c801/i.test(themeWxss), '主题页 wxss 不得残留主色 hex');
assert.ok(!/#f9c801/i.test(editWxss), '编辑页 wxss 不得残留主色 hex');

// 5. smoke-profile-rich 根类正则允许 theme-color-* 后缀
const profileRich = read('scripts/smoke-profile-rich.mjs');
assert.ok(
  profileRich.includes('(?: theme-color-'),
  'smoke-profile-rich 根类正则允许 theme-color-* 后缀',
);

// 6. W2：主包关键页 + job/detail/job-card 主题接入
for (const rel of [
  'pages/role-select/index.wxml',
  'pages/payment/index.wxml',
  'pages/common/webview/index.wxml',
  'pages/job/detail/index.wxml',
]) {
  const w = read(rel);
  assert.match(w, /page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, `${rel} 根类接入主题`);
  const ts = read(rel.replace(/\.wxml$/, '.ts'));
  assert.match(ts, /themePageInitData\(\)/, `${rel} themePageInitData`);
  assert.match(ts, /bindThemePage\(this\)/, `${rel} bindThemePage`);
  assert.match(ts, /themeUnsubscribe\?\.\(\)|themeUnsubscribe\s*=\s*null/, `${rel} 退订主题`);
  assertWxmlClean(rel, w);
  assertBalancedWxml(rel, w);
}
const jobDetailWxss = read('pages/job/detail/index.wxss');
assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(jobDetailWxss), 'job/detail wxss 无硬编码 hex');
const jobCardWxss = read('components/job-card/job-card.wxss');
assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(jobCardWxss), 'job-card wxss 无硬编码 hex');
for (const rel of ['pages/role-select/index.wxss', 'pages/payment/index.wxss', 'pages/common/webview/index.wxss']) {
  const css = read(rel);
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(css), `${rel} 无硬编码 hex`);
}

console.log('smoke-p18-theme: ALL PASS');
