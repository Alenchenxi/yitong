import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const headerStyles = readFileSync(resolve(root, 'components/tab-page-header/index.wxss'), 'utf8');
const titleRule = headerStyles.match(/\.tab-page-header__title\s*\{[\s\S]*?\}/u)?.[0] ?? '';

// 5 槽骨架：首页/消息/发帖(中间特殊位直进发帖页)/攒局/我的；搜索移出 tab 保留普通页；
// 表白墙/树洞/兼职从 tab 降级为广场二级页（保留 custom 导航与返回按钮）。
const tabBar = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8')).tabBar;
assert.deepEqual(
  tabBar.list.map((item) => item.pagePath),
  ['pages/square/index', 'pages/notifications/index', 'pages/party/index', 'pages/profile/index'],
  'tabBar 必须为首页/消息/攒局/我的 4 个真实 tab 页（中间发帖位由 custom tabBar 渲染）',
);
assert.deepEqual(
  tabBar.list.map((item) => item.text),
  ['首页', '消息', '攒局', '我的'],
  'tabBar 文案对齐校友圈：首页/消息/攒局/我的',
);

const customTabBarTemplate = readFileSync(resolve(root, 'custom-tab-bar/index.wxml'), 'utf8');
assert.match(customTabBarTemplate, /catchtap="goPublish"/u, 'custom tabBar 必须保留中间发帖槽（直进发帖页）');
assert.match(customTabBarTemplate, /index === 1/u, '中间发帖槽必须位于第 3 槽（首页/消息之后）');

const customTabBarSource = readFileSync(resolve(root, 'custom-tab-bar/index.ts'), 'utf8');
assert.match(
  customTabBarSource,
  /goPublish\(\)\s*\{[\s\S]*?wx\.navigateTo\(\{ url: '\/pages\/post-create\/index' \}\);/u,
  '发帖入口必须进入发帖页',
);
assert.doesNotMatch(customTabBarSource, /pages\/content-search\/index/u, '搜索不得继续作为 tabBar 项');
assert.match(customTabBarSource, /text: '首页'/u, '首页槽文案');
assert.match(customTabBarSource, /text: '攒局'/u, '攒局槽文案');

// 原生标题页（非 tab 普通页）：搜索/消息保留系统导航栏与标题
for (const [pagePath, title] of [
  ['pages/content-search/index', '搜索'],
  ['pages/notifications/index', '消息中心'],
]) {
  const config = JSON.parse(readFileSync(resolve(root, `${pagePath}.json`), 'utf8'));
  assert.equal(
    config.navigationBarTitleText,
    title,
    `${pagePath} 应保留系统导航标题`,
  );
}

assert.match(titleRule, /font-size:\s*34rpx;/u, '共享页头标题必须使用 34rpx 标题字号');
assert.match(titleRule, /font-weight:\s*400;/u, '共享页头标题必须使用 400 常规字重');

// custom 导航页：首页/攒局/我的（tab 页）+ 表白墙/树洞/兼职（降级页，须带返回按钮）
for (const [pagePath, title, back] of [
  ['pages/square/index', null, false],
  ['pages/party/index', '攒局', false],
  ['pages/confession/index', '表白墙', true],
  ['pages/treehole/index', '秘密校园', true],
  ['pages/job/index', '兼职', true],
  ['pages/profile/index', '我的', false],
]) {
  const config = JSON.parse(readFileSync(resolve(root, `${pagePath}.json`), 'utf8'));
  assert.equal(config.navigationStyle, 'custom', `${pagePath} 必须与其他 tab 页统一使用 custom 导航`);

  if (!title) continue;
  if (pagePath === 'pages/profile/index') {
    const template = readFileSync(resolve(root, `${pagePath}.wxml`), 'utf8');
    assert.match(template, /mine-nav-title[^>]*>我的</, '我的页主题色头图展示标题「我的」');
    continue;
  }
  assert.equal(
    config.usingComponents?.['tab-page-header'],
    '/components/tab-page-header/index',
    `${pagePath} 必须复用统一 tab 页头组件`,
  );
  const template = readFileSync(resolve(root, `${pagePath}.wxml`), 'utf8');
  assert.match(
    template,
    new RegExp(`<tab-page-header\\s+title="${title}"(?:\\s+back="\\{\\{true\\}\\}")?(?:\\s*/>|>[\\s\\S]*?</tab-page-header>)`),
    `${pagePath} 必须展示对应底栏标题`,
  );
  if (back) {
    assert.match(
      template,
      new RegExp(`<tab-page-header\\s+title="${title}"\\s+back="\\{\\{true\\}\\}"`),
      `${pagePath} 从 tab 降级为二级页，页头必须提供返回按钮`,
    );
  }
}

console.log('tabbar navigation mode smoke: ok');