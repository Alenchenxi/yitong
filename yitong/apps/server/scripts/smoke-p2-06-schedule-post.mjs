/**
 * P2-06 smoke：定时发布（P24-01 已下线）
 * 验证旧入口明确拒绝、历史草稿读取兼容、普通发布仍正常。
 * 前置：server dev 模式
 */
const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(code, nickname) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${BASE}/auth/wx-login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, role: 'user', nickname }),
    });
    const j = await r.json();
    if (j.code === 0) return j.data;
    if (r.status === 429) { await sleep(14000); continue; }
    throw new Error(`login: ${JSON.stringify(j)}`);
  }
  throw new Error('login fail');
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
  return { status: r.status, body: await r.json() };
}
function assert(cond, msg) {
  if (!cond) { console.error('  ✗ FAIL:', msg); process.exitCode = 1; throw new Error(msg); }
  console.log('  ✓', msg);
}

(async () => {
  console.log('[P2-06 smoke] base =', BASE);
  const sfx = `${Date.now().toString(36)}${Math.random().toString(36).slice(-4)}`;
  const A = await login(`A${sfx}`, `Author_${sfx}`);
  await sleep(14000);

  const circles = await call('GET', '/circles', A.accessToken);
  const circleId = circles.body.data[0].id;

  // 1) 定时发布已下线：publishAt 创建直接拒绝 20003
  const near = new Date(Date.now() + 5000).toISOString();
  const p1 = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
    content: `P2-06定时帖_${sfx}`, boardId: 'bd_tg_qushi', images: [], isAnonymous: false, visibility: 'PUBLIC', publishAt: near,
  });
  assert(p1.body.code === 20003, `定时发布被拒 20003 got ${p1.body.code}`);
  assert(p1.body.message === '定时发布功能已下线', `拒绝文案 got ${p1.body.message}`);

  // 2) 服务端草稿已下线：visibility DRAFT 创建拒绝 20003
  const d1 = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
    content: `P2-06草稿帖_${sfx}`, boardId: 'bd_tg_qushi', images: [], visibility: 'DRAFT',
  });
  assert(d1.body.code === 20003, `服务端草稿被拒 20003 got ${d1.body.code}`);
  assert(d1.body.message === '服务端草稿已下线，请使用本地草稿', `拒绝文案 got ${d1.body.message}`);

  // 3) 历史草稿读取接口保留兼容
  const drafts = await call('GET', '/posts/mine/drafts?page=1&pageSize=50', A.accessToken);
  assert(drafts.body.code === 0, '历史草稿读取接口兼容（GET /posts/mine/drafts）');

  // 4) 立即发布（无 publishAt / 非 DRAFT）仍正常
  const p2 = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
    content: `P2-06即时帖_${sfx}`, boardId: 'bd_tg_qushi', images: [], visibility: 'PUBLIC',
  });
  assert(p2.body.code === 0 && p2.body.data.visibility === 'PUBLIC', '即时发布仍 PUBLIC');
  assert(p2.body.data.publishAt === null, '即时帖 publishAt=null');

  // 5) 私密投稿不受影响
  const priv = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
    content: `P2-06私密帖_${sfx}`, boardId: 'bd_tg_qushi', images: [], visibility: 'PRIVATE',
  });
  assert(priv.body.code === 0 && priv.body.data.visibility === 'PRIVATE', '私密投稿仍正常');

  console.log('\n[P2-06 smoke] ALL PASSED');
})().catch(async (e) => {
  console.error('\n[P2-06 smoke] STOPPED:', e.message);
  process.exit(1);
});
