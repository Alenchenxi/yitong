/* eslint-disable no-console */
/**
 * P24-02 WS 实时推送补全静态契约 smoke。
 * 纯静态断言：不起 server、不碰库。
 *
 * 覆盖：
 *   - 后端：NotificationService 帧映射（comment/like/reward/party/party_chat/notify）
 *     与匿名红线（无 actor uid/openid/头像）；创建后推送且 WS 失败不影响落库；
 *     createAndAwaitSubscribe 同样推送；已有专用帧（subscription_word/activity_notify/errand_order）不重复；
 *     新帖/新闲置（new_post/new_trade）仅推同圈关注者 + 非匿名已审核公开 + 拉黑隔离；
 *     confession 四处发帖入口挂载；party_chat 定向通知每成员；
 *   - 前端：services/im.ts 白名单新增帧 + 既有帧保留；app.ts 全局提示（弹窗跳转/轻 toast/去重/当前页不打扰）；
 *     不改 app.json/WXML/不新增图片资源。
 *
 * 用法：node apps/server/scripts/smoke-p24-02-ws.mjs
 */
import { readFile } from 'node:fs/promises';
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

const [
  notificationService,
  confessionService,
  partyService,
  subscriptionNotifyService,
  activityService,
  errandService,
  chatService,
  imTs,
  appTs,
  appJson,
  smokeP23,
] = await Promise.all([
  read(serverRoot, 'src/modules/notification/notification.service.ts'),
  read(serverRoot, 'src/modules/confession/confession.service.ts'),
  read(serverRoot, 'src/modules/party/party.service.ts'),
  read(serverRoot, 'src/modules/search/subscription-notify.service.ts'),
  read(serverRoot, 'src/modules/activity/activity.service.ts'),
  read(serverRoot, 'src/modules/errand/errand.service.ts'),
  read(serverRoot, 'src/modules/chat/chat.service.ts'),
  read(miniRoot, 'services/im.ts'),
  read(miniRoot, 'app.ts'),
  read(miniRoot, 'app.json'),
  read(serverRoot, 'scripts/smoke-p23-01-content.mjs'),
]);

