import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  MemberAutoRenewStatus,
  MemberRenewStatus,
  PayChannel,
  PayScene,
  PayStatus,
} from '@prisma/client';
import crypto from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import { isVipActive } from '../../common/profile/profile.util';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { WxAutoRenewService } from '../payment/wx-auto-renew.service';
import { MEMBER_AUTO_RENEW_RULES, MEMBER_ERROR_CODES } from './member.constants';
import { applyMemberVipTx } from './member.util';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function formatShanghaiDate(ts: number): string {
  return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export interface AutoRenewRecordVo {
  id: string;
  planCode: string;
  amount: string;
  status: string;
  attempt: number;
  scheduledFor: string;
  chargedAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface AutoRenewStatusVo {
  enabled: boolean;
  status: string;
  planCode: string | null;
  planName: string | null;
  amount: string | null;
  days: number | null;
  bonusBeans: number | null;
  contractNo: string | null;
  signedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  nextChargeAt: string | null;
  nextChargeDate: string | null;
  retryCount: number;
  nextRetryAt: string | null;
  lastFailureReason: string | null;
  lastOrderId: string | null;
  mockMode: boolean;
  records: AutoRenewRecordVo[];
}

export interface EnableAutoRenewResult {
  autoRenew: AutoRenewStatusVo;
  orderId: string | null;
  charged: boolean;
  failureReason: string | null;
  mock: boolean;
}

interface RenewPlanRow {
  code: string;
  name: string;
  days: number;
  price: { toString(): string };
  bonusBeans: number;
  autoRenew: boolean;
  enabled: boolean;
}

interface ContractRow {
  id: string;
  userId: string;
  planCode: string;
  status: MemberAutoRenewStatus;
  contractNo: string;
  wxContractId: string | null;
  nextChargeAt: Date | null;
  nextRetryAt: Date | null;
}

interface RenewRecordRow {
  id: string;
  contractId: string;
  userId: string;
  planCode: string;
  amount: { toString(): string };
  status: MemberRenewStatus;
  attempt: number;
  nextRetryAt: Date | null;
}

export interface RenewProcessResult {
  success: boolean;
  orderId: string | null;
  failureReason: string | null;
}

@Injectable()
export class MemberAutoRenewService {
  private readonly logger = new Logger(MemberAutoRenewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notification: NotificationService,
    private readonly wxAutoRenew: WxAutoRenewService,
  ) {}

  async getStatus(uid: string): Promise<AutoRenewStatusVo> {
    const [contract, records] = await Promise.all([
      this.prisma.memberAutoRenewContract.findUnique({ where: { userId: uid } }),
      this.prisma.memberRenewRecord.findMany({
        where: { userId: uid },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);
    const plan = contract
      ? await this.prisma.vipPlan.findUnique({ where: { code: contract.planCode } })
      : null;
    return this.toStatusVo(contract, plan, records);
  }

  // 开启自动续费：校验档位 -> 委托代扣签约（dev mock / 真实 / prod 缺凭证 90003）->
  // 已是有效会员仅签约并以下次到期日为扣款日；非会员/已过期则立即扣首期（同一费率与赠豆）。
  async enable(uid: string, planCode: string, now: Date = new Date()): Promise<EnableAutoRenewResult> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, openid: true, vipLevel: true, vipExpireAt: true, deletedAt: true },
    });
    if (!user || user.deletedAt) throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    const plan = await this.prisma.vipPlan.findUnique({ where: { code: planCode } });
    if (!plan || !plan.enabled) {
      throw new BizException(MEMBER_ERROR_CODES.PLAN_NOT_FOUND, '会员档位不存在或已下架', HttpStatus.NOT_FOUND);
    }
    if (!plan.autoRenew) {
      throw new BizException(
        MEMBER_ERROR_CODES.AUTO_RENEW_PLAN_UNSUPPORTED,
        '该会员档位暂不支持自动续费',
        HttpStatus.BAD_REQUEST,
      );
    }
    const existing = await this.prisma.memberAutoRenewContract.findUnique({ where: { userId: uid } });
    const reuseContractNo = existing && existing.status === MemberAutoRenewStatus.ACTIVE;
    const contractNo = reuseContractNo
      ? existing.contractNo
      : `AR${now.getTime().toString(36)}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    if (this.wxAutoRenew.isReady() && !user.openid) {
      throw new BizException(90003, '用户 openid 缺失，无法签约自动续费', HttpStatus.SERVICE_UNAVAILABLE);
    }
    // 签约（真实路径缺凭证在 prod 抛 90003；dev mock 直接成功）
    const signed = await this.wxAutoRenew.signContract({
      contractCode: contractNo,
      openid: user.openid ?? '',
      userId: uid,
      planCode: plan.code,
      displayAccount: `${plan.name}自动续费`,
    });

    const activeVip = isVipActive(user, now);
    const initialNextChargeAt = activeVip ? (user.vipExpireAt ?? now) : now;
    const contract = existing
      ? await this.prisma.memberAutoRenewContract.update({
          where: { id: existing.id },
          data: {
            planCode: plan.code,
            status: MemberAutoRenewStatus.ACTIVE,
            contractNo: signed.contractCode,
            wxContractId: signed.wxContractId,
            signedAt: now,
            cancelledAt: null,
            cancelReason: null,
            nextChargeAt: initialNextChargeAt,
            retryCount: 0,
            nextRetryAt: null,
            lastFailureAt: null,
            lastFailureReason: null,
          },
        })
      : await this.prisma.memberAutoRenewContract.create({
          data: {
            userId: uid,
            planCode: plan.code,
            status: MemberAutoRenewStatus.ACTIVE,
            contractNo: signed.contractCode,
            wxContractId: signed.wxContractId,
            signedAt: now,
            nextChargeAt: initialNextChargeAt,
          },
        });

    let orderId: string | null = null;
    let charged = false;
    let failureReason: string | null = null;

    if (activeVip) {
      // 有效会员仅签约，下次续费日为当前到期日（不立即扣款）
    } else {
      // 非会员/已过期：立即扣首期开通并签约（失败时进入重试队列）
      const cycleKey = `initial:${contract.id}:${now.getTime()}`;
      let record: RenewRecordRow;
      try {
        record = await this.prisma.memberRenewRecord.create({
          data: {
            contractId: contract.id,
            userId: uid,
            planCode: plan.code,
            cycleKey,
            amount: plan.price,
            status: MemberRenewStatus.PENDING,
            attempt: 1,
            scheduledFor: now,
          },
        });
      } catch (e: unknown) {
        const code = (e as { code?: string })?.code;
        if (code !== 'P2002') throw e;
        const existed = await this.prisma.memberRenewRecord.findUnique({
          where: { contractId_cycleKey: { contractId: contract.id, cycleKey } },
        });
        if (!existed) throw e;
        record = existed;
      }
      const contractForCharge: ContractRow = {
        ...contract,
        planCode: plan.code,
        nextChargeAt: contract.nextChargeAt ?? now,
      };
      const result = await this.processRenewRecord(contractForCharge, record, now);
      if (result) {
        orderId = result.orderId;
        charged = result.success;
        failureReason = result.failureReason;
      }
    }

    await this.safeNotify({
      userId: uid,
      type: NotificationType.MEMBER_AUTO_RENEW_ON,
      title: '会员 · 自动续费已开启',
      content: `已开启${plan.name}自动续费，到期前将自动扣款 ¥${plan.price.toString()}${isVipActive(user, now) && user.vipExpireAt ? `，下次续费日 ${formatShanghaiDate(user.vipExpireAt.getTime())}` : ''}，可随时关闭`,
      targetType: 'member_vip',
      targetId: contract.id,
      dedupKey: `member_auto_renew_on:${contract.id}:${signed.contractCode}:${now.getTime()}`,
    });

    return {
      autoRenew: await this.getStatus(uid),
      orderId,
      charged,
      failureReason,
      mock: signed.mock,
    };
  }

  // 关闭自动续费：本地合同置 CANCELLED、取消未完成续费记录（关闭后不再续费），尽力通知微信解约
  async disable(uid: string, reason?: string, now: Date = new Date()): Promise<AutoRenewStatusVo> {
    const contract = await this.prisma.memberAutoRenewContract.findUnique({ where: { userId: uid } });
    if (!contract || contract.status !== MemberAutoRenewStatus.ACTIVE) {
      return this.getStatus(uid);
    }
    try {
      await this.wxAutoRenew.terminateContract({
        contractCode: contract.contractNo,
        wxContractId: contract.wxContractId,
        reason: reason || 'user_closed',
      });
    } catch (e: unknown) {
      this.logger.warn(`auto renew terminate failed (local cancel continues): ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.memberAutoRenewContract.update({
        where: { id: contract.id },
        data: {
          status: MemberAutoRenewStatus.CANCELLED,
          cancelledAt: now,
          cancelReason: reason || 'user_closed',
          nextChargeAt: null,
          nextRetryAt: null,
        },
      });
      await tx.memberRenewRecord.updateMany({
        where: {
          contractId: contract.id,
          status: { in: [MemberRenewStatus.PENDING, MemberRenewStatus.FAILED] },
        },
        data: { status: MemberRenewStatus.CANCELLED, nextRetryAt: null },
      });
    });
    await this.safeNotify({
      userId: uid,
      type: NotificationType.MEMBER_AUTO_RENEW_OFF,
      title: '会员 · 自动续费已关闭',
      content: '自动续费已关闭，当前会员到期后将不再自动扣款',
      targetType: 'member_vip',
      targetId: contract.id,
      dedupKey: `member_auto_renew_off:${contract.id}:${now.getTime()}`,
    });
    return this.getStatus(uid);
  }

  // 定时续费扣款任务：每小时检查到期前 24h 内 / 已到扣款日的 ACTIVE 合同 + 到期重试记录
  @Cron('10 * * * *', { timeZone: 'Asia/Shanghai' })
  async handleAutoRenewCharges(): Promise<void> {
    try {
      const r = await this.chargeDueContracts();
      if (r.processed > 0) {
        this.logger.log(`auto renew charges: processed=${r.processed} success=${r.success} failed=${r.failed}`);
      }
    } catch (e: unknown) {
      this.logger.warn(`auto renew charge task failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async chargeDueContracts(
    now: Date = new Date(),
  ): Promise<{ processed: number; success: number; failed: number }> {
    const advanceMs = MEMBER_AUTO_RENEW_RULES.ADVANCE_HOURS * HOUR_MS;
    const dueBefore = new Date(now.getTime() + advanceMs);
    const contracts = await this.prisma.memberAutoRenewContract.findMany({
      where: {
        status: MemberAutoRenewStatus.ACTIVE,
        OR: [
          { nextChargeAt: { not: null, lte: dueBefore } },
          { nextRetryAt: { not: null, lte: now } },
        ],
      },
      orderBy: [{ nextChargeAt: 'asc' }],
      take: 50,
    });
    let processed = 0;
    let success = 0;
    let failed = 0;
    for (const contract of contracts) {
      try {
        const result = await this.processContractDue(contract as ContractRow, now);
        if (!result) continue;
        processed += 1;
        if (result.success) success += 1;
        else failed += 1;
      } catch (e: unknown) {
        if (e instanceof BizException && e.bizCode === 90003) {
          this.logger.error(`auto renew charge fail-closed (90003) contract=${contract.id}: ${e.message}`);
        } else {
          this.logger.error(
            `auto renew charge failed contract=${contract.id}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
    }
    return { processed, success, failed };
  }

  private async processContractDue(contract: ContractRow, now: Date): Promise<RenewProcessResult | null> {
    // 1) 优先处理到期重试记录
    const retryRecord = await this.prisma.memberRenewRecord.findFirst({
      where: {
        contractId: contract.id,
        status: MemberRenewStatus.FAILED,
        nextRetryAt: { lte: now },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (retryRecord) {
      return this.processRenewRecord(contract, retryRecord as RenewRecordRow, now);
    }
    // 2) 合同下次扣款日未进入到期前窗口则跳过
    const advanceMs = MEMBER_AUTO_RENEW_RULES.ADVANCE_HOURS * HOUR_MS;
    if (!contract.nextChargeAt || contract.nextChargeAt.getTime() > now.getTime() + advanceMs) return null;
    const cycleKey = `cycle:${contract.id}:${formatShanghaiDate(contract.nextChargeAt.getTime())}`;
    const existing = await this.prisma.memberRenewRecord.findUnique({
      where: { contractId_cycleKey: { contractId: contract.id, cycleKey } },
    });
    let record: RenewRecordRow | null = existing as RenewRecordRow | null;
    if (record) {
      if (record.status === MemberRenewStatus.FAILED) {
        if (!record.nextRetryAt || record.nextRetryAt.getTime() > now.getTime()) return null;
      } else if (record.status !== MemberRenewStatus.PENDING) {
        // 本周期已成功/已取消/已退款：不再重复扣款（幂等）
        if (record.status === MemberRenewStatus.SUCCESS) {
          await this.advanceContractAfterSkippedCycle(contract, record, now);
        }
        return null;
      }
    } else {
      const plan = await this.prisma.vipPlan.findUnique({ where: { code: contract.planCode } });
      if (!plan || !plan.enabled || !plan.autoRenew) {
        await this.cancelContractUnavailable(contract, 'plan_unavailable', now);
        return null;
      }
      try {
        record = (await this.prisma.memberRenewRecord.create({
          data: {
            contractId: contract.id,
            userId: contract.userId,
            planCode: contract.planCode,
            cycleKey,
            amount: plan.price,
            status: MemberRenewStatus.PENDING,
            attempt: 1,
            scheduledFor: contract.nextChargeAt,
          },
        })) as RenewRecordRow;
      } catch (e: unknown) {
        if ((e as { code?: string })?.code !== 'P2002') throw e;
        const raced = await this.prisma.memberRenewRecord.findUnique({
          where: { contractId_cycleKey: { contractId: contract.id, cycleKey } },
        });
        if (!raced) throw e;
        record = raced as RenewRecordRow;
      }
    }
    return this.processRenewRecord(contract, record, now);
  }

  // 已成功周期仍挂在 nextChargeAt 上（异常状态）：顺延到用户最新到期日，不再扣款
  private async advanceContractAfterSkippedCycle(contract: ContractRow, record: RenewRecordRow, now: Date): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: contract.userId },
      select: { vipExpireAt: true },
    });
    const expireAt = user?.vipExpireAt && user.vipExpireAt.getTime() > now.getTime() ? user.vipExpireAt : null;
    if (!expireAt) return;
    if (!contract.nextChargeAt || expireAt.getTime() > contract.nextChargeAt.getTime()) {
      await this.prisma.memberAutoRenewContract.update({
        where: { id: contract.id },
        data: { nextChargeAt: expireAt },
      });
    }
  }

  private async cancelContractUnavailable(contract: ContractRow, cancelReason: string, now: Date): Promise<void> {
    await this.prisma.memberAutoRenewContract.update({
      where: { id: contract.id },
      data: {
        status: MemberAutoRenewStatus.CANCELLED,
        cancelledAt: now,
        cancelReason,
        nextChargeAt: null,
        nextRetryAt: null,
      },
    });
  }

  private async processRenewRecord(
    contract: ContractRow,
    record: RenewRecordRow,
    now: Date,
  ): Promise<RenewProcessResult | null> {
    if (record.status !== MemberRenewStatus.PENDING && record.status !== MemberRenewStatus.FAILED) return null;
    if (record.status === MemberRenewStatus.FAILED && record.nextRetryAt && record.nextRetryAt.getTime() > now.getTime()) {
      return null;
    }
    const currentAttempt = record.attempt;
    // 声明式领取本次尝试：同一记录同一 attempt 只处理一次（幂等）
    const claimed = await this.prisma.memberRenewRecord.updateMany({
      where: { id: record.id, status: record.status, attempt: currentAttempt },
      data: { status: MemberRenewStatus.PENDING, nextRetryAt: null },
    });
    if (claimed.count !== 1) return null;

    const contractNow = await this.prisma.memberAutoRenewContract.findUnique({ where: { id: contract.id } });
    if (!contractNow || contractNow.status !== MemberAutoRenewStatus.ACTIVE) {
      await this.prisma.memberRenewRecord.update({
        where: { id: record.id },
        data: { status: MemberRenewStatus.CANCELLED, nextRetryAt: null, failureReason: '自动续费已关闭，取消本次扣款' },
      });
      return null;
    }

    const plan = await this.prisma.vipPlan.findUnique({ where: { code: record.planCode } });
    if (!plan || !plan.enabled || !plan.autoRenew) {
      await this.prisma.$transaction(async (tx) => {
        await tx.memberRenewRecord.update({
          where: { id: record.id },
          data: { status: MemberRenewStatus.CANCELLED, nextRetryAt: null, failureReason: '会员档位不存在或已关闭自动续费' },
        });
        await tx.memberAutoRenewContract.update({
          where: { id: contract.id },
          data: {
            status: MemberAutoRenewStatus.CANCELLED,
            cancelledAt: now,
            cancelReason: 'plan_unavailable',
            nextChargeAt: null,
            nextRetryAt: null,
          },
        });
      });
      return { success: false, orderId: null, failureReason: '会员档位不存在或已关闭自动续费' };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: record.userId },
      select: { id: true, openid: true, vipLevel: true, vipExpireAt: true, deletedAt: true },
    });
    if (!user || user.deletedAt) {
      await this.prisma.$transaction(async (tx) => {
        await tx.memberRenewRecord.update({
          where: { id: record.id },
          data: { status: MemberRenewStatus.CANCELLED, nextRetryAt: null, failureReason: '用户不存在或已注销' },
        });
        await tx.memberAutoRenewContract.update({
          where: { id: contract.id },
          data: {
            status: MemberAutoRenewStatus.CANCELLED,
            cancelledAt: now,
            cancelReason: 'user_unavailable',
            nextChargeAt: null,
            nextRetryAt: null,
          },
        });
      });
      return { success: false, orderId: null, failureReason: '用户不存在或已注销' };
    }
    // prod 缺委托代扣凭证 fail-closed 90003（dev 走 mock）
    if (process.env.NODE_ENV === 'production' && !this.wxAutoRenew.isReady()) {
      throw new BizException(90003, '微信委托代扣凭证未配置，无法自动续费', HttpStatus.SERVICE_UNAVAILABLE);
    }

    const order = await this.prisma.paymentOrder.create({
      data: {
        scene: PayScene.MEMBER_VIP,
        channel: PayChannel.WXPAY_V3,
        userId: record.userId,
        vipPlanCode: plan.code,
        amount: plan.price,
        status: PayStatus.PENDING,
        autoRenew: true,
        renewContractId: contract.id,
        renewRecordId: record.id,
      },
    });

    let charge: { success: boolean; transactionId?: string; failureReason?: string; mock: boolean };
    try {
      charge = await this.wxAutoRenew.chargeContract({
        contractCode: contract.contractNo,
        wxContractId: contract.wxContractId,
        outTradeNo: order.id,
        amountFen: Math.round(Number(plan.price.toString()) * 100),
        description: `会员自动续费-${plan.name}`,
        openid: user.openid ?? '',
      });
    } catch (e: unknown) {
      if (e instanceof BizException && e.bizCode === 90003) throw e;
      charge = { success: false, failureReason: e instanceof Error ? e.message : String(e), mock: false };
    }

    if (charge.success) {
      const applied = await this.prisma.$transaction(async (tx) => {
        const orderClaimed = await tx.paymentOrder.updateMany({
          where: { id: order.id, status: PayStatus.PENDING },
          data: {
            status: PayStatus.PAID,
            paidAt: now,
            wxTransactionId: charge.transactionId ?? null,
            fulfillmentApplied: true,
          },
        });
        if (orderClaimed.count !== 1) return null;
        const res = await applyMemberVipTx(tx, {
          orderId: order.id,
          userId: record.userId,
          planCode: plan.code,
          now,
        });
        await tx.memberRenewRecord.update({
          where: { id: record.id },
          data: {
            status: MemberRenewStatus.SUCCESS,
            orderId: order.id,
            chargedAt: now,
            failedAt: null,
            failureReason: null,
            nextRetryAt: null,
          },
        });
        await tx.memberAutoRenewContract.update({
          where: { id: contract.id },
          data: {
            nextChargeAt: res.expiresAt,
            retryCount: 0,
            nextRetryAt: null,
            lastOrderId: order.id,
            lastFailureAt: null,
            lastFailureReason: null,
          },
        });
        return res;
      });
      if (applied) {
        const expireDate = formatShanghaiDate(applied.expiresAt.getTime());
        await this.safeNotify({
          userId: record.userId,
          type: NotificationType.MEMBER_RENEWED,
          title: '会员 · 自动续费成功',
          content: `已自动续费${applied.planName}，有效期至 ${expireDate}${applied.bonusBeans > 0 ? `，赠送 ${applied.bonusBeans} 校园豆` : ''}`,
          targetType: 'member_vip',
          targetId: order.id,
          dedupKey: `member_renewed:${record.id}`,
        });
      }
      return { success: true, orderId: order.id, failureReason: null };
    }

    // 扣款失败：记录失败原因 + 退避重试；达到上限停止自动续费（EXHAUSTED），会员到期自然回落
    const failureReason = (charge.failureReason || '自动续费扣款失败').slice(0, 500);
    const maxAttempts = MEMBER_AUTO_RENEW_RULES.MAX_ATTEMPTS;
    const finalAttempt = currentAttempt >= maxAttempts;
    const backoffList = MEMBER_AUTO_RENEW_RULES.RETRY_BACKOFF_HOURS;
    const backoffHours = backoffList[Math.min(Math.max(currentAttempt - 1, 0), backoffList.length - 1)] ?? 24;
    const nextRetryAt = finalAttempt ? null : new Date(now.getTime() + backoffHours * HOUR_MS);

    await this.prisma.$transaction(async (tx) => {
      await tx.paymentOrder.updateMany({
        where: { id: order.id, status: PayStatus.PENDING },
        data: { status: PayStatus.CLOSED, refundReason: `自动续费扣款失败：${failureReason}`.slice(0, 500) },
      });
      await tx.memberRenewRecord.update({
        where: { id: record.id },
        data: {
          status: MemberRenewStatus.FAILED,
          orderId: order.id,
          failedAt: now,
          failureReason,
          nextRetryAt,
          attempt: finalAttempt ? currentAttempt : currentAttempt + 1,
        },
      });
      await tx.memberAutoRenewContract.update({
        where: { id: contract.id },
        data: finalAttempt
          ? {
              status: MemberAutoRenewStatus.EXHAUSTED,
              cancelledAt: now,
              cancelReason: 'renewal_failed',
              nextChargeAt: null,
              nextRetryAt: null,
              retryCount: currentAttempt,
              lastFailureAt: now,
              lastFailureReason: failureReason,
              lastOrderId: order.id,
            }
          : {
              retryCount: currentAttempt,
              nextRetryAt,
              lastFailureAt: now,
              lastFailureReason: failureReason,
              lastOrderId: order.id,
            },
      });
    });

    const retryText = nextRetryAt ? `，将于 ${formatShanghaiDate(nextRetryAt.getTime())} 自动重试` : '';
    await this.safeNotify({
      userId: record.userId,
      type: NotificationType.MEMBER_RENEW_FAILED,
      title: finalAttempt ? '会员 · 自动续费已停止' : '会员 · 自动续费扣款失败',
      content: finalAttempt
        ? `自动续费扣款失败：${failureReason}。${MEMBER_AUTO_RENEW_RULES.RETRY_EXHAUSTED_TEXT}，可手动续费`
        : `自动续费扣款失败（第 ${currentAttempt} 次）：${failureReason}${retryText}`,
      targetType: 'member_vip',
      targetId: record.id,
      dedupKey: `member_renew_failed:${record.id}:${currentAttempt}`,
    });

    return { success: false, orderId: order.id, failureReason };
  }

  private toStatusVo(
    contract: {
      status: MemberAutoRenewStatus;
      planCode: string;
      contractNo: string;
      signedAt: Date;
      cancelledAt: Date | null;
      cancelReason: string | null;
      nextChargeAt: Date | null;
      retryCount: number;
      nextRetryAt: Date | null;
      lastFailureReason: string | null;
      lastOrderId: string | null;
    } | null,
    plan: { name: string; price: { toString(): string }; days: number; bonusBeans: number } | null,
    records: Array<{
      id: string;
      planCode: string;
      amount: { toString(): string };
      status: MemberRenewStatus;
      attempt: number;
      scheduledFor: Date;
      chargedAt: Date | null;
      failedAt: Date | null;
      failureReason: string | null;
      createdAt: Date;
    }>,
  ): AutoRenewStatusVo {
    return {
      enabled: !!contract && contract.status === MemberAutoRenewStatus.ACTIVE,
      status: contract?.status ?? 'NONE',
      planCode: contract?.planCode ?? null,
      planName: plan?.name ?? null,
      amount: plan ? plan.price.toString() : null,
      days: plan?.days ?? null,
      bonusBeans: plan?.bonusBeans ?? null,
      contractNo: contract?.contractNo ?? null,
      signedAt: contract ? contract.signedAt.toISOString() : null,
      cancelledAt: contract?.cancelledAt ? contract.cancelledAt.toISOString() : null,
      cancelReason: contract?.cancelReason ?? null,
      nextChargeAt: contract?.nextChargeAt ? contract.nextChargeAt.toISOString() : null,
      nextChargeDate: contract?.nextChargeAt ? formatShanghaiDate(contract.nextChargeAt.getTime()) : null,
      retryCount: contract?.retryCount ?? 0,
      nextRetryAt: contract?.nextRetryAt ? contract.nextRetryAt.toISOString() : null,
      lastFailureReason: contract?.lastFailureReason ?? null,
      lastOrderId: contract?.lastOrderId ?? null,
      mockMode: !this.wxAutoRenew.isReady(),
      records: records.map((r) => ({
        id: r.id,
        planCode: r.planCode,
        amount: r.amount.toString(),
        status: r.status,
        attempt: r.attempt,
        scheduledFor: r.scheduledFor.toISOString(),
        chargedAt: r.chargedAt ? r.chargedAt.toISOString() : null,
        failedAt: r.failedAt ? r.failedAt.toISOString() : null,
        failureReason: r.failureReason,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  private async safeNotify(params: Parameters<NotificationService['createOnce']>[0]): Promise<void> {
    try {
      await this.notification.createOnce(params);
    } catch (e: unknown) {
      this.logger.warn(`auto renew notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
