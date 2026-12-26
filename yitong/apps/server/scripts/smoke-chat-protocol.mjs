/* eslint-disable no-console */
/**
 * P8 私聊协议 + 会话列表 + 设置 + 皮肤静态契约 smoke（对齐 duoduo packagesChat）。
 *
 * 覆盖（纯静态断言，不起 server、不碰库）：
 *   - 握手协议：TYPE=3 系统消息 content = `ACTION|||<anonId>`（APPLY / PASS_APPLY），不含真实 uid/openid，无同意/拒绝按钮与 REJECT
 *   - 后端路由：/chat/apply、/chat/read、/chat/prologue；无 pass-apply / reject-apply；treehole chats/chat-setting 接口
 *   - 已读回执保留（peerReadAt + WS 'read-update'）
 *   - 会话列表（chatIndex）、聊天设置（chatSetting）、气泡皮肤（chatTheme）前端页面与 app.json 注册
 *   - 旧消息渲染兼容（JSON content / 旧 REJECT 只做文案渲染）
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
  treeholeControllerTs,
  schemaPrisma,
  migrationSql,
  chatTs,
  chatWxml,
  chatWxss,
  chatJson,
  serviceFrontTs,
  imTs,
  treeholeServiceTs,
  authorTs,
  appJson,
  chatIndexTs,
  chatIndexWxml,
  chatIndexWxss,
  chatSettingTs,
  chatSettingWxml,
  chatThemeTs,
  chatThemeWxml,
  chatThemeWxss,
  chatThemeUtilTs,
] = await Promise.all([
  readFile(path.join(serverRoot, 'src/modules/chat/chat.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/chat/chat.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/treehole/treehole.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/schema.prisma'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/migrations/20261217160000_chat_session_peer_read_at/migration.sql'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat/index.json'), 'utf8'),
  readFile(path.join(miniRoot, 'services/treehole.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/im.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/treehole/treehole.service.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/author/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'app.json'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat-index/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat-index/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat-index/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat-setting/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat-setting/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat-theme/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat-theme/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/treehole/chat-theme/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'utils/chat-theme.ts'), 'utf8'),
]);

const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);

const checks = [
  // 后端路由契约
  ['POST /chat/apply 路由存在', /@Post\('apply'\)/.test(controllerTs)],
  ['POST /chat/read 路由存在', /@Post\('read'\)/.test(controllerTs)],
  ['GET /chat/prologue 路由存在', /@Get\('prologue'\)/.test(controllerTs)],
  ['已移除 pass-apply 路由', !/pass-apply/.test(controllerTs)],
  ['已移除 reject-apply 路由', !/reject-apply/.test(controllerTs)],
  ['握手路由均走 AnonGuard', (controllerTs.match(/@UseGuards\(AnonGuard\)/g) ?? []).length >= 3],
  ['握手路由均 @Public', (controllerTs.match(/@Public\(\)/g) ?? []).length >= 3],
  ['apply 路由限流 5/min', /@Throttle\(\{ default: \{ ttl: 60_000, limit: 5 \} \}\)\s*\n\s*@Post\('apply'\)/.test(controllerTs)],
  ['treehole GET /chats 路由存在', /@Get\('chats'\)/.test(treeholeControllerTs)],
  ['treehole POST /chats/clear 路由存在', /@Post\('chats\/clear'\)/.test(treeholeControllerTs)],
  ['treehole GET /chat-setting 路由存在', /@Get\('chat-setting'\)/.test(treeholeControllerTs)],
  ['treehole POST /chat-setting 路由存在', /@Post\('chat-setting'\)/.test(treeholeControllerTs)],

  // 握手协议（TYPE=3 content ACTION|||<anonId>；匿名红线：不落 openid/真实 uid）
  ['握手 content = ACTION|||<anonId>', /content = `\$\{action\}\|\|\|\$\{fromId\}`/.test(serviceTs)],
  ['握手消息不写 openid（匿名红线）', !/\$\{action\}\|\|\|\$\{openid\}/.test(serviceTs) && !/const openid = \(await this\.resolveAnonOpenid\(fromId\)\) \?\? ''/.test(serviceTs)],
  ['仅生成 APPLY / PASS_APPLY（无 REJECT 生成）', /export type HandshakeAction = 'APPLY' \| 'PASS_APPLY'/.test(serviceTs) && !/sendHandshakeMessage\([^)]*'REJECT'/.test(serviceTs)],
  ['解析兼容旧 JSON content', /JSON\.parse\(m\.content\)/.test(serviceTs) && /parsed\.action === 'APPLY'/.test(serviceTs)],
  ['解析拒绝旧 REJECT 参与协议判定', !/parsed\.action === 'REJECT'/.test(serviceTs)],
  ['APPLY 申请投递', /sendHandshakeMessage\(fromId, peerId, 'APPLY'\)/.test(serviceTs)],
  ['PASS_APPLY 同意 + DIRECT 匹配', /consentHandshake/.test(serviceTs) && /ensureDirectMatch/.test(serviceTs)],
  ['回复触发同意（autoConsentIfPendingApply）', /autoConsentIfPendingApply/.test(serviceTs)],
  ['重复申请拦截（30014）', serviceTs.includes('30014')],
  ['已解锁关系拦截（30013）', serviceTs.includes('30013')],
  ['拒绝所有申请拦截（30017）', serviceTs.includes('30017') && serviceTs.includes('对方暂不接受私聊申请')],
  ['接受私聊方式走 AppConfig（无 schema 变更）', /treehole\.chat_accept_mode\./.test(serviceTs) && /prisma\.appConfig/.test(serviceTs)],
  ['统一发起入口 initiateDirectChat', /async initiateDirectChat\(/.test(serviceTs) && /this\.chat\.initiateDirectChat\(anonId, targetAnonId, intent\)/.test(treeholeServiceTs)],
  ['treehole directChat 不直接 upsert 匹配', !/chatMatch\.upsert/.test(treeholeServiceTs)],
  ['会话列表 listAnonSessions', /async listAnonSessions\(/.test(serviceTs) && /async listAnonChatSessions\(/.test(treeholeServiceTs)],
  ['清空会话只删自己的会话行（不删消息/对端）', /async clearAnonSessions\(anonId: string\): Promise<\{ deletedSessions: number \}>/.test(serviceTs) && /chatSession\.deleteMany\(\{\s*where: \{ ownerId: anonId \}/.test(serviceTs) && !/clearAnonSessions[\s\S]{0,400}chatMessage\.deleteMany/.test(serviceTs)],
  ['direct-chat intent 支持 view/apply', /intent: DirectChatIntent = 'apply'/.test(serviceTs) && /if \(intent === 'view'\) return \{ status: 'none', matchId: null, duplicated: false \}/.test(serviceTs)],
  ['treehole directChat 透传 intent 且校验 DTO', /directChat\(anonId: string, targetAnonId: string, intent: 'view' \| 'apply' = 'apply'\)/.test(treeholeServiceTs) && /initiateDirectChat\(anonId, targetAnonId, intent\)/.test(treeholeServiceTs) && /@Body\(\) dto: DirectChatDto/.test(treeholeControllerTs)],
  ['chat-setting POST 走 DTO 防空 body', /@Body\(\) dto: SetChatSettingDto/.test(treeholeControllerTs) && /dto\?\.mode/.test(treeholeControllerTs)],
  ['开场白双参校验', /async getPrologue\(selfId: string, peerId: string\)/.test(serviceTs) && /this\.validateHandshakePeer\(selfId, peerId\);/.test(serviceTs)],
  ['开场白返回完整候选池（兜底 + 预设）', /const prologues = \[prologue, \.\.\.pool\]/.test(serviceTs)],
  ['applyDirectChat 复用 initiateDirectChat', /const init = await this\.initiateDirectChat\(fromId, peerId\)/.test(serviceTs) && /init\.duplicated/.test(serviceTs)],

  // 已读回执保留
  ['markRead 校验 peerId', /async markRead\(ownerId: string, peerId: string\): Promise<\{ readAt: string \}> \{\s*\n\s*this\.validateHandshakePeer\(ownerId, peerId\);/.test(serviceTs)],
  ['已读回执：对端会话记 peerReadAt', /data: \{ peerReadAt: readAt \}/.test(serviceTs)],
  ['已读回执：WS 推 read-update', /type: 'read-update'/.test(serviceTs)],
  ['历史拉取返回 peerReadAt', /peerReadAt: session\?\.peerReadAt\?\.toISOString\(\) \?\? null/.test(serviceTs)],
  ['im.ts 分发 read-update 帧', imTs.includes("case 'read-update'")],
  ['握手消息落库 TYPE=3（type=3）', /data: \{ fromId, toId, content, type: '3' \}/.test(serviceTs)],
  ['握手消息走 WS msg 帧（msgType=3）', /msgType: '3'/.test(serviceTs)],
  ['握手查询兼容旧 type=system', /type: \{ in: \['3', 'system'\] \}/.test(serviceTs)],
  ['会话 lastMessage 握手文案', serviceTs.includes('[私聊申请]') && serviceTs.includes('[已同意私聊]')],

  // schema / 迁移（保留既有已读回执列，无 schema 新增）
  ['schema：ChatSession.peerReadAt 字段', /peerReadAt\s+DateTime\?/.test(schemaPrisma)],
  ['迁移：chat_sessions 加 peer_read_at 列', migrationSql.includes('ADD COLUMN "peer_read_at"')],

  // 前端聊天页
  ['system 消息渲染分支', chatWxml.includes("wx:if=\"{{item.type === 'system'}}\"")],
  ['已移除同意按钮', !chatWxml.includes('onAcceptApply') && !chatWxml.includes('>同意<')],
  ['已移除拒绝按钮', !chatWxml.includes('onRejectApply') && !chatWxml.includes('>拒绝<')],
  ['前端 TS 无同意/拒绝处理函数', !chatTs.includes('onAcceptApply') && !chatTs.includes('onRejectApply')],
  ['前端无 pass-apply / reject-apply 接口', !serviceFrontTs.includes('/chat/pass-apply') && !serviceFrontTs.includes('/chat/reject-apply')],
  ['前端申请走 apply 接口', serviceFrontTs.includes("url: '/chat/apply'")],
  ['前端解析 ACTION|||<anonId> 协议', chatTs.includes("content.includes('|||')")],
  ['旧 JSON 系统消息渲染兼容', /JSON\.parse\(content\)/.test(chatTs) && /parsed\.action === 'APPLY' \|\| parsed\.action === 'PASS_APPLY' \|\| parsed\.action === 'REJECT'/.test(chatTs)],
  ['回复触发同意本地补 PASS_APPLY', /buildAutoConsentIfNeeded/.test(chatTs)],
  ['握手提醒（needWarn + 举报）', chatWxml.includes('item.needWarn') && chatTs.includes('needWarn: action ===')],
  ['开场白一次 2 条 + 换一批 + 追加', /pickPrologues/.test(chatTs) && chatTs.includes('this.data.input + content') && chatWxml.includes('onRefreshPrologue')],
  ['开场白浮层存在', chatWxml.includes('prologue-sheet') && chatWxml.includes('开场白')],
  ['已读标记渲染', chatWxml.includes('showReadTip') && chatWxml.includes('已读')],
  ['已读状态本地重算', chatTs.includes('applyReadState')],
  ['进入会话上报已读', /readAnonChat\(/.test(chatTs)],
  ['WS read-update 处理', chatTs.includes("m.type === 'read-update'")],
  ['主题根节点 theme-{{theme}}', chatWxml.includes('theme-{{theme}}')],
  ['气泡皮肤根节点 skin-{{chatSkin}}', chatWxml.includes('skin-{{chatSkin}}') && chatWxss.includes('.skin-sakura')],
  ['几何隔离骨架：scroll-view 内滚', chatWxml.includes('<scroll-view class="msgs" scroll-y')],
  ['几何隔离骨架：底栏非 fixed', !chatWxss.includes('position: fixed') && !chatWxss.includes('position:fixed')],
  ['系统提示样式存在', chatWxss.includes('.sys-msg') && chatWxss.includes('.sys-warn')],
  ['会话列表入口（仅有 peerAnonId 可打开）', /openDirectChat/.test(chatTs) && /startAnonAuthorChat/.test(chatTs)],

  // 前端新页面
  ['会话列表页：拉取 /treehole/chats', chatIndexTs.includes('listAnonChatSessions') && chatIndexWxml.includes('openSession')],
  ['会话列表页：打开会话传 view（无握手副作用）', chatIndexTs.includes("startAnonAuthorChat(peerId, 'view')")],
  ['会话列表页：空态与设置入口', chatIndexWxml.includes('无私聊消息') && chatIndexTs.includes('/pages/treehole/chat-setting/index')],
  ['聊天设置页：接受私聊方式 picker', chatSettingTs.includes('setAnonChatSetting') && chatSettingWxml.includes('接受私聊方式')],
  ['聊天设置页：皮肤入口 + 拉黑列表 + 清空', chatSettingWxml.includes('聊天皮肤') && chatSettingWxml.includes('拉黑列表') && chatSettingTs.includes('clearAnonChatSessions')],
  ['聊天设置页：同步失败真实提示 + 刷新会话列表', chatSettingTs.includes('同步失败，请稍后重试') && chatSettingTs.includes('listAnonChatSessions')],
  ['前端清空会话返回不含 deletedMessages', !serviceFrontTs.includes('deletedMessages')],
  ['聊天皮肤页：列表/预览/使用中', chatThemeWxml.includes('使用中') && chatThemeWxml.includes('使用皮肤') && chatThemeTs.includes('setChatSkinId')],
  ['皮肤工具：本地存储', chatThemeUtilTs.includes('yt_chat_theme') && chatThemeUtilTs.includes('CHAT_SKINS')],
  ['聊天气泡皮肤无 VIP 标识/门槛', !/vip/i.test(chatThemeUtilTs) && !/vip/i.test(chatThemeWxml) && !/vip/i.test(chatThemeWxss) && !/vip/i.test(chatThemeTs)],
  ['app.json 注册新页面', appRoutes.has('pages/treehole/chat-index/index') && appRoutes.has('pages/treehole/chat-setting/index') && appRoutes.has('pages/treehole/chat-theme/index')],
  ['前端作者页私聊按钮保持 apply', authorTs.includes("startAnonAuthorChat(this.data.anonId, 'apply')")],
  ['前端作者页 pending 提示对齐回复即同意', authorTs.includes("result.status === 'pending'") && authorTs.includes('已发送私聊申请，对方回复即可开始聊天')],

  // P18-3 私聊 UI/UX 对齐逆向
  ['P18-3 聊天页自定义导航 + 常驻举报入口', /"navigationStyle"\s*:\s*"custom"/.test(chatJson) && chatWxml.includes('class="nav-report"') && chatWxml.includes('catchtap="onReportUser"')],
  ['P18-3 消息行头像与气泡尾巴（64 头像/528 气泡）', chatWxml.includes('class="msg-avatar"') && /peerAvatar/.test(chatWxml) && /myAvatar/.test(chatWxml) && chatWxss.includes('.message-bubble') && /max-width:\s*528rpx/.test(chatWxss) && /\.msg-main\s*\{[^}]*max-width:\s*550rpx/.test(chatWxss) && chatWxss.includes('.message-bubble::before')],
  ['P18-3 发送失败可点击重发（P1 返工）', chatWxml.includes('catchtap="retryFailedMessage"') && chatTs.includes('async retryFailedMessage') && chatTs.includes('点击重发')],
  ['P18-3 applyMatch 用本地 matchKind 计算导航标题（P1 返工）', /const matchKind = r\.matchKind \?\? \x27RANDOM\x27;/.test(chatTs) && /navTitle: matchKind === \x27DIRECT\x27/.test(chatTs)],
  ['P18-3 系统消息黑胶囊 + needWarn 粗体下划线举报', chatWxss.includes('.sys-msg') && chatWxss.includes('.sys-warn-link') && chatWxml.includes('item.needWarn')],
  ['P18-3 输入栏 textarea + 表情/更多面板 + 发送状态', chatWxml.includes('<textarea') && chatWxml.includes('class="input-textarea"') && chatWxml.includes('emoji-panel') && chatWxml.includes('more-panel') && chatTs.includes("barMode: 'input'") && chatWxml.includes('发送中')],
  ['P18-3 开场白为输入栏上方卡片（非 fixed）与 reportSheet 互斥', chatWxml.includes('prologue-sheet') && chatWxss.includes('.prologue-sheet') && !chatWxss.includes('position: fixed') && chatWxml.includes('!reportSheetVisible')],
  ['P18-3 会话列表：sticky 顶栏/设置图标/未读红胶囊/空态同步', chatIndexWxml.includes('btn-config-text') && chatIndexWxml.includes('unread-dot') && /99\+/.test(chatIndexWxml) && /\.top-bar\s*\{[^}]*position:\s*sticky/.test(chatIndexWxss) && /\.unread-dot\s*\{[^}]*background:\s*var\(--yt-danger\)/.test(chatIndexWxss) && chatIndexWxml.includes('onSyncSessions') && chatIndexWxml.includes('点此同步聊天记录') && chatIndexTs.includes('onSyncSessions')],
  ['P18-3 设置页品牌文案改秘密校园', chatSettingWxml.includes('同步秘密校园私聊聊天记录') && chatSettingWxml.includes('清空秘密校园私聊聊天记录') && !chatSettingWxml.includes('朵友')],
  ['P18-3 皮肤详情大图预览与通栏按钮', chatThemeWxml.includes('next-margin="105rpx"') && chatThemeWxml.includes('previous-margin="105rpx"') && chatThemeWxml.includes('使用皮肤') && chatThemeWxml.includes('canvas-id="skinPreviewCanvas"') && chatThemeTs.includes('wx.previewImage') && !/position:\s*fixed/.test(chatThemeWxss)],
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