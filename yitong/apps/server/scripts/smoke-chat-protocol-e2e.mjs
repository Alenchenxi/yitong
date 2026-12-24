/* eslint-disable no-console */
/**
 * P8 私聊协议 e2e smoke（对齐 duoduo：TYPE=3 系统消息 content=`ACTION|||<anonId>`，不含 openid，无 REJECT/同意按钮）。
 *
 * 覆盖：
 *   a. A 申请 B（APPLY|||<anonId> 系统消息 + 会话 lastMessage + 未读；内容不可溯源）
 *   b. B 直接回复触发自动同意（PASS_APPLY|||<anonId> + DIRECT 匹配）→ A 可直发
 *   c. 已读回执保留：B 上报 read → A 历史带 peerReadAt；read/prologue 非匿名 30004
 *   d. 开场白 prologues 候选池（>=2）
 *   e. 会话列表 GET /treehole/chats（对方昵称/未读/已读清零）+ 清空 POST /treehole/chats/clear（只删自己的会话行，不删消息/对端会话）
 *   f. 私聊设置（接受私聊方式）：拒绝所有申请 30017；改回需要通过申请后可申请；空 body 不 500；reject-apply 路由已移除（404）
 *   g. 互相同意：E 申请 F，F 经作者直聊接口反向申请 → passed 建匹配可聊
 *   h. 作者直聊入口收敛：view 意图无副作用；G 经 authors chat(apply) → pending；H 回复触发同意；G 再调 → chat 可直发
 *   i. 测试数据清理 + 自验证（含 AppConfig 私聊设置 key）
 *
 * 前置：PostgreSQL/Redis 已运行，Nest server 已启动：PORT=3400 CHAT_WS_PORT=3401 npx nest start
 * 用法：cd apps/server && node scripts/smoke-chat-protocol-e2e.mjs
 * 可选：BASE_URL / DATABASE_URL。
 */
const BASE = process.env.BASE_URL || 'http://localhost:3400/api/v1';
const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/yitong?schema=public';

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  ✓ ${message}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const BACKOFF_MS = [15_000, 65_000, 65_000];

async function call(method, path, token, body) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      /* keep null */
    }
    if (response.status === 429 && attempt < BACKOFF_MS.length) {
      await sleep(BACKOFF_MS[attempt]);
      continue;
    }
    return { status: response.status, body: json };
  }
}

async function login(code) {
  const r = await call('POST', '/auth/wx-login', null, { code, role: 'user', nickname: 'smoke-chat-protocol' });
  assert(r.body?.code === 0 && r.body.data?.accessToken, `登录 ${code}`);
  return r.body.data.accessToken;
}

async function anon(accessToken) {
  const r = await call('POST', '/treehole/anonymous-token', accessToken, {});
  assert(r.body?.code === 0 && r.body.data?.anonToken, `匿名 token ${r.body?.data?.anonId ?? ''}`);
  return r.body.data;
}

let prismaSingleton = null;
async function getPrisma() {
  if (!prismaSingleton) {
    const { PrismaClient } = await import('@prisma/client');
    prismaSingleton = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
  }
  return prismaSingleton;
}

// mock openid = mock_<code 前 8 位>
const SMOKE_OPENIDS = [
  'mock_cp-a-use', 'mock_cp-b-use', 'mock_cp-c-use', 'mock_cp-d-use',
  'mock_cp-e-use', 'mock_cp-f-use', 'mock_cp-g-use', 'mock_cp-h-use',
];

