// P29 静态 smoke：列表页顶部固定（只滚列表区）+ 广场旧悬浮发布按钮移除
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

// 1) 广场旧 FAB 已移除；底部 tabbar 中间发帖/跑腿入口保留
const squareWxml = read('pages/square/index.wxml');
const squareTs = read('pages/square/index.ts');
assert.doesNotMatch(squareWxml, /class="fab\b|bindtap="goCreate"/, '广场不再渲染旧悬浮发布 FAB');
assert.doesNotMatch(squareTs, /\bgoCreate\s*\(/, '广场不再保留旧 goCreate 方法');
assert.match(read('custom-tab-bar/index.wxml'), /tabbar-publish[\s\S]*?goPublish[\s\S]*?goErrand/, 'tabbar 保留发帖/跑腿入口');
assert.doesNotMatch(read('pages/square/index.wxss'), /\.fab\s*\{|\.fab-plus/, '广场清理旧 .fab 样式');

// 2) 几何隔离页：根容器 100vh + 顶部在 scroll-view 外 + 列表 scroll-view
const geoPages = [
  'pages/favorites/index',
  'pages/my-posts/index',
  'pages/follow-list/index',
  'pages/job/index',
  'pages/job/search/index',
  'pages/job/history/index',
  'pages/treehole/index',
  'pages/treehole/groups/index',
  'pages/treehole/author/index',
  'pages/confession/index',
  'pages/confession-search/index',
  'pages/hot/topic/index',
  'pages/hot/topics/index',
  'pages/search/subscribe/index',
  'pages/board/board/index',
  'pages/board/classify/index',
  'pages/board/leaderboard/index',
  'pages/board/stream/index',
  'pages/party/index',
  'pages/party/search/index',
  'pages/party/messages/index',
  'pages/activity/index',
  'pages/community/list/index',
  'pages/community/join/index',
  'pages/community/search/index',
  'pages/society/index/index',
  'pages/society/admin-life/index',
  'pages/society/activity/index',
  'pages/bottle/my/index',
  'pages/bottle/qiubo/received/index',
];
for (const p of geoPages) {
  const wxml = read(`${p}.wxml`);
  const wxss = existsSync(resolve(root, `${p}.wxss`)) ? read(`${p}.wxss`) : '';
  assert.match(wxml, /<scroll-view[^>]*scroll-y/, `${p} 列表使用独立 scroll-view`);
  assert.match(wxss, /height:\s*100vh|height:\s*calc\(100vh/, `${p} 根容器 100vh 几何隔离`);
  assert.match(wxss, /flex:\s*1|flex-grow:\s*1/, `${p} 列表区 flex:1 占满`);
}

// 3) sticky 方案页：顶部栏 sticky/fixed 且实色背景/层级
const stickyPages = [
  ['pages/errand/home/index', /position:\s*sticky/],
  ['pages/errand/mine/index', /position:\s*sticky/],
  ['pages/society/homepage/index', /\.type-tabs[\s\S]*?position:\s*sticky/],
  ['pages/treehole/chat-index/index', /position:\s*sticky/],
];
for (const [p, re] of stickyPages) {
  const wxss = read(`${p}.wxss`);
  assert.match(wxss, re, `${p} 顶部栏吸顶固定`);
  assert.match(wxss, /background:\s*var\(--/, `${p} 吸顶栏使用主题实色背景`);
}

console.log('smoke-p29-list-top: ok');
