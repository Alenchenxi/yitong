import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P21-06 通知发送者/缩略图 + 私聊未读角标 + 访客三态（静态契约 smoke，不连库不连服务）
const repoRoot = path.resolve(import.meta.dirname, '../../..');
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

const nvTs = read('apps/user-miniprogram/components/notifications-view/index.ts');
const nvWxml = read('apps/user-miniprogram/components/notifications-view/index.wxml');
const nvWxss = read('apps/user-miniprogram/components/notifications-view/index.wxss');
const unreadStore = read('apps/user-miniprogram/components/notifications-view/unread-store.ts');
const notificationService = read('apps/user-miniprogram/services/notification.ts');
const treeholeService = read('apps/user-miniprogram/services/treehole.ts');
const followClient = read('apps/user-miniprogram/services/follow.ts');
const accountTs = read('apps/user-miniprogram/pages/settings/account/index.ts');
const accountWxml = read('apps/user-miniprogram/pages/settings/account/index.wxml');
const visitorsTs = read('apps/user-miniprogram/pages/profile/visitors/index.ts');
const visitorsWxml = read('apps/user-miniprogram/pages/profile/visitors/index.wxml');

// 1. 通知发送者头像/昵称/目标缩略图（前端）
assert.match(notificationService, /avatarUrl\?: string \| null/, '通知 VO 类型含 avatarUrl');
assert.match(notificationService, /nickname\?: string \| null/, '通知 VO 类型含 nickname');
assert.match(notificationService, /thumbUrl\?: string \| null/, '通知 VO 类型含 thumbUrl');
assert.match(notificationService, /senderAnonymous\?: boolean/, '通知 VO 类型含 senderAnonymous');
assert.match(nvTs, /thumbUrl: notification\.thumbUrl \?\? ''/, 'toDisplayItem 归一化 thumbUrl');
assert.match(nvTs, /senderAnonymous \? '' : \(notification\.avatarUrl \?\? ''\)/, '匿名来源头像强制置空');
assert.match(nvTs, /fallbackNickname/, '无昵称时保留分类占位');
assert.match(nvWxml, /item\.thumbUrl/, '消息列表渲染目标缩略图');
assert.match(nvWxml, /class="item-thumb"/, '缩略图使用独立样式类');
assert.match(nvWxss, /\.item-thumb\s*\{/, '补充缩略图样式');
assert.match(nvWxml, /wx:if="\{\{item\.thumbUrl\}\}"[^>]*src="\{\{item\.thumbUrl\}\}"/, '缩略图仅在存在时渲染（无数据占位兼容）');
assert.match(nvWxml, /item\.avatarUrl/, '发送者头像渲染保留');
assert.match(nvWxml, /item\.avatarText/, '无头像时保留首字占位');

// 2. 私聊未读角标
assert.match(treeholeService, /fetchAnonChatUnreadTotal/, 'treehole service 提供静默私聊未读汇总');
assert.match(treeholeService, /app\.globalData\.anonToken \|\| anonToken/, '未读汇总仅使用已有 anonToken');
assert.ok(
  !/fetchAnonChatUnreadTotal[\s\S]*?getAnonymousToken\(/.test(treeholeService),
  '未读汇总不得调用 getAnonymousToken 新建匿名身份',
);
assert.match(unreadStore, /fetchAnonChatUnreadTotal/, 'unread-store 汇入私聊未读');
assert.match(unreadStore, /notificationUnreadTotal \+ chatUnreadTotal/, '总角标 = 通知未读 + 私聊未读');
assert.match(unreadStore, /export function setChatUnreadTotal/, '导出 setChatUnreadTotal');
assert.match(unreadStore, /if \(!token\) return Promise\.resolve\(0\)|fetchAnonChatUnreadTotal/, '无 token 静默返回 0');
assert.match(nvTs, /refreshChatUnreadTotal\(\)/, '消息页刷新时更新私聊未读');
assert.match(nvTs, /chatBadgeText/, '消息页维护私聊角标文案');
assert.match(nvWxml, /entry-icon-chat[\s\S]*?chatBadgeText/, '私聊入口渲染未读角标');
assert.match(read('apps/user-miniprogram/custom-tab-bar/index.ts'), /refreshNotificationUnreadTotal/, '底栏仍走共享未读总数');
assert.match(treeholeService, /readAnonChat\(/, '既有私聊已读逻辑保留不变');

// 3. 访客三态与隐身访问开关
assert.match(followClient, /getVisitIncognito/, '前端 follow service 提供隐身开关读取');
assert.match(followClient, /setVisitIncognito/, '前端 follow service 提供隐身开关保存');
assert.match(followClient, /\/users\/me\/visit-incognito/, '隐身开关走登录用户接口');
assert.match(accountWxml, /隐身访问/, '设置页含隐身访问开关');
assert.match(accountWxml, /神秘访客/, '开关说明提示神秘访客');
assert.match(accountWxml, /bindchange="onVisitIncognitoChange"/, '开关绑定事件');
assert.match(accountTs, /onVisitIncognitoChange/, '设置页实现开关处理');
assert.match(accountTs, /setVisitIncognito\(value\)/, '设置页调用保存接口');
assert.match(accountTs, /visitIncognito: prev/, '保存失败回滚');
assert.match(visitorsTs, /isIncognito/, '访客页接入真实 isIncognito');
assert.match(visitorsTs, /accessible/, '访客页接入真实 accessible');
assert.match(visitorsTs, /btnText/, '访客页接入真实 btnText');
assert.match(visitorsWxml, /nickname-incognito/, '访客页保留隐身样式');
assert.match(visitorsWxml, /nickname-blur/, '访客页保留不可访问样式');
assert.match(visitorsWxml, /visit-btn-muted/, '访客页按钮置灰保留');

// 4. 后端 schema / 迁移 / 接口 / 匿名红线
const schema = read('apps/server/prisma/schema.prisma');
const migrationPath = path.join(repoRoot, 'apps/server/prisma/migrations');
const migrations = fs.readdirSync(migrationPath).filter((name) => name.includes('p21_06'));
assert.equal(migrations.length, 1, '存在且仅存在一个 P21-06 迁移目录');
const migrationSql = read(`apps/server/prisma/migrations/${migrations[0]}/migration.sql`);
for (const col of ['actor_nickname', 'actor_avatar_url', 'actor_anonymous', 'thumb_url']) {
  assert.ok(schema.includes(col), `schema Notification 含字段 ${col}`);
  assert.ok(migrationSql.includes(`"${col}"`), `迁移 SQL 含列 ${col}`);
}
assert.match(schema, /visitIncognito\s+Boolean\s+@default\(false\)\s+@map\("visit_incognito"\)/, 'schema User 含 visitIncognito');
assert.ok(migrationSql.includes('"visit_incognito"'), '迁移 SQL 含 visit_incognito');
assert.ok(!/actor_id|actorId/.test(schema.slice(schema.indexOf('model Notification'), schema.indexOf('model CommentLike'))), 'Notification 不落 actor 真实 uid');

const notificationServer = read('apps/server/src/modules/notification/notification.service.ts');
assert.match(notificationServer, /avatarUrl: senderAnonymous \? null : n\.actorAvatarUrl/, '匿名来源 VO 头像强制为空');
assert.match(notificationServer, /actorAvatarUrl: anonymous \? null :/, '匿名来源落库头像强制为空');
assert.match(notificationServer, /if \(actorAnonymous\)/, 'createFromActor 匿名分支不查真实用户');
assert.match(notificationServer, /deriveThumbMap/, '列表批量派生目标缩略图');
assert.match(notificationServer, /thumbUrl: n\.thumbUrl \?\?/, '快照缩略图优先');
for (const key of ['匿名来源', 'senderAnonymous']) {
  assert.ok(notificationServer.includes(key), `通知服务包含 ${key} 处理`);
}

const followServer = read('apps/server/src/modules/follow/follow.service.ts');
const followController = read('apps/server/src/modules/follow/follow.controller.ts');
assert.match(followController, /@Get\('me\/visit-incognito'\)/, '读取隐身开关路由');
assert.match(followController, /@Put\('me\/visit-incognito'\)/, '保存隐身开关路由');
assert.match(followServer, /buildVisitorItem/, '访客三态构造器');
assert.match(followServer, /nickname: '神秘访客'/, '隐身访客展示神秘访客');
assert.match(followServer, /userId: `incognito-\$\{visitId\}`/, '隐身访客不透传真实 userId');
assert.match(followServer, /visitIncognito: true/, '访客查询读取访客隐身状态');
assert.match(followServer, /recentVisitors.*visitIncognito/s, '主页最近访客同样脱敏隐身访客');
assert.match(followServer, /setVisitIncognito/, '服务端持久化隐身开关');

// 5. WXML 限制：无方法调用 / 无数组对象字面量
for (const [name, wxml] of [['notifications-view', nvWxml], ['settings-account', accountWxml], ['visitors', visitorsWxml]]) {
  assert.ok(
    !/\.(indexOf|map|filter|slice|trim|join)\(/.test(wxml) && !wxml.includes('|| []') && !wxml.includes('|| {}'),
    `${name} WXML 不得包含方法调用/数组对象字面量`,
  );
}

console.log('smoke-p21-06-notify-visitors: ALL PASS');
