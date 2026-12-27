/* eslint-disable no-console */
/**
 * P25 W1 管理端/后端补齐 静态契约 smoke（不起 server、不碰库、不写数据）。
 * 覆盖：media-check 审核 UI / 话题&专题关联帖子管理接口 / hot.trend_pinned 配置 /
 *       圈子 enable-disable 清 rejectReason / 删评删帖审计 / P19 图标脚本清单同步。
 * 用法：node apps/server/scripts/smoke-p25-admin-ops.mjs
 */
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const miniRoot = path.resolve(here, '../../user-miniprogram');

const read = (root, rel) => readFile(path.join(root, rel), 'utf8');

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.error(`  FAIL ${name}`);
  }
}

function assertBalancedWxml(name, src) {
  const noComments = src.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  let ok = true;
  while ((m = tagRe.exec(noComments)) !== null) {
    const [, closing, tag, , selfClose] = m;
    if (selfClose === '/') continue;
    if (closing === '/') {
      const top = stack.pop();
      if (top !== tag) { ok = false; break; }
    } else {
      stack.push(tag);
    }
  }
  check(name, ok && stack.length === 0);
}

const [
  adminController,
  adminService,
  trendConfig,
  confessionService,
  hotService,
  adminApi,
  reviewTs,
  reviewWxml,
  reviewWxss,
  opsTs,
  opsWxml,
  opsWxss,
  statusWxs,
  pagesAdminWxml,
  tabbarScript,
  formScript,
  tabbarAssets,
  formAssets,
] = await Promise.all([
  read(serverRoot, 'src/modules/admin/admin.controller.ts'),
  read(serverRoot, 'src/modules/admin/admin.service.ts'),
  read(serverRoot, 'src/modules/admin/trend-pinned.config.ts'),
  read(serverRoot, 'src/modules/confession/confession.service.ts'),
  read(serverRoot, 'src/modules/hot/hot.service.ts'),
  read(miniRoot, 'services/admin.ts'),
  read(miniRoot, 'components/admin-panels/review/index.ts'),
  read(miniRoot, 'components/admin-panels/review/index.wxml'),
  read(miniRoot, 'components/admin-panels/review/index.wxss'),
  read(miniRoot, 'components/admin-panels/ops/index.ts'),
  read(miniRoot, 'components/admin-panels/ops/index.wxml'),
  read(miniRoot, 'components/admin-panels/ops/index.wxss'),
  read(miniRoot, 'components/admin-panels/admin-status.wxs'),
  read(miniRoot, 'pages/admin/index.wxml'),
  read(miniRoot, 'scripts/generate-tabbar-icons.js'),
  read(miniRoot, 'scripts/generate-form-icons.js'),
  readdir(path.join(miniRoot, 'assets/tabbar')),
  readdir(path.join(miniRoot, 'assets/icons')),
]);

