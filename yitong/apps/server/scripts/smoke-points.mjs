/* eslint-disable no-console */
/**
 * P1 校园豆积分体系（后端底座）静态契约 smoke。
 * 纯静态断言：不起 server、不碰库。
 *
 * 覆盖：
 *   - Prisma schema（PointAccount / PointLedger / PointCheckin / PointPostView / PointSource）
 *     与手写迁移 SQL（建表/索引/CHECK 非负/存量用户回填 100）
 *   - points 模块（constants / service / controller / module）、app.module 注册
 *   - 规则常量：初始 100、每日上限 100、签到 5/连续7天+15/连续30天补签卡、任务奖励
 *   - 幂等键、双向记账、余额不足 81001 不透支、时区（北京时间 0 点重置）
 *   - 业务钩子：auth（新用户/完善资料）、confession（发帖/评论/投票/浏览/删帖）、admin（下架扣回）
 *   - 单测文件存在并覆盖并发扣减/幂等/去重
 *
 * 用法：node apps/server/scripts/smoke-points.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const read = (rel) => readFile(path.join(serverRoot, rel), 'utf8');

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}`);
  }
}

const [
  schema,
  migrationSql,
  appModule,
  constantsTs,
  serviceTs,
  controllerTs,
  moduleTs,
  dtoTs,
  authService,
  confessionService,
  adminService,
  specTs,
] = await Promise.all([
  read('prisma/schema.prisma'),
  read('prisma/migrations/20261223100000_points_system/migration.sql'),
  read('src/app.module.ts'),
  read('src/modules/points/points.constants.ts'),
  read('src/modules/points/points.service.ts'),
  read('src/modules/points/points.controller.ts'),
  read('src/modules/points/points.module.ts'),
  read('src/modules/points/dto.ts'),
  read('src/modules/auth/auth.service.ts'),
  read('src/modules/confession/confession.service.ts'),
  read('src/modules/admin/admin.service.ts'),
  read('test/points/points.spec.ts'),
]);

const modelBlock = (name) => {
  const m = schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`));
  return m ? m[0] : '';
};
const enumBlock = (name) => {
  const m = schema.match(new RegExp(`enum ${name} \\{[\\s\\S]*?\\n\\}`));
  return m ? m[0] : '';
};

console.log('== 1. schema / 迁移 SQL ==');
const acc = modelBlock('PointAccount');
check('schema：PointAccount userId 唯一 + balance 默认 100 + 签到字段 + 补签卡', /userId\s+String\s+@unique/.test(acc) && /balance\s+Int\s+@default\(100\)/.test(acc) && /checkinStreak\s+Int/.test(acc) && /lastCheckinDate\s+DateTime\?/.test(acc) && /makeupCards\s+Int/.test(acc));
const led = modelBlock('PointLedger');
check('schema：PointLedger source 枚举 / delta / balanceAfter / idempotencyKey 唯一 / statDate / bizType+bizId', /source\s+PointSource/.test(led) && /delta\s+Int/.test(led) && /balanceAfter\s+Int/.test(led) && /idempotencyKey\s+String\s+@unique/.test(led) && /statDate\s+DateTime/.test(led) && /bizType\s+String\?/.test(led) && /bizId\s+String\?/.test(led));
const chk = modelBlock('PointCheckin');
check('schema：PointCheckin userId+checkinDate 唯一 + reward/isMakeup', /@@unique\(\[userId, checkinDate\]\)/.test(chk) && /isMakeup\s+Boolean/.test(chk) && /reward\s+Int/.test(chk));
const view = modelBlock('PointPostView');
check('schema：PointPostView userId+postId+statDate 唯一（浏览去重）', /@@unique\(\[userId, postId, statDate\]\)/.test(view));
const src = enumBlock('PointSource');
const sourceValues = ['INITIAL', 'CHECKIN', 'CHECKIN_STREAK_BONUS', 'COMMENT', 'SHARE', 'BROWSE', 'POST', 'VOTE', 'PROFILE', 'FIRST_POST', 'POST_REVOKE', 'ADMIRE', 'ADMIRE_INCOME', 'PARTY', 'ADJUST'];
check('schema：PointSource 枚举值齐全且每行一个', sourceValues.every((v) => new RegExp(`^\\s*${v}(\\s|$)`, 'm').test(src)) && sourceValues.every((v) => src.split('\n').filter((l) => new RegExp(`^\\s*${v}(\\s|$)`).test(l)).length === 1));
check('schema：User 关联 pointAccount / pointLedgers / pointCheckins / pointPostViews', /pointAccount\s+PointAccount\?/.test(schema) && /pointLedgers\s+PointLedger\[\]/.test(schema) && /pointCheckins\s+PointCheckin\[\]/.test(schema) && /pointPostViews\s+PointPostView\[\]/.test(schema));

check('迁移：CREATE TYPE PointSource', /CREATE TYPE "PointSource" AS ENUM/.test(migrationSql) && sourceValues.every((v) => migrationSql.includes(`'${v}'`)));
check('迁移：四张表 + 唯一索引 + 外键 ON DELETE CASCADE', ['point_accounts', 'point_ledgers', 'point_checkins', 'point_post_views'].every((t) => migrationSql.includes(`CREATE TABLE "${t}"`)) && migrationSql.includes('UNIQUE INDEX "point_accounts_user_id_key"') && migrationSql.includes('UNIQUE INDEX "point_ledgers_idempotency_key_key"') && migrationSql.includes('UNIQUE INDEX "point_checkins_user_id_checkin_date_key"') && migrationSql.includes('UNIQUE INDEX "point_post_views_user_id_post_id_stat_date_key"') && (migrationSql.match(/ON DELETE CASCADE/g) ?? []).length === 4);
check('迁移：balance >= 0 CHECK 约束（不透支兜底）', /CHECK \("balance" >= 0\)/.test(migrationSql));
check('迁移：存量用户回填账户 + INITIAL 100 流水（幂等键 init:）', migrationSql.includes('INSERT INTO "point_accounts"') && migrationSql.includes('INSERT INTO "point_ledgers"') && migrationSql.includes("'INITIAL'::\"PointSource\"") && migrationSql.includes("'init:' || a.\"user_id\"") && migrationSql.includes('100'));
check('app.module 注册 PointsModule', /PointsModule/.test(appModule) && /import \{ PointsModule \}/.test(appModule));

console.log('== 2. points 模块与规则常量 ==');
check('模块 @Global 并导出 PointsService', /@Global\(\)/.test(moduleTs) && /exports: \[PointsService\]/.test(moduleTs) && /PointsController/.test(moduleTs));
check('初始 100 / 每日上限 100', /POINTS_INITIAL_BALANCE = 100/.test(constantsTs) && /POINTS_DAILY_CAP = 100/.test(constantsTs));
check('签到奖励：每日 +5 / 连续每 7 天 +15 / 每 30 天补签卡', /CHECKIN_BASE: 5/.test(constantsTs) && /CHECKIN_STREAK_BONUS: 15/.test(constantsTs) && /CHECKIN_STREAK_BONUS_EVERY: 7/.test(constantsTs) && /CHECKIN_MAKEUP_CARD_EVERY: 30/.test(constantsTs));
check('每日任务奖励：评论 5（≥5 字/日 3 条）/分享 5/浏览 5 条 +5/发帖 20（日 2 条）/投票 2', /COMMENT: 5/.test(constantsTs) && /COMMENT_DAILY_MAX: 3/.test(constantsTs) && /COMMENT_MIN_LENGTH: 5/.test(constantsTs) && /SHARE: 5/.test(constantsTs) && /BROWSE: 5/.test(constantsTs) && /BROWSE_POSTS_REQUIRED: 5/.test(constantsTs) && /POST: 20/.test(constantsTs) && /POST_DAILY_MAX: 2/.test(constantsTs) && /VOTE: 2/.test(constantsTs));
check('一次性任务：完善资料 50 / 首次发帖 10', /PROFILE: 50/.test(constantsTs) && /FIRST_POST: 10/.test(constantsTs));
check('每日上限提示「今日校园豆已达上限」', constantsTs.includes('今日校园豆已达上限') && serviceTs.includes('POINTS_TASK_MESSAGES.DAILY_CAP_REACHED'));
check('错误码段 81001~81007（校园豆不足/补签/金额/转赠自己/月份）', ['81001', '81002', '81003', '81004', '81005', '81006', '81007'].every((c) => constantsTs.includes(c)));
check('北京时间自然日 0 点重置（UTC+8 偏移 + 日期工具）', /SHANGHAI_OFFSET_MS = 8 \* 60 \* 60 \* 1000/.test(constantsTs) && /shanghaiDateOnly/.test(constantsTs) && /statDate/.test(serviceTs));
check('幂等键：user+taskCode+日期（init/checkin/comment/share/browse/post/first_post/vote/profile/post_revoke）', ['init:', 'checkin:', 'checkin_bonus:', 'comment:', 'share:', 'browse:', 'post:', 'first_post:', 'vote:', 'profile:', 'post_revoke:'].every((k) => serviceTs.includes(k)));
check('每日上限按 EARNING_SOURCES 当日正流水聚合 + 超出截断/不再发分', /POINTS_EARNING_SOURCES/.test(serviceTs) && /earnedOnTx/.test(serviceTs) && /remaining <= 0/.test(serviceTs) && /actual = remaining/.test(serviceTs));
check('签到幂等：unique(userId, checkinDate) + 已签到返回 alreadyCheckedIn', /alreadyCheckedIn: true/.test(serviceTs) && /findUnique\(\{[\s\S]*?userId_checkinDate/.test(serviceTs));
check('补签不重复发奖励：reward 0 且不写积分流水', /reward: 0 as const/.test(serviceTs) && /补签只补日期、不发奖励/.test(serviceTs));
check('不透支：条件 updateMany balance >= amount + 余额不足抛 81001', /where: \{ userId: uid, balance: \{ gte: opts\.amount \} \}/.test(serviceTs) && /count !== 1\) throw new BizException\(\.\.\.POINTS_ERR\.INSUFFICIENT\)/.test(serviceTs));
check('双向记账：transfer 同事务写支出(-amount)+收入(+amount)两条流水', /delta: -opts\.amount/.test(serviceTs) && /delta: opts\.amount/.test(serviceTs) && /sourceOut/.test(serviceTs) && /sourceIn/.test(serviceTs) && /transferred: true/.test(serviceTs));
const pointsCodeOnly = [constantsTs, serviceTs, controllerTs, moduleTs, dtoTs]
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/.*$/gm, '');
check('与人民币体系隔离：points 模块 0 处 PaymentOrder/PostReward/payment 引用', !/PaymentOrder|(?<!revoke)PostReward|PaymentService|payment\.service/i.test(pointsCodeOnly));
check('帖子删/下架扣回：按 bizType=post/bizId=postId 汇总 POST+FIRST_POST，余额不足扣到 0', /bizType: 'post',\s*bizId: postId/.test(serviceTs) && /source: \{ in: \[PointSource\.POST, PointSource\.FIRST_POST\] \}/.test(serviceTs) && /Math\.min\(balance, reward\)/.test(serviceTs));
check('发帖防刷：幂等键 post:uid:postId 每帖终身一次 + 仅 APPROVED 本人帖子发奖 + 每日 2 条按当日 POST 流水数', serviceTs.includes('const postKey = `post:${uid}:${postId}`') && /post\.status !== PostStatus\.APPROVED/.test(serviceTs) && /post\.authorId !== uid/.test(serviceTs) && /count >= POINTS_REWARD\.POST_DAILY_MAX/.test(serviceTs) && !serviceTs.includes('post:${uid}:${dateStr}:${count + 1}'));
check('签到连续天数持久化推导（支持 >61 天）+ 存量 PointCheckin 回退扫描', /deriveCheckinStreak/.test(serviceTs) && /stored\.checkinStreak \+ 1/.test(serviceTs) && /stored\.checkinStreak > 0 && stored\.lastCheckinDate/.test(serviceTs) && /stored\.checkinStreak: 0|checkinStreak: current\?\.checkinStreak \?\? 0/.test(serviceTs) && !/addDays\(today, -60\)/.test(serviceTs));
check('补签卡原子条件扣减（makeupCards > 0，count!==1 抛 81004）', /where: \{ userId: uid, makeupCards: \{ gt: 0 \} \}/.test(serviceTs) && /dec\.count !== 1/.test(serviceTs));
check('账户行锁 FOR UPDATE 串行化（每日上限/并发扣减/转账/补签/扣回）', /FOR UPDATE/.test(serviceTs) && /private async lockAccount/.test(serviceTs) && /\$queryRaw`SELECT "id" FROM "point_accounts"/.test(serviceTs));
check('完善资料校验：gender 枚举 male/female/other + birthday 合法 YYYY-MM-DD', /gender === 'male' \|\| gender === 'female' \|\| gender === 'other'/.test(serviceTs) && /parseDateOnly\(birthday\) !== null/.test(serviceTs));

console.log('== 3. 接口路由与 DTO ==');
check('控制器 /points + 7 路由（summary/checkin/calendar/makeup/tasks/tasks/share/ledger）', /@Controller\('points'\)/.test(controllerTs) && ["summary", "checkin", "checkin/calendar", "checkin/makeup", "tasks", "tasks/share", "ledger"].every((r) => controllerTs.includes(`'${r}'`)));
check('全部接口取登录态 req.user.uid', (controllerTs.match(/req\.user!\.uid/g) ?? []).length >= 6);
check('DTO：补签日期 YYYY-MM-DD 校验 / share kind 白名单 / ledger limit 1~50', /@Matches\(\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\//.test(dtoTs) && /@IsIn\(\['post', 'miniprogram'\]\)/.test(dtoTs) && /@Max\(50\)/.test(dtoTs) && /@Min\(1\)/.test(dtoTs));

console.log('== 4. 业务钩子（服务端按审核状态发分 / 风控扣回）==');
check('auth：登录 ensureAccount 初始 100（幂等）+ 完善资料发分', /ensureAccount\(user\.id\)/.test(authService) && /maybeAwardProfileComplete\(user\.id\)/.test(authService) && /maybeAwardProfileComplete\(uid\)/.test(authService));
check('confession：发帖审核通过（含草稿转公开/定时发布）发奖', /awardPost\(uid, post\.id\)/.test(confessionService) && /awardPost\(uid, updated\.id\)/.test(confessionService) && /awardPost\(post\.authorId, post\.id\)/.test(confessionService));
check('confession：评论发奖 / 投票发奖 / 浏览埋点', /awardComment\(uid, comment\.id, dto\.content\)/.test(confessionService) && /awardVote\(uid, postId\)/.test(confessionService) && /recordBrowse\(uid, id, post\.authorId\)/.test(confessionService));
check('confession：作者删帖扣回奖励', /revokePostReward\(uid, postId\)/.test(confessionService));
check('admin：管理员下架帖子扣回奖励（takedownPost + resolveReport 举报成立下架；树洞不处理）', /revokePostReward\(post\.authorId, id\)/.test(adminService) && /revokePostReward\(target\.authorId, target\.id\)/.test(adminService) && /revokePostReward[\s\S]{0,200}target\.authorId/.test(adminService));
check('钩子失败不阻断主流程（均 catch + warn）', /points awardPost failed/.test(confessionService) && /points revokePostReward failed/.test(confessionService) && /points revokePostReward failed/.test(adminService));

console.log('== 5. 单测覆盖 ==');
check('单测文件覆盖 并发扣减 / 幂等 / 去重 / 不透支 / 双向记账 / 扣回', ['并发扣减', '相同幂等键', '同帖同日去重', '不透支', '双向记账', '删帖/下架扣回', '每日上限'].every((k) => specTs.includes(k)) && /Promise\.allSettled/.test(specTs) && /bizCode: 81001/.test(specTs));
check('返工用例覆盖：同帖重复发奖 / 编辑 visibility 切换 / streak >61 天 / 并发补签卡 / 并发发帖上限 / 并发每日上限', ['同帖重复发奖', '编辑 visibility 切换', '超过 61 天', '并发补签', '并发发帖上限', '并发奖励不突破每日上限'].every((k) => specTs.includes(k)));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
