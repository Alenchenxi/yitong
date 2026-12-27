/* eslint-disable no-console */
/**
 * P24-10 批次1（树洞收藏 / 兼职浏览历史 / 版块贡献榜 + 媒体流）静态契约 smoke。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p24-10a.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const miniRoot = path.resolve(here, '../../user-miniprogram');
const read = (root, rel) => readFileSync(path.join(root, rel), 'utf8');
const exists = (root, rel) => existsSync(path.join(root, rel));

// ===== 0. 路由计数（app.json 125 条 / 39 分包 / 主包 9 页）=====
const appConfig = JSON.parse(read(miniRoot, 'app.json'));
const mainPages = appConfig.pages ?? [];
const subpackages = appConfig.subPackages ?? [];
const registered = [
  ...mainPages,
  ...subpackages.flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`)),
];
assert.equal(mainPages.length, 9, '主包保持 9 页');
assert.equal(subpackages.length, 39, '分包数保持 39（新增路由落在既有目录）');
assert.equal(registered.length, 125, '总路由数 125（119 + 兼职浏览历史 1 + 版块贡献榜/媒体流 2 + P24-05 社团 2 + P24-06 会员中心 1）');
assert.ok(registered.includes('pages/job/history/index'), 'app.json 注册 pages/job/history/index');
assert.ok(registered.includes('pages/board/leaderboard/index'), 'app.json 注册 pages/board/leaderboard/index');
assert.ok(registered.includes('pages/board/stream/index'), 'app.json 注册 pages/board/stream/index');

// ===== 1. 树洞收藏（复用 Favorite targetType=anon_post）=====
const favoriteService = read(serverRoot, 'src/modules/favorite/favorite.service.ts');
assert.match(favoriteService, /case 'anon_post'/, '后端 Favorite 支持 anon_post 目标');
const favoriteClient = read(miniRoot, 'services/favorite.ts');
assert.match(favoriteClient, /'anon_post'/, 'services/favorite 支持 anon_post 类型');

const treeholeDetailTs = read(miniRoot, 'pages/treehole/detail/index.ts');
const treeholeDetailWxml = read(miniRoot, 'pages/treehole/detail/index.wxml');
const treeholeDetailWxss = read(miniRoot, 'pages/treehole/detail/index.wxss');
assert.match(treeholeDetailTs, /checkFavorite\('anon_post', this\.data\.id\)/, '树洞详情加载收藏态');
assert.match(treeholeDetailTs, /toggleFavorite\(\{ targetType: 'anon_post', targetId: post\.id \}\)/, '树洞详情收藏/取消收藏');
assert.match(treeholeDetailTs, /if \(!app\.requireAuth\(\)\) return;[\s\S]*?toggleFavorite\(\{ targetType: 'anon_post'/, '树洞详情收藏需登录 user token');
assert.match(treeholeDetailWxml, /catchtap="onFavorite"/, '树洞详情 WXML 收藏入口');
assert.match(treeholeDetailWxml, /\{\{favorited \? '★ 已收藏' : '☆ 收藏'\}\}/, '树洞详情收藏态文案');
assert.match(treeholeDetailWxss, /\.favorite\.favorited/, '树洞详情收藏已选样式');
assert.match(treeholeDetailWxss, /\.theme-dark[^{]*\.favorite\.favorited/, '树洞详情暗色收藏样式');

const treeholeIndexTs = read(miniRoot, 'pages/treehole/index.ts');
const treeholeIndexWxml = read(miniRoot, 'pages/treehole/index.wxml');
const treeholeIndexWxss = read(miniRoot, 'pages/treehole/index.wxss');
assert.match(treeholeIndexTs, /listAllFavorites\('anon_post'\)/, '树洞首页加载已收藏集合');
assert.match(treeholeIndexTs, /toggleFavorite\(\{ targetType: 'anon_post', targetId: id \}\)/, '树洞首页卡片收藏切换');
assert.match(treeholeIndexTs, /favorited: this\.favoriteIds\.has\(p\.id\)/, '树洞首页卡片回填收藏态');
assert.match(treeholeIndexWxml, /catchtap="onFavorite"/, '树洞首页卡片收藏入口');
assert.match(treeholeIndexWxss, /\.favorite\.favorited/, '树洞首页收藏样式');

// 匿名红线：树洞相关页面/接口不出现真实 uid 字段透出
assert.doesNotMatch(treeholeDetailTs, /authorId/, '树洞详情不引入真实 authorId');
const favoritesPageTs = read(miniRoot, 'pages/favorites/index.ts');
assert.match(favoritesPageTs, /type === 'anon_post'[\s\S]*?\/pages\/treehole\/detail\/index\?id=/, '收藏页已支持跳转树洞详情');

// ===== 2. 兼职浏览历史（GET /job-posts/views，复用 JobView）=====
const jobController = read(serverRoot, 'src/modules/job/job.controller.ts');
const jobService = read(serverRoot, 'src/modules/job/job.service.ts');
assert.match(jobController, /@Get\('job-posts\/views'\)/, '后端新增 GET /job-posts/views');
assert.ok(
  jobController.indexOf("@Get('job-posts/views')") < jobController.indexOf("@Get('job-posts/:id')"),
  'job-posts/views 路由必须声明在 job-posts/:id 之前',
);
assert.match(jobController, /listJobViewHistory\(uid, q\)/, 'controller 调用 listJobViewHistory');
assert.match(jobService, /async listJobViewHistory\(/, 'JobService.listJobViewHistory 实现');
assert.match(jobService, /this\.prisma\.jobView\.groupBy\(\{[\s\S]*?by: \['jobPostId'\][\s\S]*?where: \{ userId: uid \}/, '复用 JobView 按 jobPostId 去重聚合');
assert.match(jobService, /status: JobPostStatus\.PUBLISHED/, '浏览历史仅返回 PUBLISHED 岗位');
assert.match(jobService, /this\.jobVisibility\.buildFilters\(communityId/, '浏览历史复用圈子可见性过滤');
assert.doesNotMatch(
  jobService.slice(jobService.indexOf('async listJobViewHistory('), jobService.indexOf('// P2-15 精品岗位列表')),
  /contactPhone|contactWechat|questions|resume/,
  '浏览历史 VO 脱敏：不返回联系方式/报名问题/简历',
);

const jobServiceClient = read(miniRoot, 'services/job.ts');
assert.match(jobServiceClient, /export function listJobViewHistory/, 'services/job 封装 listJobViewHistory');
assert.match(jobServiceClient, /url: `\/job-posts\/views\?page=\$\{page\}&pageSize=\$\{pageSize\}`/, 'services/job 对接 /job-posts/views');

for (const ext of ['ts', 'wxml', 'wxss', 'json']) {
  assert.ok(exists(miniRoot, `pages/job/history/index.${ext}`), `缺少 pages/job/history/index.${ext}`);
}
const jobHistoryTs = read(miniRoot, 'pages/job/history/index.ts');
const jobHistoryWxml = read(miniRoot, 'pages/job/history/index.wxml');
assert.match(jobHistoryTs, /bindJobModulePageGuard\(this\)/, '浏览历史页接入兼职板块开关守卫');
assert.match(jobHistoryTs, /requireJobModuleVisibility\(\)/, '浏览历史页加载前检查兼职开关');
assert.match(jobHistoryTs, /listJobViewHistory\(page, this\.data\.pageSize\)/, '浏览历史页调用服务层');
assert.match(jobHistoryTs, /themePageInitData\(\)/, '浏览历史页接入主题');
assert.match(jobHistoryWxml, /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, '浏览历史页主题根类');
assert.match(jobHistoryWxml, /fmt\.dateTime\(item\.viewedAt\)/, '浏览历史页展示浏览时间');

const jobIndexTs = read(miniRoot, 'pages/job/index.ts');
const jobIndexWxml = read(miniRoot, 'pages/job/index.wxml');
assert.match(jobIndexWxml, /bindtap="goHistory"/, 'job/index 我的报名附近新增浏览历史入口');
assert.match(jobIndexTs, /goHistory\(\)\s*\{\s*wx\.navigateTo\(\{ url: '\/pages\/job\/history\/index' \}\);/, 'goHistory 跳转浏览历史页');

// ===== 3. 版块贡献榜 + 媒体流 =====
const boardController = read(serverRoot, 'src/modules/board/board.controller.ts');
const boardService = read(serverRoot, 'src/modules/board/board.service.ts');
assert.match(boardController, /@Get\('leaderboard'\)/, '后端新增 GET /board/leaderboard');
assert.match(boardController, /@Get\('media'\)/, '后端新增 GET /board/media');
assert.ok(boardController.indexOf("@Get('leaderboard')") < boardController.indexOf("@Get(':id')"), 'leaderboard 路由必须在 :id 之前');
assert.ok(boardController.indexOf("@Get('media')") < boardController.indexOf("@Get(':id')"), 'media 路由必须在 :id 之前');
assert.match(boardService, /async getLeaderboard\(/, 'BoardService.getLeaderboard 实现');
assert.match(boardService, /nickname: '匿名同学'[\s\S]*?anonymous: true/, '匿名帖聚合为匿名条目');
assert.match(boardService, /if \(p\.isAnonymous\) anonPostCount \+= 1;[\s\S]*?else bump\(p\.authorId, 'postCount'\)/, '匿名帖作者不计入真实用户统计');
assert.match(boardService, /if \(l\.post\.isAnonymous\) anonLikeCount \+= 1;[\s\S]*?else bump\(l\.post\.authorId, 'likeCount'\)/, '匿名帖获赞不归属真实用户');
assert.match(boardService, /async listMedia\(/, 'BoardService.listMedia 实现');
assert.match(boardService, /OR:\s*\[\{ images: \{ isEmpty: false \} \}, \{ videoUrl: \{ not: null \} \}\]/, '媒体流筛选 images/video 非空');
const schema = read(serverRoot, 'prisma/schema.prisma');
assert.ok(schema.includes('model JobView'), 'JobView 表既有（无 schema 变更）');

const boardClient = read(miniRoot, 'services/board.ts');
assert.match(boardClient, /export function getBoardLeaderboard/, 'services/board 封装 getBoardLeaderboard');
assert.match(boardClient, /export function listBoardMedia/, 'services/board 封装 listBoardMedia');

for (const ext of ['ts', 'wxml', 'wxss', 'json']) {
  assert.ok(exists(miniRoot, `pages/board/leaderboard/index.${ext}`), `缺少 pages/board/leaderboard/index.${ext}`);
  assert.ok(exists(miniRoot, `pages/board/stream/index.${ext}`), `缺少 pages/board/stream/index.${ext}`);
}
const leaderboardTs = read(miniRoot, 'pages/board/leaderboard/index.ts');
const leaderboardWxml = read(miniRoot, 'pages/board/leaderboard/index.wxml');
const leaderboardWxss = read(miniRoot, 'pages/board/leaderboard/index.wxss');
assert.match(leaderboardTs, /getBoardLeaderboard\(/, '贡献榜页调用服务层');
assert.match(leaderboardTs, /themePageInitData\(\)/, '贡献榜页接入主题');
assert.match(leaderboardWxml, /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, '贡献榜页主题根类');
assert.match(leaderboardWxml, /匿名同学|anonymous/, '贡献榜页展示匿名标识');
assert.match(leaderboardWxss, /var\(--color-bg\)/, '贡献榜页复用主题 token');

const streamTs = read(miniRoot, 'pages/board/stream/index.ts');
const streamWxml = read(miniRoot, 'pages/board/stream/index.wxml');
const streamWxss = read(miniRoot, 'pages/board/stream/index.wxss');
assert.match(streamTs, /listBoardMedia\(/, '媒体流页调用服务层');
assert.match(streamTs, /bindAnonymousContentVisibility\(this/, '媒体流页接入匿名内容开关');
assert.match(streamTs, /themePageInitData\(\)/, '媒体流页接入主题');
assert.match(streamWxml, /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, '媒体流页主题根类');
assert.match(streamWxss, /grid-template-columns: repeat\(2, 1fr\)/, '媒体流页双列网格（无新增图片）');

const boardIndexTs = read(miniRoot, 'pages/board/board/index.ts');
const boardIndexWxml = read(miniRoot, 'pages/board/board/index.wxml');
assert.match(boardIndexWxml, /catchtap="goLeaderboard"/, '版块页贡献榜入口');
assert.match(boardIndexWxml, /catchtap="goMediaStream"/, '版块页媒体流入口');
assert.match(boardIndexTs, /\/pages\/board\/leaderboard\/index\?boardId=/, '贡献榜入口携带 boardId');
assert.match(boardIndexTs, /\/pages\/board\/stream\/index\?boardId=/, '媒体流入口携带 boardId');

// ===== 4. 新页面 WXML 约束 / 无新增图片 / 标签平衡 =====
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
for (const [name, src] of [
  ['pages/job/history/index.wxml', jobHistoryWxml],
  ['pages/board/leaderboard/index.wxml', leaderboardWxml],
  ['pages/board/stream/index.wxml', streamWxml],
  ['pages/treehole/detail/index.wxml', treeholeDetailWxml],
  ['pages/treehole/index.wxml', treeholeIndexWxml],
]) {
  assertBalancedWxml(name, src);
  assertWxmlClean(name, src);
}
for (const rel of [
  'pages/job/history/index',
  'pages/board/leaderboard/index',
  'pages/board/stream/index',
]) {
  for (const ext of ['wxml', 'wxss', 'ts', 'json']) {
    const src = read(miniRoot, `${rel}.${ext}`);
    assert.doesNotMatch(src, /\.(png|jpe?g|gif|webp|svg)/i, `${rel}.${ext} 不得新增图片`);
  }
}

// ===== 5. 精确路由计数 smoke 同步 =====
for (const rel of [
  'scripts/smoke-p22-errand-frontend.mjs',
  'scripts/smoke-p23-04-frontend.mjs',
  'scripts/smoke-p24-04-frontend.mjs',
]) {
  assert.match(read(miniRoot, rel), /registered\.length, 125/, `${rel} 总路由数断言同步为 125`);
}
assert.match(read(miniRoot, 'scripts/smoke-job-module-visibility.mjs'), /'pages\/job\/history\/index\.ts'/, '兼职开关 smoke 覆盖浏览历史页');

// 树洞 smoke 同步收藏断言与清理
const treeholeSmoke = read(serverRoot, 'scripts/smoke-confession-treehole-comments-share.mjs');
assert.match(treeholeSmoke, /favOn = await call\('POST', '\/favorites', A\.accessToken, \{ targetType: 'anon_post', targetId: postId \}\)/, '树洞 smoke 覆盖 anon_post 收藏');
assert.match(treeholeSmoke, /prisma\.favorite\.deleteMany\(/, '树洞 smoke 清理 favorites');
assert.match(treeholeSmoke, /favorites: await prisma\.favorite\.count\(/, '树洞 smoke 自验证 favorites=0');

console.log('smoke-p24-10a: ALL PASS');