async function preClean() {
  const prisma = await getPrisma();
  const users = await prisma.user.findMany({ where: { openid: { in: SMOKE_OPENIDS } }, select: { id: true } });
  if (users.length === 0) return;
  const uids = users.map((u) => u.id);
  const profiles = await prisma.anonymousProfile.findMany({ where: { userId: { in: uids } }, select: { anonId: true } });
  const anonIds = profiles.map((x) => x.anonId);
  await prisma.chatMessage.deleteMany({ where: { OR: [{ fromId: { in: anonIds } }, { toId: { in: anonIds } }] } });
  await prisma.chatSession.deleteMany({ where: { OR: [{ ownerId: { in: anonIds } }, { peerId: { in: anonIds } }] } });
  await prisma.chatMatch.deleteMany({ where: { OR: [{ anonIdA: { in: anonIds } }, { anonIdB: { in: anonIds } }] } });
  await prisma.appConfig.deleteMany({
    where: { key: { in: anonIds.map((id) => `treehole.chat_accept_mode.${id}`) } },
  });
  await prisma.anonymousProfile.deleteMany({ where: { userId: { in: uids } } });
  await prisma.userRole.deleteMany({ where: { userId: { in: uids } } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
  console.log(`  ✓ 前置清理：删除上次残留 ${uids.length} 个测试用户及关联数据`);
}

function parseAction(content) {
  if (typeof content !== 'string') return null;
  const parts = content.split('|||');
  if (parts.length !== 2) return null;
  return { action: parts[0], token: parts[1] };
}

async function main() {
  await preClean();

  // ===== A/B 主链路 =====
  const ua = await login('cp-a-user-aaaa');
  const ub = await login('cp-b-user-bbbb');
  const A = await anon(ua);
  const B = await anon(ub);

  // a. A 申请 B
  let r = await call('POST', '/chat/apply', A.anonToken, { peerId: B.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'pending', `A 申请 B → pending（HTTP ${r.status}）`);
  r = await call('POST', '/chat/apply', A.anonToken, { peerId: B.anonId });
  assert(r.body?.code === 30014, `A 重复申请 → 30014（实际 ${r.body?.code}）`);

  r = await call('GET', `/treehole/messages?peerAnonId=${encodeURIComponent(A.anonId)}`, B.anonToken);
  const applyMsg = (r.body?.data?.list ?? []).find((m) => m.type === '3' || m.type === 'system');
  const applyParsed = parseAction(applyMsg?.content);
  assert(
    !!applyMsg && applyMsg.type === '3' && applyParsed?.action === 'APPLY' && applyParsed?.token === A.anonId && !/^mock_/.test(applyParsed?.token),
    `B 历史含 TYPE=3 APPLY|||<anonId> 系统消息（type=${applyMsg?.type}，token=${applyParsed?.token}）`,
  );
  assert(!/mock_/.test(applyMsg?.content ?? ''), 'APPLY 系统消息不含 openid');
  {
    const prisma = await getPrisma();
    const sessionB = await prisma.chatSession.findUnique({
      where: { ownerId_peerId: { ownerId: B.anonId, peerId: A.anonId } },
    });
    assert(sessionB?.lastMessage === '[私聊申请]', `B 会话行 lastMessage=[私聊申请]（unread=${sessionB?.unreadCount}）`);
  }

  // b. B 直接回复触发自动同意 → PASS_APPLY|||<anonId> + 建匹配
  r = await call('POST', '/treehole/messages', B.anonToken, { peerAnonId: A.anonId, content: 'cp 直接回复即同意' });
  assert(r.body?.code === 0 && r.body.data?.type === 'text', `B 回复触发自动同意（HTTP ${r.status}）`);
  r = await call('GET', `/treehole/messages?peerAnonId=${encodeURIComponent(B.anonId)}`, A.anonToken);
  const historyA = r.body?.data?.list ?? [];
  const passMsg = historyA.find((m) => (m.type === '3' || m.type === 'system') && parseAction(m.content)?.action === 'PASS_APPLY');
  const passParsed = parseAction(passMsg?.content);
  assert(
    !!passMsg && passParsed?.token === B.anonId && !/^mock_/.test(passParsed?.token),
    `自动同意后历史含 PASS_APPLY|||<anonId>（${passParsed?.token}）`,
  );
  assert(!historyA.some((m) => typeof m.content === 'string' && m.content.includes('mock_')), '历史消息内容不含 openid');
  assert(historyA.some((m) => m.content === 'cp 直接回复即同意'), '回复文本消息在历史中');
  r = await call('POST', '/treehole/messages', A.anonToken, { peerAnonId: B.anonId, content: 'cp 解锁后直发' });
  assert(r.body?.code === 0 && r.body.data?.type === 'text', `A 握手后直发成功（HTTP ${r.status}）`);

  // c. 已读回执保留
  r = await call('POST', '/chat/read', B.anonToken, { peerId: A.anonId });
  assert(r.body?.code === 0 && r.body.data?.readAt, `B 上报已读 → readAt=${r.body?.data?.readAt}`);
  r = await call('GET', `/treehole/messages?peerAnonId=${encodeURIComponent(B.anonId)}`, A.anonToken);
  assert(!!r.body?.data?.peerReadAt, `A 历史响应带 peerReadAt（${r.body?.data?.peerReadAt}）`);
  r = await call('POST', '/chat/read', A.anonToken, { peerId: 'real-uid-123' });
  assert(r.body?.code === 30004, `read 非匿名 peerId → 30004（实际 ${r.body?.code}）`);

  // d. 开场白候选池
  r = await call('GET', `/chat/prologue?peerId=${encodeURIComponent(B.anonId)}`, A.anonToken);
  assert(
    r.body?.code === 0 && Array.isArray(r.body.data?.prologues) && r.body.data.prologues.length >= 2 && typeof r.body.data?.prologue === 'string',
    `开场白候选池 ${r.body?.data?.prologues?.length ?? 0} 条（首条 ${r.body?.data?.prologue}）`,
  );
  r = await call('GET', `/chat/prologue?peerId=real-uid-123`, A.anonToken);
  assert(r.body?.code === 30004, `prologue 非匿名 peerId → 30004（实际 ${r.body?.code}）`);

  // e. 会话列表 + 清空
  r = await call('GET', '/treehole/chats', A.anonToken);
  const sessions = r.body?.data ?? [];
  const sessA = sessions.find((s) => s.peerId === B.anonId);
  assert(!!sessA && sessA.peerNickname && sessA.lastMessage, `A 会话列表含 B（nickname=${sessA?.peerNickname}，unread=${sessA?.unreadCount}）`);
  r = await call('POST', `/treehole/chats/${encodeURIComponent(B.anonId)}/read`, A.anonToken);
  assert(r.body?.code === 0, `A 上报已读 HTTP ${r.status}`);
  r = await call('GET', '/treehole/chats', A.anonToken);
  const sessA2 = (r.body?.data ?? []).find((s) => s.peerId === B.anonId);
  assert(sessA2 && sessA2.unreadCount === 0, `A 会话未读清零（unread=${sessA2?.unreadCount}）`);

  // f. 私聊设置：拒绝所有申请 30017；reject-apply 路由已移除
  const uc = await login('cp-c-user-cccc');
  const ud = await login('cp-d-user-dddd');
  const C = await anon(uc);
  const D = await anon(ud);
  r = await call('POST', '/treehole/chat-setting', C.anonToken, { mode: -1 });
  assert(r.body?.code === 0 && r.body.data?.mode === -1, `C 设置拒绝所有申请 → ${r.body?.data?.mode}`);
  r = await call('GET', '/treehole/chat-setting', C.anonToken);
  assert(r.body?.code === 0 && r.body.data?.mode === -1, 'C 读取私聊设置为 -1');
  r = await call('POST', '/chat/apply', D.anonToken, { peerId: C.anonId });
  assert(r.body?.code === 30017, `C 拒绝所有申请时 D 申请 → 30017（实际 ${r.body?.code}）`);
  r = await call('POST', '/treehole/chat-setting', C.anonToken, { mode: 0 });
  assert(r.body?.code === 0 && r.body.data?.mode === 0, 'C 改回需要通过申请');
  r = await call('POST', '/treehole/chat-setting', C.anonToken);
  assert(r.status !== 500 && r.body?.code === 30004, `空 body 设置不 500（HTTP ${r.status}，code=${r.body?.code}）`);
  r = await call('POST', '/treehole/chat-setting', C.anonToken, {});
  assert(r.status !== 500 && r.body?.code === 30004, `空对象设置不 500（HTTP ${r.status}，code=${r.body?.code}）`);
  r = await call('POST', '/chat/apply', D.anonToken, { peerId: C.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'pending', `C 改回后 D 申请 → pending（实际 ${r.body?.code}）`);
  r = await call('POST', '/chat/reject-apply', C.anonToken, { peerId: D.anonId });
  assert(r.status === 404, `reject-apply 路由已移除（HTTP ${r.status}）`);
  r = await call('POST', '/chat/pass-apply', C.anonToken, { peerId: D.anonId });
  assert(r.status === 404, `pass-apply 路由已移除（HTTP ${r.status}）`);

  // g. 互相同意：E 申请 F；F 经作者直聊接口反向申请 → passed 建匹配
  const ue = await login('cp-e-user-eeee');
  const uf = await login('cp-f-user-ffff');
  const E = await anon(ue);
  const F = await anon(uf);
  r = await call('POST', '/chat/apply', E.anonToken, { peerId: F.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'pending', 'E 申请 F → pending');
  r = await call('POST', `/treehole/authors/${encodeURIComponent(E.anonId)}/chat`, F.anonToken);
  assert(r.body?.code === 0 && r.body.data?.status === 'passed' && !!r.body.data?.matchId, `F 反向发起 → 互相同意 passed（status=${r.body?.data?.status}）`);
  r = await call('POST', '/treehole/messages', E.anonToken, { peerAnonId: F.anonId, content: 'cp 互相同意后直发' });
  assert(r.body?.code === 0 && r.body.data?.type === 'text', 'E 互相同意后直发成功');

  // h. 作者直聊入口收敛 + view 无副作用 + 回复触发同意
  const ug = await login('cp-g-user-gggg');
  const uh = await login('cp-h-user-hhhh');
  const G = await anon(ug);
  const H = await anon(uh);
  r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken, { intent: 'view' });
  assert(r.body?.code === 0 && r.body.data?.matchId == null && r.body.data?.status === 'none', `G view 意图无匹配 → matchId null（status=${r.body?.data?.status}）`);
  r = await call('GET', `/treehole/messages?peerAnonId=${encodeURIComponent(G.anonId)}`, H.anonToken);
  assert((r.body?.data?.list ?? []).length === 0, 'G view 意图不产生握手消息');
  r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken);
  assert(r.body?.code === 0 && r.body.data?.status === 'pending' && r.body.data?.matchId == null, `G 作者直聊（默认 apply）→ pending 且无 matchId`);
  r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken);
  assert(r.body?.code === 0 && r.body.data?.status === 'pending' && r.body.data?.duplicated === true, 'G 重复调用幂等 duplicated=true');
  r = await call('POST', '/treehole/messages', H.anonToken, { peerAnonId: G.anonId, content: 'cp H 回复触发同意' });
  assert(r.body?.code === 0, 'H 回复触发同意');
  r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken, { intent: 'view' });
  assert(r.body?.code === 0 && r.body.data?.status === 'chat' && !!r.body.data?.matchId, `view 已有 ACTIVE 匹配返回 matchId（status=${r.body?.data?.status}）`);
  r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken);
  assert(r.body?.code === 0 && r.body.data?.status === 'chat' && !!r.body.data?.matchId, `互同意后 G 作者直聊 → chat（status=${r.body?.data?.status}）`);
  r = await call('POST', '/treehole/messages', G.anonToken, { peerAnonId: H.anonId, content: 'cp 作者入口握手后直发' });
  assert(r.body?.code === 0, 'G 握手后直发成功');

  // 清空会话列表（A）：只删自己的会话行，不删消息、不删对端会话
  r = await call('POST', '/treehole/chats/clear', A.anonToken);
  assert(r.body?.code === 0 && r.body?.data?.deletedSessions === 1, `A 清空私聊列表（deletedSessions=${r.body?.data?.deletedSessions}）`);
  assert(r.body?.data?.deletedMessages === undefined, '清空接口不再删除消息');
  r = await call('GET', '/treehole/chats', A.anonToken);
  assert((r.body?.data ?? []).length === 0, 'A 清空后会话列表为空');
  r = await call('GET', `/treehole/messages?peerAnonId=${encodeURIComponent(B.anonId)}`, A.anonToken);
  assert((r.body?.data?.list ?? []).length > 0, 'A 清空后历史仍在（不删消息）');
  r = await call('GET', '/treehole/chats', B.anonToken);
  assert((r.body?.data ?? []).some((s) => s.peerId === A.anonId), 'B 会话行仍在（不删对端会话）');
  r = await call('POST', '/treehole/messages', B.anonToken, { peerAnonId: A.anonId, content: 'cp 清空后 B 再发' });
  assert(r.body?.code === 0, 'B 在 A 清空后补发成功');
  r = await call('GET', '/treehole/chats', A.anonToken);
  assert((r.body?.data ?? []).some((s) => s.peerId === B.anonId), 'A 会话列表随 B 新消息重建');

  // i. 清理 + 自验证
  {
    const prisma = await getPrisma();
    const anonIds = [A.anonId, B.anonId, C.anonId, D.anonId, E.anonId, F.anonId, G.anonId, H.anonId];
    const profiles = await prisma.anonymousProfile.findMany({ where: { anonId: { in: anonIds } }, select: { userId: true } });
    const allUserIds = [...new Set(profiles.map((p) => p.userId))];
    const settingKeys = anonIds.map((id) => `treehole.chat_accept_mode.${id}`);

    const delMsgs = await prisma.chatMessage.deleteMany({
      where: { OR: [{ fromId: { in: anonIds } }, { toId: { in: anonIds } }] },
    });
    const delSessions = await prisma.chatSession.deleteMany({
      where: { OR: [{ ownerId: { in: anonIds } }, { peerId: { in: anonIds } }] },
    });
    const delMatches = await prisma.chatMatch.deleteMany({
      where: { OR: [{ anonIdA: { in: anonIds } }, { anonIdB: { in: anonIds } }] },
    });
    const delConfigs = await prisma.appConfig.deleteMany({ where: { key: { in: settingKeys } } });
    const delProfiles = await prisma.anonymousProfile.deleteMany({ where: { anonId: { in: anonIds } } });
    const delRoles = await prisma.userRole.deleteMany({ where: { userId: { in: allUserIds } } });
    const delUsers = await prisma.user.deleteMany({ where: { id: { in: allUserIds } } });

    const leftMsgs = await prisma.chatMessage.count({ where: { OR: [{ fromId: { in: anonIds } }, { toId: { in: anonIds } }] } });
    const leftSessions = await prisma.chatSession.count({ where: { OR: [{ ownerId: { in: anonIds } }, { peerId: { in: anonIds } }] } });
    const leftMatches = await prisma.chatMatch.count({ where: { OR: [{ anonIdA: { in: anonIds } }, { anonIdB: { in: anonIds } }] } });
    const leftConfigs = await prisma.appConfig.count({ where: { key: { in: settingKeys } } });
    const leftProfiles = await prisma.anonymousProfile.count({ where: { anonId: { in: anonIds } } });
    const leftUsers = await prisma.user.count({ where: { id: { in: allUserIds } } });
    assert(
      leftMsgs === 0 && leftSessions === 0 && leftMatches === 0 && leftConfigs === 0 && leftProfiles === 0 && leftUsers === 0,
      `清理自验证全 0（msgs=${leftMsgs} sessions=${leftSessions} matches=${leftMatches} configs=${leftConfigs} profiles=${leftProfiles} users=${leftUsers}）`,
    );
    console.log('\n清理清单：');
    console.log(`  chat_messages / deleteMany / ${delMsgs.count} 行 / 验证剩余 0`);
    console.log(`  chat_sessions / deleteMany / ${delSessions.count} 行 / 验证剩余 0`);
    console.log(`  chat_matches / deleteMany / ${delMatches.count} 行 / 验证剩余 0`);
    console.log(`  app_configs / deleteMany / ${delConfigs.count} 行 / 验证剩余 0`);
    console.log(`  anonymous_profiles / deleteMany / ${delProfiles.count} 行 / 验证剩余 0`);
    console.log(`  user_roles / deleteMany / ${delRoles.count} 行 / 验证剩余 0`);
    console.log(`  users / deleteMany / ${delUsers.count} 行 / 验证剩余 0`);
    await prisma.$disconnect();
  }

  console.log('\nchat-protocol e2e smoke: all passed');
}

main().catch(async (e) => {
  console.error(`\nchat-protocol e2e smoke FAILED: ${e?.message ?? e}`);
  if (prismaSingleton) await prismaSingleton.$disconnect().catch(() => {});
  process.exit(1);
});