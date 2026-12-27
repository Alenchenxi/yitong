import { HttpStatus } from '@nestjs/common';
import {
  BottleWalletAsset,
  BottleWalletSource,
  MemberAutoRenewStatus,
  MemberRenewStatus,
  Prisma,
} from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { creditBeansTx, loadWalletTx } from '../drift-bottle/bottle-wallet.util';
import { BOTTLE_FULL_ERROR_CODES } from '../drift-bottle/drift-bottle.constants';
import { MEMBER_ERROR_CODES } from './member.constants';

// P24-06 会员履约 / 退款回滚公共事务逻辑（PaymentService 调用；单测可直接调用）
// 会员状态复用 User.vipLevel / User.vipExpireAt；赠豆写入漂流瓶钱包（真实 uid 归属表，仅服务端关联）。

export const MEMBER_BEAN_LOG_PREFIX = 'member:';
export const MEMBER_REFUND_LOG_PREFIX = 'member_refund:';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ApplyMemberVipResult {
  planCode: string;
  planName: string;
  days: number;
  bonusBeans: number;
  expiresAt: Date;
  idempotent: boolean;
}

// 履约：延长会员有效期（续费累加：从 max(now, 当前到期日) 起算）+ 赠豆（幂等键 member:<orderId>）。
// 同一订单重放时按赠豆流水幂等键识别，直接返回当前状态不再重复延长/赠豆。
export async function applyMemberVipTx(
  tx: Prisma.TransactionClient,
  params: { orderId: string; userId: string; planCode: string; now?: Date },
): Promise<ApplyMemberVipResult> {
  const now = params.now ?? new Date();
  const plan = await tx.vipPlan.findUnique({ where: { code: params.planCode } });
  if (!plan || !plan.enabled) {
    throw new BizException(MEMBER_ERROR_CODES.PLAN_NOT_FOUND, '会员档位不存在或已下架', HttpStatus.NOT_FOUND);
  }
  if (plan.days <= 0) {
    throw new BizException(MEMBER_ERROR_CODES.PLAN_NOT_FOUND, '会员档位无效', HttpStatus.CONFLICT);
  }
  const user = await tx.user.findUnique({
    where: { id: params.userId },
    select: { id: true, vipLevel: true, vipExpireAt: true },
  });
  if (!user) {
    throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
  }
  const markerKey = `${MEMBER_BEAN_LOG_PREFIX}${params.orderId}`;
  const applied = await tx.bottleWalletLog.findUnique({
    where: { idempotencyKey: markerKey },
    select: { id: true },
  });
  if (applied) {
    return {
      planCode: plan.code,
      planName: plan.name,
      days: plan.days,
      bonusBeans: plan.bonusBeans,
      expiresAt: user.vipExpireAt ?? now,
      idempotent: true,
    };
  }
  const baseMs =
    user.vipExpireAt && user.vipExpireAt.getTime() > now.getTime()
      ? user.vipExpireAt.getTime()
      : now.getTime();
  const expiresAt = new Date(baseMs + plan.days * DAY_MS);
  await tx.user.update({
    where: { id: params.userId },
    data: {
      vipLevel: Math.max(1, user.vipLevel ?? 0),
      vipExpireAt: expiresAt,
    },
  });
  if (plan.bonusBeans > 0) {
    await creditBeansTx(tx, params.userId, plan.bonusBeans, {
      source: BottleWalletSource.RECHARGE,
      idempotencyKey: markerKey,
      refType: 'payment_order',
      refId: params.orderId,
      remark: `会员开通赠送：${plan.name}`,
      now,
    });
  } else {
    // 无赠豆档位也写 0 差额标记流水，保证同一订单重放幂等
    const wallet = await loadWalletTx(tx, params.userId, now);
    await tx.bottleWalletLog.create({
      data: {
        userId: params.userId,
        asset: BottleWalletAsset.BEAN,
        delta: 0,
        balanceAfter: wallet.beanPerm + wallet.beanTemp,
        source: BottleWalletSource.RECHARGE,
        idempotencyKey: markerKey,
        refType: 'payment_order',
        refId: params.orderId,
        remark: `会员开通：${plan.name}`,
      },
    });
  }
  return {
    planCode: plan.code,
    planName: plan.name,
    days: plan.days,
    bonusBeans: plan.bonusBeans,
    expiresAt,
    idempotent: false,
  };
}

