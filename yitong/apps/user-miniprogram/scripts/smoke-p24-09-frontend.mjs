import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P24-09 跑腿固定入口前端静态契约 smoke：
// - 广场（首页）固定「校园跑腿」快捷入口（主题 token / 暗色 / 不新增图片）
// - custom tabBar 中间按钮弹层：发帖 / 校园跑腿 / 取消，保留发帖主入口、未读角标、主题订阅
// - 个人页跑腿入口保留
// - 管理端 Banner（PAGE 站内路径）可配置 /pages/errand/home/index 跳转，无需后端改动
// - WXML 约束（无方法调用/字面量、标签平衡）与无新增静态图片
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
  assert.doesNotMatch(src, /\{\{\s*\[/, `${name} WXML 不得包含数组字面量`);
  assert.doesNotMatch(src, /\{\{\s*\{/, `${name} WXML 不得包含对象字面量`);
}

const appConfig = JSON.parse(read('app.json'));
const squareTs = read('pages/square/index.ts');
const squareWxml = read('pages/square/index.wxml');
const squareWxss = read('pages/square/index.wxss');
const tabbarTs = read('custom-tab-bar/index.ts');
const tabbarWxml = read('custom-tab-bar/index.wxml');
const tabbarWxss = read('custom-tab-bar/index.wxss');
const profileTs = read('pages/profile/index.ts');
const profileWxml = read('pages/profile/index.wxml');

const ERRAND_HOME = '/pages/errand/home/index';

// 1. 分包路由存在（固定入口指向的页面必须已注册）
const errandSub = (appConfig.subPackages ?? []).find((sub) => sub.root === 'pages/errand');
assert.ok(errandSub, 'app.json 必须注册 pages/errand 分包');
assert.ok(errandSub.pages.includes('home/index'), 'pages/errand 分包必须包含 home/index');

// 2. 广场固定「校园跑腿」入口：快捷宫格首位 + 动态 navigateTo + 主题 token + 无新图片
const quickEntriesMatch = squareWxml.match(/<view class="quick-entries">[\s\S]*?<\/view>\s*<!-- 公告 -->/);
assert.ok(quickEntriesMatch, '广场必须保留 P17 quick-entries 快捷宫格结构');
const quickEntries = quickEntriesMatch[0];
assert.match(
  quickEntries,
  /<view class="quick-item" data-path="\/pages\/errand\/home\/index" bindtap="goQuickEntry">[\s\S]*?<text class="quick-text">校园跑腿<\/text>[\s\S]*?<\/view>/,
  '广场快捷宫格必须包含固定「校园跑腿」入口并走 goQuickEntry',
);
const errandQuickBlock = quickEntries.match(/<view class="quick-item" data-path="\/pages\/errand\/home\/index"[\s\S]*?<\/text>\s*<\/view>/)?.[0] ?? '';
assert.ok(errandQuickBlock.length > 0, '无法定位广场跑腿快捷入口块');
// P32 取消不新增图片约束：跑腿入口改用 ui-errand 图标素材
assert.match(errandQuickBlock, /<image[^>]*class="quick-icon-img"[^>]*src="\/assets\/icons\/ui-errand\.png"/, '广场跑腿入口使用 ui-errand 图标素材');
assert.doesNotMatch(errandQuickBlock, /\.(?:jpg|jpeg|svg|webp)/i, '广场跑腿入口仅使用 ui-errand.png 图标');
assert.match(squareWxss, /\.quick-icon-img\s*\{[^}]*width:\s*48rpx/s, '广场快捷入口图标尺寸统一');
assert.match(squareWxss, /\.quick-icon-errand\s*\{[^}]*var\(--yt-primary-light\)/s, '广场跑腿图标背景必须复用主题 token');
assert.match(squareWxss, /\.quick-icon-glyph\s*\{[^}]*color:\s*var\(--yt-primary-dark\)/s, '广场跑腿字符图标前景必须复用主题 token');
assert.match(
  squareTs,
  /goQuickEntry\(e: WechatMiniprogram\.TouchEvent\)\s*\{[\s\S]*?wx\.navigateTo\(\{ url: path \}\);/,
  '广场快捷入口必须走 goQuickEntry navigateTo',
);
assertWxmlClean('pages/square/index.wxml', squareWxml);
assertBalancedWxml('pages/square/index.wxml', squareWxml);

// 3. 广场 Banner 配置可跳跑腿：PAGE 类型按任意 /pages/ 路径 navigateTo，跑腿页不在 tab 白名单
const bannerTap = squareTs.match(/onBannerTap\(e: WechatMiniprogram\.TouchEvent\)\s*\{[\s\S]*?\n  \},/)?.[0] ?? '';
assert.ok(bannerTap.length > 0, '广场必须保留 onBannerTap');
assert.match(bannerTap, /const pagePath = queryIndex >= 0 \? linkUrl\.slice\(0, queryIndex\) : linkUrl;/, 'Banner PAGE 跳转必须按站内路径处理');
assert.match(bannerTap, /if \(!pagePath\.startsWith\('\/pages\/'\)\)/, 'Banner PAGE 必须支持任意 /pages/ 站内路径');
assert.match(bannerTap, /wx\.navigateTo\(\{ url: linkUrl \}\)/, '非 tab 站内 Banner 走 navigateTo 保留 query');
const tabPagesLine = bannerTap.match(/const tabPages = \[[^\]]*\];/)?.[0] ?? '';
assert.ok(tabPagesLine.length > 0, 'Banner 必须保留 tab 页切换白名单');
assert.ok(!tabPagesLine.includes('pages/errand'), '跑腿页不得进入 tab 白名单，需走 navigateTo 进入分包页');

// 4. 个人主页入口保留
assert.match(profileWxml, /bindtap="goErrand"[\s\S]*?校园跑腿/, '个人页「校园跑腿」入口必须保留');
assert.match(profileTs, /goErrand\(\)\s*\{[\s\S]*?\/pages\/errand\/home\/index/, '个人页 goErrand 跳转跑腿大厅必须保留');

// 5. custom tabBar 中间按钮弹层
assert.match(tabbarTs, /showPublishMenu:\s*false/, 'custom tabBar 必须声明弹层显隐状态 showPublishMenu');
assert.match(tabbarWxml, /catchtap="togglePublishMenu"/, '中间按钮点击必须切换弹层');
assert.match(tabbarWxml, /wx:if="\{\{showPublishMenu\}\}"/, '弹层必须由 showPublishMenu 控制');
assert.match(tabbarWxml, /catchtap="closePublishMenu"/, '彈层遮罩/取消必须可关闭');
assert.match(tabbarWxml, /catchtouchmove="noop"/, '弹层遮罩必须吞掉底层滚动');
assert.match(tabbarTs, /togglePublishMenu\(\)\s*\{[\s\S]*?showPublishMenu:\s*!this\.data\.showPublishMenu/, 'togglePublishMenu 必须切换状态');
assert.match(tabbarTs, /goPublish\(\)\s*\{[\s\S]*?wx\.navigateTo\(\{ url: '\/pages\/post-create\/index' \}\);/, '发帖选项必须保留进入发帖页');
assert.match(tabbarTs, /goErrand\(\)\s*\{[\s\S]*?wx\.navigateTo\(\{ url: '\/pages\/errand\/home\/index' \}\);/, '跑腿选项必须进入跑腿大厅');
assert.match(tabbarTs, /closePublishMenu\(\)\s*\{[\s\S]*?showPublishMenu:\s*false/, 'closePublishMenu 必须收起弹层');
assert.match(tabbarTs, /hide\(\)\s*\{[\s\S]*?showPublishMenu:\s*false/, '页面隐藏时必须收起弹层');
assert.match(tabbarTs, /show\(\)\s*\{[\s\S]*?showPublishMenu:\s*false/, '页面展示时必须收起弹层');

const tabbarTemplateChecks = [
  [/class="tabbar-popup-mask"[\s\S]*?catchtap="closePublishMenu"/, '弹层遮罩关闭'],
  [/class="tabbar-publish-text">发帖<\//, '中间按钮保留发帖文案'],
  [/hover-class="tabbar-popup-option-hover"[^>]*catchtap="goPublish"[\s\S]*?class="tabbar-popup-title">发帖<\//, '弹层发帖选项'],
  [/hover-class="tabbar-popup-option-hover"[^>]*catchtap="goErrand"[\s\S]*?class="tabbar-popup-title">校园跑腿<\//, '弹层校园跑腿选项'],
  [/catchtap="goErrand"[\s\S]*?class="tabbar-popup-glyph-img"[\s\S]*?src="\/assets\/icons\/ui-errand\.png"/, 'P32 跑腿选项使用 ui-errand 图标素材'],
  [/class="tabbar-popup-cancel"[\s\S]*?>取消<\//, '弹层取消按钮'],
];
for (const [pattern, message] of tabbarTemplateChecks) {
  assert.match(tabbarWxml, pattern, `custom tabBar 弹层契约缺失：${message}`);
}

// 弹层主题/暗色/层级/无新图片
assert.match(tabbarWxml, /class="tabbar-popup \{\{theme === 'dark' \? 'theme-dark' : ''\}\}"/, '弹层根节点必须跟随全局暗色主题');
assert.match(tabbarWxss, /\.tabbar-popup\s*\{[\s\S]*?--tb-bg:\s*#ffffff;[\s\S]*?--tb-border:\s*#e5e6eb;[\s\S]*?--tb-text-selected:\s*#1d2129;[\s\S]*?--tb-accent:\s*#f9c801;/, '弹层主题变量自持（浅色）');
assert.match(tabbarWxss, /\.tabbar-popup\.theme-dark\s*\{[\s\S]*?--tb-bg:\s*#1a1a2a;[\s\S]*?--tb-text-selected:\s*#e8e8f0;[\s\S]*?--tb-accent:\s*#b8862b;/, '弹层主题变量自持（暗色）');
assert.match(tabbarWxss, /\.tabbar-popup-mask\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?z-index:\s*1001;/, '弹层遮罩必须 fixed 且高于 tabbar');
assert.match(tabbarWxss, /\.tabbar-popup-panel\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?bottom:\s*calc\(var\(--yt-tabbar-height,\s*104rpx\)\s*\+\s*env\(safe-area-inset-bottom\)\s*\+\s*24rpx\);[\s\S]*?z-index:\s*1002;/, '弹层面板必须固定于 tabbar 上方并避让安全区');
assert.match(tabbarWxss, /\.tabbar-publish\.open \.tabbar-publish-plus\s*\{[\s\S]*?transform:\s*rotate\(45deg\)/, '弹层展开时中间加号需旋转反馈');
// 无新图片：custom-tab-bar 源码不出现静态图片字面量（图标仍走既有 items 路径）
// P32 取消不新增图片约束：弹层跑腿选项改用 ui-errand 图标（其余仍走既有 items 路径）
const tabbarWxmlStripped = tabbarWxml.replace(/\/assets\/icons\/ui-errand\.png/g, '');
assert.doesNotMatch(tabbarWxmlStripped, /\.png|\.jpg|\.jpeg|\.svg|\.webp/i, 'custom tabBar 仅允许 ui-errand 图标素材');
assert.doesNotMatch(tabbarWxss, /url\(|\.png|\.jpg|\.jpeg|\.svg|\.webp/i, 'custom tabBar 样式不得新增静态图片');
// 未读角标 / 主题订阅 / 四 tab 骨架不回归
assert.match(tabbarWxml, /item\.pagePath === '\/pages\/notifications\/index' && unreadBadge/, '消息未读角标不回归');
assert.match(tabbarWxml, /wx:for="\{\{items\}\}"[\s\S]*?wx:key="pagePath"/, '底栏 4 项循环不回归');
assert.match(tabbarTs, /subscribeThemeState\(/, '主题订阅不回归');
assert.match(tabbarTs, /subscribeNotificationUnread\(/, '未读订阅不回归');
assertWxmlClean('custom-tab-bar/index.wxml', tabbarWxml);
assertBalancedWxml('custom-tab-bar/index.wxml', tabbarWxml);

console.log('p24-09 errand entry frontend smoke: ok');
