import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P18-9 B 分享上报覆盖面静态契约 smoke：
// - 分享回调首行静默调用 reportShareTask('miniprogram')（kind 参数，不传 postId）
// - 树洞两页绝不传 postId（树洞匿名红线）
// - 保留原有分享返回值/标题/路径/query 与 P14 单页分享逻辑
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const CALL = "void reportShareTask('miniprogram').catch(() => undefined);";

function fnBody(src, name, file) {
  const re = new RegExp(`\\n  ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n  \\},`);
  const m = src.match(re);
  assert.ok(m, `${file} 缺少 ${name} 回调`);
  return m[1];
}

// 1. 好友 + 朋友圈双回调上报
const BOTH = [
  ['pages/square/index.ts', '../../services/points', [/邀请你加入「/, /\/pages\/square\/index/]],
  ['pages/treehole/index.ts', '../../services/points', [/秘密校园匿名分享/, /\/pages\/treehole\/detail\/index\?id=/]],
  ['pages/treehole/detail/index.ts', '../../../services/points', [/秘密校园匿名分享/, /query: `id=\$\{this\.data\.id\}`/]],
  ['pages/job/detail/index.ts', '../../../services/points', [/\/pages\/job\/detail\/index\?id=\$\{this\.postId\}/, /query: `id=\$\{this\.postId\}`/]],
  ['pages/merchant/job-detail/index.ts', '../../../services/points', [/\/pages\/merchant\/job-detail\/index\?id=\$\{this\.postId\}/, /query: `id=\$\{this\.postId\}`/]],
  ['pages/party/detail/index.ts', '../../../services/points', [/\/pages\/party\/detail\/index\?id=\$\{encodeURIComponent\(this\.data\.id\)\}/, /query: `id=\$\{encodeURIComponent\(this\.data\.id\)\}`/]],
  ['pages/community/invite/index.ts', '../../../services/points', [/inviteCommunityId=/, /query: community \? 'id=' \+ encodeURIComponent\(community\.id\)/]],
  ['pages/referral/index.ts', '../../services/points', [/referralCode=\$\{code\}/, /query: `referralCode=\$\{code\}`/]],
];

