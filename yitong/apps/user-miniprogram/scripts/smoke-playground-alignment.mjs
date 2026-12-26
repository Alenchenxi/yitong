import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// P2 广场 playground 对齐静态 smoke：5 槽 tabBar + 顶栏搜索 + 十大/时光机 + 动态话题标签 + Banner + 帖子流 + 列表卡折叠
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

const appConfig = JSON.parse(read('app.json'));
assert.ok(appConfig.pages.includes('pages/party/index'), '攒局占位页必须注册到 app.json');
assert.equal(
  appConfig.tabBar.list.some((item) => item.pagePath === 'pages/content-search/index'),
  false,
  '内容搜索页必须移出 tabBar（保留普通页）',
);
assert.ok(appConfig.pages.includes('pages/content-search/index'), '内容搜索页路径必须保留兼容旧分享/收藏');

for (const extension of ['ts', 'wxml', 'wxss', 'json']) {
  assert.ok(
    existsSync(resolve(root, `pages/party/index.${extension}`)),
    `攒局占位页必须包含 index.${extension}`,
  );
}
assert.match(read('pages/party/index.ts'), /syncCustomTabBar\(this, '\/pages\/party\/index'\)/, '攒局 tab 页必须同步底栏选中态');

const squareWxml = read('pages/square/index.wxml');
const squareTs = read('pages/square/index.ts');
assert.match(squareWxml, /class="nav-search"[\s\S]*bindtap="goSearch"/, '广场顶栏必须保留 TopSearchBar 搜索入口');
assert.match(squareWxml, /search-hot-swiper/, '顶栏搜索框必须承载热搜词轮播');
assert.match(squareWxml, /class="top-ticker"/, '广场必须包含十大竖向 ticker');
assert.match(squareWxml, /class="ticker-time-machine"/, '广场必须包含时光机入口');
assert.match(squareWxml, /wx:for="\{\{hotTen\}\}"/, '十大横滑条必须遍历 hotTen');
assert.match(squareWxml, /wx:for="\{\{tagClassifyList\}\}"/, '广场必须渲染动态话题标签 tagClassifyList');
assert.match(squareWxml, /wx:for="\{\{subTagList\}\}"/, '广场必须支持话题子标签展开');
assert.match(squareWxml, /class="top-banner-box"/, '广场必须保留 Banner 宫格');
assert.match(squareWxml, /<post-card/, '广场帖子流必须复用 post-card');
assert.doesNotMatch(squareWxml, /class="filter-bar"/, '旧静态分区 chips 必须替换为动态话题标签');
// WXML 表达式限制：不得出现方法调用
assert.doesNotMatch(squareWxml, /\{\{[^}]*\.(?:map|filter|indexOf|slice|join)\(/, 'WXML 不允许方法调用');
assert.match(squareTs, /listSquareTagClassify\(/, '广场必须动态拉取话题标签');
assert.match(squareTs, /getHotTen\(/, '广场必须拉取校内十大');
assert.match(squareTs, /hotKeywords\(/, '广场顶栏必须拉取热搜词');
assert.match(squareTs, /wx\.navigateTo\(\{ url: '\/pages\/content-search\/index' \}\)/, '广场搜索入口改为普通页 navigateTo');
assert.doesNotMatch(squareTs, /switchTab\(\{ url: '\/pages\/content-search\/index' \}\)/, '内容搜索不再走 switchTab');

const squareService = read('services/square.ts');
assert.match(squareService, /export async function listSquareTagClassify/, 'square service 必须提供动态话题标签数据');
assert.match(squareService, /export function feedGroupForTagId/, 'square service 必须提供分区到 feed group 的映射');

const postCardWxml = read('components/post-card/post-card.wxml');
const postCardTs = read('components/post-card/post-card.ts');
assert.match(postCardWxml, /class="content-toggle"/, '帖子列表卡必须支持长文展开/收起');
assert.match(postCardTs, /toggleExpand\(\)/, '帖子列表卡必须实现展开/收起');
assert.match(postCardWxml, /tag-topic/, '帖子标签展示对齐 duoduo 话题标签样式');
assert.match(read('pages/post-create/index.ts'), /navigateTo\(\{ url: '\/pages\/content-search\/index' \}\)/, '发帖自查跳搜索必须改为 navigateTo');

console.log('playground alignment smoke: ok');