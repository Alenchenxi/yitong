/* eslint-disable no-console */
/**
 * P22-04 跑腿悬赏后端 静态 smoke（不依赖 server / 数据库）：
 *   - schema / 手写迁移：模型、枚举、PaymentOrder.scene=ERRAND + errand_order_id
 *   - 模块注册：app.module + errand.module（依赖 PaymentModule）
 *   - 计价 / 状态机 / 权限 / 隐私脱敏 / 钱包提现重试 / mock 支付退款 / 内容审核传 openid
 *   - 管理端权限目录 + 审计 + 下架/关单审核；通知类型归入 order 分类；上传类型 errand
 *   - 路由契约 + 单测文件存在
 *
 * 用法：node apps/server/scripts/smoke-p22-errand.mjs
 */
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
  appModule,
  errandModule,
  errandService,
  errandAdminService,
  walletService,
  runnerService,
  addressService,
  pricing,
  pricingService,
  serviceFile,
  errandController,
  errandAdminController,
  paymentService,
  paymentController,
  adminPermissions,
  notificationService,
  uploadService,
  constants,
  scheduler,
  transfer,
  specPricing,
  specOrder,
  specWallet,
  specAdmin,
  specPayment,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261226140000_p22_errand/migration.sql'),
  read('apps/server/src/app.module.ts'),
  read('apps/server/src/modules/errand/errand.module.ts'),
  read('apps/server/src/modules/errand/errand.service.ts'),
  read('apps/server/src/modules/errand/errand-admin.service.ts'),
  read('apps/server/src/modules/errand/errand-wallet.service.ts'),
  read('apps/server/src/modules/errand/errand-runner.service.ts'),
  read('apps/server/src/modules/errand/errand-address.service.ts'),
  read('apps/server/src/modules/errand/errand-pricing.ts'),
  read('apps/server/src/modules/errand/errand-pricing.service.ts'),
  read('apps/server/src/modules/errand/errand.service.ts'),
  read('apps/server/src/modules/errand/errand.controller.ts'),
  read('apps/server/src/modules/errand/errand-admin.controller.ts'),
  read('apps/server/src/modules/payment/payment.service.ts'),
  read('apps/server/src/modules/payment/payment.controller.ts'),
  read('apps/server/src/modules/admin/admin-permissions.ts'),
  read('apps/server/src/modules/notification/notification.service.ts'),
  read('apps/server/src/modules/upload/upload.service.ts'),
  read('apps/server/src/modules/errand/errand.constants.ts'),
  read('apps/server/src/modules/errand/errand.scheduler.ts'),
  read('apps/server/src/modules/errand/errand-transfer.service.ts'),
  exists('apps/server/test/errand/errand-pricing.spec.ts'),
  exists('apps/server/test/errand/errand-order.spec.ts'),
  exists('apps/server/test/errand/errand-wallet.spec.ts'),
  exists('apps/server/test/errand/errand-admin.spec.ts'),
  exists('apps/server/test/errand/errand-payment.spec.ts'),
]);

