/* eslint-disable no-console */
/**
 * P0-33 热榜（校内十大 / 热门版块 / 历史热帖 + 时间机器）静态契约 smoke。
 *
 * 交互对照 reverse/out/duoduo/src/pages/classify 原版实现（单页长滚动 + 吸顶三段锚点 +
 * 历史热帖按日分组 + 两列 multiSelector 时光机）。
 * 覆盖（纯静态断言，不起 server、不碰库）：
 *   - schema/迁移：Post.everTop3At + 索引；迁移 DDL 与 schema 一致（无其它表改动）
 *   - 后端：HotModule 注册 / 路由 / DTO 校验 / 统一热度公式与权重 / 时间窗口 /
 *     可见性口径（ten/history 走 postVisibilityFilter；boards 走 board 口径）/
 *     校内十大前三打标 everTop3At（仅首次不覆盖）/ 历史热帖快照 timestamp / 游标分页 /
 *     热门版块活跃度 = 近24h新帖+近24h评论 + 父子版块聚合 / 仅表白墙 Post
 *   - 前端：app.json 注册 pages/hot/index；广场快捷宫格第 6 项「热榜」；
 *     services/hot.ts 三接口封装；热榜页单页三段锚点 + 吸顶 + scroll-spy + 骨架 + 已读 Storage +
 *     首次提示条 + 原版两列时间机器 + 按日分组 + 触底分页 + 下拉刷新 + 主题/变量 + WXML 合规
 *   - 文档：任务规划 P0-33 行 + 改动记录条目
 *
 * 用法：node apps/server/scripts/smoke-hot-board.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const miniRoot = path.resolve(here, '../../user-miniprogram');
const docsRoot = path.resolve(here, '../../../docs');

const [
  schemaPrisma,
  migrationSql,
  commentIndexMigrationSql,
  appModuleTs,
  hotControllerTs,
  hotServiceTs,
  hotModuleTs,
  hotDtoTs,
  hotTypesTs,
  appJson,
  squareWxml,
  squareWxss,
  hotServiceFrontTs,
  hotPageTs,
  hotPageWxml,
  hotPageWxss,
  hotPageJson,
  taskPlanMd,
  changeLogMd,
] = await Promise.all([
  readFile(path.join(serverRoot, 'prisma/schema.prisma'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/migrations/20261222100000_post_ever_top3/migration.sql'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/migrations/20261222110000_comments_created_at_index/migration.sql'), 'utf8'),
  readFile(path.join(serverRoot, 'src/app.module.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/hot/hot.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/hot/hot.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/hot/hot.module.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/hot/dto.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/hot/types.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'app.json'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'services/hot.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/hot/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/hot/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/hot/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/hot/index.json'), 'utf8'),
  readFile(path.join(docsRoot, '任务规划.md'), 'utf8'),
  readFile(path.join(docsRoot, '开发记录/改动记录.md'), 'utf8'),
]);

const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);

const wxssNoComments = hotPageWxss.replace(/\/\*[\s\S]*?\*\//g, '');

const checks = [
  // ===== schema / 迁移 =====
  ['schema：Post.everTop3At 可空列（ever_top3_at）', /everTop3At\s+DateTime\?\s+@map\("ever_top3_at"\)/.test(schemaPrisma)],
  ['schema：Post @@index([everTop3At])', /@@index\(\[everTop3At\]\)/.test(schemaPrisma)],
  ['迁移：posts 加 ever_top3_at + 索引（migrate diff 生成）', migrationSql.includes('ADD COLUMN     "ever_top3_at" TIMESTAMP(3)') && migrationSql.includes('CREATE INDEX "posts_ever_top3_at_idx" ON "posts"("ever_top3_at")')],
  ['迁移：无其它表/列改动（只读统计外的唯一新增列）', !migrationSql.includes('CREATE TABLE') && !migrationSql.includes('DROP') && (migrationSql.match(/ADD COLUMN/g) ?? []).length === 1],
  ['schema：Comment @@index([createdAt])（近 24h 评论活跃度索引）', /@@index\(\[createdAt\]\)\s*\/\/ P0-33/.test(schemaPrisma)],
  ['迁移：独立 comments_created_at_index（不改已 deploy 的 post_ever_top3）', commentIndexMigrationSql.includes('CREATE INDEX "comments_created_at_idx" ON "comments"("created_at")') && !migrationSql.includes('comments_created_at_idx') && !commentIndexMigrationSql.includes('ADD COLUMN')],

  // ===== 后端模块/路由 =====
  ['app.module：注册 HotModule', appModuleTs.includes("import { HotModule } from './modules/hot/hot.module'") && appModuleTs.includes('HotModule,')],
  ['hot.module：HotController + HotService', hotModuleTs.includes('controllers: [HotController]') && hotModuleTs.includes('providers: [HotService]')],
  ['hot.controller：@Controller(\'hot\') + 六路由（ten/boards/history + P23-01 topics/activities/communities）', hotControllerTs.includes("@Controller('hot')") && ['ten', 'boards', 'history', 'topics', 'activities', 'communities'].every((r) => hotControllerTs.includes(`@Get('${r}')`))],
  ['hot.controller：需用户态接口均取 req.user!.uid（ten/boards/history/topics/activities 共 5 处；communities 公开榜单不取）', (hotControllerTs.match(/req\.user!\.uid/g) ?? []).length === 5],
  ['hot.types：HotPostItemVo 必返字段齐全', ['id:', 'content:', 'cover:', 'isAnonymous:', 'authorNickname:', 'likeCount:', 'commentCount:', 'heat:', 'createdAt:', 'boardName:'].every((k) => hotTypesTs.includes(k))],
  ['hot.types：HotBoardItemVo 含版块/分区/帖子数/近24h/活跃度/最新帖', ['id:', 'name:', 'groupId:', 'groupName:', 'postCount:', 'recentPostCount:', 'recentCommentCount:', 'activityScore:', 'lastPostContent:'].every((k) => hotTypesTs.includes(k))],
  ['hot.types：历史热帖项带 everTop3At + 分页结果', hotTypesTs.includes('everTop3At: string') && hotTypesTs.includes('nextCursor: string | null') && hotTypesTs.includes('hasMore: boolean')],

  // ===== DTO 校验 =====
  ['hot dto：communityId 可选 + limit 1~20（boards）', /export class HotBoardsQueryDto extends HotQueryDto/.test(hotDtoTs) && hotDtoTs.includes('@Min(1)') && hotDtoTs.includes('@Max(20)')],
  ['hot dto：history 支持 cursor/timestamp/limit（timestamp 为 Unix 秒正整数 + 合理上限 2100）', /export class HotHistoryQueryDto extends HotQueryDto/.test(hotDtoTs) && /@Min\(1\)/.test(hotDtoTs) && /@Max\(4102444800\)/.test(hotDtoTs) && /timestamp\?: number/.test(hotDtoTs) && /@Max\(50\)\s*\n\s*limit\?: number = 20/.test(hotDtoTs)],
  ['hot dto：timestamp 非数字/小于 1 由全局 ValidationPipe 400', hotDtoTs.includes('@Type(() => Number)') && hotDtoTs.includes('@IsInt()')],

  // ===== 统一热度公式 =====
  ['热度公式：点赞×3 + 评论×2 + 浏览×0.1 + 赞赏×5 + 加精10 + 置顶8', /likeCount \* 3/.test(hotServiceTs) && /commentCount \* 2/.test(hotServiceTs) && /viewCount \* 0\.1/.test(hotServiceTs) && /rewardCount \* 5/.test(hotServiceTs) && /featured \? 10 : 0/.test(hotServiceTs) && /pinned \? 8 : 0/.test(hotServiceTs)],
  ['热度公式：服务端计算并保留 1 位小数，ten/history 共用 computeHeat', hotServiceTs.includes('computeHeat(post:') && hotServiceTs.includes('Math.round(raw * 10) / 10') && (hotServiceTs.match(/computeHeat\(/g) ?? []).length >= 2],
  ['热度排序：ten 同分按 createdAt desc + id desc 兜底', /b\.heat !== a\.heat/.test(hotServiceTs) && /b\.createdAt\.localeCompare\(a\.createdAt\)/.test(hotServiceTs)],
  ['评论数取 Comment 实际行数（_count.comments）', hotServiceTs.includes('_count: { select: { comments: true } }') && hotServiceTs.includes('post._count.comments')],
  ['仅表白墙 Post：只查 prisma.post（不查 anonymousPost / jobPost）', hotServiceTs.includes('this.prisma.post.findMany') && !hotServiceTs.includes('anonymousPost') && !hotServiceTs.includes('jobPost')],

  // ===== 口径与窗口 =====
  ['ten：近 7 天窗口 + APPROVED/PUBLIC/未删除 + postVisibilityFilter', hotServiceTs.includes('7 * 24 * 60 * 60 * 1000') && hotServiceTs.includes('TEN_LIMIT = 10') && hotServiceTs.includes('PostStatus.APPROVED') && hotServiceTs.includes('PostVisibility.PUBLIC') && hotServiceTs.includes('deletedAt: null') && hotServiceTs.includes('this.publication.postVisibilityFilter(communityId)')],
  ['ten：进入前三打标 everTop3At（updateMany，仅首次不覆盖）', hotServiceTs.includes('top.slice(0, 3)') && /updateMany\(\{\s*\n\s*where: \{ id: \{ in: top3Ids \}, everTop3At: null \}/.test(hotServiceTs) && hotServiceTs.includes('data: { everTop3At: new Date() }')],
  ['history：everTop3At not null + 快照 everTop3At <= timestamp 秒', hotServiceTs.includes('{ not: null, lte: snapshot }') && hotServiceTs.includes('new Date(q.timestamp * 1000)') && hotServiceTs.includes('everTop3At: everFilter')],
  ['history：timestamp 非法 Date 兜底抛 40000/400（不落 Prisma 500）', hotServiceTs.includes('Number.isNaN(snapshot.getTime())') && hotServiceTs.includes("new BizException(40000, 'timestamp 参数非法', HttpStatus.BAD_REQUEST)")],
  ['history：decodeCursor 校验 t/id 均为非空 string', hotServiceTs.includes("typeof parsed.t !== 'string' || typeof parsed.id !== 'string' || !parsed.id")],
  ['history：按 createdAt desc + id desc + 游标分页（limit clamp 1-50）', /orderBy: \[\{ createdAt: 'desc' \}, \{ id: 'desc' \}\]/.test(hotServiceTs) && hotServiceTs.includes('Math.min(50, Math.max(1, q.limit ?? 20))') && hotServiceTs.includes('encodeCursor(last.createdAt, last.id)')],
  ['history：游标条件 createdAt lt / equals+id lt', hotServiceTs.includes('{ createdAt: { lt: cur.t } }') && hotServiceTs.includes('{ createdAt: { equals: cur.t }, id: { lt: cur.id } }')],
  ['history：可见性同样走 postVisibilityFilter + 未删除', hotServiceTs.includes('everTop3At: everFilter') && hotServiceTs.includes('postVisibilityFilter(communityId)')],
  ['P21-04：hot 返回视频字段（HotPostItemVo videoUrl/videoCover/isVideo + select + 映射）', ['videoUrl:', 'videoCover:', 'isVideo:'].every((k) => hotTypesTs.includes(k)) && hotServiceTs.includes('videoUrl: true') && hotServiceTs.includes('isVideo: !!(post.videoUrl')],
  ['P21-04：热榜页视频角标（TS 预计算 + 十大/历史两处 WXML）', hotPageTs.includes('showVideoBadge: !!(p.isVideo || p.videoUrl)') && (hotPageWxml.match(/item-video-badge/g) ?? []).length === 2 && hotPageWxss.includes('.item-video-badge') && !/[\u{1F300}-\u{1FAFF}]/u.test(hotPageWxml)],
  ['P21-04：历史热帖日期分组/相对时间按 createdAt（不再用 everTop3At）', !hotPageTs.includes('p.everTop3At || p.createdAt') && hotPageTs.includes('formatDateKey(p.createdAt)') && hotPageTs.includes('formatRelativeTime(p.createdAt)')],
  ['boards：活跃度窗口近 24h + 公式 recentPostCount + recentCommentCount', hotServiceTs.includes('24 * 60 * 60 * 1000') && hotServiceTs.includes('activityScore: recentPostCount + recentCommentCount')],
  ['boards：启用顶级版块 + 启用子版块聚合（父含子）', hotServiceTs.includes('parentId: null') && hotServiceTs.includes('group: { status: BoardStatus.ENABLED }') && hotServiceTs.includes('parentId: { in: topIds }')],
  ['boards：计数口径 = 当前圈 communityId（与 board 模块一致）', hotServiceTs.includes('communityId: scope') && hotServiceTs.includes('BoardStatus.ENABLED')],
  ['boards：近 24h 评论按 post 关联版块统计 + 最新帖 DISTINCT ON', hotServiceTs.includes('FROM comments c') && hotServiceTs.includes('JOIN posts p ON p.id = c.post_id') && hotServiceTs.includes('SELECT DISTINCT ON (p.board_id)')],
  ['圈子作用域：ten/boards/history + P23-01 topics/activities 均 resolveFeedCommunityId（与 square/board 对齐，共 5 处）', (hotServiceTs.match(/resolveFeedCommunityId\(uid, q\.communityId \?\? null\)/g) ?? []).length === 5],
  ['红线：匿名帖不泄露真实 authorId/头像', hotServiceTs.includes("authorId: isAnonymous ? '' : post.authorId") && hotServiceTs.includes('authorAvatarUrl: isAnonymous ? null : post.author.avatarUrl')],

  // ===== 前端：服务层 / 注册 / 入口 =====
  ['app.json 注册 pages/hot/index', appRoutes.has('pages/hot/index')],
  ['广场：快捷宫格「热榜」第 6 项 + 第 7 项家教入口（共 7 项，pages/hot/index + quick-icon-hot）', squareWxml.includes('data-path="/pages/hot/index"') && squareWxml.includes('quick-icon-hot') && squareWxml.includes('goTutorMiniProgram') && squareWxml.includes('quick-icon-tutor') && (squareWxml.match(/class="quick-item"/g) ?? []).length === 7],
  ['广场：热榜入口沿用品牌黄浅底（无独立频道配色）+ 快捷宫格 flex 自动换行（不固定列数）', squareWxss.includes('.quick-icon-hot') && squareWxss.includes('var(--yt-primary-light)') && /\.quick-entries \{[^}]*display: flex;[^}]*flex-wrap: wrap;/.test(squareWxss) && /\.quick-item \{[^}]*flex: 0 0 auto;/.test(squareWxss) && !/\.quick-entries\s*\{[^}]*display:\s*grid/.test(squareWxss) && !squareWxss.includes('33.333%') && !squareWxss.includes('#FF6B6B')],
  ['services/hot.ts：三接口封装', hotServiceFrontTs.includes('export function getHotTen(') && hotServiceFrontTs.includes('export function getHotBoards(') && hotServiceFrontTs.includes('export function getHotHistory(') && hotServiceFrontTs.includes('/hot/ten') && hotServiceFrontTs.includes('/hot/boards') && hotServiceFrontTs.includes('/hot/history')],
  ['services/hot.ts：history 透传 cursor/timestamp', hotServiceFrontTs.includes('timestamp?: number') && hotServiceFrontTs.includes('&timestamp=${timestamp}') && hotServiceFrontTs.includes('&cursor=${encodeURIComponent(cursor)}')],

  // ===== 前端：热榜页结构与交互（对照原版 classify） =====
  ['热榜页：标题「校园热榜」+ 下拉刷新', hotPageJson.includes('"navigationBarTitleText": "校园热榜"') && hotPageJson.includes('"enablePullDownRefresh": true')],
  ['热榜页：根节点 theme-{{theme}} + 主题订阅', /class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"/.test(hotPageWxml) && hotPageTs.includes('subscribeTheme') && hotPageTs.includes('themeUnsubscribe')],
  ['热榜页：单页三段锚点 id（hotTen/hotTopic/hotHistory）', hotPageWxml.includes('id="hotTen"') && hotPageWxml.includes('id="hotTopic"') && hotPageWxml.includes('id="hotHistory"')],
  ['热榜页：顶部吸顶三段 tab（校内十大/热门版块/历史热帖）', hotPageWxml.includes('校内十大') && hotPageWxml.includes('热门版块') && hotPageWxml.includes('历史热帖') && hotPageWxml.includes('class="hot-tabs"') && hotPageWxss.includes('position: sticky')],
  ['热榜页：锚点点击 pageScrollTo + 滚动 scroll-spy 高亮', hotPageTs.includes('wx.pageScrollTo(') && hotPageTs.includes('onPageScroll') && hotPageTs.includes('measureSections') && hotPageTs.includes('activeAreaId')],
  ['热榜页：锚点点击仅滚动不重拉（原版行为）', (() => { const m = /onTapAreaItem\(e: WechatMiniprogram\.TouchEvent\) \{[\s\S]*?\n  \},/.exec(hotPageTs); return !!m && m[0].includes('scrollToArea(id)') && !m[0].includes('loadTen') && !m[0].includes('loadBoards') && !m[0].includes('reloadHistory'); })()],
  ['热榜页：程序化滚动 ~250ms scroll-spy 保护（避免平滑滚动途中高亮被中间段覆盖）', hotPageTs.includes('_scrollGuardUntil') && /Date\.now\(\) \+ 250/.test(hotPageTs) && /if \(Date\.now\(\) < this\._scrollGuardUntil\) return;/.test(hotPageTs) && hotPageTs.includes('scrollToArea(id: string)')],
  ['热榜页：版块标签 #版块名可点（catchtap 防冒泡）+ 跳版块页（boardId/boardName）', (hotPageWxml.match(/catchtap="onTapBoardTag"/g) ?? []).length === 2 && hotPageWxml.includes('data-id="{{item.boardId}}"') && hotPageTs.includes('onTapBoardTag(') && /board\/board\/index\?boardId=\$\{encodeURIComponent\(id\)\}&boardName=/.test(hotPageTs)],
  ['热榜页：历史热帖分组头仅日期字符串（无相对时间）', (() => { const m = /<view wx:if="\{\{item\.showDate\}\}" class="date-row">[\s\S]*?<\/view>/.exec(hotPageWxml); return !!m && m[0].includes('{{item.dateString}}') && !m[0].includes('timeText') && !m[0].includes('hot-time'); })()],
  ['热榜页：吸顶偏移动态测量（createSelectorQuery 测 .hot-header，不用 76rpx 估算）', hotPageTs.includes('measureHeader()') && hotPageTs.includes("select('.hot-header')") && !hotPageTs.includes('tipHeightPx') && !hotPageTs.includes('mainTabHeightPx') && hotPageTs.includes('this.measureHeader();')],
  ['热榜页：提示条关闭定时器可追踪并在 onUnload 清理', hotPageTs.includes('_measureTimer') && hotPageTs.includes('clearTimeout(this._measureTimer)') && /onUnload\(\) \{[\s\S]*?clearTimeout\(this\._measureTimer\)/.test(hotPageTs) && !/setTimeout\(\(\) => this\.measureSections\(\), 0\)/.test(hotPageTs)],
  ['热榜页：校内十大骨架占位', hotPageWxml.includes('skeleton-item') && hotPageWxml.includes('skeletonRows') && hotPageWxss.includes('.sk-badge')],
  ['热榜页：排行 01~10 前三高亮（TS 预计算 rankText/rankTop）', hotPageTs.includes('rankLabel(') && hotPageTs.includes('rankTop: index < 3') && hotPageWxml.includes('tag-index-top') && hotPageWxss.includes('background: var(--color-theme)')],
  ['热榜页：meta 评论/点赞/阅读 + 标题截断 + 封面缩略图 + 版块标签 + 作者/相对时间', hotPageTs.includes('评论 · ') && hotPageTs.includes('点赞') && hotPageTs.includes('阅读') && hotPageWxml.includes('item-cover') && hotPageWxml.includes('tag-name-hot') && hotPageWxml.includes('hot-avatar') && hotPageTs.includes('formatRelativeTime')],
  ['热榜页：点击进帖子详情', hotPageTs.includes('/pages/post-detail/index?id=')],
  ['热榜页：已读态 Storage（hotReadSnsId）+ 标题置灰', hotPageTs.includes("HOT_READ_STORAGE_KEY = 'hotReadSnsId'") && hotPageTs.includes('markRead') && hotPageWxml.includes('item.read') && hotPageWxss.includes('.item-title.hot-read')],
  ['热榜页：首次提示条原文 + 可关闭 + Storage（showHotHistoryTip）', hotPageWxml.includes('进入过校内十大前三的帖子会进入历史热帖榜单') && hotPageTs.includes("HOT_HISTORY_TIP_KEY = 'showHotHistoryTip'") && hotPageTs.includes('closeHotHistoryTip')],
  ['热榜页：不限单校提示（原版友校提示不展示）', !hotPageWxml.includes('推荐友校') && !hotPageTs.includes('isSuperiorGroupTimeline')],
  ['热榜页：热门版块 TOP 徽章（前 3 特殊底色）+ 首字圆标 + 活跃度 + 最新帖摘要', hotPageWxml.includes('top-badge-top') && hotPageWxml.includes('top-badge-normal') && hotPageTs.includes('logoChar') && hotPageWxml.includes('活跃度') && hotPageWxml.includes('lastPostPreview')],
  ['热榜页：热门版块点击进版块页（boardId）', hotPageTs.includes('/pages/board/board/index?boardId=')],
  ['热榜页：时间机器条（原版文案 + 两列 multiSelector + 列切换联动）', hotPageWxml.includes('搭乘时光机，带你回到过去') && hotPageWxml.includes('mode="multiSelector"') && hotPageWxml.includes('bindcolumnchange="onTimeMachineColumnChange"') && hotPageTs.includes('onTimeMachineColumnChange') && hotPageTs.includes('onTimeMachineChange')],
  ['热榜页：时间机器列 0「近期」+ 原版 13 个自然月、列 1 1~24 小时前 / 该月逐日', hotPageTs.includes("{ name: '近期', value: -1 }") && hotPageTs.includes('for (let i = 0; i < 13; i += 1)') && hotPageTs.includes('for (let h = 1; h <= 24; h += 1)') && hotPageTs.includes('小时前')],
  ['热榜页：列 1 日期文案仅「D日」+ 日快照取次日 00:00（原版语义）', hotPageTs.includes("name: `${day}日`") && hotPageTs.includes('new Date(year, month, day + 1).getTime()') && !hotPageTs.includes('23, 59, 59') && !hotPageTs.includes('月${day}日')],
  ['热榜页：时间机器当月日期列表止于今日（其余月份整月）', hotPageTs.includes('const maxDay = i === 0 ? Math.min(daysInMonth, now.getDate()) : daysInMonth;') && hotPageTs.includes('for (let day = 1; day <= maxDay; day += 1)')],
  ['热榜页：跨年月份显示 YYYY年M月 / 当年 M月', hotPageTs.includes('year === nowYear ? `${month + 1}月` : `${year}年${month + 1}月`')],
  ['热榜页：时间机器传 timestamp 秒 + 时光机条恒显原版固定文案（无「回到现在」/无标签切换）', hotPageTs.includes('this._timeMachineTimestamp = day.value') && hotPageTs.includes('getHotHistory(') && hotPageWxml.includes('搭乘时光机，带你回到过去 >') && !hotPageWxml.includes('回到现在') && !hotPageWxml.includes('timeMachineLabel') && !hotPageTs.includes('clearTimeMachine') && !hotPageTs.includes('timeMachineActive') && !hotPageTs.includes('timeMachineLabel')],
  ['热榜页：历史热帖按日分组（showDate/dateString）', hotPageTs.includes('showDate = dateString !== prevDate') && hotPageWxml.includes('wx:if="{{item.showDate}}"') && hotPageWxml.includes('{{item.dateString}}')],
  ['热榜页：历史热帖触底分页 + 加载中/没有更多了', hotPageTs.includes('onReachBottom') && hotPageTs.includes('loadMoreHistory') && hotPageWxml.includes('没有更多了') && hotPageWxml.includes('加载中…')],
  ['热榜页：下拉刷新全量重拉', hotPageTs.includes('onPullDownRefresh()') && hotPageTs.includes('wx.stopPullDownRefresh()')],
  ['热榜页：空态/失败态齐全', hotPageTs.includes('tenFailed') && hotPageTs.includes('boardsFailed') && hotPageTs.includes('historyFailed') && hotPageWxml.includes('加载失败，点击重试') && hotPageWxml.includes('empty-tip')],

  // ===== WXML / WXSS 合规 =====
  ['WXML 合规：无私法调用/数组对象字面量', !hotPageWxml.includes('.indexOf(') && !hotPageWxml.includes('.map(') && !hotPageWxml.includes('.slice(') && !hotPageWxml.includes('|| []') && !/\{\{\s*\[/.test(hotPageWxml)],
  ['WXML 合规：时间/热度/排名/日期文案均 TS 预计算', hotPageTs.includes('metaText:') && hotPageTs.includes('activityDetailText:') && hotPageTs.includes('dateString,') && hotPageTs.includes('rankText:')],
  ['WXSS：只用 --color-* 主题变量（不硬编码 #F9C801 / 珊瑚红；无 fixed 底栏）', wxssNoComments.includes('var(--color-theme)') && !wxssNoComments.includes('#F9C801') && !wxssNoComments.includes('#FF6B6B') && !/position:\s*fixed/.test(wxssNoComments)],

  // ===== P18-12 热榜/时间机器对齐（阶段 1 视觉 + 阶段 2 最新帖直达） =====
  ['热榜页 P18-12：.item-title 两行截断（-webkit-line-clamp:2 / 34rpx / 50rpx / 去 nowrap）', (() => {
    const m = /\.item-title\s*\{([^}]*)\}/.exec(wxssNoComments);
    return !!m && /display:\s*-webkit-box/.test(m[1]) && /-webkit-box-orient:\s*vertical/.test(m[1]) && /-webkit-line-clamp:\s*2/.test(m[1]) && /font-size:\s*34rpx/.test(m[1]) && /line-height:\s*50rpx/.test(m[1]) && !/white-space\s*:\s*nowrap/.test(m[1]) && !/text-overflow\s*:/.test(m[1]);
  })()],
  ['热榜页 P18-12：提示条蓝底气泡（.hot-history-tip::before 箭头 / var(--color-text-link) / 28-42 / 头部不 overflow hidden）', (() => {
    const tip = /\.hot-history-tip\s*\{([^}]*)\}/.exec(wxssNoComments);
    const arrow = /\.hot-history-tip::before\s*\{([^}]*)\}/.exec(wxssNoComments);
    const header = /\.hot-header\s*\{([^}]*)\}/.exec(wxssNoComments);
    return !!tip && !!arrow && !!header && /position:\s*relative/.test(tip[1]) && /background:\s*var\(--color-text-link\)/.test(tip[1]) && /font-size:\s*28rpx/.test(tip[1]) && /line-height:\s*42rpx/.test(tip[1]) && /content:\s*""/.test(arrow[1]) && /border-bottom:\s*12rpx solid var\(--color-text-link\)/.test(arrow[1]) && /right:\s*76rpx/.test(arrow[1]) && /top:\s*-24rpx/.test(arrow[1]) && !/overflow:\s*hidden/.test(header[1]);
  })()],
  ['热榜页 P18-12：热门版块最新帖行 catchtap 直达详情（data-id=lastPostId 不冒泡，整行 bindtap 进版块保留）', /<view[^>]*class="board-last[^>]*data-id="\{\{item\.lastPostId\}\}"[^>]*catchtap="onTapBoardLastPost"/.test(hotPageWxml) && /class="board-item"[\s\S]*?bindtap="onTapBoard"/.test(hotPageWxml)],
  ['热榜页 P18-12：onTapBoardLastPost 无 lastPostId 无效 + 跳转帖子详情', (() => {
    const m = /onTapBoardLastPost\(e: WechatMiniprogram\.TouchEvent\) \{[\s\S]*?\n  \},/.exec(hotPageTs);
    return !!m && m[0].includes('if (!id) return;') && m[0].includes('/pages/post-detail/index?id=') && m[0].includes('encodeURIComponent(id)');
  })()],
  // ===== 文档 =====
  ['任务规划：P0-33 热榜行（状态待实现/已完成）', /\| P0-33 \|.*热榜.*\| (待实现|已完成) \|/.test(taskPlanMd)],
  ['改动记录：含 P0-33 热榜条目（已审查）', changeLogMd.includes('feat(hot-board)') && changeLogMd.includes('reverse/out/duoduo/src/pages/classify') && changeLogMd.includes('已审查')],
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
console.log(`\nhot-board static smoke: ${checks.length - failed}/${checks.length} passed`);