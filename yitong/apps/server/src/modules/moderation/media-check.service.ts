import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MediaCheckStatus, MediaCheckTask, MediaCheckType, Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfessionService } from '../confession/confession.service';
import { TreeholeService } from '../treehole/treehole.service';
import { ModerationService } from './moderation.service';

type ApplyEffect = 'approved' | 'rejected' | 'pending';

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
  private async applyOutcome(
    task: Pick<MediaCheckTask, 'bizType' | 'bizId'>,
  ): Promise<ApplyEffect> {
    const siblings = await this.prisma.mediaCheckTask.findMany({
      where: { bizType: task.bizType, bizId: task.bizId },
      select: { status: true },
    });
    const statuses = siblings.map((s) => s.status);
    if (statuses.includes(MediaCheckStatus.RISKY)) {
      if (task.bizType === 'post') {
        await this.confession?.onMediaCheckRejected(task.bizId, '图片审核未通过');
      } else if (task.bizType === 'anon_post') {
        await this.treehole?.onMediaCheckRejected(task.bizId, '图片审核未通过');
      } else {
        this.logger.warn(`mediaCheck bizType=${task.bizType} no reject handler; bizId=${task.bizId}`);
      }
      return 'rejected';
    }
    const allApproved =
      statuses.length > 0 && statuses.every((s) => s === MediaCheckStatus.APPROVED);
    if (!allApproved) return 'pending';
    if (task.bizType === 'post') {
      await this.confession?.onMediaCheckApproved(task.bizId);
    } else if (task.bizType === 'anon_post') {
      await this.treehole?.onMediaCheckApproved(task.bizId);
    } else {
      this.logger.warn(`mediaCheck bizType=${task.bizType} no approve handler; bizId=${task.bizId}`);
    }
    return 'approved';
  }
}