const [wxTransfer, transferController, envExample, walletPageTs, walletPageWxml, errandServiceFront, specTransfer] = await Promise.all([
  read('apps/server/src/common/wx/wx-transfer.service.ts'),
  read('apps/server/src/modules/errand/errand-transfer.controller.ts'),
  read('apps/server/.env.example'),
  read('apps/user-miniprogram/pages/errand/wallet/index.ts'),
  read('apps/user-miniprogram/pages/errand/wallet/index.wxml'),
  read('apps/user-miniprogram/services/errand.ts'),
  exists('apps/server/test/errand/errand-transfer.spec.ts'),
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
const modelBlock = (name) => schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? '';
const enumBlock = (name) => schema.match(new RegExp(`enum ${name} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? '';

console.log('== 1. Prisma schema / 迁移 ==');
const orderModel = modelBlock('ErrandOrder');
check('schema: 跑腿 4 模型齐备', ['ErrandRunner', 'ErrandAddress', 'ErrandOrder', 'ErrandWallet', 'ErrandWalletLog'].every((m) => modelBlock(m).length > 0));
check('schema: ErrandState 8 状态', ['PENDING_PAY', 'WAITING_TAKE', 'WAITING_PICKUP', 'DELIVERING', 'WAITING_CONFIRM', 'COMPLETED', 'CANCELLED', 'CLOSE_AUDIT'].every((s) => enumBlock('ErrandState').includes(s)));
check('schema: ErrandType ERRAND/HELP', enumBlock('ErrandType').includes('ERRAND') && enumBlock('ErrandType').includes('HELP'));
check('schema: PayScene 增加 ERRAND', enumBlock('PayScene').includes('ERRAND'));
check('schema: PaymentOrder 增加 errandOrderId', modelBlock('PaymentOrder').includes('errandOrderId') && modelBlock('PaymentOrder').includes('@map("errand_order_id")'));
check('schema: ErrandOrder 隐私与状态字段', ['runnerId', 'startPoint', 'endPoint', 'deliveryRequirement', 'expiredHour', 'expireAt', 'pickUpImage', 'deliveryImage', 'closePrevState', 'paymentOrderId', 'settled', 'takenDownAt'].every((f) => orderModel.includes(f)));
check('迁移: ALTER TYPE PayScene ADD VALUE ERRAND', migration.includes('ADD VALUE IF NOT EXISTS \'ERRAND\''));
check('迁移: 建表 + errand_order_id 列 + 唯一索引', ['CREATE TABLE "errand_orders"', 'CREATE TABLE "errand_runners"', 'CREATE TABLE "errand_addresses"', 'CREATE TABLE "errand_wallets"', 'CREATE TABLE "errand_wallet_logs"', 'ADD COLUMN IF NOT EXISTS "errand_order_id"', 'errand_orders_order_no_key'].every((s) => migration.includes(s)));

console.log('== 2. 模块注册 ==');
check('app.module 注册 ErrandModule', appModule.includes("import { ErrandModule }") && appModule.includes('ErrandModule, // P22-04'));
check('errand.module 导入 PaymentModule 并注册控制器', errandModule.includes('PaymentModule') && errandModule.includes('ErrandController') && errandModule.includes('ErrandAdminController') && errandModule.includes('ErrandTransferController') && errandModule.includes('ErrandScheduler'));

console.log('== 3. 计价（服务端算价，不信前端）==');
check('computeErrandPrice 纯函数 + 平台抽成', pricing.includes('export function computeErrandPrice') && pricing.includes('platformFeeRate') && pricing.includes('runnerIncomeFen'));
check('距离/重量/楼层/时段/悬赏 计入', ['distanceFen', 'weightFen', 'floorFen', 'timeFen', 'bountyFen'].every((k) => pricing.includes(k)));
check('规则可配置 AppConfig errand.pricing + 归一化兜底', pricingService.includes('ERRAND_PRICING_KEY') && pricingService.includes('normalizePricingRules') && pricing.includes('normalizePricingRules'));
check('下单金额仅取服务端 computeErrandPrice 结果', errandService.includes('computeErrandPrice(rules') && !/dto\.(amount|price|totalPrice)/.test(errandService));

console.log('== 4. 发布 / 审核（openid）/ 状态机 / 隐私 ==');
check('发布跑腿单走内容审核且文本传 openid', errandService.includes('getUserOpenid') && errandService.includes('checkText(text, openid)') && errandService.includes('checkImage(image)'));
check('申请关闭订单文本审核传 openid', /requestClose[\s\S]*?checkText\(trimmed, openid\)/.test(errandService));
check('取货/送达凭证图片审核', /pickUp[\s\S]*?checkImage\(image\)/.test(errandService) && /deliver[\s\S]*?checkImage\(image\)/.test(errandService));
check('状态流转齐备：接单/取货/送达/确认/取消/关闭/超时', ['takeOrder', 'pickUp', 'deliver', 'confirmOrder', 'cancelOrder', 'requestClose', 'expireOverdueOrders'].every((m) => errandService.includes(`async ${m}(`)));
check('接单校验：跑者入驻 + 开关 + 协议 + 性别 + 不能接自己的单', errandService.includes('requireActiveRunner') && errandService.includes('CANNOT_TAKE_OWN') && errandService.includes('GENDER_MISMATCH') && runnerService.includes('ERRAND_AGREEMENT_VERSION'));
check('确认完成事务内结算跑者钱包', errandService.includes('wallet.settleIncomeInTx(tx') && errandService.includes('state: ErrandState.COMPLETED'));
check('取消/超时/下架/关单触发退款', errandService.includes('refundErrandOrder') && errandAdminService.includes('refundErrandOrder'));
check('列表恒脱敏（serializeAddress(full=false) 隐藏手机号/详细地址）', errandService.includes('serializeAddress(order.startPoint, false)') && /serializeAddress\(raw: unknown, full: boolean\)/.test(errandService));
check('详情按关系脱敏（privateInfo/凭证图/联系电话）', errandService.includes('privateInfo: isRelated ?') && errandService.includes('pickUpImage: isRelated ?') && errandService.includes('contactAvailable'));
const summaryPartsBlock = errandService.match(/const summaryParts = \[[\s\S]*?\]\.filter/)?.[0] ?? '';
const hallKeywordBlock = errandService.match(/if \(query\.keyword\?\.trim\(\)\) \{[\s\S]*?\n    \}/)?.[0] ?? '';
check(
  '隐私收敛：跑腿单 remark 非相关人置空 + 摘要仅 HELP 展示 remark + 大厅关键词仅 HELP 搜 remark',
  errandService.includes('remark: isRelated || order.type === ErrandType.HELP ? order.remark : null')
    && summaryPartsBlock.includes("type === 'HELP' ? remark : ''")
    && hallKeywordBlock.includes('summary:')
    && hallKeywordBlock.includes("query.type === 'HELP'"),
);
check('联系对方：接单后才可查看（runnerId 必填）', errandService.includes('getContact(') && errandService.includes('ERRAND_ERR.CONTACT_UNAVAILABLE'));
check('超时未接单惰性 + 定时任务', errandService.includes('safeLazyExpire') && scheduler.includes('@Cron') && scheduler.includes('expireOverdueOrders'));
void serviceFile;

console.log('== 5. 支付托管（复用 PaymentOrder）==');
check('PaymentService: ERRAND 支付/再次拉起/退款/预检', ['createErrandPaymentOrder(', 'payErrandOrder(', 'refundErrandOrder(', 'assertErrandPaymentAvailable('].every((m) => paymentService.includes(m)));
check('PaymentService: fulfillOrder 处理 ERRAND（待支付→待接单 + expireAt）', paymentService.includes('order.scene === PayScene.ERRAND') && paymentService.includes('state: ErrandState.WAITING_TAKE'));
check('PaymentService: 生产缺凭证 fail-closed 90003', paymentService.includes("process.env.NODE_ENV === 'production'") && paymentService.includes('90003'));
check('PaymentService: 未支付关闭 CLOSED / 已支付退款 REFUNDED', paymentService.includes('status: PayStatus.CLOSED') && paymentService.includes("refundStatus: 'SUCCESS'"));
check('PaymentService: 通用退款入口拦跑腿单 50012', paymentService.includes('50012') && paymentService.includes('跑腿订单请在订单内取消'));
check('PaymentService: 退款/履约回滚对 ERRAND 免 boost 分支', /applyRefundSideEffects[\s\S]*?if \(order\.scene === PayScene\.ERRAND\) return/.test(paymentService));
check('PaymentService: 并发锁 errand_orders FOR UPDATE', /lockJobPostBeforeOrderMutation[\s\S]*?errand_orders[\s\S]*?FOR UPDATE/.test(paymentService));

console.log('== 6. 钱包 / 提现失败重试 ==');
check('提现校验与扣款（防并发透支 gte）', walletService.includes('WITHDRAW_INVALID') && walletService.includes('BALANCE_NOT_ENOUGH') && walletService.includes('balance: { gte: dec }'));
check('提现失败 FAILED 可重试（不重复扣款）', walletService.includes("status: 'FAILED'") && walletService.includes('retryWithdraw(') && walletService.includes("status: 'SUCCESS'"));
check('接单收入结算幂等键', walletService.includes('errand_income:${params.orderId}') && walletService.includes('idempotencyKey'));
check('打款抽象 mock（prod fail-closed）', transfer.includes('ERRAND_MOCK_TRANSFER_FAIL') && transfer.includes("process.env.NODE_ENV === 'production'") && transfer.includes('90003'));
void addressService;

console.log('== 7. 地址簿 / 跑者入驻 ==');
check('地址簿 CRUD + 默认地址唯一 + 上限', ['list(', 'create(', 'update(', 'remove(', 'setDefault('].every((m) => addressService.includes(m)) && addressService.includes('ERRAND_MAX_ADDRESSES') && addressService.includes('updateMany({ where: { userId, isDefault: true'));
check('地址簿默认地址不可直接取消（至少保留一个默认地址）', addressService.includes('默认地址不可取消') && /dto\.isDefault === false && existing\.isDefault/.test(addressService));
check('跑者入驻：协议版本校验 + 开关 + 文本审核传 openid', runnerService.includes('AGREEMENT_OUTDATED') && runnerService.includes('toggle(') && runnerService.includes('checkText(dto.realName.trim(), user?.openid)'));

console.log('== 8. 路由契约 ==');
const errandRoutes = [
  "@Get('price')", "@Post('price')", "@Get('runner/agreement')", "@Get('runner/me')", "@Post('runner/apply')", "@Put('runner/toggle')",
  "@Get('addresses')", "@Post('addresses')", "@Put('addresses/:id')", "@Put('addresses/:id/default')", "@Delete('addresses/:id')",
  "@Get('wallet')", "@Get('wallet/logs')", "@Post('wallet/withdraw')", "@Post('wallet/withdraw/:logId/retry')",
  "@Get('hall')", "@Get('mine')", "@Get('active-count')",
  "@Post('orders')", "@Get('orders/:id')", "@Post('orders/:id/pay')", "@Post('orders/:id/cancel')", "@Post('orders/:id/take')",
  "@Post('orders/:id/pickup')", "@Post('orders/:id/deliver')", "@Post('orders/:id/confirm')", "@Post('orders/:id/close')", "@Get('orders/:id/contact')",
];
check('errand 用户端路由完整', errandRoutes.every((r) => errandController.includes(r)));
const adminRoutes = [
  "@Get('orders')", "@Get('orders/:id')", "@Post('orders/:id/takedown')", "@Post('orders/:id/close-review')",
  "@Get('runners')", "@Post('runners/:id/review')", "@Get('pricing')", "@Put('pricing')",
];
check('errand 管理端路由完整', adminRoutes.every((r) => errandAdminController.includes(r)));

console.log('== 9. 管理端权限 / 审计 / 通知 / 上传 ==');
check('权限目录新增 errand.manage', adminPermissions.includes("ERRAND_MANAGE: 'errand.manage'") && adminPermissions.includes("name: '跑腿管理'"));
check('管理端控制器挂 AdminGuard + errand.manage', errandAdminController.includes('@UseGuards(AdminGuard)') && errandAdminController.includes('ADMIN_PERMISSIONS.ERRAND_MANAGE'));
check('下架/关单/跑者审核/改价均写管理员审计', ['errand.order.takedown', 'errand.order.close_review', 'errand.runner.review', 'errand.pricing.update'].every((a) => errandAdminService.includes(a) && errandAdminService.includes('this.access.audit(')));
check('通知类型 errand_* 归入 order 分类', notificationService.includes("ERRAND_PAID: 'errand_paid'") && notificationService.includes("ERRAND_COMPLETED: 'errand_completed'") && /order: \[[\s\S]*'errand_completed'/.test(notificationService));
check('上传类型新增 errand', uploadService.includes("'errand'"));
check('管理端订单列表支持类型筛选（ERRAND/HELP）', errandAdminService.includes("if (query.type) where.type = query.type === 'HELP' ? ErrandType.HELP : ErrandType.ERRAND"));
check('.env.example 补齐圈子审核订阅模板占位', envExample.includes('WX_SUBSCRIBE_COMMUNITY_AUDIT_TEMPLATE_ID'));
check('错误码 73xxx 段', constants.includes('ORDER_NOT_FOUND: 73001') && constants.includes('WITHDRAW_LOG_INVALID: 73012'));
check('协议版本与文案', constants.includes('ERRAND_AGREEMENT_VERSION') && constants.includes('校园跑腿代办服务协议'));

console.log('== 10. 单测文件 ==');
check('单测文件存在（计价/订单/钱包/管理端/支付/地址）', [specPricing, specOrder, specWallet, specAdmin, specPayment].every(Boolean) && await exists('apps/server/test/errand/errand-address.spec.ts'));

console.log('== 11. W2 真实微信商家转账（提现打款）==');
const wxModuleFile = await read('apps/server/src/common/wx/wx.module.ts');
check('WxTransferService：新版商家转账 + 旧版批量转账双模式 URL', wxTransfer.includes('/v3/fund-app/mch-transfer/transfer-bills') && wxTransfer.includes('/v3/transfer/batches') && wxTransfer.includes('/v3/fund-app/mch-transfer/transfer-bills/out-bill-no/') && wxTransfer.includes('/v3/transfer/batches/out-batch-no/'));
check('WxTransferService：V3 签名 + 状态映射 + 回调验签解密', wxTransfer.includes('WECHATPAY2-SHA256-RSA2048') && wxTransfer.includes('WAIT_USER_CONFIRM') && wxTransfer.includes('package_info') && wxTransfer.includes('verifyNotify') && wxTransfer.includes('decryptResource'));
check('WxTransferService：env WX_TRANSFER_* 读取与就绪判定', ['WX_TRANSFER_API_MODE', 'WX_TRANSFER_NOTIFY_URL', 'WX_TRANSFER_SCENE_ID', 'WX_TRANSFER_MCH_ID', 'WX_PAY_MCH_ID', 'isReady()'].every((k) => wxTransfer.includes(k)));
check('WxTransferService：注册 WxModule 全局导出', wxModuleFile.includes('WxTransferService'));
check('ErrandTransferService：真实就绪替换恒 false + 查询 + packageInfo', transfer.includes('WxTransferService') && transfer.includes('this.wxTransfer.isReady()') && !transfer.includes('this.realReady = false') && transfer.includes('packageInfo') && transfer.includes('async query(') && transfer.includes('WAIT_USER_CONFIRM'));
check('钱包：结果落库/刷新/回调/定时收敛', walletService.includes('applyTransferResult') && walletService.includes('refreshWithdraw(') && walletService.includes('handleTransferNotify(') && walletService.includes('reconcileProcessingWithdrawals') && walletService.includes('@Cron') && walletService.includes('buildRetryOutNo'));
check('钱包：幂等并发（PROCESSING 条件更新 + 唯一 outBillNo/refId）', walletService.includes("where: { id: log.id, status: 'PROCESSING' }") && walletService.includes('refId: outBillNo') && walletService.includes("where: { id: log.id, userId, status: 'FAILED' }"));
check('转账控制器：回调 @Public + 刷新进度路由', transferController.includes('@Public()') && transferController.includes("@Post('transfer-notify')") && transferController.includes("@Post('withdraw/:logId/refresh')"));
check('.env.example 补齐 WX_TRANSFER_* 与回调落点说明', ['WX_TRANSFER_API_MODE', 'WX_TRANSFER_SCENE_ID', 'WX_TRANSFER_NOTIFY_URL', 'WX_TRANSFER_MCH_ID', 'WX_TRANSFER_API_V3_KEY', '/api/v1/errand/wallet/transfer-notify', 'ERRAND_MOCK_TRANSFER_FAIL'].every((k) => envExample.includes(k)));
check('前端：钱包页支持待确认收款与进度刷新', walletPageTs.includes('requestMerchantTransfer') && walletPageTs.includes('refreshWithdrawErrand') && walletPageTs.includes('needConfirm') && walletPageWxml.includes('bindtap="refreshLog"') && errandServiceFront.includes('refreshWithdrawErrand') && errandServiceFront.includes('/refresh'));
check('单测：errand-transfer.spec 存在', Boolean(specTransfer));

console.log(`\nP22-04 跑腿后端静态 smoke：${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
