/* eslint-disable no-console */
/**
 * P24-03 漂流瓶完整版后端静态契约 smoke（不依赖 server / 不连库）：
 *   - schema / 手写迁移：钱包/流水/套餐/匹配记录/秋波暗号/秋波消息/鼓掌/猜码/掉马解锁；PayScene.BOTTLE_RECHARGE
 *   - 匿名红线：匹配记录 / 掉马解锁 / 秋波消息表 0 真实 uid 列；钱包/秋波码归属表仅服务端关联
 *   - 接口契约：钱包(account/packages/recharge-history/tasks)、匹配状态机(config/before/init/start/state/abort/expand/chat)、
 *     flyGroup(schools/status/exchange)、秋波暗号(config/code/send/received/withdraw/guess/search/leaderboard/statistics)、
 *     掉马解冻(unlock/request/respond/perpetuate)
 *   - 支付：BOTTLE_RECHARGE 走 XPAY 虚拟支付（dev mock / prod 缺凭证 90003 fail-closed）、履约幂等入账、自助退款拒绝 50013
 *   - 通知类型、ChatService 解锁资料接入、单测文件存在
 *
 * 用法：node apps/server/scripts/smoke-p24-03-bottle-full.mjs
 */
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');
const exists = (p) => access(path.join(repoRoot, p)).then(() => true).catch(() => false);

