/* eslint-disable no-console */
/**
 * P0-28 动态版块体系静态契约 smoke（feat/board-system）。
 *
 * 覆盖（纯静态断言，不起 server、不碰库）：
 *   - schema/迁移：BoardGroup / Board 模型字段、BoardStatus enum、Post.boardId（SetNull 不连带删帖）、
 *     迁移 DDL + 固定 ID 种子 + 存量回填（表白→情感等 4 条频道映射、二手闲置不回填）
 *   - 用户侧接口：GET /board/groups、GET /board/groups/:id/boards（duoduo getTopicsInGroup 语义：
 *     分区信息 + 版块 + 介绍 + 子版块 + 当前圈子帖子数，父版块计数含子版块）、GET /board/:id
 *     计数过滤契约：APPROVED + PUBLIC + deletedAt null + communityId 圈子作用域
 *   - 管理端接口：admin/boards 树 + board-groups / boards 的建改排启停，全部 GLOBAL_OPERATIONS 权限；
 *     树最多三级 + 防环校验
 *   - 前端：版块分类页 / 版块页骨架注册与主题根节点、广场「版块」入口、版块介绍弹窗、
 *     admin services 封装与 ops 面板「版块」sub-tab
 *
 * 用法：node apps/server/scripts/smoke-board-system.mjs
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
  boardControllerTs,
  boardServiceTs,
  boardModuleTs,
  appModuleTs,
  adminControllerTs,
  boardAdminServiceTs,
  adminModuleTs,
  appJson,
  squareWxml,
  squareWxss,
  squareTs,
  boardServiceFrontTs,
  adminServiceFrontTs,
  opsPanelTs,
  opsPanelWxml,
  classifyWxml,
  classifyTs,
  boardWxml,
  boardTs,
  seedBoardsTs,
  backfillTs,
] = await Promise.all([
  readFile(path.join(serverRoot, 'prisma/schema.prisma'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/migrations/20261217200000_board_system/migration.sql'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/board/board.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/board/board.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/board/board.module.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/app.module.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/admin/admin.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/admin/board-admin.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/admin/admin.module.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'app.json'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/board.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/admin.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'components/admin-panels/ops/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'components/admin-panels/ops/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/board/classify/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/board/classify/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/board/board/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/board/board/index.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/scripts/seed-boards.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/scripts/backfill-post-boards.ts'), 'utf8'),
]);

const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);

const checks = [
  // ===== schema / 迁移 =====
  ['schema：BoardGroup 模型（board_groups 表）', /model BoardGroup \{[\s\S]*?@@map\("board_groups"\)/.test(schemaPrisma)],
  ['schema：Board 模型（boards 表 + BoardTree 自关联）', /model Board \{[\s\S]*?@@map\("boards"\)/.test(schemaPrisma) && /@relation\("BoardTree"\)/.test(schemaPrisma)],
  ['schema：BoardStatus enum（每行一个值）', /enum BoardStatus \{\s*\n\s*ENABLED\s*\n\s*DISABLED\s*\n\}/.test(schemaPrisma)],
  ['schema：Post.boardId 可空外键', /boardId\s+String\?\s+@map\("board_id"\)/.test(schemaPrisma) && /board\s+Board\?\s+@relation\(fields: \[boardId\]/.test(schemaPrisma)],
  ['schema：删版块 SetNull（不连带删已审核帖）', /fields: \[boardId\], references: \[id\], onDelete: SetNull/.test(schemaPrisma)],
  ['schema：Post board_id 索引', /@@index\(\[boardId\]\)/.test(schemaPrisma)],
  ['迁移：建 board_groups / boards 表 + posts 加 board_id', migrationSql.includes('CREATE TABLE "board_groups"') && migrationSql.includes('CREATE TABLE "boards"') && migrationSql.includes('ADD COLUMN     "board_id"')],
  ['迁移：posts FK ON DELETE SET NULL', migrationSql.includes('FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE SET NULL')],
  ['迁移：固定 ID 种子（4 分区 + 31 版块含 3 子版块）', (migrationSql.match(/^INSERT INTO "boards"/gm) ?? []).length === 1 && (migrationSql.match(/'bd_[a-z_]+'/g) ?? []).length >= 31 && (migrationSql.match(/'bg_[a-z_]+'/g) ?? []).length >= 4],
  ['迁移：陪诊版块带安全提醒文案', migrationSql.includes('为老人或家属找大学生陪同就医') && migrationSql.includes('见面和付款前请先核实对方身份')],
  ['迁移：存量回填 4 条频道映射（表白/失物招领/学习交流/日常闲聊）', migrationSql.includes("circle_id\" = (SELECT \"id\" FROM \"circles\" WHERE \"name\" = '表白')") && migrationSql.includes("'失物招领'") && migrationSql.includes("'学习交流'") && migrationSql.includes("'日常闲聊'")],
  ['迁移：回填只处理 board_id IS NULL（幂等语义）', (migrationSql.match(/WHERE "board_id" IS NULL/g) ?? []).length === 4],
  ['迁移：二手闲置不回填（无该频道 UPDATE）', !migrationSql.includes("'二手闲置'")],
  ['种子脚本：seed-boards.ts 幂等 upsert 固定 ID', seedBoardsTs.includes("prisma.boardGroup.upsert") && seedBoardsTs.includes("prisma.board.upsert") && seedBoardsTs.includes("bd_xz_free_qg")],
  ['回填脚本：backfill-post-boards.ts 只处理 boardId 空 + 二手闲置不硬塞', backfillTs.includes('boardId: null') && backfillTs.includes('日常闲聊') && backfillTs.includes('身边趣事') && !backfillTs.includes("'二手闲置'")],

  // ===== 用户侧接口（board 模块） =====
  ['BoardModule 注册进 app.module', appModuleTs.includes('BoardModule')],
  ['board.module：controller + service 导出', boardModuleTs.includes('BoardController') && boardModuleTs.includes('BoardService')],
  ['路由：GET board/groups（分区列表）', boardControllerTs.includes("@Get('groups')")],
  ['路由：GET board/groups/:id/boards（getTopicsInGroup 语义）', boardControllerTs.includes("@Get('groups/:id/boards')")],
  ['路由：GET board/:id（版块详情）', boardControllerTs.includes("@Get(':id')")],
  ['路由顺序：groups 字面量在 :id 之前（防路由遮蔽）', boardControllerTs.indexOf("@Get('groups')") < boardControllerTs.indexOf("@Get(':id')")],
  ['用户侧走全局 JWT 鉴权（无 @Public）', !boardControllerTs.includes('@Public')],
  ['计数过滤：APPROVED + PUBLIC + deletedAt null', boardServiceTs.includes('status: PostStatus.APPROVED') && boardServiceTs.includes('visibility: PostVisibility.PUBLIC') && boardServiceTs.includes('deletedAt: null')],
  ['计数按圈子作用域（Post.communityId）', boardServiceTs.includes('communityId: scope') && boardServiceTs.includes('resolveFeedCommunityId')],
  ['父版块计数包含子版块', boardServiceTs.includes('top.postCount += child.postCount') || boardServiceTs.includes('childVos.reduce')],
  ['分区不存在 40020 / 版块不存在 40021', boardServiceTs.includes('40020') && boardServiceTs.includes('40021')],

  // ===== 管理端接口（admin 模块） =====
  ['admin 模块注册 BoardAdminService', adminModuleTs.includes('BoardAdminService')],
  ['管理端：GET admin/boards（树形列表）', adminControllerTs.includes("@Get('boards')")],
  ['管理端：分区建/改/启停路由', adminControllerTs.includes("@Post('board-groups')") && adminControllerTs.includes("@Put('board-groups/:id')") && adminControllerTs.includes("@Post('board-groups/:id/toggle')")],
  ['管理端：版块建/改/启停路由', adminControllerTs.includes("@Post('boards')") && adminControllerTs.includes("@Put('boards/:id')") && adminControllerTs.includes("@Post('boards/:id/toggle')")],
  ['管理端：版块路由全部 GLOBAL_OPERATIONS 权限', (adminControllerTs.match(/ADMIN_PERMISSIONS\.GLOBAL_OPERATIONS/g) ?? []).length >= 7],
  ['管理端：树最多三级校验（40022）', boardAdminServiceTs.includes('40022') && boardAdminServiceTs.includes('最多三级')],
  ['管理端：防环/父版块非法校验（40023）', boardAdminServiceTs.includes('40023') && boardAdminServiceTs.includes('不能把自己设为自己的父版块')],
  ['管理端：带子版块禁止降级/跨分区（防四级与孤儿）', boardAdminServiceTs.includes('下有子版块，不能再挂到其他版块下') && boardAdminServiceTs.includes('不能移动到其他分区')],
  ['管理端：操作入审计日志（accessService.audit）', (boardAdminServiceTs.match(/this\.accessService\.audit\(/g) ?? []).length >= 6],

  // ===== 前端：版块分类页 / 版块页骨架 / 广场入口 =====
  ['app.json 注册版块分类页与版块页', appRoutes.has('pages/board/classify/index') && appRoutes.has('pages/board/board/index')],
  ['分类页根节点 page-theme-root + theme-{{theme}}', classifyWxml.includes('class="page page-theme-root theme-{{theme}}')],
  ['分类页：分区切换条 + 话题/子话题 chips + 瀑布流', classifyWxml.includes('wx:for="{{groups}}"') && classifyWxml.includes('chip-scroll') && classifyWxml.includes('topicChips') && classifyWxml.includes('waterfall-container')],
  ['分类页：版块介绍内联折叠（toggleIntro）+ 展开入口', classifyWxml.includes('catch:tap="toggleIntro"') && classifyWxml.includes('block-intro-text') && classifyWxml.includes('block-intro-toggle')],
  ['分类页：子版块 chips（catchtap 独立切换）', classifyWxml.includes('subTopicChips') && classifyWxml.includes('catchtap="onTapSubTopic"')],
  ['分类页：进入版块跳 board 页', classifyTs.includes('/pages/board/board/index?boardId=')],
  ['分类页：主题订阅 + 卸载解绑', classifyTs.includes('subscribeTheme') && classifyTs.includes('themeUnsubscribe')],
  ['版块页：版块介绍内联折叠 + 底部「＋」发帖 FAB，无页内返回/标题（透明导航）', boardWxml.includes('block-bottom-wrap') && boardWxml.includes('catch:tap="toggleIntro"') && boardWxml.includes('button-release') && boardWxml.includes('catch:tap="onPublish"') && !boardWxml.includes('goBack') && !boardWxml.includes('board-title') && !boardWxml.includes('back-btn')],
  ['版块页：帖子流走 /board/:id/posts 渲染 post-card（无旧占位区）', boardWxml.includes('post-card') && !boardWxml.includes('post-placeholder') && !boardWxml.includes('帖子列表开发中') && boardServiceFrontTs.includes('/posts') && boardServiceFrontTs.includes('listBoardPosts')],
  ['版块页：listBoardPosts 带 sort（hot|latest），childId 可选', /type BoardPostsSort = 'hot' \| 'latest'/.test(boardServiceFrontTs) && /sort = 'hot'/.test(boardServiceFrontTs) && boardServiceFrontTs.includes('&sort=${sort}') && boardServiceFrontTs.includes('childId')],
  ['P21-04：版块瀑布流视频角标（TS isVideo 标记 + 两页 WXML 角标）', classifyTs.includes('isVideo: !!post.videoUrl') && boardTs.includes('isVideo: !!post.videoUrl') && classifyWxml.includes('waterfall-video-badge') && boardWxml.includes('waterfall-video-badge')],
  ['版块页根节点 page-theme-root + theme-{{theme}}', boardWxml.includes('class="page page-theme-root theme-{{theme}}')],
  ['前端服务：board.ts 封装三接口', boardServiceFrontTs.includes("url: '/board/groups'") && boardServiceFrontTs.includes('/board/groups/') && boardServiceFrontTs.includes("url: `/board/${")],
  ['广场：快捷宫格「版块」入口', squareWxml.includes('pages/board/classify/index') && squareWxml.includes('quick-icon-board')],
  ['广场：版块入口样式（品牌黄 glyph，无珊瑚红）', squareWxss.includes('--yt-primary-light') && !squareWxss.includes('#FF6B6B')],
  ['广场 quick-entries 数据不变（goQuickEntry 复用）', squareTs.includes('goQuickEntry')],

  // ===== 前端：管理端运营面板 =====
  ['admin services：版块管理 7 个封装函数', ['listBoardsAdmin', 'createBoardGroupAdmin', 'updateBoardGroupAdmin', 'toggleBoardGroupAdmin', 'createBoardAdmin', 'updateBoardAdmin', 'toggleBoardAdmin'].every((fn) => adminServiceFrontTs.includes(fn))],
  ['ops 面板：版块 sub-tab', opsPanelTs.includes("board: '版块'") && opsPanelTs.includes("'board',")],
  ['ops 面板：版块权限走默认 operations.global 分支（无独立放行分支）', opsPanelTs.includes('版块为全局数据（P0-28）：与公告/专题等全局运营配置同权限 operations.global')],
  ['ops 面板：新建分区/版块表单', opsPanelWxml.includes('createBoardGroup') && opsPanelWxml.includes('createBoard')],
  ['ops 面板：分区/版块启停与编辑', opsPanelWxml.includes('toggleBoardGroup') && opsPanelWxml.includes('toggleBoard') && opsPanelWxml.includes('startEditBoard')],
  ['ops 面板：版块树两级展示（子版块缩进）', opsPanelWxml.includes('adm-board-node') && opsPanelWxml.includes('adm-board-subnode')],
  ['WXML 合规：模板无方法调用/字面量（抽查 classify + ops）', !classifyWxml.includes('.indexOf(') && !classifyWxml.includes('|| []') && !opsPanelWxml.includes('|| []')],
];

// 版块页 wxss 不含 fixed 底栏（骨架页无底栏；分类页 intro 弹窗 mask 为 fixed 遮罩属正常弹层）
const boardWxss = await readFile(path.join(miniRoot, 'pages/board/board/index.wxss'), 'utf8');
const classifyWxss = await readFile(path.join(miniRoot, 'pages/board/classify/index.wxss'), 'utf8');
checks.push(['版块页：底部发帖 FAB 避让安全区（button-release）', boardWxss.includes('.button-release') && boardWxss.includes('env(safe-area-inset-bottom)')]);
checks.push(['分类页：主色走 --color-theme（品牌黄 #F9C801 只出现在注释，不硬编码）', classifyWxss.includes('var(--color-theme)') && !classifyWxss.replace(/\/\*[\s\S]*?\*\//g, '').includes('#F9C801')]);
checks.push(['版块页：样式用 --color-* 变量', boardWxss.includes('var(--color-bg-1)') && boardWxss.includes('var(--color-text-base)')]);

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
console.log(`\nboard-system static smoke: ${checks.length - failed}/${checks.length} passed`);
