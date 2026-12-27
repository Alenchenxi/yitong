import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// P19 主包分包瘦身守卫：磁盘页面 <-> app.json 注册双向精确匹配 + 主包硬性页面 + root 不嵌套。
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appConfig = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8'));

const mainPages = appConfig.pages ?? [];
const subpackages = appConfig.subPackages ?? [];

// 1. 注册路由展开：主包 pages + 各分包 root + "/" + page
const registered = [
  ...mainPages,
  ...subpackages.flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`)),
];
const registeredSet = new Set(registered);
assert.equal(registeredSet.size, registered.length, 'app.json 存在重复注册的路由');
assert.ok(subpackages.length > 0, 'app.json 必须配置 subPackages');
assert.ok(mainPages.length > 0, 'app.json 必须保留主包 pages');

// 2. 每条注册路由磁盘四件套齐全
for (const route of registered) {
  for (const ext of ['ts', 'wxml', 'wxss', 'json']) {
    assert.ok(existsSync(resolve(root, `${route}.${ext}`)), `注册路由缺少磁盘文件：${route}.${ext}`);
  }
}

// 3. 磁盘 pages/ 下全部页面文件反查注册（全部且仅一次）
const diskRoutes = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.name.endsWith('.wxml')) {
      diskRoutes.push(relative(root, full).replace(/\\/g, '/').replace(/\.wxml$/, ''));
    }
  }
}
walk(resolve(root, 'pages'));

const diskSet = new Set(diskRoutes);
assert.equal(diskSet.size, diskRoutes.length, '磁盘存在重复页面路由');
const unregistered = diskRoutes.filter((route) => !registeredSet.has(route));
const missingOnDisk = registered.filter((route) => !diskSet.has(route));
assert.deepEqual(unregistered, [], `磁盘页面未注册到 app.json：${unregistered.join(', ')}`);
assert.deepEqual(missingOnDisk, [], `app.json 注册路由在磁盘不存在：${missingOnDisk.join(', ')}`);

// 4. 主包保留页：tabBar 4 页 + role-select / content-search / user-profile / common/webview / payment
const tabPages = (appConfig.tabBar?.list ?? []).map((item) => item.pagePath);
assert.equal(tabPages.length, 4, 'tabBar 必须保持 4 个 tab 承载页');
const requiredMain = [
  ...tabPages,
  'pages/role-select/index',
  'pages/content-search/index',
  'pages/user-profile/index',
  'pages/common/webview/index',
  'pages/payment/index',
];
for (const page of requiredMain) {
  assert.ok(mainPages.includes(page), `主包 pages 必须保留：${page}`);
}
assert.equal(mainPages[0], 'pages/square/index', '主包 pages[0] 必须为首页 pages/square/index');

// 5. 分包 root 不重复、不嵌套、不吞主包页
const roots = subpackages.map((sub) => sub.root);
assert.equal(new Set(roots).size, roots.length, '分包 root 存在重复');
for (const a of roots) {
  for (const b of roots) {
    if (a !== b) {
      assert.ok(!a.startsWith(`${b}/`), `分包 root 存在前缀嵌套：${b} -> ${a}`);
    }
  }
  for (const page of mainPages) {
    assert.ok(!page.startsWith(`${a}/`), `主包页面不得落在分包 root 下：${page}（root ${a}）`);
  }
}

// 6. preloadRule（若配置）：仅 wifi、目标页面已注册、分包名/root 有效
for (const [rulePage, rule] of Object.entries(appConfig.preloadRule ?? {})) {
  assert.ok(registeredSet.has(rulePage), `preloadRule 页面未注册：${rulePage}`);
  assert.equal(rule.network, 'wifi', `preloadRule ${rulePage} 仅允许 wifi`);
  const validTargets = new Set(subpackages.flatMap((sub) => [sub.root, ...(sub.name ? [sub.name] : [])]));
  for (const target of rule.packages ?? []) {
    assert.ok(validTargets.has(target), `preloadRule ${rulePage} 指向无效分包：${target}`);
  }
}

// 7. P23-04 / P24-03 漂流瓶分包：精确路由集合（16 页）
const bottleSub = subpackages.find((sub) => sub.root === 'pages/bottle');
assert.ok(bottleSub, 'app.json 必须注册 pages/bottle 分包');
assert.deepEqual(
  [...bottleSub.pages].sort(),
  [
    'account/index',
    'before-match/index',
    'card/index',
    'chat/index',
    'detail/index',
    'fly-group/index',
    'home/index',
    'match/index',
    'my/index',
    'qiubo/guess/index',
    'qiubo/index',
    'qiubo/leaderboard/index',
    'qiubo/received/index',
    'qiubo/search/index',
    'qiubo/send/index',
    'recharge-history/index',
  ],
  'pages/bottle 分包页面集合必须与计划一致（P24-03 完整版 16 页）',
);

// 8. P24-05 社团分包：精确路由集合（原 6 页 + 新增 admin-life/stream 共 8 页）
const societySub = subpackages.find((sub) => sub.root === 'pages/society');
assert.ok(societySub, 'app.json 必须注册 pages/society 分包');
assert.deepEqual(
  [...societySub.pages].sort(),
  [
    'activity/index',
    'admin-life/index',
    'homepage/index',
    'index/index',
    'leaderboard/index',
    'login/index',
    'search/index',
    'stream/index',
  ],
  'pages/society 分包页面集合必须为 8 页（含 P24-05 新增 admin-life/stream）',
);
assert.equal(societySub.pages.length, 8, 'pages/society 必须精确为 8 页（原 6 + 新增 admin-life/stream 2）');
assert.equal(subpackages.length, 39, '分包数必须保持 39 个');
assert.equal(registered.length, 136, '路由总数 136（含 P24-03 漂流瓶完整版 +10、P24-06 会员中心 +1）');
assert.equal(
  registered.length,
  mainPages.length + subpackages.reduce((sum, sub) => sum + sub.pages.length, 0),
  '路由总数必须等于主包 + 各分包页面数之和',
);

console.log(`smoke-subpackages 通过：主包 ${mainPages.length} 页 / 分包 ${subpackages.length} 个 / 路由 ${registered.length} 条（磁盘一致，society 分包 8 页）`);
