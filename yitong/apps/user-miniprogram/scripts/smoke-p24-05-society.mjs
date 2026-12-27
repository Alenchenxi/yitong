import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P24-05 社团运营后台与流水前端静态契约 smoke：
// - 登录完整化（scene/code、原设备登录态、成功弹窗、管理员会话读写）
// - adminLife 多社团管理列表页（成员/帖子数、点击进入管理、空态）
// - 社团主页管理员模式（发帖/流水/更多/删帖 + 删评经详情）
// - 社团流水页（竖向列表、热门/最新、游标分页、主题 token、无新增图片）
// - post-detail 管理员删评/删帖入口（VO canManage）
// - WXML 约束（无方法调用/字面量、标签平衡）与主题根类
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));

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
const societyService = read('services/society.ts');
const confessionService = read('services/confession.ts');
const loginTs = read('pages/society/login/index.ts');
const loginWxml = read('pages/society/login/index.wxml');
const loginWxss = read('pages/society/login/index.wxss');
const adminLifeTs = read('pages/society/admin-life/index.ts');
const adminLifeWxml = read('pages/society/admin-life/index.wxml');
const adminLifeWxss = read('pages/society/admin-life/index.wxss');
const streamTs = read('pages/society/stream/index.ts');
const streamWxml = read('pages/society/stream/index.wxml');
const streamWxss = read('pages/society/stream/index.wxss');
const homepageTs = read('pages/society/homepage/index.ts');
const homepageWxml = read('pages/society/homepage/index.wxml');
const homepageWxss = read('pages/society/homepage/index.wxss');
const indexTs = read('pages/society/index/index.ts');
const postDetailTs = read('pages/post-detail/index.ts');
const postDetailWxml = read('pages/post-detail/index.wxml');

// 1. 分包路由与四件套
const societySub = (appConfig.subPackages ?? []).find((sub) => sub.root === 'pages/society');
assert.ok(societySub, 'app.json 必须注册 pages/society 分包');
assert.ok(societySub.pages.includes('admin-life/index'), 'pages/society 必须注册 admin-life/index');
assert.ok(societySub.pages.includes('stream/index'), 'pages/society 必须注册 stream/index');
assert.equal(societySub.pages.length, 8, 'pages/society 分包必须精确为 8 页');
for (const page of ['admin-life/index', 'stream/index']) {
  for (const ext of ['ts', 'wxml', 'wxss', 'json']) {
    assert.ok(exists(`pages/society/${page}.${ext}`), `新增页面缺少文件：pages/society/${page}.${ext}`);
  }
}

