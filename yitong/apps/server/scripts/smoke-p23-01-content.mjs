/* eslint-disable no-console */
/**
 * P23-01 内容运营深化（趋势榜单 / 话题聚合 / 活动订阅推送增强）静态契约 smoke。
 * 纯静态断言：不起 server、不碰库、不改数据。
 *
 * 覆盖：
 *   - 后端 hot：/hot/topics、/hot/activities、/hot/communities 路由/DTO/类型/口径（computeHeat、
 *     postVisibilityFilter、近 7 天窗口、活动状态与圈子可见性、圈子 ACTIVE 公开、AppConfig 置顶）
 *   - 后端通知：activity_* 进入 CATEGORY_TYPE_MAP（apply/system 互斥）、createOnce 幂等、
 *     活动发布/关键信息变更触发感兴趣+参与人通知（dedupKey + activity_notify WS 帧）
 *   - 现有关键词订阅链路不回归（SubscriptionNotifyService 保留）
 *   - 前端：services/hot 新增三接口；热榜页趋势区块；广场校园趋势；搜索页话题入口；
 *     新增 pages/hot/topics/index、pages/hot/topic/index（四件套 + app.json 分包路由 + 主题/暗色/WXML 合规）
 *
 * 用法：node apps/server/scripts/smoke-p23-01-content.mjs
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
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
  while ((m = tagRe.exec(noComments)) !== null) {
    const [, closing, tag, , selfClose] = m;
    if (selfClose === '/') continue;
    if (closing === '/') {
      const top = stack.pop();
      if (top !== tag) return false;
    } else {
      stack.push(tag);
    }
  }
  return stack.length === 0;
}

const [
  hotController, hotService, hotDto, hotTypes,
  notificationService, activityService, subscriptionNotifyService,
  confessionService,
  appJson,
  hotServiceFront, hotPageTs, hotPageWxml, hotPageWxss,
  squareTs, squareWxml, squareWxss,
  contentSearchTs, contentSearchWxml,
  topicsJson, topicsTs, topicsWxml, topicsWxss,
  topicJson, topicTs, topicWxml, topicWxss,
] = await Promise.all([
  read(serverRoot, 'src/modules/hot/hot.controller.ts'),
  read(serverRoot, 'src/modules/hot/hot.service.ts'),
  read(serverRoot, 'src/modules/hot/dto.ts'),
  read(serverRoot, 'src/modules/hot/types.ts'),
  read(serverRoot, 'src/modules/notification/notification.service.ts'),
  read(serverRoot, 'src/modules/activity/activity.service.ts'),
  read(serverRoot, 'src/modules/search/subscription-notify.service.ts'),
  read(serverRoot, 'src/modules/confession/confession.service.ts'),
  read(miniRoot, 'app.json'),
  read(miniRoot, 'services/hot.ts'),
  read(miniRoot, 'pages/hot/index.ts'),
  read(miniRoot, 'pages/hot/index.wxml'),
  read(miniRoot, 'pages/hot/index.wxss'),
  read(miniRoot, 'pages/square/index.ts'),
  read(miniRoot, 'pages/square/index.wxml'),
  read(miniRoot, 'pages/square/index.wxss'),
  read(miniRoot, 'pages/content-search/index.ts'),
  read(miniRoot, 'pages/content-search/index.wxml'),
  read(miniRoot, 'pages/hot/topics/index.json'),
  read(miniRoot, 'pages/hot/topics/index.ts'),
  read(miniRoot, 'pages/hot/topics/index.wxml'),
  read(miniRoot, 'pages/hot/topics/index.wxss'),
  read(miniRoot, 'pages/hot/topic/index.json'),
  read(miniRoot, 'pages/hot/topic/index.ts'),
  read(miniRoot, 'pages/hot/topic/index.wxml'),
  read(miniRoot, 'pages/hot/topic/index.wxss'),
]);

const appConfig = JSON.parse(appJson);
const routes = new Set([
  ...appConfig.pages,
  ...(appConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);
const hotSubpackage = (appConfig.subPackages ?? []).find((s) => s.root === 'pages/hot');

console.log('== 1. 后端：趋势榜单接口 ==');
check('hot.controller：新增 topics / activities / communities 三路由', ['topics', 'activities', 'communities'].every((r) => hotController.includes(`@Get('${r}')`)));
check('hot.controller：topics/activities 取 req.user!.uid，communities 公开榜单', /@Get\('topics'\)[\s\S]*?req\.user!\.uid/.test(hotController) && /@Get\('activities'\)[\s\S]*?req\.user!\.uid/.test(hotController) && /@Get\('communities'\)[\s\S]*?this\.hot\.communities\(q\)/.test(hotController));
check('hot.dto：三组 limit 校验 1~20 默认 10', ['HotTopicsQueryDto', 'HotActivitiesQueryDto', 'HotCommunitiesQueryDto'].every((name) => hotDto.includes(`export class ${name}`)) && (hotDto.match(/@Min\(1\)\s*\n\s*@Max\(20\)/g) ?? []).length >= 4);
check('hot.types：趋势榜单 VO 字段齐全', ['HotTopicItemVo', 'HotActivityItemVo', 'HotCommunityItemVo'].every((k) => hotTypes.includes(k)) && ['recentPostCount:', 'heat:', 'pinned:', 'interestCount:', 'approvedCount:', 'memberCount:', 'activityScore:'].every((k) => hotTypes.includes(k)));

check('topics：resolveFeedCommunityId + 近 7 天窗口 + POST 可见性口径 + computeHeat 聚合', hotService.includes('async topics(') && hotService.includes("TREND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000") && /topics[\s\S]*?resolveFeedCommunityId\(uid, q\.communityId \?\? null\)/.test(hotService) && /topicId: \{ in: topics\.map[\s\S]*?PostStatus\.APPROVED[\s\S]*?PostVisibility\.PUBLIC[\s\S]*?deletedAt: null[\s\S]*?this\.publication\.postVisibilityFilter\(communityId\)/.test(hotService) && /heatByTopic\.set[\s\S]*?this\.computeHeat\(/.test(hotService));
check('topics：空话题不返回、仅 PUBLISHED 话题、近 7 天帖才计热度', hotService.includes("where: { status: TopicStatus.PUBLISHED }") && hotService.includes('if (postCount === 0) continue;') && hotService.includes('if (p.createdAt.getTime() < since) continue;'));
check('activities：仅 PUBLISHED/UPCOMING/ONGOING + 平台/本圈可见性', /activities[\s\S]*?ActivityStatus\.PUBLISHED, ActivityStatus\.UPCOMING, ActivityStatus\.ONGOING/.test(hotService) && hotService.includes('scope: ActivityScope.PLATFORM') && hotService.includes('scope: ActivityScope.COMMUNITY, communityId'));
check('activities：热度=感兴趣×3+报名×2+近7天发布5，INTERESTED/APPROVED 分组', hotService.includes('interestCount * 3 + approvedCount * 2 + recentBoost') && hotService.includes('state: ActivityInterestState.INTERESTED') && hotService.includes('status: ActivityEnrollmentStatus.APPROVED') && hotService.includes('const recentBoost = publishedAt.getTime() >= since ? 5 : 0;'));
check('communities：仅 ACTIVE 未删除公开圈子 + 近 7 天活跃度公式', hotService.includes('where: { status: CommunityStatus.ACTIVE, deletedAt: null }') && hotService.includes('(recentPostCount * 3 + c.memberCount * 0.1)') && hotService.includes("by: ['communityId']"));
check('运营置顶：AppConfig hot.trend_pinned 按 kind 置顶并带 pinned 标记', hotService.includes("TREND_PINNED_KEY = 'hot.trend_pinned'") && hotService.includes('private async readTrendPinned(') && hotService.includes('private applyPinned<') && (hotService.match(/readTrendPinned\('/g) ?? []).length === 3);

console.log('== 2. 后端：订阅推送增强 + 通知分类 ==');
check('NotificationType 新增 activity_published', notificationService.includes("ACTIVITY_PUBLISHED: 'activity_published'"));
check('CATEGORY_TYPE_MAP：activity_* 进 apply/system 分类', ['activity_enroll_success', 'activity_review_pass', 'activity_waitlisted', 'activity_info_changed', 'activity_cancelled', 'activity_reminder', 'activity_published'].every((t) => notificationService.includes(`'${t}'`)) && /apply: \[[\s\S]*?activity_enroll_success[\s\S]*?\]/.test(notificationService) && /system: \[[\s\S]*?activity_info_changed[\s\S]*?activity_published[\s\S]*?\]/.test(notificationService));
check('createOnce：按 (userId,type,targetType,targetId,extraId) 查重并返回 created', notificationService.includes('async createOnce(') && notificationService.includes('extraId: dedupKey') && notificationService.includes('if (existed) return { created: false, notification: existed };'));
check('activity.create(publish=true) + publish() 触发感兴趣上线通知', /if \(publish\) void this\.notifyInterestedPublished\(activity\);/.test(activityService) && /const updated = await this\.prisma\.activity\.update\(\{[\s\S]*?status: ActivityStatus\.PUBLISHED[\s\S]*?\}\);\s*\n\s*void this\.notifyInterestedPublished\(updated\);/.test(activityService));
check('activity.update 关键信息变更（含标题/时间/地点/链接）触发参与人+感兴趣通知', /const importantChanged =[\s\S]*?activity\.title !== dto\.title\.trim\(\)[\s\S]*?activity\.startTime\?\.getTime\(\) !== startTime\?\.getTime\(\)[\s\S]*?joinLink/.test(activityService) && activityService.includes('void this.notifyActivityChanged(updated);'));
check('活动通知：去重指纹 dedupKey + createOnce + activity_notify WS 帧', activityService.includes('private activityChangeDedupKey(') && activityService.includes('activity_change:${activity.id}:${digest}') && activityService.includes('activity_publish:${activity.id}') && activityService.includes('dedupKey: opts.dedupKey') && activityService.includes("type: 'activity_notify'") && activityService.includes('this.gateway?.sendToUser(userId'));
check('活动通知：感兴趣过滤 INTERESTED（发布）/ 参与人 APPROVED（变更），跳过发起人', activityService.includes('state: ActivityInterestState.INTERESTED') && activityService.includes('status: ActivityEnrollmentStatus.APPROVED') && activityService.includes('row.userId !== activity.initiatorId'));
check('关键词订阅链路保留（SubscriptionNotifyService 未移除、发帖触发保留）', subscriptionNotifyService.includes('export class SubscriptionNotifyService') && subscriptionNotifyService.includes("type: 'subscription_word'") && /this\.subscriptionNotify\.schedule\(/.test(confessionService));

console.log('== 3. 前端：服务层 + 热榜页趋势 ==');
check('services/hot 新增三接口与类型', ['export function getHotTopics(', 'export function getHotActivities(', 'export function getHotCommunities(', '/hot/topics', '/hot/activities', '/hot/communities', 'export interface HotTopicItemVo', 'export interface HotActivityItemVo', 'export interface HotCommunityItemVo'].every((s) => hotServiceFront.includes(s)));
check('热榜页：第四段锚点「话题趋势」+ 四段 measureSections', hotPageWxml.includes('id="hotTrend"') && hotPageTs.includes("{ id: 'hotTrend', icon: '↗', name: '话题趋势' }") && hotPageTs.includes("const ids = ['hotTen', 'hotTrend', 'hotTopic', 'hotHistory']") && hotPageTs.includes('void this.loadTrends();'));
check('热榜页：趋势区三卡（热门话题/热门活动/热门圈子）+ 入口跳转', ['热门话题', '热门活动', '热门圈子'].every((t) => hotPageWxml.includes(t)) && hotPageTs.includes('goTopicsPlaza()') && hotPageTs.includes('/pages/hot/topics/index') && hotPageTs.includes('/pages/activity/detail/index?id=') && hotPageTs.includes('/pages/community/list/index?id='));
check('热榜页：趋势加载/失败/空态齐全 + 下拉刷新含 loadTrends', hotPageTs.includes('trendLoading') && hotPageTs.includes('trendFailed') && hotPageWxml.includes('暂无热门话题') && hotPageWxml.includes('暂无热门活动') && hotPageWxml.includes('暂无热门圈子') && /onPullDownRefresh\(\)[\s\S]*?this\.loadTrends\(\)/.test(hotPageTs));
const hotPageWxssNoComments = hotPageWxss.replace(/\/\*[\s\S]*?\*\//g, '');
check('热榜页：WXML 零方法调用/字面量 + WXSS 无硬编码主色/fixed', !/\.(indexOf|map|filter|slice|trim|join|toFixed)\(/.test(hotPageWxml) && !hotPageWxml.includes('|| []') && !hotPageWxml.includes('|| {}') && !hotPageWxssNoComments.includes('#F9C801') && !hotPageWxssNoComments.includes('#FF6B6B') && !/position:\s*fixed/.test(hotPageWxssNoComments) && assertBalancedWxml('pages/hot/index.wxml', hotPageWxml));

console.log('== 4. 前端：广场/搜索入口 + 话题聚合页 ==');
check('广场：校园趋势区块（话题/活动/圈子）并保留 7 项快捷宫格', squareWxml.includes('trend-section') && squareWxml.includes('校园趋势') && squareTs.includes('getHotTopics(') && squareTs.includes('getHotActivities(') && squareTs.includes('getHotCommunities(') && (squareWxml.match(/class="quick-item"/g) ?? []).length === 7);
check('广场：WXML 合规 + WXSS 主题 token（无新增图片/无固定底栏）', !/\.(indexOf|map|filter|slice|trim|join|toFixed)\(/.test(squareWxml) && !squareWxml.includes('|| []') && assertBalancedWxml('pages/square/index.wxml', squareWxml) && squareWxss.includes('.trend-section') && !squareWxss.includes('#FF6B6B'));
check('搜索页：话题广场入口', contentSearchWxml.includes('topic-entry') && contentSearchWxml.includes('bindtap="goTopics"') && contentSearchTs.includes('goTopics()') && contentSearchTs.includes("url: '/pages/hot/topics/index'"));
check('app.json：pages/hot 分包新增 topics/index + topic/index 路由且四件套齐全', Boolean(hotSubpackage) && hotSubpackage.pages.includes('topics/index') && hotSubpackage.pages.includes('topic/index') && routes.has('pages/hot/topics/index') && routes.has('pages/hot/topic/index') && ['json', 'ts', 'wxml', 'wxss'].every((ext) => existsSync(path.join(miniRoot, `pages/hot/topics/index.${ext}`)) && existsSync(path.join(miniRoot, `pages/hot/topic/index.${ext}`))));
check('话题广场页：复用 listTopics/listActivityTopics + 两 tab + 空/错态 + 主题根', topicsTs.includes('listTopics()') && topicsTs.includes('listActivityTopics()') && topicsWxml.includes('校园话题') && topicsWxml.includes('活动专题') && topicsWxml.includes('暂无校园话题') && topicsWxml.includes('加载失败，点击重试') && /class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"/.test(topicsWxml) && topicsJson.includes('"navigationBarTitleText"'));
check('话题详情页：topic 分页（getTopic）+ activity 专题（getActivityTopic）+ post-card + 空/错态 + 触底分页', topicTs.includes('getTopic(') && topicTs.includes('getActivityTopic(') && topicTs.includes('onReachBottom') && topicTs.includes('loadMore') && topicTs.includes('暂无相关帖子') && topicTs.includes('没有更多了') && topicWxml.includes('<post-card') && topicWxml.includes('{{errorText}}') && topicWxml.includes('bindtap="retry"') && topicJson.includes('post-card'));
check('新增两页：WXML 合规/平衡 + WXSS 仅主题 token（暗色/无 fixed）+ 主题绑定', [topicsWxml, topicWxml].every((w) => !/\.(indexOf|map|filter|slice|trim|join|toFixed)\(/.test(w) && !w.includes('|| []') && !w.includes('|| {}') && assertBalancedWxml('topic-page', w)) && [topicsWxss, topicWxss].every((c) => c.includes('var(--color-theme)') && c.includes('var(--color-bg-1)') && !/position:\s*fixed/.test(c) && !/#F9C801/i.test(c)) && topicsTs.includes('bindThemePage(this)') && topicTs.includes('bindThemePage(this)') && topicsWxss.includes('.theme-dark') && topicWxss.includes('.theme-dark'));
check('新增页面不引用本地新增图片资源（仅服务端封面/首字占位）', !/\/assets\//.test(topicsWxml) && !/\/assets\//.test(topicWxml) && !/\/assets\//.test(hotPageWxml.match(/<view id="hotTrend"[\s\S]*?<!-- ========== 热门版块/)?.[0] ?? '') && squareWxml.includes('trend-') && !/trend[\s\S]*\/assets\/tabbar\/hot/.test(squareWxml));

console.log(`\np23-01 content static smoke: ${pass} passed / ${fail} failed`);
if (fail > 0) process.exitCode = 1;