const [
  schema,
  migration,
  constantsTs,
  walletUtil,
  walletService,
  walletController,
  matchService,
  matchController,
  flyService,
  qiuboService,
  qiuboController,
  unlockService,
  unlockController,
  paymentService,
  paymentController,
  chatService,
  notificationService,
  moduleFile,
  specWallet,
  specMatch,
  specQiubo,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261227100000_p24_bottle_full/migration.sql'),
  read('apps/server/src/modules/drift-bottle/drift-bottle.constants.ts'),
  read('apps/server/src/modules/drift-bottle/bottle-wallet.util.ts'),
  read('apps/server/src/modules/drift-bottle/bottle-wallet.service.ts'),
  read('apps/server/src/modules/drift-bottle/bottle-wallet.controller.ts'),
  read('apps/server/src/modules/drift-bottle/bottle-match.service.ts'),
  read('apps/server/src/modules/drift-bottle/bottle-match.controller.ts'),
  read('apps/server/src/modules/drift-bottle/bottle-fly.service.ts'),
  read('apps/server/src/modules/drift-bottle/qiubo.service.ts'),
  read('apps/server/src/modules/drift-bottle/qiubo.controller.ts'),
  read('apps/server/src/modules/drift-bottle/bottle-unlock.service.ts'),
  read('apps/server/src/modules/drift-bottle/bottle-unlock.controller.ts'),
  read('apps/server/src/modules/payment/payment.service.ts'),
  read('apps/server/src/modules/payment/payment.controller.ts'),
  read('apps/server/src/modules/chat/chat.service.ts'),
  read('apps/server/src/modules/notification/notification.service.ts'),
  read('apps/server/src/modules/drift-bottle/drift-bottle.module.ts'),
  exists('apps/server/test/drift-bottle/bottle-wallet-payment.spec.ts'),
  exists('apps/server/test/drift-bottle/bottle-match-fly.spec.ts'),
  exists('apps/server/test/drift-bottle/qiubo-unlock.spec.ts'),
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
const modelBlock = (name) => {
  const m = schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`));
  return m ? m[0] : '';
};
const enumBlock = (name) => {
  const m = schema.match(new RegExp(`enum ${name} \\{([\\s\\S]*?)\\n\\}`));
  return m ? m[1] : '';
};
const enumValues = (name) =>
  enumBlock(name).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('//')).join(',');

console.log('== 1. Schema / 迁移 ==');
check('schema：钱包表 BottleWallet（beanPerm/beanTemp/tempExpireAt/flyCard）',
  /model BottleWallet \{[\s\S]*?userId\s+String\s+@unique[\s\S]*?beanPerm\s+Int[\s\S]*?beanTemp\s+Int[\s\S]*?tempExpireAt\s+DateTime\?[\s\S]*?flyCard\s+Int/.test(modelBlock('BottleWallet')) &&
  modelBlock('BottleWallet').includes('@@map("bottle_wallets")'));
check('schema：流水表 BottleWalletLog（delta/source/balanceAfter/idempotencyKey 唯一）',
  /idempotencyKey\s+String\s+@unique/.test(modelBlock('BottleWalletLog')) &&
  modelBlock('BottleWalletLog').includes('@@map("bottle_wallet_logs")'));
check('schema：充值套餐表 BottleRechargePackage（含 withVip 会员天数/飞行卡/临时豆字段）',
  /beans\s+Int[\s\S]*?tempBeans\s+Int[\s\S]*?flyCards\s+Int[\s\S]*?vipDays\s+Int/.test(modelBlock('BottleRechargePackage')) &&
  modelBlock('BottleRechargePackage').includes('@@map("bottle_recharge_packages")'));
check('schema：匹配记录 DriftBottleMatchRecord（anonId/peerAnonId/state/expanded/requestId）',
  /anonId\s+String[\s\S]*?gender\s+String\?[\s\S]*?targetGroupId\s+String\?[\s\S]*?answers\s+Json[\s\S]*?state\s+BottleMatchState[\s\S]*?peerAnonId\s+String\?[\s\S]*?expanded\s+Boolean/.test(modelBlock('DriftBottleMatchRecord')));
check('schema：秋波表 QiuBoCode / QiuBoMessage / QiuBoApplaud / QiuBoGuessLog',
  ['QiuBoCode', 'QiuBoMessage', 'QiuBoApplaud', 'QiuBoGuessLog'].every((m) => modelBlock(m).length > 0));
check('schema：掉马解锁表 BottleChatUnlock（pairKey 唯一/requesterAnonId/unlockedAt/expireAt/lastRequestAt）',
  /pairKey\s+String\s+@unique[\s\S]*?requesterAnonId\s+String[\s\S]*?status\s+BottleChatUnlockStatus[\s\S]*?lastRequestAt\s+DateTime\?[\s\S]*?unlockedAt\s+DateTime\?[\s\S]*?expireAt\s+DateTime\?/.test(modelBlock('BottleChatUnlock')));
check('schema：枚举值每行一个（BottleWalletSource/BottleMatchState/BottleChatUnlockStatus/QiuBoMessageStatus）',
  enumValues('BottleMatchState') === 'INIT,SEARCHING,MATCHED,FAILED,ABORTED,EXPIRED' &&
  enumValues('BottleChatUnlockStatus') === 'PENDING,APPROVED,REJECTED' &&
  enumValues('QiuBoMessageStatus') === 'ACTIVE,READ,WITHDRAWN' &&
  enumBlock('BottleWalletSource').includes('RECHARGE'));
check('schema：PayScene 增加 BOTTLE_RECHARGE；PaymentOrder 增加 bottlePackageCode',
  /BOTTLE_RECHARGE/.test(enumBlock('PayScene')) &&
  /bottlePackageCode\s+String\?\s+@map\("bottle_package_code"\)/.test(modelBlock('PaymentOrder')));
check('schema：User 关系补齐（bottleWallet / bottleWalletLogs / qiuboCode）',
  modelBlock('User').includes('bottleWallet') && modelBlock('User').includes('bottleWalletLogs') && modelBlock('User').includes('qiuboCode'));

for (const marker of [
  'ALTER TYPE "PayScene" ADD VALUE \'BOTTLE_RECHARGE\'',
  'ALTER TABLE "payment_orders" ADD COLUMN "bottle_package_code" TEXT',
  'CREATE TABLE "bottle_wallets"',
  'CREATE TABLE "bottle_wallet_logs"',
  'CREATE TABLE "bottle_recharge_packages"',
  'CREATE TABLE "drift_bottle_match_records"',
  'CREATE TABLE "qiubo_codes"',
  'CREATE TABLE "qiubo_messages"',
  'CREATE TABLE "qiubo_applauds"',
  'CREATE TABLE "qiubo_guess_logs"',
  'CREATE TABLE "bottle_chat_unlocks"',
  'UNIQUE INDEX "bottle_wallets_user_id_key"',
  'UNIQUE INDEX "bottle_wallet_logs_idempotency_key_key"',
  'UNIQUE INDEX "qiubo_codes_code_key"',
  'UNIQUE INDEX "bottle_chat_unlocks_pair_key_key"',
  'FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE',
]) {
  check(`迁移 SQL 含：${marker.slice(0, 60)}`, migration.includes(marker));
}
for (const pkgCode of ['BEAN_1', 'BEAN_6', 'BEAN_30', 'BEAN_98', 'BEAN_TEMP_6', 'VIP_MONTH', 'VIP_YEAR', 'FLY_CARD_1', 'FLY_CARD_5']) {
  check(`迁移 seed 套餐：${pkgCode}`, migration.includes(`'${pkgCode}'`));
}
const anonymousTables = ['drift_bottle_match_records', 'bottle_chat_unlocks', 'qiubo_messages'];
for (const table of anonymousTables) {
  const start = migration.indexOf(`CREATE TABLE "${table}"`);
  const block = start >= 0 ? migration.slice(start, migration.indexOf(');', start)) : '';
  check(`匿名红线：${table} 迁移无 user_id/uid/openid 列`, block.length > 0 && !/"(user_id|uid|openid|to_user_id|from_user_id)"/.test(block));
  check(`匿名红线：schema ${table} 模型无真实 userId 字段`, !/model \w+ \{[\s\S]*?@@map\("${table}"\)/.test('') && (() => {
    const map = schema.indexOf(`@@map("${table}")`);
    if (map < 0) return false;
    const startIdx = schema.lastIndexOf('model ', map);
    const blockModel = schema.slice(startIdx, schema.indexOf('\n}', startIdx));
    return !/\buserId\b|\bopenid\b/.test(blockModel);
  })());
}
// 钱包/秋波码归属表允许 user_id（仅服务端关联），但接口代码不得把 userId 放进返回字段
check('匿名红线：秋波消息表仅 fromAnonId/toAnonId（无 user_id）',
  /toAnonId\s+String\s+@map\("to_anon_id"\)[\s\S]*?fromAnonId\s+String\s+@map\("from_anon_id"\)/.test(modelBlock('QiuBoMessage')));
check('钱包/秋波服务返回 VO 不返回 raw userId/openid 字段',
  !/return\s*\{[^}]*\buserId:\s*wallet/.test(walletService) &&
  !/\bopenid:\s*user\.openid/.test(qiuboService));

console.log('== 2. 常量 / 钱包 ==');
check('常量：临时豆 4:00 过期 + nextShanghaiFourAm / startOfShanghaiMonth',
  constantsTs.includes('TEMP_BEAN_EXPIRE_HOUR = 4') &&
  /export function nextShanghaiFourAm/.test(constantsTs) &&
  /export function startOfShanghaiMonth/.test(constantsTs));
check('常量：匹配免费次数/VIP 折扣/expand 飞行卡与豆成本；秋波月免费/日免费/鼓掌上限；掉马冷却 1h/解锁 24h',
  constantsTs.includes('BOTTLE_MATCH_FREE_DAILY = 1') &&
  constantsTs.includes('BOTTLE_MATCH_VIP_COST_BEANS = 25') &&
  constantsTs.includes('BOTTLE_MATCH_EXPAND_COST_FLY_CARD = 1') &&
  constantsTs.includes('QIU_BO_MONTHLY_FREE_SEND = 1') &&
  constantsTs.includes('QIU_BO_FREE_GUESS_DAILY = 1') &&
  constantsTs.includes('QIU_BO_APPLAUD_DAILY_LIMIT = 10') &&
  constantsTs.includes('BOTTLE_UNLOCK_COOLDOWN_MS = 60 * 60_000') &&
  constantsTs.includes('BOTTLE_UNLOCK_DURATION_MS = 24 * 60 * 60_000') &&
  constantsTs.includes('BOTTLE_PERPETUATE_COST_BEANS = 100'));
check('钱包事务：扣豆临时豆优先、幂等键、余额不足 30020、临时豆过期 TEMP_EXPIRE、兑换飞行卡、充值入账幂等',
  walletUtil.includes('fromTemp = Math.min(wallet.beanTemp, cost)') &&
  walletUtil.includes('BEAN_INSUFFICIENT') &&
  walletUtil.includes('TEMP_EXPIRE') &&
  walletUtil.includes('exchangeBeansToFlyCardsTx') &&
  walletUtil.includes('creditRechargePackageTx') &&
  walletUtil.includes('reverseRechargeTx') &&
  walletUtil.includes('idempotencyKey') &&
  walletUtil.includes('updateMany'));
check('钱包服务：任务列表/领取（认证/资料/VIP/每日签到/邀请）+ 充值历史分页 + 客服/协议文案',
  constantsTs.includes("code: 'AUTH_BIND'") &&
  constantsTs.includes("code: 'PROFILE_COMPLETE'") &&
  constantsTs.includes("code: 'VIP_ACTIVE'") &&
  constantsTs.includes("code: 'DAILY_CHECKIN'") &&
  constantsTs.includes("code: 'INVITE_FRIEND'") &&
  walletService.includes('BOTTLE_TASK_DEFS') &&
  walletService.includes('getRechargeHistory') &&
  walletService.includes('BOTTLE_WALLET_CUSTOMER_SERVICE') &&
  walletService.includes('BOTTLE_WALLET_AGREEMENT') &&
  walletService.includes('claimTask'));
check('钱包控制器路由（默认登录态，无 @Public）',
  /@Controller\('drift-bottle\/wallet'\)/.test(walletController) &&
  walletController.includes("@Get('account')") &&
  walletController.includes("@Get('packages')") &&
  walletController.includes("@Get('recharge-history')") &&
  walletController.includes("@Get('tasks')") &&
  walletController.includes("@Post('tasks/claim')") &&
  !walletController.includes('@Public()'));

console.log('== 3. 匹配状态机 / flyGroup ==');
check('匹配控制器：全部 AnonGuard 匿名态；config/before/init/start/state/abort/expand/chat 路由齐备',
  /@Controller\('drift-bottle'\)/.test(matchController) &&
  (matchController.match(/@UseGuards\(AnonGuard\)/g) ?? []).length >= 11 &&
  ["@Get('match/config')", "@Post('match/before')", "@Post('match/init')", "@Post('match/start')", "@Get('match/state/:recordId')", "@Post('match/abort')", "@Post('match/expand')", "@Post('match/chat')"].every((r) => matchController.includes(r)));
check('匹配控制器：flyGroup schools/status/exchange 路由',
  matchController.includes("@Get('fly/schools')") &&
  matchController.includes("@Get('fly/status')") &&
  matchController.includes("@Post('fly/exchange')"));
check('匹配状态机：INIT->SEARCHING->MATCHED/ABORTED/EXPIRED、免费/VIP 扣豆、expand 优先飞行卡、creatChat 需 MATCHED',
  matchService.includes('BottleMatchState.INIT') &&
  matchService.includes('BottleMatchState.SEARCHING') &&
  matchService.includes('BottleMatchState.MATCHED') &&
  matchService.includes('BottleMatchState.ABORTED') &&
  matchService.includes('BottleMatchState.EXPIRED') &&
  matchService.includes('BOTTLE_MATCH_VIP_COST_BEANS') &&
  matchService.includes('spendFlyCardsTx') &&
  matchService.includes('spendBeansTx') &&
  /record\.state !== BottleMatchState\.MATCHED/.test(matchService) &&
  matchService.includes('ensureDirectMatch') === false &&
  matchService.includes('chatMatch.upsert') &&
  matchService.includes('anonBlock'));
check('匹配不泄露真实 uid：匹配记录模型/服务输出仅 anonId',
  !/peerAnonId:.*userId/.test(matchService) &&
  !/stateVo[\s\S]*?userId/.test(matchService.slice(matchService.indexOf('private async stateVo'), matchService.indexOf('async startMatch'))));
check('fly 服务：可飞学校列表（Community + 用户学校去重）、条件校验、豆兑换飞行卡幂等',
  flyService.includes('CommunityStatus.ACTIVE') &&
  flyService.includes('distinct') &&
  flyService.includes('requirements') &&
  flyService.includes('exchangeBeansToFlyCardsTx') &&
  flyService.includes('anonId'));
check('保留 P23-04 同步匹配池接口兼容（drift-bottle.controller.ts 未破坏）',
  await exists('apps/server/src/modules/drift-bottle/drift-bottle.controller.ts'));

console.log('== 4. 秋波暗号 ==');
check('秋波控制器：真实登录态（无 AnonGuard/@Public）；config/code/mine/search/send/withdraw/received/unread/read/guess/applaud/leaderboard/statistics/records/report 路由齐备',
  /@Controller\('drift-bottle\/qiubo'\)/.test(qiuboController) &&
  !qiuboController.includes('AnonGuard') &&
  !qiuboController.includes('@Public()') &&
  ["@Get('config')", "@Post('code')", "@Get('code/mine')", "@Get('search')", "@Post('send')", "@Post('messages/:messageId/withdraw')", "@Get('received')", "@Get('unread')", "@Post('read')", "@Post('guess')", "@Post('applaud')", "@Get('leaderboard/types')", "@Get('leaderboard')", "@Get('statistics')", "@Get('records')", "@Post('report')"].every((r) => qiuboController.includes(r)));
check('秋波：暗号 入学年-首字母-性别(XJJ/XGG) 唯一不可改；精确搜索；月度免费/扣豆；日免费/扣豆；鼓掌防刷；排行榜/统计',
  qiuboService.includes('QIU_BO_CODE_IMMUTABLE') &&
  qiuboService.includes('QIU_BO_CODE_TAKEN') &&
  qiuboService.includes('XJJ') &&
  qiuboService.includes('XGG') &&
  qiuboService.includes('QIU_BO_MONTHLY_FREE_SEND') &&
  qiuboService.includes('QIU_BO_EXTRA_SEND_COST_BEANS') &&
  qiuboService.includes('QIU_BO_FREE_GUESS_DAILY') &&
  qiuboService.includes('QIU_BO_GUESS_COST_BEANS') &&
  qiuboService.includes('QIU_BO_APPLAUD_DAILY_LIMIT') &&
  qiuboService.includes('where: { code: keyword }') &&
  qiuboService.includes('leaderboard') &&
  qiuboService.includes('statistics') &&
  qiuboService.includes('allCount') &&
  qiuboService.includes('matchCount'));
check('秋波：内容安全 checkText 传真实 openid；输出仅匿名卡 + 暗号',
  /checkText\(content,\s*user\.openid/.test(qiuboService) &&
  qiuboService.includes('buildAnonCard') &&
  !/return\s*\{[^}]*\buserId:/.test(qiuboService.slice(qiuboService.indexOf('private async codeVo'), qiuboService.indexOf('async getConfig'))));
check('P26 秋波搜索隐私：searchQiuBoCode 不返回匿名卡/身份字段（仅暗号 + 收获数 + 点赞/猜码数据 + 海报）',
  (() => {
    const start = qiuboService.indexOf('async searchQiuBoCode');
    const end = qiuboService.indexOf('async applaud', start);
    const block = qiuboService.slice(start, end);
    return start >= 0 && end > start && !/cardsForUsers|buildAnonCard|\bcard:/.test(block) && block.includes('count: r.sendCount') && block.includes('poster:');
  })());
check('P26 秋波双向暗号：toCode/fromCode 校验、互送 matched、兼容旧 code/content',
  qiuboService.includes('toCode ?? dto.code') &&
  qiuboService.includes('fromCode') &&
  qiuboService.includes('matched') &&
  qiuboService.includes('findFirst') &&
  qiuboService.includes('codesByAnonIds') &&
  /QIU_BO_CODE_INVALID/.test(qiuboService));
check('P26 捞瓶前置门槛：至少先扔一个瓶子（30035）',
  constantsTs.includes('PICK_NEED_THROW: 30035') &&
  /pickBottle[\s\S]*?thrownCount[\s\S]*?PICK_NEED_THROW/.test(await read('apps/server/src/modules/drift-bottle/drift-bottle.service.ts')));
check('P26 快问快答二选一「还是」式：每题 2 个选项 + 5 秒',
  (() => {
    const start = constantsTs.indexOf('export const BOTTLE_MATCH_EXAMS');
    const end = constantsTs.indexOf('// 匿名钱包任务', start);
    const block = constantsTs.slice(start, end);
    const questions = (block.match(/question:/g) ?? []).length;
    const options = (block.match(/\{ key: '[AB]', label:/g) ?? []).length;
    return questions === 5 && options === 10 && (block.match(/seconds: 5/g) ?? []).length === 5 && /还是/.test(block);
  })());

console.log('== 5. 掉马 / 解冻 ==');
check('掉马控制器：AnonGuard；status/request/respond/perpetuate 路由',
  /@Controller\('drift-bottle'\)/.test(unlockController) &&
  (unlockController.match(/@UseGuards\(AnonGuard\)/g) ?? []).length >= 4 &&
  unlockController.includes("@Get('chats/:peerAnonId/unlock')") &&
  unlockController.includes("@Post('chats/:peerAnonId/unlock/request')") &&
  unlockController.includes("@Post('chats/:peerAnonId/unlock/respond')") &&
  unlockController.includes("@Post('chats/:peerAnonId/perpetuate')"));
check('掉马服务：会话关系校验、1h 冷却、仅被请求方可处理、同意 24h、付费永久解冻扣豆',
  unlockService.includes('assertChatRelation') &&
  unlockService.includes('UNLOCK_COOLDOWN') &&
  unlockService.includes('UNLOCK_PENDING') &&
  unlockService.includes('UNLOCK_NOT_ALLOWED') &&
  unlockService.includes('lock.requesterAnonId === anonId') &&
  unlockService.includes('BOTTLE_UNLOCK_DURATION_MS') &&
  unlockService.includes('BOTTLE_PERPETUATE_COST_BEANS') &&
  unlockService.includes('spendBeansTx') &&
  unlockService.includes('getUnlockedPeerRealProfile'));
check('ChatService 接入：getUnlockedPeerRealProfile 仅 APPROVED 且未过期返回对端真实资料卡（无 uid/openid）',
  /async getUnlockedPeerRealProfile\(/.test(chatService) &&
  chatService.includes("lock.status !== 'APPROVED'") &&
  chatService.includes('lock.expireAt.getTime() <= Date.now()') &&
  /select:\s*\{\s*nickname: true,\s*avatarUrl: true/.test(chatService) &&
  !/return\s*\{[\s\S]{0,200}id:\s*profile\.userId/.test(chatService.slice(chatService.indexOf('getUnlockedPeerRealProfile'), chatService.indexOf('private async canSendDirectMessage'))));

console.log('== 6. 支付 / 通知 / 模块 / 单测 ==');
check('支付服务：BOTTLE_RECHARGE XPAY 下单（金额服务端算/套餐不存在 50014/dev mock/prod 90003 fail-closed）',
  paymentService.includes('createBottleRechargeOrder') &&
  paymentService.includes('PayScene.BOTTLE_RECHARGE') &&
  paymentService.includes('PayChannel.XPAY') &&
  paymentService.includes("'微信虚拟支付凭证未配置，无法发起支付'") &&
  paymentService.includes("'充值套餐不存在或已下架'"));
check('支付服务：BOTTLE_RECHARGE 真实 XPAY 走 assertBottlePropReadyOrThrow 道具守卫（P28）',
  /createBottleRechargeOrder[\s\S]*?assertBottlePropReadyOrThrow\(pkg\)[\s\S]*?buildGoodsPayParams\([\s\S]*?productId/.test(paymentService) &&
  !paymentService.includes('bottle_${pkg.code.toLowerCase()}'));
check('支付服务：履约事务内 PAID + creditRechargePackageTx 幂等入账；XPAY 反查 openid 支持 BOTTLE_RECHARGE',
  /if \(order\.scene === PayScene\.BOTTLE_RECHARGE\) \{[\s\S]*?creditRechargePackageTx/.test(paymentService) &&
  /order\.scene === PayScene\.BOTTLE_RECHARGE/.test(paymentService.slice(paymentService.indexOf('private async getXpayUserOpenid'), paymentService.indexOf('private async startChannelRefund'))));
check('支付服务：自助退款 50013 拦截 + 自动退款回滚 reverseRechargeTx',
  paymentService.includes("虚拟充值道具到账后不支持自助退款") &&
  /applyRefundSideEffects[\s\S]*?reverseRechargeTx/.test(paymentService));
check('支付控制器：POST bottle-recharge 路由',
  /@Controller\('payments'\)/.test(paymentController) &&
  paymentController.includes("@Post('bottle-recharge')") &&
  paymentController.includes('createBottleRechargeOrder'));
check('通知：掉马请求/同意/收到秋波类型登记进 system 分类',
  notificationService.includes("BOTTLE_UNLOCK_REQUEST: 'bottle_unlock_request'") &&
  notificationService.includes("BOTTLE_UNLOCK_APPROVED: 'bottle_unlock_approved'") &&
  notificationService.includes("QIU_BO_RECEIVED: 'qiubo_received'") &&
  notificationService.includes("'bottle_unlock_request'") &&
  notificationService.includes("'qiubo_received'"));
check('模块：注册新控制器与服务',
  moduleFile.includes('BottleWalletController') &&
  moduleFile.includes('BottleWalletService') &&
  moduleFile.includes('BottleMatchController') &&
  moduleFile.includes('BottleMatchService') &&
  moduleFile.includes('BottleFlyService') &&
  moduleFile.includes('QiuboController') &&
  moduleFile.includes('QiuboService') &&
  moduleFile.includes('BottleUnlockController') &&
  moduleFile.includes('BottleUnlockService'));
check('单测文件存在：钱包/支付、匹配/fly、秋波/掉马',
  specWallet && specMatch && specQiubo);

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
