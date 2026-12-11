#!/usr/bin/env node
/**
 * 种子内容精确修数：按 content 精确匹配，把库内种子帖旧内容整条替换为新内容
 * （UPDATE 不删行、不动 createdAt，无 FK 风险；配合 seed-import-remote.sh --fix 走隧道使用）。
 * 用法：DATABASE_URL=... node scripts/seed-fix-content.mjs <pairs.json> [--json <seedJSON>] [--dry-run]
 *   pairs.json 格式：[{"old": "库内旧内容", "new": "JSON 里的新内容"}, ...]
 * 安全边界（任一不满足则全部中止，零写入）：
 *   JSON 侧：new 在种子 JSON 恰出现 1 次、old 恰 0 次（保证修完 JSON 与库一致）
 *   库侧：old 在 post + anonymousPost（限种子夹具账号）合计恰 1 行、new 合计 0 行
 * 写入：按定位表 updateMany(content 旧→新，authorId/anonId 限种子夹具)，逐条后置复核 new=1/old=0
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const pairsPath = args.find((a) => !a.startsWith('--'));
const dry = args.includes('--dry-run');
const ji = args.indexOf('--json');
const jsonPath = ji > -1 ? args[ji + 1] : 'scripts/seed-content-daily.json';
if (!pairsPath || !process.env.DATABASE_URL || (ji > -1 && !args[ji + 1])) {
  console.error('用法: DATABASE_URL=... node scripts/seed-fix-content.mjs <pairs.json> [--json <seedJSON>] [--dry-run]');
  process.exit(2);
}
const pairs = JSON.parse(fs.readFileSync(pairsPath, 'utf8'));
if (!Array.isArray(pairs) || pairs.length === 0) {
  console.error('pairs 必须为非空数组 [{"old","new"},...]');
  process.exit(2);
}
for (const [i, p] of pairs.entries()) {
  if (typeof p.old !== 'string' || typeof p.new !== 'string' || !p.old || !p.new || p.old === p.new) {
    console.error(`pairs[${i}] 格式错误（old/new 需非空字符串且不相等）`);
    process.exit(2);
  }
}
const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const jsonCount = (s) => {
  let n = 0;
  for (const mod of ['confession', 'treehole']) {
    for (const day of Object.keys(data[mod] || {})) {
      for (const p of data[mod][day]) if (p.content === s) n++;
    }
  }
  return n;
};

const { PrismaClient } = await import('@prisma/client');
const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const uids = (await db.user.findMany({ where: { openid: { startsWith: 'seed_content_' } } })).map((u) => u.id);
const aids = (await db.anonymousProfile.findMany({ where: { userId: { in: uids } } })).map((x) => x.anonId);

const brief = (s) => (s.length > 18 ? s.slice(0, 18) + '…' : s);
let fail = 0;
const located = [];
// 前置校验全部通过才允许写入
for (const [i, p] of pairs.entries()) {
  const jn = jsonCount(p.new);
  const jo = jsonCount(p.old);
  const oldPost = await db.post.count({ where: { content: p.old, authorId: { in: uids } } });
  const oldAnon = await db.anonymousPost.count({ where: { content: p.old, anonId: { in: aids } } });
  const newTotal =
    (await db.post.count({ where: { content: p.new, authorId: { in: uids } } })) +
    (await db.anonymousPost.count({ where: { content: p.new, anonId: { in: aids } } }));
  let table = null;
  if (oldPost === 1 && oldAnon === 0) table = 'post';
  else if (oldPost === 0 && oldAnon === 1) table = 'anonymousPost';
  const ok = jn === 1 && jo === 0 && table !== null && newTotal === 0;
  if (!ok) fail += 1;
  else located.push({ ...p, i, table });
  console.log(`${ok ? 'PASS' : 'FAIL'} 前置#${i} JSON(new=${jn}/old=${jo}) 库(post=${oldPost},anon=${oldAnon},new=${newTotal}) 定位=${table ?? '无'} | ${brief(p.old)} → ${brief(p.new)}`);
}
if (fail > 0) {
  console.error(`前置校验 ${fail} 条不通过，全部中止（零写入）`);
  await db.$disconnect();
  process.exit(1);
}
if (dry) {
  console.log(`--dry-run：将更新 ${located.length} 行，未写库`);
  await db.$disconnect();
  process.exit(0);
}

for (const p of located) {
  const where = p.table === 'post' ? { content: p.old, authorId: { in: uids } } : { content: p.old, anonId: { in: aids } };
  const r = await db[p.table].updateMany({ where, data: { content: p.new } });
  if (r.count !== 1) {
    console.error(`FAIL 写入#${p.i} ${p.table} count=${r.count}（预期 1），中止后续`);
    await db.$disconnect();
    process.exit(1);
  }
  const afterNew = await db[p.table].count({ where: { content: p.new } });
  const afterOld = await db[p.table].count({ where: { content: p.old } });
  const ok = afterNew === 1 && afterOld === 0;
  if (!ok) fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} 后置#${p.i} ${p.table} new=${afterNew}/old=${afterOld} | ${brief(p.new)}`);
}
await db.$disconnect();
console.log(fail === 0 ? `FIX ALL PASS（${pairs.length} 条）` : `FIX FAILED: ${fail} 项`);
process.exit(fail === 0 ? 0 : 1);