// 2. services 契约
assert.match(societyService, /export interface ManagedSocietyVo extends SocietyVo \{\s*memberCount: number;/, 'services 定义 ManagedSocietyVo.memberCount');
assert.match(societyService, /export interface SocietyStreamResultVo \{[\s\S]*?nextCursor: string \| null;[\s\S]*?hasMore: boolean;/, 'services 定义流水游标分页结果');
assert.match(societyService, /export function getManagedSocieties\(/, 'services 暴露 getManagedSocieties');
assert.match(societyService, /\/societies\/managed/, 'getManagedSocieties 请求 /societies/managed');
assert.match(societyService, /export function getSocietyStream\(/, 'services 暴露 getSocietyStream');
assert.match(societyService, /\/stream\$\{query\.length/, 'getSocietyStream 请求 /societies/:id/stream');
assert.match(societyService, /getSocietyAdminSession/, '保留管理员会话读取');
assert.match(societyService, /setSocietyAdminSession/, '保留管理员会话写入');
assert.match(confessionService, /canManage\?: boolean;/, 'confession PostVo 增加 canManage 标记');

// 3. 登录完整化
assert.match(loginTs, /function parseLoginCode/, '登录页抽离 parseLoginCode');
assert.match(loginTs, /\(\?:code=\)/, 'scene 支持 code=xxx');
assert.match(loginTs, /\^\[A-Za-z0-9_-\]\{6,64\}\$/, 'scene 兼容纯登录码');
assert.match(loginTs, /getSocietyAdminSession\(\)/, '登录页读取本设备管理员登录态');
assert.match(loginTs, /setSocietyAdminSession\(session\)/, '登录成功写入管理员登录态');
assert.match(loginTs, /title: '登录成功'/, '登录成功弹窗');
assert.match(loginTs, /redirectTo\(\{ url: '\/pages\/society\/admin-life\/index' \}\)/, '登录成功进入管理列表');
assert.match(loginTs, /onLogoutSession/, '支持退出管理员登录态');
assert.match(loginWxml, /本设备已登录社团后台/, '原设备登录态提示卡');
assert.match(loginWxml, /进入后台管理/, '登录态卡提供进入后台管理');
assert.match(loginWxml, /更换登录码/, 'scene/预填登录码可更换');
assert.match(loginWxml, /followerCount/, '登录列表展示关注数');
assert.match(loginWxss, /var\(--yt-primary-light\)/, '登录页使用主题 token');
assert.match(indexTs, /getSocietyAdminSession\(\)[\s\S]*?admin-life\/index/, '社团首页管理入口读取登录态直达 admin-life');
assert.match(indexTs, /pages\/society\/login\/index/, '无登录态仍进入登录页');

// 4. adminLife 多社团管理入口
assert.match(adminLifeTs, /getManagedSocieties\(\)/, 'adminLife 调管理列表接口');
assert.match(adminLifeTs, /memberCount/, 'adminLife 映射成员数');
assert.match(adminLifeTs, /setSocietyAdminSession\(\{ societyId: target\.id, societyName: target\.name \}\)/, '点击社团写入当前登录态');
assert.match(adminLifeTs, /pages\/society\/homepage\/index\?societyId=/, '点击进入社团主页管理');
assert.match(adminLifeWxml, /我管理的社团/, 'adminLife 标题');
assert.match(adminLifeWxml, /成员 \{\{item\.memberCount\}\}/, 'adminLife 展示成员数');
assert.match(adminLifeWxml, /帖子 \{\{item\.postCount\}\}/, 'adminLife 展示帖子数');
assert.match(adminLifeWxml, /暂无管理任何社团|暂未管理任何社团/, 'adminLife 空态');
assert.match(adminLifeWxml, /goLogin/, '空态提供登录入口');
assert.match(adminLifeWxss, /var\(--color-bg-1\)/, 'adminLife 使用主题背景 token');

// 5. 社团主页管理能力
assert.match(homepageTs, /getSocietyAdminSession\(\)/, '主页读取本设备管理员登录态');
assert.match(homepageTs, /const adminSessionActive = !!session && session\.societyId === society\.id/, '登录态命中当前社团');
assert.match(homepageTs, /canManage: society\.canManage \|\| adminSessionActive/, '后台 canManage 或登录态均可管理');
assert.match(homepageTs, /goCreatePost\(\)/, '主页管理发帖入口');
assert.match(homepageTs, /goStream\(\)/, '主页管理流水入口');
assert.match(homepageTs, /openAdminMore\(\)/, '主页更多操作');
assert.match(homepageTs, /openPostManage\(e/, '主页帖子管理入口');
assert.match(homepageTs, /deletePost\(id\)/, '主页管理删帖调用 deletePost');
assert.match(homepageTs, /pages\/society\/stream\/index\?societyId=/, '主页跳转社团流水');
assert.match(homepageWxml, /admin-tools" wx:if="\{\{canManage\}\}"/, '主页管理工具区由 canManage 控制');
assert.match(homepageWxml, /管理员模式/, '主页管理员模式标识');
assert.match(homepageWxml, /bindtap="goCreatePost"/, '主页发帖按钮');
assert.match(homepageWxml, /bindtap="goStream"/, '主页流水按钮');
assert.match(homepageWxml, /bindtap="openAdminMore"/, '主页更多按钮');
assert.match(homepageWxml, /post-manage" wx:if="\{\{canManage\}\}"/, '帖子卡片管理按钮');
assert.match(homepageWxss, /\.admin-tools/, '主页管理区样式');
assert.match(homepageWxss, /var\(--yt-primary-light\)/, '主页管理区使用主题 token');

// 6. 社团流水页（竖向列表版）
assert.match(streamTs, /getSocietyStream\(/, '流水页调流水接口');
assert.match(streamTs, /cursor: reset \? null : this\.data\.cursor \|\| null/, '流水页游标翻页');
assert.match(streamTs, /res\.nextCursor/, '流水页更新 nextCursor');
assert.match(streamTs, /onReachBottom\(\)/, '流水页触底加载');
assert.match(streamTs, /sort: 'hot'|key: 'hot' as const/, '流水页支持热门排序');
assert.match(streamTs, /key: 'time' as const/, '流水页支持最新排序');
assert.match(streamWxml, /stream-card/, '流水页卡片');
assert.match(streamWxml, /sort-chip/, '流水页排序 chips');
assert.match(streamWxml, /bindtap="onChangeSort"/, '流水页切换排序');
assert.match(streamWxml, /bindtap="openPost"/, '流水页进入帖子详情');
assert.match(streamWxml, /catchtap="openComment"/, '流水页评论入口');
assert.match(streamWxss, /\.card-media/, '流水页媒体区样式');
assert.match(streamWxss, /var\(--color-bg-1\)/, '流水页使用主题 token');

// 6b. P26-W3 流水页：顶部当前/总数进度 + 点赞/赞赏操作
assert.match(streamWxml, /class="progress-pill"[^>]*>\{\{positionText\}\}/, '流水页顶部展示当前/总数进度');
assert.match(streamWxml, /catchtap="onLikeTap"/, '流水页补点赞操作（复用帖子点赞接口）');
assert.match(streamTs, /toggleLike\(item\.id\)/, '点赞调用 toggleLike');
assert.match(streamWxml, /catchtap="openAdmireSheet"/, '流水页补赞赏操作');
assert.match(streamTs, /admirePost\(targetId, amount, requestId\)/, '赞赏复用 /points/admire');
assert.match(societyService, /liked: boolean;[\s\S]*?admireCount: number;[\s\S]*?admireTotal: number;[\s\S]*?admired: boolean;/, 'SocietyPostVo 下发互动态');
assert.match(streamTs, /isAuthor: p\.isAuthor === true/, '流水页映射 isAuthor');
// P32 点赞激活态改为图标素材（原 ♥/♡ 字符）
assert.match(streamWxml, /currentItem\.liked \? '\/assets\/icons\/ui-heart-filled\.png' : '\/assets\/icons\/ui-heart\.png'/, '点赞激活态图标');
assert.match(streamWxml, /catchtap="onHateTap"/, 'P27 流水补齐踩入口');
assert.match(streamTs, /toggleHate\(item\.id\)/, 'P27 流水踩复用 toggleHate');

// 7. post-detail 管理员删评/删帖入口
assert.match(postDetailTs, /canManage: false, \/\/ P24-05/, 'post-detail 增加 canManage 状态');
assert.match(postDetailTs, /canManage: post\.canManage === true/, 'load 读取 VO canManage');
assert.match(postDetailTs, /canManage: p\.canManage === true/, '刷新读取 VO canManage');
assert.match(postDetailTs, /comment\.authorId === myId \|\| this\.data\.canManage/, '评论菜单管理员显示删除');
assert.match(postDetailWxml, /wx:if="\{\{isAuthor \|\| canManage\}\}"/, '作者操作区扩展管理员删帖');
assert.match(postDetailWxml, /bindtap="onDelete"/, '保留删除按钮');
assert.match(postDetailWxml, /wx:if="\{\{isAuthor\}\}" bindtap="onEdit"/, '编辑仅作者可见');

// 8. 主题根类 / WXML 合规 / 无新增图片
for (const [name, wxml] of [
  ['login', loginWxml],
  ['admin-life', adminLifeWxml],
  ['stream', streamWxml],
  ['homepage', homepageWxml],
]) {
  assert.match(wxml, /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, `${name} 使用主题根类`);
  assertWxmlClean(`pages/society/${name}`, wxml);
  assertBalancedWxml(`pages/society/${name}`, wxml);
}
assertBalancedWxml('pages/post-detail/index', postDetailWxml);
assertWxmlClean('pages/post-detail/index', postDetailWxml);
for (const [name, src] of [
  ['admin-life wxml', adminLifeWxml],
  ['admin-life wxss', adminLifeWxss],
  ['stream wxml', streamWxml],
  ['stream wxss', streamWxss],
  ['login wxml', loginWxml],
  ['login wxss', loginWxss],
]) {
  // P32 取消不新增图片约束：允许引用 assets/icons、assets/images 图标/插画
  const stripped = src.replace(/\/assets\/(?:icons|images)\/[\w.-]+\.(?:png|jpe?g|svg)/gi, '');
  assert.doesNotMatch(stripped, /\.(png|jpe?g|webp|svg)\b/i, `${name} 不得引用 assets 以外的图片资源`);
}

console.log('smoke-p24-05-society（前端）: ALL PASS');
