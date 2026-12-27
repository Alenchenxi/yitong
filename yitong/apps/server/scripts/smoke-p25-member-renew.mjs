/* eslint-disable no-console */
/**
 * P25 会员连续包月 / 自动续费（委托代扣签约 + 续费扣款 + 失败重试 + 关闭/到期回落 + 退款回滚）静态契约 smoke。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p25-member-renew.mjs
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
const migration = readServer('prisma/migrations/20261227150000_p25_member_renew/migration.sql');
const memberConstants = readServer('src/modules/member/member.constants.ts');
const memberUtil = readServer('src/modules/member/member.util.ts');
const memberService = readServer('src/modules/member/member.service.ts');
const memberController = readServer('src/modules/member/member.controller.ts');
const memberDto = readServer('src/modules/member/member.dto.ts');
const memberModule = readServer('src/modules/member/member.module.ts');
const autoRenewService = readServer('src/modules/member/member-auto-renew.service.ts');
const wxAutoRenew = readServer('src/modules/payment/wx-auto-renew.service.ts');
const paymentModule = readServer('src/modules/payment/payment.module.ts');
const paymentService = readServer('src/modules/payment/payment.service.ts');
const notificationService = readServer('src/modules/notification/notification.service.ts');
const envExample = readServer('.env.example');

const modelBlock = (name) => {
  const m = schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`));
  return m ? m[0] : '';
};
const enumBlock = (name) => {
  const m = schema.match(new RegExp(`enum ${name} \\{([\\s\\S]*?)\\n\\}`));
  return m ? m[1] : '';
};

// ===== 1. Schema / 迁移 =====
assert.match(enumBlock('MemberAutoRenewStatus'), /ACTIVE[\s\S]*?CANCELLED[\s\S]*?EXHAUSTED/, 'MemberAutoRenewStatus 枚举完整');
assert.match(enumBlock('MemberRenewStatus'), /PENDING[\s\S]*?SUCCESS[\s\S]*?FAILED[\s\S]*?CANCELLED[\s\S]*?REFUNDED/, 'MemberRenewStatus 枚举完整');
assert.match(modelBlock('MemberAutoRenewContract'), /userId\s+String\s+@unique[\s\S]*?planCode\s+String[\s\S]*?status\s+MemberAutoRenewStatus[\s\S]*?contractNo\s+String\s+@unique[\s\S]*?nextChargeAt\s+DateTime\?[\s\S]*?retryCount\s+Int[\s\S]*?nextRetryAt\s+DateTime\?/, '签约合同表字段齐全');
assert.match(modelBlock('MemberAutoRenewContract'), /@@map\("member_auto_renew_contracts"\)/, '合同表映射 member_auto_renew_contracts');
assert.match(modelBlock('MemberRenewRecord'), /contractId\s+String[\s\S]*?planCode\s+String[\s\S]*?cycleKey\s+String[\s\S]*?orderId\s+String\?[\s\S]*?amount\s+Decimal[\s\S]*?status\s+MemberRenewStatus[\s\S]*?attempt\s+Int[\s\S]*?nextRetryAt\s+DateTime\?/, '续费记录表字段齐全');
assert.match(modelBlock('MemberRenewRecord'), /@@unique\(\[contractId, cycleKey\]\)/, '续费记录按合同+周期唯一（幂等）');
assert.match(modelBlock('MemberRenewRecord'), /@@map\("member_renew_records"\)/, '续费记录表映射 member_renew_records');
assert.match(modelBlock('PaymentOrder'), /autoRenew\s+Boolean\s+@default\(false\)\s+@map\("auto_renew"\)/, 'PaymentOrder 增加 autoRenew 标记');
assert.match(modelBlock('PaymentOrder'), /renewContractId\s+String\?\s+@map\("renew_contract_id"\)/, 'PaymentOrder 关联续费合同');
assert.match(modelBlock('PaymentOrder'), /renewRecordId\s+String\?\s+@map\("renew_record_id"\)/, 'PaymentOrder 关联续费记录');
assert.match(modelBlock('User'), /vipAutoRenew\s+MemberAutoRenewContract\?/, 'User 关系补齐 vipAutoRenew');
assert.match(modelBlock('User'), /vipRenewRecords\s+MemberRenewRecord\[\]/, 'User 关系补齐 vipRenewRecords');

for (const marker of [
  'CREATE TYPE "MemberAutoRenewStatus" AS ENUM',
  'CREATE TYPE "MemberRenewStatus" AS ENUM',
  'ADD COLUMN "auto_renew" BOOLEAN NOT NULL DEFAULT false',
  'ADD COLUMN "renew_contract_id" TEXT',
  'ADD COLUMN "renew_record_id" TEXT',
  'CREATE TABLE "member_auto_renew_contracts"',
  'CREATE TABLE "member_renew_records"',
  'UNIQUE INDEX "member_auto_renew_contracts_user_id_key"',
  'UNIQUE INDEX "member_auto_renew_contracts_contract_no_key"',
  'UNIQUE INDEX "member_renew_records_contract_id_cycle_key_key"',
  'FOREIGN KEY ("contract_id") REFERENCES "member_auto_renew_contracts"("id") ON DELETE CASCADE',
  'FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE',
  'UPDATE "vip_plans" SET "auto_renew" = true',
]) {
  assert.ok(migration.includes(marker), `迁移 SQL 含：${marker}`);
}
assert.match(migration, /'VIP_MONTH', 'VIP_QUARTER', 'VIP_YEAR'/, '迁移开放月/季/年卡自动续费选项');
assert.doesNotMatch(migration, /SET\s+"price"\s*=/, '迁移不改动现有档位价格');

// ===== 2. 后端接口 / 服务 =====
assert.match(memberConstants, /AUTO_RENEW_PLAN_UNSUPPORTED: 56004[\s\S]*?AUTO_RENEW_CHARGE_FAILED: 56005/, '自动续费错误码 56004/56005');
assert.match(memberConstants, /MEMBER_AUTO_RENEW_RULES[\s\S]*?ADVANCE_HOURS:\s*24[\s\S]*?MAX_ATTEMPTS:\s*3[\s\S]*?RETRY_BACKOFF_HOURS/, '自动续费规则常量（提前 24h/最多 3 次/退避）');
assert.match(memberDto, /export class EnableMemberAutoRenewDto[\s\S]*?planCode!: string/, 'EnableMemberAutoRenewDto');
assert.match(memberDto, /export class DisableMemberAutoRenewDto[\s\S]*?reason\?: string/, 'DisableMemberAutoRenewDto');
assert.match(memberModule, /MemberAutoRenewService/, 'MemberModule 注册 MemberAutoRenewService');
assert.match(memberService, /async getAutoRenew\(uid: string\)[\s\S]*?getStatus\(uid\)/, 'MemberService.getAutoRenew');
assert.match(memberService, /async enableAutoRenew\(uid: string, dto: EnableMemberAutoRenewDto\)/, 'MemberService.enableAutoRenew');
assert.match(memberService, /async disableAutoRenew\(uid: string, dto: DisableMemberAutoRenewDto\)/, 'MemberService.disableAutoRenew');
for (const route of ["@Get('auto-renew')", "@Post('auto-renew/enable')", "@Post('auto-renew/disable')"]) {
  assert.ok(memberController.includes(route), `会员自动续费接口存在：${route}`);
}
assert.match(autoRenewService, /async getStatus\(uid: string\)[\s\S]*?memberAutoRenewContract\.findUnique[\s\S]*?memberRenewRecord\.findMany/, '自动续费状态含合同与续费记录');
assert.match(autoRenewService, /async enable\(uid: string, planCode: string[\s\S]*?signContract\([\s\S]*?memberAutoRenewContract\.create|async enable\(uid: string, planCode: string[\s\S]*?signContract\([\s\S]*?memberAutoRenewContract\.update/, '开启自动续费：签约并写入合同');
assert.match(autoRenewService, /isVipActive\(user, now\)[\s\S]*?nextChargeAt[\s\S]*?processRenewRecord/, '有效会员只签约，非会员立即扣首期');
assert.match(autoRenewService, /async disable\([\s\S]*?terminateContract[\s\S]*?status:\s*MemberAutoRenewStatus\.CANCELLED[\s\S]*?updateMany\([\s\S]*?MemberRenewStatus\.CANCELLED/, '关闭自动续费：解约 + 合同/未完成记录取消');
assert.match(autoRenewService, /@Cron\('10 \* \* \* \*', \{ timeZone: 'Asia\/Shanghai' \}\)[\s\S]*?handleAutoRenewCharges/, '自动续费定时扣款任务');
assert.match(autoRenewService, /chargeDueContracts\([\s\S]*?status:\s*MemberAutoRenewStatus\.ACTIVE[\s\S]*?nextChargeAt:\s*\{ not: null, lte: dueBefore \}[\s\S]*?nextRetryAt:\s*\{ not: null, lte: now \}/, '定时任务只处理 ACTIVE 合同并覆盖到期前窗口/重试');
assert.match(autoRenewService, /cycleKey = `cycle:\$\{contract\.id\}:\$\{formatShanghaiDate/, '周期幂等键按合同+日期生成');
assert.match(autoRenewService, /updateMany\(\{[\s\S]*?where:\s*\{ id: record\.id, status: record\.status, attempt: currentAttempt \}/, '扣款尝试声明式领取（幂等）');
assert.match(autoRenewService, /const finalAttempt = currentAttempt >= maxAttempts[\s\S]*?status:\s*MemberAutoRenewStatus\.EXHAUSTED/, '失败达到上限停止续费 EXHAUSTED');
assert.match(autoRenewService, /nextRetryAt = finalAttempt \? null : new Date\(now\.getTime\(\) \+ backoffHours \* HOUR_MS\)/, '失败退避重试');
assert.match(autoRenewService, /process\.env\.NODE_ENV === 'production' && !this\.wxAutoRenew\.isReady\(\)[\s\S]*?90003/, 'prod 缺委托代扣凭证 fail-closed 90003');
assert.match(autoRenewService, /PaymentOrder|paymentOrder\.create\(\{[\s\S]*?scene:\s*PayScene\.MEMBER_VIP[\s\S]*?autoRenew:\s*true[\s\S]*?renewContractId[\s\S]*?renewRecordId/, '续费扣款清晰记录 PaymentOrder 流水');
assert.match(autoRenewService, /tx\.memberRenewRecord\.update\(\{[\s\S]*?status:\s*MemberRenewStatus\.SUCCESS[\s\S]*?applyMemberVipTx|applyMemberVipTx\(tx[\s\S]*?status:\s*MemberRenewStatus\.SUCCESS/, '续费成功写记录 SUCCESS + 会员履约');
assert.match(autoRenewService, /NotificationType\.MEMBER_RENEWED[\s\S]*?NotificationType\.MEMBER_RENEW_FAILED/, '续费成功/失败通知');
assert.match(autoRenewService, /NotificationType\.MEMBER_AUTO_RENEW_ON[\s\S]*?NotificationType\.MEMBER_AUTO_RENEW_OFF/, '自动续费开启/关闭通知');

// ===== 3. 支付委托代扣抽象 + 退款回滚 =====
assert.match(paymentModule, /providers:\s*\[PaymentService, XpayPropSyncService, WxAutoRenewService\]/, 'PaymentModule 注册 WxAutoRenewService');
assert.match(paymentModule, /exports:\s*\[PaymentService, XpayPropSyncService, WxAutoRenewService\]/, 'PaymentModule 导出 WxAutoRenewService');
assert.match(wxAutoRenew, /WX_AUTO_RENEW_APPID[\s\S]*?WX_AUTO_RENEW_MCH_ID[\s\S]*?WX_PAY_CONTRACT_TEMPLATE_ID[\s\S]*?WX_PAY_CONTRACT_PLAN_ID[\s\S]*?WX_AUTO_RENEW_NOTIFY_URL/, '委托代扣 env 占位键齐全');
assert.match(wxAutoRenew, /isReady\(\): boolean[\s\S]*?this\.ready/, 'WxAutoRenewService.isReady');
assert.match(wxAutoRenew, /async signContract[\s\S]*?!this\.ready[\s\S]*?if \(this\.isProd\(\)\) this\.ensure\(\)[\s\S]*?mock:\s*true/, '签约：dev mock / prod 缺凭证 90003');
assert.match(wxAutoRenew, /async chargeContract[\s\S]*?WX_AUTO_RENEW_MOCK_FAIL === '1'[\s\S]*?success:\s*false[\s\S]*?mock:\s*true/, '扣款：dev mock 可模拟失败');
assert.match(wxAutoRenew, /async terminateContract[\s\S]*?\/v3\/papay\/sign\/contracts\/terminate/, '解约真实代码路径');
assert.match(wxAutoRenew, /\/v3\/papay\/sign\/contracts\/pre-sign/, '预签约真实代码路径');
assert.match(wxAutoRenew, /\/v3\/papay\/transactions/, '委托代扣扣款真实代码路径');
assert.match(memberUtil, /export async function reverseMemberRenewTx[\s\S]*?MemberRenewStatus\.REFUNDED[\s\S]*?renewal_refunded/, '退款回滚 reverseMemberRenewTx');
assert.match(paymentService, /import \{[^}]*reverseMemberRenewTx[^}]*\} from '\.\.\/member\/member\.util'/, 'PaymentService 引入 reverseMemberRenewTx');
assert.match(paymentService, /if \(order\.scene === PayScene\.MEMBER_VIP\) \{[\s\S]*?reverseMemberVipTx[\s\S]*?reverseMemberRenewTx/, '会员订单退款回滚同时回滚续费记录/合同');
assert.match(paymentService, /autoRenew:\s*order\.autoRenew[\s\S]*?renewContractId:\s*order\.renewContractId[\s\S]*?renewRecordId:\s*order\.renewRecordId/, 'toOrderVo 返回自动续费字段');
assert.match(notificationService, /MEMBER_RENEWED: 'member_renewed'[\s\S]*?MEMBER_RENEW_FAILED: 'member_renew_failed'[\s\S]*?MEMBER_AUTO_RENEW_ON: 'member_auto_renew_on'[\s\S]*?MEMBER_AUTO_RENEW_OFF: 'member_auto_renew_off'/, '通知类型补齐续费/自动续费');
assert.match(notificationService, /member_renewed: 'notify'[\s\S]*?member_renew_failed: 'notify'/, 'REALTIME_PUSH_TYPE_MAP 补齐续费类型');
assert.match(notificationService, /'member_renewed',[\s\S]*?'member_renew_failed',[\s\S]*?'member_auto_renew_on',[\s\S]*?'member_auto_renew_off'/, '订单分类包含自动续费通知');

// ===== 4. .env.example =====
for (const key of [
  'WX_AUTO_RENEW_APPID=',
  'WX_AUTO_RENEW_MCH_ID=',
  'WX_PAY_CONTRACT_TEMPLATE_ID=',
  'WX_PAY_CONTRACT_PLAN_ID=',
  'WX_AUTO_RENEW_NOTIFY_URL=',
  'WX_AUTO_RENEW_API_BASE=',
]) {
  assert.ok(envExample.includes(key), `.env.example 含 ${key}`);
}
assert.match(envExample, /开通「委托代扣」产品能力[\s\S]*?签约模板[\s\S]*?签约计划/, '.env.example 说明商户平台委托代扣/模板/签约计划配置');
assert.match(envExample, /production fail-closed 抛 90003/, '.env.example 说明 prod 缺凭证 fail-closed');

// ===== 5. 单测与 smoke =====
assert.ok(existsRepo('apps/server/test/member/member-auto-renew.spec.ts'), '自动续费单测存在');
const autoRenewSpec = readRepo('apps/server/test/member/member-auto-renew.spec.ts');
for (const marker of ['签约', '扣款失败', '重试成功', '停止自动续费', '关闭自动续费', '幂等', '退款', '90003']) {
  assert.ok(autoRenewSpec.includes(marker), `单测覆盖：${marker}`);
}
assert.ok(existsRepo('apps/server/scripts/smoke-p25-member-renew.mjs'), 'smoke-p25-member-renew 存在');

// ===== 6. 前端：services/member + 会员页自动续费开关/提示/关闭/下次续费日/续费记录 =====
const memberServiceTs = readMini('services/member.ts');
for (const fn of ['getMemberAutoRenew', 'enableMemberAutoRenew', 'disableMemberAutoRenew']) {
  assert.match(memberServiceTs, new RegExp(`export function ${fn}`), `services/member 导出 ${fn}`);
}
assert.match(memberServiceTs, /\/member\/auto-renew\/enable[\s\S]*?method: 'POST'/, '前端 POST /member/auto-renew/enable');
assert.match(memberServiceTs, /\/member\/auto-renew\/disable[\s\S]*?method: 'POST'/, '前端 POST /member/auto-renew/disable');

const memberTs = readMini('pages/settings/member/index.ts');
const memberWxml = readMini('pages/settings/member/index.wxml');
const memberWxss = readMini('pages/settings/member/index.wxss');
assert.match(memberTs, /getMemberAutoRenew\(\)/, '会员页拉取自动续费状态');
assert.match(memberTs, /enableMemberAutoRenew\(planCode\)/, '会员页调用开启自动续费');
assert.match(memberTs, /disableMemberAutoRenew\('user_closed'\)/, '会员页调用关闭自动续费');
assert.match(memberTs, /isIos[\s\S]*?getDeviceInfo|isIos[\s\S]*?getSystemInfoSync/, '会员页识别 iOS 平台提示');
assert.match(memberTs, /自动续费服务协议[\s\S]*?委托代扣/, '会员页签约提示文案');
assert.match(memberWxml, /连续包月 · 自动续费/, '会员页自动续费卡片');
assert.match(memberWxml, /bindtap="onToggleAutoRenew"/, '会员页自动续费开关');
assert.match(memberWxml, /bindtap="onCloseAutoRenew"/, '会员页关闭自动续费按钮');
assert.match(memberWxml, /下次续费日：\{\{autoRenewNextDate\}\}/, '会员页展示下次续费日');
assert.match(memberWxml, /autoRenewNotice/, '会员页展示签约提示');
assert.match(memberWxml, /item\.autoRenew[\s\S]*?可自动续费/, '会员页档位标记可自动续费');
assert.match(memberWxml, /wx:for="\{\{autoRenewRecords\}\}"/, '会员页展示续费记录');
assert.match(memberWxml, /立即续费\|立即开通|立即续费/, '会员页保留单次开通/续费按钮');
assert.doesNotMatch(memberWxml, /\.indexOf\(|\.map\(|\.filter\(/, '会员页 WXML 不使用方法调用');
assert.doesNotMatch(memberWxml, /\|\| \[\]/, '会员页 WXML 不使用数组字面量');
assert.match(memberWxss, /\.ar-switch\.ar-switch-on[\s\S]*?var\(--yt-primary/, '自动续费开关使用主题主色 token');
assert.doesNotMatch(memberWxml, /<image[^>]+src="\/?assets\/images\//, '会员页仅使用图标素材，不引入额外插画图片');

console.log('✓ smoke-p25-member-renew 全部静态契约通过');
