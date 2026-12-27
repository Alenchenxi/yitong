import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P24-04 前端静态契约 smoke（帖子长图海报 / 小程序码 / 攒局与邀请注册海报）：
// - 复用 utils/poster.ts 离屏 canvas 绘制，不新增静态图片、不改 app.json 路由
// - post-detail / party/detail / referral 入口、scene 解析、主题暗色、保存授权引导与转发回退
// - 匿名帖不读真实头像；保留 P14 分享深链/计数与 P18-1 操作栏
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const service = read('services/confession.ts');
const poster = read('utils/poster.ts');
const postDetailTs = read('pages/post-detail/index.ts');
const postDetailWxml = read('pages/post-detail/index.wxml');
const postDetailWxss = read('pages/post-detail/index.wxss');
const partyDetailTs = read('pages/party/detail/index.ts');
const partyDetailWxml = read('pages/party/detail/index.wxml');
const partyDetailWxss = read('pages/party/detail/index.wxss');
const referralTs = read('pages/referral/index.ts');
const referralWxml = read('pages/referral/index.wxml');
const referralWxss = read('pages/referral/index.wxss');
const appConfig = JSON.parse(read('app.json'));

// 1. service 契约
assert.match(
  service,
  /export function getSharePosterQrcode\([\s\S]*?url: '\/share\/poster\/qrcode',[\s\S]*?method: 'POST',[\s\S]*?silent: true/,
  'services/confession 缺少 getSharePosterQrcode（POST /share/poster/qrcode silent）',
);
assert.match(service, /export interface SharePosterQrcodeVo[\s\S]*?available: boolean;[\s\S]*?imageBase64: string \| null;/, '缺少 SharePosterQrcodeVo 类型');

// 2. 通用海报工具契约
for (const fn of [
  'export function getPosterCanvasWidth',
  'export function resolvePosterCanvas',
  'export function resolvePosterPalette',
  'export function resolvePosterImage',
  'export function resolvePosterQrFile',
  'export function wrapPosterText',
  'export function fitPosterText',
  'export function planPostPosterHeight',
  'export async function drawPostPoster',
  'export function planPartyPosterHeight',
  'export async function drawPartyPoster',
  'export function planReferralPosterHeight',
  'export async function drawReferralPoster',
  'export function savePosterToAlbum',
  'export function sharePosterToFriend',
  'export function showPosterActionSheet',
]) {
  assert.ok(poster.includes(fn), `utils/poster.ts 缺少 ${fn}`);
}
assert.match(poster, /onDark \? '#1A1A2A' : '#FFFFFF'/, '海报 palette 需支持暗色');
assert.match(poster, /poster-qr-\$\{safeKey\}\.png/, '小程序码 base64 应写同名覆盖的临时文件');
assert.match(poster, /saveImageToPhotosAlbum[\s\S]*?openSetting/, '保存相册失败需引导去设置授权');
assert.match(poster, /showShareImageMenu[\s\S]*?previewImage\(\{ current: path, urls: \[path\] \}\)/, '图片分享不支持时需回退预览');
// 不新增静态图片：新代码不引用 assets/ 或位图文件（临时二维码文件名除外）
const posterSources = [poster, postDetailTs, postDetailWxml, partyDetailTs, partyDetailWxml, referralTs, referralWxml];
for (const [i, src] of posterSources.entries()) {
  // P32 取消不新增图片约束：允许引用 assets/icons、assets/images 图标/插画；海报 canvas 源码本身仍不引用位图
  const stripped = src
    .replace(/poster-qr-\$\{safeKey\}\.png/g, '')
    .replace(/\/assets\/(?:icons|images)\/[\w.-]+\.(?:png|jpe?g|svg)/gi, '');
  assert.doesNotMatch(stripped, /\/assets\/|\.png['"]|\.jpg['"]|\.jpeg['"]|\.svg['"]/i, `海报相关源码 #${i} 不得引用 assets 以外的静态图片`);
  assert.doesNotMatch(src, /<image[^>]+poster/, '海报入口不使用新增 image 资源');
}

// 3. post-detail：入口 / 离屏画布 / scene 兼容 / 匿名安全 / 保留 P14+P18-1
assert.match(postDetailWxml, /canvas-id="postPoster" class="poster-canvas"/, 'post-detail 缺少海报离屏 canvas');
assert.match(postDetailWxml, /class="op-item op-more" wx:if="\{\{!singlePage\}\}" bindtap="onOpenMoreMenu"/, 'P26-W3 海报入口迁入操作栏更多菜单（单页隐藏）');
assert.match(postDetailWxml, /class="op-icon op-icon-more"/, '更多菜单使用 CSS 图标');
assert.ok(!/class="poster-link"/.test(postDetailWxml), '帖子头不再保留旧海报入口');
assert.match(postDetailTs, /onOpenMoreMenu\(\)[\s\S]*?label: '生成海报'[\s\S]*?this\.onOpenPoster\(\)/, '更多菜单提供生成海报动作');
assert.match(postDetailTs, /showPosterActionSheet\(path, \{ saveOnly: true \}\)/, 'P26-W3 帖子海报操作精简为保存');
assert.match(postDetailTs, /statsText: p\.vote[\s\S]*?人投票[\s\S]*?人围观/, '海报支持投票/围观数（有数据才显示）');
assert.match(poster, /共 \$\{input\.images\.length\} 图/, 'P26-W3 海报多图第 2 张叠加「共 N 图」遮罩');
assert.match(poster, /input\.images\.slice\(0, 2\)/, 'P26-W3 海报改为最多 2 张缩略图');
assert.match(poster, /postWatermarkText\(\)[\s\S]*?温州大学/, 'P26-W3 海报增加校名水印');
assert.match(poster, /if \(options\?\.saveOnly\)[\s\S]*?savePosterToAlbum\(path\)/, 'P26-W3 saveOnly 直接保存相册');
assert.match(postDetailWxml, /class="op-item op-share" open-type="share"/, 'P14/P18-1 操作栏分享按钮被改动');
assert.match(postDetailTs, /async onOpenPoster\(\)[\s\S]*?if \(this\.guardSinglePage\(\)\) return;[\s\S]*?getSharePosterQrcode\('post', p\.id\)\.catch\(\(\) => null\)/, 'post 海报需单页守卫 + 小程序码失败静默降级');
assert.match(postDetailTs, /if \(qr\?\.mock\) mockHint = qr\.hint/, 'dev mock 小程序码需提示占位说明');
assert.match(postDetailTs, /authorAvatarUrl: p\.isAnonymous \? null : p\.authorAvatarUrl/, '匿名帖海报不得读真实头像');
assert.match(postDetailTs, /function parsePostScene\([\s\S]*?\^\(\?:p\|snsId\)=/, 'post-detail 需解析 scene p=/snsId=');
assert.match(postDetailTs, /const postId = options\?\.id \|\| options\?\.snsId \|\| '';/, 'P14 onLoad id/snsId 兼容被改动');
assert.match(postDetailTs, /const resolvedPostId = postId \|\| parsePostScene\(options\?\.scene\) \|\| '';/, 'scene 参数未并入 postId');
assert.ok(
  postDetailTs.includes('buildPostSharePath(this.postId)') &&
    postDetailTs.includes('buildPostShareQuery(this.postId)') &&
    postDetailTs.includes('void this.addShareTimes();'),
  'P14 分享深链/计数能力丢失',
);
assert.match(postDetailTs, /resolvePosterPalette\(this\.data\.themeColor, this\.data\.onDark\)/, 'post 海报需跟随主题亮/暗');
assert.match(postDetailWxss, /\.poster-canvas \{[\s\S]*?left: -9999px;[\s\S]*?pointer-events: none;/, 'post-detail 缺少离屏 canvas 样式');

// 4. party/detail：入口 / 画布 / scene / 保留分享回调
assert.match(partyDetailWxml, /canvas-id="partyPoster" class="poster-canvas"/, 'party detail 缺少海报离屏 canvas');
assert.match(partyDetailWxml, /class="action-btn action-poster" bindtap="onOpenPoster">海报<\/view>/, 'party detail 缺少海报入口');
assert.match(partyDetailWxml, /<button class="action-btn action-share" open-type="share">分享<\/button>/, 'party 分享按钮被改动');
assert.match(partyDetailTs, /getSharePosterQrcode\('party', this\.data\.id\)/, 'party 海报未请求 party 小程序码');
assert.match(partyDetailTs, /function parsePartyScene\([\s\S]*?\^\(\?:y\|id\|partyId\)=/, 'party detail 需解析 scene y=');
assert.match(partyDetailTs, /parsePartyScene\(query\.scene\)/, 'party onLoad 未接入 scene');
assert.ok(
  partyDetailTs.includes('/pages/party/detail/index?id=${encodeURIComponent(this.data.id)}') &&
    partyDetailTs.includes('query: `id=${encodeURIComponent(this.data.id)}`'),
  'party 既有分享路径/朋友圈 query 丢失',
);
assert.match(partyDetailWxss, /\.action-poster \{[\s\S]*?width: 140rpx;/, 'party 海报按钮样式缺失');
assert.match(partyDetailWxss, /\.poster-canvas \{[\s\S]*?pointer-events: none;/, 'party detail 缺少离屏 canvas 样式');

// 5. referral：邀请海报 / 邀请码展示 / 保留分享上报
assert.match(referralWxml, /canvas-id="referralPoster" class="poster-canvas"/, 'referral 缺少邀请海报离屏 canvas');
assert.match(referralWxml, /class="share-btn poster-btn" bindtap="onOpenPoster">生成邀请海报<\/button>/, 'referral 缺少生成海报按钮');
assert.match(referralTs, /getSharePosterQrcode\('referral'\)/, 'referral 海报未请求邀请小程序码');
assert.match(referralTs, /function parseReferralScene\([\s\S]*?\^r=\(\[A-Z0-9\]\{4,12\}\)\$/, 'referral 需解析 scene r=<邀请码>');
assert.match(referralTs, /inviterCode/, 'referral 需展示扫码带来的好友邀请码');
assert.ok(
  referralTs.includes('`/pages/square/index?referralCode=${code}`') &&
    referralTs.includes('query: `referralCode=${code}`') &&
    referralTs.includes("void reportShareTask('miniprogram').catch(() => undefined);"),
  'referral 既有分享逻辑/上报丢失',
);
assert.match(referralWxss, /\.poster-canvas \{[\s\S]*?pointer-events: none;/, 'referral 缺少离屏 canvas 样式');

// 6. 主题根类 / 已有海报不受影响 / 路由不变
for (const wxml of [postDetailWxml, partyDetailWxml, referralWxml]) {
  assert.match(wxml, /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, '海报页面需保留主题根类');
}
const registered = [
  ...(appConfig.pages ?? []),
  ...(appConfig.subPackages ?? []).flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`)),
];
assert.equal(registered.length, 136, '路由总数 136（含 P24-03 漂流瓶完整版 +10、P24-06 会员中心 +1）');
assert.ok(
  registered.includes('pages/society/admin-life/index') && registered.includes('pages/society/stream/index'),
  'P24-05 社团管理列表/流水页面需已注册',
);
assert.ok(
  registered.includes('pages/job/history/index') && registered.includes('pages/board/leaderboard/index') && registered.includes('pages/board/stream/index'),
  'P24-10a 浏览历史/贡献榜/媒体流页面需已注册',
);
assert.ok(!registered.some((route) => /poster/i.test(route)), '不得新增海报页面路由');

// 7. WXML 合规：无方法调用 / 无数组对象字面量
for (const [name, wxml] of [
  ['post-detail', postDetailWxml],
  ['party-detail', partyDetailWxml],
  ['referral', referralWxml],
]) {
  const mustache = [...wxml.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1]);
  assert.ok(!mustache.some((e) => /\.(indexOf|map|filter|includes|join)\(/.test(e)), `${name} WXML 含方法调用`);
  assert.ok(!mustache.some((e) => /\|\|\s*\[/.test(e) || /\{\s*\}/.test(e)), `${name} WXML 含数组/对象字面量`);
}

console.log('smoke-p24-04-frontend: ALL PASS');
