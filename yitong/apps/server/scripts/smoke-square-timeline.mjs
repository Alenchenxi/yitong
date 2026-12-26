/* eslint-disable no-console */
/**
 * P0-29 广场时间线 + Banner 三类跳转 + 版块页帖子列表静态契约 smoke（feat/square-timeline）。
 *
 * 覆盖（纯静态断言，不起 server、不碰库）：
 *   - schema/迁移：BannerTargetType enum（PAGE/MINI_PROGRAM/H5）、Banner.targetType 默认 PAGE、
 *     Banner.appId 可空列、迁移 DDL（migrate diff 生成，migrate deploy 应用，无数据回填）
 *   - 用户侧 Banner 下发：community.types BannerVo 含 targetType/appId；community.service listBanners 透出
 *   - 管理端 Banner：createBanner/updateBanner 接受 targetType/appId、归一校验（非法值/小程序缺 appId 40025）、
 *     admin.controller body 类型透传
 *   - 广场时间线：GET /square/feed 加 group 参数（tougao/qiuzhu/zhaopin/xianzhi）；
 *     zhaopin 复用 JobService.listPosts（兼职列表可见性口径）；投稿/求助/闲置查 boardId 落 bg_<group>
 *     分区已启用版块（含子版块）的表白墙 Post；FeedItemVo 增加 job_post kind
 *   - 前端广场页：分区筛选 chips（filter-item/switchGroup）、banner 点击按 targetType 分发
 *     （PAGE 站内 switchTab/navigateTo；MINI_PROGRAM wx.navigateToMiniProgram 失败 toast；H5 webview 页带编码 url）、
 *     内部 5 tab 移除（表白墙/树洞/兼职/活动完整页保留宫格入口）
 *   - webview H5 承载页：app.json 注册、web-view 渲染传入 url（decode）、无 url 空态
 *   - 版块页帖子列表：GET /board/:id/posts（游标分页、APPROVED+PUBLIC+未删除、当前圈 communityId、
 *     含子版块聚合、禁用版块 40021）、版块页 post-card 帖子流 + 下拉刷新 + 触底分页 + 空态
 *   - 管理端 ops 面板 Banner 表单：targetType picker + appId 输入（仅小程序类型显示）+ 列表类型标签
 *
 * 用法：node apps/server/scripts/smoke-square-timeline.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const miniRoot = path.resolve(here, '../../user-miniprogram');

const [
  schemaPrisma,
  migrationSql,
  communityTypesTs,
  communityServiceTs,
  adminServiceTs,
  adminControllerTs,
  squareDtoTs,
  squareTypesTs,
  squareServiceTs,
  squareModuleTs,
  boardDtoTs,
  boardTypesTs,
  boardServiceTs,
  boardControllerTs,
  appJson,
  squareWxml,
  squareWxss,
  squareTs,
  squareServiceFrontTs,
  boardServiceFrontTs,
  communityServiceFrontTs,
  adminServiceFrontTs,
  opsPanelTs,
  opsPanelWxml,
  webviewWxml,
  webviewTs,
  webviewJson,
  boardWxml,
  boardTs,
  boardJson,
  boardWxss,
] = await Promise.all([
  readFile(path.join(serverRoot, 'prisma/schema.prisma'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/migrations/20261217230000_banner_target_type/migration.sql'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/community/community.types.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/community/community.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/admin/admin.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/admin/admin.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/square/dto.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/square/types.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/square/square.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/square/square.module.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/board/dto.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/board/types.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/board/board.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/board/board.controller.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'app.json'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/square.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/board.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/community.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/admin.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'components/admin-panels/ops/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'components/admin-panels/ops/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/common/webview/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/common/webview/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/common/webview/index.json'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/board/board/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/board/board/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/board/board/index.json'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/board/board/index.wxss'), 'utf8'),
]);

const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);

const checks = [
  // ===== schema / 迁移（Banner 三类跳转） =====
  ['schema：BannerTargetType enum（每行一个值 PAGE/MINI_PROGRAM/H5）', /enum BannerTargetType \{\s*\n\s*PAGE\s*\n\s*MINI_PROGRAM\s*\n\s*H5\s*\n\}/.test(schemaPrisma)],
  ['schema：Banner.targetType 默认 PAGE', /targetType\s+BannerTargetType\s+@default\(PAGE\)\s+@map\("target_type"\)/.test(schemaPrisma)],
  ['schema：Banner.appId 可空（仅 MINI_PROGRAM 用）', /appId\s+String\?\s+@map\("app_id"\)/.test(schemaPrisma)],
  ['迁移：BannerTargetType enum + banners 加 target_type/app_id', migrationSql.includes('CREATE TYPE "BannerTargetType" AS ENUM (\'PAGE\', \'MINI_PROGRAM\', \'H5\')') && migrationSql.includes('ADD COLUMN     "target_type" "BannerTargetType" NOT NULL DEFAULT \'PAGE\'') && migrationSql.includes('ADD COLUMN     "app_id" TEXT')],
  ['迁移：存量行落默认 PAGE（无数据回填语句）', migrationSql.includes("NOT NULL DEFAULT 'PAGE'") && !migrationSql.includes('UPDATE "banners"')],

  // ===== 用户侧 Banner 下发 =====
  ['BannerVo：透出 targetType/appId（服务端）', communityTypesTs.includes("targetType: 'PAGE' | 'MINI_PROGRAM' | 'H5'") && communityTypesTs.includes('appId: string | null')],
  ['listBanners：映射 targetType/appId', /targetType: b\.targetType/.test(communityServiceTs) && /appId: b\.appId/.test(communityServiceTs)],

  // ===== 管理端 Banner（targetType + appId） =====
  ['admin.service：createBanner 接受 targetType/appId 并归一', adminServiceTs.includes('normalizeBannerTargetType') && adminServiceTs.includes('normalizeBannerAppId')],
  ['admin.service：非法跳转类型 40025', adminServiceTs.includes("40025, 'Banner 跳转类型非法'")],
  ['admin.service：MINI_PROGRAM 必须带 appId（40025）', adminServiceTs.includes("40025, '小程序跳转必须填写 appId'")],
  ['admin.service：PAGE/H5 落库 appId 一律 null（返工定稿，防旧 appId 残留）', /if \(targetType !== BannerTargetType\.MINI_PROGRAM\) return null;/.test(adminServiceTs)],
  ['admin.service：createBanner 落库 targetType/appId', /data: \{\s*\n\s*title: dto\.title,\s*\n\s*imageUrl: dto\.imageUrl,\s*\n\s*linkUrl: dto\.linkUrl \?\? null,\s*\n\s*targetType,\s*\n\s*appId,/.test(adminServiceTs)],
  ['admin.service：updateBanner 支持改 targetType/appId（PAGE/H5 清空；MINI_PROGRAM 传入优先缺省用现值）', adminServiceTs.includes('dto.targetType !== undefined || dto.appId !== undefined') && /data\.targetType = targetType/.test(adminServiceTs) && /data\.appId = this\.normalizeBannerAppId/.test(adminServiceTs) && /const appIdSource = dto\.appId !== undefined \? dto\.appId : existing\.appId;/.test(adminServiceTs)],
  ['admin.controller：create/update body 含 targetType/appId', adminControllerTs.includes('targetType?: string; appId?: string | null') && adminControllerTs.includes('targetType: string; appId: string | null')],

  // ===== 广场时间线（GET /square/feed group 参数） =====
  ['square dto：group 白名单（tougao/qiuzhu/zhaopin/xianzhi）', squareDtoTs.includes("@IsIn(['tougao', 'qiuzhu', 'zhaopin', 'xianzhi'])") && squareDtoTs.includes('group?: SquareFeedGroup')],
  ['square types：FeedItemVo 增加 job_post kind', squareTypesTs.includes("{ kind: 'job_post'; data: JobPostVo }")],
  ['square.service：feed 分流 group（feedByGroup）', squareServiceTs.includes('if (q.group) return this.feedByGroup(uid, q);') && squareServiceTs.includes('private async feedByGroup(')],
  ['square.module：导入 JobModule（zhaopin 复用兼职列表）', squareModuleTs.includes('JobModule')],
  ['square.service：zhaopin 复用 JobService.listPosts', /this\.job\.listPosts\(uid, \{ cursor: q\.cursor, limit, communityId: q\.communityId \}\)/.test(squareServiceTs)],
  ['square.service：投稿/求助/闲置映射种子分区 bg_<group>', squareServiceTs.includes('const groupId = `bg_${q.group}`') || squareServiceTs.includes('`bg_${q.group}`')],
  ['square.service：分区帖子过滤（APPROVED+PUBLIC+未删除+启用版块+圈子可见性）', /board: \{ groupId, status: BoardStatus\.ENABLED \}/.test(squareServiceTs) && /postVisibilityFilter\(communityId\)/.test(squareServiceTs)],
  ['square.service：分区帖按 updatedAt desc 游标分页（limit+1 判 hasMore）', /orderBy: \[\{ updatedAt: 'desc' \}, \{ id: 'desc' \}\]/.test(squareServiceTs) && /take: limit \+ 1/.test(squareServiceTs)],
  ['square.service：分区不存在/停用返回空页', /if \(!group\) return \{ list: \[\], nextCursor: null, hasMore: false \};/.test(squareServiceTs)],

  // ===== 前端：广场分区 chips + banner 分发 =====
  ['app.json 注册 H5 承载页 pages/common/webview', appRoutes.has('pages/common/webview/index')],
  ['广场：P17 话题切换入口 + 全屏弹层（tag-trigger / tag-overlay）', squareWxml.includes('class="tag-trigger"') && squareWxml.includes('bindtap="openTags"') && squareWxml.includes('class="tag-overlay"') && squareWxml.includes('wx:for="{{tagClassifyList}}"')],
  ['广场：话题子标签面板（tag-sub-panel + subTagList）', squareWxml.includes('class="tag-sub-panel"') && squareWxml.includes('wx:for="{{subTagList}}"')],
  ['广场：内部 5 tab 移除（switchTab/main-tab 不再使用）', !squareWxml.includes('main-tab') && !squareTs.includes('switchTab(e: WechatMiniprogram.TouchEvent)') && !squareTs.includes("activeTab: 'dynamic'")],
  ['广场：表白墙/树洞/兼职/活动/版块/热榜/家教宫格入口保留（P0-33 起 6 项 + 家教第 7 项）', squareWxml.includes('pages/confession/index') && squareWxml.includes('pages/treehole/index') && squareWxml.includes('pages/job/index') && squareWxml.includes('pages/activity/index') && squareWxml.includes('pages/board/classify/index') && squareWxml.includes('pages/hot/index') && (squareWxml.match(/class="quick-item"/g) ?? []).length === 7],
  ['广场：家教入口第 7 项（glyph 图标 + 始终显示 + bindtap=goTutorMiniProgram）', (() => { const m = /<view class="quick-item"[^>]*bindtap="goTutorMiniProgram"[\s\S]*?<\/view>\s*<\/view>/.exec(squareWxml); return !!m && m[0].includes('quick-icon-tutor') && m[0].includes('<text class="quick-text">家教</text>') && !m[0].includes('wx:if') && !m[0].includes('data-path'); })()],
  ['广场：家教入口 AppID 常量 + 外部小程序跳转 handler（节流/loading/取消静默/不传 path）', squareTs.includes("const TUTOR_MINI_PROGRAM_APPID = 'wx360d1d10e789017a';") && squareTs.includes('goTutorMiniProgram()') && /wx\.navigateToMiniProgram\(\{[\s\S]*?appId: TUTOR_MINI_PROGRAM_APPID,[\s\S]*?\}\)/.test(squareTs) && squareTs.includes('_tutorTapAt') && /complete: \(\) => wx\.hideLoading\(\)/.test(squareTs) && squareTs.includes("if (msg.indexOf('cancel') === -1)") && (() => { const m = /goTutorMiniProgram\(\) \{[\s\S]*?\n  \},/.exec(squareTs); return !!m && !m[0].includes('path:'); })()],
  ['广场：banner 点击绑定 onBannerTap', /data-banner="\{\{item\}\}"[\s\S]*?bindtap="onBannerTap"/.test(squareWxml)],
  ['广场：banner 三类分发（navigateToMiniProgram / webview 编码 url）', squareTs.includes('wx.navigateToMiniProgram(') && squareTs.includes('encodeURIComponent(linkUrl)') && squareTs.includes('/pages/common/webview/index?url=')],
  ['广场：PAGE 类型 tab 页 switchTab（剥 query 比对 pagePath）/ 普通页 navigateTo', squareTs.includes('wx.switchTab({ url: pagePath })') && squareTs.includes('wx.navigateTo({ url: linkUrl })') && squareTs.includes("indexOf('?')") && squareTs.includes("'链接格式不正确'")],
  ['广场：小程序跳转失败 toast + H5 链接格式校验', squareTs.includes("'小程序跳转失败'") && squareTs.includes("'链接格式不正确'")],
  ['广场：匿名/兼职开关回调保留（updateAnonymousContentVisibility/updateJobModuleVisibility）', squareTs.includes('updateAnonymousContentVisibility') && squareTs.includes('updateJobModuleVisibility') && squareTs.includes('bindAnonymousContentVisibility') && squareTs.includes('bindJobModuleVisibility')],
  ['广场：兼职关闭时话题标签去掉招聘分区并过滤岗位卡', squareTs.includes("tag.id !== 'bg_zhaopin'") && squareTs.includes("item.kind !== 'job_post'")],
  ['广场：匿名关闭时前端过滤树洞匿名卡与表白墙匿名帖', squareTs.includes("item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous)")],
  ['广场：下拉刷新/触底分页保留', squareTs.includes('onPullDownRefresh()') && squareTs.includes('onReachBottom()') && squareTs.includes('wx.stopPullDownRefresh()')],
  ['广场：自定义 tabbar 同步保留', squareTs.includes('syncCustomTabBar(this, \'/pages/square/index\')')],
  ['广场 wxss：话题选中态主色（--color-theme）', squareWxss.includes('.tag-pill.active') && /var\(--color-theme\)/.test(squareWxss)],
  ['广场 wxss：家教 glyph 沿用品牌黄浅底（无独立频道配色）+ 快捷宫格 flex 自动换行（不固定列数）', squareWxss.includes('.quick-icon-tutor') && /\.quick-icon-tutor \{[^}]*var\(--yt-primary-light\)/.test(squareWxss) && /\.quick-entries \{[^}]*display: flex;[^}]*flex-wrap: wrap;/.test(squareWxss) && /\.quick-item \{[^}]*flex: 0 0 auto;/.test(squareWxss) && !squareWxss.includes('33.333%') && !squareWxss.includes('#FF6B6B')],
  ['前端 services/square：group 参数透传 + job_post 类型', squareServiceFrontTs.includes('group?: SquareFeedGroup') && squareServiceFrontTs.includes('`&group=${group}`') && squareServiceFrontTs.includes("{ kind: 'job_post'; data: JobPostVo }")],
  ['前端 services/community：BannerVo 含 targetType/appId', communityServiceFrontTs.includes("targetType: 'PAGE' | 'MINI_PROGRAM' | 'H5'") && communityServiceFrontTs.includes('appId: string | null')],

  // ===== webview H5 承载页 =====
  ['webview：web-view 渲染传入 url', webviewWxml.includes('<web-view wx:if="{{url}}" src="{{url}}" />')],
  ['webview：url decodeURIComponent + 可选 title 覆盖导航', webviewTs.includes('decodeURIComponent(query.url)') && webviewTs.includes('wx.setNavigationBarTitle')],
  ['webview：无 url 空态（不渲染 web-view）', webviewWxml.includes('webview-empty') && webviewWxml.includes('wx:else')],
  ['webview：默认导航返回（非 custom navigationStyle）', webviewJson.includes('navigationBarTitleText') && !webviewJson.includes('"navigationStyle": "custom"')],

  // ===== 版块页帖子列表（做实 P0-28 占位） =====
  ['board.controller：GET :id/posts 路由', boardControllerTs.includes("@Get(':id/posts')")],
  ['board dto：BoardPostsQueryDto（cursor/limit/communityId）', boardDtoTs.includes('export class BoardPostsQueryDto') && boardDtoTs.includes('cursor?: string') && boardDtoTs.includes('limit?: number = 20')],
  ['board types：BoardPostsResult（PostVo 列表 + 游标）', boardTypesTs.includes('export interface BoardPostsResult') && boardTypesTs.includes('list: PostVo[]')],
  ['board.service：listBoardPosts 口径与计数一致（APPROVED+PUBLIC+未删除+当前圈 communityId）', boardServiceTs.includes('async listBoardPosts(') && /communityId: scope/.test(boardServiceTs) && /boardId: \{ in: boardIds \}/.test(boardServiceTs)],
  ['board.service：含子版块聚合（parentId + ENABLED）', /where: \{ parentId: id, status: BoardStatus\.ENABLED \}/.test(boardServiceTs)],
  ['board.service：禁用版块 40021', boardServiceTs.includes('40021, \'版块不存在\'')],
  ['board.service：sort=hot|latest 排序/游标 + childId + limit clamp 1-50', boardServiceTs.includes("{ updatedAt: 'desc' }, { id: 'desc' }") && boardServiceTs.includes("{ likeCount: 'desc' }, { viewCount: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }") && boardServiceTs.includes('childId') && boardServiceTs.includes('Math.min(50, Math.max(1, q.limit ?? 20))')],
  ['版块页：帖子流 post-card + 点赞分发', /post="\{\{item\}\}" flat="\{\{true\}\}" bind:like="onLike"/.test(boardWxml) && boardTs.includes('toggleLike')],
  ['版块页：下拉刷新 + 触底分页 + 竞态守卫', boardJson.includes('"enablePullDownRefresh": true') && boardTs.includes('onReachBottom()') && boardTs.includes('_postsRequestSeq')],
  ['版块页：帖子空态与失败态区分', boardWxml.includes('list-empty-placeholder') && boardTs.includes('postsFailed')],
  ['版块页：占位区已移除（做实帖子列表）', !boardWxml.includes('帖子列表开发中')],
  ['版块页：post-card 组件注册', boardJson.includes('/components/post-card/post-card')],
  ['前端 services/board：listBoardPosts 封装', boardServiceFrontTs.includes('export function listBoardPosts(') && boardServiceFrontTs.includes('/posts${qs}`')],
  ['版块页 wxss：沿用 --color-* 变量（帖子流/空态样式）', boardWxss.includes('.post-list') && boardWxss.includes('.list-empty-placeholder')],

  // ===== 管理端 ops 面板（Banner 表单 targetType） =====
  ['ops 面板：Banner 表单跳转类型 picker（三选项）', opsPanelWxml.includes('bindchange="onBannerTargetTypeChange"') && opsPanelTs.includes("BANNER_TARGET_TYPE_OPTIONS")],
  ['ops 面板：appId 输入仅小程序类型显示（创建 + 编辑两处）', (opsPanelWxml.match(/bnTargetType === 'MINI_PROGRAM'/g) ?? []).length >= 1 && (opsPanelWxml.match(/editingBannerTargetType === 'MINI_PROGRAM'/g) ?? []).length >= 1],
  ['ops 面板：创建带 targetType/appId + 小程序缺 appId 前置校验', opsPanelTs.includes('bnTargetType === \'MINI_PROGRAM\' && !this.data.bnAppId.trim()') && opsPanelTs.includes('targetType: this.data.bnTargetType')],
  ['ops 面板：编辑区类型切换 + appId 保存', opsPanelTs.includes('onEditBannerTargetTypeChange') && opsPanelTs.includes('editingBannerTargetType === \'MINI_PROGRAM\' ? this.data.editingBannerAppId.trim() : null')],
  ['ops 面板：列表展示跳转类型标签', opsPanelWxml.includes('跳转 {{item.targetTypeLabel}}') && opsPanelTs.includes('targetTypeLabel')],
  ['admin services（前端）：create/update 支持 targetType/appId', adminServiceFrontTs.includes("targetType?: 'PAGE' | 'MINI_PROGRAM' | 'H5'") && adminServiceFrontTs.includes("appId?: string | null") && adminServiceFrontTs.includes("targetType: 'PAGE' | 'MINI_PROGRAM' | 'H5'; appId: string | null")],

  // ===== WXML 合规（模板无方法调用/数组字面量） =====
  ['WXML 合规：广场页无方法调用/数组字面量', !squareWxml.includes('.indexOf(') && !squareWxml.includes('|| []') && !squareWxml.includes('.map(')],
  ['WXML 合规：webview/版块页/ops 面板无方法调用/数组字面量', !webviewWxml.includes('.indexOf(') && !boardWxml.includes('|| []') && !opsPanelWxml.includes('|| []')],
];

let failed = 0;
for (const [label, ok] of checks) {
  if (ok) {
    console.log(`PASS ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL ${label}`);
  }
}

if (failed > 0) process.exit(1);
console.log(`\nsquare-timeline static smoke: ${checks.length - failed}/${checks.length} passed`);
