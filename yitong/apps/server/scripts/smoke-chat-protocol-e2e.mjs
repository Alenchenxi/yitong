/* eslint-disable no-console */
/**
 * P0-27 私聊握手协议 e2e smoke（feat/chat-protocol，mock 模式起 server）。
 *
 * 覆盖（A/B 主链路 + C/D 拒绝链路与回复触发同意 + E/F 拒绝方反向申请 + G/H 旧接口收敛 + 边界）：
 *   a. A 申请 B（APPLY 系统消息 + 会话 lastMessage），重复申请 30014
 *   b. B 历史可见 APPLY 系统消息；同意（PASS_APPLY + DIRECT 匹配）后 A 可直发
 *   c. 已读回执：B 上报 read → A 历史带 peerReadAt；read/prologue 非匿名 peerId 收紧 30004
 *   d. 开场白 prologue（画像兜底文案）
 *   e. 拒绝链路：C 申请 D → D 拒绝（REJECT）→ C 发消息仍 30003 拦
 *   e2. 返工：被拒方冷却内再申请 → 30016（24h 冷却）；DB 时间旅行把 REJECT createdAt 回拨 25h 后可再申请
 *   f. 回复触发同意（duoduo 语义）：C 再申请 → D 直接回复 → 自动 PASS_APPLY + 消息落库
 *   g. 返工：拒绝方（E 拒了 F 后）立即反向申请 F 不受冷却（→ pending）；被拒方 F 直接回复触发同意（不受冷却影响）
 *   g2. 二次返工：旧接口 authors/:anonId/chat 收敛握手——G/H 全链路（新用户 → pending 不建匹配；
 *       重复幂等不重投；被拒冷却内 → 30016 无匹配不能发消息；拒绝方反向 → pending；互同意 → passed 建匹配；已有 ACTIVE → chat）
 *   h. 边界：已解锁再 pass-apply 30013 / 自我申请 30004
 *   i. 测试数据清理 + 自验证（ChatMessage / ChatSession / ChatMatch / AnonymousProfile / UserRole / User）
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

// 429 退避序列：全局限流（100/min）15s 可解；/chat/apply 路由限流（5/min）需 65s 跨满 60s 窗口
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

// 共享 prisma 连接（a2 查库 / 时间旅行 / 清理复用）
let prismaSingleton = null;
async function getPrisma() {
  if (!prismaSingleton) {
    const { PrismaClient } = await import('@prisma/client');
    prismaSingleton = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
  }
  return prismaSingleton;
}

// mock openid = mock_<code 前 8 位>：cp-a-user-aaaa→cp-a-use、cp-c-user-cccc→cp-c-use（注意 8 位截断）
const SMOKE_OPENIDS = [
  'mock_cp-a-use', 'mock_cp-b-use', 'mock_cp-c-use', 'mock_cp-d-use',
  'mock_cp-e-use', 'mock_cp-f-use', 'mock_cp-g-use', 'mock_cp-h-use',
];

// 幂等前置清理：清掉上次未跑完残留的 cp-* 测试数据（User→UserRole 先删，FK 约束）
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
  await prisma.anonymousProfile.deleteMany({ where: { userId: { in: uids } } });
  await prisma.userRole.deleteMany({ where: { userId: { in: uids } } });
  await prisma.user.deleteMany({ where: { id: { in: uids } } });
  console.log(`  ✓ 前置清理：删除上次残留 ${uids.length} 个测试用户及关联数据`);
}

async function main() {
  await preClean();

  // A/B 主链路
  const ua = await login('cp-a-user-aaaa');
  const ub = await login('cp-b-user-bbbb');
  const A = await anon(ua);
  const B = await anon(ub);

  // a. A 发起私聊申请
  let r = await call('POST', '/chat/apply', A.anonToken, { peerId: B.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'pending', `A 申请 B → pending（HTTP ${r.status}）`);
  r = await call('POST', '/chat/apply', A.anonToken, { peerId: B.anonId });
  assert(r.body?.code === 30014, `A 重复申请 → 30014（实际 ${r.body?.code}）`);

  // a2. B 会话行出现握手文案（lastMessage 渲染兼容——树洞匿名会话按 anonId 存储，直接查库验证）
  {
    const prisma = await getPrisma();
    const sessionB = await prisma.chatSession.findUnique({
      where: { ownerId_peerId: { ownerId: B.anonId, peerId: A.anonId } },
    });
    assert(sessionB?.lastMessage === '[私聊申请]', `B 会话行 lastMessage=[私聊申请]（unread=${sessionB?.unreadCount}）`);
  }

  // b. B 历史可见 APPLY 系统消息
  r = await call('GET', `/treehole/messages?peerAnonId=${encodeURIComponent(A.anonId)}`, B.anonToken);
  const applyMsg = (r.body?.data?.list ?? []).find((m) => m.type === 'system');
  assert(!!applyMsg && JSON.parse(applyMsg.content).action === 'APPLY', 'B 历史含 APPLY 系统消息');

  // b2. B 同意 → passed
  r = await call('POST', '/chat/pass-apply', B.anonToken, { peerId: A.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'passed', `B 同意 → passed`);

  // b3. A 直发解锁
  r = await call('POST', '/treehole/messages', A.anonToken, { peerAnonId: B.anonId, content: 'cp 握手后直发' });
  assert(r.body?.code === 0 && r.body.data?.type === 'text', `A 握手后直发成功（HTTP ${r.status}）`);

  // c. B 上报已读 → A 历史带 peerReadAt
  r = await call('POST', '/chat/read', B.anonToken, { peerId: A.anonId });
  assert(r.body?.code === 0 && r.body.data?.readAt, `B 上报已读 → readAt=${r.body?.data?.readAt}`);
  r = await call('GET', `/treehole/messages?peerAnonId=${encodeURIComponent(B.anonId)}`, A.anonToken);
  assert(!!r.body?.data?.peerReadAt, `A 历史响应带 peerReadAt（${r.body?.data?.peerReadAt}）`);

  // d. 开场白
  r = await call('GET', `/chat/prologue?peerId=${encodeURIComponent(B.anonId)}`, A.anonToken);
  assert(r.body?.code === 0 && typeof r.body.data?.prologue === 'string' && r.body.data.prologue.length > 0, `开场白文案：${r.body?.data?.prologue}`);
  r = await call('GET', `/chat/prologue?peerId=anon_not_exists_0000`, A.anonToken);
  assert(r.body?.code === 0 && r.body.data?.prologue?.includes('打个招呼'), `无画像对端兜底文案（anon_ 前缀仍走兜底）`);

  // d2. 二次返工：read / prologue 非匿名 peerId 收紧（此前 read 静默成功、prologue 返回兜底文案）
  r = await call('POST', '/chat/read', A.anonToken, { peerId: 'real-uid-123' });
  assert(r.body?.code === 30004, `read 非匿名 peerId → 30004（实际 ${r.body?.code}）`);
  r = await call('GET', `/chat/prologue?peerId=real-uid-123`, A.anonToken);
  assert(r.body?.code === 30004, `prologue 非匿名 peerId → 30004（实际 ${r.body?.code}）`);
  r = await call('POST', '/chat/read', A.anonToken, { peerId: A.anonId });
  assert(r.body?.code === 30004, `read 自己作为 peerId → 30004（实际 ${r.body?.code}）`);

  // h. 边界
  r = await call('POST', '/chat/pass-apply', B.anonToken, { peerId: A.anonId });
  assert(r.body?.code === 30013, `已解锁再同意 → 30013（实际 ${r.body?.code}）`);
  r = await call('POST', '/chat/apply', A.anonToken, { peerId: A.anonId });
  assert(r.body?.code === 30004, `自我申请 → 30004（实际 ${r.body?.code}）`);

  // e. C/D 拒绝链路
  const uc = await login('cp-c-user-cccc');
  const ud = await login('cp-d-user-dddd');
  const C = await anon(uc);
  const D = await anon(ud);
  r = await call('POST', '/chat/apply', C.anonToken, { peerId: D.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'pending', 'C 申请 D → pending');
  r = await call('POST', '/chat/reject-apply', D.anonToken, { peerId: C.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'rejected', `D 拒绝 → rejected`);
  r = await call('POST', '/treehole/messages', C.anonToken, { peerAnonId: D.anonId, content: 'cp 被拒后的直发' });
  assert(r.body?.code === 30003, `被拒后 C 直发仍被拦 → 30003（实际 ${r.body?.code}）`);

  // e2. 返工断言：被拒方冷却内（24h）再申请 → 30016（防骚扰：不能立即无限重投）
  r = await call('POST', '/chat/apply', C.anonToken, { peerId: D.anonId });
  assert(r.body?.code === 30016, `冷却内 C 再申请 → 30016（实际 ${r.body?.code}：${r.body?.message ?? ''}）`);

  // e3. 时间旅行：APPLY 回拨 26h、REJECT 回拨 25h（保持 REJECT 仍是最近一条握手，且已过 24h 冷却），C 可再申请
  {
    const prisma = await getPrisma();
    const rejectMsg = await prisma.chatMessage.findFirst({
      where: { type: 'system', fromId: D.anonId, toId: C.anonId },
      orderBy: { createdAt: 'desc' },
    });
    assert(!!rejectMsg && JSON.parse(rejectMsg.content).action === 'REJECT', 'DB 中找到 D→C 的 REJECT 消息');
    const applyMsgCD = await prisma.chatMessage.findFirst({
      where: { type: 'system', fromId: C.anonId, toId: D.anonId },
      orderBy: { createdAt: 'desc' },
    });
    await prisma.chatMessage.update({
      where: { id: applyMsgCD.id },
      data: { createdAt: new Date(Date.now() - 26 * 60 * 60 * 1000) },
    });
    await prisma.chatMessage.update({
      where: { id: rejectMsg.id },
      data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    console.log('  ✓ 时间旅行：C→D APPLY 回拨 26h、D→C REJECT 回拨 25h（REJECT 仍为最近一条，冷却已过）');
  }
  r = await call('POST', '/chat/apply', C.anonToken, { peerId: D.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'pending', '冷却过期后 C 可再次申请 → pending');

  // f. 回复触发同意：D 直接回复（不点同意）
  r = await call('POST', '/treehole/messages', D.anonToken, { peerAnonId: C.anonId, content: 'cp 直接回复即同意' });
  assert(r.body?.code === 0 && r.body.data?.type === 'text', `D 直接回复触发同意，消息落库（HTTP ${r.status}）`);
  r = await call('GET', `/treehole/messages?peerAnonId=${encodeURIComponent(D.anonId)}`, C.anonToken);
  const history = r.body?.data?.list ?? [];
  const passMsg = history.find((m) => m.type === 'system' && JSON.parse(m.content).action === 'PASS_APPLY');
  const directMsg = history.find((m) => m.content === 'cp 直接回复即同意');
  assert(!!passMsg, '自动同意后历史含 PASS_APPLY 系统消息');
  assert(!!directMsg, '回复文本消息在历史中');

  // g. 返工断言：拒绝方反向申请不受冷却——E 拒绝 F 后，E 立即向 F 发起申请（latest 是自己发的 REJECT，放行）
  const ue = await login('cp-e-user-eeee');
  const uf = await login('cp-f-user-ffff');
  const E = await anon(ue);
  const F = await anon(uf);
  r = await call('POST', '/chat/apply', F.anonToken, { peerId: E.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'pending', 'F 申请 E → pending');
  r = await call('POST', '/chat/reject-apply', E.anonToken, { peerId: F.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'rejected', `E 拒绝 F → rejected`);
  r = await call('POST', '/chat/apply', E.anonToken, { peerId: F.anonId });
  assert(r.body?.code === 0 && r.body.data?.status === 'pending', `拒绝方 E 冷却内反向申请 F 不受限 → pending（实际 ${r.body?.code}）`);
  // g2. 被拒方 F 在冷却内直接回复 E 的反向申请 → 回复触发同意，不受冷却影响
  r = await call('POST', '/treehole/messages', F.anonToken, { peerAnonId: E.anonId, content: 'cp 被拒方回复反向申请' });
  assert(r.body?.code === 0 && r.body.data?.type === 'text', `被拒方 F 直接回复触发同意（不受冷却影响，HTTP ${r.status}）`);

  // g3. 二次返工：旧接口 authors/:anonId/chat（P1-34）收敛到握手协议（G/H 全链路）
  const ug = await login('cp-g-user-gggg');
  const uh = await login('cp-h-user-hhhh');
  const G = await anon(ug);
  const H = await anon(uh);
  {
    const prisma = await getPrisma();
    const ghMatchCount = () =>
      prisma.chatMatch.count({
        where: { OR: [{ anonIdA: { in: [G.anonId, H.anonId] } }, { anonIdB: { in: [G.anonId, H.anonId] } }] },
      });
    const ghApplyCount = () =>
      prisma.chatMessage.count({
        where: { type: 'system', groupId: null, fromId: G.anonId, toId: H.anonId, content: { contains: 'APPLY' } },
      });

    // 1) 新用户（无任何历史）调 authors chat → 已申请 pending，不建匹配
    r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken);
    assert(
      r.body?.code === 0 && r.body.data?.status === 'pending' && r.body.data?.matchId == null,
      `G 经作者直聊接口发起 → pending 且无 matchId（status=${r.body?.data?.status}）`,
    );
    assert(await ghMatchCount() === 0, `G/H 库里没有新建 ChatMatch（count=0）`);
    assert(await ghApplyCount() === 1, `G→H 投递 1 条 APPLY 系统消息`);

    // 2) 重复调用幂等：仍 pending（duplicated=true），不重投 APPLY、不建匹配
    r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken);
    assert(
      r.body?.code === 0 && r.body.data?.status === 'pending' && r.body.data?.duplicated === true,
      `G 重复调用 → pending 且 duplicated=true（幂等，不用 30014 报错表达已申请）`,
    );
    assert(await ghApplyCount() === 1 && (await ghMatchCount()) === 0, '幂等：APPLY 仍 1 条、无匹配');

    // 3) H 拒绝 → G 冷却内调 authors chat → 30016，无匹配、不能发消息
    r = await call('POST', '/chat/reject-apply', H.anonToken, { peerId: G.anonId });
    assert(r.body?.code === 0 && r.body.data?.status === 'rejected', `H 拒绝 G → rejected`);
    r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken);
    assert(r.body?.code === 30016, `被拒冷却内 G 调作者直聊 → 30016（实际 ${r.body?.code}：${r.body?.message ?? ''}）`);
    assert(await ghMatchCount() === 0, `30016 后库里仍无 G/H ChatMatch`);
    r = await call('POST', '/treehole/messages', G.anonToken, { peerAnonId: H.anonId, content: 'cp 冷却内直发' });
    assert(r.body?.code === 30003, `冷却内 G 直发消息仍被拦 → 30003（实际 ${r.body?.code}）`);

    // 4) 拒绝方 H 冷却内反向调 authors chat → 放行 pending（REJECT 是自己发的，不受冷却）
    r = await call('POST', `/treehole/authors/${encodeURIComponent(G.anonId)}/chat`, H.anonToken);
    assert(
      r.body?.code === 0 && r.body.data?.status === 'pending',
      `拒绝方 H 冷却内反向发起 → pending 放行（实际 ${r.body?.code}）`,
    );

    // 5) 互相同意：G 再调 authors chat（H 的 APPLY 待处理）→ passed + 建匹配
    r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken);
    assert(
      r.body?.code === 0 && r.body.data?.status === 'passed' && !!r.body.data?.matchId,
      `互相同意 → passed 且返回 matchId（status=${r.body?.data?.status}）`,
    );
    assert(await ghMatchCount() === 1, `互同意后 G/H 恰有 1 条 ACTIVE ChatMatch`);

    // 6) 已有 ACTIVE 匹配再调 → chat 照旧可聊
    r = await call('POST', `/treehole/authors/${encodeURIComponent(H.anonId)}/chat`, G.anonToken);
    assert(
      r.body?.code === 0 && r.body.data?.status === 'chat' && !!r.body.data?.matchId,
      `已有 ACTIVE 匹配 → status='chat' 照旧可聊（status=${r.body?.data?.status}）`,
    );
    r = await call('POST', '/treehole/messages', G.anonToken, { peerAnonId: H.anonId, content: 'cp 握手后经作者入口直发' });
    assert(r.body?.code === 0 && r.body.data?.type === 'text', `握手后 G 经作者入口直发成功（HTTP ${r.status}）`);
  }

  // i. 清理 + 自验证
  {
    const prisma = await getPrisma();
    const anonIds = [A.anonId, B.anonId, C.anonId, D.anonId, E.anonId, F.anonId, G.anonId, H.anonId];
    const profiles = await prisma.anonymousProfile.findMany({ where: { anonId: { in: anonIds } }, select: { userId: true } });
    const allUserIds = [...new Set(profiles.map((p) => p.userId))];

    const delMsgs = await prisma.chatMessage.deleteMany({
      where: { OR: [{ fromId: { in: anonIds } }, { toId: { in: anonIds } }] },
    });
    const delSessions = await prisma.chatSession.deleteMany({
      where: { OR: [{ ownerId: { in: anonIds } }, { peerId: { in: anonIds } }] },
    });
    const delMatches = await prisma.chatMatch.deleteMany({
      where: { OR: [{ anonIdA: { in: anonIds } }, { anonIdB: { in: anonIds } }] },
    });
    const delProfiles = await prisma.anonymousProfile.deleteMany({ where: { anonId: { in: anonIds } } });
    // 先删 UserRole（user_id 外键约束，直接删 User 会 FK 报错）
    const delRoles = await prisma.userRole.deleteMany({ where: { userId: { in: allUserIds } } });
    const delUsers = await prisma.user.deleteMany({ where: { id: { in: allUserIds } } });

    // 自验证
    const leftMsgs = await prisma.chatMessage.count({ where: { OR: [{ fromId: { in: anonIds } }, { toId: { in: anonIds } }] } });
    const leftSessions = await prisma.chatSession.count({ where: { OR: [{ ownerId: { in: anonIds } }, { peerId: { in: anonIds } }] } });
    const leftMatches = await prisma.chatMatch.count({ where: { OR: [{ anonIdA: { in: anonIds } }, { anonIdB: { in: anonIds } }] } });
    const leftProfiles = await prisma.anonymousProfile.count({ where: { anonId: { in: anonIds } } });
    const leftUsers = await prisma.user.count({ where: { id: { in: allUserIds } } });
    assert(
      leftMsgs === 0 && leftSessions === 0 && leftMatches === 0 && leftProfiles === 0 && leftUsers === 0,
      `清理自验证全 0（msgs=${leftMsgs} sessions=${leftSessions} matches=${leftMatches} profiles=${leftProfiles} users=${leftUsers}）`,
    );
    console.log('\n清理清单：');
    console.log(`  chat_messages / deleteMany / ${delMsgs.count} 行 / 验证剩余 0`);
    console.log(`  chat_sessions / deleteMany / ${delSessions.count} 行 / 验证剩余 0`);
    console.log(`  chat_matches / deleteMany / ${delMatches.count} 行 / 验证剩余 0`);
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
