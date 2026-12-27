/* eslint-disable no-console */
/**
 * P24-06 会员体系 + 聊天 VIP 皮肤/装饰 + 私聊列表滑动删除 静态契约 smoke。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p24-06.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const repoRoot = path.resolve(here, '../../..');
const miniRoot = path.resolve(here, '../../user-miniprogram');

const readServer = (rel) => readFileSync(path.join(serverRoot, rel), 'utf8');
const readRepo = (rel) => readFileSync(path.join(repoRoot, rel), 'utf8');
const readMini = (rel) => readFileSync(path.join(miniRoot, rel), 'utf8');
const existsRepo = (rel) => existsSync(path.join(repoRoot, rel));

const schema = readServer('prisma/schema.prisma');
const migration = readServer('prisma/migrations/20261227110000_p24_member_vip/migration.sql');
const memberConstants = readServer('src/modules/member/member.constants.ts');
const memberUtil = readServer('src/modules/member/member.util.ts');
const memberService = readServer('src/modules/member/member.service.ts');
const memberController = readServer('src/modules/member/member.controller.ts');
const paymentService = readServer('src/modules/payment/payment.service.ts');
const notificationService = readServer('src/modules/notification/notification.service.ts');
const chatService = readServer('src/modules/chat/chat.service.ts');
const treeholeController = readServer('src/modules/treehole/treehole.controller.ts');
const treeholeService = readServer('src/modules/treehole/treehole.service.ts');
const appModule = readServer('src/app.module.ts');

const modelBlock = (name) => {
  const m = schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`));
  return m ? m[0] : '';
};
const enumBlock = (name) => {
  const m = schema.match(new RegExp(`enum ${name} \\{([\\s\\S]*?)\\n\\}`));
  return m ? m[1] : '';
};

// ===== 1. Schema / 迁移 =====
assert.match(enumBlock('PayScene'), /MEMBER_VIP/, 'PayScene 增加 MEMBER_VIP');
assert.match(modelBlock('PaymentOrder'), /vipPlanCode\s+String\?\s+@map\("vip_plan_code"\)/, 'PaymentOrder 增加 vipPlanCode');
assert.match(
  modelBlock('VipPlan'),
  /code\s+String\s+@unique[\s\S]*?days\s+Int[\s\S]*?price\s+Decimal[\s\S]*?bonusBeans\s+Int[\s\S]*?enabled\s+Boolean/,
  'VipPlan 档位表字段齐全',
);
assert.match(modelBlock('VipPlan'), /@@map\("vip_plans"\)/, 'VipPlan 映射 vip_plans');
assert.match(
  modelBlock('UserVipCosmetic'),
  /userId\s+String\s+@unique[\s\S]*?skinId\s+String[\s\S]*?avatarFrame\s+String\?[\s\S]*?bubbleDeco\s+String\?[\s\S]*?title\s+String\?/,
  'UserVipCosmetic 保存皮肤/头像框/气泡装饰/称号',
);
assert.match(modelBlock('User'), /vipCosmetic\s+UserVipCosmetic\?/, 'User 关系补齐 vipCosmetic');

for (const marker of [
  'ALTER TYPE "PayScene" ADD VALUE \'MEMBER_VIP\'',
  'ALTER TABLE "payment_orders" ADD COLUMN "vip_plan_code" TEXT',
  'CREATE TABLE "vip_plans"',
  'CREATE TABLE "user_vip_cosmetics"',
  'UNIQUE INDEX "vip_plans_code_key"',
  'UNIQUE INDEX "user_vip_cosmetics_user_id_key"',
  'FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE',
]) {
  assert.ok(migration.includes(marker), `迁移 SQL 含：${marker}`);
}
for (const planCode of ['VIP_MONTH', 'VIP_QUARTER', 'VIP_YEAR']) {
  assert.ok(migration.includes(`'${planCode}'`), `迁移 seed 会员档位：${planCode}`);
}
// 与 P24-03 充值套餐 VIP 档位一致（月卡 30 天 30 元 300 豆；年卡 365 天 365 元 3650 豆）
const bottleMigration = readServer('prisma/migrations/20261227100000_p24_bottle_full/migration.sql');
assert.match(bottleMigration, /'VIP_MONTH', '月卡会员 \+300 豆', 'VIP', 30\.00, 300, 0, 0, 30, 0/, 'P24-03 VIP_MONTH 套餐口径');
assert.match(bottleMigration, /'VIP_YEAR', '年卡会员 365 天 \+3650 豆', 'VIP', 365\.00, 3650, 0, 0, 365, 0/, 'P24-03 VIP_YEAR 套餐口径');
assert.match(migration, /'VIP_MONTH', '月卡会员', 30, 30\.00, 300/, '会员月卡与充值套餐一致（30 天/30 元/300 豆）');
assert.match(migration, /'VIP_YEAR', '年卡会员', 365, 365\.00, 3650/, '会员年卡与充值套餐一致（365 天/365 元/3650 豆）');
assert.match(migration, /'VIP_QUARTER', '季卡会员', 90, 88\.00, 900/, '会员季卡档位（90 天/88 元/900 豆）');

// ===== 2. 会员模块接口契约 =====
assert.ok(existsRepo('apps/server/src/modules/member/member.module.ts'), 'member.module.ts 存在');
assert.match(appModule, /MemberModule/, 'AppModule 注册 MemberModule');
assert.match(memberController, /@Controller\('member'\)/, '控制器前缀 member');
for (const route of ["@Get('plans')", "@Get('status')", "@Post('order')", "@Get('orders')", "@Get('cosmetics')", "@Post('cosmetics')"]) {
  assert.ok(memberController.includes(route), `会员接口存在：${route}`);
}
assert.match(memberController, /@Public\(\)\s*@Get\('plans'\)/, 'GET /member/plans 公开只读');
assert.match(memberService, /async getPlans\(\)[\s\S]*?vipPlan\.findMany\(\{[\s\S]*?enabled: true/, 'getPlans 只返回启用档位');
assert.match(memberService, /async getStatus\(uid: string\)[\s\S]*?isVipActive\(user\)/, 'getStatus 复用 isVipActive');
assert.match(memberService, /expiringSoon[\s\S]*?daysRemaining <= EXPIRING_DAYS/, '到期 7 天内提示续费');
assert.match(memberService, /async saveCosmetics[\s\S]*?MEMBER_ERROR_CODES\.VIP_ONLY_COSMETIC[\s\S]*?HttpStatus\.FORBIDDEN/, '非会员选会员专属装扮 56002 拒绝');
assert.match(memberService, /@Cron\('0 9 \* \* \*', \{ timeZone: 'Asia\/Shanghai' \}\)[\s\S]*?sendVipExpiryReminders/, '会员到期每日提醒任务');
assert.match(memberService, /createOnce\(\{[\s\S]*?NotificationType\.MEMBER_EXPIRING[\s\S]*?dedupKey: `vip_expiring:/, '到期提醒幂等 createOnce');
assert.match(memberService, /NotificationType\.MEMBER_EXPIRED/, '到期当天提醒');
assert.match(memberConstants, /PLAN_NOT_FOUND: 56001[\s\S]*?VIP_ONLY_COSMETIC: 56002[\s\S]*?COSMETIC_INVALID: 56003/, '会员错误码段');
assert.match(memberConstants, /CHAT_SKIN_CATALOG[\s\S]*?royal[\s\S]*?vipOnly: true/, '皮肤目录带 vipOnly 门槛');
assert.match(memberConstants, /AVATAR_FRAME_CATALOG[\s\S]*?BUBBLE_DECO_CATALOG[\s\S]*?VIP_TITLE_CATALOG/, '挂件装饰目录齐全');
assert.match(memberConstants, /resolveEffectiveCosmetics[\s\S]*?isVip \|\| !skin\.vipOnly/, '非会员回落免费默认装扮');

// ===== 3. 支付场景 MEMBER_VIP =====
assert.match(paymentService, /async createMemberVipOrder\(uid: string, dto: CreateMemberVipOrderDto\)/, 'PaymentService.createMemberVipOrder');
assert.match(paymentService, /createMemberVipOrder[\s\S]*?scene: PayScene\.MEMBER_VIP[\s\S]*?channel: PayChannel\.XPAY[\s\S]*?vipPlanCode: plan\.code/, '会员下单：MEMBER_VIP + XPAY + 服务端档位价');
assert.match(paymentService, /createMemberVipOrder[\s\S]*?!this\.wxXPay\.isReady\(\)[\s\S]*?process\.env\.NODE_ENV === 'production'[\s\S]*?90003/, '会员下单：dev mock / prod 缺凭证 90003 fail-closed');
assert.match(paymentService, /createMemberVipOrder[\s\S]*?assertVipPropReadyOrThrow\(plan\)[\s\S]*?buildGoodsPayParams\([\s\S]*?productId:\s*propId[\s\S]*?sessionKey/, '会员真实虚拟支付参数（P28 道具守卫给出 productId）');
assert.match(paymentService, /if \(order\.scene === PayScene\.MEMBER_VIP\) \{[\s\S]*?applyMemberVipTx\(tx, \{ orderId, userId, planCode \}\)/, '履约事务：MEMBER_VIP 调用 applyMemberVipTx');
assert.match(paymentService, /NotificationType\.MEMBER_PURCHASED[\s\S]*?targetType: 'member_vip'/, '支付成功通知 MEMBER_PURCHASED');
assert.match(paymentService, /if \(order\.scene === PayScene\.MEMBER_VIP\) \{\s*throw new BizException\(50013/, '会员订单拒绝自助退款 50013');
assert.match(paymentService, /if \(order\.scene === PayScene\.MEMBER_VIP\) \{[\s\S]*?reverseMemberVipTx/, '自动退款回滚 reverseMemberVipTx');
assert.match(paymentService, /getXpayUserOpenid[\s\S]*?PayScene\.MEMBER_VIP/, 'XPAY 对账/退款可反查会员订单 openid');
assert.match(paymentService, /vipPlanCode: order\.vipPlanCode/, 'toOrderVo 返回 vipPlanCode');

assert.match(memberUtil, /baseMs =[\s\S]*?vipExpireAt\.getTime\(\) > now\.getTime\(\)[\s\S]*?Math\.max\(1, user\.vipLevel \?\? 0\)/, 'applyMemberVipTx 续费顺延 + 写 vipLevel');
assert.match(memberUtil, /idempotencyKey: markerKey[\s\S]*?creditBeansTx/, '赠豆幂等键 member:<orderId>');
assert.match(memberUtil, /reverseMemberVipTx[\s\S]*?MEMBER_REFUND_LOG_PREFIX[\s\S]*?delta: -revoke[\s\S]*?nextMs <= now\.getTime\(\)/, '退款回滚回收赠豆并回退会员天数');

// ===== 4. 通知类型与分类 =====
assert.match(notificationService, /MEMBER_PURCHASED: 'member_purchased'[\s\S]*?MEMBER_EXPIRING: 'member_expiring'[\s\S]*?MEMBER_EXPIRED: 'member_expired'/, '会员通知类型');
assert.match(notificationService, /order: \[[\s\S]*?'member_purchased'[\s\S]*?'member_expiring'[\s\S]*?'member_expired'/, '会员通知归入订单分类');

// ===== 5. 私聊列表单个会话删除 + 聊天记录同步（现有能力确认） =====
assert.match(chatService, /async deleteAnonSession\(anonId: string, peerId: string\)[\s\S]*?where: \{ ownerId: anonId, peerId: peer \}/, 'ChatService 只删 owner+peer 会话行');
assert.match(treeholeService, /deleteAnonChatSession[\s\S]*?chat\.deleteAnonSession/, 'TreeholeService 委托 deleteAnonSession');
assert.match(treeholeController, /@Delete\('chats\/:peerAnonId'\)[\s\S]*?deleteAnonChatSession/, 'DELETE /treehole/chats/:peerAnonId 路由');
assert.match(chatService, /async listAnonSessions[\s\S]*?orderBy: \{ lastAt: 'desc' \}/, '会话列表同步拉取（跨设备/重装恢复）');
assert.match(chatService, /async clearAnonSessions[\s\S]*?deleteMany/, '清空会话列表保留');

// ===== 6. 前端：会员页 / 入口 / 主题门槛 / 挂件 / 滑动删除 =====
const appJson = JSON.parse(readMini('app.json'));
const registered = [
  ...(appJson.pages ?? []),
  ...(appJson.subPackages ?? []).flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`)),
];
assert.ok(registered.includes('pages/settings/member/index'), 'app.json 注册会员页 pages/settings/member/index');
assert.equal(appJson.subPackages.length, 39, '分包数保持 39');
assert.equal(registered.length, 136, '路由总数 136（含 P24-06 会员页）');

for (const rel of [
  'pages/settings/member/index.ts',
  'pages/settings/member/index.wxml',
  'pages/settings/member/index.wxss',
  'pages/settings/member/index.json',
  'services/member.ts',
]) {
  assert.ok(existsRepo(`apps/user-miniprogram/${rel}`), `前端文件存在：${rel}`);
}
const memberTs = readMini('pages/settings/member/index.ts');
const memberWxml = readMini('pages/settings/member/index.wxml');
assert.match(memberTs, /createMemberOrder\(this\.data\.selectedPlanCode\)/, '会员页调用 POST /member/order');
assert.match(memberTs, /requestVirtualPay\(result\.virtualPayParams\)/, '会员页真实虚拟支付拉起');
assert.match(memberTs, /syncOrderStatus\(result\.orderId\)/, '会员页支付后 sync 兜底');
assert.match(memberTs, /updateCachedUser\(app, \{ isVip: status\.isVip, vipLevel: status\.vipLevel \}/, '支付后同步登录缓存会员标识');
assert.match(memberWxml, /item\.selected \? 'plan-active' : ''/, '会员页档位选中态');
assert.match(memberWxml, /立即续费|立即开通/, '会员页开通/续费按钮');
assert.doesNotMatch(memberWxml, /\.indexOf\(|\.map\(|\.filter\(/, '会员页 WXML 不使用方法调用');
assert.doesNotMatch(memberWxml, /\|\| \[\]/, '会员页 WXML 不使用数组字面量');

const memberServiceTs = readMini('services/member.ts');
for (const fn of ['getMemberPlans', 'getMemberStatus', 'createMemberOrder', 'listMemberOrders', 'getMemberCosmetics', 'saveMemberCosmetics']) {
  assert.match(memberServiceTs, new RegExp(`export function ${fn}`), `services/member 导出 ${fn}`);
}
assert.match(readMini('pages/profile/index.wxml'), /bindtap="goMember"/, '个人中心会员入口');
assert.match(readMini('pages/profile/index.ts'), /goMember\(\)[\s\S]*?\/pages\/settings\/member\/index/, '个人中心跳转会员页');
assert.match(readMini('pages/bottle/home/index.wxml'), /bindtap="goVip"[\s\S]*?会员中心/, '漂流瓶首页会员续费入口');
assert.match(readMini('pages/bottle/home/index.ts'), /goVip\(\)[\s\S]*?\/pages\/settings\/member\/index/, '漂流瓶首页跳转会员页');
assert.match(readMini('pages/bottle/match/index.wxml'), /bindtap="goVip"[\s\S]*?5 折/, '匹配池会员折扣/续费提示');
assert.match(readMini('pages/bottle/match/index.ts'), /goVip\(\)[\s\S]*?\/pages\/settings\/member\/index/, '匹配池跳转会员页');

const chatThemeTs = readMini('pages/treehole/chat-theme/index.ts');
const chatThemeWxml = readMini('pages/treehole/chat-theme/index.wxml');
const chatThemeUtil = readMini('utils/chat-theme.ts');
assert.match(chatThemeUtil, /vipOnly: boolean/, '皮肤/装饰定义 vipOnly');
assert.match(chatThemeUtil, /CHAT_SKINS[\s\S]*?royal[\s\S]*?vipOnly: true/, '皮肤目录与后端对齐');
assert.match(chatThemeTs, /skin\.vipOnly && !this\.data\.isVip[\s\S]*?promptUpgrade\(\)/, 'chat-theme 非会员点击会员皮肤提示开通');
assert.match(chatThemeTs, /saveMemberCosmetics\(patch\)/, 'chat-theme 保存装扮走后端');
assert.match(chatThemeWxml, /onSelectDeco/, 'chat-theme 装饰选择入口');
assert.match(chatThemeWxml, /wx:for="\{\{avatarFrames\}\}"[\s\S]*?wx:for="\{\{bubbleDecos\}\}"[\s\S]*?wx:for="\{\{vipTitles\}\}"/, 'chat-theme 三组装饰挂件展示');
assert.match(chatThemeWxml, /selectLocked \? '开通会员解锁'/, 'chat-theme 锁定皮肤按钮提示开通');
assert.doesNotMatch(chatThemeWxml, /\.indexOf\(|\.map\(|\.filter\(/, 'chat-theme WXML 不使用方法调用');

const chatTs = readMini('pages/treehole/chat/index.ts');
const chatWxml = readMini('pages/treehole/chat/index.wxml');
const chatWxss = readMini('pages/treehole/chat/index.wxss');
assert.match(chatTs, /getMemberCosmetics\(\)[\s\S]*?applyCosmetics\(resp\.isVip, resp\.effective\)/, '聊天页拉取会员装扮并应用');
assert.match(chatTs, /resolveEffectiveCosmetics\(getLocalCosmetics\(\), isVip\)/, '聊天页未登录回落本地缓存');
assert.match(chatWxml, /skin-\{\{chatSkin\}\} frame-\{\{avatarFrame\}\} deco-\{\{bubbleDeco\}\}/, '聊天页根节点挂皮肤与挂件类');
assert.match(chatWxml, /vip-title-badge/, '聊天页导航展示会员称号');
assert.match(chatWxss, /\.frame-frame-gold \.message-row\.mine[\s\S]*?content: '👑'/, '头像框纯 CSS/字符实现');
assert.match(chatWxss, /\.deco-deco-star \.message-row\.mine[\s\S]*?content: '✨'/, '气泡装饰纯 CSS/字符实现');

const chatIndexTs = readMini('pages/treehole/chat-index/index.ts');
const chatIndexWxml = readMini('pages/treehole/chat-index/index.wxml');
const chatIndexWxss = readMini('pages/treehole/chat-index/index.wxss');
assert.match(chatIndexTs, /deleteAnonChatSession\(peerId\)[\s\S]*?list: this\.data\.list\.filter/, '私聊列表左滑删除调用接口并移除行');
assert.match(chatIndexTs, /onTouchStart[\s\S]*?onTouchEnd[\s\S]*?dx < -30/, '左滑手势展开删除按钮');
assert.match(chatIndexWxml, /class="delete-btn"[\s\S]*?catchtap="onDeleteSession"/, '删除按钮渲染');
assert.match(chatIndexWxml, /swipePeerId === item\.peerId \? 'swiped' : ''/, '左滑位移态');
assert.match(chatIndexWxss, /\.chat-row\.swiped[\s\S]*?translateX\(-160rpx\)/, '左滑样式');
assert.match(chatIndexWxss, /\.delete-btn[\s\S]*?var\(--yt-danger\)/, '删除按钮主题色');
assert.match(readMini('services/treehole.ts'), /deleteAnonChatSession[\s\S]*?method: 'DELETE'/, '前端 DELETE /treehole/chats/:peerAnonId');

// ===== 7. 单测与 smoke 覆盖 =====
assert.ok(existsRepo('apps/server/test/member/member.spec.ts'), '会员单测存在');
assert.ok(existsRepo('apps/server/test/chat/anon-session-delete.spec.ts'), '会话删除单测存在');

console.log('✓ smoke-p24-06 全部静态契约通过');
