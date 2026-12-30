import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 用户端交友模块平台开关 smoke：静态校验开关链路各环节均在位
// （后端 key/接口/默认关闭 → 小程序全局通道 → 页面守卫 → 管理端开关 → 入口隐藏）。
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

// ===== 后端：key / 公开接口 / 默认关闭 / 管理端白名单 =====
const serverRoot = '../server';
const appConfigServer = read(`${serverRoot}/src/modules/app-config/app-config.service.ts`);
assert.match(appConfigServer, /SOCIAL_MODULE_ENABLED_KEY = 'social\.enabled'/, '后端开关 key 必须为 social.enabled');
assert.match(appConfigServer, /getSocialModuleVisibility\(\)/, '后端必须提供交友模块开关读取方法');
assert.match(appConfigServer, /socialEnabled:\s*config\?\.value === true/, '后端交友模块开关必须默认关闭（fail closed）');

const appConfigController = read(`${serverRoot}/src/modules/app-config/app-config.controller.ts`);
assert.match(appConfigController, /@Get\('social'\)\s*@Public\(\)/, '公开接口必须为 @Public GET /app-config/social');
assert.match(appConfigController, /getSocialModuleVisibility\(\)/, '公开接口必须返回交友模块开关');

const adminServiceServer = read(`${serverRoot}/src/modules/admin/admin.service.ts`);
assert.match(adminServiceServer, /SOCIAL_MODULE_ENABLED_KEY/, '管理端设置白名单必须包含交友模块 key');
assert.match(adminServiceServer, /'交友模块'/, '管理端布尔校验标签必须为交友模块');

assert.match(read(`${serverRoot}/prisma/seed.ts`), /key:\s*'social\.enabled',\s*value:\s*false/, 'seed 必须写入默认关闭的 social.enabled');

// ===== 小程序：services/app-config.ts =====
const appConfigService = read('services/app-config.ts');
assert.match(appConfigService, /SOCIAL_MODULE_CACHE_KEY = 'yitong_social_module_enabled'/);
assert.match(appConfigService, /export function readSocialModuleVisibilityCache\(\): boolean/);
assert.match(appConfigService, /export function persistSocialModuleVisibility\(enabled: boolean\): void/);
assert.match(appConfigService, /export function fetchSocialModuleVisibility\(\): Promise<boolean>/);
assert.match(appConfigService, /url: '\/app-config\/social'/);
assert.match(appConfigService, /response\.socialEnabled === true/);
assert.match(
  appConfigService,
  /fetchSocialModuleVisibility[\s\S]*cacheBust: Date\.now\(\)[\s\S]*silent: true/,
  '交友模块开关拉取必须带 cacheBust 且 silent',
);
assert.match(appConfigService, /wx\.getStorageSync\(SOCIAL_MODULE_CACHE_KEY\) === true/, '缓存读取必须缺省 false');
assert.match(appConfigService, /wx\.setStorageSync\(SOCIAL_MODULE_CACHE_KEY, enabled\)/);

