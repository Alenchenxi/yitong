import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  ActivityEnrollmentStatus,
  ActivityStatus,
  CredentialStatus,
  DriftBottleStatus,
  MediaCheckStatus,
  MediaCheckTask,
  MediaCheckType,
  PostStatus,
  Prisma,
} from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfessionService } from '../confession/confession.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { TreeholeService } from '../treehole/treehole.service';
import { ModerationService } from './moderation.service';

type ApplyEffect = 'approved' | 'rejected' | 'pending';
type MediaTaskLike = Pick<MediaCheckTask, 'bizType' | 'bizId' | 'mediaUrl' | 'type'>;

interface ParsedOutcome {
  status: MediaCheckStatus | null; // null = 保持 PENDING（review/缺结论 -> 人工/超时转 EXPIRED）
  suggest: string | null;
  errno: number | null;
  result: Prisma.InputJsonValue | null;
}

// P23-06 微信 mediaCheckAsync v2 异步媒体审核任务处理：
// - WxPushController 收到 wxa_media_check 明文 JSON 事件后调用 handleMediaCheckEvent（幂等更新 task + 驱动业务）
// - 定时扫描超时未回调任务 -> EXPIRED（按配置可先重提），保持业务待审/人工审核，绝不自动放行
// - 业务收敛：任一 RISKY -> 驳回；全部 APPROVED -> 自动通过并只执行一次发布副作用；其余保持 PENDING
@Injectable()
export class MediaCheckService {
  private readonly logger = new Logger(MediaCheckService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    @Optional() private readonly confession?: ConfessionService,
    @Optional() private readonly treehole?: TreeholeService,
    @Optional() private readonly notification?: NotificationService,
  ) {}

  // 微信回调 wxa_media_check 明文 JSON 事件（trace_id + result.suggest + errcode）
  async handleMediaCheckEvent(payload: Record<string, unknown>): Promise<'handled' | 'ignored'> {
    const rawTrace = payload.trace_id ?? payload.traceId;
    const traceId = typeof rawTrace === 'string' ? rawTrace.trim() : '';
    if (!traceId) {
      this.logger.warn('mediaCheck callback missing trace_id; ignored');
      return 'ignored';
    }
    const task = await this.prisma.mediaCheckTask.findUnique({ where: { traceId } });
    if (!task) {
      // 未知 trace：可能为旧任务/已清理记录，直接应答 success 避免微信无意义重试
      this.logger.warn(`mediaCheck callback unknown trace_id=${traceId}; ignored`);
      return 'ignored';
    }
    if (task.status !== MediaCheckStatus.PENDING) {
      // 幂等：重复回调不重复触发业务副作用
      return 'ignored';
    }
    const outcome = this.resolveOutcome(payload);
    const data: Prisma.MediaCheckTaskUpdateManyMutationInput = {
      ...(outcome.suggest !== null ? { suggest: outcome.suggest } : {}),
      ...(outcome.errno !== null ? { errno: outcome.errno } : {}),
      ...(outcome.result !== null ? { result: outcome.result } : {}),
      ...(outcome.status ? { status: outcome.status } : {}),
    };
    // 条件更新（status=PENDING）保证并发/重复回调只有一个生效
    const updated = await this.prisma.mediaCheckTask.updateMany({
      where: { traceId, status: MediaCheckStatus.PENDING },
      data,
    });
    if (updated.count !== 1) return 'ignored';
    if (outcome.status) {
      const effect = await this.applyOutcome(task);
      this.logger.log(`mediaCheck task=${task.id} biz=${task.bizType}:${task.bizId} -> ${outcome.status} (${effect})`);
    } else {
      this.logger.warn(
        `mediaCheck task=${task.id} callback not conclusive (suggest=${outcome.suggest ?? 'missing'}); keep PENDING for manual review`,
      );
    }
    return 'handled';
  }