// ===== 1. media-check 管理 UI =====
check(
  '管理端 media-checks 接口仍为 CONTENT_MODERATE 权限且响应映射不暴露 openid/result',
  /@Get\('media-checks'\)[\s\S]{0,120}@RequireAdminPermission\(ADMIN_PERMISSIONS\.CONTENT_MODERATE\)/.test(adminController) &&
    /@Post\('media-checks\/:id\/resolve'\)[\s\S]{0,120}@RequireAdminPermission\(ADMIN_PERMISSIONS\.CONTENT_MODERATE\)/.test(adminController) &&
    !/ownerOpenid:\s*t\.ownerOpenid/.test(adminService) &&
    !/openid:\s*t\.openid/.test(adminService) &&
    !/result:\s*t\.result/.test(adminService),
);
check(
  'services/admin 新增 listMediaChecksAdmin / resolveMediaCheckAdmin 封装',
  /export function listMediaChecksAdmin\(/.test(adminApi) &&
    /url: `\/admin\/media-checks\?\$\{qs\.join\('&'\)\}`/.test(adminApi) &&
    /export function resolveMediaCheckAdmin\(/.test(adminApi) &&
    /url: `\/admin\/media-checks\/\$\{id\}\/resolve`/.test(adminApi),
);
check(
  'review panel 新增「图片审核」子 tab（content.moderate 权限可见）与列表/详情/通过/驳回/刷新',
  /type Sub = 'merchant' \| 'posts' \| 'anon' \| 'comments' \| 'reports' \| 'jobs' \| 'media';/.test(reviewTs) &&
    /media: '图片审核'/.test(reviewTs) &&
    /listMediaChecksAdmin\(/.test(reviewTs) &&
    /resolveMediaCheckAdmin\(/.test(reviewTs) &&
    /refreshMediaChecks\(\)/.test(reviewTs) &&
    /loadMoreMediaChecks\(\)/.test(reviewTs) &&
    /switchMediaStatus\(/.test(reviewTs) &&
    /switchMediaBizType\(/.test(reviewTs) &&
    /openMediaDetail\(/.test(reviewTs) &&
    /resolveMediaTap\(/.test(reviewTs),
);
check(
  'media-check 详情用 root-portal + 主题类 + 滚动锁定，不暴露 openid/result 字段',
  /<root-portal wx:if="\{\{mediaDetail\}\}">/.test(reviewWxml) &&
    /class="adm-dialog theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"/.test(reviewWxml) &&
    /catchtouchmove="noop"/.test(reviewWxml) &&
    /triggerEvent\('lockscroll', \{ locked: true \}\)/.test(reviewTs) &&
    /triggerEvent\('lockscroll', \{ locked: false \}\)/.test(reviewTs) &&
    !/mediaDetail\.openid|mediaDetail\.ownerOpenid|mediaDetail\.result/.test(reviewWxml) &&
    /sub === 'media'/.test(reviewWxml),
);
check(
  'review wxss 复用 adm-dialog 主题暗色兜底；pages/admin 已绑定 review lockscroll',
  /\.adm-dialog\.theme-dark/.test(reviewWxss) &&
    /<review-panel[\s\S]{0,400}bind:lockscroll="onPanelLockScroll"/.test(pagesAdminWxml),
);

// ===== 2. 话题/专题关联帖子管理列表接口 =====
check(
  'admin 新增 GET /admin/activity-topics/:id/posts 与 GET /admin/topics/:id/posts（GLOBAL_OPERATIONS）',
  /@Get\('activity-topics\/:id\/posts'\)[\s\S]{0,160}@RequireAdminPermission\(ADMIN_PERMISSIONS\.GLOBAL_OPERATIONS\)/.test(adminController) &&
    /@Get\('topics\/:id\/posts'\)[\s\S]{0,160}@RequireAdminPermission\(ADMIN_PERMISSIONS\.GLOBAL_OPERATIONS\)/.test(adminController),
);
check(
  '管理列表包含草稿/私密/各审核状态（不套前台 APPROVED/PUBLIC/PUBLISHED 过滤）+ 分页 + 关键词搜索',
  /async listActivityTopicPostsAdmin\(/.test(adminService) &&
    /async listTopicPostsAdmin\(/.test(adminService) &&
    /linkedPostKeywordWhere\(/.test(adminService) &&
    /contains: kw, mode: 'insensitive'/.test(adminService) &&
    /const where: Prisma\.PostWhereInput = \{\s*topicId: id,\s*\.\.\.\(postWhere \?\? \{\}\),\s*\};/.test(adminService) &&
    !/status: PostStatus\.APPROVED[\s\S]{0,200}topicId/.test(adminService),
);
check(
  'services/admin 关联帖子查询改走 /admin/* 且带分页/搜索；不再复用前台 /topics/:id 或 /activity-topics/:id',
  /url: `\/admin\/activity-topics\/\$\{id\}\/posts\?page=\$\{page\}&pageSize=\$\{pageSize\}/.test(adminApi) &&
    /url: `\/admin\/topics\/\$\{id\}\/posts\?page=\$\{page\}&pageSize=\$\{pageSize\}/.test(adminApi) &&
    !/url: `\/topics\/\$\{id\}\?page=/.test(adminApi) &&
    !/url: `\/activity-topics\/\$\{id\}`/.test(adminApi),
);
check(
  'ops 关联帖子面板改用管理端接口（草稿可看 + 搜索 + 分页加载更多 + 状态徽标）',
  /listActivityTopicPostsAdmin\(item\.id, page, 20, this\.data\.actLinkKeyword\)/.test(opsTs) &&
    /listTopicPostsAdmin\(item\.id, page, 20, this\.data\.topicLinkKeyword\)/.test(opsTs) &&
    /loadMoreActLinks\(\)/.test(opsTs) &&
    /searchActLinks\(\)/.test(opsTs) &&
    /searchTopicLinks\(\)/.test(opsTs) &&
    /item\.status !== 'PUBLISHED' \|\| this\.data\.actLinkLoading/.test(opsTs) === false &&
    /item\.status !== 'PUBLISHED' \|\| this\.data\.topicLinkLoading/.test(opsTs) === false &&
    !/仅展示已发布专题中/.test(opsWxml) &&
    !/草稿专题暂不展示关联帖子/.test(opsWxml) &&
    !/仅展示已发布话题中/.test(opsWxml) &&
    !/草稿话题暂不展示关联帖子/.test(opsWxml) &&
    /st\.linkedPostText\(item\.visibility, item\.status, item\.deletedAt\)/.test(opsWxml) &&
    /linkedPostText: linkedPostText/.test(statusWxs),
);

// ===== 3. hot.trend_pinned 配置 =====
check(
  'admin settings 白名单含 hot.trend_pinned + 默认值 + 校验/上限（20 项 / 64 字符）',
  /TREND_PINNED_KEY,\s*\] as const;/.test(adminService) &&
    /key === TREND_PINNED_KEY\s*\?\s*defaultTrendPinnedConfig\(\)/.test(adminService) &&
    /normalizeTrendPinnedConfig\(row\?\.value\)/.test(adminService) &&
    /validateTrendPinnedConfigInput\(value\)/.test(adminService) &&
    /export const TREND_PINNED_KEY = 'hot\.trend_pinned'/.test(trendConfig) &&
    /TREND_PINNED_MAX_ITEMS = 20/.test(trendConfig) &&
    /TREND_PINNED_MAX_ID_LENGTH = 64/.test(trendConfig) &&
    /不支持的置顶类型/.test(trendConfig),
);
check(
  'hot.service 读取兼容对象/JSON 字符串形态（不依赖改动 hot 模块）',
  /private static readonly TREND_PINNED_KEY = 'hot\.trend_pinned'/.test(hotService) &&
    /if \(typeof value === 'string'\)[\s\S]{0,120}JSON\.parse\(value\)/.test(hotService) &&
    /if \(!value \|\| typeof value !== 'object'\) return \[\];/.test(hotService),
);
check(
  'ops 系统设置新增趋势榜单置顶 UI（三组 ID 输入/校验/保存 hot.trend_pinned）',
  /trendPinnedTopics: ''/.test(opsTs) &&
    /readStringArray\(trendPinnedRaw, 'topics'\)/.test(opsTs) &&
    /parseTrendPinnedIds\(/.test(opsTs) &&
    /updateAppSetting\('hot\.trend_pinned', \{/.test(opsTs) &&
    /saveTrendPinned\(\)/.test(opsTs) &&
    /趋势榜单置顶/.test(opsWxml) &&
    /bindtap="saveTrendPinned"/.test(opsWxml) &&
    /trendPinnedTopics/.test(opsWxml) &&
    /trendPinnedActivities/.test(opsWxml) &&
    /trendPinnedCommunities/.test(opsWxml),
);

// ===== 4. 圈子 enable/disable 清 rejectReason =====
check(
  'disableCommunity / enableCommunity 均清空 rejectReason',
  /async disableCommunity[\s\S]{0,500}data: \{ status: CommunityStatus\.DISABLED, rejectReason: null \}/.test(adminService) &&
    /data: \{ status: CommunityStatus\.ACTIVE, rejectReason: null \}/.test(adminService),
);

// ===== 5. 删评/删帖审计 =====
check(
  '平台管理员删帖/删评写 AdminAuditLog（action=post.delete/comment.delete）；社团管理员写 ModerationRecord；保留软删',
  /private async auditAdminContentDelete\(/.test(confessionService) &&
    /action: `\$\{targetType\}\.delete`,/.test(confessionService) &&
    /await this\.prisma\.adminAuditLog\.create\(/.test(confessionService) &&
    /await this\.prisma\.moderationRecord\.create\(/.test(confessionService) &&
    /reviewerId: uid,/.test(confessionService) &&
    /if \(!\(await this\.canManagePostContent\(uid, postId\)\)\)/.test(confessionService) &&
    /comment\.authorId !== uid && !\(await this\.canManagePostContent\(uid, comment\.postId\)\)/.test(confessionService) &&
    /data: \{ deletedAt: new Date\(\), pinned: false, pinSource: null \}/.test(confessionService) &&
    /await this\.auditAdminContentDelete\(uid, 'post', postId, post\)/.test(confessionService) &&
    /await this\.auditAdminContentDelete\(uid, 'comment', commentId, comment\.post\)/.test(confessionService),
);

// ===== 6. P19 图标脚本清单与现有资源同步 =====
const tabbarEntries = [...tabbarScript.matchAll(/\{ file: '([^']+)', icon: '([^']+)'(, single: true)? \}/g)]
  .map((m) => ({ file: m[1], single: !!m[3] }));
const tabbarPngs = tabbarAssets.filter((f) => f.endsWith('.png'));
const expectedTabbar = new Set();
for (const entry of tabbarEntries) {
  expectedTabbar.add(`${entry.file}.png`);
  if (!entry.single) expectedTabbar.add(`${entry.file}-active.png`);
}
check(
  'generate-tabbar-icons.js 清单与 assets/tabbar 现有 PNG 完全一致（activity/confession/job/treehole 单态）',
  tabbarEntries.length === 16 &&
    tabbarEntries.filter((e) => e.single).map((e) => e.file).sort().join(',') === 'activity,confession,job,treehole' &&
    tabbarPngs.length === expectedTabbar.size &&
    tabbarPngs.every((f) => expectedTabbar.has(f)),
);
const formEntries = [...formScript.matchAll(/\{ file: '([^']+)', icon: '([^']+)' \}/g)].map((m) => m[1]);
const formPngs = formAssets.filter((f) => /^form-.*\.png$/.test(f));
check(
  'generate-form-icons.js 移除 form-plus，清单与 assets/icons 现有 PNG 完全一致',
  !/file: 'form-plus'/.test(formScript) &&
    formEntries.length === 4 &&
    formEntries.includes('form-up') &&
    formEntries.includes('form-down') &&
    formEntries.includes('form-trash') &&
    formEntries.includes('form-required') &&
    formPngs.length === formEntries.length &&
    formEntries.every((f) => formPngs.includes(`${f}.png`)),
);

// ===== WXML 标签平衡 =====
assertBalancedWxml('review panel WXML 标签平衡', reviewWxml);
assertBalancedWxml('ops panel WXML 标签平衡', opsWxml);

console.log(`\nP25 W1 管理端静态断言：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
