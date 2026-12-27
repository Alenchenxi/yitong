/* eslint-disable no-console */
/**
 * P27 后端静态契约 smoke（记录问题闭环）：攒局多条补充 / 帖子踩 / 商家与岗位扩展 / 报名手机号授权 /
 * 学生证件认证 / 秋波撤回计数 / 评论赞赏通知锚点 / 通知举报管理端识别。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p27-backend.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const read = (rel) => readFileSync(path.join(serverRoot, rel), 'utf8');

let checks = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  checks += 1;
};

// ===== 1. schema / migration =====
const schema = read('prisma/schema.prisma');
for (const model of ['PartySupplement', 'PostHate', 'StudentCredential']) {
  ok(new RegExp(`model ${model} \\{`).test(schema), `schema 含 ${model}`);
}
ok(/model PartySupplement[\s\S]*?@@map\("party_supplements"\)/.test(schema), 'party_supplements 表名/索引');
ok(/model PostHate[\s\S]*?@@unique\(\[postId, userId\]\)/.test(schema), 'PostHate postId+userId 唯一');
ok(/\bhateCount\s+Int\s+@default\(0\) @map\("hate_count"\)/.test(schema), 'Post.hateCount 冗余计数');
ok(/logo\s+String\?/.test(schema) && /companyType\s+String\?/.test(schema) && /companySize\s+String\?/.test(schema) && /industry\s+String\?/.test(schema), 'Merchant 扩展字段');
ok(/phoneAuth\s+Boolean\s+@default\(false\) @map\("phone_auth"\)/.test(schema), 'JobApplication.phoneAuth');
ok(/studentVerified\s+Boolean\s+@default\(false\) @map\("student_verified"\)/.test(schema), 'User.studentVerified');
ok(/enum CredentialStatus \{\s*PENDING\s+APPROVED\s+REJECTED\s*\}/.test(schema), 'CredentialStatus 枚举');
ok(/deletedAt\s+DateTime\?\s+@map\("deleted_at"\)/.test(schema.slice(schema.indexOf('model Notification {'))), 'Notification.deletedAt');

const migrationRel = 'prisma/migrations/20261227170000_p27_closures/migration.sql';
ok(existsSync(path.join(serverRoot, migrationRel)), 'P27 迁移文件存在');
const migration = read(migrationRel);
for (const marker of [
  'CREATE TYPE "CredentialStatus"',
  'CREATE TABLE "party_supplements"',
  'CREATE TABLE "post_hates"',
  'CREATE TABLE "student_credentials"',
  'ADD COLUMN "hate_count"',
  'ADD COLUMN "phone_auth"',
  'ADD COLUMN "student_verified"',
  'ADD COLUMN "deleted_at"',
  'ADD COLUMN "logo"',
]) {
  ok(migration.includes(marker), `迁移含 ${marker}`);
}

// ===== 2. 攒局多条补充 =====
const partyCtl = read('src/modules/party/party.controller.ts');
const partySvc = read('src/modules/party/party.service.ts');
const partyTypes = read('src/modules/party/types.ts');
ok(partyCtl.includes("@Post(':id/supplements')"), 'PATCH: POST /parties/:id/supplements');
ok(partyCtl.includes("@Put(':id/supplements/:supplementId')"), 'PATCH: PUT /parties/:id/supplements/:supplementId');
ok(partyCtl.includes("@Delete(':id/supplements/:supplementId')"), 'PATCH: DELETE /parties/:id/supplements/:supplementId');
ok(/async createSupplement[\s\S]*?checkText\(content, user\.openid\)/.test(partySvc), '补充文案 checkText 传 openid');
ok(partySvc.includes("type: PARTY_NOTIFY.SUPPLEMENT"), '补充发布通知成员');
ok(partyTypes.includes('supplements: PartySupplementVo[]'), 'PartyDetailVo 含 supplements');
ok(partySvc.includes('supplements: (party.supplements ?? []).map'), '详情映射 supplements 且保留 content 兼容');

// ===== 3. 帖子踩 / 社团流水 =====
const confessionCtl = read('src/modules/confession/confession.controller.ts');
const confessionSvc = read('src/modules/confession/confession.service.ts');
const confessionTypes = read('src/modules/confession/types.ts');
const societySvc = read('src/modules/society/society.service.ts');
const societyTypes = read('src/modules/society/types.ts');
ok(confessionCtl.includes("@Post('posts/:id/hate')"), 'POST /posts/:id/hate');
ok(confessionSvc.includes('async toggleHate('), 'toggleHate 服务方法');
ok(/toggleHate[\s\S]*?status: PostStatus\.APPROVED[\s\S]*?deletedAt: null/.test(confessionSvc), '踩校验可见性/软删/审核');
ok(confessionTypes.includes('hateCount: number') && confessionTypes.includes('hated: boolean'), 'PostVo 含 hateCount/hated');
ok(societyTypes.includes('hateCount: number') && societyTypes.includes('hated: boolean'), '社团流水 VO 含 hateCount/hated');
ok(societySvc.includes('this.prisma.postHate?.findMany'), '社团流水批量查询当前用户踩态');
ok(societySvc.includes('hatedSet'), '社团流水映射 hated');

// ===== 4. 商家扩展 / 岗位详情 / 按商家查询 / phoneAuth =====
const merchantSvc = read('src/modules/merchant/merchant.service.ts');
const jobSvc = read('src/modules/job/job.service.ts');
const jobTypes = read('src/modules/job/types.ts');
const jobDto = read('src/modules/job/dto/job.dto.ts');
ok(merchantSvc.includes('companyType: dto.companyType?.trim() || null'), '商家注册/重提落库扩展字段');
ok(merchantSvc.includes('dto.companyType !== undefined'), '商家资料更新支持扩展字段');
ok(jobSvc.includes('merchantLogoUrl: p.merchant?.logo ?? null'), '岗位 VO 返回 merchantLogoUrl');
ok(jobSvc.includes('companyType: p.merchant?.companyType ?? null') && jobSvc.includes('companySize: p.merchant?.companySize ?? null') && jobSvc.includes('industry: p.merchant?.industry ?? null'), '岗位 VO 返回企业类型/规模/行业');
ok(jobSvc.includes('publisherAvatarUrl: p.merchant?.user?.avatarUrl ?? null') && jobSvc.includes('publisherTags: p.merchant?.user?.tags ?? []'), '岗位 VO 返回发布者头像/标签');
ok(jobTypes.includes('merchantLogoUrl: string | null') && jobTypes.includes('publisherTags: string[]'), 'JobPostVo 类型补齐');
ok(jobDto.includes('merchantId?: string;'), 'JobListQueryDto 支持 merchantId');
ok(/if \(q\.merchantId\) where\.merchantId = q\.merchantId/.test(jobSvc), 'listPosts 按 merchantId 过滤');
ok(jobSvc.includes('total: merchantTotal'), '按商家查询返回 total 计数');
ok(jobSvc.includes('phoneAuth: dto.phoneAuth === true'), '报名落库 phoneAuth');
ok(jobSvc.includes('phoneAuth: a.phoneAuth === true'), '报名 VO 返回 phoneAuth');
ok(/async listSupplements[\s\S]*?party\.state === PartyState\.DISBANDED[\s\S]*?PARTY_ERR\.STATE_INVALID[\s\S]*?partySupplement\.findMany/.test(partySvc), '攒局补充列表校验存在性与解散状态');

// ===== 5. 学生证件认证 =====
const credCtl = read('src/modules/auth/credential.controller.ts');
const credSvc = read('src/modules/auth/credential.service.ts');
const authModule = read('src/modules/auth/auth.module.ts');
const adminCtl = read('src/modules/admin/admin.controller.ts');
const adminSvc = read('src/modules/admin/admin.service.ts');
ok(credCtl.includes("@Controller('credentials')") && credCtl.includes("@Post()") && credCtl.includes("@Get('me')"), '用户侧 credentials 提交/我的认证路由');
ok(credSvc.includes("await this.moderation.checkText(text, user.openid)") && credSvc.includes('await this.moderation.checkImage(imageUrl)'), '证件认证内容安全校验');
ok(credSvc.includes("status: 'PENDING'"), '证件认证提交落 PENDING');
ok(authModule.includes('CredentialController') && authModule.includes('CredentialService'), 'AuthModule 注册证件认证');
ok(adminCtl.includes("@Get('credentials')") && adminCtl.includes("@Post('credentials/:id/approve')") && adminCtl.includes("@Post('credentials/:id/reject')"), '管理端证件认证列表/通过/驳回路由');
ok(adminCtl.includes('ADMIN_PERMISSIONS.CONTENT_MODERATE'), '管理端证件认证权限');
ok(adminSvc.includes('async listCredentials(') && adminSvc.includes('async approveCredential(') && adminSvc.includes('async rejectCredential('), '管理端证件认证服务方法');
ok(adminSvc.includes('data: { studentVerified: true }'), '认证通过写 User.studentVerified=true');
ok(adminSvc.includes("'credential.approve'") && adminSvc.includes("'credential.reject'"), '证件认证审核审计');
ok(adminSvc.includes('NotificationType.CREDENTIAL_APPROVED') && adminSvc.includes('NotificationType.CREDENTIAL_REJECTED'), '证件认证审核通知');

// ===== 6. 秋波撤回计数 =====
const qiuboSvc = read('src/modules/drift-bottle/qiubo.service.ts');
ok(/sentThisMonth[\s\S]*?status: \{ not: 'WITHDRAWN' \}/.test(qiuboSvc), '秋波月免费计数排除已撤回');

// ===== 7. 评论赞赏通知锚点 =====
const treeholeSvc = read('src/modules/treehole/treehole.service.ts');
const pointsSvc = read('src/modules/points/points.service.ts');
ok(/targetType: 'anon-post',\s*targetId: comment\.postId,\s*extraId: comment\.id/.test(treeholeSvc), '树洞评论赞赏通知 extraId=commentId');
ok(/targetId: isPost \? target\.bizId : target\.postId,\s*extraId: isPost \? undefined : target\.bizId/.test(pointsSvc), '表白墙评论赞赏通知 extraId=commentId');

// ===== 8. 管理员通知举报识别 =====
ok(adminSvc.includes("case 'notification':"), '举报详情识别 notification 目标');
ok(adminSvc.includes("byType('notification')"), '举报队列批量摘要识别 notification');
ok(adminSvc.includes("else if (approved && record.targetType === 'notification' && dto.takedown === true)"), '通知举报成立软删分支');
ok(/tx\.notification\.updateMany\(\{\s*where: \{ id: target\.id, deletedAt: null \},\s*data: \{ deletedAt: new Date\(\) \}/.test(adminSvc), '通知软删写 deletedAt');
ok(adminSvc.includes('this.accessService.assertPlatform(access)'), '通知举报仅平台管理员可处理');
const notifSvc = read('src/modules/notification/notification.service.ts');
ok(notifSvc.includes('deletedAt: null'), '通知列表/未读过滤软删通知');

console.log(`P27 后端静态 smoke 通过：${checks} 项断言，0 失败`);
