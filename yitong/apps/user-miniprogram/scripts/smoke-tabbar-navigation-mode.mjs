import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const headerStyles = readFileSync(resolve(root, 'components/tab-page-header/index.wxss'), 'utf8');
const titleRule = headerStyles.match(/\.tab-page-header__title\s*\{[\s\S]*?\}/u)?.[0] ?? '';

// 4 tab 骨架：广场/搜索/消息/我的；表白墙/树洞/兼职从 tab 降级为广场二级页（保留 custom 导航与返回按钮）
const tabBar = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8')).tabBar;
assert.deepEqual(
  tabBar.list.map((item) => item.pagePath),
  ['pages/square/index', 'pages/content-search/index', 'pages/notifications/index', 'pages/profile/index'],
  'tabBar 必须为广场/搜索/消息/我的 4 tab',
);

// 原生标题页（新 tab）：搜索/消息保留系统导航栏与标题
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

// custom 导航页：广场/我的（tab 页）+ 表白墙/树洞/兼职（降级页，须带返回按钮）
for (const [pagePath, title, back] of [
  ['pages/square/index', null, false],
  ['pages/confession/index', '表白墙', true],
  ['pages/treehole/index', '树洞', true],
  ['pages/job/index', '兼职', true],
  ['pages/profile/index', '我的', false],
]) {
  const config = JSON.parse(readFileSync(resolve(root, `${pagePath}.json`), 'utf8'));
  assert.equal(config.navigationStyle, 'custom', `${pagePath} 必须与其他 tab 页统一使用 custom 导航`);

  if (!title) continue;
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
