/* eslint-disable no-console */
/**
 * P0-27 私聊握手协议静态契约 smoke（feat/chat-protocol）。
 *
 * 覆盖（纯静态断言，不起 server、不碰库）：
 *   - 后端路由契约：/chat/apply、/chat/pass-apply、/chat/reject-apply、/chat/read（POST）、/chat/prologue（GET）
 *     均为 @Public + AnonGuard（anonToken 鉴权，接口拿不到真实 uid——匿名红线）
 *   - 后端协议逻辑：APPLY/PASS_APPLY/REJECT 系统消息（type='system'）、DIRECT 匹配解锁、
 *     回复触发同意（autoConsentIfPendingApply）、已读回执（peerReadAt + WS 'read-update'）
 *   - schema/迁移：chat_sessions.peer_read_at 已在 schema 与 migration 落地
 *   - 前端渲染契约：system 卡片（APPLY 带同意/拒绝按钮）、已读标记、开场白条、
 *     主题根节点 theme-{{theme}}、几何隔离骨架（scroll-view + 非固定底栏）、im.ts 'read-update' 分发
 *
 * 用法：node apps/server/scripts/smoke-chat-protocol.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const miniRoot = path.resolve(here, '../../user-miniprogram');

const [
  controllerTs,
  serviceTs,
  schemaPrisma,
  migrationSql,
  chatTs,
  chatWxml,
  chatWxss,
  serviceFrontTs,
  imTs,
  treeholeServiceTs,
  authorTs,
] = await Promise.all([
  readFile(path.join(serverRoot, 'src/modules/chat/chat.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/chat/chat.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/schema.prisma'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/migrations/20261217160000_chat_session_peer_read_at/migration.sql'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'services/treehole.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/im.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/treehole/treehole.service.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/author/index.ts'), 'utf8'),
]);

// 控制器握手路由块（@Public + AnonGuard + 路由装饰器一起截取判断）
const routes = [
  ['POST /chat/apply 路由存在', /@Post\('apply'\)/.test(controllerTs)],
  ['POST /chat/pass-apply 路由存在', /@Post\('pass-apply'\)/.test(controllerTs)],
  ['POST /chat/reject-apply 路由存在', /@Post\('reject-apply'\)/.test(controllerTs)],
  ['POST /chat/read 路由存在', /@Post\('read'\)/.test(controllerTs)],
  ['GET /chat/prologue 路由存在', /@Get\('prologue'\)/.test(controllerTs)],
  ['握手路由均走 AnonGuard（anonToken 鉴权）', (controllerTs.match(/@UseGuards\(AnonGuard\)/g) ?? []).length >= 5],
  ['握手路由均 @Public 跳过全局 JWT 守卫', (controllerTs.match(/@Public\(\)/g) ?? []).length >= 5],
];

const checks = [
  ...routes,

  // 后端协议逻辑
  ['APPLY 申请投递（type=system）', /sendHandshakeMessage\(fromId, peerId, 'APPLY'\)/.test(serviceTs)],
  ['PASS_APPLY 同意落系统消息 + DIRECT 匹配', /consentHandshake/.test(serviceTs) && /ensureDirectMatch/.test(serviceTs)],
  ['REJECT 拒绝落系统消息', /sendHandshakeMessage\(operatorId, peerId, 'REJECT'\)/.test(serviceTs)],
  ['回复触发同意（duoduo 语义：直接回复即同意）', /autoConsentIfPendingApply/.test(serviceTs)],
  ['重复申请拦截（30014）', serviceTs.includes('30014')],
  ['无待处理申请拦截（30015）', serviceTs.includes('30015')],
  ['已解锁关系拦截（30013）', serviceTs.includes('30013')],
  ['被拒重申请冷却拦截（30016）', serviceTs.includes('30016') && serviceTs.includes('对方已拒绝你的申请')],
  ['冷却时长命名常量（24h，无散落魔法数字）', /REJECT_REAPPLY_COOLDOWN_MS = 24 \* 60 \* 60 \* 1000/.test(serviceTs)],
  ['冷却判定为可注入 now 的纯函数', /export function isWithinRejectCooldown\(rejectCreatedAt: Date, now = Date\.now\(\)\)/.test(serviceTs)],
  ['冷却只限被拒方（REJECT fromId 为对端才拦）', /latestAction === 'REJECT'\s*&&\s*latest!\.fromId === peerId\s*&&\s*isWithinRejectCooldown/.test(serviceTs)],
  ['apply 路由限流 5/min（@Throttle）', /@Throttle\(\{ default: \{ ttl: 60_000, limit: 5 \} \}\)\s*\n\s*@Post\('apply'\)/.test(controllerTs)],

  // P0-27 二次返工：入口收敛（authors/:anonId/chat 不得绕过握手直接建匹配）
  ['统一发起入口 initiateDirectChat（apply 与 directChat 共用）', /async initiateDirectChat\(/.test(serviceTs) && /this\.chat\.initiateDirectChat\(anonId, targetAnonId\)/.test(treeholeServiceTs)],
  ['treehole directChat 不再直接 upsert 建 DIRECT 匹配', !/chatMatch\.upsert/.test(treeholeServiceTs)],
  ['directChat 返回三态 status 字段（chat/pending/passed）', /status: init\.status/.test(treeholeServiceTs) && /duplicated: init\.duplicated/.test(treeholeServiceTs)],
  ['applyDirectChat 复用 initiateDirectChat（重复申请幂等不重投）', /const init = await this\.initiateDirectChat\(fromId, peerId\)/.test(serviceTs) && /init\.duplicated/.test(serviceTs)],
  ['markRead 校验 peerId（非匿名/空/自己 30004）', /async markRead\(ownerId: string, peerId: string\): Promise<\{ readAt: string \}> \{\s*\n\s*this\.validateHandshakePeer\(ownerId, peerId\);/.test(serviceTs)],
  ['getPrologue 双参校验（selfId + peerId）', /async getPrologue\(selfId: string, peerId: string\)/.test(serviceTs) && /this\.validateHandshakePeer\(selfId, peerId\);/.test(serviceTs)],
  ['prologue 路由传 anonId 入参', /this\.chat\.getPrologue\(anonId, peerId\)/.test(controllerTs)],
  ['前端作者页 pending 提示不跳转', authorTs.includes("result.status === 'pending'") && authorTs.includes('已发送私聊申请，等待对方同意')],
  ['前端 MatchResp 带握手三态字段', /status\?: 'chat' \| 'pending' \| 'passed'/.test(serviceFrontTs) && /duplicated\?: boolean/.test(serviceFrontTs)],
  ['系统消息 content 仅含 action（匿名红线：无 uid）', /JSON\.stringify\(\{ action \}\)/.test(serviceTs)],
  ['已读回执：对端会话记 peerReadAt', /data: \{ peerReadAt: readAt \}/.test(serviceTs)],
  ['已读回执：WS 推 read-update 给对端', /type: 'read-update'/.test(serviceTs)],
  ['历史拉取返回 peerReadAt', /peerReadAt: session\?\.peerReadAt\?\.toISOString\(\) \?\? null/.test(serviceTs)],
  ['握手消息走 WS msg 帧（msgType=system）', /msgType: 'system'/.test(serviceTs)],
  ['会话 lastMessage 握手文案（列表渲染兼容）', serviceTs.includes('[私聊申请]') && serviceTs.includes('[已同意私聊]')],

  // schema / 迁移
  ['schema：ChatSession.peerReadAt 字段', /peerReadAt\s+DateTime\?/.test(schemaPrisma)],
  ['迁移：chat_sessions 加 peer_read_at 列', migrationSql.includes('ADD COLUMN "peer_read_at"')],

  // 前端渲染契约
  ['system 消息渲染分支', chatWxml.includes("wx:if=\"{{item.type === 'system'}}\"")],
  ['APPLY 卡片带「同意」按钮', chatWxml.includes('catchtap="onAcceptApply"')],
  ['APPLY 卡片带「拒绝」按钮', chatWxml.includes('catchtap="onRejectApply"')],
  ['前端同意走 pass-apply 接口', serviceFrontTs.includes("url: '/chat/pass-apply'")],
  ['前端拒绝走 reject-apply 接口', serviceFrontTs.includes("url: '/chat/reject-apply'")],
  ['前端申请走 apply 接口', serviceFrontTs.includes("url: '/chat/apply'")],
  ['开场白接口封装', serviceFrontTs.includes("url: `/chat/prologue?peerId=")],
  ['开场白展示条在消息列表顶部', chatWxml.includes('class="prologue-bar"')],
  ['已读标记渲染（已读 tip）', chatWxml.includes('showReadTip') && chatWxml.includes('已读')],
  ['已读状态本地重算（applyReadState）', chatTs.includes('applyReadState')],
  ['进入会话上报已读', /readAnonChat\(/.test(chatTs)],
  ['WS read-update 处理', chatTs.includes("m.type === 'read-update'")],
  ['im.ts 分发 read-update 帧', imTs.includes("case 'read-update'")],
  ['主题根节点 theme-{{theme}}', chatWxml.includes('class="page theme-{{theme}}"')],
  ['几何隔离骨架：scroll-view 内滚', chatWxml.includes('<scroll-view class="msgs" scroll-y')],
  ['几何隔离骨架：底栏非 fixed', !chatWxss.includes('position: fixed') && !chatWxss.includes('position:fixed')],
  ['系统卡片样式存在', chatWxss.includes('.sys-msg') && chatWxss.includes('.sys-btn.ok')],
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
console.log(`\nchat-protocol static smoke: ${checks.length} passed`);
