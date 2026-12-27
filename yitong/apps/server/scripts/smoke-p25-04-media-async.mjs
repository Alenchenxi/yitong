/* eslint-disable no-console */
/**
 * P25-04 异步图片/语音审核扩展到其余调用点 静态契约 smoke。
 * 纯静态断言：不起 server、不碰库、不写数据、不连接任何服务。
 * 覆盖：
 *   - ModerationService 通用异步提交（image/voice、bizType/bizId/openid、提交失败记 FAILED 人工任务）
 *   - MediaCheckService 各 bizType RISKY 自动处置/通知/审计 + 匿名红线（不写 uid/openid 到匿名表）
 *   - moderation.service / media-check.service 复用 P23-06 mediaCheckAsync v2
 *   - 各模块接入：party/activity/community/errand/chat/auth/drift-bottle/confession/treehole；
 *     开关开启走异步提交、关闭回退原同步 checkImage；语音消息走 voice 任务
 *   - 管理端 bizType 白名单扩展 + 中文标签；通知类型 media_takedown
 *   - 不改 schema（MediaCheckTask 复用 type=image|voice）
 *
 * 用法：node apps/server/scripts/smoke-p25-04-media-async.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');

const read = (rel) => readFile(path.join(serverRoot, rel), 'utf8');

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass += 1;
    console.log(`  PASS ${name}`);
  } else {
    fail += 1;
    console.error(`  FAIL ${name}`);
  }
}

const [
  constants,
  moderationService,
  mediaCheckService,
  notificationService,
  adminDto,
  adminService,
  partyService,
  activityService,
  communityService,
  errandService,
  chatService,
  authService,
  driftBottleService,
  confessionService,
  treeholeService,
  jobService,
  credentialService,
] = await Promise.all([
  read('src/modules/moderation/media-check.constants.ts'),
  read('src/modules/moderation/moderation.service.ts'),
  read('src/modules/moderation/media-check.service.ts'),
  read('src/modules/notification/notification.service.ts'),
  read('src/modules/admin/dto/list-media-checks-query.dto.ts'),
  read('src/modules/admin/admin.service.ts'),
  read('src/modules/party/party.service.ts'),
  read('src/modules/activity/activity.service.ts'),
  read('src/modules/community/community.service.ts'),
  read('src/modules/errand/errand.service.ts'),
  read('src/modules/chat/chat.service.ts'),
  read('src/modules/auth/auth.service.ts'),
  read('src/modules/drift-bottle/drift-bottle.service.ts'),
  read('src/modules/confession/confession.service.ts'),
  read('src/modules/treehole/treehole.service.ts'),
  read('src/modules/job/job.service.ts'),
  read('src/modules/auth/credential.service.ts'),
]);

// ===== 通用提交 =====
check('ModerationService 新增 submitMediaChecksForBiz（image/voice、bizType/bizId/openid）',
  moderationService.includes('async submitMediaChecksForBiz(') &&
  moderationService.includes('mediaUrls: string[]') &&
  moderationService.includes("type?: 'image' | 'voice'") &&
  moderationService.includes('bizType: input.bizType') &&
  moderationService.includes('bizId: input.bizId') &&
  moderationService.includes('openid: input.openid'));
check('提交失败不抛错不阻塞：记 FAILED 人工任务（local-failed-* traceId + submit-failed）',
  moderationService.includes('recordFailedMediaCheckTask') &&
  moderationService.includes('local-failed-') &&
  moderationService.includes("status: 'FAILED'") &&
  moderationService.includes("suggest: 'submit-failed'"));
check('复用 mediaCheckAsync v2 提交与任务登记（trackMediaCheckTask / media_type=1 voice）',
  moderationService.includes('trackMediaCheckTask') &&
  moderationService.includes("mediaType: type") &&
  moderationService.includes("mediaType === 'voice' ? 1 : 2"));

// ===== RISKY 自动处置 =====
check('MediaCheckService 保留 post/anon_post 待审分支并扩展自动下架分发',
  mediaCheckService.includes('handleRejected') &&
  mediaCheckService.includes('handleApproved') &&
  mediaCheckService.includes("case 'post':") &&
  mediaCheckService.includes("case 'anon_post':"));
check('自动处置覆盖 party/party_comment/activity/activity_enrollment/community/errand_order/chat_message/user_profile/drift_bottle/评论/编辑',
  mediaCheckService.includes("case 'party':") &&
  mediaCheckService.includes("case 'party_comment':") &&
  mediaCheckService.includes("case 'activity':") &&
  mediaCheckService.includes("case 'activity_enrollment':") &&
  mediaCheckService.includes("case 'community':") &&
  mediaCheckService.includes("case 'errand_order':") &&
  mediaCheckService.includes("case 'chat_message':") &&
  mediaCheckService.includes("case 'user_profile':") &&
  mediaCheckService.includes("case 'drift_bottle':") &&
  mediaCheckService.includes("case 'post_comment':") &&
  mediaCheckService.includes("case 'anon_comment':") &&
  mediaCheckService.includes("case 'post_edit':") &&
  mediaCheckService.includes("case 'anon_post_edit':"));
check('自动处置通知作者 + 写 AdminAuditLog（action=media_check.auto_takedown）/ 未知类型建人工工单',
  mediaCheckService.includes('NotificationType.MEDIA_TAKEDOWN') &&
  mediaCheckService.includes('media_check.auto_takedown') &&
  mediaCheckService.includes('adminAuditLog') &&
  mediaCheckService.includes("status: 'PENDING'") &&
  mediaCheckService.includes('需人工处置'));
check('匿名红线：drift_bottle 仅更新状态/软删，通知经 AnonymousProfile 内部映射 userId',
  /case 'drift_bottle'[\s\S]*?DriftBottleStatus\.TAKEDOWN[\s\S]*?resolveUserIdByAnonId\(bottle\.anonId\)/.test(mediaCheckService) &&
  !/case 'drift_bottle'[\s\S]{0,1200}?data:\s*\{[^}]*userId/.test(mediaCheckService));
check('通知类型新增 media_takedown（REALTIME notify + system 分类）',
  notificationService.includes("MEDIA_TAKEDOWN: 'media_takedown'") &&
  notificationService.includes("media_takedown: 'notify'") &&
  /system:\s*\[[\s\S]*?'media_takedown'/.test(notificationService));

// ===== 管理端 bizType 扩展 / 中文标签 =====
check('管理端 media-checks 查询白名单扩展全部业务类型 + bizTypeLabel',
  constants.includes("'drift_bottle'") &&
  adminDto.includes('MEDIA_CHECK_QUERY_BIZ_TYPES') &&
  adminService.includes('MEDIA_CHECK_BIZ_TYPE_LABELS[t.bizType]') &&
  adminService.includes("'anon_post'"));
check('管理端非平台管理员仍仅可见 post/anon_post 任务范围',
  adminService.includes("bizType: 'post', bizId: { in: posts.map((p) => p.id) }") &&
  adminService.includes("bizType: 'anon_post', bizId: { in: anonPosts.map((p) => p.id) }") &&
  adminService.includes('仅平台管理员可处理该类型审核任务'));

// ===== 各模块接入：开关开启走异步提交 + 关闭回退同步 =====
check('party：创建/编辑/评论图接入 party / party_comment，关闭回退 checkImage',
  partyService.includes("isImageAsyncEnabled?.() === true") &&
  partyService.includes("bizType: 'party'") &&
  partyService.includes("bizType: 'party_comment'") &&
  partyService.includes('await this.moderation.checkImage(url)'));
check('activity：封面/报名图接入 activity / activity_enrollment，开关关闭报名图回退同步 checkImage',
  activityService.includes("bizType: 'activity'") &&
  activityService.includes("bizType: 'activity_enrollment'") &&
  activityService.includes('await this.moderation.checkImage(url)'));
check('community：创建/重提接入 community，关闭回退 checkImage',
  communityService.includes("bizType: 'community'") &&
  communityService.includes('isImageAsyncEnabled?.() === true') &&
  communityService.includes('this.moderation.checkImage(url)'));
check('errand：隐私图/取货/送达/关单图接入 errand_order，关闭回退 checkImage',
  errandService.includes("bizType: 'errand_order'") &&
  errandService.includes('await this.moderation.checkImage(image)') &&
  errandService.includes('isImageAsyncEnabled?.() === true'));
check('chat：私聊/群聊图片与私聊语音接入 chat_message（voice），关闭回退 checkImage',
  chatService.includes("bizType: 'chat_message'") &&
  chatService.includes("type: msgType === 'voice' ? 'voice' : 'image'") &&
  chatService.includes("await this.moderation.checkImage(content)") &&
  chatService.includes('isImageAsyncEnabled?.() === true'));
check('auth：头像/相册接入 user_profile，关闭回退 checkImage',
  authService.includes("bizType: 'user_profile'") &&
  authService.includes('await this.moderation.checkImage(photo)') &&
  authService.includes('await this.moderation.checkImage(avatarToCheck)'));
check('drift-bottle：瓶子图接入 drift_bottle，关闭回退 checkImage，openid 不进匿名表',
  driftBottleService.includes("bizType: 'drift_bottle'") &&
  driftBottleService.includes('await this.moderation.checkImage(imageUrl)') &&
  driftBottleService.includes('isImageAsyncEnabled?.() === true'));
check('confession：编辑图/评论图/投票选项图接入 post_edit / post_comment；发帖 P23-06 流程保留',
  confessionService.includes("bizType: 'post_edit'") &&
  confessionService.includes("bizType: 'post_comment'") &&
  confessionService.includes("bizType: 'post',"));
check('treehole：编辑图/评论图接入 anon_post_edit / anon_comment；发帖 P23-06 流程保留',
  treeholeService.includes("bizType: 'anon_post_edit'") &&
  treeholeService.includes("bizType: 'anon_comment'") &&
  treeholeService.includes("bizType: 'anon_post',"));
check('job 模块无 checkImage 调用点（不新增无图片入口；仅文字审核）',
  !jobService.includes('checkImage'));
check('credential：证件图接入 credential，开关开启走异步提交、关闭回退同步 checkImage',
  credentialService.includes('isImageAsyncEnabled?.() === true') &&
  credentialService.includes("bizType: 'credential'") &&
  credentialService.includes('await this.moderation.checkImage(imageUrl)'));
check('credential：RISKY 自动处置置 REJECTED + 原因 + 通知本人 + 写审计',
  mediaCheckService.includes("case 'credential':") &&
  mediaCheckService.includes('证件图片未通过内容审核') &&
  mediaCheckService.includes("targetType: 'credential'") &&
  constants.includes("'credential'") &&
  constants.includes("credential: '学生证件认证'"));

console.log(`\nP25-04 media-async smoke: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
