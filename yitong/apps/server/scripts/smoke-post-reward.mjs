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
check('前端下单只传 planCode', /data: \{ planCode \}/.test(rewardServiceFront));
check('服务端金额 = RewardPlan.price（查库）', /prisma\.rewardPlan\.findUnique\(\{ where: \{ code: dto\.planCode \} \}\)/.test(paymentService) && /amount: plan\.price/.test(paymentService));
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
check('getPost 附 recentRewarders（buildRecentRewarders）', /buildRecentRewarders\(id, uid\)/.test(confessionService) && /recentLikers, recentRewarders\]/.test(confessionService));
check('最近 8 个赞赏者（RECENT_REWARDERS_SIZE）', /RECENT_REWARDERS_SIZE = 8/.test(confessionService));
check('toPostVo 透出 rewardCount/rewardAmount（字符串）', /rewardCount: post\.rewardCount[\s\S]*?rewardAmount: post\.rewardAmount\.toString\(\)/.test(confessionService));
check('listRewarders 游标分页（与 likers 同形态）', /async listRewarders\(/.test(confessionService) && /orderBy: \[\{ createdAt: 'desc' \}, \{ id: 'desc' \}\]/.test(confessionService));
check('赞赏者查询只选公开字段（无 phone/wechat）', /select: \{ user: \{ select: \{ id: true, nickname: true, avatarUrl: true \} \} \}/.test(confessionService));
check('listRewarders 帖子不可见 20003', /listRewarders[\s\S]*?BizException\(20003, '帖子不存在'/.test(confessionService));

console.log('== 7. 通知 ==');
check('NotificationType.POST_REWARD', /POST_REWARD: 'post_reward'/.test(notificationService));
check('post_reward 归入 system 分类', /'post_reward', \/\/ P0-32[\s\S]*?'comment_like'/.test(notificationService));

console.log('== 8. 种子 ==');
check('RewardPlan 种子 3 档（REWARD_1/5/10 = 1/5/10 元）', /REWARD_1[\s\S]*?REWARD_5[\s\S]*?REWARD_10/.test(seedTs) && /reward plans ensured/.test(seedTs));

console.log('== 9. 前端 service ==');
check('services/reward.ts：RewardPlanVo/RewardOrderVo/RecentRewarderVo/PostRewardersResult 类型', /interface RewardPlanVo[\s\S]*?interface RewardOrderVo[\s\S]*?interface RecentRewarderVo[\s\S]*?interface PostRewardersResult/.test(rewardServiceFront));
check('listRewardPlans/createPostReward/listPostRewarders 函数', /export function listRewardPlans\(/.test(rewardServiceFront) && /export function createPostReward\(/.test(rewardServiceFront) && /export function listPostRewarders\(/.test(rewardServiceFront));
check('RewardOrderVo：dev mock 时 wxPayParams=null', /wxPayParams: WxPayParams \| null;/.test(rewardServiceFront));
check('services/confession.ts：PostVo 加赞赏字段', /rewardCount\?: number;[\s\S]*?rewardAmount\?: string;[\s\S]*?recentRewarders\?: RecentRewarderVo\[\]/.test(confessionServiceFront));

console.log('== 10. 详情页交互 ==');
check('赞赏入口（💛，自己帖隐藏）', /reward-link[\s\S]*?wx:if="\{\{!isAuthor\}\}"/.test(detailWxml));
check('赞赏墙块（rewardCount > 0 才显示）', /class="reward-wall" wx:if="\{\{post\.rewardCount > 0\}\}"/.test(detailWxml));
check('赞赏墙头像（recentRewarders + isMe 徽标）', /wx:for="\{\{post\.recentRewarders\}\}"[\s\S]*?rw-me-badge/.test(detailWxml));
check('汇总文案 TS 预计算（rewardSummaryText，WXML 零表达式）', /rewardSummaryText: p\.rewardCount[\s\S]*?formatYuan/.test(detailTs) && /\{\{post\.rewardSummaryText\}\}/.test(detailWxml));
check('金额展示 formatYuan（去 Decimal 尾零）', /function formatYuan\(/.test(detailTs));
check('档位弹层（1/5/10 元 + 确认赞赏）', /rewardSheetVisible[\s\S]*?reward-plan[\s\S]*?确认赞赏/.test(detailWxml));
// P0-32 返工：赞赏前明确告知不可退（提示条 + 确认文案）
check('返工：弹层确认按钮上方不可退款提示条', /reward-refund-warning[\s\S]*?赞赏为自愿赠予支持作者，付款后不可退款/.test(detailWxml));
check('返工：确认文案为「确认赞赏（不可退款）」', /确认赞赏（不可退款）/.test(detailWxml));
check('返工：不可退提示样式（浅黄底 + 红字，--yt-* 主题变量）', /\.reward-refund-warning \{[\s\S]*?var\(--yt-primary-lighter[\s\S]*?var\(--yt-danger/.test(detailWxss));
check('确认赞赏调下单（只传 planCode）', /createPostReward\(this\.postId, this\.data\.selectedRewardCode\)/.test(detailTs));
check('wx.requestPayment 五要素原样透传', /wx\.requestPayment\(\{[\s\S]*?timeStamp: params\.timeStamp[\s\S]*?paySign: params\.paySign/.test(detailTs));
check('支付成功 syncOrderStatus 兜底对账', /syncOrderStatus\(result\.orderId\)/.test(detailTs));
check('dev mock 分支（wxPayParams=null 直接成功）', /if \(!result\.wxPayParams\)/.test(detailTs));
check('赞赏成功后刷新详情（refreshPost）', /rewardSheetVisible: false[\s\S]*?refreshPost\(\)/.test(detailTs));
check('赞赏用户列表弹层（游标分页 + openUserProfile）', /rewardersVisible[\s\S]*?wx:for="\{\{rewardersList\}\}"[\s\S]*?openUserProfile/.test(detailWxml));
check('弹层打开隐藏底部输入栏（原生 input 穿透规避）', /!likersVisible && !rewardersVisible && !rewardSheetVisible/.test(detailWxml));
check('支付中防连点（rewarding 守卫）', /this\.data\.rewarding\) return/.test(detailTs) && /rewarding: true/.test(detailTs));
check('支付中不允许关闭弹层', /if \(this\.data\.rewarding\) return; \/\/ 支付进行中不允许关闭/.test(detailTs));
check('赞赏样式（reward-wall/rw-avatar/reward-plan）', /\.reward-wall \{/.test(detailWxss) && /\.rw-avatar \{/.test(detailWxss) && /\.reward-plan \{/.test(detailWxss));

console.log('== 11. 管理端 ops 面板 ==');
check('ops 面板加 reward sub-tab（赞赏价）', /reward: '赞赏价'/.test(opsTs) && /'reward',/.test(opsTs));
check('ops 加载赞赏档位', /getRewardPlans\(\)/.test(opsTs));
check('ops 改价（saveRewardPrice + 60004 口径 >0 校验）', /saveRewardPrice[\s\S]*?请输入大于 0 的赞赏价/.test(opsTs));
check('ops 启停（toggleRewardPlan）', /toggleRewardPlan/.test(opsTs) && /updateRewardPlan\(code, \{ enabled: !enabled \}\)/.test(opsTs));
check('ops wxml：赞赏价区块（列表 + 编辑行 + 启停按钮）', /sub === 'reward'/.test(opsWxml) && /editingRewardCode/.test(opsWxml) && /toggleRewardPlan/.test(opsWxml));

console.log('== 12. WXML 合规（新增块零方法调用/数组对象字面量）==');
const rewardWxmlBlocks = [
  ['stats 赞赏入口', detailWxml.match(/<!-- P0-32 赞赏入口[\s\S]*?\n\s*<!-- P0-31 点赞墙/)?.[0] ?? ''],
  ['赞赏墙块', detailWxml.match(/<!-- P0-32 赞赏墙：[\s\S]*?\n\s*<!-- P1-10 作者操作/)?.[0] ?? ''],
  ['赞赏档位弹层', detailWxml.match(/<!-- P0-32 赞赏档位半屏弹层[\s\S]*?\n\s*<!-- P0-32 赞赏用户列表半屏弹层/)?.[0] ?? ''],
  ['赞赏用户列表弹层', detailWxml.match(/<!-- P0-32 赞赏用户列表半屏弹层[\s\S]*?\n\s*<!-- P2-81/)?.[0] ?? ''],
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