// 退款回滚（仅平台侧自动退款触发）：回收本单赠豆 + 回退会员天数（幂等键 member_refund:<orderId>）
export async function reverseMemberVipTx(
  tx: Prisma.TransactionClient,
  params: { orderId: string; userId: string; planCode: string | null; now?: Date },
): Promise<void> {
  const now = params.now ?? new Date();
  if (!params.planCode) return;
  const refundKey = `${MEMBER_REFUND_LOG_PREFIX}${params.orderId}`;
  const existing = await tx.bottleWalletLog.findUnique({
    where: { idempotencyKey: refundKey },
    select: { id: true },
  });
  if (existing) return;
  const plan = await tx.vipPlan.findUnique({ where: { code: params.planCode } });
  if (!plan) return;

  // 1) 回收本单赠送的永久豆（最多回收已发放数量，不产生负余额）
  const grantedLog = await tx.bottleWalletLog.findUnique({
    where: { idempotencyKey: `${MEMBER_BEAN_LOG_PREFIX}${params.orderId}` },
    select: { delta: true },
  });
  const granted = grantedLog && grantedLog.delta > 0 ? grantedLog.delta : 0;
  const wallet = await loadWalletTx(tx, params.userId, now);
  const revoke = Math.min(wallet.beanPerm, granted);
  if (revoke > 0) {
    const updated = await tx.bottleWallet.updateMany({
      where: { userId: params.userId, beanPerm: wallet.beanPerm, beanTemp: wallet.beanTemp, flyCard: wallet.flyCard },
      data: { beanPerm: wallet.beanPerm - revoke },
    });
    if (updated.count !== 1) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.WALLET_CONFLICT, '钱包余额已变化，请重试', HttpStatus.CONFLICT);
    }
  }
  await tx.bottleWalletLog.create({
    data: {
      userId: params.userId,
      asset: BottleWalletAsset.BEAN,
      delta: -revoke,
      balanceAfter: wallet.beanPerm - revoke + wallet.beanTemp,
      source: BottleWalletSource.REFUND,
      idempotencyKey: refundKey,
      refType: 'payment_order',
      refId: params.orderId,
      remark: `会员订单退款回滚：${plan.name}`,
    },
  });

  // 2) 回退会员有效期（从当前到期时间往前扣；扣到已过期则清空会员态）
  const user = await tx.user.findUnique({
    where: { id: params.userId },
    select: { vipLevel: true, vipExpireAt: true },
  });
  if (!user || !user.vipExpireAt) return;
  const remainMs = user.vipExpireAt.getTime() - now.getTime();
  if (remainMs <= 0) {
    await tx.user.update({ where: { id: params.userId }, data: { vipLevel: 0 } });
    return;
  }
  const nextMs = user.vipExpireAt.getTime() - plan.days * DAY_MS;
  if (nextMs <= now.getTime()) {
    await tx.user.update({ where: { id: params.userId }, data: { vipLevel: 0, vipExpireAt: null } });
  } else {
    await tx.user.update({ where: { id: params.userId }, data: { vipExpireAt: new Date(nextMs) } });
  }
}

// P25 自动续费订单退款回滚（平台侧自动退款触发，在 reverseMemberVipTx 之后调用）：
// 续费记录置 REFUNDED；合同按回滚后剩余会员期重算下次扣款日，已无有效期则自动关闭合同避免立即再次扣款。
export async function reverseMemberRenewTx(
  tx: Prisma.TransactionClient,
  params: { orderId: string; renewRecordId?: string | null; now?: Date },
): Promise<void> {
  const now = params.now ?? new Date();
  const record = params.renewRecordId
    ? await tx.memberRenewRecord.findUnique({ where: { id: params.renewRecordId } })
    : await tx.memberRenewRecord.findFirst({
        where: { orderId: params.orderId },
        orderBy: { createdAt: 'desc' },
      });
  if (!record || record.status === MemberRenewStatus.REFUNDED) return;
  await tx.memberRenewRecord.update({
    where: { id: record.id },
    data: {
      status: MemberRenewStatus.REFUNDED,
      failureReason: `续费订单退款回滚：${params.orderId}`.slice(0, 500),
      nextRetryAt: null,
    },
  });
  const contract = await tx.memberAutoRenewContract.findUnique({ where: { id: record.contractId } });
  if (!contract || contract.status !== MemberAutoRenewStatus.ACTIVE) return;
  const user = await tx.user.findUnique({
    where: { id: record.userId },
    select: { vipExpireAt: true },
  });
  const expireAt = user?.vipExpireAt ?? null;
  if (expireAt && expireAt.getTime() > now.getTime()) {
    await tx.memberAutoRenewContract.update({
      where: { id: contract.id },
      data: { nextChargeAt: expireAt },
    });
    return;
  }
  await tx.memberAutoRenewContract.update({
    where: { id: contract.id },
    data: {
      status: MemberAutoRenewStatus.CANCELLED,
      cancelledAt: now,
      cancelReason: 'renewal_refunded',
      nextChargeAt: null,
      nextRetryAt: null,
    },
  });
}
