/* eslint-disable no-console */
/**
 * P24-04 帖子长图分享卡片 + 小程序码 & 攒局/邀请注册海报 静态契约 smoke。
 * 默认只跑静态检查（不连数据库、不调真实微信接口）。
 *
 * 覆盖：
 *   - 后端 wx-qrcode：getwxacodeunlimit + access_token 复用、参数校验、缓存、dev mock、prod fail-closed、错误 90003
 *   - 后端 SharePosterService / controller / DTO：白名单 post/party/referral、公开帖校验、匿名安全（scene 仅 postId）、
 *     referral 仅取当前用户邀请码、@Public 帖子码路由 + 登录白名单路由、限流
 *   - .env.example：WX_USER_APPID/WX_USER_SECRET 与小程序码依赖说明
 *   - 前端 service / utils / 三页海报入口 / WXML 合规 / 无新增静态图片
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..'); // yitong
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

const [
  wxQrcode,
  wxModule,
  sharePoster,
  shareDto,
  confessionController,
  confessionModule,
  envExample,
  serviceFront,
  posterUtil,
  postDetailTs,
  postDetailWxml,
  postDetailWxss,
  partyDetailTs,
  partyDetailWxml,
  partyDetailWxss,
  referralTs,
  referralWxml,
  referralWxss,
  appJson,
  activityDetailWxml,
  communityInviteWxml,
] = await Promise.all([
  read('apps/server/src/common/wx/wx-qrcode.service.ts'),
  read('apps/server/src/common/wx/wx.module.ts'),
  read('apps/server/src/modules/confession/share-poster.service.ts'),
  read('apps/server/src/modules/confession/dto/share-poster.dto.ts'),
  read('apps/server/src/modules/confession/confession.controller.ts'),
  read('apps/server/src/modules/confession/confession.module.ts'),
  read('apps/server/.env.example'),
  read('apps/user-miniprogram/services/confession.ts'),
  read('apps/user-miniprogram/utils/poster.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.wxml'),
  read('apps/user-miniprogram/pages/post-detail/index.wxss'),
  read('apps/user-miniprogram/pages/party/detail/index.ts'),
  read('apps/user-miniprogram/pages/party/detail/index.wxml'),
  read('apps/user-miniprogram/pages/party/detail/index.wxss'),
  read('apps/user-miniprogram/pages/referral/index.ts'),
  read('apps/user-miniprogram/pages/referral/index.wxml'),
  read('apps/user-miniprogram/pages/referral/index.wxss'),
  read('apps/user-miniprogram/app.json'),
  read('apps/user-miniprogram/pages/activity/detail/index.wxml'),
  read('apps/user-miniprogram/pages/community/invite/index.wxml'),
]);

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.error(`  ✗ ${name}`);
  }
}

console.log('== 1. 后端小程序码服务 ==');
check(
  '复用 WxAccessTokenService 获取 access_token（缓存）',
  /WxAccessTokenService/.test(wxQrcode) && /getAccessToken\(\)/.test(wxQrcode) && /this\.wxToken\.isMock\(\)/.test(wxQrcode),
);
check(
  'POST getwxacodeunlimit（access_token 查询参数 + scene/page/check_path/env_version/width/auto_color）',
  /wxa\/getwxacodeunlimit\?access_token=/.test(wxQrcode) &&
    /method:\s*'POST'/.test(wxQrcode) &&
    /scene,/.test(wxQrcode) &&
    /page,/.test(wxQrcode) &&
    /check_path:\s*params\.checkPath \?\? false/.test(wxQrcode) &&
    /env_version:\s*this\.resolveEnvVersion\(\)/.test(wxQrcode) &&
    /auto_color:\s*false/.test(wxQrcode),
);
check(
  'scene 32 字符上限 + 非法字符校验 + page 不能以 / 开头',
  /SCENE_MAX_LENGTH\s*=\s*32/.test(wxQrcode) &&
    /scene\.length > SCENE_MAX_LENGTH/.test(wxQrcode) &&
    /SCENE_PATTERN\.test\(scene\)/.test(wxQrcode) &&
    /page\.startsWith\('\/'\)/.test(wxQrcode),
);
check(
  'dev 缺凭证返回 mock 占位（available=false + hint），不调微信',
  /if \(this\.wxToken\.isMock\(\)\)/.test(wxQrcode) &&
    /available:\s*false,\s*mock:\s*true,\s*imageBase64:\s*null/.test(wxQrcode) &&
    /hint:\s*'开发环境未配置微信凭证/.test(wxQrcode),
);
check(
  'production 缺凭证 fail-closed 抛 90003',
  /if \(process\.env\.NODE_ENV === 'production'\)[\s\S]*?throw new BizException\(90003, '微信小程序码不可用/.test(wxQrcode),
);
check(
  '小程序码按 page|scene|width 缓存（TTL + 上限淘汰）',
  /CACHE_TTL_MS/.test(wxQrcode) &&
    /CACHE_MAX_ENTRIES/.test(wxQrcode) &&
    /const cacheKey = `\$\{page\}\|\$\{scene\}\|\$\{width\}`/.test(wxQrcode) &&
    /this\.cache\.get\(cacheKey\)/.test(wxQrcode),
);
check(
  '微信 HTTP/网络/JSON 错误抛 90003 且透出 errmsg',
  /HTTP \$\{response\.status\}/.test(wxQrcode) &&
    /'微信小程序码生成失败，请稍后重试'/.test(wxQrcode) &&
    /payload\.errmsg/.test(wxQrcode) &&
    /HttpStatus\.BAD_GATEWAY/.test(wxQrcode),
);
check(
  'WxModule 注册并导出 WxQrcodeService（不破坏既有导出）',
  /WxQrcodeService/.test(wxModule) &&
    /exports:\s*\[[^\]]*WxQrcodeService[^\]]*\]/.test(wxModule) &&
    ['WxAccessTokenService', 'WxSubscribeMessageService', 'WxPayService', 'WxTransferService', 'WxXPayService'].every((s) =>
      wxModule.includes(s),
    ),
);

console.log('== 2. 后端分享海报接口（白名单 / 匿名安全 / 权限） ==');
check(
  'DTO 白名单 IsIn([post, party, referral]) + targetId MaxLength',
  /SHARE_POSTER_TYPES = \['post', 'party', 'referral'\]/.test(shareDto) &&
    /@IsIn\(SHARE_POSTER_TYPES\)/.test(shareDto) &&
    /@MaxLength\(64\)/.test(shareDto),
);
check(
  '帖子场景：仅公开已审核未删帖（与分享单页同口径）',
  /async getPostQrcode\([\s\S]*?deletedAt: null,[\s\S]*?status: PostStatus\.APPROVED,[\s\S]*?visibility: 'PUBLIC',[\s\S]*?this\.publicationPolicy\.postVisibilityFilter\(''\)/.test(sharePoster) &&
    /if \(!post\) throw new BizException\(20003/.test(sharePoster),
);
check(
  '帖子 scene 仅编码 postId（p=<id>），匿名帖不携带作者 uid',
  /return this\.create\('post', 'pages\/post-detail\/index', `p=\$\{post\.id\}`\)/.test(sharePoster) &&
    /select: \{ id: true \}/.test(sharePoster) &&
    !/authorId/.test(sharePoster),
);
check(
  '攒局场景：scene=y=<partyId>，页面 party/detail；不存在 72001 / 已解散 72003',
  /pages\/party\/detail\/index/.test(sharePoster) &&
    /`y=\$\{party\.id\}`/.test(sharePoster) &&
    /72001/.test(sharePoster) &&
    /PartyState\.DISBANDED/.test(sharePoster) &&
    /72003/.test(sharePoster),
);
check(
  '邀请场景：仅取当前登录用户自己的邀请码（忽略前端 targetId），scene=r=<code> 不含 uid',
  /getReferralQrcode\(uid: string\)/.test(sharePoster) &&
    /this\.referral\.getMyCode\(uid\)/.test(sharePoster) &&
    /pages\/referral\/index/.test(sharePoster) &&
    /`r=\$\{code\}`/.test(sharePoster) &&
    /if \(dto\.type === 'referral'\) return this\.getReferralQrcode\(uid\);/.test(sharePoster),
);
check(
  'party/referral 必须登录（10001）；未知场景 40000 兜底',
  /if \(!uid\) throw new BizException\(10001/.test(sharePoster) && /40000/.test(sharePoster),
);
check(
  '帖子小程序码路由 @Public 公开可生成；share/poster/qrcode 需登录且走白名单 service',
  /@Public\(\)[\s\S]*?@Post\('posts\/:id\/poster-qrcode'\)[\s\S]*?postPosterQrcode[\s\S]*?getPostQrcode/.test(confessionController) &&
    /@Post\('share\/poster\/qrcode'\)[\s\S]*?sharePosterQrcode[\s\S]*?getQrcode\(uid, dto\)/.test(confessionController) &&
    !/@Public\(\)[\s\S]{0,80}@Post\('share\/poster\/qrcode'\)/.test(confessionController),
);
check(
  '两个小程序码路由均限流 20/min',
  (/@Throttle\(\{ default: \{ ttl: 60_000, limit: 20 \} \}\)[\s\S]{0,120}@Post\('posts\/:id\/poster-qrcode'\)/.test(confessionController)) &&
    (/@Throttle\(\{ default: \{ ttl: 60_000, limit: 20 \} \}\)[\s\S]{0,80}@Post\('share\/poster\/qrcode'\)/.test(confessionController)),
);
check(
  'ConfessionModule 注册 SharePosterService 并引入 ReferralModule',
  /providers:\s*\[[^\]]*SharePosterService[^\]]*\]/.test(confessionModule) &&
    /imports:\s*\[[^\]]*ReferralModule[^\]]*\]/.test(confessionModule),
);
check(
  '小程序码以 base64 返回（不落 COS/临时文件，无清理负担）',
  /imageBase64:\s*string \| null/.test(wxQrcode) && /buffer\.toString\('base64'\)/.test(wxQrcode),
);
check(
  '.env.example 说明 WX_USER_APPID/WX_USER_SECRET 与 getwxacodeunlimit 依赖',
  /WX_USER_APPID/.test(envExample) && /getwxacodeunlimit/.test(envExample) && /WX_QRCODE_ENV_VERSION/.test(envExample),
);

console.log('== 3. 前端 service / 海报工具 ==');
check(
  'services/confession 新增 getSharePosterQrcode（POST /share/poster/qrcode，silent）',
  /export interface SharePosterQrcodeVo/.test(serviceFront) &&
    /export function getSharePosterQrcode\([\s\S]*?url:\s*'\/share\/poster\/qrcode'[\s\S]*?method:\s*'POST'[\s\S]*?silent:\s*true/.test(serviceFront),
);
check(
  '海报工具：palette 主题亮/暗 + 圆角/换行/截断/封面裁切/QR 临时文件（同名覆盖）',
  /resolvePosterPalette\(themeColor: string, onDark: boolean\)/.test(posterUtil) &&
    /onDark \? '#1A1A2A' : '#FFFFFF'/.test(posterUtil) &&
    /export function wrapPosterText/.test(posterUtil) &&
    /export function fitPosterText/.test(posterUtil) &&
    /drawImageCover/.test(posterUtil) &&
    /poster-qr-\$\{safeKey\}\.png/.test(posterUtil) &&
    /resolvePosterQrFile/.test(posterUtil),
);
check(
  '海报工具：保存相册授权引导（去设置）+ showShareImageMenu 回退 previewImage',
  /wx\.saveImageToPhotosAlbum/.test(posterUtil) &&
    /\/auth\|authorize\|deny\|permission\/i/.test(posterUtil) &&
    /wx\.openSetting/.test(posterUtil) &&
    /showShareImageMenu/.test(posterUtil) &&
    /previewImage\(\{ current: path, urls: \[path\] \}\)/.test(posterUtil),
);
check(
  '帖子海报：文字/多图≤4/视频封面/投票/版块/作者/品牌/小程序码 + 超长截断',
  /export interface PostPosterInput/.test(posterUtil) &&
    /POST_CONTENT_MAX_LINES = 8/.test(posterUtil) &&
    /POSTER_IMAGES_MAX = 4/.test(posterUtil) &&
    /videoUrl/.test(posterUtil) &&
    /input\.vote/.test(posterUtil) &&
    /boardName/.test(posterUtil) &&
    /drawPosterFooter/.test(posterUtil) &&
    /export async function drawPostPoster/.test(posterUtil),
);
check(
  '攒局/邀请海报绘制函数（主题/地点/人数/局长；邀请码/小程序码降级占位）',
  /export async function drawPartyPoster/.test(posterUtil) &&
    /locationName/.test(posterUtil) &&
    /hostName/.test(posterUtil) &&
    /export async function drawReferralPoster/.test(posterUtil) &&
    /微信搜索「温州大学校园墙」/.test(posterUtil) &&
    /input\.code \|\| '------'/.test(posterUtil),
);

console.log('== 4. 三页海报入口 ==');
check(
  'post-detail：海报入口 + 离屏 canvas + onOpenPoster（单页模式守卫）',
  /poster-link[\s\S]*?catchtap="onOpenPoster"/.test(postDetailWxml) &&
    /canvas-id="postPoster"[\s\S]*?poster-canvas/.test(postDetailWxml) &&
    /wx:if="\{\{!singlePage\}\}"[\s\S]{0,80}catchtap="onOpenPoster"/.test(postDetailWxml) &&
    /async onOpenPoster\(\)[\s\S]*?if \(this\.guardSinglePage\(\)\) return;[\s\S]*?getSharePosterQrcode\('post', p\.id\)/.test(postDetailTs),
);
check(
  'post-detail：匿名帖海报传空头像 + 匿名昵称；scene 兼容 p= / snsId=',
  /authorAvatarUrl:\s*p\.isAnonymous \? null : p\.authorAvatarUrl/.test(postDetailTs) &&
    /isAnonymous:\s*p\.isAnonymous/.test(postDetailTs) &&
    /\^\(\?:p\|snsId\)=\(/.test(postDetailTs) &&
    /parsePostScene\(options\?\.scene\)/.test(postDetailTs),
);
check(
  'post-detail：保留 P14 分享路径/计数与主题订阅（含 onDark）',
  /buildPostSharePath\(this\.postId\)/.test(postDetailTs) &&
    /buildPostShareQuery\(this\.postId\)/.test(postDetailTs) &&
    /void this\.addShareTimes\(\);/.test(postDetailTs) &&
    /onDark:\s*themeState\.onDark/.test(postDetailTs),
);
check(
  'party/detail：海报按钮 + 离屏 canvas + onOpenPoster + scene y= 解析',
  /class="action-btn action-poster"[\s\S]*?bindtap="onOpenPoster"/.test(partyDetailWxml) &&
    /canvas-id="partyPoster"[\s\S]*?poster-canvas/.test(partyDetailWxml) &&
    /async onOpenPoster\(\)[\s\S]*?getSharePosterQrcode\('party', this\.data\.id\)/.test(partyDetailTs) &&
    /\^\(\?:y\|id\|partyId\)=\(/.test(partyDetailTs) &&
    /parsePartyScene\(query\.scene\)/.test(partyDetailTs),
);
check(
  'referral：生成邀请海报按钮 + 离屏 canvas + onOpenPoster + scene r= 好友邀请码展示',
  /poster-btn[\s\S]*?bindtap="onOpenPoster"/.test(referralWxml) &&
    /canvas-id="referralPoster"[\s\S]*?poster-canvas/.test(referralWxml) &&
    /async onOpenPoster\(\)[\s\S]*?getSharePosterQrcode\('referral'\)/.test(referralTs) &&
    /\^r=\(\[A-Z0-9\]\{4,12\}\)\$/.test(referralTs) &&
    /inviterCode/.test(referralWxml),
);
check(
  '三页均使用主题 palette（themeColor + onDark），保留既有主题根类与分享回调',
  [postDetailTs, partyDetailTs, referralTs].every((src) =>
    /resolvePosterPalette\(this\.data\.themeColor, this\.data\.onDark\)/.test(src),
  ) &&
    [postDetailWxml, partyDetailWxml, referralWxml].every((wxml) => /theme-\{\{theme\}\}/.test(wxml)) &&
    /onShareAppMessage\(\)[\s\S]*?onShareTimeline\(\)/.test(partyDetailTs) &&
    /onShareAppMessage\(\)[\s\S]*?onShareTimeline\(\)/.test(referralTs),
);

console.log('== 5. 降级与静态资源约束 ==');
check(
  '小程序码不可用（mock/接口失败）时海报降级为搜索引导并 toast 提示',
  /getSharePosterQrcode\('post', p\.id\)\.catch\(\(\) => null\)/.test(postDetailTs) &&
    /if \(qr\?\.mock\) mockHint = qr\.hint/.test(postDetailTs) &&
    /resolvePosterQrFile\(`post-\$\{p\.id\}`, qr\)/.test(postDetailTs) &&
    /if \(mockHint\) wx\.showToast/.test(postDetailTs) &&
    /resolvePosterQrFile\(`party-\$\{d\.id\}`, qr\)/.test(partyDetailTs) &&
    /if \(mockHint\) wx\.showToast/.test(partyDetailTs) &&
    /resolvePosterQrFile\(`referral-\$\{this\.data\.code\}`, qr\)/.test(referralTs) &&
    /if \(mockHint\) wx\.showToast/.test(referralTs),
);
check(
  '无新增静态图片：海报代码不引用 assets/ 图片，不用 image 标签，不改 assets 目录',
  ![posterUtil, postDetailTs, postDetailWxml, partyDetailTs, partyDetailWxml, referralTs, referralWxml].some((src) =>
    /\/assets\/|\/images\/|\.png['"]|\.jpg['"]|\.jpeg['"]|\.svg['"]/i.test(src),
  ),
);
check(
  '不新增海报页面路由（无 poster 页面注册；路由总数随 P24 其他模块变化）',
  (() => {
    const app = JSON.parse(appJson);
    const registered = [
      ...(app.pages ?? []),
      ...(app.subPackages ?? []).flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`)),
    ];
    return registered.length === 135 && !registered.some((route) => /poster/i.test(route));
  })(),
);
check(
  '三页 WXSS 含隐藏离屏 canvas 样式（fixed 移出屏 + opacity 0 + pointer-events none）',
  [postDetailWxss, partyDetailWxss, referralWxss].every((css) =>
    /\.poster-canvas\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?opacity:\s*0;[\s\S]*?pointer-events:\s*none;/.test(css),
  ),
);
check(
  '活动/圈子已有海报入口未被破坏（复用入口保持一致）',
  /canvas-id="activityPoster"/.test(activityDetailWxml) && /canvas-id="invitePoster"/.test(communityInviteWxml),
);

console.log('== 6. WXML 合规（新增/改动页面） ==');
for (const [name, wxml] of [
  ['post-detail', postDetailWxml],
  ['party-detail', partyDetailWxml],
  ['referral', referralWxml],
]) {
  const mustache = [...wxml.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1]);
  check(`${name}：WXML 表达式无方法调用`, !mustache.some((e) => /\.(indexOf|map|filter|includes|join)\(/.test(e)));
  check(`${name}：WXML 表达式无数组/对象字面量`, !mustache.some((e) => /\|\|\s*\[/.test(e) || /\{\s*\}/.test(e)));
}

console.log(`\n[P24-04 server smoke] ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