  // 超时/未回调任务收敛：按 WX_MEDIA_CHECK_MAX_RETRY 先重提，超过上限标 EXPIRED（业务保持 PENDING 转人工）
  async expireOverdueTasks(now = new Date()): Promise<{ expired: number; retried: number }> {
    const overdue = await this.prisma.mediaCheckTask.findMany({
      where: { status: MediaCheckStatus.PENDING, expireAt: { lte: now } },
      orderBy: { expireAt: 'asc' },
      take: 100,
    });
    let expired = 0;
    let retried = 0;
    const maxRetry = this.moderation.mediaCheckMaxRetry();
    for (const task of overdue) {
      if (task.retryCount < maxRetry) {
        let traceId: string | null = null;
        try {
          const res = await this.moderation.submitMediaCheck({
            mediaUrl: task.mediaUrl,
            openid: task.openid,
            mediaType: task.type === MediaCheckType.voice ? 'voice' : 'image',
          });
          traceId = res.traceId;
        } catch (e) {
          this.logger.warn(
            `mediaCheck retry submit failed task=${task.id}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
        if (traceId) {
          const nextExpire = new Date(now.getTime() + this.moderation.mediaCheckTimeoutMs());
          const r = await this.prisma.mediaCheckTask.updateMany({
            where: {
              id: task.id,
              status: MediaCheckStatus.PENDING,
              retryCount: task.retryCount,
            },
            data: { traceId, retryCount: { increment: 1 }, expireAt: nextExpire },
          });
          if (r.count === 1) {
            retried += 1;
            continue;
          }
        }
      }
      const r = await this.prisma.mediaCheckTask.updateMany({
        where: { id: task.id, status: MediaCheckStatus.PENDING },
        data: { status: MediaCheckStatus.EXPIRED },
      });
      if (r.count === 1) {
        expired += 1;
        await this.applyOutcome(task);
      }
    }
    return { expired, retried };
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async handleExpireCron(): Promise<void> {
    try {
      const r = await this.expireOverdueTasks();
      if (r.expired > 0 || r.retried > 0) {
        this.logger.log(`mediaCheck expire sweep: expired=${r.expired} retried=${r.retried}`);
      }
    } catch (e) {
      this.logger.warn(`mediaCheck expire sweep failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 管理端人工处理待审/失败/超时任务（approve -> APPROVED；reject -> RISKY），复用同一业务收敛
  async manualResolveTask(
    taskId: string,
    action: 'approve' | 'reject',
    reason?: string,
  ): Promise<{ id: string; status: MediaCheckStatus; effect: ApplyEffect | 'unchanged' }> {
    const task = await this.prisma.mediaCheckTask.findUnique({ where: { id: taskId } });
    if (!task) throw new BizException(40001, '审核任务不存在', HttpStatus.NOT_FOUND);
    if (task.status === MediaCheckStatus.APPROVED || task.status === MediaCheckStatus.RISKY) {
      return { id: task.id, status: task.status, effect: 'unchanged' };
    }
    const status = action === 'approve' ? MediaCheckStatus.APPROVED : MediaCheckStatus.RISKY;
    const suggest = action === 'approve' ? 'manual-approve' : 'manual-reject';
    const updated = await this.prisma.mediaCheckTask.updateMany({
      where: {
        id: task.id,
        status: {
          in: [MediaCheckStatus.PENDING, MediaCheckStatus.FAILED, MediaCheckStatus.EXPIRED],
        },
      },
      data: {
        status,
        suggest,
        ...(reason ? { result: { manualReason: reason } as Prisma.InputJsonValue } : {}),
      },
    });
    if (updated.count !== 1) {
      const latest = await this.prisma.mediaCheckTask.findUnique({ where: { id: taskId } });
      return { id: task.id, status: latest?.status ?? task.status, effect: 'unchanged' };
    }
    const effect = await this.applyOutcome(task);
    return { id: task.id, status, effect };
  }

  // 解析微信回调结论：
  // - errcode != 0 -> FAILED（保持业务待审，不自动放行）
  // - suggest=pass -> APPROVED；risky -> RISKY；review/缺失 -> 保持 PENDING（人工复核/超时转 EXPIRED）
  private resolveOutcome(payload: Record<string, unknown>): ParsedOutcome {
    const rawErr = payload.errcode ?? payload.ErrCode;
    let errno: number | null = null;
    if (typeof rawErr === 'number' && Number.isFinite(rawErr)) errno = rawErr;
    else if (typeof rawErr === 'string' && rawErr.trim() !== '' && Number.isFinite(Number(rawErr))) {
      errno = Number(rawErr);
    }
    const rawResult =
      payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
        ? (payload.result as Record<string, unknown>)
        : null;
    let suggest: string | null =
      rawResult && typeof rawResult.suggest === 'string' ? rawResult.suggest : null;
    if (!suggest && Array.isArray(payload.detail)) {
      const first = payload.detail[0] as Record<string, unknown> | undefined;
      if (first && typeof first.suggest === 'string') suggest = first.suggest;
    }
    const result: Prisma.InputJsonValue | null =
      rawResult !== null
        ? (rawResult as unknown as Prisma.InputJsonValue)
        : Array.isArray(payload.detail)
          ? ({ detail: payload.detail } as unknown as Prisma.InputJsonValue)
          : null;
    if (errno !== null && errno !== 0) {
      return { status: MediaCheckStatus.FAILED, suggest, errno, result };
    }
    if (suggest === 'pass') return { status: MediaCheckStatus.APPROVED, suggest, errno, result };
    if (suggest === 'risky') return { status: MediaCheckStatus.RISKY, suggest, errno, result };
    return { status: null, suggest, errno, result };
  }

  // 按同一业务下全部 task 汇总状态收敛业务（全部 APPROVED 才通过；任一 RISKY 即驳回）
  private async applyOutcome(task: MediaTaskLike): Promise<ApplyEffect> {
    const siblings = await this.prisma.mediaCheckTask.findMany({
      where: { bizType: task.bizType, bizId: task.bizId },
      select: { status: true },
    });
    const statuses = siblings.map((s) => s.status);
    if (statuses.includes(MediaCheckStatus.RISKY)) {
      const changed = await this.handleRejected(task, '图片审核未通过');
      if (changed) await this.recordAutoTakedownAudit(task);
      return 'rejected';
    }
    const allApproved =
      statuses.length > 0 && statuses.every((s) => s === MediaCheckStatus.APPROVED);
    if (!allApproved) return 'pending';
    await this.handleApproved(task);
    return 'approved';
  }

  // P25-04 通过副作用：仅 post / anon_post 有待审状态；其余先发后审业务已发布，无需动作
  private async handleApproved(task: MediaTaskLike): Promise<void> {
    if (task.bizType === 'post') {
      await this.confession?.onMediaCheckApproved(task.bizId);
      return;
    }
    if (task.bizType === 'anon_post') {
      await this.treehole?.onMediaCheckApproved(task.bizId);
      return;
    }
  }

  // P25-04 RISKY 自动处置：按 bizType 隐藏/下架违规媒体（最小安全动作）+ 通知作者 + 审计。
  // 匿名红线：匿名业务表只更新状态/软删/清图，通知经 AnonymousProfile 内部映射 userId；不写真实 uid/openid。
  private async handleRejected(task: MediaTaskLike, reason: string): Promise<boolean> {
    const { bizType, bizId, mediaUrl } = task;
    try {
      switch (bizType) {
        case 'post':
          await this.confession?.onMediaCheckRejected(bizId, reason);
          return true;
        case 'anon_post':
          await this.treehole?.onMediaCheckRejected(bizId, reason);
          return true;
        case 'post_edit':
        case 'anon_post_edit': {
          const isAnon = bizType === 'anon_post_edit';
          if (!isAnon) {
            const post = await this.prisma.post.findFirst({
              where: { id: bizId, deletedAt: null },
              select: { authorId: true },
            });
            if (!post) return false;
            const changed = await this.prisma.post.updateMany({
              where: { id: bizId, deletedAt: null, status: { not: PostStatus.REJECTED } },
              data: { status: PostStatus.REJECTED },
            });
            if (changed.count === 0) return false;
            await this.notifyOwner(post.authorId, {
              title: '表白墙 · 审核未通过',
              content: '你编辑的帖子图片未通过内容审核，已不予展示',
              targetType: 'post',
              targetId: bizId,
            });
            return true;
          }
          const anonPost = await this.prisma.anonymousPost.findFirst({
            where: { id: bizId, deletedAt: null },
            select: { anonId: true },
          });
          if (!anonPost) return false;
          const changed = await this.prisma.anonymousPost.updateMany({
            where: { id: bizId, deletedAt: null, status: { not: PostStatus.REJECTED } },
            data: { status: PostStatus.REJECTED },
          });
          if (changed.count === 0) return false;
          await this.notifyOwner(await this.resolveUserIdByAnonId(anonPost.anonId), {
            title: '秘密校园 · 审核未通过',
            content: '你编辑的树洞内容图片未通过内容审核，已不予展示',
            targetType: 'anon-post',
            targetId: bizId,
          });
          return true;
        }
        case 'post_comment': {
          const comment = await this.prisma.comment.findFirst({
            where: { id: bizId, deletedAt: null },
            select: { authorId: true, postId: true },
          });
          if (!comment) return false;
          const changed = await this.prisma.comment.updateMany({
            where: { id: bizId, deletedAt: null },
            data: { deletedAt: new Date() },
          });
          if (changed.count === 0) return false;
          await this.notifyOwner(comment.authorId, {
            title: '表白墙 · 评论图片未通过审核',
            content: '你的评论图片未通过内容审核，已隐藏该评论',
            targetType: 'post',
            targetId: comment.postId,
            extraId: bizId,
          });
          return true;
        }
        case 'anon_comment': {
          const comment = await this.prisma.anonComment.findFirst({
            where: { id: bizId, deletedAt: null },
            select: { anonId: true, postId: true },
          });
          if (!comment) return false;
          const changed = await this.prisma.anonComment.updateMany({
            where: { id: bizId, deletedAt: null },
            data: { deletedAt: new Date() },
          });
          if (changed.count === 0) return false;
          await this.notifyOwner(await this.resolveUserIdByAnonId(comment.anonId), {
            title: '秘密校园 · 评论图片未通过审核',
            content: '你的树洞评论图片未通过内容审核，已隐藏该评论',
            targetType: 'anon-post',
            targetId: comment.postId,
            extraId: bizId,
          });
          return true;
        }
        case 'party': {
          const party = await this.prisma.party.findUnique({
            where: { id: bizId },
            select: { hostId: true, images: true },
          });
          if (!party) return false;
          const nextImages = party.images.filter((url) => url !== mediaUrl);
          if (nextImages.length === party.images.length) return false;
          await this.prisma.party.update({ where: { id: bizId }, data: { images: nextImages } });
          await this.notifyOwner(party.hostId, {
            title: '攒局 · 图片未通过审核',
            content: '你的攒局图片未通过内容审核，已移除该图片',
            targetType: 'party',
            targetId: bizId,
          });
          return true;
        }
        case 'party_comment': {
          const comment = await this.prisma.partyComment.findFirst({
            where: { id: bizId, deletedAt: null },
            select: { userId: true, partyId: true },
          });
          if (!comment) return false;
          const changed = await this.prisma.partyComment.updateMany({
            where: { id: bizId, deletedAt: null },
            data: { deletedAt: new Date() },
          });
          if (changed.count === 0) return false;
          await this.notifyOwner(comment.userId, {
            title: '攒局 · 评论图片未通过审核',
            content: '你的攒局评论图片未通过内容审核，已隐藏该评论',
            targetType: 'party',
            targetId: comment.partyId,
            extraId: bizId,
          });
          return true;
        }
        case 'activity': {
          const activity = await this.prisma.activity.findUnique({
            where: { id: bizId },
            select: { initiatorId: true, coverImage: true },
          });
          if (!activity) return false;
          if (activity.coverImage === mediaUrl) {
            await this.prisma.activity.updateMany({
              where: {
                id: bizId,
                status: {
                  in: [ActivityStatus.PUBLISHED, ActivityStatus.UPCOMING, ActivityStatus.ONGOING],
                },
              },
              data: { status: ActivityStatus.DELISTED },
            });
          }
          await this.notifyOwner(activity.initiatorId, {
            title: '活动 · 封面图片未通过审核',
            content: '活动封面图片未通过内容审核，已下架该活动，请更换封面后重新提交',
            targetType: 'activity',
            targetId: bizId,
          });
          return true;
        }
        case 'activity_enrollment': {
          const enrollment = await this.prisma.activityEnrollment.findUnique({
            where: { id: bizId },
            select: { userId: true, activityId: true },
          });
          if (!enrollment) return false;
          const changed = await this.prisma.activityEnrollment.updateMany({
            where: {
              id: bizId,
              status: {
                in: [
                  ActivityEnrollmentStatus.PENDING_REVIEW,
                  ActivityEnrollmentStatus.APPROVED,
                  ActivityEnrollmentStatus.WAITLIST,
                ],
              },
            },
            data: { status: ActivityEnrollmentStatus.REJECTED },
          });
          if (changed.count === 0) return false;
          await this.notifyOwner(enrollment.userId, {
            title: '活动 · 报名图片未通过审核',
            content: '你提交的报名图片未通过内容审核，报名已被驳回，请更换图片后重新报名',
            targetType: 'activity',
            targetId: enrollment.activityId,
          });
          return true;
        }
        case 'community': {
          const community = await this.prisma.community.findUnique({
            where: { id: bizId },
            select: { logo: true, backgroundImage: true, ownerId: true },
          });
          if (!community) return false;
          const data: { logo?: null; backgroundImage?: null } = {};
          if (community.logo === mediaUrl) data.logo = null;
          if (community.backgroundImage === mediaUrl) data.backgroundImage = null;
          if (Object.keys(data).length === 0) return false;
          await this.prisma.community.update({ where: { id: bizId }, data });
          if (community.ownerId) {
            await this.notifyOwner(community.ownerId, {
              title: '圈子 · 图片未通过审核',
              content: '你上传的圈子图片未通过内容审核，已移除该图片',
              targetType: 'community',
              targetId: bizId,
            });
          }
          return true;
        }
        case 'errand_order': {
          const order = await this.prisma.errandOrder.findUnique({
            where: { id: bizId },
            select: {
              authorId: true,
              runnerId: true,
              privateInfo: true,
              pickUpImage: true,
              deliveryImage: true,
              closeImage: true,
            },
          });
          if (!order) return false;
          const data: Prisma.ErrandOrderUpdateInput = {};
          let changed = false;
          const privateInfo = order.privateInfo as { content?: string; images?: string[] } | null;
          if (
            privateInfo &&
            typeof privateInfo === 'object' &&
            Array.isArray(privateInfo.images) &&
            privateInfo.images.includes(mediaUrl)
          ) {
            data.privateInfo = {
              ...privateInfo,
              images: privateInfo.images.filter((url) => url !== mediaUrl),
            } as unknown as Prisma.InputJsonValue;
            changed = true;
          }
          if (order.pickUpImage === mediaUrl) {
            data.pickUpImage = null;
            changed = true;
          }
          if (order.deliveryImage === mediaUrl) {
            data.deliveryImage = null;
            changed = true;
          }
          if (order.closeImage === mediaUrl) {
            data.closeImage = null;
            changed = true;
          }
          if (!changed) return false;
          await this.prisma.errandOrder.update({ where: { id: bizId }, data });
          await this.notifyOwner(order.authorId, {
            title: '跑腿 · 图片未通过审核',
            content: '订单图片未通过内容审核，已移除该图片',
            targetType: 'errand',
            targetId: bizId,
          });
          if (order.runnerId && order.runnerId !== order.authorId) {
            await this.notifyOwner(order.runnerId, {
              title: '跑腿 · 图片未通过审核',
              content: '订单图片未通过内容审核，已移除该图片',
              targetType: 'errand',
              targetId: bizId,
            });
          }
          return true;
        }
        case 'chat_message': {
          const msg = await this.prisma.chatMessage.findFirst({
            where: { id: bizId, deletedAt: null },
            select: { fromId: true },
          });
          if (!msg) return false;
          const changed = await this.prisma.chatMessage.updateMany({
            where: { id: bizId, deletedAt: null },
            data: { deletedAt: new Date() },
          });
          if (changed.count === 0) return false;
          await this.notifyOwner(await this.resolveNotifyUserId(msg.fromId), {
            title: '聊天 · 消息未通过审核',
            content: '你发送的图片或语音消息未通过内容审核，已撤回',
            targetType: 'chat',
            targetId: bizId,
          });
          return true;
        }
        case 'user_profile': {
          const user = await this.prisma.user.findUnique({
            where: { id: bizId },
            select: { avatarUrl: true, photos: true },
          });
          if (!user) return false;
          const data: Prisma.UserUpdateInput = {};
          let changed = false;
          if (user.avatarUrl === mediaUrl) {
            data.avatarUrl = null;
            changed = true;
          }
          const photos = Array.isArray(user.photos)
            ? (user.photos as unknown[]).filter((p): p is string => typeof p === 'string')
            : [];
          if (photos.includes(mediaUrl)) {
            data.photos = photos.filter((p) => p !== mediaUrl);
            changed = true;
          }
          if (!changed) return false;
          await this.prisma.user.update({ where: { id: bizId }, data });
          await this.notifyOwner(bizId, {
            title: '个人资料 · 图片未通过审核',
            content: '你的头像或相册图片未通过内容审核，已移除该图片',
            targetType: 'profile',
            targetId: bizId,
          });
          return true;
        }
        case 'drift_bottle': {
          const bottle = await this.prisma.driftBottle.findUnique({
            where: { id: bizId },
            select: { anonId: true },
          });
          if (!bottle) return false;
          const changed = await this.prisma.driftBottle.updateMany({
            where: { id: bizId, status: { not: DriftBottleStatus.DELETED } },
            data: { status: DriftBottleStatus.TAKEDOWN, deletedAt: new Date() },
          });
          if (changed.count === 0) return false;
          // 匿名红线：drift_bottles 只更新状态/软删；通知经 AnonymousProfile 内部映射 userId
          await this.notifyOwner(await this.resolveUserIdByAnonId(bottle.anonId), {
            title: '漂流瓶 · 图片未通过审核',
            content: '你的漂流瓶图片未通过内容审核，该瓶子已下架',
            targetType: 'drift-bottle',
            targetId: bizId,
          });
          return true;
        }
        case 'credential': {
          const credential = await this.prisma.studentCredential.findUnique({
            where: { id: bizId },
            select: { userId: true, status: true },
          });
          if (!credential) return false;
          const changed = await this.prisma.studentCredential.updateMany({
            where: {
              id: bizId,
              status: { in: [CredentialStatus.PENDING, CredentialStatus.APPROVED] },
            },
            data: {
              status: CredentialStatus.REJECTED,
              reason: '证件图片未通过内容审核',
              reviewedAt: new Date(),
            },
          });
          if (changed.count === 0) return false;
          // 若认证此前已通过，同步撤销学生认证标记，避免已驳回证件仍保持已认证状态
          if (credential.status === CredentialStatus.APPROVED) {
            await this.prisma.user
              .updateMany({
                where: { id: credential.userId, studentVerified: true },
                data: { studentVerified: false },
              })
              .catch((e: unknown) =>
                this.logger.warn(
                  `mediaCheck credential revoke verified failed user=${credential.userId}: ${e instanceof Error ? e.message : String(e)}`,
                ),
              );
          }
          await this.notifyOwner(credential.userId, {
            title: '证件认证 · 图片未通过审核',
            content: '你的学生证件认证图片未通过内容审核，认证已被驳回，请更换图片后重新提交',
            targetType: 'credential',
            targetId: bizId,
          });
          return true;
        }
        default:
          // 无自动处置句柄：保留 RISKY 任务供管理端 media-checks 人工处置 + 建治理工单
          this.logger.warn(`mediaCheck bizType=${bizType} no reject handler; bizId=${bizId}`);
          await this.prisma.moderationRecord
            ?.create({
              data: {
                targetType: bizType,
                targetId: bizId,
                reason: `${reason}（需人工处置）`,
                status: 'PENDING',
                targetPublisherScope: 'PLATFORM',
              },
            })
            .catch((e: unknown) =>
              this.logger.warn(
                `mediaCheck manual task record failed: ${e instanceof Error ? e.message : String(e)}`,
              ),
            );
          return false;
      }
    } catch (e) {
      this.logger.error(
        `mediaCheck auto reject failed biz=${bizType}:${bizId}: ${e instanceof Error ? e.message : String(e)}`,
      );
      return false;
    }
  }

  private async resolveUserIdByAnonId(anonId: string): Promise<string | null> {
    try {
      const profile = await this.prisma.anonymousProfile?.findUnique({
        where: { anonId },
        select: { userId: true },
      });
      return profile?.userId ?? null;
    } catch {
      return null;
    }
  }

  private async resolveNotifyUserId(identityId: string): Promise<string | null> {
    try {
      const user = await this.prisma.user?.findUnique({
        where: { id: identityId },
        select: { id: true },
      });
      if (user?.id) return user.id;
    } catch {
      /* 继续按匿名身份解析 */
    }
    return this.resolveUserIdByAnonId(identityId);
  }

  private async notifyOwner(
    userId: string | null,
    input: { title: string; content: string; targetType: string; targetId: string; extraId?: string },
  ): Promise<void> {
    if (!userId) return;
    try {
      if (this.notification) {
        await this.notification.create({
          userId,
          type: NotificationType.MEDIA_TAKEDOWN,
          title: input.title,
          content: input.content,
          targetType: input.targetType,
          targetId: input.targetId,
          ...(input.extraId ? { extraId: input.extraId } : {}),
        });
        return;
      }
      await this.prisma.notification?.create({
        data: {
          userId,
          type: NotificationType.MEDIA_TAKEDOWN,
          title: input.title,
          content: input.content,
          targetType: input.targetType,
          targetId: input.targetId,
          ...(input.extraId ? { extraId: input.extraId } : {}),
        },
      });
    } catch (e) {
      this.logger.warn(
        `mediaCheck notify failed user=${userId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  private async recordAutoTakedownAudit(task: MediaTaskLike): Promise<void> {
    try {
      await this.prisma.adminAuditLog?.create({
        data: {
          action: 'media_check.auto_takedown',
          targetType: task.bizType,
          targetId: task.bizId,
          details: {
            bizType: task.bizType,
            bizId: task.bizId,
            mediaUrl: task.mediaUrl,
            type: task.type,
          } as Prisma.InputJsonValue,
        },
      });
    } catch (e) {
      this.logger.warn(
        `mediaCheck audit failed biz=${task.bizType}:${task.bizId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