for (const [file, mod, preserved] of BOTH) {
  const src = read(file);
  assert.ok(
    src.includes(`import { reportShareTask } from '${mod}';`),
    `${file} 缺少 reportShareTask import（${mod}）`,
  );
  const friend = fnBody(src, 'onShareAppMessage', file);
  const timeline = fnBody(src, 'onShareTimeline', file);
  assert.ok(friend.trimStart().startsWith(CALL), `${file} onShareAppMessage 首行未静默上报`);
  assert.ok(timeline.trimStart().startsWith(CALL), `${file} onShareTimeline 首行未静默上报`);
  assert.ok(/return\s*\{/.test(friend) && /return\s*\{/.test(timeline), `${file} 分享回调返回值丢失`);
  for (const re of preserved) {
    assert.match(src, re, `${file} 原有分享逻辑被改动：${re}`);
  }
  assert.ok(!/reportShareTask\([^)]*,/.test(src), `${file} reportShareTask 不得传第二参数（含 postId）`);
}

// 2. 树洞两页显式不传 postId（匿名红线）
for (const file of ['pages/treehole/index.ts', 'pages/treehole/detail/index.ts']) {
  const src = read(file);
  const calls = [...src.matchAll(/reportShareTask\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(calls.length >= 2, `${file} 应含两处 reportShareTask 调用`);
  assert.ok(calls.every((args) => args === "'miniprogram'"), `${file} 树洞分享不得传 postId：${calls.join(' | ')}`);
}

// 3. 只好友回调加（不新增朋友圈入口）
const FRIEND_ONLY = [
  ['pages/party/banner/index.ts', [/\/pages\/party\/banner\/index\?title=/]],
  ['pages/society/homepage/index.ts', [/\/pages\/society\/homepage\/index\?societyId=/]],
  ['pages/board/board/index.ts', [/boardId=\$\{encodeURIComponent\(boardId\)\}/]],
  ['pages/board/classify/index.ts', [/groupId=\$\{encodeURIComponent\(this\.data\.activeGroupId\)\}/]],
];

for (const [file, preserved] of FRIEND_ONLY) {
  const src = read(file);
  assert.ok(src.includes("import { reportShareTask } from '../../../services/points';"), `${file} 缺少 reportShareTask import`);
  const friend = fnBody(src, 'onShareAppMessage', file);
  assert.ok(friend.trimStart().startsWith(CALL), `${file} onShareAppMessage 首行未静默上报`);
  assert.ok(/return\s*\{/.test(friend), `${file} 分享回调返回值丢失`);
  assert.ok(!/onShareTimeline/.test(src), `${file} 不新增朋友圈入口`);
  for (const re of preserved) {
    assert.match(src, re, `${file} 原有分享逻辑被改动：${re}`);
  }
  assert.ok(!/reportShareTask\([^)]*,/.test(src), `${file} reportShareTask 不得传第二参数`);
}

// 4. 只补朋友圈回调（好友已有 P14 上报）
const TIMELINE_ONLY = [
  ['pages/confession/index.ts', "title: '表白墙', query: ''"],
  ['pages/confession/today-hit/index.ts', "title: '今日上头 · 表白墙', query: ''"],
  ['pages/confession/topic-detail/index.ts', 'query: `id=${this.topicId}`'],
  ['pages/confession/activity-detail/index.ts', 'query: `id=${this.topicId}`'],
];

for (const [file, timelineQuery] of TIMELINE_ONLY) {
  const src = read(file);
  assert.ok(/import \{ reportShareTask \} from '\.\.\/\.\.\/\.\.\/services\/points';/.test(src) || /import \{ reportShareTask \} from '\.\.\/\.\.\/services\/points';/.test(src), `${file} 缺少 reportShareTask import`);
  const friend = fnBody(src, 'onShareAppMessage', file);
  const timeline = fnBody(src, 'onShareTimeline', file);
  // 好友回调保留既有 P14 计数 + 帖子分享任务上报，不重复叠加 miniprogram 上报
  assert.ok(friend.includes("void reportShareTask('post', id).catch(() => undefined);"), `${file} 好友回调原有 post 分享上报丢失`);
  assert.ok(!friend.includes(CALL), `${file} 好友回调不得重复上报 miniprogram`);
  assert.ok(friend.includes('buildPostSharePath(id)') && friend.includes('countPostShare(id)'), `${file} 好友回调 P14 分享逻辑丢失`);
  // 朋友圈回调首行补 miniprogram 上报且保留原 query/标题
  assert.ok(timeline.trimStart().startsWith(CALL), `${file} onShareTimeline 首行未静默上报`);
  assert.ok(timeline.includes(timelineQuery), `${file} onShareTimeline 原 query 丢失`);
  assert.ok(!/reportShareTask\([^)]*,/.test(timeline), `${file} 朋友圈回调不得传 postId`);
}

// 5. 人品页自身分享保持双回调上报
{
  const src = read('pages/points/index.ts');
  const friend = fnBody(src, 'onShareAppMessage', 'pages/points/index.ts');
  const timeline = fnBody(src, 'onShareTimeline', 'pages/points/index.ts');
  assert.ok(friend.includes(CALL), 'pages/points 好友回调缺少上报');
  assert.ok(timeline.includes(CALL), 'pages/points 朋友圈回调缺少上报');
}

// 6. P14 单页分享逻辑未被破坏（post-detail 未授权改动，需保持原样能力）
{
  const detail = read('pages/post-detail/index.ts');
  assert.ok(detail.includes("void reportShareTask('post', this.postId).catch(() => undefined);"), 'post-detail 帖子分享上报丢失');
  assert.ok(detail.includes('buildPostSharePath(this.postId)') && detail.includes('buildPostShareQuery(this.postId)'), 'post-detail 单页分享路径丢失');
  assert.ok(detail.includes('void this.addShareTimes();'), 'post-detail 分享计数丢失');
  assert.ok(detail.includes('if (this.data.singlePage) return;'), 'post-detail 单页鉴权守卫丢失');
}

console.log('smoke-p18-share-report: ALL PASS');