console.log('== 1. 后端：帧映射与匿名红线 ==');
check(
  '评论/点赞/赞赏映射 comment/like/reward',
  /\[NotificationType\.POST_COMMENT\]: 'comment'/.test(notificationService) &&
    /\[NotificationType\.COMMENT_REPLY\]: 'comment'/.test(notificationService) &&
    /\[NotificationType\.COMMENT_MENTION\]: 'comment'/.test(notificationService) &&
    /\[NotificationType\.POST_LIKE\]: 'like'/.test(notificationService) &&
    /\[NotificationType\.COMMENT_LIKE\]: 'like'/.test(notificationService) &&
    /\[NotificationType\.POST_REWARD\]: 'reward'/.test(notificationService) &&
    /\[NotificationType\.COMMENT_REWARD\]: 'reward'/.test(notificationService),
);
check(
  '攒局事件 party / 攒局私聊 party_chat / 通用 notify 映射',
  /party_join: 'party'/.test(notificationService) &&
    /party_comment: 'party'/.test(notificationService) &&
    /party_disband: 'party'/.test(notificationService) &&
    /party_chat: 'party_chat'/.test(notificationService) &&
    /post_follow: 'notify'/.test(notificationService),
);
check(
  '已有专用帧类型不重复映射（search_subscription/activity_*/errand_*/job_*）',
  !/SEARCH_SUBSCRIPTION.*'notify'/.test(notificationService) &&
    !/ACTIVITY_PUBLISHED.*'notify'/.test(notificationService) &&
    !/ERRAND_.*'notify'/.test(notificationService) &&
    !/JOB_APPLY.*'notify'/.test(notificationService) &&
    notificationService.includes('search_subscription / activity_* 已有各自专用 WS 帧'),
);
check(
  '帧构造白名单字段、匿名来源头像恒空、不含 actor uid/openid/authorId 字段',
  notificationService.includes('export function buildRealtimePushFrame') &&
    /actorAvatarUrl: senderAnonymous \? null : \(n\.actorAvatarUrl \?\? null\)/.test(notificationService) &&
    !/actorUid:/.test(notificationService.slice(notificationService.indexOf('export interface RealtimePushFrame'), notificationService.indexOf('export interface CreateNotificationParams'))) &&
    !/openid/.test(notificationService.slice(notificationService.indexOf('export interface RealtimePushFrame'), notificationService.indexOf('export interface CreateNotificationParams'))) &&
    !/authorId/.test(notificationService.slice(notificationService.indexOf('export interface RealtimePushFrame'), notificationService.indexOf('export interface CreateNotificationParams'))),
);
check(
  'NotificationService 注入可选 ChatGateway，create/createAndAwaitSubscribe 落库后推送',
  /@Optional\(\) private readonly gateway\?: ChatGateway/.test(notificationService) &&
    /this\.pushRealtime\(notification\);\s*\n\s*void this\.trySendSubscribeMessage/.test(notificationService) &&
    /this\.pushRealtime\(notification\);\s*\n\s*const subscribe = await this\.trySendSubscribeMessage/.test(notificationService) &&
    notificationService.includes('this.gateway.sendToUser(notification.userId, frame)'),
);
check(
  'WS 推送失败不影响站内通知（try/catch 告警）',
  /private pushRealtime\([\s\S]*?try \{[\s\S]*?this\.gateway\.sendToUser[\s\S]*?\} catch \(e\)[\s\S]*?realtime ws push skipped/.test(
    notificationService,
  ),
);

console.log('== 2. 后端：新帖 / 新闲置关注者推送 ==');
check(
  'pushPostPublished 仅公开已审核非匿名未删帖（匿名红线）',
  /async pushPostPublished[\s\S]*?status: PostStatus\.APPROVED[\s\S]*?visibility: PostVisibility\.PUBLIC[\s\S]*?isAnonymous: false/.test(
    notificationService,
  ) && /deletedAt: null/.test(notificationService),
);
check(
  '仅推给同圈关注者：排除作者本人、同 activeCommunityId、未删号、限 500、过滤拉黑',
  /followeeId: post\.authorId/.test(notificationService) &&
    /followerId: \{ not: post\.authorId \}/.test(notificationService) &&
    /follower: \{ deletedAt: null, activeCommunityId: post\.communityId \}/.test(notificationService) &&
    /take: 500/.test(notificationService) &&
    /userBlock\.findMany/.test(notificationService) &&
    /blockedPeers/.test(notificationService),
);
check(
  '闲置分区帖子推 new_trade，普通帖推 new_post；帧不含 authorId',
  /const isTrade = post\.board\?\.groupId === TRADE_GROUP_ID/.test(notificationService) &&
    /type: isTrade \? 'new_trade' : 'new_post'/.test(notificationService) &&
    /import \{ TRADE_GROUP_ID \} from '\.\.\/confession\/trade'/.test(notificationService) &&
    /export interface PostPublishedPushFrame[\s\S]*?postId: string;[\s\S]*?authorNickname: string \| null;[\s\S]*?ts: number;\s*\}/.test(
      notificationService,
    ) &&
    !(/export interface PostPublishedPushFrame \{([\s\S]*?)\n\}/.exec(notificationService)?.[1] ?? '').includes('authorId'),
);
check(
  'schedulePostPublished 异步 setImmediate + 失败仅告警不抛出',
  /schedulePostPublished\([\s\S]*?setImmediate\(\(\) => \{[\s\S]*?void this\.pushPostPublished\(params\)\.catch/.test(
    notificationService,
  ),
);
check(
  '发帖三处入口（创建/异步图片审核通过/草稿私密转公开）均挂载 schedulePostPublished（P24-01 已移除定时发布）',
  (confessionService.match(/schedulePostPublished\?\.\(/g) ?? []).length === 3 &&
    /createPost[\s\S]*?schedulePostPublished/.test(confessionService) &&
    /onMediaCheckApproved[\s\S]*?schedulePostPublished/.test(confessionService) &&
    /updated\.visibility === 'PUBLIC'[\s\S]*?schedulePostPublished/.test(confessionService),
);
check(
  '发帖关键词订阅链路保留（SubscriptionNotifyService + subscription_word 不回归）',
  subscriptionNotifyService.includes("type: 'subscription_word'") &&
    /this\.subscriptionNotify\.schedule\(/.test(confessionService),
);

console.log('== 3. 后端：攒局私聊定向帧与既有帧保留 ==');
check(
  'party_chat 按在册成员逐个写通知（每人一条定向帧，发送方除外）',
  /const targets = party\.members\s*\n?\s*\.filter\(\(m\) => m\.status === PartyMemberStatus\.ACTIVE && m\.userId !== uid\)/.test(
    partyService,
  ) &&
    /type: PARTY_NOTIFY\.CHAT/.test(partyService) &&
    /await Promise\.all\([\s\S]*?notifyOne\(targetUid/.test(partyService),
);
check(
  'activity_notify / errand_order / 私聊 msg+unread-update 既有推送保留',
  activityService.includes("type: 'activity_notify'") &&
    /this\.gateway\?\.sendToUser\(userId,\s*\{\s*type: 'activity_notify'/.test(activityService) &&
    /this\.gateway\?\.sendToUser\(userId, \{\s*type: 'errand_order'/.test(errandService) &&
    /type: 'unread-update'/.test(chatService) &&
    /type: 'msg'/.test(chatService),
);
check('p23-01 静态 smoke 既有断言文案未被破坏', smokeP23.includes("activityService.includes(\"type: 'activity_notify'\")"));

console.log('== 4. 前端：im.ts 白名单与既有行为 ==');
check(
  'im.ts 新增 onRealtimePush / RealtimePushPayload（P31 补 errand_order 帧）',
  imTs.includes('export function onRealtimePush') &&
    imTs.includes('export interface RealtimePushPayload') &&
    /export type RealtimePushType =\s*\| 'new_post'[\s\S]*?\| 'activity_notify'[\s\S]*?\| 'errand_order';/.test(imTs) &&
    /case 'errand_order':\s*handleRealtimePush\(m\);/.test(imTs),
);
check(
  'im.ts 白名单含新帧：new_post/new_trade/comment/like/reward/party/party_chat/notify/activity_notify',
  ['new_post', 'new_trade', 'comment', 'like', 'reward', 'party', 'party_chat', 'notify', 'activity_notify'].every(
    (t) => imTs.includes(`case '${t}':`),
  ) && /case 'new_post':[\s\S]*?handleRealtimePush\(m\);/.test(imTs),
);
check(
  'im.ts 既有帧行为保留（login/ping/msg/unread-update/read-update/room-msg/subscription_word/job-message）',
  ['login_ok', 'login_failed', 'pong', 'msg', 'msg-revoke', 'unread-update', 'read-update', 'room-msg', 'room-revoke', 'subscription_word', 'job-message'].every(
    (t) => imTs.includes(`case '${t}'`) || imTs.includes(t),
  ) && imTs.includes('onSubscriptionWordCb?.('),
);
check(
  'im.ts 归一化容错缺省字段，不把未知字段透传为真实 uid',
  /function handleRealtimePush\(m: WsMessage\)/.test(imTs) &&
    /notificationId: str\(m\.notificationId\) \|\| str\(m\.id\)/.test(imTs) &&
    /senderAnonymous: m\.senderAnonymous === true/.test(imTs),
);

console.log('== 5. 前端：app.ts 全局提示与跳转 ==');
check(
  'app.ts 注册 onRealtimePush 并委托 handleRealtimePush',
  /import \{ onSubscriptionWord, onRealtimePush, type RealtimePushPayload \} from '\.\/services\/im'/.test(appTs) &&
    /onRealtimePush\(\(payload\) => this\.handleRealtimePush\(payload\)\)/.test(appTs) &&
    /handleRealtimePush\(payload: RealtimePushPayload\)/.test(appTs),
);
check(
  'new_post/new_trade 弹窗确认跳帖子详情；activity_notify 弹窗确认跳活动详情',
  /payload\.type === 'new_post' \|\| payload\.type === 'new_trade'[\s\S]*?wx\.showModal[\s\S]*?\/pages\/post-detail\/index\?id=/.test(appTs) &&
    /payload\.type === 'activity_notify'[\s\S]*?wx\.showModal[\s\S]*?\/pages\/activity\/detail\/index\?id=/.test(appTs),
);
check(
  '互动/攒局/通用通知走轻 toast（不阻塞）',
  /const toastTitle = title \|\| content \|\| '你有新消息'/.test(appTs) &&
    /wx\.showToast\(\{[\s\S]*?icon: 'none'/.test(appTs),
);
check(
  '去重窗口 + 当前已在目标页不重复提示（post-detail/activity-detail/party_chat）',
  appTs.includes('REALTIME_PUSH_DEDUP_WINDOW_MS = 8000') &&
    /recentRealtimePush\.get\(dedupKey\)/.test(appTs) &&
    /top\.route === 'pages\/post-detail\/index' && top\.id === payload\.postId/.test(appTs) &&
    /top\.route === 'pages\/activity\/detail\/index' && top\.id === payload\.activityId/.test(appTs) &&
    /top\.route === 'pages\/party\/detail\/index' && top\.id === payload\.partyId/.test(appTs),
);
check(
  'app.ts subscription_word 原逻辑保留（标题/文案/已读游标/跳详情）',
  /onSubscriptionWord\(/.test(appTs) &&
    appTs.includes("title: '订阅通知'") &&
    appTs.includes("content: '你订阅的关键词有新帖了，点击查看！'") &&
    appTs.includes("'subscribe_last_read_sns_id'"),
);
check(
  '未改 app.json 路由、未新增图片资源（新帧提示全用原生 toast/modal）',
  JSON.parse(appJson).pages.includes('pages/square/index') &&
    !/\.(png|jpg|jpeg|gif|webp)['"`]/.test(imTs) &&
    !/\.(png|jpg|jpeg|gif|webp)['"`]/.test(appTs.slice(appTs.indexOf('handleRealtimePush') - 500, appTs.indexOf('handleRealtimePush') + 3500)),
);

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
