/* eslint-disable no-console */
/**
 * P0-32 帖子赞赏静态契约 smoke（feat/post-reward：赞赏下单 / 回调履约 / 赞赏墙 / 档位管理）。
 *
 * 覆盖（纯静态断言，不起 server、不碰库）：
 *   - schema/迁移：RewardPlan（code 唯一、price Decimal(10,2)、enabled、无 xpay 字段）、
 *     PostReward（paymentOrderId 唯一 = 一单一流水、postId+createdAt 索引）、
 *     Post.rewardCount/rewardAmount 冗余计数、PayScene.POST_REWARD、User.postRewards 关系；
 *     迁移 DDL（两表 + 唯一索引 + FK + posts 加列 + enum 加值）
 *   - 金额红线：下单 DTO 只有 planCode（无 amount 字段）；服务端 amount=plan.price；
 *     下单复用 PENDING 订单匹配含 amount（防跨档位错配）；金额不经前端
 *   - 错误码：50009（赞赏档位不存在/已下架）、20014（不能赞赏自己的帖子）为本任务新增未撞码
 *   - 支付链路：createRewardOrder（WXPAY_V3 通道、JSAPI prepay、openid 校验、notifyUrl 校验、
 *     dev mock 直接 fulfillOrder、prod 凭证缺失 90003 fail-closed）；fulfillOrder POST_REWARD 分支
 *     （幂等声明式领取 + PostReward 流水 + Post 计数自增 + 作者通知 POST_REWARD）；
 *     退款回滚（applyRefundSideEffects 删流水 + 回减计数 gte 1 守卫）
 *   - 路由：GET /posts/:id/reward-plans、POST /posts/:id/reward（5/min 限流）、
 *     GET /posts/:id/rewarders（游标分页）；管理端 GET/PUT /admin/reward-plans（GLOBAL_OPERATIONS）
 *   - 详情 VO：rewardCount/rewardAmount/recentRewarders（最近 8 个）；
 *     listRewarders 公开资料口径（只选 id/昵称/头像，无 phone/wechat）
 *   - 前端：services/reward.ts（createPostReward 只传 planCode）、详情页赞赏入口（自己帖隐藏）+
 *     档位弹层 + wx.requestPayment 原样透传 + 赞赏墙（头像墙 + 「N 人赞赏 · 共 X 元」TS 预计算）+
 *     赞赏用户列表弹层；管理端 ops 面板赞赏价 sub-tab（改价 + 启停）
 *   - WXML 合规：新增模板块无方法调用/数组对象字面量（grep .indexOf(/.map( 等）
 *   - 通知：POST_REWARD 类型 + system 分类
 *   - 种子：RewardPlan 3 档（REWARD_1/5/10）
 *
 * 用法：node apps/server/scripts/smoke-post-reward.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const miniRoot = path.resolve(here, '../../user-miniprogram');

const [
  schemaPrisma,
  migrationSql,
  seedTs,
  paymentService,
  rewardController,
  rewardDto,
  paymentModule,
  confessionService,
  confessionTypes,
  notificationService,
  adminService,
  adminController,
  adminRewardDto,
  confessionServiceFront,
  rewardServiceFront,
  detailTs,
  detailWxml,
  detailWxss,
  opsTs,
  opsWxml,
  pointsService,
  pointsController,
  pointsConstants,
  admineWallTs,
  admineWallWxml,
  admineWallWxss,
  admineWallJson,
  appJson,
] = await Promise.all([
  readFile(path.join(serverRoot, 'prisma/schema.prisma'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/migrations/20261221133000_post_reward/migration.sql'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/seed.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/payment/payment.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/payment/reward.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/payment/dto/reward.dto.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/payment/payment.module.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/confession/confession.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/confession/types.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/notification/notification.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/admin/admin.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/admin/admin.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/admin/dto/update-reward-plan.dto.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/confession.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/reward.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'components/admin-panels/ops/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'components/admin-panels/ops/index.wxml'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/points/points.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/points/points.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/points/points.constants.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/admire-wall.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/admire-wall.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/admire-wall.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/admire-wall.json'), 'utf8'),
  readFile(path.join(miniRoot, 'app.json'), 'utf8'),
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

console.log('== 1. schema / 迁移 ==');
check('RewardPlan 模型：code 唯一', /code\s+String\s+@unique/.test(schemaPrisma));
check('RewardPlan：price Decimal(10,2)', /price\s+Decimal\s+@db\.Decimal\(10, 2\)/.test(schemaPrisma));
check('RewardPlan：enabled Boolean 默认 true', /enabled\s+Boolean\s+@default\(true\)/.test(schemaPrisma));
check('RewardPlan：无 xpay 道具同步字段（V3 实付）', !/xpayProductId|xpayPropStatus/.test(schemaPrisma.split('model RewardPlan')[1]?.split('}')[0] ?? ''));
check('RewardPlan：@@map("reward_plans")', /@@map\("reward_plans"\)/.test(schemaPrisma));
check('PostReward：paymentOrderId 唯一（一单一流水）', /paymentOrderId\s+String\s+@unique\s+@map\("payment_order_id"\)/.test(schemaPrisma));
check('PostReward：rewardPlanCode', /rewardPlanCode\s+String\s+@map\("reward_plan_code"\)/.test(schemaPrisma));
check('PostReward：amount Decimal(10,2)', /amount\s+Decimal\s+@db\.Decimal\(10, 2\)/.test(schemaPrisma));
check('PostReward：postId+createdAt 索引', /@@index\(\[postId, createdAt\]\)/.test(schemaPrisma));
check('PostReward：@@map("post_rewards")', /@@map\("post_rewards"\)/.test(schemaPrisma));
check('Post：rewardCount Int 默认 0', /rewardCount\s+Int\s+@default\(0\)\s+@map\("reward_count"\)/.test(schemaPrisma));
check('Post：rewardAmount Decimal 默认 0', /rewardAmount\s+Decimal\s+@default\(0\)\s+@map\("reward_amount"\)\s+@db\.Decimal\(10, 2\)/.test(schemaPrisma));
check('Post：postRewards 关系', /postRewards\s+PostReward\[\]/.test(schemaPrisma));
check('User：postRewards 关系', /postRewards\s+PostReward\[\]\s+\/\/ P0-32/.test(schemaPrisma));
check('PayScene 枚举加 POST_REWARD', /enum PayScene \{[\s\S]*?POST_REWARD[\s\S]*?\}/.test(schemaPrisma));
check('迁移：ALTER TYPE PayScene ADD VALUE POST_REWARD', migrationSql.includes(`ALTER TYPE "PayScene" ADD VALUE 'POST_REWARD'`));
check('迁移：posts 加 reward_count/reward_amount 列', /ADD COLUMN\s+"reward_count" INTEGER NOT NULL DEFAULT 0/.test(migrationSql) && /ADD COLUMN\s+"reward_amount" DECIMAL\(10,2\) NOT NULL DEFAULT 0/.test(migrationSql));
check('迁移：CREATE TABLE reward_plans', migrationSql.includes('CREATE TABLE "reward_plans"'));
check('迁移：CREATE TABLE post_rewards', migrationSql.includes('CREATE TABLE "post_rewards"'));
check('迁移：reward_plans code 唯一索引', migrationSql.includes('CREATE UNIQUE INDEX "reward_plans_code_key"'));
check('迁移：post_rewards payment_order_id 唯一索引', migrationSql.includes('CREATE UNIQUE INDEX "post_rewards_payment_order_id_key"'));
check('迁移：post_rewards post_id+created_at 索引', migrationSql.includes('CREATE INDEX "post_rewards_post_id_created_at_idx"'));
check('迁移：FK post_id -> posts / user_id -> users', migrationSql.includes('post_rewards_post_id_fkey') && migrationSql.includes('post_rewards_user_id_fkey'));
check('迁移：无存量回填（无数据 DML）', !/(?<!ON )UPDATE(?! CASCADE)|INSERT INTO/.test(migrationSql));

console.log('== 2. 金额红线（不信前端金额）==');
check('下单 DTO 只有 planCode（无 amount 字段）', /class CreateRewardOrderDto[\s\S]*?planCode!: string;[\s\S]*?\n\}/.test(rewardDto) && !/amount/.test(rewardDto));
// P7：人民币赞赏下线，前端 services/reward.ts 改为人品口径，不再提供 planCode 下单
check('P7：前端已移除人民币赞赏下单（无 planCode / createPostReward / wx.requestPayment）', !/planCode|createPostReward|listRewardPlans|listPostRewarders|listPostRewarders/.test(rewardServiceFront) && !/createPostReward\(/.test(detailTs) && !/wx\.requestPayment/.test(detailTs) && !/syncOrderStatus/.test(detailTs));
check('服务端历史金额红线保留（RewardPlan.price 查库，仅历史代码追溯）', /prisma\.rewardPlan\.findUnique\(\{ where: \{ code: dto\.planCode \} \}\)/.test(paymentService) && /amount: plan\.price/.test(paymentService));
check('P7：人民币赞赏下单拒绝新单 50011（控制器 + 服务双保险）', /REWARD_DISCONTINUED_CODE = 50011/.test(paymentService) && /throw new BizException\(REWARD_DISCONTINUED_CODE, REWARD_DISCONTINUED_MESSAGE/.test(paymentService) && /throw new BizException\(REWARD_DISCONTINUED_CODE, REWARD_DISCONTINUED_MESSAGE/.test(rewardController) && /人民币赞赏已下线/.test(paymentService));
check('P7：历史 PostReward/PaymentOrder 数据模型与查询保留不删', /model PostReward/.test(schemaPrisma) && /model PaymentOrder/.test(schemaPrisma) && /postReward\.create\(/.test(paymentService) && /POST_REWARD/.test(paymentService) && /posts\/:id\/rewarders/.test(rewardController));
check('JSAPI 金额按订单 amount 换算分（不经前端）', /Math\.round\(Number\(order\.amount\.toString\(\)\) \* 100\)/.test(paymentService));
check('PENDING 订单复用匹配含 amount（防跨档位错配）', /amount: plan\.price,\s*\n\s*status: PayStatus\.PENDING/.test(paymentService));
check('订单通道 WXPAY_V3（wx.requestPayment 实付）', /channel: PayChannel\.WXPAY_V3/.test(paymentService));
check('订单场景 POST_REWARD', /scene: PayScene\.POST_REWARD/.test(paymentService));

console.log('== 3. 错误码 ==');
check('50009（赞赏档位不存在或已下架）在 payment.service 声明', /BizException\(50009, '该赞赏档位不存在或已下架'/.test(paymentService));
check('20014（不能赞赏自己的帖子）在 payment.service 声明', /BizException\(20014, '不能赞赏自己的帖子'/.test(paymentService));
check('20003（帖子不存在/软删/下架不可赞赏）', /BizException\(20003, '帖子不存在'/.test(paymentService));
check('50009 未被 confession/board 撞码', !/BizException\(50009,/.test(confessionService));
check('20014 未被 confession 模块撞码', !/BizException\(20014,/.test(confessionService));

console.log('== 4. 支付链路（下单 / 履约 / 幂等 / 退款）==');
check('下单：自己帖拒（服务端校验）', /post\.authorId === uid/.test(paymentService));
check('下单：圈内互动许可校验', /assertCommunityInteractionAllowed\(uid, post\.communityId\)/.test(paymentService));
check('下单：档位缺失/停用 50009', /plan\.enabled[\s\S]*?50009/.test(paymentService));
check('下单：mock 只看 V3 凭证（wxPay.isReady）', /if \(!this\.wxPay\.isReady\(\)\) \{\s*\n\s*if \(process\.env\.NODE_ENV === 'production'\)/.test(paymentService));
check('下单：prod 凭证缺失 90003 fail-closed', /90003, '微信支付凭证未配置，无法发起支付'/.test(paymentService));
check('下单：dev mock 直接 fulfillOrder 全链路', /dev mode: mock pay & reward[\s\S]*?await this\.fulfillOrder\(order\.id\)/.test(paymentService));
check('下单：真实路径 openid 校验', /select: \{ openid: true \}/.test(paymentService) && /用户 openid 缺失，无法发起微信支付/.test(paymentService));
check('下单：notifyUrl 缺失 90003', /微信支付回调地址未配置/.test(paymentService));
check('下单：JSAPI prepay + wxPayParams 返回', /createJsapiOrder\(/.test(paymentService) && /wxPayParams,/.test(paymentService));
check('下单：wxPrepayId 落单', /data: \{ wxPrepayId: prepayId \}/.test(paymentService));
check('履约：fulfillOrder 有 POST_REWARD 分支', /if \(order\.scene === PayScene\.POST_REWARD\)/.test(paymentService));
check('履约：幂等声明式领取（updateMany where status=PENDING）', /where: \{ id: orderId, status: PayStatus\.PENDING \},\s*\n\s*data: \{\s*\n\s*status: PayStatus\.PAID/.test(paymentService));
check('履约：claimed.count !== 1 幂等返回', /if \(claimed\.count !== 1\) return false;/.test(paymentService));
check('履约：写 PostReward 流水', /tx\.postReward\.create\(/.test(paymentService));
check('履约：Post 冗余计数自增', /rewardCount: \{ increment: 1 \}, rewardAmount: \{ increment: order\.amount \}/.test(paymentService));
check('履约：posts 行锁 FOR UPDATE', /SELECT "id"[\s\S]*?FROM "posts"[\s\S]*?FOR UPDATE/.test(paymentService));
check('履约：通知作者 POST_REWARD', /NotificationType\.POST_REWARD/.test(paymentService) && /表白墙 · 新赞赏/.test(paymentService));
check('履约：createFromActor 跳过自通知兜底', /createFromActor\(\{[\s\S]*?actorUid: userId/.test(paymentService));
check('退款：applyRefundSideEffects 有 POST_REWARD 分支', /applyRefundSideEffects[\s\S]*?if \(order\.scene === PayScene\.POST_REWARD\)/.test(paymentService));
check('退款：删流水 + 回减计数（gte 1 守卫防负数）', /postReward\.delete\(/.test(paymentService) && /rewardCount: \{ gte: 1 \}/.test(paymentService));
// P0-32 返工（用户 2026-12-21 拍板「赞赏不可退，赞赏前需说明」）：自助退款入口拒 POST_REWARD（50010），
// 履约失败平台侧自动退款通道保留（recordPaidFulfillmentFailure / retryRequiredFulfillmentRefund）
check('返工：自助退款入口（refundOrder）对 POST_REWARD 拒 50010', /refundOrder\(callerUid[\s\S]*?if \(order\.scene === PayScene\.POST_REWARD\) \{\s*\n\s*throw new BizException\(50010, '赞赏为自愿赠予，付款后不可退款'/.test(paymentService));
check('返工：50010 拒绝位于免支付拦截之前（入口统一拒绝）', paymentService.indexOf("BizException(50010, '赞赏为自愿赠予，付款后不可退款'") < paymentService.indexOf("BizException(50005, '免支付订单无需退款'"));
check('返工：履约失败自动退款通道保留（recordPaidFulfillmentFailure 仍在）', /recordPaidFulfillmentFailure\(/.test(paymentService) && /retryRequiredFulfillmentRefund\(/.test(paymentService));
check('返工：applyRefundSideEffects 回滚逻辑保留（平台侧退款落地复用）', /applyRefundSideEffects[\s\S]*?if \(order\.scene === PayScene\.POST_REWARD\)/.test(paymentService));
check('订单归属：POST_REWARD 走 userId 分支（assertOrderOwner 通用兜底）', /POST_BOOST[\s\S]*?ANON_POST_BOOST[\s\S]*?POST_REWARD[\s\S]*?order\.userId/.test(paymentService));
check('XPAY 反查 openid：POST_REWARD 归入 userId 分支', /getXpayUserOpenid[\s\S]*?POST_REWARD/.test(paymentService));

console.log('== 5. 路由 / 控制器 ==');
check('GET /posts/:id/reward-plans 路由', /@Get\('posts\/:id\/reward-plans'\)/.test(rewardController));
check('POST /posts/:id/reward 路由', /@Post\('posts\/:id\/reward'\)/.test(rewardController));
check('POST reward 限流 5/min（Throttle）', /@Throttle\(\{ default: \{ ttl: 60_000, limit: 5 \} \}\)/.test(rewardController));
check('GET /posts/:id/rewarders 路由（游标分页）', /@Get\('posts\/:id\/rewarders'\)/.test(rewardController));
check('RewardController 注册进 PaymentModule', /RewardController/.test(paymentModule));
check('管理端 GET /admin/reward-plans', /@Get\('reward-plans'\)/.test(adminController));
check('管理端 PUT /admin/reward-plans/:code', /@Put\('reward-plans\/:code'\)/.test(adminController));
check('管理端权限 GLOBAL_OPERATIONS', /RequireAdminPermission\(ADMIN_PERMISSIONS\.GLOBAL_OPERATIONS\)[\s\S]*?async getRewardPlans/.test(adminController));
check('管理端改价/启停 DTO（price Min(0)、enabled 可选）', /@Min\(0\)[\s\S]*?price\?: number;[\s\S]*?@IsBoolean\(\)[\s\S]*?enabled\?: boolean;/.test(adminRewardDto));
check('管理端改价只影响新订单（无 xpay 同步链路）', !/beginSync/.test(adminService.split('updateRewardPlan')[1]?.split('\n  }')[0] ?? ''));

console.log('== 6. 服务端读路径（VO / 赞赏墙）==');
check('PostVo 加 rewardCount/rewardAmount/recentRewarders', /rewardCount\?: number;[\s\S]*?rewardAmount\?: string;[\s\S]*?recentRewarders\?: RecentRewarderVo\[\]/.test(confessionTypes));
check('RecentRewarderVo / PostRewardersResult 类型', /interface RecentRewarderVo[\s\S]*?isMe: boolean;[\s\S]*?interface PostRewardersResult/.test(confessionTypes));
check('getPost 附 recentRewarders（buildRecentRewarders）', /buildRecentRewarders\(id, uid\)/.test(confessionService) && /recentLikers,\s*\n?\s*recentRewarders/.test(confessionService));
check('最近 8 个赞赏者（RECENT_REWARDERS_SIZE）', /RECENT_REWARDERS_SIZE = 8/.test(confessionService));
check('toPostVo 透出 rewardCount/rewardAmount（字符串）', /rewardCount: post\.rewardCount[\s\S]*?rewardAmount: post\.rewardAmount\.toString\(\)/.test(confessionService));
check('listRewarders 游标分页（与 likers 同形态）', /async listRewarders\(/.test(confessionService) && /orderBy: \[\{ createdAt: 'desc' \}, \{ id: 'desc' \}\]/.test(confessionService));
check('赞赏者查询只选公开字段（无 phone/wechat）', /select: \{ user: \{ select: \{ id: true, nickname: true, avatarUrl: true \} \} \}/.test(confessionService));
check('listRewarders 帖子不可见 20003', /listRewarders[\s\S]*?BizException\(20003, '帖子不存在'/.test(confessionService));

console.log('== 7. 通知 ==');
check('NotificationType.POST_REWARD', /POST_REWARD: 'post_reward'/.test(notificationService));
check('post_reward 归入互动消息（赞·赞赏）分组', /like: \['post_like', 'comment_like', 'post_reward', 'comment_reward'\]/.test(notificationService));

console.log('== 8. 种子 ==');
check('RewardPlan 种子 3 档（REWARD_1/5/10 = 1/5/10 元）', /REWARD_1[\s\S]*?REWARD_5[\s\S]*?REWARD_10/.test(seedTs) && /reward plans ensured/.test(seedTs));

console.log('== 9. P7 前端 service（人品口径） ==');
check('services/reward.ts：ADMIRE_PRESETS 20/66/99/233', /ADMIRE_PRESETS[^=]*=\s*\[20,\s*66,\s*99,\s*233\]/.test(rewardServiceFront));
check('services/reward.ts：getPointsSummary/admirePost/admireComment/getAdmireWall', /export function getPointsSummary\(/.test(rewardServiceFront) && /export function admirePost\(/.test(rewardServiceFront) && /export function admireComment\(/.test(rewardServiceFront) && /export function getAdmireWall\(/.test(rewardServiceFront));
check('services/reward.ts：按 targetType POST/COMMENT 调 /points/admire + requestId 幂等', /url: '\/points\/admire'/.test(rewardServiceFront) && /requestId/.test(rewardServiceFront) && /type AdmireTargetType = 'POST' \| 'COMMENT'/.test(rewardServiceFront));
check('services/confession.ts：PostVo 加 P7 人品赞赏字段', /admireCount\?: number;[\s\S]*?admireTotal\?: number;[\s\S]*?admired\?: boolean;[\s\S]*?recentAdmirers\?: RecentAdmirerVo\[\]/.test(confessionServiceFront));
check('services/confession.ts：CommentVo 加已赞态与 number', /admireCount\?: number;[\s\S]*?admireTotal\?: number;[\s\S]*?admired\?: boolean;/.test(confessionServiceFront));

console.log('== 10. 详情页交互（P7 人品赞赏） ==');
check('赞赏入口（💛，自己帖隐藏，已赞态 + number）', /admire-link[\s\S]*?openPostAdmire[\s\S]*?post\.admireBarText/.test(detailWxml) && /buildAdmireBarText/.test(detailTs) && /wx:if="\{\{!isAuthor\}\}"/.test(detailWxml));
check('赞赏墙块（admireCount > 0 才显示）', /class="admire-wall" wx:if="\{\{post\.admireCount > 0\}\}"/.test(detailWxml));
check('赞赏墙头像（recentAdmirers + isMe 徽标）', /wx:for="\{\{post\.recentAdmirers\}\}"[\s\S]*?rw-me-badge/.test(detailWxml));
check('汇总文案 TS 预计算（N 人已赞赏 · 共获得 X 人品赞赏）', /buildAdmireSummaryText/.test(detailTs) && /人已赞赏 · 共获得/.test(detailTs) && /人品赞赏/.test(detailTs) && /\{\{post\.admireSummaryText\}\}/.test(detailWxml));
check('评论/回复操作行接人品赞赏（已赞态 + number）', /c-admire[\s\S]*?openCommentAdmire/.test(detailWxml) && /r-admire[\s\S]*?openCommentAdmire/.test(detailWxml));
check('评论长按菜单「赞赏」接入（非本人评论）', /key: 'admire'/.test(detailTs) && /openAdmireSheet\('COMMENT', comment\.id\)/.test(detailTs) && /comment\.authorId !== myId/.test(detailTs));
check('赞赏弹层：预设 20/66/99/233 + 自定义输入 + 赞赏墙入口', /赞赏墙 ＞/.test(detailWxml) && /admirePresets[\s\S]*?admire-preset[\s\S]*?admire-custom-input/.test(detailWxml));
check('赞赏弹层：当前人品展示 + 确认按钮', /当前人品：\{\{admireAllScore\}\}/.test(detailWxml) && /confirmAdmire/.test(detailWxml));
check('余额校验：前端不满足提示「人品值不足」+ 服务端 81001 同文案', /人品值不足/.test(detailTs) && new RegExp('ADMIRE_INSUFFICIENT_MESSAGE = \'人品值不足\'').test(pointsConstants));
check('未选数值提示「请选择数值」（逆向 admineRP 文案）', /请选择数值/.test(detailTs));
check('自定义金额二次确认「确认赞赏 X 人品?」', /确认赞赏 \$\{amount\} 人品\?/.test(detailTs));
check('赞赏请求幂等 requestId + 防连点（admiring 守卫）', /admireRequestId/.test(detailTs) && /if \(this\.data\.admiring\) return/.test(detailTs) && /admiring: true/.test(detailTs));
check('赞赏成功后就地更新目标已赞态与 number + 刷新帖子', /applyAdmireResult/.test(detailTs) && /admireTotal: result\.total/.test(detailTs) && /refreshPost\(\)/.test(detailTs));
check('人民币赞赏前端入口已移除（无 ¥ 档位 / 不可退款 / wx.requestPayment）', !/¥\{\{item\.price\}\}/.test(detailWxml) && !/不可退款/.test(detailWxml) && !/wx\.requestPayment/.test(detailTs) && !/rewardPlans/.test(detailTs));
check('弹层打开隐藏底部输入栏（原生 input 穿透规避）', /!singlePage && !likersVisible && !admireSheetVisible/.test(detailWxml));
check('赞赏样式（admire-wall/admire-preset/rw-avatar/c-admire）', /\.admire-wall \{/.test(detailWxss) && /\.admire-preset \{/.test(detailWxss) && /\.rw-avatar \{/.test(detailWxss) && /\.c-admire \{/.test(detailWxss));

console.log('== 11. 管理端 ops 面板（历史档位配置保留不破坏） ==');
check('ops 面板加 reward sub-tab（赞赏价）', /reward: '赞赏价'/.test(opsTs) && /'reward',/.test(opsTs));
check('ops 加载赞赏档位', /getRewardPlans\(\)/.test(opsTs));
check('ops 改价（saveRewardPrice + 60004 口径 >0 校验）', /saveRewardPrice[\s\S]*?请输入大于 0 的赞赏价/.test(opsTs));
check('ops 启停（toggleRewardPlan）', /toggleRewardPlan/.test(opsTs) && /updateRewardPlan\(code, \{ enabled: !enabled \}\)/.test(opsTs));
check('ops wxml：赞赏价区块（列表 + 编辑行 + 启停按钮）', /sub === 'reward'/.test(opsWxml) && /editingRewardCode/.test(opsWxml) && /toggleRewardPlan/.test(opsWxml));

console.log('== 11.5 独立赞赏墙页 ==');
check('app.json 注册 pages/post-detail/admire-wall', appRoutes.has('pages/post-detail/admire-wall'));
check('赞赏墙页：N 人已赞赏 / 共获得 X 人品赞赏 / 空态「还没有人赞赏」', /人已赞赏/.test(admineWallTs) && /共获得 \$\{r\.total \?\? 0\} 人品赞赏/.test(admineWallTs) && /还没有人赞赏/.test(admineWallTs));
check('赞赏墙页：头像网格 + 空态模板', /avatarList\.length > 0/.test(admineWallWxml) && /avatarItems/.test(admineWallWxml) && /emptyText/.test(admineWallWxml));
check('赞赏墙页：getAdmireWall + 路由参数 targetType/targetId', /getAdmireWall\(this\.data\.targetType, this\.data\.targetId\)/.test(admineWallTs) && /targetId=/.test(detailTs));
check('赞赏墙页样式（头像 70rpx 网格 + 分隔线）', /\.single-avatar \{[\s\S]*?width: 70rpx[\s\S]*?height: 70rpx/.test(admineWallWxss) && /\.avatar-container \{/.test(admineWallWxss) && /\.division \{/.test(admineWallWxss));
check('赞赏墙页 json 标题「赞赏墙」', /"navigationBarTitleText": "赞赏墙"/.test(admineWallJson));

console.log('== 12. WXML 合规（新增块零方法调用/数组对象字面量）==');
const rewardWxmlBlocks = [
  ['P7 赞赏入口', detailWxml.match(/<!-- P7 人品赞赏入口[\s\S]*?\n\s*<!-- P0-31 点赞墙/)?.[0] ?? ''],
  ['P7 赞赏墙块', detailWxml.match(/<!-- P7 人品赞赏墙：[\s\S]*?\n\s*<!-- P1-10 作者操作/)?.[0] ?? ''],
  ['P7 赞赏弹层', detailWxml.match(/<!-- P7 人品赞赏半屏弹层[\s\S]*?\n\s*<!-- P2-81/)?.[0] ?? ''],
  ['P7 赞赏墙页', admineWallWxml],
  ['ops 赞赏价区块', opsWxml.match(/<!-- 赞赏价（P0-32[\s\S]*?\n\s*<!-- 广告位 Banner/)?.[0] ?? ''],
];
for (const [name, block] of rewardWxmlBlocks) {
  check(`提取到 WXML 块：${name}`, block.length > 0);
  const bad = /\.indexOf\(|\.map\(|\.filter\(|\.join\(|\|\| \[\]|\|\| \{\}|\.slice\(|\.toString\(/.exec(block);
  check(`WXML 块「${name}」无方法调用/数组对象字面量${bad ? `（命中 ${bad[0]}）` : ''}`, !bad);
}

console.log('== 13. 既有路径零改动（只新增 POST_REWARD 分支）==');
check('boost 下单逻辑未被改动（createBoostOrder 仍在）', /async createBoostOrder\(/.test(paymentService));
check('JOB_PUBLISH 履约分支仍在（fulfillWaivedJobPublishOrder + JOB_PUBLISH 分支）', /fulfillWaivedJobPublishOrder/.test(paymentService) && /if \(order\.scene === PayScene\.JOB_PUBLISH\)/.test(paymentService));
check('POST_REWARD 分支在 boost 分支之前（return 短路，不动 boost 逻辑）', paymentService.indexOf('if (order.scene === PayScene.POST_REWARD)') < paymentService.indexOf('// boost 场景：事务内置 PAID + 应用推广'));
check('树洞 AnonymousPost 零触碰（reward 代码无 AnonymousPost 写路径）', !/anonymousPost\.create|anonPost\.create/.test(paymentService.split('createRewardOrder')[1]?.split('\n  // =====')[0] ?? ''));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
