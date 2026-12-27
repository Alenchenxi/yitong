/* eslint-disable no-console */
/**
 * P28 虚拟支付档位管理端配置 + XPAY 道具自动同步 静态契约 smoke。
 * 覆盖：schema/迁移字段、XpayPropSync 四表扩展、PaymentService 道具守卫与旧价 PENDING 处理、
 *       管理端 bottle-packages / vip-plans 路由与权限、DTO/Service/seed、管理端前端 ops 子 tab、
 *       前台充值/会员页实时拉取（onShow，无硬编码价格）。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p28-virtual-pay-admin.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const miniRoot = path.resolve(here, '../../user-miniprogram');
const readServer = (rel) => readFileSync(path.join(serverRoot, rel), 'utf8');
const readMini = (rel) => readFileSync(path.join(miniRoot, rel), 'utf8');

let checks = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  checks += 1;
};
const modelBlock = (schema, name) => {
  const start = schema.indexOf(`model ${name} {`);
  assert.ok(start >= 0, `schema 缺少 model ${name}`);
  return schema.slice(start, schema.indexOf('}', start));
};
function assertBalancedWxml(name, src) {
  const noComments = src.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(noComments)) !== null) {
    const [, closing, tag, , selfClose] = m;
    if (selfClose === '/') continue;
    if (closing === '/') {
      const top = stack.pop();
      assert.equal(top, tag, `${name} WXML 标签不平衡`);
    } else {
      stack.push(tag);
    }
  }
  assert.deepEqual(stack, [], `${name} WXML 标签未闭合`);
}

// ===== 1. schema / migration =====
const schema = readServer('prisma/schema.prisma');
for (const model of ['BottleRechargePackage', 'VipPlan']) {
  const block = modelBlock(schema, model);
  for (const field of [
    /xpayProductId\s+String\?/,
    /xpayPropStatus\s+String\?\s+@map\("xpay_prop_status"\)/,
    /xpaySyncStep\s+String\?\s+@map\("xpay_sync_step"\)/,
    /xpaySyncStartedAt\s+DateTime\?\s+@map\("xpay_sync_started_at"\)/,
    /xpayPublishedAt\s+DateTime\?\s+@map\("xpay_published_at"\)/,
    /xpaySyncError\s+String\?\s+@map\("xpay_sync_error"\)/,
  ]) {
    ok(field.test(block), `${model} 缺少 XPAY 同步字段 ${field}`);
  }
}

const migrationRel = 'prisma/migrations/20261227180000_p28_virtual_pay_admin/migration.sql';
ok(existsSync(path.join(serverRoot, migrationRel)), 'P28 迁移文件存在');
const migration = readServer(migrationRel);
for (const table of ['bottle_recharge_packages', 'vip_plans']) {
  ok(
    new RegExp(`ALTER TABLE "${table}" ADD COLUMN "xpay_prop_status" TEXT[\\s\\S]*?"xpay_sync_error" TEXT`).test(migration),
    `迁移补齐 ${table} XPAY 同步字段`,
  );
}
for (const col of ['xpay_prop_status', 'xpay_sync_step', 'xpay_sync_started_at', 'xpay_published_at', 'xpay_sync_error']) {
  ok(migration.includes(`"${col}"`), `迁移包含列 ${col}`);
}

// ===== 2. XpayPropSyncService 四表扩展 =====
const xpaySvc = readServer('src/modules/payment/xpay-prop-sync.service.ts');
ok(/export function bottlePropIdFor\(code: string, priceFen: number\): string/.test(xpaySvc), '导出 bottlePropIdFor');
ok(/export function vipPropIdFor\(code: string, priceFen: number\): string/.test(xpaySvc), '导出 vipPropIdFor');
ok(xpaySvc.includes("encodePropId('bp'") && xpaySvc.includes("encodePropId('vp'"), 'bp_/vp_ 前缀与超长摘要截断');
ok(xpaySvc.includes('XPAY_PROP_ID_MAX_LEN = 20'), '道具 ID 上限 20');
ok(/private bottleRow\(pkg: BottleRechargePackage\): PropSyncRow/.test(xpaySvc), 'bottleRow 复用 PropSyncRow');
ok(/private vipRow\(plan: VipPlan\): PropSyncRow/.test(xpaySvc), 'vipRow 复用 PropSyncRow');
ok(xpaySvc.includes('WX_XPAY_VIP_PROP_IMAGE_URL'), '会员档位独立图片 env');
ok(/private vipItemUrl\(\)[\s\S]*?WX_XPAY_VIP_PROP_IMAGE_URL[\s\S]*?WX_XPAY_PROP_IMAGE_URL/.test(xpaySvc), 'VIP 图缺失回落 WX_XPAY_PROP_IMAGE_URL');
ok(xpaySvc.includes('assertBottlePropReadyOrThrow(pkg: BottleRechargePackage)'), 'assertBottlePropReadyOrThrow');
ok(xpaySvc.includes('assertVipPropReadyOrThrow(plan: VipPlan)'), 'assertVipPropReadyOrThrow');
ok(xpaySvc.includes('beginSyncBottlePackage(pkg: BottleRechargePackage)'), 'beginSyncBottlePackage');
ok(xpaySvc.includes('beginSyncVipPlan(plan: VipPlan)'), 'beginSyncVipPlan');
ok(
  /onModuleInit[\s\S]*?bottleRechargePackage\.findMany\(\)[\s\S]*?vipPlan\.findMany\(\)/.test(xpaySvc),
  '启动自愈覆盖四张表',
);
ok(
  /syncTick[\s\S]*?bottleRechargePackage\.findMany\(\{ where: \{ xpayPropStatus: 'SYNCING' \} \}\)[\s\S]*?vipPlan\.findMany\(\{ where: \{ xpayPropStatus: 'SYNCING' \} \}\)/.test(xpaySvc),
  'cron 轮询覆盖四张表',
);

// ===== 3. PaymentService 道具守卫 + 旧价 PENDING 处理 =====
const paymentSvc = readServer('src/modules/payment/payment.service.ts');
ok(
  /createBottleRechargeOrder[\s\S]*?this\.wxXPay\.isReady\(\) \? this\.xpayPropSync\.assertBottlePropReadyOrThrow\(pkg\) : ''/.test(paymentSvc),
  '充值套餐真实 XPAY 下单前道具守卫',
);
ok(
  /createMemberVipOrder[\s\S]*?this\.wxXPay\.isReady\(\) \? this\.xpayPropSync\.assertVipPropReadyOrThrow\(plan\) : ''/.test(paymentSvc),
  '会员档位真实 XPAY 下单前道具守卫',
);
ok(!paymentSvc.includes('bottle_${pkg.code.toLowerCase()}'), '移除 bottle_ 假道具回落');
ok(!paymentSvc.includes('member_${plan.code.toLowerCase()}'), '移除 member_ 假道具回落');
const bottleOrderBlock = paymentSvc.slice(
  paymentSvc.indexOf('async createBottleRechargeOrder'),
  paymentSvc.indexOf('// ===== P24-06 会员开通'),
);
const vipOrderBlock = paymentSvc.slice(
  paymentSvc.indexOf('async createMemberVipOrder'),
  paymentSvc.indexOf('// ===== 帖子赞赏'),
);
for (const [name, block] of [['BOTTLE_RECHARGE', bottleOrderBlock], ['MEMBER_VIP', vipOrderBlock]]) {
  ok(/status: PayStatus\.PENDING,\s*amount: \{ not:/.test(block), `${name} 关闭旧价 PENDING 单（amount not 当前价）`);
  ok(/data: \{ status: PayStatus\.CLOSED \}/.test(block), `${name} 旧价 PENDING 单置 CLOSED`);
  ok(/amount: (?:pkg|plan)\.price,\s*status: PayStatus\.PENDING/.test(block), `${name} pendingWhere 带当前档位价`);
}

// ===== 4. Admin 后端 =====
const adminCtl = readServer('src/modules/admin/admin.controller.ts');
for (const [pattern, label] of [
  [/@Get\('bottle-packages'\)\s*@RequireAdminPermission\(ADMIN_PERMISSIONS\.GLOBAL_OPERATIONS\)/, 'GET /admin/bottle-packages 鉴权'],
  [/@Put\('bottle-packages\/:code'\)\s*@RequireAdminPermission\(ADMIN_PERMISSIONS\.GLOBAL_OPERATIONS\)/, 'PUT /admin/bottle-packages/:code 鉴权'],
  [/@Get\('vip-plans'\)\s*@RequireAdminPermission\(ADMIN_PERMISSIONS\.GLOBAL_OPERATIONS\)/, 'GET /admin/vip-plans 鉴权'],
  [/@Put\('vip-plans\/:code'\)\s*@RequireAdminPermission\(ADMIN_PERMISSIONS\.GLOBAL_OPERATIONS\)/, 'PUT /admin/vip-plans/:code 鉴权'],
]) {
  ok(pattern.test(adminCtl), `admin 路由：${label}`);
}
ok(existsSync(path.join(serverRoot, 'src/modules/admin/dto/update-bottle-package.dto.ts')), 'UpdateBottlePackageDto 存在');
ok(existsSync(path.join(serverRoot, 'src/modules/admin/dto/update-vip-plan.dto.ts')), 'UpdateVipPlanDto 存在');
const bottleDto = readServer('src/modules/admin/dto/update-bottle-package.dto.ts');
const vipDto = readServer('src/modules/admin/dto/update-vip-plan.dto.ts');
ok(/price!: number/.test(bottleDto) && /@Min\(0\.01\)/.test(bottleDto) && /@IsInt\(\)/.test(bottleDto), 'Bottle DTO price 必填>0 + 整数校验');
ok(/price!: number/.test(vipDto) && /@Min\(0\.01\)/.test(vipDto) && /days\?: number/.test(vipDto), 'Vip DTO price 必填>0 + days 可选');
ok(/@Min\(1\)/.test(vipDto), 'Vip DTO days>0');

const adminSvc = readServer('src/modules/admin/admin.service.ts');
ok(/async getBottlePackages\(\)/.test(adminSvc) && /async updateBottlePackage\(/.test(adminSvc), 'AdminService 充值套餐方法');
ok(/async getVipPlans\(\)/.test(adminSvc) && /async updateVipPlan\(/.test(adminSvc), 'AdminService 会员档位方法');
ok(adminSvc.includes("beginSyncBottlePackage(saved)") && adminSvc.includes("beginSyncVipPlan(saved)"), '改价触发道具同步');
ok(adminSvc.includes("'bottle_package.update'") && adminSvc.includes("'vip_plan.update'"), '更新写审计');
ok(adminSvc.includes('0.01 元步进'), '价格 0.01 步进校验');
ok(
  /bottlePackageVo[\s\S]*?xpayProductId[\s\S]*?xpayPropStatus[\s\S]*?xpaySyncStep[\s\S]*?xpaySyncError[\s\S]*?xpayPublishedAt/.test(adminSvc),
  '列表返回 xpay 同步字段',
);

const seed = readServer('prisma/seed.ts');
ok(seed.includes('DEFAULT_BOTTLE_PACKAGES') && seed.includes('bottleRechargePackage.create'), 'seed ensure 充值套餐');
ok(seed.includes('DEFAULT_VIP_PLANS') && seed.includes('vipPlan.create'), 'seed ensure 会员档位');
ok(seed.includes("code: 'BEAN_6'") && seed.includes("code: 'VIP_MONTH'"), 'seed 默认档位 code');

// ===== 5. 管理端前端 ops panel =====
const adminApi = readMini('services/admin.ts');
ok(/export function getBottlePackagesAdmin\(\)[\s\S]*?url: '\/admin\/bottle-packages'/.test(adminApi), 'service getBottlePackagesAdmin');
ok(/export function updateBottlePackageAdmin\(code: string, data: UpdateBottlePackagePayload\)[\s\S]*?url: `\/admin\/bottle-packages\/\$\{code\}`, method: 'PUT'/.test(adminApi), 'service updateBottlePackageAdmin');
ok(/export function getVipPlansAdmin\(\)[\s\S]*?url: '\/admin\/vip-plans'/.test(adminApi), 'service getVipPlansAdmin');
ok(/export function updateVipPlanAdmin\(code: string, data: UpdateVipPlanPayload\)[\s\S]*?url: `\/admin\/vip-plans\/\$\{code\}`, method: 'PUT'/.test(adminApi), 'service updateVipPlanAdmin');

const opsTs = readMini('components/admin-panels/ops/index.ts');
ok(/\|\s*'bottle'[\s\S]*?\|\s*'vip'/.test(opsTs), 'Sub 类型新增 bottle/vip');
ok(/bottle: '充值套餐'/.test(opsTs) && /vip: '会员档位'/.test(opsTs), 'SUB_LABELS 新增标签');
ok(/sub === 'bottle'[\s\S]*?getBottlePackagesAdmin\(\)/.test(opsTs), 'load bottle 拉取列表');
ok(/sub === 'vip'[\s\S]*?getVipPlansAdmin\(\)/.test(opsTs), 'load vip 拉取列表');
ok(opsTs.includes('startEditBottle(') && opsTs.includes('saveBottlePackage('), '充值套餐编辑/保存方法');
ok(opsTs.includes('startEditVip(') && opsTs.includes('saveVipPlan('), '会员档位编辑/保存方法');
ok(opsTs.includes('refreshBottlePackages(') && opsTs.includes('refreshVipPlans('), '手动刷新同步状态方法');
ok(opsTs.includes('已触发新道具同步，约15分钟后生效'), '改价同步提示文案');
for (const text of ['同步中', '已生效', '失败', '未同步']) {
  ok(opsTs.includes(`'${text}'`), `状态文案：${text}`);
}
ok(/updateBottlePackageAdmin\(code, \{[\s\S]*?price,/.test(opsTs), '保存调用 updateBottlePackageAdmin(price 必填)');
ok(/updateVipPlanAdmin\(code, \{[\s\S]*?price,/.test(opsTs), '保存调用 updateVipPlanAdmin(price 必填)');
ok(/savingBottle: true/.test(opsTs) && /savingVip: true/.test(opsTs), '保存中禁用标记');

const opsWxml = readMini('components/admin-panels/ops/index.wxml');
assertBalancedWxml('ops/index.wxml', opsWxml);
ok(!/\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(opsWxml) && !opsWxml.includes('|| []') && !opsWxml.includes('|| {}'), 'ops WXML 无方法调用/字面量');
for (const sub of ['bottle', 'vip']) {
  ok(opsWxml.includes(`sub === '${sub}'`), `WXML 子 tab 模板块：${sub}`);
}
const bottleBlock = opsWxml.slice(opsWxml.indexOf("sub === 'bottle'"), opsWxml.indexOf("sub === 'vip'"));
ok(bottleBlock.includes('bindtap="saveBottlePackage"') && bottleBlock.includes('bindtap="startEditBottle"'), '充值套餐 WXML 交互绑定');
ok(bottleBlock.includes('bindtap="refreshBottlePackages"'), '充值套餐刷新按钮');
for (const field of ['bfName', 'bfPrice', 'bfBeans', 'bfTempBeans', 'bfFlyCards', 'bfVipDays', 'bfBonusBeans', 'bfSortOrder', 'bfEnabled']) {
  ok(bottleBlock.includes(`{{${field}}}`), `充值套餐表单字段：${field}`);
}
ok(bottleBlock.includes('item.xpayStatusText') && bottleBlock.includes('item.xpaySyncError'), '充值套餐展示同步状态/失败原因');
const vipBlock = opsWxml.slice(opsWxml.indexOf("sub === 'vip'"), opsWxml.indexOf("sub === 'banner'"));
ok(vipBlock.includes('bindtap="saveVipPlan"') && vipBlock.includes('bindtap="startEditVip"'), '会员档位 WXML 交互绑定');
ok(vipBlock.includes('bindtap="refreshVipPlans"'), '会员档位刷新按钮');
for (const field of ['vfName', 'vfDays', 'vfPrice', 'vfBonusBeans', 'vfTag', 'vfDescription', 'vfSortOrder', 'vfAutoRenew', 'vfEnabled']) {
  ok(vipBlock.includes(`{{${field}}}`), `会员档位表单字段：${field}`);
}
ok(vipBlock.includes('item.xpayStatusText') && vipBlock.includes('item.xpaySyncError'), '会员档位展示同步状态/失败原因');

// ===== 6. 前台实时拉取（无硬编码价格） =====
const bottlePage = readMini('pages/bottle/account/index.ts');
ok(/async onShow\(\)[\s\S]*?await this\.loadAccount\(\)/.test(bottlePage), '充值页 onShow 重新拉取');
ok(bottlePage.includes('getBottleAccount()'), '充值页走 API 拉取套餐');
const memberPage = readMini('pages/settings/member/index.ts');
ok(/onShow\(\)[\s\S]*?void this\.loadAll\(\)/.test(memberPage), '会员页 onShow 重新拉取');
ok(memberPage.includes('getMemberPlans()'), '会员页走 API 拉取档位');
for (const [name, src] of [['bottle/account', bottlePage], ['settings/member', memberPage]]) {
  ok(!/price\s*:\s*['"]?¥?\d+(?:\.\d+)?/.test(src), `${name} 无硬编码价格`);
}

console.log(`smoke-p28-virtual-pay-admin: ok (${checks} checks)`);
