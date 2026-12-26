/* eslint-disable no-console */
/**
 * P7 校园豆赞赏 + 赞赏墙 + 人民币赞赏下线 smoke：静态契约 + 可选运行时端到端。
 *
 * 静态覆盖（默认也跑，不依赖 server）：
 *   - 后端：PointSource ADMIRE/ADMIRE_INCOME 复用；points 模块赞赏接口（POST /points/admire、
 *     GET /points/admire/wall）；预设 20/66/99/233 + 自定义；帖子/评论目标校验；不能自赞（81006）；
 *     余额不足 81001 文案「校园豆不足」；双向流水 + 幂等键 requestId；点赞/已赞态/累计/人数；
 *     Confession PostVo/CommentVo 附 admireCount/admireTotal/admired/recentAdmirers；
 *     人民币赞赏下线：reward.controller 与 payment.service 拒新单 50011，RewardPlan/PostReward/
 *     PaymentOrder 历史数据模型与查询保留
 *   - 前端：services/reward.ts 改校园豆口径（ADMIRE_PRESETS 20/66/99/233、admirePost/admireComment/
 *     getAdmireWall/getPointsSummary）；post-detail 赞赏弹层（预设 + 自定义 + 当前校园豆 + 赞赏墙入口），
 *     操作栏与评论/回复操作行 + 长按菜单接入，已赞赏态与 number；独立赞赏墙页
 *     「N 人已赞赏 / 共获得 X 校园豆赞赏 / 还没有人赞赏」；P6/P4/P3/P1 既有能力保留；WXML 合规
 *
 * 运行时覆盖（需本地 server 已起，dev mock；`--static` 跳过；会写测试数据，见末尾清理提示）：
 *   - 帖子赞赏扣加双向流水、幂等重放、余额不足 81001「校园豆不足」、自赞 81006
 *   - 评论赞赏、赞赏墙（人数/累计/头像）、详情已赞态与 number
 *   - 旧人民币赞赏下单被拒 50011
 *
 * 用法：
 *   node apps/server/scripts/smoke-p7-admire.mjs            # 静态 + 运行时
 *   node apps/server/scripts/smoke-p7-admire.mjs --static   # 仅静态
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const repoRoot = path.resolve(here, '../../..'); // yitong
const miniRoot = path.join(repoRoot, 'apps/user-miniprogram');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

const [
  pointsConstants,
  pointsService,
  pointsController,
  pointsDto,
  confessionService,
  confessionTypes,
  confessionController,
  paymentService,
  rewardController,
  rewardSmokeSpec,
  admireSpec,
  schemaPrisma,
  rewardServiceFront,
  confessionServiceFront,
  detailTs,
  detailWxml,
  detailWxss,
  wallTs,
  wallWxml,
  wallWxss,
  wallJson,
  appJson,
] = await Promise.all([
  read('apps/server/src/modules/points/points.constants.ts'),
  read('apps/server/src/modules/points/points.service.ts'),
  read('apps/server/src/modules/points/points.controller.ts'),
  read('apps/server/src/modules/points/dto.ts'),
  read('apps/server/src/modules/confession/confession.service.ts'),
  read('apps/server/src/modules/confession/types.ts'),
  read('apps/server/src/modules/confession/confession.controller.ts'),
  read('apps/server/src/modules/payment/payment.service.ts'),
  read('apps/server/src/modules/payment/reward.controller.ts'),
  read('apps/server/scripts/smoke-post-reward.mjs'),
  read('apps/server/test/points/admire.spec.ts'),
  read('apps/server/prisma/schema.prisma'),
  read('apps/user-miniprogram/services/reward.ts'),
  read('apps/user-miniprogram/services/confession.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.wxml'),
  read('apps/user-miniprogram/pages/post-detail/index.wxss'),
  read('apps/user-miniprogram/pages/post-detail/admire-wall.ts'),
  read('apps/user-miniprogram/pages/post-detail/admire-wall.wxml'),
  read('apps/user-miniprogram/pages/post-detail/admire-wall.wxss'),
  read('apps/user-miniprogram/pages/post-detail/admire-wall.json'),
  read('apps/user-miniprogram/app.json'),
]);

const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.error(`  ✗ ${name}`);
  }
}

console.log('== 1. 后端：校园豆赞赏规则与接口 ==');
check('PointSource 复用 ADMIRE / ADMIRE_INCOME（schema 无新增枚举）', /ADMIRE\b/.test(schemaPrisma) && /ADMIRE_INCOME\b/.test(schemaPrisma));
check('预设档位 20/66/99/233 + 自定义金额上下限', /ADMIRE_PRESETS = \[20, 66, 99, 233\]/.test(pointsConstants) && /ADMIRE_AMOUNT_MAX/.test(pointsConstants) && /ADMIRE_AMOUNT_MIN/.test(pointsConstants));
check('bizType 区分帖子/评论（admire_post / admire_comment）', /POST: 'admire_post'/.test(pointsConstants) && /COMMENT: 'admire_comment'/.test(pointsConstants));
check('余额不足文案「校园豆不足」（81001）', /ADMIRE_INSUFFICIENT_MESSAGE = '校园豆不足'/.test(pointsConstants) && /bizCode === 81001/.test(pointsService) && /ADMIRE_INSUFFICIENT_MESSAGE/.test(pointsService));
check('双向流水：支出 ADMIRE / 收入 ADMIRE_INCOME', /sourceOut: PointSource\.ADMIRE\b/.test(pointsService) && /sourceIn: PointSource\.ADMIRE_INCOME/.test(pointsService));
check('幂等键含 user + bizType + bizId + requestId（防重复提交/重复自增）', /`admire:\$\{uid\}:\$\{target\.bizType\}:\$\{target\.bizId\}:\$\{rid\}`/.test(pointsService) && /requestId\?\.trim\(\)/.test(pointsService));
check('不能自赞（作者===赞赏人抛 81006）', /target\.authorId === uid/.test(pointsService) && /POINTS_ERR\.TRANSFER_SELF/.test(pointsService));
check('目标校验：帖子 APPROVED+PUBLIC+未删；评论未删且所属帖可见', /resolveAdmireTarget/.test(pointsService) && /status: PostStatus\.APPROVED, visibility: 'PUBLIC', deletedAt: null/.test(pointsService) && /comment\.post\.status !== PostStatus\.APPROVED/.test(pointsService));
check('赞赏墙：读路径有上限（aggregate 累计 / groupBy 人数 / 头像封顶 50 / findFirst 已赞）', /async getAdmireWall\(/.test(pointsService) && /avatarList/.test(pointsService) && /ADMIRE_WALL_AVATAR_LIMIT/.test(pointsService) && /_sum: \{ delta: true \}/.test(pointsService) && /groupBy\(\{ by: \['userId'\]/.test(pointsService) && /admired: !!uid && !!mine/.test(pointsService));
check('赞赏可见性：Post 分支 AND postVisibilityFilter + 圈内互动许可（封禁 80015）+ 注销作者 20003', /this\.publicationPolicy\.postVisibilityFilter\(post\.communityId\)/.test(pointsService) && /assertCommunityInteractionAllowed\(uid, target\.communityId\)/.test(pointsService) && /post\.author\.deletedAt/.test(pointsService));
check('详情聚合 + 评论批量统计（已赞态与 number）', /async getAdmireDetail\(/.test(pointsService) && /async getAdmireStatsMap\(/.test(pointsService) && /admired/.test(pointsService));
check('控制器：POST /points/admire + GET /points/admire/wall', /@Post\('admire'\)/.test(pointsController) && /@Get\('admire\/wall'\)/.test(pointsController) && /this\.points\.admire\(uid, dto\.targetType, dto\.targetId, dto\.amount, dto\.requestId\)/.test(pointsController));
check('DTO：targetType POST/COMMENT、amount 正整数、requestId 幂等键校验', /@IsIn\(\['POST', 'COMMENT'\]\)[\s\S]*?targetType!: 'POST' \| 'COMMENT';[\s\S]*?@Min\(1\)[\s\S]*?@Max\(999999\)[\s\S]*?amount!: number;/.test(pointsDto) && /requestId\?: string;/.test(pointsDto));

console.log('== 2. 服务端读路径（帖子/评论已赞态与 number） ==');
check('PostVo 加 admireCount/admireTotal/admired/recentAdmirers', /admireCount\?: number;[\s\S]*?admireTotal\?: number;[\s\S]*?admired\?: boolean;[\s\S]*?recentAdmirers\?: RecentAdmirerVo\[\]/.test(confessionTypes));
check('CommentVo 加 admireCount/admireTotal/admired', /admireCount: number;[\s\S]*?admireTotal: number;[\s\S]*?admired: boolean;/.test(confessionTypes));
check('getPost 调 points.getAdmireDetail 并回填详情', /this\.points\.getAdmireDetail\('POST', id, uid, RECENT_ADMIRERS_SIZE\)/.test(confessionService) && /admireCount: admireDetail\.count/.test(confessionService) && /recentAdmirers: admireDetail\.recentAdmirers/.test(confessionService));
check('listComments/listReplies 批量查评论赞赏统计并透出', /this\.points\.getAdmireStatsMap\('COMMENT', commentIds, uid\)/.test(confessionService) && /this\.points\.getAdmireStatsMap\('COMMENT', replyIds, uid\)/.test(confessionService));
check('toCommentVo 输出 admireCount/admireTotal/admired（缺省 0/false）', /admireCount: admire\?\.count \?\? 0/.test(confessionService) && /admireTotal: admire\?\.total \?\? 0/.test(confessionService) && /admired: admit\?\.admired \?\? false|admired: admire\?\.admired \?\? false/.test(confessionService));

console.log('== 3. 人民币赞赏下线（历史数据保留） ==');
check('reward.controller 拒绝新单 50011（人民币赞赏已下线）', /REWARD_DISCONTINUED_CODE/.test(rewardController) && /throw new BizException\(REWARD_DISCONTINUED_CODE, REWARD_DISCONTINUED_MESSAGE/.test(rewardController));
check('payment.service createRewardOrder 拒绝新单 50011', /async createRewardOrder\(.*?\): Promise<never>[\s\S]*?throw new BizException\(REWARD_DISCONTINUED_CODE, REWARD_DISCONTINUED_MESSAGE/.test(paymentService) && /50011/.test(paymentService));
check('RewardPlan / PostReward / PaymentOrder 模型与历史查询保留', /model RewardPlan/.test(schemaPrisma) && /model PostReward/.test(schemaPrisma) && /model PaymentOrder/.test(schemaPrisma) && /postReward\.create\(/.test(paymentService) && /listRewarders/.test(confessionService));
check('旧静态 smoke & P7 单测存在（回归可跑）', /校园豆赞赏/.test(rewardSmokeSpec) && /校园豆赞赏/.test(admireSpec) && /校园豆不足/.test(admireSpec) && /ADMIRE/.test(admireSpec));
check('无 schema.prisma / 新增 migration 依赖（P7 不改 schema）', !/admire_|ADMIRE_ACCOUNT/.test(schemaPrisma));

console.log('== 4. 前端：赞赏 service / 类型 ==');
check('services/reward.ts：预设 20/66/99/233 + 校园豆口径 API', /ADMIRE_PRESETS[^=]*=\s*\[20,\s*66,\s*99,\s*233\]/.test(rewardServiceFront) && /\/points\/admire/.test(rewardServiceFront) && /admirePost|admireComment/.test(rewardServiceFront) && /getAdmireWall/.test(rewardServiceFront) && /getPointsSummary/.test(rewardServiceFront));
check('services/reward.ts：targetType POST/COMMENT + requestId', /'POST' \| 'COMMENT'/.test(rewardServiceFront) && /requestId/.test(rewardServiceFront));
check('services/confession.ts：PostVo/CommentVo 校园豆赞赏字段', /admireCount\?: number;[\s\S]*?admireTotal\?: number;[\s\S]*?admired\?: boolean;/.test(confessionServiceFront) && /RecentAdmirerVo/.test(confessionServiceFront));
check('services/reward.ts 不再含人民币下单/支付参数类型', !/planCode|createPostReward|listRewardPlans|wxPayParams/.test(rewardServiceFront));

console.log('== 5. 前端：详情页与赞赏墙 ==');
check('帖子操作栏：已赞赏态 + number（逆向：有数显数字 / 无数显赞赏；评论仍保留已赞赏 X）', /admire-link[\s\S]*?openPostAdmire[\s\S]*?admireBarText/.test(detailWxml) && /buildAdmireBarText/.test(detailTs) && /buildAdmireActionText/.test(detailTs) && /已赞赏 \$\{total\}/.test(detailTs));
check('帖子赞赏墙块：N 人已赞赏 · 共获得 X 校园豆赞赏 + 头像', /admire-wall[\s\S]*?recentAdmirers[\s\S]*?admireSummaryText/.test(detailWxml) && /buildAdmireSummaryText/.test(detailTs) && /人已赞赏 · 共获得/.test(detailTs));
check('评论/回复：已赞赏态 + number + 点击赞赏', /c-admire[\s\S]*?openCommentAdmire/.test(detailWxml) && /r-admire[\s\S]*?openCommentAdmire/.test(detailWxml) && /applyAdmireResult/.test(detailTs));
check('评论长按菜单：回复/复制/赞赏/举报/删除/置顶（本人无赞赏）', /key: 'reply'/.test(detailTs) && /key: 'copy'/.test(detailTs) && /key: 'admire'/.test(detailTs) && /key: 'report'/.test(detailTs) && /key: 'delete'/.test(detailTs) && /key: 'setTop'/.test(detailTs) && /comment\.authorId !== myId/.test(detailTs) && /openAdmireSheet\('COMMENT', comment\.id\)/.test(detailTs));
check('赞赏弹层：预设 20/66/99/233 + 自定义金额输入', /admire-preset-list/.test(detailWxml) && /admirePresets/.test(detailWxml) && /admire-custom-input/.test(detailWxml) && /placeholder="输入其他数值"/.test(detailWxml));
check('赞赏弹层：当前校园豆（确定按钮）+ 赞赏墙入口', /当前校园豆：\{\{admireAllScore\}\}/.test(detailWxml) && /赞赏墙 ＞/.test(detailWxml) && /goAdmireWallFromSheet/.test(detailWxml));
check('余额不足前端提示「校园豆不足」+ 未选数值「请选择数值」', /校园豆不足/.test(detailTs) && /请选择数值/.test(detailTs));
check('自定义金额二次确认 + 预设直接提交（对齐逆向）', /确认赞赏 \$\{amount\} 校园豆\?/.test(detailTs) && /selectedAdmireIndex === -1/.test(detailTs));
check('防重复提交：requestId 幂等键 + admiring 守卫 + 请求中禁关', /admireRequestId/.test(detailTs) && /if \(this\.data\.admiring\) return/.test(detailTs) && /admiring: true/.test(detailTs) && /if \(this\.data\.admiring\) return;/.test(detailTs));
check('人民币赞赏入口/流程已移除（无 ¥ 档位 / wx.requestPayment / syncOrderStatus）', !/¥\{\{item\.price\}\}/.test(detailWxml) && !/不可退款/.test(detailWxml) && !/wx\.requestPayment/.test(detailTs) && !/createPostReward|listRewardPlans|listPostRewarders/.test(detailTs) && !/rewardSheetVisible|rewardersVisible/.test(detailWxml));
check('独立赞赏墙页：N 人已赞赏 / 共获得 X 校园豆赞赏 / 还没有人赞赏', /人已赞赏/.test(wallTs) && /共获得 \$\{r\.total \?\? 0\} 校园豆赞赏/.test(wallTs) && /还没有人赞赏/.test(wallTs) && /avatarList\.length > 0/.test(wallWxml) && /emptyText/.test(wallWxml));
check('独立赞赏墙页：注册路由 + 标题 + 头像网格样式', appRoutes.has('pages/post-detail/admire-wall') && /"navigationBarTitleText": "赞赏墙"/.test(wallJson) && /\.single-avatar \{[\s\S]*?width: 70rpx/.test(wallWxss) && /getAdmireWall\(this\.data\.targetType, this\.data\.targetId\)/.test(wallTs));
check('赞赏墙页兼容逆向 targetId=postId|commentId + 主题订阅', /targetId\.includes\('\|'\)/.test(wallTs) && /subscribeTheme/.test(wallTs) && /theme-\{\{theme\}\}/.test(wallWxml));

console.log('== 6. 既有能力保留（P6/P4/P3/P1） ==');
check('P6：LikeWall 点赞墙 + 评论排序三态 + 大字号', /like-wall-grid/.test(detailWxml) && /等 \{\{post\.likeCountText\}\} 位朵友为你点赞/.test(detailWxml) && /commentSort/.test(detailTs) && /bigFont/.test(detailWxml));
check('P6：评论图片 + 软删占位 + 长按菜单', /commentImageUrl/.test(detailTs) && /该评论已删除/.test(detailWxml) && /onCommentLongPress/.test(detailWxml));
check('P4：主题根类 + 订阅；P3：投票卡 + 关闭评论；几何隔离骨架', /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/.test(detailWxml) && /subscribeTheme/.test(detailTs) && /vote-card/.test(detailWxml) && /作者已关闭评论/.test(detailWxml) && /scroll-view[\s\S]*?page-body/.test(detailWxml) && !/position:\s*fixed/.test(detailWxss.match(/\.bar\s*\{[^}]*\}/)?.[0] ?? ''));
check('P1：回复分页/锚点/评论点赞/校园豆钩子', /loadMoreReplies/.test(detailTs) && /locateAnchor/.test(detailTs) && /onCommentLike/.test(detailTs) && /awardComment|awardPost|recordBrowse/.test(confessionService));
check('弹层互斥（点赞弹层 / 赞赏弹层 / 举报弹层）隐藏底部输入栏', /\{\{(!singlePage && )?!likersVisible && !admireSheetVisible && !reportSheetVisible\}\}/.test(detailWxml));

console.log('== 7. WXML 合规（新增块零方法调用/数组对象字面量） ==');
const blocks = [
  ['P7 赞赏入口', detailWxml.match(/<!-- P7 人品赞赏入口[\s\S]*?\n\s*<!-- P0-31 点赞墙/)?.[0] ?? ''],
  ['P7 赞赏墙块', detailWxml.match(/<!-- P7 人品赞赏墙：[\s\S]*?\n\s*<!-- P1-10 作者操作/)?.[0] ?? ''],
  ['P7 赞赏弹层', detailWxml.match(/<!-- P7 人品赞赏半屏弹层[\s\S]*?\n\s*<!-- P2-81/)?.[0] ?? ''],
  ['P7 赞赏墙页', wallWxml],
];
for (const [name, block] of blocks) {
  check(`提取到 WXML 块：${name}`, block.length > 0);
  const bad = /\.indexOf\(|\.map\(|\.filter\(|\.join\(|\|\| \[\]|\|\| \{\}|\.slice\(|\.toString\(/.exec(block);
  check(`WXML 块「${name}」无方法调用/数组对象字面量${bad ? `（命中 ${bad[0]}）` : ''}`, !bad);
}

console.log(`\n静态断言结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  process.exitCode = 1;
  process.exit(1);
}

if (process.argv.includes('--static')) {
  console.log('（--static：跳过运行时 smoke）');
  process.exit(0);
}

// ===== 运行时端到端（需本地 server 已起，dev mock 模式） =====
const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
function assert(cond, msg) {
  if (!cond) {
    console.error('  ✗ FAIL:', msg);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log('  ✓', msg);
}
async function login(code) {
  const r = await fetch(`${BASE}/auth/wx-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, role: 'user' }),
  });
  const j = await r.json();
  if (!r.ok || j.code !== 0) throw new Error(`login(${code}) failed: ${r.status} ${JSON.stringify(j)}`);
  return j.data;
}
async function call(method, p, token, body) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  return { status: r.status, body: j };
}

try {
  console.log(`\n== 8. 运行时 smoke（${BASE}） ==`);
  const sfx = Date.now().toString(36).slice(-6);
  // mock code 前 8 位即 openid，三用户前 8 位必须不同
  const A = await login(`p7a-user-${sfx}`);
  const B = await login(`p7b-user-${sfx}`);
  const C = await login(`p7c-user-${sfx}`);
  const circles = await call('GET', '/circles', A.accessToken);
  assert(circles.body.code === 0, 'GET /circles');
  const postRes = await call('POST', `/circles/${circles.body.data[0].id}/posts`, A.accessToken, {
    content: `smoke p7 校园豆赞赏帖 ${sfx}`,
    boardId: 'bd_tg_qushi',
  });
  assert(postRes.body.code === 0, 'A 创建帖子');
  const postId = postRes.body.data.id;

  // A 发帖后先取基线余额（发帖可能触发校园豆奖励/任务流水，不能硬编码初始 100）
  const aSummaryBase = await call('GET', '/points/summary', A.accessToken);
  assert(aSummaryBase.body.code === 0, 'A GET /points/summary（赞赏前基线）');
  const aBase = aSummaryBase.body.data.balance;

  const bSummary0 = await call('GET', '/points/summary', B.accessToken);
  assert(bSummary0.body.code === 0, 'B GET /points/summary');
  const balance0 = bSummary0.body.data.balance;

  // 预设 66：B 赞赏 A 的帖子
  const req1 = `smoke-admire-post-${sfx}`;
  const postAdmire = await call('POST', '/points/admire', B.accessToken, {
    targetType: 'POST',
    targetId: postId,
    amount: 66,
    requestId: req1,
  });
  assert(postAdmire.body.code === 0, `B 赞赏帖子 66（${JSON.stringify(postAdmire.body)}）`);
  assert(
    postAdmire.body.data.total === 66 && postAdmire.body.data.count === 1 && postAdmire.body.data.admired === true,
    '帖子赞赏返回 total=66/count=1/admired=true',
  );
  assert(postAdmire.body.data.balance === balance0 - 66, `B 余额扣减 66（${postAdmire.body.data.balance}）`);

  // 幂等重放：同一 requestId 不重复扣加
  const replay = await call('POST', '/points/admire', B.accessToken, {
    targetType: 'POST',
    targetId: postId,
    amount: 66,
    requestId: req1,
  });
  assert(replay.body.code === 0 && replay.body.data.already === true, '同一 requestId 重放返回 already=true');
  assert(replay.body.data.total === 66 && replay.body.data.balance === balance0 - 66, '幂等重放不重复扣加');
  const bLedger = await call('GET', '/points/ledger?limit=50', B.accessToken);
  const bAdmireRows = (bLedger.body.data.list ?? []).filter((x) => x.source === 'ADMIRE');
  assert(bAdmireRows.length === 1 && bAdmireRows[0].delta === -66, '支出方流水：1 条 ADMIRE -66');
  const aLedger = await call('GET', '/points/ledger?limit=50', A.accessToken);
  const aIncome = (aLedger.body.data.list ?? []).find((x) => x.source === 'ADMIRE_INCOME');
  assert(aIncome && aIncome.delta === 66, '收入方流水：1 条 ADMIRE_INCOME +66');
  const aSummary0 = await call('GET', '/points/summary', A.accessToken);
  assert(
    aSummary0.body.code === 0 && aSummary0.body.data.balance === aBase + 66,
    `A 余额 = 基线 ${aBase} + 66（${aSummary0.body.data.balance}）`,
  );

  // 余额不足：B 余额 34，赞 233 → 81001 校园豆不足
  const insufficient = await call('POST', '/points/admire', B.accessToken, {
    targetType: 'POST',
    targetId: postId,
    amount: 233,
    requestId: `smoke-insufficient-${sfx}`,
  });
  assert(insufficient.body.code === 81001, `余额不足 81001（got ${insufficient.body.code}）`);
  assert(insufficient.body.message === '校园豆不足', `余额不足提示「校园豆不足」（got ${insufficient.body.message}）`);
  // 自赞：A 赞自己的帖子 → 81006
  const selfAdmire = await call('POST', '/points/admire', A.accessToken, {
    targetType: 'POST',
    targetId: postId,
    amount: 20,
    requestId: `smoke-self-${sfx}`,
  });
  assert(selfAdmire.body.code === 81006, `自赞拒绝 81006（got ${selfAdmire.body.code}）`);

  // 帖子详情已赞态 + number
  const detailB = await call('GET', `/posts/${postId}`, B.accessToken);
  assert(detailB.body.code === 0, 'GET 帖子详情');
  assert(detailB.body.data.admireTotal === 66 && detailB.body.data.admireCount === 1 && detailB.body.data.admired === true, '详情：admireTotal=66/count=1/admired=true');
  assert(Array.isArray(detailB.body.data.recentAdmirers) && detailB.body.data.recentAdmirers.length === 1 && detailB.body.data.recentAdmirers[0].isMe === true, '详情：recentAdmirers 含 isMe');

  // 帖子赞赏墙
  const wallPost = await call('GET', `/points/admire/wall?targetType=POST&targetId=${postId}`, B.accessToken);
  assert(wallPost.body.code === 0, 'GET 帖子赞赏墙');
  assert(wallPost.body.data.count === 1 && wallPost.body.data.total === 66 && wallPost.body.data.avatarList.length === 1, '帖子赞赏墙：1 人/66 校园豆/1 头像');

  // 评论赞赏：B 评论，C 赞 20
  const commentRes = await call('POST', `/posts/${postId}/comments`, B.accessToken, { content: `smoke p7 评论 ${sfx}` });
  assert(commentRes.body.code === 0, 'B 评论');
  const commentId = commentRes.body.data.id;
  const cAdmire = await call('POST', '/points/admire', C.accessToken, {
    targetType: 'COMMENT',
    targetId: commentId,
    amount: 20,
    requestId: `smoke-admire-comment-${sfx}`,
  });
  assert(cAdmire.body.code === 0 && cAdmire.body.data.total === 20 && cAdmire.body.data.count === 1, 'C 赞赏评论 20');
  const comments = await call('GET', `/posts/${postId}/comments?page=1&pageSize=20&sort=time_desc`, C.accessToken);
  const targetComment = (comments.body.data.list ?? []).find((x) => x.id === commentId);
  assert(targetComment && targetComment.admireTotal === 20 && targetComment.admireCount === 1 && targetComment.admired === true, '评论列表透出 admireTotal=20/admireCount=1/admired=true');
  const wallComment = await call('GET', `/points/admire/wall?targetType=COMMENT&targetId=${commentId}`, C.accessToken);
  assert(wallComment.body.code === 0 && wallComment.body.data.count === 1 && wallComment.body.data.total === 20, '评论赞赏墙：1 人/20 校园豆');
  const selfComment = await call('POST', '/points/admire', B.accessToken, {
    targetType: 'COMMENT',
    targetId: commentId,
    amount: 20,
    requestId: `smoke-self-comment-${sfx}`,
  });
  assert(selfComment.body.code === 81006, `自赞评论拒绝 81006（got ${selfComment.body.code}）`);

  // 人民币赞赏下线：旧下单入口拒 50011
  const oldReward = await call('POST', `/posts/${postId}/reward`, B.accessToken, { planCode: 'REWARD_1' });
  assert(oldReward.body.code === 50011, `旧人民币赞赏下单拒绝 50011（got ${oldReward.body.code}）`);

  console.log('\n[P7 smoke] ALL PASSED');
  console.log(
    `清理提示：本 smoke 写入测试数据前缀 p7 / p7-smoke / p7a-user / p7b-user / p7c-user（用户、帖子、评论、point_accounts/point_ledgers），测试后需按 AGENTS §10 清理并自验证。postId=${postId} commentId=${commentId} sfx=${sfx}`,
  );
} catch (e) {
  console.error('\n[P7 smoke] STOPPED:', e.message);
  process.exit(1);
}
