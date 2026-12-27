/* eslint-disable no-console */
/**
 * P11 社团 + 社团活动 smoke：静态契约 + 可选运行时端到端。
 *
 * 静态覆盖（默认也跑，不依赖 server）：
 *   - 后端：Society/SocietyMember/SocietyPost 模型 + Activity.societyId 可空 FK + 手写迁移；
 *     社团列表/搜索/标签/排行榜/推荐/主页/关注/登录/帖子(帖子|相册，热门|最新)/活动查询；
 *     CRUD 权限（平台管理员或圈子管理员）；帖子可见性过滤复用 PublicationPolicy；
 *     CreatePostDto 支持 societyId 并同事务写 SocietyPost；Activity create/update 校验 societyId + list 支持 societyId；
 *     search 聚合 society 类型可搜；活动 feed 只返回挂社团活动
 *   - 前端：services/society.ts；pages/society/{index,search,leaderboard,homepage,login,activity} 注册与 WXML 合规；
 *     pages/activity 保留原活动并新增「社团活动」入口；activity/publish 支持可选所属社团；
 *     content-search 社团 tab 走 society 结果；主题根类 / 几何隔离无 fixed 底栏冲突
 *
 * 运行时覆盖（需本地 server 已起，dev mock；`--static` 跳过；测试数据 cleanup 自验证）：
 *   - 社团 CRUD（创建/列表搜索/标签/榜单/详情/更新/停用）
 *   - 关注/取消关注、登录码校验与社团后台登录
 *   - 社团帖子流（帖子/相册、热门/最新）含 societyId 发帖与 attachPost
 *   - 活动挂社团创建 + 社团活动查询（/societies/:id/activities + activity-feed + /activities?societyId）
 *
 * 用法：
 *   node apps/server/scripts/smoke-p11-society.mjs            # 静态 + 运行时
 *   node apps/server/scripts/smoke-p11-society.mjs --static   # 仅静态
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

const [
  schemaPrisma,
  migrationSql,
  societyService,
  societyDto,
  societyController,
  societyModule,
  appModule,
  confessionDto,
  confessionService,
  activityDto,
  activityService,
  searchService,
  appJson,
  societyFront,
  indexWxml,
  searchWxml,
  leaderboardWxml,
  homepageWxml,
  loginWxml,
  activityPageWxml,
  activityPageTs,
  publishTs,
  publishWxml,
  contentSearchTs,
  contentSearchWxml,
  loginTs,
  adminLifeTs,
  adminLifeWxml,
  streamTs,
  streamWxml,
  homepageTs,
  postDetailTs,
  postDetailWxml,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261224190000_society_system/migration.sql'),
  read('apps/server/src/modules/society/society.service.ts'),
  read('apps/server/src/modules/society/dto.ts'),
  read('apps/server/src/modules/society/society.controller.ts'),
  read('apps/server/src/modules/society/society.module.ts'),
  read('apps/server/src/app.module.ts'),
  read('apps/server/src/modules/confession/dto/create-post.dto.ts'),
  read('apps/server/src/modules/confession/confession.service.ts'),
  read('apps/server/src/modules/activity/dto.ts'),
  read('apps/server/src/modules/activity/activity.service.ts'),
  read('apps/server/src/modules/search/search.service.ts'),
  read('apps/user-miniprogram/app.json'),
  read('apps/user-miniprogram/services/society.ts'),
  read('apps/user-miniprogram/pages/society/index/index.wxml'),
  read('apps/user-miniprogram/pages/society/search/index.wxml'),
  read('apps/user-miniprogram/pages/society/leaderboard/index.wxml'),
  read('apps/user-miniprogram/pages/society/homepage/index.wxml'),
  read('apps/user-miniprogram/pages/society/login/index.wxml'),
  read('apps/user-miniprogram/pages/activity/index.wxml'),
  read('apps/user-miniprogram/pages/activity/index.ts'),
  read('apps/user-miniprogram/pages/activity/publish/index.ts'),
  read('apps/user-miniprogram/pages/activity/publish/index.wxml'),
  read('apps/user-miniprogram/pages/content-search/index.ts'),
  read('apps/user-miniprogram/pages/content-search/index.wxml'),
  read('apps/user-miniprogram/pages/society/login/index.ts'),
  read('apps/user-miniprogram/pages/society/admin-life/index.ts'),
  read('apps/user-miniprogram/pages/society/admin-life/index.wxml'),
  read('apps/user-miniprogram/pages/society/stream/index.ts'),
  read('apps/user-miniprogram/pages/society/stream/index.wxml'),
  read('apps/user-miniprogram/pages/society/homepage/index.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.wxml'),
]);

const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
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

console.log('== 1. 后端：Schema / 迁移 ==');
check('Society / SocietyMember / SocietyPost 模型存在', /model Society \{/.test(schemaPrisma) && /model SocietyMember \{/.test(schemaPrisma) && /model SocietyPost \{/.test(schemaPrisma));
check('Society 挂 communityId FK 归属圈（不替代 Community）', /model Society \{[\s\S]*?communityId\s+String[\s\S]*?community\s+Community\s+@relation\(fields: \[communityId\], references: \[id\], onDelete: Restrict\)/.test(schemaPrisma));
check('SocietyMember 含 level + role(ADMIN) + 唯一(societyId,userId)', /enum SocietyMemberRole \{[\s\S]*?ADMIN[\s\S]*?\}/.test(schemaPrisma) && /model SocietyMember \{[\s\S]*?level\s+Int[\s\S]*?role\s+SocietyMemberRole[\s\S]*?@@unique\(\[societyId, userId\]\)/.test(schemaPrisma));
check('SocietyPost 唯一(societyId,postId) 关联 Post', /model SocietyPost \{[\s\S]*?@@unique\(\[societyId, postId\]\)/.test(schemaPrisma) && /societyPosts\s+SocietyPost\[\]/.test(schemaPrisma));
check('Activity 增加 societyId 可空 FK + 索引', /model Activity \{[\s\S]*?societyId\s+String\?\s+@map\("society_id"\)[\s\S]*?society\s+Society\?\s+@relation\(fields: \[societyId\], references: \[id\], onDelete: SetNull\)/.test(schemaPrisma) && /@@index\(\[societyId, status, publishedAt\]\)/.test(schemaPrisma));
check('手写迁移建表 + 外键（未跑 migrate dev）', /CREATE TABLE "societies"/.test(migrationSql) && /CREATE TABLE "society_members"/.test(migrationSql) && /CREATE TABLE "society_posts"/.test(migrationSql) && /ALTER TABLE "activities" ADD COLUMN "society_id"/.test(migrationSql) && /society_posts_post_id_fkey/.test(migrationSql) && /activities_society_id_fkey" FOREIGN KEY \("society_id"\) REFERENCES "societies"\("id"\) ON DELETE SET NULL/.test(migrationSql));

console.log('== 2. 后端：社团模块接口与权限 ==');
check('SocietyModule 注册进 AppModule', /SocietyModule/.test(societyModule) && /import \{ SocietyModule \}/.test(appModule) && /SocietyModule, \/\/ P11/.test(appModule));
check('控制器静态路由先于 :id（tags/tracked/leaderboard/random/login-list/activity-feed）', /@Get\('tags'\)[\s\S]*?@Get\('tracked'\)[\s\S]*?@Get\('leaderboard'\)[\s\S]*?@Get\('random'\)[\s\S]*?@Get\('login-list'\)[\s\S]*?@Get\('activity-feed'\)[\s\S]*?@Get\(':id'\)/.test(societyController));
check('CRUD + 关注 + 登录 + 帖子 + 活动路由齐全', /@Post\(\)[\s\S]*?@Put\(':id'\)[\s\S]*?@Delete\(':id'\)/.test(societyController) && /@Post\(':id\/track'\)/.test(societyController) && /@Post\(':id\/login'\)/.test(societyController) && /@Get\(':id\/posts'\)/.test(societyController) && /@Post\(':id\/posts'\)/.test(societyController) && /@Get\(':id\/activities'\)/.test(societyController));
check('管理权限：平台管理员或圈子 OWNER/ADMIN', /isPlatformUser\(uid\)/.test(societyService) && /role: \{ in: \[CommunityMemberRole\.OWNER, CommunityMemberRole\.ADMIN\] \}/.test(societyService) && /ERR\.MANAGE_REQUIRED/.test(societyService));
check('列表支持分类/关键词/onlyTracked；关键词含名称/口号/介绍', /onlyTracked/.test(societyService) && /slogan: \{ contains: keyword/.test(societyService) && /name: \{ contains: keyword/.test(societyService));
check('排行榜 hot=popularity / track=followerCount', /type === 'track' \? r\.followerCount : r\.popularity/.test(societyService) && /followerCount: 'desc'/.test(societyService) && /popularity: 'desc'/.test(societyService));
check('关注 toggle：关注 +1 / 取消 -1，管理员保留行 level=-1', /followerCount: \{ increment: 1 \}/.test(societyService) && /followerCount: \{ decrement: 1 \}/.test(societyService) && /if \(existing\.role === 'ADMIN'\)/.test(societyService) && /data: \{ level: -1 \}/.test(societyService));
check('社团登录：loginCode 校验 / 管理员直接登录 / 登录码占用 71005', /society\.loginCode !== code/.test(societyService) && /ERR\.LOGIN_DENIED/.test(societyService) && /ERR\.LOGIN_CODE_USED/.test(societyService) && /role: 'ADMIN'/.test(societyService));
check('P0 内容安全：注入 ModerationService，create/update 对 name/abbr/slogan/intro/category 先取 openid 再 checkText', /private readonly moderation: ModerationService/.test(societyService) && /user\.findUnique\(\{ where: \{ id: uid \}, select: \{ openid: true \} \}\)/.test(societyService) && /this\.moderation\.checkText\(text, user\?\.openid\)/.test(societyService) && (societyService.match(/checkTextFields\(uid, \[dto\.name, dto\.abbr, dto\.slogan, dto\.intro, dto\.category\]\)/g) || []).length >= 2);
check('P0 匿名帖去匿名化：listPosts select isAnonymous，匿名帖 authorId/nickname/avatar 置 null', /isAnonymous: true/.test(societyService) && /const anonymous = !!row\.post\.isAnonymous/.test(societyService) && /authorId: anonymous \? null : row\.post\.author\.id/.test(societyService) && /authorNickname: anonymous \? null : row\.post\.author\.nickname/.test(societyService) && /authorAvatarUrl: anonymous \? null : row\.post\.author\.avatarUrl/.test(societyService));
check('P0 匿名帖禁挂社团：attachPost where isAnonymous:false', /isAnonymous: false, \/\/ P0 匿名帖禁止挂社团/.test(societyService));
check('P1 登录防爆破：uid+社团 5 次/10 分钟锁 71007；login-list?code 限流', /LOGIN_MAX_FAILURES = 5/.test(societyService) && /LOGIN_LOCK_MS = 10 \* 60 \* 1000/.test(societyService) && /private readonly loginAttempts = new Map/.test(societyService) && /recordLoginFailure\(attemptKey\)/.test(societyService) && /ERR\.LOGIN_RATE_LIMITED/.test(societyService) && /`list:\$\{uid\}`/.test(societyService) && /`login:\$\{uid\}:\$\{id\}`/.test(societyService));
check('P1 登录限流 71007 使用非 429 状态（避免被全局过滤器改写为 90001）', /LOGIN_RATE_LIMITED: \[71007, '登录尝试过于频繁，请 10 分钟后再试', HttpStatus\.FORBIDDEN\]/.test(societyService) && !/LOGIN_RATE_LIMITED[^\n]*TOO_MANY_REQUESTS/.test(societyService));
check('P1 loginCode 最小长度 6（Create/Update DTO）', (societyDto.match(/@MinLength\(6\)\s*\n\s*@MaxLength\(64\)\s*\n\s*loginCode\?: string;/g) || []).length >= 2);
check('P1 管理员登录：先查 managementScope（platform/managed 直接提权，否则必校验 code）；loginList 非本圈 canManage=false', /const scope = await this\.managementScope\(uid\);\s*\n\s*const isManager = scope\.platform \|\| scope\.managed\.has\(society\.communityId\)/.test(societyService) && /toSocietyVo\(row, scope\.platform \|\| scope\.managed\.has\(row\.communityId\)\)/.test(societyService));
check('社团帖子流：APPROVED+PUBLIC+未删 + PublicationPolicy 可见性 + 相册过滤 + 热门/最新排序', /status: PostStatus\.APPROVED/.test(societyService) && /visibility: PostVisibility\.PUBLIC/.test(societyService) && /deletedAt: null/.test(societyService) && /postVisibilityFilter\(society\.communityId\)/.test(societyService) && /images: \{ isEmpty: false \}/.test(societyService) && /likeCount: 'desc'/.test(societyService) && /createdAt: 'desc'/.test(societyService));
check('社团活动查询：仅挂社团活动 + 可见性 + 已审核报名数聚合', /societyId: \{ not: null \}/.test(societyService) && /activityVisibility\(communityId\)/.test(societyService) && /groupBy\(\{[\s\S]*?status: 'APPROVED'/.test(societyService));

// ===== P24-05 社团运营后台与流水（静态契约） =====
check(
  'P24-05 管理列表接口：GET /societies/managed 先于 :id，复用 managementScope/社团 ADMIN + memberCount',
  /@Get\('managed'\)[\s\S]*?@Get\(':id'\)/.test(societyController) &&
    /async managed\(uid: string, query: ManagedSocietiesQueryDto\)/.test(societyService) &&
    /memberCount: row\._count\.members/.test(societyService) &&
    /role: 'ADMIN'/.test(societyService) &&
    /status: 'ACTIVE'/.test(societyService) &&
    /class ManagedSocietiesQueryDto/.test(societyDto),
);
check(
  'P24-05 流水接口：GET /societies/:id/stream，sort=hot|time + cursor 游标分页 + 复用可见性/去匿名化',
  /@Get\(':id\/stream'\)/.test(societyController) &&
    /class SocietyStreamQueryDto/.test(societyDto) &&
    /async stream\(uid: string, id: string, query: SocietyStreamQueryDto\)/.test(societyService) &&
    /SOCIETY_POST_INCLUDE/.test(societyService) &&
    /nextCursor: hasMore \? String\(offset \+ limit\) : null/.test(societyService) &&
    /postVisibilityFilter\(society\.communityId\)/.test(societyService) &&
    /const anonymous = !!row\.post\.isAnonymous/.test(societyService) &&
    /sort === 'hot'/.test(societyService),
);
check(
  'P24-05 社团后台 ADMIN 详情 canManage=true；停用社团仅平台/圈子管理员可见',
  /const canManage = communityManage \|\| \(await this\.isSocietyAdmin\(uid, row\.id\)\)/.test(societyService) &&
    /if \(row\.status !== 'ACTIVE' && !communityManage\)/.test(societyService) &&
    /private async isSocietyAdmin\(uid: string, societyId: string\)/.test(societyService),
);
check(
  'P24-05 管理员删评/删帖：评论作者/平台管理员/帖子所属社团 ADMIN；校验社团归属 ACTIVE+role=ADMIN',
  /private async canManagePostContent\(uid: string, postId: string\)/.test(confessionService) &&
    /this\.publicationPolicy\.isPlatformUser\(uid\)/.test(confessionService) &&
    /society: \{ status: 'ACTIVE', members: \{ some: \{ userId: uid, role: 'ADMIN' \} \} \}/.test(confessionService) &&
    /comment\.authorId !== uid && !\(await this\.canManagePostContent\(uid, comment\.postId\)\)/.test(confessionService) &&
    /canManage: await this\.canManagePostContent\(uid, id\)/.test(confessionService) &&
    /if \(isAuthor && this\.points\)/.test(confessionService),
);
check('P1 停用社团不锁死活动编辑：仅显式传非空 societyId 时校验 ACTIVE', /const providedSocietyId = dto\.societyId;/.test(activityService) && /const societyProvided = providedSocietyId !== undefined;/.test(activityService) && /if \(societyProvided && societyId\) \{/.test(activityService));

console.log('== 3. 后端：帖子/活动/搜索联动 ==');
check('CreatePostDto 支持可选 societyId', /societyId\?: string;/.test(confessionDto) && /P11 社团帖子/.test(confessionDto));
check('createPost 校验社团归属当前圈 + 同事务写 societyPost', /society\.communityId !== communityId/.test(confessionService) && /tx\.societyPost\.create\(\{ data: \{ societyId, postId: created\.id \} \}\)/.test(confessionService));
check('P0 createPost 拒绝匿名帖关联社团（20003）', /if \(societyId && isAnonymous\)/.test(confessionService) && /匿名帖不支持关联社团/.test(confessionService));
check('Activity DTO 支持 societyId（创建/更新）与列表筛选', /P11 社团活动：可选归属社团[\s\S]*?societyId\?: string;/.test(activityDto) && /P11 社团活动筛选[\s\S]*?societyId\?: string;/.test(activityDto));
check('ActivityService 创建/更新校验社团 + 列表支持 societyId 筛选 + VO 带 societyId', /societyId = dto\.societyId\?\.trim\(\) \|\| null/.test(activityService) && /ERR\.SOCIETY_INVALID/.test(activityService) && /opts\.societyId \? \{ societyId: opts\.societyId \}/.test(activityService) && /societyId: a\.societyId,/.test(activityService));
check('搜索聚合 society 类型可搜（移除暂未上线提示）', /SearchSocietyItemVo/.test(searchService) && /private async searchSocieties/.test(searchService) && !/society: '社团功能即将上线/.test(searchService));

console.log('== 4. 前端：页面与契约 ==');
check('app.json 注册 8 个社团页面（含 P24-05 admin-life / stream）', ['pages/society/index/index', 'pages/society/search/index', 'pages/society/leaderboard/index', 'pages/society/homepage/index', 'pages/society/login/index', 'pages/society/activity/index', 'pages/society/admin-life/index', 'pages/society/stream/index'].every((p) => appRoutes.has(p)));
check('services/society.ts 覆盖列表/关注/详情/帖子/登录/活动/CRUD', /getSocietyList/.test(societyFront) && /getTrackedSocieties/.test(societyFront) && /getSocietyLeaderboard/.test(societyFront) && /trackSociety/.test(societyFront) && /getSocietyPosts/.test(societyFront) && /loginSociety/.test(societyFront) && /getSocietyActivityFeed/.test(societyFront) && /createSociety/.test(societyFront));
check('P24-05 services/society.ts 新增管理列表/流水接口 + 管理员登录态读写', /getManagedSocieties/.test(societyFront) && /getSocietyStream/.test(societyFront) && /getSocietyAdminSession/.test(societyFront) && /setSocietyAdminSession/.test(societyFront) && /memberCount: number/.test(societyFront) && /nextCursor: string \| null/.test(societyFront));
const wxmlList = [
  ['index', indexWxml],
  ['search', searchWxml],
  ['leaderboard', leaderboardWxml],
  ['homepage', homepageWxml],
  ['login', loginWxml],
  ['admin-life', adminLifeWxml],
  ['stream', streamWxml],
];
const badExpr = /\.indexOf\(|\.map\(|\.filter\(|\.join\(|\|\| \[\]|\|\| \{\}/;
for (const [name, content] of wxmlList) {
  check(`society/${name} WXML 无方法调用/数组对象字面量`, !badExpr.test(content));
}
check('社团首页：关注社团/推荐换一换/人气榜关注榜/分类筛选/社团活动/社团登录入口', /我关注的社团/.test(indexWxml) && /推荐社团/.test(indexWxml) && /人气榜/.test(indexWxml) && /关注榜/.test(indexWxml) && /社团活动/.test(indexWxml) && /社团登录/.test(indexWxml));
check('社团主页：帖子/相册 + 热门/最新 + 关注 + 活动入口 + 分享', /typeList/.test(homepageWxml) && /sortList/.test(homepageWxml) && /onClickFollow/.test(homepageWxml) && /社团活动/.test(homepageWxml) && /onShareAppMessage/.test(await read('apps/user-miniprogram/pages/society/homepage/index.ts')));
check('社团登录页：scene/code 解析 + 登录码查询 + 无关联提示', /scene/.test(await read('apps/user-miniprogram/pages/society/login/index.ts')) && /暂无关联社团，请联系对应负责人/.test(loginWxml) && /onQueryCode/.test(loginWxml));
check('活动页保留原能力并新增「社团活动」入口', /goSocietyActivities/.test(activityPageTs) && /society-entry/.test(activityPageWxml) && /我的活动/.test(activityPageWxml) && /activity-arrivals/.test(activityPageWxml));
check('活动发布页支持可选所属社团（可选不关联社团）', /getSocietyList/.test(publishTs) && /pickSociety/.test(publishTs) && /societyId: this\.data\.societyId/.test(publishTs) && /所属社团（可选）/.test(publishWxml));
check('P1 活动发布页多圈切换：社团列表按 communityId 重拉 + 切换时重置已选社团 + 编辑态社团名单独回显', /async loadSocieties\(communityId: string\)/.test(publishTs) && /communityId: communityId \|\| undefined/.test(publishTs) && /async pickCommunity\(e: WechatMiniprogram\.PickerChange\)/.test(publishTs) && /societyId: '',\s*\n\s*societyName: '',/.test(publishTs) && /await this\.loadSocieties\(picked\?\.id \?\? ''\)/.test(publishTs) && /echoSocietyName/.test(publishTs) && /getSocietyDetail/.test(publishTs));
check('P1 社团主页匿名帖前端兼容（authorId=null 显示匿名）', /p\.authorId === null/.test(homepageTs) && /authorId: string \| null/.test(societyFront));
check('P24-05 登录完整化：scene/code 解析（含纯登录码）+ 原设备登录态提示 + 成功弹窗 + 写入本地会话', /parseLoginCode/.test(loginTs) && /\(\?:code=\)/.test(loginTs) && /getSocietyAdminSession/.test(loginTs) && /setSocietyAdminSession/.test(loginTs) && /本设备已登录社团后台/.test(loginWxml) && /进入后台管理/.test(loginWxml) && /redirectTo\(\{ url: '\/pages\/society\/admin-life\/index' \}\)/.test(loginTs) && /更换登录码/.test(loginWxml));
check('P24-05 adminLife 管理列表页：主题根类 + 成员/帖子数 + 点击进入管理 + 空态登录入口', /getManagedSocieties/.test(adminLifeTs) && /memberCount/.test(adminLifeWxml) && /postCount/.test(adminLifeWxml) && /openSociety/.test(adminLifeWxml) && /goLogin/.test(adminLifeWxml) && /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/.test(adminLifeWxml) && /setSocietyAdminSession/.test(adminLifeTs));
check('P24-05 社团主页管理能力：canManage/登录态读取 + 发帖/流水/更多 + 管理删帖入口', /adminSessionActive/.test(homepageTs) && /canManage: society\.canManage \|\| adminSessionActive/.test(homepageTs) && /getSocietyAdminSession/.test(homepageTs) && /goCreatePost/.test(homepageTs) && /goStream/.test(homepageTs) && /openAdminMore/.test(homepageTs) && /openPostManage/.test(homepageTs) && /deletePost\(id\)/.test(homepageTs) && /管理员模式/.test(homepageWxml) && /社团流水/.test(homepageWxml) && /openPostManage/.test(homepageWxml));
check('P24-05 社团流水页：竖向列表/热门最新/游标分页/主题根类/无新图片', /getSocietyStream/.test(streamTs) && /nextCursor/.test(streamTs) && /onReachBottom/.test(streamTs) && /sortList/.test(streamWxml) && /stream-card/.test(streamWxml) && /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/.test(streamWxml) && !/<image[^>]+\.(png|jpe?g|webp|svg)/i.test(streamWxml));
check('P24-05 post-detail 管理员删评/删帖入口：VO canManage 控制菜单删除 + 作者操作区扩展', /canManage: post\.canManage === true/.test(postDetailTs) && /comment\.authorId === myId \|\| this\.data\.canManage/.test(postDetailTs) && /wx:if="\{\{isAuthor \|\| canManage\}\}"/.test(postDetailWxml) && /canManage\?: boolean/.test(await read('apps/user-miniprogram/services/confession.ts')));
check('P1 smoke 清理：先删从属表再删 users、补 search_histories/user_roles、失败列残留', /searchHistory\.deleteMany/.test(await read('apps/server/scripts/smoke-p11-society.mjs')) && /userRole\.deleteMany/.test(await read('apps/server/scripts/smoke-p11-society.mjs')) && /const failures = \[\]/.test(await read('apps/server/scripts/smoke-p11-society.mjs')) && /清理残留/.test(await read('apps/server/scripts/smoke-p11-society.mjs')));
check('content-search 社团 tab 接入 society 结果（不再 pending）', /key: 'society'[\s\S]*?kind: 'society'/.test(contentSearchTs) && /resultKind === 'society'/.test(contentSearchWxml) && /openSociety/.test(contentSearchTs));
check('新页面使用主题根类（theme-{{theme}} theme-color-{{themeColorName}}）', [indexWxml, searchWxml, leaderboardWxml, homepageWxml, loginWxml, adminLifeWxml, streamWxml, await read('apps/user-miniprogram/pages/society/activity/index.wxml')].every((w) => /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/.test(w)));

console.log(`\n静态断言结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  process.exitCode = 1;
  process.exit(1);
}

if (process.argv.includes('--static')) {
  console.log('（--static：跳过运行时 smoke）');
  process.exit(0);
}

// ===== 运行时端到端（需本地 server 已起，dev mock 模式；DB 默认同 P9） =====
const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
const DB = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/yitong';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
  if (!cond) {
    console.error('  ✗ FAIL:', msg);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log('  ✓', msg);
}
function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    console.error('  ✗ FAIL:', msg, 'expected=', expected, 'actual=', actual);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log('  ✓', msg);
}

async function call(method, urlPath, token, body) {
  const r = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json;
  try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}

async function login(code, nickname) {
  for (let i = 0; i < 5; i += 1) {
    const r = await call('POST', '/auth/wx-login', null, { code, role: 'user', nickname });
    if (r.body?.code === 0) return r.body.data;
    if (r.status === 429) { await sleep(14000); continue; }
    throw new Error(`login: ${JSON.stringify(r.body)}`);
  }
  throw new Error('login fail');
}

let prismaRef = null;
const created = {
  userIds: [],
  societyIds: [],
  postIds: [],
  activityIds: [],
  memberRows: [],
  communityMemberCountBefore: null,
  communityPostCountBefore: null,
};

async function cleanup(prisma) {
  console.log('\n[cleanup] 开始清理测试数据...');
  const uids = created.userIds;
  const inEmpty = (ids) => (ids.length ? ids : ['__none__']);
  const failures = [];
  const del = async (label, fn) => {
    try {
      const r = await fn();
      console.log(`  ${label} deleteMany: ${r.count}`);
      return r;
    } catch (e) {
      failures.push(`delete ${label}: ${e.message}`);
      console.log(`  ${label} deleteMany 失败: ${e.message}`);
      return { count: 0 };
    }
  };

  // 1) 活动从属表 → 活动
  await del('activity_reminders', () => prisma.activityReminder.deleteMany({ where: { activityId: { in: inEmpty(created.activityIds) } } }));
  await del('activity_interests', () => prisma.activityInterest.deleteMany({ where: { activityId: { in: inEmpty(created.activityIds) } } }));
  await del('activity_enrollments', () => prisma.activityEnrollment.deleteMany({ where: { activityId: { in: inEmpty(created.activityIds) } } }));
  await del('activity_admins', () => prisma.activityAdmin.deleteMany({ where: { activityId: { in: inEmpty(created.activityIds) } } }));
  await del('activities', () => prisma.activity.deleteMany({ where: { id: { in: inEmpty(created.activityIds) } } }));
  // 2) 社团从属表 → 社团（先删 society_posts 再删 posts，避免 FK 阻塞）
  await del('society_posts', () => prisma.societyPost.deleteMany({ where: { societyId: { in: inEmpty(created.societyIds) } } }));
  await del('society_members', () => prisma.societyMember.deleteMany({ where: { societyId: { in: inEmpty(created.societyIds) } } }));
  await del('societies', () => prisma.society.deleteMany({ where: { id: { in: inEmpty(created.societyIds) } } }));
  // 3) 帖子/用户从属表 → 帖子 → 用户（全部先于 users 删除，防 FK 阻塞）
  await del('notifications', () => prisma.notification.deleteMany({ where: { userId: { in: uids } } }));
  await del('comment_likes', () => prisma.commentLike.deleteMany({ where: { userId: { in: uids } } }));
  await del('post_likes', () => prisma.postLike.deleteMany({ where: { postId: { in: inEmpty(created.postIds) } } }));
  await del('comments', () => prisma.comment.deleteMany({ where: { postId: { in: inEmpty(created.postIds) } } }));
  await del('post_vote_records', () => prisma.postVoteRecord.deleteMany({ where: { postId: { in: inEmpty(created.postIds) } } }));
  await del('post_votes', () => prisma.postVote.deleteMany({ where: { postId: { in: inEmpty(created.postIds) } } }));
  await del('post_rewards', () => prisma.postReward.deleteMany({ where: { postId: { in: inEmpty(created.postIds) } } }));
  await del('favorites', () => prisma.favorite.deleteMany({ where: { userId: { in: uids } } }));
  await del('search_histories', () => prisma.searchHistory.deleteMany({ where: { userId: { in: uids } } }));
  await del('point_ledgers', () => prisma.pointLedger.deleteMany({ where: { userId: { in: uids } } }));
  await del('point_accounts', () => prisma.pointAccount.deleteMany({ where: { userId: { in: uids } } }));
  await del('point_checkins', () => prisma.pointCheckin.deleteMany({ where: { userId: { in: uids } } }));
  await del('point_post_views', () => prisma.pointPostView.deleteMany({ where: { userId: { in: uids } } }));
  await del('community_members_test', async () => {
    let count = 0;
    for (const row of created.memberRows) {
      if (row.prevRole) {
        const r = await prisma.communityMember.updateMany({ where: { id: row.id }, data: { role: row.prevRole } });
        count += r.count;
      } else {
        const r = await prisma.communityMember.deleteMany({ where: { id: row.id } });
        count += r.count;
      }
    }
    return { count };
  });
  await del('community_members', () => prisma.communityMember.deleteMany({ where: { userId: { in: uids } } }));
  await del('posts', () => prisma.post.deleteMany({ where: { id: { in: inEmpty(created.postIds) } } }));
  // 4) 恢复圈子计数 + 用户从属角色表 → 用户
  if (created.communityMemberCountBefore !== null) {
    const data = { memberCount: created.communityMemberCountBefore };
    if (created.communityPostCountBefore !== null) data.postCount = created.communityPostCountBefore;
    await del('community_count_restore', async () => {
      const r = await prisma.community.updateMany({ where: { id: 'cm_default' }, data });
      return { count: r.count };
    });
  }
  await del('user_roles', () => prisma.userRole.deleteMany({ where: { userId: { in: uids } } }));
  await del('users', () => prisma.user.deleteMany({ where: { id: { in: uids } } }));

  // 5) 残留自验证（逐表列出）
  const residualChecks = [
    ['societies', () => prisma.society.count({ where: { id: { in: inEmpty(created.societyIds) } } })],
    ['society_members', () => prisma.societyMember.count({ where: { societyId: { in: inEmpty(created.societyIds) } } })],
    ['society_posts', () => prisma.societyPost.count({ where: { societyId: { in: inEmpty(created.societyIds) } } })],
    ['activities', () => prisma.activity.count({ where: { id: { in: inEmpty(created.activityIds) } } })],
    ['posts', () => prisma.post.count({ where: { id: { in: inEmpty(created.postIds) } } })],
    ['community_members', () => prisma.communityMember.count({ where: { userId: { in: uids } } })],
    ['search_histories', () => prisma.searchHistory.count({ where: { userId: { in: uids } } })],
    ['user_roles', () => prisma.userRole.count({ where: { userId: { in: uids } } })],
    ['point_accounts', () => prisma.pointAccount.count({ where: { userId: { in: uids } } })],
    ['point_ledgers', () => prisma.pointLedger.count({ where: { userId: { in: uids } } })],
    ['users', () => prisma.user.count({ where: { id: { in: uids } } })],
  ];
  const residues = [];
  for (const [label, fn] of residualChecks) {
    try {
      const count = await fn();
      if (count > 0) residues.push(`${label}=${count}`);
    } catch (e) {
      failures.push(`verify ${label}: ${e.message}`);
    }
  }
  if (residues.length > 0) {
    console.error(`  ✗ 清理残留: ${residues.join(', ')}`);
  }
  if (failures.length > 0) {
    console.error(`  ✗ 清理失败项:\n    - ${failures.join('\n    - ')}`);
  }
  if (residues.length > 0 || failures.length > 0) {
    throw new Error(`清理未完成：${[...residues, ...failures].join('; ')}`);
  }
  console.log('[cleanup] 清理完成并自验证通过（全部目标表 0 残留）');
}

(async () => {
  console.log('[p11-society smoke] base =', BASE);
  const sfx = `p11s${Date.now().toString(36)}${Math.random().toString(36).slice(-3)}`;
  const codeA = `P11A${sfx}`.slice(0, 8) + sfx;
  const codeB = `P11B${sfx}`.slice(0, 8) + sfx;
  const codeC = `P11C${sfx}`.slice(0, 8) + sfx;
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: DB } } });
  prismaRef = prisma;

  try {
    const A = await login(codeA, `P11A_${sfx}`);
    const B = await login(codeB, `P11B_${sfx}`);
    const C = await login(codeC, `P11C_${sfx}`);
    created.userIds.push(A.user.id, B.user.id, C.user.id);
    const uidA = A.user.id;
    const uidB = B.user.id;
    const uidC = C.user.id;
    assert(uidA !== uidB && uidB !== uidC && uidA !== uidC, '三个用户可区分');

    created.communityMemberCountBefore = (
      await prisma.community.findUnique({ where: { id: 'cm_default' }, select: { memberCount: true, postCount: true } })
    )?.memberCount ?? 0;
    created.communityPostCountBefore = (
      await prisma.community.findUnique({ where: { id: 'cm_default' }, select: { postCount: true } })
    )?.postCount ?? 0;
    const join = async (token, label) => {
      const r = await call('POST', '/community/cm_default/join', token, {});
      assert(r.body?.code === 0 || r.body?.code === 80012, `${label} 加入 cm_default`);
    };
    await join(A.accessToken, 'A');
    await join(B.accessToken, 'B');
    await join(C.accessToken, 'C');

    // 使 A 成为 cm_default 圈子管理员（社团 CRUD / 发布活动权限）
    const existingAdmin = await prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId: 'cm_default', userId: uidA } },
      select: { id: true, role: true },
    });
    const beforeRole = existingAdmin?.role ?? null;
    await prisma.communityMember.update({
      where: { communityId_userId: { communityId: 'cm_default', userId: uidA } },
      data: { role: 'ADMIN' },
    });
    if (existingAdmin) {
      if (beforeRole !== 'ADMIN') created.memberRows.push({ id: existingAdmin.id, prevRole: beforeRole });
    } else {
      const row = await prisma.communityMember.create({ data: { communityId: 'cm_default', userId: uidA, role: 'ADMIN' } });
      created.memberRows.push({ id: row.id, prevRole: null });
    }

    // ===== 社团 CRUD =====
    const loginCode = `code_${sfx}`;
    const createRes = await call('POST', '/societies', A.accessToken, {
      name: `P11 测试社团 ${sfx}`,
      logo: 'https://example.com/logo.png',
      slogan: '测试社团口号',
      intro: '测试社团介绍',
      category: '兴趣',
      popularity: 10,
      loginCode,
      communityId: 'cm_default',
    });
    assertEq(createRes.body?.code, 0, 'POST /societies 创建社团');
    const societyId = createRes.body.data.id;
    created.societyIds.push(societyId);
    assertEq(createRes.body.data.loginCode, loginCode, '管理员可回显 loginCode');
    assertEq(createRes.body.data.level, -1, '创建者未关注 level=-1');

    const negCreate = await call('POST', '/societies', B.accessToken, { name: 'x', logo: 'x', communityId: 'cm_default' });
    assertEq(negCreate.body?.code, 71004, '非管理员创建社团 71004');

    const detailRes = await call('GET', `/societies/${societyId}`, A.accessToken);
    assertEq(detailRes.body?.code, 0, 'GET /societies/:id');
    assertEq(detailRes.body.data.canManage, true, 'A canManage=true');

    const updRes = await call('PUT', `/societies/${societyId}`, A.accessToken, { popularity: 30, slogan: '更新后的口号' });
    assertEq(updRes.body?.code, 0, 'PUT /societies/:id');
    assertEq(updRes.body.data.popularity, 30, '更新 popularity=30');

    const listRes = await call('GET', `/societies?keyword=${encodeURIComponent('P11 测试社团')}`, B.accessToken);
    assert(listRes.body.data.list.some((s) => s.id === societyId), '列表关键词搜索命中社团');
    assert(listRes.body.data.list.every((s) => s.loginCode === null), '非管理员列表不泄露 loginCode');

    const tagsRes = await call('GET', '/societies/tags', B.accessToken);
    assert(tagsRes.body.data.list.some((t) => t.id === '兴趣'), 'tags 含分类「兴趣」');

    const leaderRes = await call('GET', '/societies/leaderboard?type=hot&limit=100', B.accessToken);
    const leaderItem = leaderRes.body.data.list.find((s) => s.id === societyId);
    assert(!!leaderItem && leaderItem.score === 30, '人气榜 score 取 popularity=30');

    const randomRes = await call('GET', '/societies/random?limit=3', B.accessToken);
    assertEq(randomRes.body?.code, 0, 'GET /societies/random');

    // ===== 关注 / 取消关注 =====
    const trackRes = await call('POST', `/societies/${societyId}/track`, B.accessToken, { op: 'track', level: 1 });
    assertEq(trackRes.body?.code, 0, 'B 关注社团');
    assertEq(trackRes.body.data.followerCount, 1, '关注后 followerCount=1');
    const trackedRes = await call('GET', '/societies/tracked', B.accessToken);
    assert(trackedRes.body.data.list.some((s) => s.id === societyId && s.level === 1), 'B 关注列表含该社团 level=1');
    const boardTrackRes = await call('GET', '/societies/leaderboard?type=track&limit=100', B.accessToken);
    assert(boardTrackRes.body.data.list.find((s) => s.id === societyId)?.score === 1, '关注榜 score=followerCount=1');
    const untrackRes = await call('POST', `/societies/${societyId}/track`, B.accessToken, { op: 'untrack' });
    assertEq(untrackRes.body.data.followerCount, 0, '取消关注后 followerCount=0');
    assertEq(untrackRes.body.data.level, -1, '取消关注 level=-1');

    // ===== 社团登录 =====
    const loginDenied = await call('POST', `/societies/${societyId}/login`, B.accessToken, { code: 'wrong' });
    assertEq(loginDenied.body?.code, 71003, '错误登录码 71003');
    const loginListCode = await call('GET', `/societies/login-list?code=${encodeURIComponent(loginCode)}`, B.accessToken);
    assert(loginListCode.body.data.list.some((s) => s.id === societyId), 'login-list?code 命中社团');
    const loginOk = await call('POST', `/societies/${societyId}/login`, B.accessToken, { code: loginCode });
    assertEq(loginOk.body?.code, 0, '正确登录码登录社团后台');
    assertEq(loginOk.body.data.role, 'ADMIN', '登录返回 role=ADMIN');
    const loginListB = await call('GET', '/societies/login-list', B.accessToken);
    assert(loginListB.body.data.list.some((s) => s.id === societyId), '登录后 login-list 含该社团');
    assertEq(loginOk.body.data.society.followerCount, 1, '登录成为管理员计入关注数 1');

    // ===== P1 登录限流：第 6 次返回 71007（HTTP 403，不被全局过滤器改写 90001） =====
    for (let i = 0; i < 5; i += 1) {
      const bad = await call('POST', `/societies/${societyId}/login`, B.accessToken, { code: 'wrong_again' });
      assertEq(bad.body?.code, 71003, `B 第 ${i + 1} 次错码 71003`);
    }
    const lockedLogin = await call('POST', `/societies/${societyId}/login`, B.accessToken, { code: loginCode });
    assertEq(lockedLogin.body?.code, 71007, '登录第 6 次被锁定返回 71007');
    assertEq(lockedLogin.status, 403, '登录限流 HTTP 403（非 429）');
    const badCode = `nope_${sfx}`;
    for (let i = 0; i < 5; i += 1) {
      const badList = await call('GET', `/societies/login-list?code=${encodeURIComponent(badCode)}`, B.accessToken);
      assertEq(badList.body?.code, 0, `login-list 第 ${i + 1} 次空结果`);
      assertEq(badList.body.data.list.length, 0, `login-list 第 ${i + 1} 次列表为空`);
    }
    const lockedList = await call('GET', `/societies/login-list?code=${encodeURIComponent(badCode)}`, B.accessToken);
    assertEq(lockedList.body?.code, 71007, 'login-list 第 6 次被锁定返回 71007');
    assertEq(lockedList.status, 403, 'login-list 限流 HTTP 403（非 429）');

    // ===== 社团帖子（帖子/相册、热门/最新） =====
    const circles = await call('GET', '/circles', A.accessToken);
    assertEq(circles.body?.code, 0, 'GET /circles');
    const circleId = circles.body.data[0].id;
    const postRes = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
      content: `P11 社团帖子 ${sfx}`,
      images: ['https://example.com/p1.jpg'],
      boardId: 'bd_tg_qushi',
      societyId,
    });
    assertEq(postRes.body?.code, 0, '带 societyId 发帖');
    const postId = postRes.body.data.id;
    created.postIds.push(postId);

    const photoRes = await call('GET', `/societies/${societyId}/posts?type=photo&sort=time`, B.accessToken);
    assertEq(photoRes.body?.code, 0, 'GET 社团相册流');
    assert(photoRes.body.data.list.some((p) => p.id === postId && p.images.length === 1), '相册流含带图帖子');
    const hotRes = await call('GET', `/societies/${societyId}/posts?type=timeline&sort=hot`, B.accessToken);
    assert(hotRes.body.data.list.some((p) => p.id === postId), '帖子流热门含该帖');
    assertEq(hotRes.body.data.list.find((p) => p.id === postId)?.commentCount, 0, '帖子评论数=0');

    // attachPost：普通帖子关联到社团
    const post2Res = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
      content: `P11 关联帖子 ${sfx}`,
      images: [],
      boardId: 'bd_tg_qushi',
    });
    assertEq(post2Res.body?.code, 0, '创建普通帖子');
    const post2Id = post2Res.body.data.id;
    created.postIds.push(post2Id);
    const attachRes = await call('POST', `/societies/${societyId}/posts`, A.accessToken, { postId: post2Id });
    assertEq(attachRes.body?.code, 0, 'POST /societies/:id/posts 关联已有帖子');
    const timelineRes = await call('GET', `/societies/${societyId}/posts?type=timeline&sort=time&page=1&pageSize=10`, B.accessToken);
    assert(timelineRes.body.data.list.some((p) => p.id === post2Id), '帖子流最新含关联帖子');
    assertEq(timelineRes.body.data.total, 2, '社团帖子 total=2');

    // ===== P24-05 社团运营后台与流水 =====
    const managedRes = await call('GET', '/societies/managed', B.accessToken);
    assertEq(managedRes.body?.code, 0, 'GET /societies/managed');
    const managedItem = managedRes.body.data.list.find((s) => s.id === societyId);
    assert(!!managedItem, '管理列表含 B 管理的社团');
    assertEq(managedItem.memberCount, 1, '管理列表 memberCount=1（B 为 ADMIN 成员）');
    assertEq(managedItem.postCount, 2, '管理列表 postCount=2');
    const managedOther = await call('GET', '/societies/managed', C.accessToken);
    assertEq(managedOther.body?.code, 0, 'C GET /societies/managed');
    assert(!managedOther.body.data.list.some((s) => s.id === societyId), '非管理员 C 管理列表不含该社团');

    const detailB = await call('GET', `/societies/${societyId}`, B.accessToken);
    assertEq(detailB.body.data.canManage, true, '社团后台 ADMIN 详情 canManage=true');
    const detailC = await call('GET', `/societies/${societyId}`, C.accessToken);
    assertEq(detailC.body.data.canManage, false, '普通用户详情 canManage=false');

    const streamHot = await call('GET', `/societies/${societyId}/stream?sort=hot&limit=1`, C.accessToken);
    assertEq(streamHot.body?.code, 0, 'GET /societies/:id/stream');
    assertEq(streamHot.body.data.list.length, 1, '流水 limit=1 返回 1 条');
    assertEq(streamHot.body.data.hasMore, true, '流水 hasMore=true');
    assert(typeof streamHot.body.data.nextCursor === 'string', '流水 nextCursor 为游标字符串');
    const streamRest = await call(
      'GET',
      `/societies/${societyId}/stream?sort=hot&limit=10&cursor=${encodeURIComponent(streamHot.body.data.nextCursor)}`,
      C.accessToken,
    );
    assertEq(streamRest.body?.code, 0, '流水游标翻页');
    assert(streamRest.body.data.list.length >= 1, '流水游标翻页有数据');
    assert(
      [...streamHot.body.data.list, ...streamRest.body.data.list].some((p) => p.id === postId),
      '流水包含社团帖子',
    );
    const streamTime = await call('GET', `/societies/${societyId}/stream?sort=time&limit=10`, C.accessToken);
    assertEq(streamTime.body?.code, 0, '流水 sort=time');
    assertEq(streamTime.body.data.list[0]?.id, post2Id, '流水最新排序首条为 post2');

    // 管理员删评：A（帖子作者）发评论 → C 越权删 10003 → B（社团 ADMIN）可删
    const commentRes = await call('POST', `/posts/${postId}/comments`, A.accessToken, {
      content: `P11 管理员删评测试 ${sfx}`,
    });
    assertEq(commentRes.body?.code, 0, 'A 创建评论');
    const commentId = commentRes.body.data.id;
    const detailWithComment = await call('GET', `/posts/${postId}`, B.accessToken);
    assertEq(detailWithComment.body?.code, 0, 'B 读取帖子详情');
    assertEq(detailWithComment.body.data.canManage, true, '社团 ADMIN 帖子详情 canManage=true');
    const detailCommentC = await call('GET', `/posts/${postId}`, C.accessToken);
    assertEq(detailCommentC.body.data.canManage, false, '普通用户帖子详情 canManage=false');
    const deniedDel = await call('DELETE', `/comments/${commentId}`, C.accessToken);
    assertEq(deniedDel.body?.code, 10003, '非作者非管理员删评 10003');
    const adminDel = await call('DELETE', `/comments/${commentId}`, B.accessToken);
    assertEq(adminDel.body?.code, 0, '社团 ADMIN 删除他人评论');
    assertEq(adminDel.body.data.deleted, true, '管理员删评返回 deleted=true');
    const commentAfter = await prisma.comment.findUnique({ where: { id: commentId }, select: { deletedAt: true } });
    assert(!!commentAfter?.deletedAt, '评论已软删（deletedAt 非空）');

    // ===== P0 匿名帖：禁止挂社团；匿名帖列表响应不得泄露作者 =====
    const anonWithSociety = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
      content: `P11 匿名挂社团 ${sfx}`,
      images: [],
      boardId: 'bd_tg_qushi',
      isAnonymous: true,
      societyId,
    });
    assertEq(anonWithSociety.body?.code, 20003, '匿名帖带 societyId 发帖返回 20003');
    const anonPostRes = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
      content: `P11 匿名帖 ${sfx}`,
      images: [],
      boardId: 'bd_tg_qushi',
      isAnonymous: true,
    });
    assertEq(anonPostRes.body?.code, 0, '创建匿名帖');
    const anonPostId = anonPostRes.body.data.id;
    created.postIds.push(anonPostId);
    const anonAttach = await call('POST', `/societies/${societyId}/posts`, A.accessToken, { postId: anonPostId });
    assertEq(anonAttach.body?.code, 71006, 'attachPost 匿名帖 71006');

    // ===== 活动挂社团 + 社团活动查询 =====
    const actRes = await call('POST', '/activities', A.accessToken, {
      title: `P11 社团活动 ${sfx}`,
      coverImage: 'https://example.com/act.jpg',
      description: '社团活动说明',
      format: 'OFFLINE',
      location: '温州大学',
      joinMode: 'DIRECT',
      societyId,
      communityId: 'cm_default',
      publish: true,
    });
    assertEq(actRes.body?.code, 0, '创建挂社团活动');
    const activityId = actRes.body.data.id;
    created.activityIds.push(activityId);
    assertEq(actRes.body.data.societyId, societyId, '活动 detail 返回 societyId');

    const badAct = await call('POST', '/activities', A.accessToken, {
      title: 'bad',
      coverImage: 'https://example.com/act.jpg',
      description: 'bad',
      format: 'OFFLINE',
      location: 'x',
      joinMode: 'DIRECT',
      societyId: 'nonexistent_society',
      communityId: 'cm_default',
    });
    assertEq(badAct.body?.code, 70022, '活动挂不存在社团 70022');

    const socActs = await call('GET', `/societies/${societyId}/activities`, B.accessToken);
    assertEq(socActs.body?.code, 0, 'GET /societies/:id/activities');
    assert(socActs.body.data.list.some((a) => a.id === activityId && a.societyName), '社团活动列表含该活动与社团名');
    const feed = await call('GET', `/societies/activity-feed?societyId=${societyId}`, B.accessToken);
    assert(feed.body.data.list.some((a) => a.id === activityId), 'activity-feed 按社团筛选命中');
    const actList = await call('GET', `/activities?societyId=${societyId}`, B.accessToken);
    assert(actList.body.data.list.some((a) => a.id === activityId), '/activities?societyId 筛选命中');

    // 搜索聚合 society
    const agg = await call('GET', `/search/result?q=${encodeURIComponent('P11 测试社团')}&type=society&range=local`, B.accessToken);
    assertEq(agg.body?.code, 0, 'GET /search/result type=society');
    assert(agg.body.data.list.some((s) => s.id === societyId), '搜索聚合 society 命中该社团');

    // ===== 停用社团（Delete） =====
    const delRes = await call('DELETE', `/societies/${societyId}`, A.accessToken);
    assertEq(delRes.body?.code, 0, 'DELETE /societies/:id 停用社团');
    const detailAfter = await call('GET', `/societies/${societyId}`, B.accessToken);
    assertEq(detailAfter.body?.code, 71001, '停用后普通用户不可见 71001');

    console.log('\n[p11-society smoke] ALL PASSED');
  } finally {
    await cleanup(prisma);
    await prisma.$disconnect();
  }
})().catch(async (e) => {
  console.error('\n[p11-society smoke] STOPPED:', e.message);
  if (prismaRef) {
    try {
      await cleanup(prismaRef);
    } catch (ce) { console.error('[cleanup] 清理异常:', ce.message); }
    try { await prismaRef.$disconnect(); } catch {}
  }
  process.exit(1);
});
