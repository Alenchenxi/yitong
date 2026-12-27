/**
 * P1-11 smoke：草稿 / 私密投稿（P24-01 起服务端草稿 DRAFT 已下线，仅保留历史读取兼容与私密投稿）
 */
const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
const LOGIN_GAP_MS = parseInt(process.env.SMOKE_LOGIN_GAP_MS || '14000', 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(code, nickname) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${BASE}/auth/wx-login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, role: 'user', nickname }),
    });
    const j = await r.json();
    if (j.code === 0) return j.data;
    if (r.status === 429) { await sleep(LOGIN_GAP_MS); continue; }
    throw new Error(`login ${code}: ${JSON.stringify(j)}`);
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
  console.log('[P1-11 smoke] base =', BASE);
  const sfx = Date.now().toString(36).slice(-8);
  const A = await login(`dp-A-${sfx}-aaaa`, `DpA_${sfx}`);
  await sleep(LOGIN_GAP_MS);
  const B = await login(`dp-B-${sfx}-bbbb`, `DpB_${sfx}`);
  const circle = (await call('GET', '/circles', A.accessToken)).body.data[0];

  // 1) P24-01：服务端 DRAFT 已下线拒绝 20003；私密 / 公开正常创建
  const draft = await call('POST', `/circles/${circle.id}/posts`, A.accessToken, {
    content: '我的草稿 1', visibility: 'DRAFT', boardId: 'bd_tg_qushi',
  });
  assert(draft.body.code === 20003, `create DRAFT 已下线拒绝 20003 got ${draft.body.code}`);

  const priv = await call('POST', `/circles/${circle.id}/posts`, A.accessToken, {
    content: '我的私密 1', visibility: 'PRIVATE', boardId: 'bd_tg_qushi',
  });
  assert(priv.body.code === 0 && priv.body.data.visibility === 'PRIVATE', 'create PRIVATE');
  const privId = priv.body.data.id;

  const pub = await call('POST', `/circles/${circle.id}/posts`, A.accessToken, {
    content: '公开 1', visibility: 'PUBLIC', boardId: 'bd_tg_qushi',
  });
  assert(pub.body.code === 0 && pub.body.data.visibility === 'PUBLIC', 'create PUBLIC');
  const pubId = pub.body.data.id;

  // 2) 他人：B 调 getPost 看 A 的 private 应找不到（20003）；public 应 OK
  const bGetPriv = await call('GET', `/posts/${privId}`, B.accessToken);
  assert(bGetPriv.body.code === 20003, 'B 看 A private 20003');
  const bGetPub = await call('GET', `/posts/${pubId}`, B.accessToken);
  assert(bGetPub.body.code === 0, 'B 看 A public OK');

  // 3) 自己：A 可读自己所有
  for (const id of [privId, pubId]) {
    const r = await call('GET', `/posts/${id}`, A.accessToken);
    assert(r.body.code === 0, `A read ${id}`);
  }

  // 4) 历史草稿接口兼容读取 + 我的私密列表
  const myDrafts = await call('GET', `/posts/mine/drafts?page=1&pageSize=20`, A.accessToken);
  assert(myDrafts.body.code === 0, 'my drafts 兼容读取');
  assert(!myDrafts.body.data.list.some((p) => p.id === privId), 'PRIVATE 不在我的草稿');
  assert(!myDrafts.body.data.list.some((p) => p.id === pubId), 'PUBLIC 不在我的草稿');

  const myPrivate = await call('GET', `/posts/mine/private?page=1&pageSize=20`, A.accessToken);
  assert(myPrivate.body.code === 0, 'my private');
  assert(myPrivate.body.data.list.some((p) => p.id === privId), 'PRIVATE 出现在我的私密');

  // 5) 我的发布（含私密 + 公开）
  const myPosts = await call('GET', '/posts/mine', A.accessToken);
  assert(myPosts.body.data.list.some((p) => p.id === privId), 'private 在我的发布');
  assert(myPosts.body.data.list.some((p) => p.id === pubId), 'public 在我的发布');

  // 6) feed 只含 PUBLIC
  const feed = await call('GET', '/posts/feed?limit=50', A.accessToken);
  assert(!feed.body.data.list.some((p) => p.id === privId), 'PRIVATE 不在 feed');
  assert(feed.body.data.list.some((p) => p.id === pubId), 'PUBLIC 在 feed');

  // 7) 编辑 PUBLIC -> PRIVATE 正常；编辑显式改 DRAFT 拒绝 20003
  const pubToPriv = await call('PUT', `/posts/${pubId}`, A.accessToken, {
    content: '公开改私密', visibility: 'PRIVATE',
  });
  assert(pubToPriv.body.data.visibility === 'PRIVATE', 'PUT 改 PUBLIC -> PRIVATE');
  const feed2 = await call('GET', '/posts/feed?limit=50', A.accessToken);
  assert(!feed2.body.data.list.some((p) => p.id === pubId), '改 PRIVATE 后不在 feed');

  const toDraft = await call('PUT', `/posts/${pubId}`, A.accessToken, {
    content: '改回草稿', visibility: 'DRAFT',
  });
  assert(toDraft.body.code === 20003, `PUT 改 DRAFT 拒绝 20003 got ${toDraft.body.code}`);

  // 8) 私密 -> 公开（历史草稿迁移路径同口径）
  const privToPub = await call('PUT', `/posts/${privId}`, A.accessToken, {
    content: '私密改公开', visibility: 'PUBLIC',
  });
  assert(privToPub.body.code === 0 && privToPub.body.data.visibility === 'PUBLIC', 'PUT 改 PRIVATE -> PUBLIC');
  const feed3 = await call('GET', '/posts/feed?limit=50', A.accessToken);
  assert(feed3.body.data.list.some((p) => p.id === privId), '改 PUBLIC 后进 feed');

  console.log('\n[P1-11 smoke] ALL PASSED');
})().catch((e) => {
  console.error('\n[P1-11 smoke] STOPPED:', e.message);
  process.exit(1);
});