// ===== 小程序：app.ts 全局通道（镜像 jobModuleEnabled）=====
const appSource = read('app.ts');
assert.match(
  appSource,
  /onShow\(options\)\s*\{[\s\S]*void this\.refreshSocialModuleVisibility\(\);/,
  '小程序首次启动和重新进入前台时必须刷新交友模块配置',
);
assert.equal(
  (appSource.match(/fetchSocialModuleVisibility\(\)/g) ?? []).length,
  1,
  '交友模块接口只能由统一重试方法调用',
);
assert.match(appSource, /fetchSocialModuleVisibilityWithRetry\(\)/);
assert.match(appSource, /socialModuleEnabled: cachedSocialModuleEnabled/);
assert.match(appSource, /socialModuleEnabled: boolean;/);
assert.match(appSource, /persistSocialModuleVisibility\(enabled\)/);
assert.match(
  appSource,
  /\.catch\(\(\) => this\.applySocialModuleRefresh\(refreshVersion, false\)\)/,
  '交友模块配置请求失败时必须 fail closed（默认关闭）',
);
assert.match(
  appSource,
  /\.finally\(\(\) => \{[\s\S]*this\._socialModuleRefreshPromise = null;/,
  '交友模块请求完成后必须释放 Promise，允许下次进入重试',
);
assert.match(appSource, /setSocialModuleVisibility\(enabled: boolean\)/);
assert.match(appSource, /applySocialModuleVisibility\(enabled: boolean\)/);
assert.match(appSource, /applySocialModuleRefresh\(refreshVersion: number, enabled: boolean\)/);
assert.match(appSource, /refreshSocialModuleVisibility\(\): Promise<boolean>/);
assert.match(appSource, /getSocialModuleVisibility\(\): Promise<boolean>/);
assert.match(appSource, /subscribeSocialModuleVisibility\(listener: \(enabled: boolean\) => void\)/);
assert.match(appSource, /_socialModuleRefreshPromise:/);
assert.match(appSource, /_socialModuleRefreshVersion:/);
assert.match(appSource, /_socialModuleListeners:/);
assert.match(appSource, /refreshAnonymousContentVisibility\(\)/);
assert.match(appSource, /refreshJobModuleVisibility\(\)/);

// ===== 小程序：utils/social-module.ts 守卫导出 =====
const socialModuleUtil = read('utils/social-module.ts');
assert.match(socialModuleUtil, /export function bindSocialModuleVisibility\(/);
assert.match(socialModuleUtil, /export function unbindSocialModuleVisibility\(/);
assert.match(socialModuleUtil, /export function bindSocialModulePageGuard\(/);
assert.match(socialModuleUtil, /export async function requireSocialModuleVisibility\(\): Promise<boolean>/);
assert.match(socialModuleUtil, /url: '\/pages\/square\/index'/);
assert.match(socialModuleUtil, /subscribeSocialModuleVisibility/);
assert.match(socialModuleUtil, /socialModuleExitPending/, '交友模块守卫防重入标志必须独立');
assert.doesNotMatch(socialModuleUtil, /anonymousContentExitPending/, '不得共享匿名内容守卫防重入标志');
assert.match(socialModuleUtil, /app\.requireAuth\(\)/);
assert.match(socialModuleUtil, /app\.getSocialModuleVisibility\(\)/);

// ===== 管理端：系统设置开关 =====
const opsSource = read('components/admin-panels/ops/index.ts');
assert.match(opsSource, /socialModuleEnabled: false/);
assert.match(opsSource, /togglingSocialModule: false/);
assert.match(opsSource, /item\.key === 'social\.enabled'/);
assert.match(opsSource, /socialModuleEnabled: socialModule\?\.value === true/);
assert.match(opsSource, /async toggleSocialModule\(e: WechatMiniprogram\.SwitchChange\)/);
assert.match(opsSource, /updateAppSetting\('social\.enabled', next\)/);
assert.match(opsSource, /setSocialModuleVisibility\(next\)/);
assert.match(opsSource, /'交友模块已开启' : '交友模块已关闭'/);
assert.match(opsSource, /this\.setData\(\{ socialModuleEnabled: next, togglingSocialModule: true \}\)/);
assert.match(opsSource, /this\.setData\(\{ socialModuleEnabled: previous \}\)/, '保存失败必须回滚开关');
assert.match(opsSource, /appSettingsLoaded: true/);

const opsWxml = read('components/admin-panels/ops/index.wxml');
assert.match(opsWxml, /<text class="adm-item-title">交友模块<\/text>/);
assert.match(opsWxml, /控制私聊、群聊、漂流瓶、秋波等交友功能（表白墙不受影响）；默认关闭/);
assert.match(opsWxml, /<switch checked="\{\{socialModuleEnabled\}\}"[^>]*bindchange="toggleSocialModule"/);
const socialSwitchLine = opsWxml.split('\n').find((line) => line.includes('bindchange="toggleSocialModule"')) ?? '';
for (const busy of [
  'togglingAnonymousContent',
  'togglingNeedReview',
  'togglingMerchantReview',
  'togglingJobModule',
  'togglingSocialModule',
  'togglingTutorSync',
  'savingTutorSync',
  'savingMpReleaseNotes',
  'togglingFestivalTheme',
  'savingFestivalForced',
  'savingModerationWords',
  'savingTrendPinned',
]) {
  assert.ok(socialSwitchLine.includes(busy), `交友模块开关 disabled 表达式必须包含 ${busy}`);
}
// 现有所有开关的 disabled 表达式必须补上 togglingSocialModule
const switchLines = opsWxml.split('\n').filter((line) => /<switch[^>]*bindchange="toggle/.test(line));
assert.ok(switchLines.length >= 6, '系统设置区必须存在既有开关');
for (const line of switchLines) {
  if (line.includes('bindchange="toggleSocialModule"')) continue;
  if (line.includes('bindchange="toggleHotSearchBusiness"')) continue;
  assert.ok(line.includes('togglingSocialModule'), `既有开关 disabled 链缺少 togglingSocialModule：${line.trim()}`);
}

// ===== 入口隐藏与页面守卫（Phase C 落地后可检查）=====
const treeholeIndexWxml = read('pages/treehole/index.wxml');
assert.ok(
  (treeholeIndexWxml.match(/wx:if="\{\{socialEnabled\}\}"/g) ?? []).length >= 9,
  '树洞页 8 个交友入口与「附近的人」tab 必须由 socialEnabled 控制显隐',
);
const treeholeIndexTs = read('pages/treehole/index.ts');
assert.match(treeholeIndexTs, /socialEnabled: false/);
assert.match(treeholeIndexTs, /bindSocialModuleVisibility\(this,/);
assert.match(treeholeIndexTs, /unbindSocialModuleVisibility\(this\)/);
assert.match(treeholeIndexTs, /getSocialModuleVisibility\(\)/);

const treeholeAuthorWxml = read('pages/treehole/author/index.wxml');
assert.match(treeholeAuthorWxml, /socialEnabled/, '作者页聊天按钮必须由 socialEnabled 控制');
const treeholeAuthorTs = read('pages/treehole/author/index.ts');
assert.match(treeholeAuthorTs, /bindSocialModuleVisibility\(this,/);
assert.match(treeholeAuthorTs, /getSocialModuleVisibility\(\)|socialEnabled/);

assert.match(read('pages/profile/index.wxml'), /socialEnabled/, '我的页漂流瓶/秋波/校园豆入口必须受开关控制');
assert.match(read('pages/profile/index.ts'), /bindSocialModuleVisibility\(this,/);
assert.match(read('pages/settings/member/index.wxml'), /socialEnabled/, '设置页交友相关入口必须受开关控制');
assert.match(read('components/notifications-view/index.wxml'), /socialEnabled/, '通知页私聊入口必须受开关控制');
assert.match(read('components/notifications-view/index.ts'), /socialEnabled/);

// 页面级守卫：树洞聊天 / 群组 / 匹配页
const guardedTreeholePages = [
  'pages/treehole/chat/index.ts',
  'pages/treehole/chat-index/index.ts',
  'pages/treehole/chat-setting/index.ts',
  'pages/treehole/chat-theme/index.ts',
  'pages/treehole/matches/index.ts',
  'pages/treehole/groups/index.ts',
  'pages/treehole/group-create/index.ts',
  'pages/treehole/group-detail/index.ts',
  'pages/treehole/my-groups/index.ts',
];
for (const relativePath of guardedTreeholePages) {
  const source = read(relativePath);
  assert.match(source, /bindSocialModulePageGuard\(this\)/, `${relativePath} must guard page`);
  assert.match(source, /requireSocialModuleVisibility\(\)/, `${relativePath} must re-check visibility before loading`);
}

// 页面级守卫：漂流瓶 / 秋波全部注册页面（按 app.json 路由推导）
const appConfig = JSON.parse(read('app.json'));
const appRoutes = [
  ...appConfig.pages,
  ...(appConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
];
const guardedBottlePages = appRoutes
  .filter((route) => route.startsWith('pages/bottle/'))
  .map((route) => `${route}.ts`);
assert.ok(guardedBottlePages.length >= 10, '漂流瓶全部页面必须注册在 app.json');
for (const relativePath of guardedBottlePages) {
  const source = read(relativePath);
  assert.match(source, /bindSocialModulePageGuard\(this\)/, `${relativePath} must guard page`);
  assert.match(source, /requireSocialModuleVisibility\(\)/, `${relativePath} must re-check visibility before loading`);
}

// 明确不接入退出式守卫的非交友页面（表白墙 / 岗位沟通 / 活动群聊 / 树洞帖子本体）
for (const relativePath of [
  'pages/confession/index.ts',
  'pages/job/chat/index.ts',
  'pages/treehole/detail/index.ts',
]) {
  const source = read(relativePath);
  assert.doesNotMatch(
    source,
    /bindSocialModulePageGuard|requireSocialModuleVisibility/,
    `${relativePath} 非交友入口，禁止接入交友模块退出守卫`,
  );
}

console.log('social module visibility smoke: ok');
