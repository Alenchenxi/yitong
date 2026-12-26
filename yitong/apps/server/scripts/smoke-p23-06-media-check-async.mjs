/* eslint-disable no-console */
/**
 * P23-06 微信 mediaCheckAsync v2 异步图片审核静态契约 smoke。
 * 纯静态断言：不起 server、不碰库、不写数据、不连接任何服务。
 *
 * 覆盖：
 *   - schema/migration：media_check_tasks 表/枚举/唯一 trace_id/索引
 *   - ModerationService：开关（默认关闭）、提交 mediaCheckAsync v2（openid/media_type/version/scene）、
 *     生产 fail-closed 90003、内部审核表记录
 *   - MediaCheckService：回调解析/幂等/多图聚合/超时 EXPIRED/重提/人工处理/业务分支
 *   - wx-push：wxa_media_check 分支 + 推送验签 + 保留支付回调兼容
 *   - 业务接入：confession / treehole 发帖待审 PENDING、回调自动发布/驳回、匿名红线（openid 不落匿名表）
 *   - 管理端：media-checks 列表/人工处理接口与权限
 *   - .env.example 开关说明
 *   - 用户端：my-posts / my-anon-posts / post-detail 审核中/未通过提示 + WXML 标签平衡
 *
 * 用法：node apps/server/scripts/smoke-p23-06-media-check-async.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const miniRoot = path.resolve(here, '../../user-miniprogram');

const read = (root, rel) => readFile(path.join(root, rel), 'utf8');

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
      if (top !== tag) return false;
    } else {
      stack.push(tag);
    }
  }
  return stack.length === 0;
}

const [
  schema,
  migration,
  moderationService,
  mediaCheckService,
  moderationModule,
  wxPush,
  confessionService,
  confessionTypes,
  treeholeService,
  treeholeTypes,
  adminController,
  adminService,
  adminDto,
  envExample,
  confessionFront,
  treeholeFront,
  myPostsTs,
  myPostsWxml,
  myPostsWxss,
  myAnonTs,
  myAnonWxml,
  myAnonWxss,
  postDetailTs,
  postDetailWxml,
  postDetailWxss,
] = await Promise.all([
  read(serverRoot, 'prisma/schema.prisma'),
  read(serverRoot, 'prisma/migrations/20261226160000_p23_media_check_async/migration.sql'),
  read(serverRoot, 'src/modules/moderation/moderation.service.ts'),
  read(serverRoot, 'src/modules/moderation/media-check.service.ts'),
  read(serverRoot, 'src/modules/moderation/moderation.module.ts'),
  read(serverRoot, 'src/modules/payment/wx-push.controller.ts'),
  read(serverRoot, 'src/modules/confession/confession.service.ts'),
  read(serverRoot, 'src/modules/confession/types.ts'),
  read(serverRoot, 'src/modules/treehole/treehole.service.ts'),
  read(serverRoot, 'src/modules/treehole/types.ts'),
  read(serverRoot, 'src/modules/admin/admin.controller.ts'),
  read(serverRoot, 'src/modules/admin/admin.service.ts'),
  read(serverRoot, 'src/modules/admin/dto/list-media-checks-query.dto.ts'),
  read(serverRoot, '.env.example'),
  read(miniRoot, 'services/confession.ts'),
  read(miniRoot, 'services/treehole.ts'),
  read(miniRoot, 'pages/my-posts/index.ts'),
  read(miniRoot, 'pages/my-posts/index.wxml'),
  read(miniRoot, 'pages/my-posts/index.wxss'),
  read(miniRoot, 'pages/my-anon-posts/index.ts'),
  read(miniRoot, 'pages/my-anon-posts/index.wxml'),
  read(miniRoot, 'pages/my-anon-posts/index.wxss'),
  read(miniRoot, 'pages/post-detail/index.ts'),
  read(miniRoot, 'pages/post-detail/index.wxml'),
  read(miniRoot, 'pages/post-detail/index.wxss'),
]);

// ===== schema / migration =====
check('schema 定义 MediaCheckStatus 枚举（PENDING/APPROVED/RISKY/FAILED/EXPIRED）',
  /enum MediaCheckStatus \{[\s\S]*?PENDING[\s\S]*?APPROVED[\s\S]*?RISKY[\s\S]*?FAILED[\s\S]*?EXPIRED[\s\S]*?\}/.test(schema));
check('schema 定义 MediaCheckTask 模型（traceId 唯一 / bizType+bizId / expireAt / ownerOpenid）',
  /model MediaCheckTask \{[\s\S]*?traceId\s+String\s+@unique[\s\S]*?bizType[\s\S]*?bizId[\s\S]*?ownerOpenid[\s\S]*?expireAt[\s\S]*?@@map\("media_check_tasks"\)/.test(schema));
check('迁移 20261226160000_p23_media_check_async 创建表/枚举/唯一索引',
  /CREATE TYPE "MediaCheckStatus"/.test(migration) &&
  /CREATE TABLE "media_check_tasks"/.test(migration) &&
  /media_check_tasks_trace_id_key/.test(migration));

// ===== ModerationService =====
check('ModerationService 新增 isImageAsyncEnabled（WX_MEDIA_CHECK_ASYNC 默认关闭）',
  moderationService.includes('isImageAsyncEnabled()') &&
  moderationService.includes("WX_MEDIA_CHECK_ASYNC === 'true'"));
check('ModerationService 调用 wxa/media_check_async v2 并传 openid/media_type/version/scene',
  moderationService.includes('/wxa/media_check_async') &&
  moderationService.includes('media_url: mediaUrl') &&
  moderationService.includes('media_type: mediaType === \'voice\' ? 1 : 2') &&
  moderationService.includes('version: 2') &&
  moderationService.includes('scene: 4') &&
  moderationService.includes('openid,'));
check('ModerationService 提交失败/缺 trace_id/缺 openid 走 handleCheckUnavailable（prod 90003）',
  moderationService.includes('mediaCheckAsync missing openid') &&
  moderationService.includes('mediaCheckAsync response missing trace_id') &&
  moderationService.includes('mediaCheckAsync errcode'));
check('ModerationService trackMediaCheckTask 写内部审核表（openid/ownerOpenid/bizType/bizId/expireAt）',
  moderationService.includes('trackMediaCheckTask') &&
  moderationService.includes('ownerOpenid: input.openid') &&
  moderationService.includes('bizType: input.bizType') &&
  moderationService.includes('expireAt: new Date'));
check('ModerationService 保留同步 checkImage（img_sec_check v1）兼容',
  moderationService.includes('/wxa/img_sec_check') && moderationService.includes('async checkImage('));

// ===== MediaCheckService =====
check('MediaCheckService 解析 wxa_media_check 回调（trace_id/result.suggest/errcode）并幂等条件更新',
  mediaCheckService.includes('handleMediaCheckEvent') &&
  mediaCheckService.includes("payload.trace_id ?? payload.traceId") &&
  mediaCheckService.includes("suggest === 'pass'") &&
  mediaCheckService.includes("suggest === 'risky'") &&
  mediaCheckService.includes('status: MediaCheckStatus.PENDING') &&
  mediaCheckService.includes('updated.count !== 1'));
check('MediaCheckService 多图聚合：任一 RISKY 驳回，全部 APPROVED 才通过',
  mediaCheckService.includes("statuses.includes(MediaCheckStatus.RISKY)") &&
  mediaCheckService.includes('statuses.every((s) => s === MediaCheckStatus.APPROVED)') &&
  mediaCheckService.includes("bizType === 'post'") &&
  mediaCheckService.includes("bizType === 'anon_post'"));
check('MediaCheckService 超时扫描 cron + EXPIRED 不自动放行 + 可配置重提',
  mediaCheckService.includes('@Cron(CronExpression.EVERY_MINUTE)') &&
  mediaCheckService.includes('expireOverdueTasks') &&
  mediaCheckService.includes('MediaCheckStatus.EXPIRED') &&
  mediaCheckService.includes('mediaCheckMaxRetry'));
check('MediaCheckService 未知 trace / 重复回调 ignored；review/缺结论保持 PENDING',
  mediaCheckService.includes('unknown trace_id') &&
  mediaCheckService.includes('keep PENDING for manual review'));
check('MediaCheckService 人工处理 manualResolveTask（approve/reject 幂等）',
  mediaCheckService.includes('manualResolveTask') &&
  mediaCheckService.includes("action === 'approve' ? MediaCheckStatus.APPROVED : MediaCheckStatus.RISKY"));
check('ModerationModule 导出 MediaCheckService 并接入 Confession/Treehole 收敛',
  moderationModule.includes('MediaCheckService') &&
  moderationModule.includes('ConfessionModule') &&
  moderationModule.includes('TreeholeModule') &&
  moderationModule.includes('exports: [ModerationService, MediaCheckService]'));

// ===== wx-push =====
check('wx-push 新增 wxa_media_check 分支并保留支付事件分支',
  wxPush.includes("event === 'wxa_media_check'") &&
  wxPush.includes('mediaCheck.handleMediaCheckEvent(payload)') &&
  wxPush.includes("event === 'xpay_goods_deliver_notify'") &&
  wxPush.includes("event === 'xpay_refund_notify'"));
check('wx-push mediaCheck 回调走 WX_PUSH_TOKEN sha1 验签（prod 缺 token 拒绝）',
  wxPush.includes('verifyPushPostRequest') &&
  wxPush.includes('WX_PUSH_TOKEN') &&
  wxPush.includes("process.env.NODE_ENV !== 'production'") &&
  wxPush.includes('invalid signature'));

// ===== 业务接入：表白墙 =====
check('confession 发帖：异步启用时提交 mediaCheckAsync、落 PENDING、事务内登记任务',
  confessionService.includes('isImageAsyncEnabled?.() === true') &&
  confessionService.includes('submitMediaCheck({ mediaUrl: url, openid })') &&
  confessionService.includes('pendingMediaTasks ? PostStatus.PENDING : PostStatus.APPROVED') &&
  confessionService.includes("bizType: 'post'") &&
  confessionService.includes('trackMediaCheckTask'));
check('confession 发帖：回调通过自动发布副作用（订阅/发帖奖励/缓存）且幂等',
  confessionService.includes('onMediaCheckApproved') &&
  confessionService.includes('onMediaCheckRejected') &&
  confessionService.includes('where: { id: postId, status: PostStatus.PENDING, deletedAt: null }') &&
  confessionService.includes('if (changed.count !== 1) return false;'));
check('confession 发帖：开关关闭回退同步 checkImage 且原副作用不变',
  confessionService.includes('await this.moderation.checkImage(url)') &&
  confessionService.includes('if (!isDraftOrPrivate && !pendingMediaTasks)'));
check('confession PostVo 透出 status + 审核中禁止编辑',
  confessionTypes.includes('status?:') &&
  confessionService.includes('status: post.status') &&
  confessionService.includes('帖子审核中，请稍后再编辑'));

// ===== 业务接入：树洞（匿名红线） =====
check('treehole 发帖：异步启用落 PENDING 并登记 anon_post 任务（openid 仅进审核表）',
  treeholeService.includes('isImageAsyncEnabled?.() === true') &&
  treeholeService.includes('pendingMediaTasks ? PostStatus.PENDING : PostStatus.APPROVED') &&
  treeholeService.includes("bizType: 'anon_post'") &&
  treeholeService.includes('trackMediaCheckTask'));
const anonCreateStart = treeholeService.indexOf('tx.anonymousPost.create({');
const anonCreateEnd = treeholeService.indexOf(
  'include: { _count: { select: { comments: true } } },',
  anonCreateStart,
);
const anonCreateBlock =
  anonCreateStart >= 0 && anonCreateEnd > anonCreateStart
    ? treeholeService.slice(anonCreateStart, anonCreateEnd)
    : '';
check(
  'treehole 匿名红线：AnonymousPost 写入 data 不含 openid/userId/uid',
  anonCreateBlock.length > 0 && !/openid|userId|\buid\b/.test(anonCreateBlock),
);
check('treehole 回调通过/驳回副作用 + 审核中禁止编辑',
  treeholeService.includes('onMediaCheckApproved') &&
  treeholeService.includes('onMediaCheckRejected') &&
  treeholeService.includes('targetType: \'anon-post\'') &&
  treeholeService.includes('帖子审核中，请稍后再编辑'));
check('treehole AnonPostVo 透出 status',
  treeholeTypes.includes('status?:') && treeholeService.includes('status: p.status'));

// ===== 管理端 =====
check('管理端新增 GET /admin/media-checks 与 POST /admin/media-checks/:id/resolve（CONTENT_MODERATE）',
  adminController.includes("@Get('media-checks')") &&
  adminController.includes("@Post('media-checks/:id/resolve')") &&
  adminController.includes('listMediaChecks') &&
  adminController.includes('resolveMediaCheck'));
check('管理端列表按治理范围过滤且不回传 openid/ownerOpenid/result',
  adminService.includes('listMediaChecks') &&
  adminService.includes('assertMediaCheckScope') &&
  !/listMediaChecks[\s\S]{0,3000}?ownerOpenid: t\./.test(adminService));
check('管理端帖子列表/详情附带 mediaCheckStatus / mediaChecks',
  adminService.includes('mediaCheckStatus: mediaCheckMap.get(p.id)') &&
  adminService.includes('mediaChecks: await this.loadMediaCheckTasks'));
check('管理端 DTO 校验 action/status/bizType',
  adminDto.includes("['approve', 'reject']") && adminDto.includes("'PENDING'") && adminDto.includes("'anon_post'"));

// ===== env =====
check('.env.example 补充 WX_MEDIA_CHECK_ASYNC / TIMEOUT / MAX_RETRY 说明',
  envExample.includes('WX_MEDIA_CHECK_ASYNC=false') &&
  envExample.includes('WX_MEDIA_CHECK_TIMEOUT_SECONDS=300') &&
  envExample.includes('WX_MEDIA_CHECK_MAX_RETRY=0') &&
  envExample.includes('wxa_media_check'));

// ===== 用户端 =====
check('前端 PostVo/AnonPostVo 类型透出 status',
  confessionFront.includes("status?: 'PENDING' | 'APPROVED' | 'REJECTED'") &&
  treeholeFront.includes("status?: 'PENDING' | 'APPROVED' | 'REJECTED'"));
check('my-posts 展示审核中/未通过徽标（主题 token）',
  myPostsTs.includes("isAuditPending: p.status === 'PENDING'") &&
  myPostsTs.includes("isAuditRejected: p.status === 'REJECTED'") &&
  myPostsWxml.includes('审核中') && myPostsWxml.includes('未通过') &&
  myPostsWxss.includes('.badge-pending') && myPostsWxss.includes('.badge-rejected'));
check('my-anon-posts 展示审核中/未通过徽标',
  myAnonTs.includes("isAuditPending: p.status === 'PENDING'") &&
  myAnonWxml.includes('审核中') && myAnonWxml.includes('未通过') &&
  myAnonWxss.includes('.audit-badge'));
check('post-detail 展示审核中/未通过提示条',
  postDetailTs.includes('auditBannerText') &&
  postDetailTs.includes("p.status === 'PENDING'") &&
  postDetailWxml.includes('audit-banner') &&
  postDetailWxss.includes('.audit-banner-pending') &&
  postDetailWxss.includes('.audit-banner-rejected'));

// ===== WXML 合法性（标签平衡 + 新表达式无方法调用） =====
check('my-posts WXML 标签平衡', assertBalancedWxml('my-posts', myPostsWxml));
check('my-anon-posts WXML 标签平衡', assertBalancedWxml('my-anon-posts', myAnonWxml));
check('post-detail WXML 标签平衡', assertBalancedWxml('post-detail', postDetailWxml));
const auditWxmlLines = [myPostsWxml, myAnonWxml, postDetailWxml]
  .flatMap((src) => src.split(/\r?\n/))
  .filter((line) => /isAuditPending|isAuditRejected|auditBanner/.test(line));
const auditWxmlExprs = auditWxmlLines.flatMap((line) => line.match(/\{\{[^}]*\}\}/g) ?? []);
check(
  'WXML 审核提示表达式无方法调用',
  auditWxmlExprs.length > 0 && auditWxmlExprs.every((expr) => !expr.includes('(')),
);

console.log(`\nP23-06 media-check-async smoke: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
