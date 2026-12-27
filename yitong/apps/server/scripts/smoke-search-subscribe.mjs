/* eslint-disable no-console */
/**
 * 搜索补齐（类型过滤 + 关键词订阅 WS 实时提醒）静态契约 smoke。
 * 纯静态断言：不起 server、不碰库。
 *
 * 覆盖：
 *   - 后端：SearchSubscription 模型/唯一约束/索引 + 迁移 SQL；search 模块四路由；DTO/limits/错误码；
 *     订阅词 checkText 先取 openid；通知 type search_subscription；发帖命中检测 + subscription_word 推帧字段；
 *     /posts/search mediaOnly / tradeOnly 过滤（DTO + service + TRADE_GROUP_ID=bg_xianzhi）
 *   - 前端：app.json 注册订阅页；services/confession 订阅接口 + searchPosts 过滤参数；
 *     content-search 筛选 chips + 关键词高亮；订阅页三件套 + 订阅通知按钮；
 *     services/im.ts subscription_word 白名单/回调；app.ts 全局弹窗 + 已读游标；
 *     广场页订阅入口 + WS 幂等连接
 *
 * 用法：node apps/server/scripts/smoke-search-subscribe.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const miniRoot = path.resolve(here, '../../user-miniprogram');

const read = (root, rel) => readFile(path.join(root, rel), 'utf8');
const exists = async (p) => {
  try { await readFile(p); return true; } catch { return false; }
};

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); } else { fail += 1; console.log(`  FAIL ${name}`); }
}

const [
  schema, migrationSql, searchModule, searchController, searchService, searchDto,
  confessionService, notificationService, appModule, searchPostsDto,
  appJson, imTs, appTs, miniConfessionService, contentSearchTs, contentSearchWxml,
  contentSearchWxss, subscribeTs, subscribeWxml, subscribeWxss, subscribeJson,
  squareTs, squareWxml,
  subscriptionNotifyService, subscriptionNotifyModule, treeholeService,
  confessionModule, treeholeModule,
  wxSubscribeService, jobService, miniSubscribeService, serverEnvExample,
] = await Promise.all([
  read(serverRoot, 'prisma/schema.prisma'),
  read(serverRoot, 'prisma/migrations/20261222130000_search_subscription/migration.sql'),
  read(serverRoot, 'src/modules/search/search.module.ts'),
  read(serverRoot, 'src/modules/search/search.controller.ts'),
  read(serverRoot, 'src/modules/search/search.service.ts'),
  read(serverRoot, 'src/modules/search/dto.ts'),
  read(serverRoot, 'src/modules/confession/confession.service.ts'),
  read(serverRoot, 'src/modules/notification/notification.service.ts'),
  read(serverRoot, 'src/app.module.ts'),
  read(serverRoot, 'src/modules/confession/dto/search-posts-query.dto.ts'),
  read(miniRoot, 'app.json'),
  read(miniRoot, 'services/im.ts'),
  read(miniRoot, 'app.ts'),
  read(miniRoot, 'services/confession.ts'),
  read(miniRoot, 'pages/content-search/index.ts'),
  read(miniRoot, 'pages/content-search/index.wxml'),
  read(miniRoot, 'pages/content-search/index.wxss'),
  read(miniRoot, 'pages/search/subscribe/index.ts'),
  read(miniRoot, 'pages/search/subscribe/index.wxml'),
  read(miniRoot, 'pages/search/subscribe/index.wxss'),
  read(miniRoot, 'pages/search/subscribe/index.json'),
  read(miniRoot, 'pages/square/index.ts'),
  read(miniRoot, 'pages/square/index.wxml'),
  read(serverRoot, 'src/modules/search/subscription-notify.service.ts'),
  read(serverRoot, 'src/modules/search/subscription-notify.module.ts'),
  read(serverRoot, 'src/modules/treehole/treehole.service.ts'),
  read(serverRoot, 'src/modules/confession/confession.module.ts'),
  read(serverRoot, 'src/modules/treehole/treehole.module.ts'),
  read(serverRoot, 'src/common/wx/wx-subscribe-message.service.ts'),
  read(serverRoot, 'src/modules/job/job.service.ts'),
  read(miniRoot, 'services/subscribe-message.ts'),
  read(serverRoot, '.env.example'),
]);

const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);

console.log('== 1. schema / 迁移 ==');
check('schema：SearchSubscription 模型 + userId/keyword 唯一', /model SearchSubscription[\s\S]*?@@unique\(\[userId, keyword\]\)/.test(schema));
check('schema：userId+createdAt 索引', /model SearchSubscription[\s\S]*?@@index\(\[userId, createdAt\]\)/.test(schema));
check('迁移：建表 search_subscriptions + 唯一索引 + 外键', migrationSql.includes('CREATE TABLE "search_subscriptions"') && migrationSql.includes('UNIQUE INDEX') && migrationSql.includes('FOREIGN KEY'));
check('app.module 注册 SearchModule', /SearchModule/.test(appModule));

console.log('== 2. 后端订阅接口 ==');
check('控制器前缀 /search + 四路由', /@Controller\('search'\)/.test(searchController) && searchController.includes("@Get('subscriptions')") && searchController.includes("@Post('subscriptions')") && searchController.includes("@Delete('subscriptions/:id')") && searchController.includes("@Get('subscriptions/:id/timeline')"));
check('上限 10 / 关键词 ≤30', /SUBSCRIPTION_MAX = 10/.test(searchService) && /KEYWORD_MAX_LEN = 30/.test(searchService));
check('错误码 20015/20016/20017', [20015, 20016, 20017].every((c) => searchService.includes(String(c))));
check('订阅词 checkText 前先取真实 openid（红线）', /prisma\.user\.findUnique\(\{[\s\S]*?select: \{ openid: true \}[\s\S]*?moderation\.checkText\(keyword, user\?\.openid\)/.test(searchService));
check('DTO 校验 keyword', /@IsString\(\)/.test(searchDto) && /keyword/.test(searchDto));

console.log('== 3. 命中检测 + WS 推帧 + 通知 ==');
check('发帖后命中检测入口（createPost 内触发）', /async createPost\([\s\S]*?this\.subscriptionNotify\.schedule\([\s\S]*?async feed\(/.test(confessionService) && /export class SubscriptionNotifyService/.test(subscriptionNotifyService));
check('跳过作者本人', /userId: \{ not: post\.authorId \}/.test(subscriptionNotifyService));
check('WS 推 subscription_word 帧含 snsId/postId/keyword', /type: 'subscription_word'/.test(subscriptionNotifyService) && /snsId: post\.id/.test(subscriptionNotifyService) && /postId: post\.id/.test(subscriptionNotifyService) && /keyword: sub\.keyword/.test(subscriptionNotifyService));
check('Notification 新 type search_subscription', notificationService.includes("SEARCH_SUBSCRIPTION: 'search_subscription'"));
check('通知去重（查已有通知或唯一键）', /notification\.findFirst|findMany|upsert/.test(subscriptionNotifyService) && /SEARCH_SUBSCRIPTION/.test(subscriptionNotifyService));
check('命中逻辑抽成公共 helper 并被表白墙/树洞复用（模块接入）', /SubscriptionNotifyService/.test(subscriptionNotifyModule) && /SubscriptionNotifyModule/.test(confessionModule) && /SubscriptionNotifyModule/.test(treeholeModule));
check('树洞匿名帖发布接入命中检测（仅 PUBLIC）', /async createPost[\s\S]*?if \(visibility === 'PUBLIC'\)[\s\S]*?this\.subscriptionNotify\.schedule\([\s\S]*?async editPost/.test(treeholeService));
const treeholeNotifyBlock = treeholeService.match(/\/\/ 搜索关键词订阅命中：仅公开匿名帖[\s\S]*?this\.subscriptionNotify\.schedule\(\{[\s\S]*?\}\);/)?.[0] ?? '';
check('树洞匿名通知不含作者信息（匿名红线）：只写「秘密校园有新帖」+ 关键词摘要 + anon-post 目标 + 不传 authorId/anonId', subscriptionNotifyService.includes("'秘密校园有新帖'") && subscriptionNotifyService.includes('在秘密校园有新帖：${snippet}') && subscriptionNotifyService.includes("post.anonymous ? 'anon-post' : 'post'") && treeholeNotifyBlock.includes('anonymous: true') && !treeholeNotifyBlock.includes('authorId') && !treeholeNotifyBlock.includes('anonId'));
check('定时发布 cron 已下线（P24-01，不再有定时转公开触发）', !confessionService.includes('publishScheduledPosts') && !/if \(changed\) \{[\s\S]*?published \+= 1;/.test(confessionService));
check('editPost 草稿/私密转公开触发命中检测', /async editPost[\s\S]*?updated\.visibility === 'PUBLIC' && post\.visibility !== 'PUBLIC'[\s\S]*?this\.subscriptionNotify\.schedule\(/.test(confessionService) && /visibility: true/.test(confessionService));

console.log('== 4. 帖子搜索媒体/交易过滤 ==');
check('DTO 布尔校验 mediaOnly/tradeOnly', /mediaOnly/.test(searchPostsDto) && /tradeOnly/.test(searchPostsDto) && /@IsBoolean\(\)/.test(searchPostsDto));
check('service：mediaOnly（images/video）+ tradeOnly（bg_xianzhi 分区）', /mediaOnly/.test(confessionService) && /tradeOnly/.test(confessionService) && /import \{ TRADE_GROUP_ID \} from '\.\/trade'/.test(confessionService) && /TRADE_GROUP_ID/.test(confessionService));

console.log('== 5. 前端：搜索页 8 类型 + 4 排序 + 范围 + 单条历史 ==');
check('services/confession 导出 searchAggregate + 8 类型/4 排序/2 范围类型', /export function searchAggregate/.test(miniConfessionService) && ['timeline', 'trade', 'party', 'media', 'job', 'society', 'file', 'ymt'].every((t) => miniConfessionService.includes(`'${t}'`)) && ['time', 'hot', 'favor', 'comment_count'].every((s) => miniConfessionService.includes(`'${s}'`)) && /SearchAggregateRange = 'local' \| 'all'/.test(miniConfessionService));
check('services/confession searchAggregate 走 /search/result 且支持 sort/range/communityId/cursor', miniConfessionService.includes('/search/result?') && miniConfessionService.includes('sort=${encodeURIComponent(params.sort)}') && miniConfessionService.includes('range=${encodeURIComponent(params.range)}') && miniConfessionService.includes('cursor=${encodeURIComponent(params.cursor)}'));
check('content-search 接入 searchAggregate 且 8 类型 label 齐全', contentSearchTs.includes('searchAggregate') && ['帖子', '闲置', '攒局', '媒体', '招聘', '社团', '文件', '羊毛团'].every((label) => contentSearchTs.includes(`label: '${label}'`)));
check('content-search 4 排序选项 + 范围（只看本校/全网搜索）', ['最新', '最热', '最多点赞', '最多评论'].every((t) => contentSearchTs.includes(`text: '${t}'`)) && contentSearchTs.includes("text: '只看本校'") && contentSearchTs.includes("text: '全网搜索'") && contentSearchTs.includes('value: \'all\'') && contentSearchTs.includes('value: \'local\''));
check('content-search 筛选面板（排序依据/搜索范围 + 重置 + 选中态 active）', contentSearchTs.includes("text: '排序依据'") && contentSearchTs.includes("text: '搜索范围'") && contentSearchWxml.includes('filter-panel') && contentSearchWxml.includes('tapFilterOption') && contentSearchWxml.includes('resetFilter') && contentSearchWxml.includes('filter-chip') && contentSearchWxml.includes('opt.active'));
check('content-search 类型切换 + 媒体/闲置过滤保留（postFilter trade/media）', contentSearchTs.includes('switchType') && contentSearchTs.includes("postFilter: 'trade'") && contentSearchTs.includes("postFilter: 'media'") && contentSearchTs.includes("key: 'media'") && contentSearchTs.includes("key: 'trade'"));
check('content-search 游标翻页（loadMore 帖子+招聘）', contentSearchTs.includes('async loadMore') && contentSearchTs.includes('cursor,') && contentSearchWxml.includes('list-end'));
check('关键词高亮（seg-hit 样式 + 分段渲染）', contentSearchWxml.includes('seg-hit') && contentSearchTs.includes('contentSegments') && contentSearchWxss.includes('.seg-hit'));
check('单条历史删除（removeHistory + deleteHistoryTap + × 按钮）', /export function removeHistory/.test(await read(miniRoot, 'utils/search-history.ts')) && contentSearchTs.includes('removeHistory') && contentSearchTs.includes('deleteHistoryTap') && contentSearchWxml.includes('chip-del') && contentSearchWxml.includes('catchtap="deleteHistoryTap"'));
check('保留既有能力：匿名内容过滤 + 树洞搜索 + 兼职模块开关', contentSearchTs.includes('anonymousContentEnabled') && contentSearchTs.includes("key === 'treehole'") && contentSearchTs.includes('listTreeholePosts') && contentSearchTs.includes('jobModuleEnabled'));
check('回归修复：兼职 tab 随 jobModuleEnabled 隐藏且关闭时重置 timeline/清空结果', /buildTypeViews\(anonymousEnabled: boolean, jobEnabled: boolean\)/.test(contentSearchTs) && contentSearchTs.includes("jobEnabled || t.key !== 'job'") && /updateJobModuleVisibility\(enabled: boolean\)[\s\S]*?resetJob[\s\S]*?resultKind: 'post'/.test(contentSearchTs));
check('回归修复：关闭匿名重置 timeline 同步 resultKind post', /updateAnonymousContentVisibility\(enabled: boolean\)[\s\S]*?resetTreehole[\s\S]*?resultKind: 'post'/.test(contentSearchTs));
check('回归修复：岗位卡平台发布徽标（wxml + wxss + 前后端 platformPublished 字段）', /job-title[\s\S]*?item\.platformPublished[\s\S]*?平台发布/.test(contentSearchWxml) && contentSearchWxss.includes('.job-title .yt-platform-badge') && searchService.includes('platformPublished: boolean') && miniConfessionService.includes('platformPublished: boolean'));
check('services/confession 保留旧 searchPosts mediaOnly/tradeOnly 参数（向后兼容）', /searchPosts\([\s\S]*?filters\?: \{ mediaOnly\?: boolean; tradeOnly\?: boolean \}/.test(miniConfessionService) && miniConfessionService.includes('mediaOnly=true') && miniConfessionService.includes('tradeOnly=true'));

console.log('== 5b. 后端：8 类型聚合搜索（/search/result） ==');
check('DTO：8 类型 + 4 排序 + local/all 范围 + limit 1~50', /SEARCH_RESULT_TYPES = \[[\s\S]*?'timeline'[\s\S]*?'trade'[\s\S]*?'party'[\s\S]*?'media'[\s\S]*?'job'[\s\S]*?'society'[\s\S]*?'file'[\s\S]*?'ymt'/.test(searchDto) && /SEARCH_RESULT_SORTS = \[[\s\S]*?'time'[\s\S]*?'hot'[\s\S]*?'favor'[\s\S]*?'comment_count'/.test(searchDto) && /SEARCH_RESULT_RANGES = \['local', 'all'\]/.test(searchDto) && /class SearchResultQueryDto/.test(searchDto) && /@Max\(50\)/.test(searchDto));
check('控制器：GET /search/result 挂在 SearchController', /@Controller\('search'\)/.test(searchController) && /@Get\('result'\)/.test(searchController) && /searchResult\(req\.user\?\.uid \?\? '', q\)/.test(searchController));
check('service：8 类型分发（帖子类/兼职/社团/待上线提示）', searchService.includes('async searchResult(') && searchService.includes('POST_FILTERS') && searchService.includes("trade: { tradeOnly: true }") && searchService.includes("media: { mediaOnly: true }") && searchService.includes('PENDING_HINTS') && ['party', 'file', 'ymt'].every((k) => searchService.includes(`${k}:`)) && searchService.includes('private async searchJobs(') && searchService.includes('private async searchSocieties(') && searchService.includes("type === 'society'"));
check('service：搜索范围 local/all（兼职全网去掉圈子约束）+ 排序白名单', searchService.includes("range === 'local'") && searchService.includes('resolveFeedCommunityId') && searchService.includes('JobVisibilityScope.ALL_COMMUNITIES') && searchService.includes("sort === 'hot'") && searchService.includes("'comment_count'"));
check('confession.service：searchPostsForAggregate（time/hot/favor/comment_count + local 圈子 + 旧过滤保留）', confessionService.includes('async searchPostsForAggregate(') && ["'time'", "'hot'", "'favor'", "'comment_count'"].every((s) => confessionService.includes(s)) && /sort === 'comment_count'[\s\S]*?comments: \{ _count: 'desc' \}/.test(confessionService) && /range === 'local'[\s\S]*?communityId: resolvedCommunityId/.test(confessionService) && confessionService.includes('mediaOnly') && confessionService.includes('tradeOnly'));
check('confession.service：搜索游标带排序标记 s（切排序旧游标失效）', confessionService.includes('encodeSearchCursor') && confessionService.includes('decodeSearchCursor') && /rawCursor\.s === sort/.test(confessionService));
check('search.module 引入 JobVisibilityModule（复用岗位可见性策略）', /JobVisibilityModule/.test(await read(serverRoot, 'src/modules/search/search.module.ts')));

console.log('== 6. 前端：订阅页 + 全局弹窗 ==');
check('app.json 注册 pages/search/subscribe/index', appRoutes.has('pages/search/subscribe/index'));
check('services/confession 导出订阅四接口', ['listSearchSubscriptions', 'createSearchSubscription', 'deleteSearchSubscription', 'getSearchSubscriptionTimeline'].every((fn) => new RegExp(`export (async )?function ${fn}`).test(miniConfessionService)));
check('订阅页四件套存在且 json 标题', subscribeJson.includes('"navigationBarTitleText"') && subscribeWxml.includes('关键词') && subscribeTs.length > 0 && subscribeWxss.length > 0);
check('订阅页：全部 chip 不可删 + 添加关键词弹层 + 删除确认', subscribeWxml.includes('全部') && subscribeWxml.includes('添加关键词') && subscribeTs.includes('deleteSearchSubscription') && /showModal\(/.test(subscribeTs));
check('订阅页：订阅通知按钮走 requestSubscribeMessage（模板未配置静默降级）', subscribeWxml.includes('订阅通知') && subscribeTs.includes('wx.requestSubscribeMessage') && !/SUBSCRIBE_TEMPLATE_ID\s*=\s*''/.test(subscribeTs));
check('订阅页：模板 ID 从后端配置取（getSearchSubscriptionTemplateId + requestSearchSubscription）', subscribeTs.includes('getSearchSubscriptionTemplateId') && subscribeTs.includes('requestSearchSubscription') && subscribeTs.includes('订阅消息模板暂未配置，站内与实时提醒仍会通知你'));
check('im.ts：onSubscriptionWord + subscription_word 白名单', imTs.includes('export function onSubscriptionWord') && imTs.includes("case 'subscription_word'"));
check('app.ts：全局弹窗（原版文案）+ 已读游标 + 跳详情', /onSubscriptionWord\(/.test(appTs) && appTs.includes("title: '订阅通知'") && appTs.includes("content: '你订阅的关键词有新帖了，点击查看！'") && appTs.includes("'subscribe_last_read_sns_id'") && appTs.includes('/pages/post-detail/index?id='));
check('广场页：订阅入口 + onShow WS 幂等连接', squareWxml.includes('bindtap="goSubscribe"') && squareTs.includes("url: '/pages/search/subscribe/index'") && /ensureImConnected/.test(squareTs) && /onShow\(\)[\s\S]*?ensureImConnected/.test(squareTs));

console.log('== 7. 订阅模板字段对齐（真实模板）==');
check('模板配置：searchSubscription 读 WX_SUBSCRIBE_SEARCH_TEMPLATE_ID 并入 tmplIds', /searchSubscription: string \| null/.test(wxSubscribeService) && /WX_SUBSCRIBE_SEARCH_TEMPLATE_ID/.test(wxSubscribeService) && /SUBSCRIBE_TEMPLATE_ORDER[\s\S]*?'jobApply'[\s\S]*?'jobStatus'[\s\S]*?'activityRemind'[\s\S]*?'searchSubscription'[\s\S]*?'communityAudit'/.test(wxSubscribeService) && /tmplIds: this\.buildTmplIds\(/.test(wxSubscribeService));
check('templateIdFor：search_subscription → searchSubscription', /type === 'search_subscription'\) return templates\.searchSubscription/.test(wxSubscribeService));
check('pageFor：search_subscription 跳 post-detail / treehole detail', /pages\/post-detail\/index\?id=/.test(wxSubscribeService) && /pages\/treehole\/detail\/index\?id=/.test(wxSubscribeService) && /payload\.type === 'search_subscription'/.test(wxSubscribeService));
check('payload 结构化字段 job/search', /job\?: \{[\s\S]*?title: string;[\s\S]*?\} \| null;/.test(wxSubscribeService) && /search\?: \{[\s\S]*?keyword: string;[\s\S]*?snippet: string;[\s\S]*?\} \| null;/.test(wxSubscribeService));
check('活动模板字段：thing1=活动名称 / time5=活动时间 / time2=活动开始时间 / thing3=活动地址 / thing4=温馨提示', /thing1: \{ value: truncate\(payload\.activity\?\.title \?\? payload\.title, 20\) \}, \/\/ 活动名称/.test(wxSubscribeService) && /time5: \{ value: end \?/.test(wxSubscribeService) && /time2: \{ value: chineseDate\(/.test(wxSubscribeService) && /thing3: \{ value: truncate\(payload\.activity\?\.location \|\| '待定', 20\) \}, \/\/ 活动地址/.test(wxSubscribeService) && /thing4: \{ value: truncate\(payload\.activity\?\.tip \?\? payload\.content, 20\) \}, \/\/ 温馨提示/.test(wxSubscribeService));
check('兼职报名模板字段：thing4=工种 / thing1=报名项目 / time5=时间', /thing4: \{ value: truncate\(payload\.job\?\.title \?\? payload\.title, 20\) \}, \/\/ 工种/.test(wxSubscribeService) && /thing1: \{ value: truncate\(payload\.content \|\| payload\.title, 20\) \}, \/\/ 报名项目/.test(wxSubscribeService) && /time5: \{ value: time \}/.test(wxSubscribeService));
check('兼职状态模板字段：thing5=工作名称 / thing3=报名状态 / thing7=温馨提示 / time2=报名时间', /thing5: \{ value: truncate\(payload\.job\?\.title \?\? payload\.title, 20\) \}, \/\/ 工作名称/.test(wxSubscribeService) && /thing7: \{ value: truncate\(payload\.content, 20\) \}, \/\/ 温馨提示/.test(wxSubscribeService) && /time2: \{ value: time \}, \/\/ 报名时间/.test(wxSubscribeService) && /phrase2:|time4:/.test(wxSubscribeService) === false);
check('关键词订阅模板字段：thing5=帖子内容 / time7=发帖时间 / thing3=备注', /thing5: \{ value: truncate\(payload\.search\?\.snippet \?\? payload\.content, 20\) \}, \/\/ 帖子内容/.test(wxSubscribeService) && /time7: \{ value: time \}, \/\/ 发帖时间/.test(wxSubscribeService) && /关键词：\$\{keyword\}/.test(wxSubscribeService) && wxSubscribeService.includes('点击查看详情'));
check('notification service 透传 job/search 入订阅消息（不落库）', /job\?: SubscribeNotificationPayload\['job'\]/.test(notificationService) && /search\?: SubscribeNotificationPayload\['search'\]/.test(notificationService) && notificationService.includes('job,') && notificationService.includes('search,'));
check('job.service 四类兼职通知传 job.title', (jobService.match(/job: \{ title: (post|app\.jobPost)\.title \}/g) ?? []).length >= 5);
check('subscription-notify 传 search.keyword/snippet（树洞匿名同口径）', /search: \{ keyword: sub\.keyword, snippet \}/.test(subscriptionNotifyService));
check('前端 SubscribeTemplates + requestSearchSubscription + searchSubscription 读取', /searchSubscription: string \| null/.test(miniSubscribeService) && miniSubscribeService.includes('requestSearchSubscription') && miniSubscribeService.includes("'searchSubscription'"));
check('.env.example 含 WX_SUBSCRIBE_SEARCH_TEMPLATE_ID 与真实模板字段注释', serverEnvExample.includes('WX_SUBSCRIBE_SEARCH_TEMPLATE_ID=') && serverEnvExample.includes('thing4=工种、thing1=报名项目、time5=时间') && serverEnvExample.includes('thing5=工作名称、thing3=报名状态、thing7=温馨提示、time2=报名时间'));

console.log('== 8. 订阅模板 ID 配置化 + 无 ID 降级 ==');
const appConfigService = await read(serverRoot, 'src/modules/app-config/app-config.service.ts');
const adminService = await read(serverRoot, 'src/modules/admin/admin.service.ts');
check('AppConfig 新增 search.subscribe_template_id 覆盖项（env 兜底）', appConfigService.includes("SEARCH_SUBSCRIBE_TEMPLATE_KEY = 'search.subscribe_template_id'") && wxSubscribeService.includes('SEARCH_SUBSCRIBE_TEMPLATE_KEY') && !wxSubscribeService.includes("key: 'search.subscribe_template_id'") && wxSubscribeService.includes('getEffectiveTemplates') && wxSubscribeService.includes('resolveSearchTemplateOverride'));
check('管理员配置白名单含 search.subscribe_template_id 且 updateSetting 校验空串/超长', adminService.includes('SEARCH_SUBSCRIBE_TEMPLATE_KEY') && /APP_CONFIG_KEYS = \[[\s\S]*?SEARCH_SUBSCRIBE_TEMPLATE_KEY/.test(adminService) && adminService.includes('订阅消息模板 ID 不能为空') && adminService.includes('SEARCH_SUBSCRIBE_TEMPLATE_MAX_LENGTH'));
check('通知服务暴露 effective templates（AppConfig 覆盖 → env → null 降级）', /async getSubscribeTemplates\(\)[\s\S]*?getEffectiveTemplates\(\)/.test(notificationService) && /subscribeTemplates\(\)[\s\S]*?await this\.notification\.getSubscribeTemplates\(\)/.test(await read(serverRoot, 'src/modules/notification/notification.controller.ts')));
check('无模板 ID 降级：tmplIds 过滤空值（buildTmplIds 5 键含 communityAudit）+ 发送返回 no_template + 前端无 ID 提示', /private buildTmplIds\(configured: Record<SubscribeTemplateScenarioKey, string \| null>\): string\[\] \{[\s\S]*?\.filter\(\(id\): id is string => !!id\)/.test(wxSubscribeService) && wxSubscribeService.includes("errmsg: 'no_template'") && subscribeTs.includes('订阅消息模板暂未配置，站内与实时提醒仍会通知你') && miniSubscribeService.includes("templates?.searchSubscription ?? null"));
check('无模板 ID 降级：订阅通知按钮不调用 requestSubscribeMessage 直接提示', /onSubscribeNotify[\s\S]*?if \(!tmplId\)[\s\S]*?return;[\s\S]*?wx\.requestSubscribeMessage/.test(subscribeTs));

console.log('== 9. getEffectiveTemplates 行为级（mock 注入 AppConfig / env）==');
try {
  const ts = (await import('typescript')).default;
  const transpiled = ts.transpileModule(wxSubscribeService, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      experimentalDecorators: true,
      emitDecoratorMetadata: false,
    },
  }).outputText;
  const mockRequire = (id) => {
    if (id === '@nestjs/common') {
      return {
        Injectable: () => (cls) => cls,
        Logger: class { warn() {} error() {} log() {} },
      };
    }
    if (id === '@nestjs/config') return {};
    if (id === '../../prisma/prisma.service') return { PrismaService: class {} };
    if (id === './wx-access-token.service') return { WxAccessTokenService: class {} };
    if (id === '../../modules/app-config/app-config.service') {
      return { SEARCH_SUBSCRIBE_TEMPLATE_KEY: 'search.subscribe_template_id' };
    }
    throw new Error(`unexpected require: ${id}`);
  };
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', transpiled)(mockRequire, mod, mod.exports);
  const Service = mod.exports.WxSubscribeMessageService;
  const makeService = ({ envSearch = undefined, row = null, fail = false } = {}) =>
    new Service(
      { get: (key) => (key === 'WX_SUBSCRIBE_SEARCH_TEMPLATE_ID' ? envSearch : undefined) },
      {},
      {
        appConfig: {
          findUnique: async () => {
            if (fail) throw new Error('db down');
            return row;
          },
        },
      },
    );
  const override = await makeService({ envSearch: 'env-tmpl', row: { value: ' override-tmpl ' } }).getEffectiveTemplates();
  check('行为：AppConfig 覆盖优先于 env（trim 后生效且进入 tmplIds）', override.searchSubscription === 'override-tmpl' && override.tmplIds.includes('override-tmpl') && !override.tmplIds.includes('env-tmpl'));
  const fallback = await makeService({ envSearch: 'env-tmpl', row: null }).getEffectiveTemplates();
  check('行为：AppConfig 缺省回退 env', fallback.searchSubscription === 'env-tmpl' && fallback.tmplIds.includes('env-tmpl'));
  const blankRow = await makeService({ envSearch: 'env-tmpl', row: { value: '   ' } }).getEffectiveTemplates();
  check('行为：AppConfig 空白值回退 env', blankRow.searchSubscription === 'env-tmpl');
  const none = await makeService({ envSearch: undefined, row: null }).getEffectiveTemplates();
  check('行为：两者均缺省返回 null 且 tmplIds 无空值', none.searchSubscription === null && none.tmplIds.every((id) => typeof id === 'string' && id.length > 0));
  const dbFail = await makeService({ envSearch: 'env-tmpl', row: null, fail: true }).getEffectiveTemplates();
  check('行为：AppConfig 读取异常回退 env 不阻断', dbFail.searchSubscription === 'env-tmpl');
} catch (e) {
  check(`行为级断言执行异常：${e instanceof Error ? e.message : String(e)}`, false);
}

console.log('== 10. P18-10 搜索/订阅 UI/UX 逆向对齐 ==');
check('搜索框圆角 + 清除图标去文字按钮 + 保留键盘 confirm', contentSearchWxml.includes('search-box') && contentSearchWxml.includes('clear-icon') && contentSearchWxml.includes('catchtap="onClearInput"') && contentSearchWxml.includes('bindconfirm="onConfirm"') && contentSearchWxml.includes('confirm-type="search"') && !/class="search-btn"/.test(contentSearchWxml) && !/catchtap="onConfirm">搜索</.test(contentSearchWxml) && contentSearchWxss.includes('.search-box') && contentSearchWxss.includes('.clear-icon'));
check('清除图标清空 q 并聚焦（丢弃在途请求）', /onClearInput\(\)[\s\S]*?_searchSeq \+= 1[\s\S]*?q: ''[\s\S]*?hasSearched: false[\s\S]*?inputFocus: true/.test(contentSearchTs));
check('热搜胶囊流式布局前 3 高亮（复用主题 token）', contentSearchWxml.includes('hot-item {{item.hot') && contentSearchTs.includes('hot: index < 3') && /\.hot-item\.hot\s*\{[\s\S]*?var\(--yt-primary-light\)[\s\S]*?var\(--yt-primary-dark\)/.test(contentSearchWxss));
check('清空历史先 wx.showModal 确认', /async clearHistoryTap\(\)[\s\S]*?wx\.showModal\([\s\S]*?确定清空所有搜索历史？[\s\S]*?if \(!res\.confirm\) return;[\s\S]*?clearHistory\(\)/.test(contentSearchTs));
check('去独立筛选胶囊；选中 tab 筛选图标两态 + 点当前 tab 切换浮层', !/filter-entry|filter-toggle/.test(contentSearchWxml) && contentSearchWxml.includes('tab-filter-icon') && contentSearchWxml.includes("filterChanged ? 'active' : ''") && /switchType\(e:[\s\S]*?if \(key === this\.data\.type\)[\s\S]*?toggleFilterPanel\(\)/.test(contentSearchTs) && contentSearchWxss.includes('.tab-filter-icon.active'));
check('筛选顶层下拉浮层：遮罩 closeFilter + 限高滚动 + 重置/收起', contentSearchWxml.includes('filter-mask') && contentSearchWxml.includes('catchtap="closeFilter"') && contentSearchWxml.includes('filter-panel') && contentSearchWxml.includes('filter-scroll') && contentSearchWxml.includes('catchtap="resetFilter"') && contentSearchWxml.includes('catchtap="closeFilter">收起') && /\.filter-mask\s*\{[\s\S]*?position: fixed/.test(contentSearchWxss) && /\.filter-panel\s*\{[\s\S]*?position: absolute/.test(contentSearchWxss) && /\.filter-scroll\s*\{[\s\S]*?max-height/.test(contentSearchWxss) && contentSearchTs.includes('closeFilter()') && contentSearchTs.includes('toggleFilterPanel()'));
check('选筛选项保持浮层展开并后台重查（keepFilter）', /tapFilterOption[\s\S]*?runSearch\(\{ keepFilter: true \}\)/.test(contentSearchTs) && /resetFilter[\s\S]*?runSearch\(\{ keepFilter: true \}\)/.test(contentSearchTs) && /runSearch\(opts\?: \{ keepFilter\?: boolean \}\)[\s\S]*?opts\?\.keepFilter \? \{\} : \{ filterVisible: false \}/.test(contentSearchTs) && /toggleFilterPanel\(\)[\s\S]*?inputFocus: false/.test(contentSearchTs));
check('富卡片 TS 预计算字段齐全 + 缩略图≤3 + 高亮分段', ['PostResultView', 'isAnonymous', 'nickname', 'avatarChar', 'contentSegments', 'thumbs', 'imgClass', 'boardName', 'platformPublished', 'likeCount', 'liked', 'commentCount', 'timeText'].every((k) => contentSearchTs.includes(k)) && contentSearchTs.includes('images.slice(0, 3)') && contentSearchTs.includes('toPostResultView') && contentSearchWxml.includes('post-card') && contentSearchWxml.includes('post-thumb') && contentSearchWxml.includes('lazy-load') && contentSearchWxml.includes('board-tag') && contentSearchWxml.includes('seg-hit'));
check('富卡片操作行：点赞乐观更新 + 评论 focus=1 进详情', /tapPostLike[\s\S]*?const nextLiked = !post\.liked[\s\S]*?await toggleLike\(id\)/.test(contentSearchTs) && contentSearchWxml.includes('catchtap="tapPostLike"') && contentSearchWxml.includes('data-focus="1"') && contentSearchWxml.includes('catchtap="openPost"') && contentSearchTs.includes('focus=1'));
const searchTradeBlock = contentSearchWxml.match(/<block wx:elif="\{\{type === 'trade'\}\}">[\s\S]*?<\/block>/)?.[0] ?? '';
check('媒体三列贴片 / 闲置两列图卡（无价格）+ 无封面字符占位', contentSearchWxml.includes('media-grid') && contentSearchWxml.includes('trade-grid') && contentSearchWxml.includes('media-placeholder') && contentSearchWxml.includes('trade-placeholder') && contentSearchWxss.includes('repeat(3, 1fr)') && contentSearchWxss.includes('repeat(2, 1fr)') && searchTradeBlock.length > 0 && !/价格|￥|¥/.test(searchTradeBlock) && !/价格/.test(contentSearchTs));
check('保留树洞/兼职/社团分支 + 游标/请求序号', contentSearchWxml.includes("resultKind === 'treehole'") && contentSearchWxml.includes('openJob') && contentSearchWxml.includes('openSociety') && contentSearchTs.includes('nextCursor') && contentSearchTs.includes('_searchSeq'));
check('P21-04 本校不足回退全网：后端 localFallback（posts/society/job）+ 前端提示与翻页沿用 all', searchService.includes('localFallback: true') && searchService.includes('skipRecordSearch: true') && searchService.includes('localFallback?: boolean') && confessionService.includes('skipRecordSearch?: boolean') && miniConfessionService.includes('localFallback?: boolean') && contentSearchWxml.includes('本校内容不足，以下展示全网') && contentSearchTs.includes('localFallback: postFallback') && contentSearchTs.includes('this._fallbackToAll ? \'all\' : requestedRange') && contentSearchTs.includes('_fallbackToAll = false'));
check('P21-04 搜索卡片视频角标（isVideo 预计算 + 媒体/闲置/帖子三处 WXML + CSS）', contentSearchTs.includes('isVideo: !!post.videoUrl') && contentSearchTs.includes('isVideo: boolean') && (contentSearchWxml.match(/search-video-badge/g) ?? []).length === 3 && contentSearchWxss.includes('.search-video-badge') && contentSearchWxss.includes('.local-fallback-tip'));
check('订阅页单页结构：标题+订阅通知 / chips / 提示 / 帖流，无 mode 分支', subscribeWxml.includes('subscribe-box') && subscribeWxml.includes('header-title') && subscribeWxml.includes('notify-btn') && subscribeWxml.includes('subscribe-box') && subscribeWxml.includes('tips-box') && subscribeWxml.includes('timelinePosts') && !/mode === /.test(subscribeWxml) && !/openTimeline/.test(subscribeWxml) && !/openTimeline/.test(subscribeTs));
check('订阅页切词不 navigateTo：selectKeyword 改 selectedId 并用 _timelineSeq 重拉', subscribeWxml.includes('catchtap="selectKeyword"') && /selectKeyword\(e:[\s\S]*?selectedId: id[\s\S]*?void this\.reloadTimeline\(\)/.test(subscribeTs) && subscribeTs.includes('_timelineSeq') && subscribeTs.includes('getSearchSubscriptionTimeline(this.data.selectedId') && !/wx\.navigateTo/.test(subscribeTs));
check('订阅页兼容 ?id=；删除选中回退全部；新增成功选中新词', subscribeTs.includes('options?.id') && subscribeTs.includes("selectedId: rawId") && subscribeTs.includes("nextId = 'all'") && subscribeTs.includes("nextKeyword = '全部'") && subscribeTs.includes('selectedId: found.id') && subscribeTs.includes('selectedKeyword: found.keyword'));
check('添加关键词底部半屏弹层（取消/保存 + focus 独立变量 + maxlength=30）', subscribeWxml.includes('sheet-mask') && subscribeWxml.includes('add-sheet') && subscribeWxml.includes('focus="{{inputFocus}}"') && subscribeWxml.includes('maxlength="30"') && subscribeWxml.includes('>取消<') && subscribeWxml.includes('>保存<') && subscribeTs.includes('inputFocus: false') && /\.sheet-mask\s*\{[\s\S]*?align-items: flex-end/.test(subscribeWxss));
check('消息通知权限 wx.openSetting + 模板未配置提示原文保留', subscribeWxml.includes('消息通知权限') && subscribeWxml.includes('catchtap="onOpenSetting"') && subscribeTs.includes('wx.openSetting({})') && subscribeTs.includes('订阅消息模板暂未配置，站内与实时提醒仍会通知你'));
check('全部/选中词高亮 + 分隔线空态/加载/没有更多', /\.chip\.active\s*\{[\s\S]*?--color-theme/.test(subscribeWxss) && subscribeWxml.includes("selectedId === 'all' ? 'active'") && subscribeWxml.includes("selectedId === item.id ? 'active'") && subscribeWxml.includes('placeholder-box') && subscribeWxml.includes('placeholder-line') && subscribeTs.includes('加载中…') && subscribeTs.includes('暂无命中内容') && subscribeTs.includes('没有更多内容'));
check('post-card 复用 + 匿名守卫 + 游标翻页保留', subscribeWxml.includes('<post-card') && subscribeTs.includes('bindAnonymousContentVisibility') && subscribeTs.includes('timelineNextCursor') && subscribeTs.includes('loadMoreTimeline'));

console.log(`\nsearch-subscribe static smoke: ${pass} passed / ${fail} failed`);
if (fail > 0) process.exitCode = 1;