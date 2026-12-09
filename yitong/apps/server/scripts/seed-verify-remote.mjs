/**
 * 种子内容线上库只读验证（配合 seed-import-remote.sh 的 SSH 隧道使用）：
 * 用法：node scripts/seed-verify-remote.mjs <seed JSON 路径>
 * 依赖环境变量：DATABASE_URL（指向隧道后的生产库）
 * 校验：JSON 每个日期键在库内每天 15+15；无未来帖；anonId 无真实 uid；content 零重复；
 *       图片 URL 前缀 posts/seed-content/；按 JSON 最新日期抽 8 张公网可达。
 */
import fs from 'node:fs';

const jsonPath = process.argv[2];
if (!jsonPath || !process.env.DATABASE_URL) {
  console.error('用法: DATABASE_URL=... node scripts/seed-verify-remote.mjs <seed JSON 路径>');
  process.exit(2);
}
const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const days = Object.keys(data.confession).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
const lastDays = days.slice(-2);

const { PrismaClient } = await import('@prisma/client');
const p = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const uids = (await p.user.findMany({ where: { openid: { startsWith: 'seed_content_' } } })).map((u) => u.id);
const aids = (await p.anonymousProfile.findMany({ where: { userId: { in: uids } } })).map((x) => x.anonId);
const posts = await p.post.findMany({ where: { authorId: { in: uids } }, select: { createdAt: true, images: true, content: true } });
const anons = await p.anonymousPost.findMany({ where: { anonId: { in: aids } }, select: { createdAt: true, images: true, content: true, anonId: true } });
const bjDay = (r) => new Date(r.createdAt.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const byDay = (arr) => { const m = {}; for (const r of arr) { const d = bjDay(r); m[d] = (m[d] || 0) + 1; } return m; };
const pm = byDay(posts); const am = byDay(anons);

let fail = 0;
const check = (name, ok, detail) => { if (!ok) fail += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' | ' + detail : ''}`); };

for (const d of lastDays) {
  check(`计数 ${d}`, pm[d] === 15 && am[d] === 15, `表白墙 ${pm[d] ?? 0}/15 树洞 ${am[d] ?? 0}/15`);
}
const nowBj = Date.now() + 8 * 3600 * 1000;
const future = [...posts, ...anons].filter((r) => r.createdAt.getTime() > nowBj).length;
check('未来帖=0', future === 0, `${future} 条`);
check('anonId 泄漏 uid=0', anons.filter((a) => uids.some((u) => a.anonId.includes(u))).length === 0);
const dup = (arr) => { const s = new Set(); let n = 0; for (const r of arr) { if (s.has(r.content)) n++; s.add(r.content); } return n; };
check('content 重复=0', dup(posts) === 0 && dup(anons) === 0);
const allImgs = [...posts, ...anons].flatMap((r) => r.images);
check('图片前缀 posts/seed-content/', allImgs.every((u) => u.includes('/posts/seed-content/')), `${new Set(allImgs).size} unique`);
// 相邻间隔（最近 2 天，同模块同日）
for (const [label, arr] of [['表白墙', posts], ['树洞', anons]]) {
  let bad = 0;
  for (const d of lastDays) {
    const ts = arr.filter((r) => bjDay(r) === d).map((r) => r.createdAt.getTime()).sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] < 10 * 60000) bad += 1;
  }
  check(`间隔>=10min ${label}`, bad === 0, `${bad} 处违规`);
}
// 公网抽查（直接 fetch 图片 URL 本身，Node20 自带 fetch）
const newest = [...posts, ...anons].filter((r) => bjDay(r) === days[days.length - 1]).flatMap((r) => r.images);
let ok = 0; let badUrl = 0;
for (const u of [...new Set(newest)].slice(0, 8)) {
  try { const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); r.ok ? ok++ : badUrl++; } catch { badUrl++; }
}
check('公网图片抽查', badUrl === 0 && ok > 0, `ok=${ok} bad=${badUrl}`);
await p.$disconnect();
console.log(fail === 0 ? 'VERIFY ALL PASS' : `VERIFY FAILED: ${fail} 项`);
process.exit(fail === 0 ? 0 : 1);
