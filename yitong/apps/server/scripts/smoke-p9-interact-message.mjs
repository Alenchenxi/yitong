/* eslint-disable no-console */
/**
 * P9 消息中心互动消息 smoke：静态契约 + 可选运行时端到端。
 *
 * 静态覆盖（默认也跑，不依赖 server）：
 *   - 后端：通知分类四卡（apply/system/order/interact）互斥；互动分组 评论 / 赞·赞赏 / 攒局消息(party_ 前缀)；
 *     listTrackedPosts 复用 Favorite post_track；read-all 支持 category；P7 赞赏写 post_reward/comment_reward；
 *     不改 schema（Notification 无 meta 字段 / 无新枚举）
 *   - 前端：services/notification.ts 四分类 + tracked-posts + read-all(category)；
 *     notifications-view 四卡 + 互动分组 tab（评论 / 赞·赞赏 / 攒局消息 / 帖子动态）+ 全部已读 + 取消追踪；
 *     unread-store 未读总数含 interact；WXML 合规（零方法调用/数组对象字面量）
 *
 * 运行时覆盖（需本地 server 已起，dev mock；`--static` 跳过；测试数据见 cleanup 自验证）：
 *   - 点赞/评论/校园豆赞赏（帖子 + 评论）产生互动消息；category=interact 返回且 group 正确
 *   - category=system 不再包含互动类型
 *   - 未读计数 interact；read-all?category=interact 后清零
 *   - 帖子动态（马住 post_track + 新增评论数 + 取消追踪）
 *
 * 用法：
 *   node apps/server/scripts/smoke-p9-interact-message.mjs            # 静态 + 运行时
 *   node apps/server/scripts/smoke-p9-interact-message.mjs --static   # 仅静态
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

const [
  notifService,
  notifController,
  favoriteService,
  pointsService,
  schemaPrisma,
  notifFront,
  notifViewTs,
  notifViewWxml,
  notifViewWxss,
  trackReadStoreTs,
  unreadStoreTs,
] = await Promise.all([
  read('apps/server/src/modules/notification/notification.service.ts'),
  read('apps/server/src/modules/notification/notification.controller.ts'),
  read('apps/server/src/modules/favorite/favorite.service.ts'),
  read('apps/server/src/modules/points/points.service.ts'),
  read('apps/server/prisma/schema.prisma'),
  read('apps/user-miniprogram/services/notification.ts'),
  read('apps/user-miniprogram/components/notifications-view/index.ts'),
  read('apps/user-miniprogram/components/notifications-view/index.wxml'),
  read('apps/user-miniprogram/components/notifications-view/index.wxss'),
  read('apps/user-miniprogram/components/notifications-view/track-read-store.ts'),
  read('apps/user-miniprogram/components/notifications-view/unread-store.ts'),
]);
const trackedFn = notifService.match(/async listTrackedPosts\([\s\S]*?\n  \}/)?.[0] ?? '';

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

console.log('== 1. 后端：互动消息分类与分组 ==');
check('四分类 CATEGORIES 含 interact', /CATEGORIES = \['apply', 'system', 'order', 'interact'\]/.test(notifService));
check('互动分组建模：评论 + 赞·赞赏', /INTERACT_GROUP_TYPES[\s\S]*?comment: \['post_comment', 'comment_reply', 'comment_mention'\]/.test(notifService) && /like: \['post_like', 'comment_like', 'post_reward', 'comment_reward'\]/.test(notifService));
check('攒局消息预留：party_ 前缀归入 party 分组', /PARTY_TYPE_PREFIX = 'party_'/.test(notifService) && /startsWith\(NotificationService\.PARTY_TYPE_PREFIX\)/.test(notifService) && /PARTY_MESSAGE: 'party_message'/.test(notifService));
check('system 分类与 interact 互斥（互动类型已从 system 移出）', /system: \[\s*'post_follow'[\s\S]*?\],[\s\S]*?interact: \[/.test(notifService) && !/system: \[[\s\S]*?'post_like'[\s\S]*?\],\s*\n\s*\/\/ order/.test(notifService));
check('comment_reward 类型（P7 评论赞赏通知）', /COMMENT_REWARD: 'comment_reward'/.test(notifService));
check('VO 输出 interactGroup', /interactGroup: NotificationService\.interactGroupOf\(n\.type\)/.test(notifService) && /interactGroup: InteractGroup \| null;/.test(notifService));
check('列表/未读数/已读全部支持 interact', /categoryWhere\(cat\)/.test(notifService) && /category?: NotificationCategory/.test(notifService) && /async markAllRead\(userId: string, category\?: NotificationCategory\)/.test(notifService));
check('控制器：四分类 + tracked-posts + read-all?category', /NOTIFICATION_CATEGORIES: readonly NotificationCategory\[\] = \['apply', 'system', 'order', 'interact'\]/.test(notifController) && /@Get\('tracked-posts'\)/.test(notifController) && /@Post\('read-all'\)[\s\S]*?@Query\('category'\)/.test(notifController));
check('read-all 非法 category 白名单校验（40000/400，不执行全局已读）', /if \(!cat\) throw new BizException\(40000, '通知分类非法', HttpStatus\.BAD_REQUEST\)/.test(notifController) && /await this\.notification\.markAllRead\(uid, cat\)/.test(notifController));
check('P0 越权：FavoriteService post/post_track 仅允许可见公开帖（未删+已审核+PUBLIC+可见性口径）', /case 'post':\s*\n\s*case 'post_track':[\s\S]*?status: PostStatus\.APPROVED[\s\S]*?visibility: PostVisibility\.PUBLIC[\s\S]*?deletedAt: null[\s\S]*?postVisibilityFilter\(/.test(favoriteService));
check('P0 越权：listTrackedPosts 仅查可见公开帖且 total 为可见帖口径', /status: PostStatus\.APPROVED/.test(trackedFn) && /visibility: PostVisibility\.PUBLIC/.test(trackedFn) && /deletedAt: null/.test(trackedFn) && /postVisibilityFilter\(/.test(trackedFn) && /const total = visibleFavorites\.length/.test(trackedFn) && !/favorite\.count\(/.test(trackedFn));
check('P1-2：listTrackedPosts 评论数单次 findMany 分桶（无逐条 comment.count）', /comment\.findMany/.test(trackedFn) && !/comment\.count\s*\(/.test(trackedFn) && /buckets\.get/.test(trackedFn));
check('帖子动态列表：复用 Favorite post_track + 追踪后新增评论数', /targetType: 'post_track'/.test(notifService) && /async listTrackedPosts\(/.test(notifService) && /commentCount: count/.test(notifService));
check('不改 schema（Notification 无 meta 字段 / 无新增互动枚举）', !/model Notification \{[\s\S]*?meta\s/.test(schemaPrisma) && !/enum .*Interact/i.test(schemaPrisma));

console.log('== 2. 后端：P7 赞赏事件接入互动消息 ==');
check('帖子赞赏写 post_reward（校园豆口径，非人民币）', /NotificationType\.POST_REWARD/.test(pointsService) && /赞赏了你的帖子（\$\{amount\} 校园豆）/.test(pointsService));
check('评论赞赏写 comment_reward（targetId=postId, extraId=commentId）', /NotificationType\.COMMENT_REWARD/.test(pointsService) && /targetId: isPost \? target\.bizId : target\.postId/.test(pointsService) && /extraId: isPost \? undefined : target\.bizId/.test(pointsService));
check('赞赏通知仅非幂等重放时发送（!res.already）', /if \(!res\.already && this\.notification\)/.test(pointsService));
check('resolveAdmireTarget 返回 postId 供评论赞赏跳转帖子详情', /postId: comment\.post\.id/.test(pointsService) && /postId: post\.id/.test(pointsService));

console.log('== 3. 前端：service / 四卡 / 互动分组 / 帖子动态 ==');
check('services/notification.ts：四分类 + interactGroup + tracked-posts + read-all(category)', /NotificationCategory = 'apply' \| 'system' \| 'order' \| 'interact'/.test(notifFront) && /interactGroup\?: InteractGroup \| null/.test(notifFront) && /listTrackedPosts/.test(notifFront) && /markAllNotificationsRead\(category\?: NotificationCategory\)/.test(notifFront));
check('notifications-view：保留报名/系统/订单三卡，新增互动卡', /\{ value: 'apply', label: '报名'/.test(notifViewTs) && /\{ value: 'system', label: '系统'/.test(notifViewTs) && /\{ value: 'order', label: '订单'/.test(notifViewTs) && /\{ value: 'interact', label: '互动'/.test(notifViewTs));
check('互动分组 tab：评论 / 赞·赞赏 / 攒局消息 / 帖子动态', /label: '评论'/.test(notifViewTs) && /label: '赞·赞赏'/.test(notifViewTs) && /label: '攒局消息'/.test(notifViewTs) && /label: '帖子动态'/.test(notifViewTs));
check('全部已读（readAll）+ 长按/按钮取消追踪 + 帖子动态加载', /async readAll\(\)/.test(notifViewTs) && /markAllNotificationsRead\(category\)/.test(notifViewTs) && /confirmUntrack/.test(notifViewTs) && /toggleFavorite\(\{ targetType: 'post_track'/.test(notifViewTs) && /loadTrackedPosts/.test(notifViewTs));
check('P1-1：仅互动视图点互动通知才重算互动分组（全部视图保持原逻辑）', /if \(this\.data\.activeCategory === 'interact'\) this\.applyInteractView\(interactNotifications\)/.test(notifViewTs));
check('未读角标：unread-store 总数含 interact；组件未读汇总含 interact', /counts\.interact/.test(unreadStoreTs) && /emptyUnreadCounts/.test(notifViewTs) && /sumUnreadCounts/.test(notifViewTs));
check('匿名内容关闭时兼容过滤互动/帖子动态', /isVisibleNotification/.test(notifViewTs) && /return !notification\.targetAnonymous/.test(notifViewTs) && /!post\.targetAnonymous/.test(notifViewTs));
check('WXML：interact-tabs / 全部已读 / 帖子动态 / 取消追踪块存在且无方法调用/数组对象字面量', /interact-tabs/.test(notifViewWxml) && /全部已读/.test(notifViewWxml) && /trackedPosts/.test(notifViewWxml) && /取消追踪/.test(notifViewWxml) && !/\.indexOf\(|\.map\(|\.filter\(|\.join\(|\|\| \[\]|\|\| \{\}/.test(notifViewWxml));

console.log('== 4. P18-4 消息中心 UI/UX 对齐逆向（静态） ==');
check('入口 108rpx 图标块（CSS/文字，无新增图片/data URI）', /width: 108rpx/.test(notifViewWxss) && /height: 108rpx/.test(notifViewWxss) && /entry-icon-text/.test(notifViewWxml) && (notifViewWxml.match(/<image\b/g) ?? []).length <= 3 && !/data:image\//i.test(notifViewWxml) && !/data:image\//i.test(notifViewWxss));
check('双形态角标：数字 >99 显示 99+ / 帖子动态圆点', /badgeKind: 'dot' as BadgeKind/.test(notifViewTs) && /badgeKind: 'number' as BadgeKind/.test(notifViewTs) && /return count > 99 \? '99\+' : String\(count\)/.test(notifViewTs) && /badgeKind === 'number'/.test(notifViewWxml) && /badgeKind === 'dot'/.test(notifViewWxml) && /entry-badge-dot/.test(notifViewWxss));
check('未读行底色固定浅 #FFFACD / 暗 #0B1E2E；帖子未读内容块 #F7F2C7 / #172A3A', /\.item\.unread\s*\{[^}]*#fffacd/i.test(notifViewWxss) && /\.page-dark \.item\.unread\s*\{[^}]*#0b1e2e/i.test(notifViewWxss) && /\.track-body-new\s*\{[^}]*#f7f2c7/i.test(notifViewWxss) && /\.page-dark \.track-body-new\s*\{[^}]*#172a3a/i.test(notifViewWxss));
check('列表行收缩：头像占位 + 昵称时间 + 一行 summaryText，无独立 title 行', /summaryText/.test(notifViewTs) && /buildSummaryText/.test(notifViewTs) && /summaryText/.test(notifViewWxml) && /class="item-top"/.test(notifViewWxml) && !/class="title"/.test(notifViewWxml) && !/class="content"/.test(notifViewWxml) && /text-overflow: ellipsis/.test(notifViewWxss));
check('空态文案统一「- 暂无… -」格式且去 emoji', /comment: '- 暂无评论 -'/.test(notifViewTs) && /like: '- 暂无赞·赞赏 -'/.test(notifViewTs) && /party: '- 暂无攒局消息 -'/.test(notifViewTs) && /track: '- 暂无追踪的帖子 -'/.test(notifViewTs) && /const LIST_EMPTY_TEXT = '- 暂无消息 -'/.test(notifViewTs) && !/empty-emoji|📭|📬|📪/.test(notifViewWxml) && !/empty-emoji/.test(notifViewWxss));
check('全部已读常驻 + readAllEnabled 置灰不可点（保留原图标/文字）', /readAllEnabled/.test(notifViewTs) && /read-all-disabled/.test(notifViewWxml) && (notifViewWxml.match(/catchtap="readAll">全部已读/g) ?? []).length >= 2 && !/wx:if="\{\{[^}]*unreadCount > 0\}\}"[^>]*catchtap="readAll"/.test(notifViewWxml) && /read-all-disabled \{ color: var\(--yt-disabled-text\); \}/.test(notifViewWxss));
check('帖子动态本地已读 store：key yitong_notify_track_read_v1 / 最多 100 条 / postId→lastCommentAt', /TRACK_READ_STORAGE_KEY = 'yitong_notify_track_read_v1'/.test(trackReadStoreTs) && /TRACK_READ_MAX_ENTRIES = 100/.test(trackReadStoreTs) && /keys\.slice\(0, overflow\)/.test(trackReadStoreTs) && /lastCommentAt \|\| trackedAt/.test(trackReadStoreTs) && /isTrackMarkedRead/.test(trackReadStoreTs) && /markTracksRead/.test(trackReadStoreTs));
check('帖子动态 hasNew = 服务端 hasNew && 本地未标记已读（新增 N 条红/灰 + 内容块高亮 + 取消追踪保留）', /const marker = trackReadMarker\(post\.lastCommentAt, post\.trackedAt\)/.test(notifViewTs) && /const hasNew = post\.hasNew && !isTrackMarkedRead\(post\.postId, marker\)/.test(notifViewTs) && /track-top \{\{item\.hasNew \? 'track-top-new' : ''\}\}/.test(notifViewWxml) && /track-body \{\{item\.hasNew \? 'track-body-new' : ''\}\}/.test(notifViewWxml) && /取消追踪/.test(notifViewWxml) && /confirmUntrack/.test(notifViewTs));
const trackReadAllFn = notifViewTs.match(/readAllTracked\(\) \{[\s\S]*?\n    \},/)?.[0] ?? '';
const trackTapFn = notifViewTs.match(/onTrackedPostTap\(e:[\s\S]*?\n    \},/)?.[0] ?? '';
const trackMarkReadFn = notifViewTs.match(/markTrackedPostRead\(postId: string\) \{[\s\S]*?\n    \},/)?.[0] ?? '';
check('帖子动态全部已读/点帖子仅写本地存储，不调服务端 markAllNotificationsRead', /if \(this\.data\.activeCategory === 'interact' && this\.data\.interactTab === 'track'\) \{\s*this\.readAllTracked\(\);\s*return;\s*\}/.test(notifViewTs) && /markTracksRead\(/.test(trackReadAllFn) && !/markAllNotificationsRead/.test(trackReadAllFn) && /this\.markTrackedPostRead\(postId\)/.test(trackTapFn) && /markTrackRead\(target\.postId, target\.marker\)/.test(trackMarkReadFn) && !/markNotificationRead|markAllNotificationsRead/.test(trackMarkReadFn));
const chatEntryBlock = notifViewWxml.match(/class="entry-item" wx:if="\{\{!isMerchant\}\}" catchtap="openChatIndex">[\s\S]*?<text class="entry-name">私聊<\/text>\s*<\/view>/)?.[0] ?? '';
check('静态私聊入口：非商家展示、无角标、跳转 /pages/treehole/chat-index/index', /openChatIndex\(\) \{\s*wx\.navigateTo\(\{ url: '\/pages\/treehole\/chat-index\/index' \}\);/.test(notifViewTs) && chatEntryBlock.length > 0 && !/entry-badge/.test(chatEntryBlock) && /entry-icon-chat/.test(chatEntryBlock));

console.log(`\n静态断言结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  process.exitCode = 1;
  process.exit(1);
}

if (process.argv.includes('--static')) {
  console.log('（--static：跳过运行时 smoke）');
  process.exit(0);
}

// ===== 运行时端到端（需本地 server 已起，dev mock 模式） =====
const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
const DB = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/yitong';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
  if (!cond) { console.error('  ✗ FAIL:', msg); process.exitCode = 1; throw new Error(msg); }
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

async function call(method, path, token, body) {
  const r = await fetch(`${BASE}${path}`, {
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
  for (let i = 0; i < 5; i++) {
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
  postIds: [],
  commentIds: [],
  circleIds: [],
  memberRows: [],
  communityMemberCountBefore: null,
};

async function cleanup(prisma) {
  console.log('\n[cleanup] 开始清理测试数据...');
  const uids = created.userIds;
  const postIds = created.postIds;
  const inEmpty = (ids) => (ids.length ? ids : ['__none__']);
  const del = async (label, fn) => {
    try {
      const r = await fn();
      console.log(`  ${label} deleteMany: ${r.count}`);
    } catch (e) {
      console.log(`  ${label} deleteMany 失败: ${e.message}`);
    }
  };
  await del('notifications', () => prisma.notification.deleteMany({ where: { userId: { in: uids } } }));
  await del('comment_likes', () => prisma.commentLike.deleteMany({ where: { userId: { in: uids } } }));
  await del('post_likes', () => prisma.postLike.deleteMany({ where: { postId: { in: inEmpty(postIds) } } }));
  await del('comments', () => prisma.comment.deleteMany({ where: { postId: { in: inEmpty(postIds) } } }));
  await del('favorites', () => prisma.favorite.deleteMany({ where: { userId: { in: uids } } }));
  await del('point_ledgers', () => prisma.pointLedger.deleteMany({ where: { userId: { in: uids } } }));
  await del('point_accounts', () => prisma.pointAccount.deleteMany({ where: { userId: { in: uids } } }));
  await del('point_checkins', () => prisma.pointCheckin.deleteMany({ where: { userId: { in: uids } } }));
  await del('community_members', () => prisma.communityMember.deleteMany({ where: { userId: { in: uids } } }));
  await del('posts', () => prisma.post.deleteMany({ where: { id: { in: inEmpty(postIds) } } }));
  if (created.communityMemberCountBefore !== null) {
    await prisma.community.updateMany({
      where: { id: 'cm_default' },
      data: { memberCount: created.communityMemberCountBefore },
    });
  }
  await del('circles', () => prisma.circle.deleteMany({ where: { id: { in: inEmpty(created.circleIds) } } }));
  await del('user_roles', () => prisma.userRole.deleteMany({ where: { userId: { in: uids } } }));
  await del('users', () => prisma.user.deleteMany({ where: { id: { in: uids } } }));

  // 自验证
  const remainNotifs = await prisma.notification.count({ where: { userId: { in: uids } } });
  const remainPosts = await prisma.post.count({ where: { id: { in: inEmpty(postIds) } } });
  const remainComments = await prisma.comment.count({ where: { postId: { in: inEmpty(postIds) } } });
  const remainFavorites = await prisma.favorite.count({ where: { userId: { in: uids } } });
  const remainLedgers = await prisma.pointLedger.count({ where: { userId: { in: uids } } });
  const remainAccounts = await prisma.pointAccount.count({ where: { userId: { in: uids } } });
  const remainUsers = await prisma.user.count({ where: { id: { in: uids } } });
  assert(remainNotifs === 0, `自验证: notifications 无残留 (剩 ${remainNotifs})`);
  assert(remainPosts === 0, `自验证: posts 无残留 (剩 ${remainPosts})`);
  assert(remainComments === 0, `自验证: comments 无残留 (剩 ${remainComments})`);
  assert(remainFavorites === 0, `自验证: favorites 无残留 (剩 ${remainFavorites})`);
  assert(remainLedgers === 0, `自验证: point_ledgers 无残留 (剩 ${remainLedgers})`);
  assert(remainAccounts === 0, `自验证: point_accounts 无残留 (剩 ${remainAccounts})`);
  assert(remainUsers === 0, `自验证: users 无残留 (剩 ${remainUsers})`);
  console.log('[cleanup] 清理完成并自验证通过');
}

(async () => {
  console.log('[p9-interact-message smoke] base =', BASE);
  const sfx = `p9n${Date.now().toString(36)}${Math.random().toString(36).slice(-4)}`;
  const codeA = `P9A${sfx}`.slice(0, 8) + sfx; // mock openid 取前 8 位，A/B 必须可区分
  const codeB = `P9B${sfx}`.slice(0, 8) + sfx;

  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: DB } } });
  prismaRef = prisma;

  try {
    const A = await login(codeA, `P9A_${sfx}`);
    const B = await login(codeB, `P9B_${sfx}`);
    created.userIds.push(A.user.id, B.user.id);
    const uidA = A.user.id;
    const uidB = B.user.id;
    assert(uidA !== uidB, '两个用户 openid 可区分');

    // A/B 都加入默认圈子（评论/点赞/赞赏写路径需要 activeCommunityId；按幂等口径兼容已加入 80012）
    created.communityMemberCountBefore = (
      await prisma.community.findUnique({ where: { id: 'cm_default' }, select: { memberCount: true } })
    )?.memberCount ?? 0;
    const ensureJoin = async (uid, accessToken, label) => {
      const res = await call('POST', '/community/cm_default/join', accessToken, {});
      const code = res.body?.code;
      assert(code === 0 || code === 80012, `${label} 加入 cm_default（code=${code}，允许已是成员 80012）`);
      const member = await prisma.communityMember.findUnique({
        where: { communityId_userId: { communityId: 'cm_default', userId: uid } },
        select: { id: true },
      });
      assert(!!member, `${label} 已是 cm_default 成员`);
      const user = await prisma.user.findUnique({ where: { id: uid }, select: { activeCommunityId: true } });
      if (user?.activeCommunityId !== 'cm_default') {
        await prisma.user.update({ where: { id: uid }, data: { activeCommunityId: 'cm_default' } });
      }
    };
    await ensureJoin(uidA, A.accessToken, 'A');
    await ensureJoin(uidB, B.accessToken, 'B');

    // 准备一个已审核公开帖子（A 为作者）——直接落库避免版块必选等与本用例无关的前置
    let circle = await prisma.circle.findFirst({ select: { id: true } });
    let circleId = circle?.id;
    if (!circleId) {
      const c = await prisma.circle.create({ data: { name: `p9_${sfx}` }, select: { id: true } });
      circleId = c.id;
      created.circleIds.push(circleId);
    }
    const post = await prisma.post.create({
      data: {
        circleId,
        communityId: 'cm_default',
        authorId: uidA,
        content: `P9 互动消息测试帖 ${sfx}`,
        images: [],
        status: 'APPROVED',
        visibility: 'PUBLIC',
      },
      select: { id: true },
    });
    const postId = post.id;
    created.postIds.push(postId);

    // A 追踪该帖（帖子动态依赖 Favorite post_track）
    const trackRes = await call('POST', '/favorites', A.accessToken, { targetType: 'post_track', targetId: postId });
    assertEq(trackRes.body?.data?.favorited, true, 'A 马住/追踪帖子');

    // ===== P0 越权用例：私密帖 / 已删帖不得被追踪，也不得出现在帖子动态或 total =====
    const postPriv = await prisma.post.create({
      data: {
        circleId,
        communityId: 'cm_default',
        authorId: uidA,
        content: `P9 私密帖 ${sfx}`,
        images: [],
        status: 'APPROVED',
        visibility: 'PRIVATE',
      },
      select: { id: true },
    });
    const postDel = await prisma.post.create({
      data: {
        circleId,
        communityId: 'cm_default',
        authorId: uidA,
        content: `P9 已删帖 ${sfx}`,
        images: [],
        status: 'APPROVED',
        visibility: 'PUBLIC',
        deletedAt: new Date(),
      },
      select: { id: true },
    });
    created.postIds.push(postPriv.id, postDel.id);
    const privTrackRes = await call('POST', '/favorites', B.accessToken, { targetType: 'post_track', targetId: postPriv.id });
    assertEq(privTrackRes.body?.code, 70002, '越权：B 追踪 A 私密帖被拒 70002');
    const privFavRes = await call('POST', '/favorites', B.accessToken, { targetType: 'post', targetId: postPriv.id });
    assertEq(privFavRes.body?.code, 70002, '越权：B 收藏 A 私密帖被拒 70002');
    const delTrackRes = await call('POST', '/favorites', B.accessToken, { targetType: 'post_track', targetId: postDel.id });
    assertEq(delTrackRes.body?.code, 70002, '越权：B 追踪已删帖被拒 70002');
    // 模拟历史存量脏追踪：A 直接挂上不可见帖，列表/total 必须按可见口径剔除
    await prisma.favorite.createMany({
      data: [
        { userId: uidA, targetType: 'post_track', targetId: postPriv.id },
        { userId: uidA, targetType: 'post_track', targetId: postDel.id },
      ],
      skipDuplicates: true,
    });

    // ===== 事件源 1：B 点赞帖子 -> 互动消息（赞·赞赏） =====
    const likeRes = await call('POST', `/posts/${postId}/like`, B.accessToken);
    assertEq(likeRes.body?.data?.liked, true, 'B 点赞帖子');

    // ===== 事件源 2：B 评论帖子 -> 互动消息（评论） + 追踪帖新增评论 =====
    const commentRes = await call('POST', `/posts/${postId}/comments`, B.accessToken, { content: `P9 互动评论 ${sfx}` });
    assertEq(commentRes.body?.code, 0, 'B 评论帖子');
    const commentBId = commentRes.body?.data?.id;
    created.commentIds.push(commentBId);

    // ===== 事件源 3：P7 校园豆赞赏（帖子） -> 互动消息（赞·赞赏 post_reward） =====
    const admirePostRes = await call('POST', '/points/admire', B.accessToken, {
      targetType: 'POST', targetId: postId, amount: 20, requestId: `p9-post-${sfx}`,
    });
    assertEq(admirePostRes.body?.code, 0, 'B 校园豆赞赏帖子');

    // ===== 事件源 4：P7 评论赞赏 -> 互动消息（赞·赞赏 comment_reward） =====
    const aCommentRes = await call('POST', `/posts/${postId}/comments`, A.accessToken, { content: `P9 作者评论 ${sfx}` });
    assertEq(aCommentRes.body?.code, 0, 'A 评论自己的帖子（作为被赞赏评论）');
    const commentAId = aCommentRes.body?.data?.id;
    created.commentIds.push(commentAId);
    const admireCommentRes = await call('POST', '/points/admire', B.accessToken, {
      targetType: 'COMMENT', targetId: commentAId, amount: 20, requestId: `p9-cmt-${sfx}`,
    });
    assertEq(admireCommentRes.body?.code, 0, 'B 校园豆赞赏评论');

    await sleep(300); // 通知写入为 fire-and-forget

    // ===== 互动消息列表（A 收到） =====
    const rInteract = await call('GET', '/notifications?category=interact', A.accessToken);
    assertEq(rInteract.body?.code, 0, 'GET notifications?category=interact');
    const list = rInteract.body.data.list;
    const types = list.map((n) => n.type);
    assert(types.includes('post_like'), 'A 收到 post_like 互动消息');
    assert(types.includes('post_comment'), 'A 收到 post_comment 互动消息');
    assert(types.includes('post_reward'), 'A 收到 P7 帖子赞赏 post_reward 互动消息');
    assert(types.includes('comment_reward'), 'A 收到 P7 评论赞赏 comment_reward 互动消息');
    assert(list.some((n) => n.type === 'post_comment' && n.interactGroup === 'comment'), 'post_comment 归入 comment 分组');
    assert(list.some((n) => n.type === 'post_like' && n.interactGroup === 'like'), 'post_like 归入 like 分组');
    assert(list.some((n) => n.type === 'post_reward' && /校园豆/.test(n.content)), 'post_reward 内容为校园豆口径');
    assert(list.some((n) => n.type === 'comment_reward' && n.extraId === commentAId), 'comment_reward 带 commentId extraId');

    // category=system 不应包含互动类型
    const rSystem = await call('GET', '/notifications?category=system', A.accessToken);
    assertEq(rSystem.body?.code, 0, 'GET notifications?category=system');
    const sysTypes = rSystem.body.data.list.map((n) => n.type);
    assert(!sysTypes.some((t) => ['post_like', 'post_comment', 'comment_reply', 'comment_like', 'post_reward', 'comment_reward'].includes(t)), 'system 分类与互动消息互斥');

    // 未读计数 interact > 0
    const rCounts = await call('GET', '/notifications/unread-counts', A.accessToken);
    assertEq(rCounts.body?.code, 0, 'GET unread-counts');
    assert(rCounts.body.data.interact >= 4, `unread-counts.interact >= 4 (got ${rCounts.body.data.interact})`);

    // ===== 帖子动态（追踪帖 + 新增评论数；可见口径排除私密/已删） =====
    const rTracked = await call('GET', '/notifications/tracked-posts?page=1&pageSize=20', A.accessToken);
    assertEq(rTracked.body?.code, 0, 'GET notifications/tracked-posts');
    const trackedList = rTracked.body.data.list;
    const tracked = trackedList.find((p) => p.postId === postId);
    assert(!!tracked, '帖子动态包含已追踪帖子');
    assert(tracked.commentCount >= 1, `追踪后新增评论数 >= 1 (got ${tracked?.commentCount})`);
    assert(/P9 互动消息测试帖/.test(tracked.content), '帖子动态含帖子内容预览');
    assert(!trackedList.some((p) => p.postId === postPriv.id), '帖子动态不含私密帖');
    assert(!trackedList.some((p) => p.postId === postDel.id), '帖子动态不含已删帖');
    assertEq(rTracked.body.data.total, 1, '帖子动态 total 为可见帖口径（仅 1 条）');
    assertEq(rTracked.body.data.list.length, 1, '帖子动态列表仅返回可见帖');

    // 取消追踪（复用 P6 马住 toggle）后列表移除
    const untrackRes = await call('POST', '/favorites', A.accessToken, { targetType: 'post_track', targetId: postId });
    assertEq(untrackRes.body?.data?.favorited, false, '取消追踪 post_track');
    const rTracked2 = await call('GET', '/notifications/tracked-posts?page=1&pageSize=20', A.accessToken);
    assert(!rTracked2.body.data.list.some((p) => p.postId === postId), '取消追踪后帖子动态不再包含该帖');
    assertEq(rTracked2.body.data.total, 0, '取消可见追踪后 total=0（脏追踪不计入）');

    // ===== 顺手：read-all 非法 category 拒绝（400/40000），不误清未读 =====
    const badReadAll = await call('POST', '/notifications/read-all?category=foo', A.accessToken);
    assertEq(badReadAll.body?.code, 40000, '非法 category read-all 返回 40000');
    const rCountsBad = await call('GET', '/notifications/unread-counts', A.accessToken);
    assert(rCountsBad.body.data.interact >= 4, '非法 category 未误清互动未读');

    // ===== 全部已读（互动消息分类） =====
    const readAll = await call('POST', '/notifications/read-all?category=interact', A.accessToken);
    assertEq(readAll.body?.code, 0, 'POST read-all?category=interact');
    const rCounts2 = await call('GET', '/notifications/unread-counts', A.accessToken);
    assertEq(rCounts2.body.data.interact, 0, '全部已读后 unread-counts.interact=0');
    const rInteract2 = await call('GET', '/notifications?category=interact', A.accessToken);
    assert(rInteract2.body.data.list.every((n) => n.read === true), '互动消息全部 read=true');

    console.log('\n[p9-interact-message smoke] ALL PASSED');
  } finally {
    await cleanup(prisma);
    await prisma.$disconnect();
  }
})().catch(async (e) => {
  console.error('\n[p9-interact-message smoke] STOPPED:', e.message);
  if (prismaRef) {
    try { await cleanup(prismaRef); } catch (ce) { console.error('[cleanup] 清理异常:', ce.message); }
    try { await prismaRef.$disconnect(); } catch {}
  }
  process.exit(1);
});
