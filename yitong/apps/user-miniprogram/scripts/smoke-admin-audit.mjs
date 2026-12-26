import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const serverRoot = resolve(root, '../server');
const readServer = (path) => readFileSync(resolve(serverRoot, path), 'utf8');

// ===== 后端：审计查看 cursor 分页 + 筛选 =====
const controller = readServer('src/modules/admin/admin.controller.ts');
const auditRoute = controller.slice(controller.indexOf("@Get('audit-logs')"));
assert.match(auditRoute, /@Query\('cursor'\)/, '审计接口需接收 cursor');
assert.match(auditRoute, /@Query\('action'\)/, '审计接口需接收 action 筛选');
assert.match(auditRoute, /@Query\('targetType'\)/, '审计接口需接收 targetType 筛选');
assert.match(auditRoute, /@Query\('actorAdminId'\)/, '审计接口需接收 actorAdminId 筛选');
assert.match(auditRoute, /@Query\('keyword'\)/, '审计接口需接收 keyword 筛选');
assert.match(auditRoute, /adminAccess!/, '审计接口需透传管理员访问上下文');

const service = readServer('src/modules/admin/admin.service.ts');
const listAuditBlock = service.slice(
  service.indexOf('async listAuditLogs('),
  service.indexOf('// 搜索候选 User'),
);
assert.match(listAuditBlock, /Math\.min\(100, Math\.max\(1,/, '审计 limit 需钳制在 1-100');
assert.match(listAuditBlock, /if \(!access\.isPlatform\)/, '非平台管理员需受本人记录限制');
assert.match(listAuditBlock, /actorAdminId: access\.adminId/, '非平台管理员强制仅查本人记录');
assert.match(listAuditBlock, /cursor: \{ id: cursor \}, skip: 1/, '审计列表需支持 cursor 分页');
assert.match(listAuditBlock, /nextCursor/, '审计列表需返回 nextCursor');
assert.match(listAuditBlock, /hasMore/, '审计列表需返回 hasMore');
assert.match(listAuditBlock, /contains: keyword, mode: 'insensitive'/, '审计列表需支持关键词模糊筛选');

// ===== 后端：系统设置平台限定 + 审计 =====
assert.match(service, /async getSettings\(access: AdminAccessContext\)[\s\S]*?assertPlatform\(access\)/);
assert.match(service, /async updateSetting\([^)]*access: AdminAccessContext\)[\s\S]*?assertPlatform\(access\)/);
assert.match(service, /accessService\.audit\(access, 'setting\.update', 'app_config', key/);
assert.match(readServer('src/modules/admin/admin.controller.ts'), /this\.admin\.getSettings\(\(req as AuthenticatedRequest\)\.adminAccess!\)/);
assert.match(readServer('src/modules/admin/admin.controller.ts'), /this\.admin\.updateSetting\(key, dto\.value, openid, access\)/);

// 关键写操作补审计
for (const action of [
  'post.takedown',
  'anon_post.takedown',
  'job_post.takedown',
  'post.restore',
  'anon_post.restore',
  'job_post.restore',
  'post.pin',
  'post.feature',
  'job_post.feature',
  'comment.pin',
  'report.resolve',
  'merchant.approve',
  'merchant.reject',
  'ticket.reply',
  'ticket.reopen',
  'pricing.update',
  'boost_plan.update',
  'reward_plan.update',
  'user.ban',
  'user.unban',
  'user.mute',
  'anon_tag.create',
  'anon_tag.update',
  'anon_tag.delete',
  'activity_topic.create',
  'activity_topic.update',
  'activity_topic.delete',
  'topic.create',
  'topic.update',
  'topic.delete',
]) {
  assert.ok(service.includes(`'${action}'`), `缺少管理写操作审计动作：${action}`);
}
assert.match(service, /report_reasons\.update/, '既有举报原因审计保持不变');

// ===== 前端：service =====
const adminService = read('services/admin.ts');
assert.match(adminService, /export interface AdminAuditLogVo/);
assert.match(adminService, /export interface AdminAuditLogsPageVo[\s\S]*?nextCursor[\s\S]*?hasMore/);
assert.match(adminService, /export function getAuditLogsAdmin/);
assert.match(adminService, /\/admin\/audit-logs/);
assert.match(adminService, /cursor=\$\{encodeURIComponent/);

// ===== 前端：users panel 审计 sub-tab =====
const usersPanel = read('components/admin-panels/users/index.ts');
assert.match(usersPanel, /audit: '审计'/);
assert.match(usersPanel, /sub === 'audit' && can\('audit\.view'\)/);
assert.match(usersPanel, /getAuditLogsAdmin\(\{ limit: 20 \}\)/);
assert.match(usersPanel, /async loadMoreAudit\(\)/);
assert.match(usersPanel, /auditDenied/);
assert.match(usersPanel, /getAuditLogsAdmin\(\{[\s\S]*?cursor:/);
assert.match(usersPanel, /auditHasMore/);
assert.match(usersPanel, /auditNextCursor/);

const usersWxml = read('components/admin-panels/users/index.wxml');
assert.match(usersWxml, /wx:if="\{\{sub === 'audit'\}\}"/, '缺少审计 sub-tab 模板块');
assert.match(usersWxml, /无权限查看操作记录/, '缺少审计无权提示');
assert.match(usersWxml, /暂无操作记录/, '缺少审计空态');
assert.match(usersWxml, /操作人：/, '审计列表需展示操作人');
assert.match(usersWxml, /对象：/, '审计列表需展示对象');
assert.match(usersWxml, /摘要：/, '审计列表需展示摘要');
assert.match(usersWxml, /fmt\.dateTime\(item\.createdAt\)/, '审计列表需展示时间');
assert.match(usersWxml, /adm-audit-footer/, '缺少加载更多/到底提示');
const auditBlock = usersWxml.slice(usersWxml.indexOf("sub === 'audit'"), usersWxml.indexOf('<!-- 添加管理员弹窗 -->'));
assert.doesNotMatch(auditBlock, /\.(indexOf|map|filter|join)\(/, '审计 WXML 不得使用方法调用');
assert.doesNotMatch(auditBlock, /\|\|\s*\[\]/, '审计 WXML 不得使用数组字面量');

// 审计样式必须使用主题变量，兼容暗色主题
const usersWxss = read('components/admin-panels/users/index.wxss');
assert.match(usersWxss, /\.adm-audit-action[\s\S]*?var\(--yt-text-main\)/);
assert.match(usersWxss, /\.adm-audit-time[\s\S]*?var\(--yt-text-sub\)/);

// ===== 前端：shell 可见性 + ops 设置平台限定 =====
const adminPage = read('pages/admin/index.ts');
const visibleTabsBlock = adminPage.slice(adminPage.indexOf('function visibleTabs'));
assert.match(visibleTabsBlock, /'audit\.view'/, 'users tab 可见性需包含 audit.view');

const opsPanel = read('components/admin-panels/ops/index.ts');
assert.match(opsPanel, /if \(sub === 'settings'\) return access\.isPlatform && can\('operations\.global'\)/);
assert.match(opsPanel, /settingsDenied/);
const opsWxml = read('components/admin-panels/ops/index.wxml');
assert.match(opsWxml, /仅平台管理员可访问系统设置/);
assert.ok(!opsWxml.includes("sub === 'settings'") || opsWxml.indexOf('settingsDenied') > opsWxml.indexOf("sub === 'settings'"));

console.log('admin audit smoke: ok');
