/* eslint-disable no-console */
/**
 * P24-08 订阅消息 4 组模板映射 + communityAudit 授权入口 静态契约 smoke。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p24-08-subscribe-groups.mjs
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const miniRoot = path.resolve(here, '../../user-miniprogram');

const read = (root, rel) => readFile(path.join(root, rel), 'utf8');

const [wxService, envExample] = await Promise.all([
  read(serverRoot, 'src/common/wx/wx-subscribe-message.service.ts'),
  read(serverRoot, '.env.example'),
]);
const [communityService, mineTs, mineWxml, mineWxss] = await Promise.all([
  read(miniRoot, 'services/community.ts'),
  read(miniRoot, 'pages/community/mine/index.ts'),
  read(miniRoot, 'pages/community/mine/index.wxml'),
  read(miniRoot, 'pages/community/mine/index.wxss'),
]);

// ===== 1. 后端 4 组映射 =====
assert.match(wxService, /SUBSCRIBE_TEMPLATE_GROUPS[\s\S]*?name: '认证'[\s\S]*?name: '推送'[\s\S]*?name: '交付'[\s\S]*?name: '通用'/, '4 组模板名称必须为 认证/推送/交付/通用');
assert.match(wxService, /key: 'auth'[\s\S]*?key: 'push'[\s\S]*?key: 'delivery'[\s\S]*?key: 'general'/, '4 组 key 必须齐全');

const scenarioKeys = ['communityAudit', 'activityRemind', 'jobApply', 'jobStatus', 'searchSubscription'];
for (const key of scenarioKeys) {
  assert.match(wxService, new RegExp(`${key}: \\{[\\s\\S]*?key: '${key}'[\\s\\S]*?group: '(auth|push|delivery|general)'`), `场景 ${key} 必须映射到 4 组之一`);
}
assert.match(
  wxService,
  /communityAudit: \{[\s\S]*?group: 'auth'[\s\S]*?envKey: 'WX_SUBSCRIBE_COMMUNITY_AUDIT_TEMPLATE_ID'[\s\S]*?templateName: '圈子审核结果通知'[\s\S]*?fields: 'thing1=圈子\/事项、thing2=审核结果、thing3=说明、time5=审核时间'/,
  'communityAudit 必须归认证组并保留现有 env 键与字段约定',
);
assert.match(
  wxService,
  /SUBSCRIBE_TEMPLATE_ORDER[\s\S]*?'jobApply'[\s\S]*?'jobStatus'[\s\S]*?'activityRemind'[\s\S]*?'searchSubscription'[\s\S]*?'communityAudit'/,
  'tmplIds 顺序常量必须包含 5 个场景（含 communityAudit）',
);
assert.match(wxService, /private buildTmplIds\(configured: Record<SubscribeTemplateScenarioKey, string \| null>\): string\[\]/, 'tmplIds 统一经 buildTmplIds 组装');
assert.match(wxService, /private buildTmplIds[\s\S]*?\.filter\(\(id\): id is string => !!id\)/, 'tmplIds 必须过滤空值');
assert.equal((wxService.match(/tmplIds: this\.buildTmplIds\(/g) ?? []).length >= 2, true, 'getTemplates 与 getEffectiveTemplates 都必须包含 communityAudit 到 tmplIds');
assert.match(wxService, /communityAudit: templates\.communityAudit/, 'getEffectiveTemplates 覆盖 search 时必须保留 communityAudit');

// ===== 2. communityAudit 发送侧字段与跳转 =====
assert.match(wxService, /type === 'community_approved' \|\| type === 'community_rejected'\) return templates\.communityAudit/, 'community_approved/rejected 必须路由到 communityAudit 模板');
assert.match(wxService, /thing1: \{ value: truncate\(payload\.title, 20\) \}, \/\/ 圈子\/事项/, 'communityAudit thing1=圈子/事项');
assert.match(wxService, /thing2: \{ value: payload\.type === 'community_approved' \? '已通过' : '未通过' \}, \/\/ 审核结果/, 'communityAudit thing2=审核结果');
assert.match(wxService, /thing3: \{ value: truncate\(payload\.content \|\| payload\.title, 20\) \}, \/\/ 说明/, 'communityAudit thing3=说明');
assert.match(wxService, /time5: \{ value: time \}, \/\/ 审核时间/, 'communityAudit time5=审核时间');
assert.match(wxService, /payload\.type === 'community_rejected' \? 'rejected' : 'joined'/, 'communityAudit 落地页按通过/拒绝切 tab');

// ===== 3. .env.example 分组与占位 =====
assert.match(envExample, /【认证组】/, '.env.example 需含认证组分组说明');
assert.match(envExample, /【推送组】/, '.env.example 需含推送组分组说明');
assert.match(envExample, /【交付组】/, '.env.example 需含交付组分组说明');
assert.match(envExample, /【通用组】/, '.env.example 需含通用组分组说明');
for (const key of [
  'WX_SUBSCRIBE_COMMUNITY_AUDIT_TEMPLATE_ID=',
  'WX_SUBSCRIBE_ACTIVITY_REMIND_TEMPLATE_ID=',
  'WX_SUBSCRIBE_JOB_APPLY_TEMPLATE_ID=',
  'WX_SUBSCRIBE_JOB_STATUS_TEMPLATE_ID=',
  'WX_SUBSCRIBE_SEARCH_TEMPLATE_ID=',
]) {
  assert.ok(envExample.includes(key), `.env.example 缺少占位 ${key}`);
}
assert.ok(envExample.includes('thing1=圈子/事项、thing2=审核结果、thing3=说明、time5=审核时间'), '.env.example communityAudit 字段注释需对齐');
assert.ok(envExample.includes('# WX_SUBSCRIBE_PAYMENT_TEMPLATE_ID='), '.env.example 保留通用组支付模板预留占位');

// ===== 4. 前端 community 授权入口 =====
assert.match(communityService, /export async function getCommunityAuditTemplateId/, 'services/community 需导出 getCommunityAuditTemplateId');
assert.match(communityService, /export async function requestCommunityAuditSubscribe/, 'services/community 需导出 requestCommunityAuditSubscribe');
assert.match(communityService, /url: '\/notifications\/subscribe-templates', silent: true/, '模板 ID 从后端订阅模板配置读取并静默降级');
assert.match(communityService, /communityAudit\?: string \| null/, '读取后端 communityAudit 字段');
assert.match(communityService, /function requestCommunityAuditSubscribe[\s\S]*?!wx\.requestSubscribeMessage\) return false/, '低版本不支持时静默返回 false');
assert.match(communityService, /wx\.requestSubscribeMessage\(\{[\s\S]*?tmplIds: \[tmplId\][\s\S]*?fail: \(\) => resolve\(false\)/, 'requestSubscribeMessage 使用 communityAudit 单模板并拒绝静默降级');
assert.match(communityService, /function requestCommunityAuditSubscribe[\s\S]*?try \{[\s\S]*?catch \{[\s\S]*?resolve\(false\)/, '请求异常静默降级不抛出');

assert.match(mineTs, /requestCommunityAuditSubscribe/, '我的圈子页必须接入 requestCommunityAuditSubscribe');
assert.match(mineTs, /onResubmit[\s\S]*?requestCommunityAuditSubscribe\(\)\.catch\(\(\) => false\)[\s\S]*?resubmitCommunity\(id\)/, '重新提交审核前申请审核结果订阅授权且不阻断提交');
assert.match(mineTs, /async onSubscribeAudit\(\)[\s\S]*?requestCommunityAuditSubscribe\(\)/, '待审核页需提供主动订阅入口');
assert.match(mineWxml, /bindtap="onSubscribeAudit"/, 'wxml 需绑定订阅提醒入口');
assert.ok(mineWxml.includes('开启审核结果提醒'), '待审核提示文案需说明审核结果提醒');

// WXML 表达式零方法调用/零数组对象字面量（WXS 模块函数调用 fmt.dateTime 属允许项）
const wxsModules = [...mineWxml.matchAll(/<wxs[^>]*module="([^"]+)"/g)].map((m) => m[1]);
for (const match of mineWxml.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
  let expr = match[1];
  for (const mod of wxsModules) {
    expr = expr.replace(new RegExp(`\\b${mod}\\.[A-Za-z_$][\\w$]*\\s*\\(`, 'g'), '');
  }
  assert.doesNotMatch(expr, /[A-Za-z_$][\w$]*\s*\(/, `community/mine WXML 表达式不得调用方法：{{${match[1]}}}`);
  assert.doesNotMatch(expr, /\[\s*\]/, `community/mine WXML 表达式不得使用数组字面量：{{${match[1]}}}`);
  assert.doesNotMatch(expr, /\{[^}]*:/, `community/mine WXML 表达式不得使用对象字面量：{{${match[1]}}}`);
}
assert.match(mineWxss, /\.sub-banner\s*\{/, '待审核订阅提醒条需有样式');

console.log('P24-08 订阅消息 4 组映射与 communityAudit 授权入口 smoke 通过');
