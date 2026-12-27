import { HttpStatus } from '@nestjs/common';
import { BottlePackageKind, BottleWalletAsset, BottleWalletSource, Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { BOTTLE_FULL_ERROR_CODES, nextShanghaiFourAm } from './drift-bottle.constants';

// P24-03 漂流瓶钱包公共事务逻辑（payment 履约 / 钱包服务 / 匹配 / 秋波 / 掉马共用）
// 归属表可落真实 uid（仅服务端关联）；所有对外 VO 不返回 userId/openid。

export interface WalletState {
  id: string | null;
  userId: string;
  beanPerm: number;
  beanTemp: number;
  tempExpireAt: Date | null;
  flyCard: number;
}

type WalletDb = Pick<Prisma.TransactionClient, 'bottleWallet' | 'bottleWalletLog'>;

export function walletTotalBeans(wallet: Pick<WalletState, 'beanPerm' | 'beanTemp'>): number {
  return wallet.beanPerm + wallet.beanTemp;
}

export function walletToVo(wallet: WalletState) {
  return {
    beanPerm: wallet.beanPerm,
    beanTemp: wallet.beanTemp,
    beanTotal: walletTotalBeans(wallet),
    tempExpireAt: wallet.tempExpireAt ? wallet.tempExpireAt.toISOString() : null,
    flyCard: wallet.flyCard,
  };
}

function toWalletState(row: {
  id: string;
  userId: string;
  beanPerm: number;
  beanTemp: number;
  tempExpireAt: Date | null;
  flyCard: number;
}): WalletState {
  return {
    id: row.id,
    userId: row.userId,
    beanPerm: row.beanPerm,
    beanTemp: row.beanTemp,
    tempExpireAt: row.tempExpireAt,
    flyCard: row.flyCard,
  };
}

async function findLogByIdempotencyKey(tx: WalletDb, key: string) {
  return tx.bottleWalletLog.findUnique({ where: { idempotencyKey: key }, select: { id: true } });
}

// 读取钱包并惰性清理已过期临时豆（4:00 过期；写 TEMP_EXPIRE 流水，幂等键含过期时间点）
export async function loadWalletTx(
  tx: WalletDb,
  userId: string,
  now: Date = new Date(),
): Promise<WalletState> {
  let row = await tx.bottleWallet.findUnique({ where: { userId } });
  if (!row) {
    row = await tx.bottleWallet.create({
      data: { userId },
    });
  }
  if (row.beanTemp > 0 && row.tempExpireAt && row.tempExpireAt.getTime() <= now.getTime()) {
    const expired = row.beanTemp;
    const nextPerm = row.beanPerm;
    const updated = await tx.bottleWallet.updateMany({
      where: { userId, beanTemp: row.beanTemp, beanPerm: row.beanPerm },
      data: { beanTemp: 0, tempExpireAt: null },
    });
    if (updated.count === 1) {
      const key = `temp_expire:${userId}:${row.tempExpireAt.getTime()}`;
      const existing = await findLogByIdempotencyKey(tx, key);
      if (!existing) {
        try {
          await tx.bottleWalletLog.create({
            data: {
              userId,
              asset: BottleWalletAsset.BEAN,
              delta: -expired,
              balanceAfter: nextPerm,
              source: BottleWalletSource.TEMP_EXPIRE,
              idempotencyKey: key,
              remark: `临时豆过期清零（${expired}）`,
            },
          });
        } catch (e) {
          if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        }
      }
      return { ...toWalletState(row), beanTemp: 0, tempExpireAt: null };
    }
    // 并发修改：重新读取最新值
    row = (await tx.bottleWallet.findUnique({ where: { userId } })) ?? row;
  }
  return toWalletState(row);
}

export interface LedgerExtra {
  source: BottleWalletSource;
  idempotencyKey: string;
  refType?: string;
  refId?: string;
  remark?: string;
  now?: Date;
}

// 增加永久豆（任务奖励 / 补偿等）；幂等键已存在时直接返回当前钱包，不重复入账
export async function creditBeansTx(
  tx: WalletDb,
  userId: string,
  amount: number,
  extra: LedgerExtra,
): Promise<{ wallet: WalletState; idempotent: boolean }> {
  const now = extra.now ?? new Date();
  if (amount <= 0) {
    const wallet = await loadWalletTx(tx, userId, now);
    return { wallet, idempotent: false };
  }
  const existing = await findLogByIdempotencyKey(tx, extra.idempotencyKey);
  if (existing) {
    const wallet = await loadWalletTx(tx, userId, now);
    return { wallet, idempotent: true };
  }
  const wallet = await loadWalletTx(tx, userId, now);
  const nextPerm = wallet.beanPerm + amount;
  const updated = await tx.bottleWallet.updateMany({
    where: { userId, beanPerm: wallet.beanPerm, beanTemp: wallet.beanTemp, flyCard: wallet.flyCard },
    data: { beanPerm: nextPerm },
  });
  if (updated.count !== 1) {
    throw new BizException(BOTTLE_FULL_ERROR_CODES.WALLET_CONFLICT, '钱包余额已变化，请重试', HttpStatus.CONFLICT);
  }
  await tx.bottleWalletLog.create({
    data: {
      userId,
      asset: BottleWalletAsset.BEAN,
      delta: amount,
      balanceAfter: walletTotalBeans(wallet) + amount,
      source: extra.source,
      idempotencyKey: extra.idempotencyKey,
      refType: extra.refType,
      refId: extra.refId,
      remark: extra.remark,
    },
  });
  return {
    wallet: { ...wallet, beanPerm: nextPerm },
    idempotent: false,
  };
}

// 扣豆：优先消耗临时豆（先到期先用），不足报 30020；幂等键已存在时不重复扣减
export async function spendBeansTx(
  tx: WalletDb,
  userId: string,
  cost: number,
  extra: LedgerExtra,
): Promise<{ wallet: WalletState; idempotent: boolean; fromTemp: number; fromPerm: number }> {
  const now = extra.now ?? new Date();
  if (cost <= 0) {
    const wallet = await loadWalletTx(tx, userId, now);
    return { wallet, idempotent: false, fromTemp: 0, fromPerm: 0 };
  }
  const existing = await findLogByIdempotencyKey(tx, extra.idempotencyKey);
  if (existing) {
    const wallet = await loadWalletTx(tx, userId, now);
    return { wallet, idempotent: true, fromTemp: 0, fromPerm: 0 };
  }
  const wallet = await loadWalletTx(tx, userId, now);
  const total = walletTotalBeans(wallet);
  if (total < cost) {
    throw new BizException(BOTTLE_FULL_ERROR_CODES.BEAN_INSUFFICIENT, '校园豆余额不足', HttpStatus.BAD_REQUEST);
  }
  const fromTemp = Math.min(wallet.beanTemp, cost);
  const fromPerm = cost - fromTemp;
  const nextTemp = wallet.beanTemp - fromTemp;
  const nextPerm = wallet.beanPerm - fromPerm;
  const updated = await tx.bottleWallet.updateMany({
    where: { userId, beanPerm: wallet.beanPerm, beanTemp: wallet.beanTemp, flyCard: wallet.flyCard },
    data: {
      beanPerm: nextPerm,
      beanTemp: nextTemp,
      ...(nextTemp === 0 ? { tempExpireAt: null } : {}),
    },
  });
  if (updated.count !== 1) {
    throw new BizException(BOTTLE_FULL_ERROR_CODES.WALLET_CONFLICT, '钱包余额已变化，请重试', HttpStatus.CONFLICT);
  }
  const breakdown = fromTemp > 0 ? `（临时豆 ${fromTemp}${fromPerm > 0 ? ` + 永久豆 ${fromPerm}` : ''}）` : '';
  await tx.bottleWalletLog.create({
    data: {
      userId,
      asset: BottleWalletAsset.BEAN,
      delta: -cost,
      balanceAfter: total - cost,
      source: extra.source,
      idempotencyKey: extra.idempotencyKey,
      refType: extra.refType,
      refId: extra.refId,
      remark: extra.remark ? `${extra.remark}${breakdown}` : breakdown || null,
    },
  });
  return {
    wallet: { ...wallet, beanPerm: nextPerm, beanTemp: nextTemp, tempExpireAt: nextTemp === 0 ? null : wallet.tempExpireAt },
    idempotent: false,
    fromTemp,
    fromPerm,
  };
}

// 扣飞行卡：不足报 30021
export async function spendFlyCardsTx(
  tx: WalletDb,
  userId: string,
  count: number,
  extra: LedgerExtra,
): Promise<{ wallet: WalletState; idempotent: boolean }> {
  const now = extra.now ?? new Date();
  if (count <= 0) {
    const wallet = await loadWalletTx(tx, userId, now);
    return { wallet, idempotent: false };
  }
  const existing = await findLogByIdempotencyKey(tx, extra.idempotencyKey);
  if (existing) {
    const wallet = await loadWalletTx(tx, userId, now);
    return { wallet, idempotent: true };
  }
  const wallet = await loadWalletTx(tx, userId, now);
  if (wallet.flyCard < count) {
    throw new BizException(BOTTLE_FULL_ERROR_CODES.FLY_CARD_INSUFFICIENT, '飞行卡不足', HttpStatus.BAD_REQUEST);
  }
  const nextFly = wallet.flyCard - count;
  const updated = await tx.bottleWallet.updateMany({
    where: { userId, beanPerm: wallet.beanPerm, beanTemp: wallet.beanTemp, flyCard: wallet.flyCard },
    data: { flyCard: nextFly },
  });
  if (updated.count !== 1) {
    throw new BizException(BOTTLE_FULL_ERROR_CODES.WALLET_CONFLICT, '钱包余额已变化，请重试', HttpStatus.CONFLICT);
  }
  await tx.bottleWalletLog.create({
    data: {
      userId,
      asset: BottleWalletAsset.FLY_CARD,
      delta: -count,
      balanceAfter: nextFly,
      source: extra.source,
      idempotencyKey: extra.idempotencyKey,
      refType: extra.refType,
      refId: extra.refId,
      remark: extra.remark,
    },
  });
  return { wallet: { ...wallet, flyCard: nextFly }, idempotent: false };
}

// 豆兑换飞行卡：原子扣豆 + 加飞行卡；幂等键已存在时不重复兑换
export async function exchangeBeansToFlyCardsTx(
  tx: WalletDb,
  params: {
    userId: string;
    count: number;
    costBeans: number;
    idempotencyKey: string;
    now?: Date;
  },
): Promise<{ wallet: WalletState; idempotent: boolean }> {
  const now = params.now ?? new Date();
  const existing = await findLogByIdempotencyKey(tx, params.idempotencyKey);
  if (existing) {
    const wallet = await loadWalletTx(tx, params.userId, now);
    return { wallet, idempotent: true };
  }
  const wallet = await loadWalletTx(tx, params.userId, now);
  const total = walletTotalBeans(wallet);
  if (total < params.costBeans) {
    throw new BizException(BOTTLE_FULL_ERROR_CODES.BEAN_INSUFFICIENT, '校园豆余额不足', HttpStatus.BAD_REQUEST);
  }
  const fromTemp = Math.min(wallet.beanTemp, params.costBeans);
  const fromPerm = params.costBeans - fromTemp;
  const nextTemp = wallet.beanTemp - fromTemp;
  const nextPerm = wallet.beanPerm - fromPerm;
  const nextFly = wallet.flyCard + params.count;
  const updated = await tx.bottleWallet.updateMany({
    where: { userId: params.userId, beanPerm: wallet.beanPerm, beanTemp: wallet.beanTemp, flyCard: wallet.flyCard },
    data: {
      beanPerm: nextPerm,
      beanTemp: nextTemp,
      ...(nextTemp === 0 ? { tempExpireAt: null } : {}),
      flyCard: nextFly,
    },
  });
  if (updated.count !== 1) {
    throw new BizException(BOTTLE_FULL_ERROR_CODES.WALLET_CONFLICT, '钱包余额已变化，请重试', HttpStatus.CONFLICT);
  }
  await tx.bottleWalletLog.create({
    data: {
      userId: params.userId,
      asset: BottleWalletAsset.BEAN,
      delta: -params.costBeans,
      balanceAfter: total - params.costBeans,
      source: BottleWalletSource.FLY_EXCHANGE,
      idempotencyKey: params.idempotencyKey,
      remark: `兑换飞行卡 ${params.count} 张`,
    },
  });
  await tx.bottleWalletLog.create({
    data: {
      userId: params.userId,
      asset: BottleWalletAsset.FLY_CARD,
      delta: params.count,
      balanceAfter: nextFly,
      source: BottleWalletSource.FLY_EXCHANGE,
      idempotencyKey: `${params.idempotencyKey}:card`,
      remark: `豆兑换飞行卡 ${params.count} 张`,
    },
  });
  return {
    wallet: { ...wallet, beanPerm: nextPerm, beanTemp: nextTemp, tempExpireAt: nextTemp === 0 ? null : wallet.tempExpireAt, flyCard: nextFly },
    idempotent: false,
  };
}

// 充值履约入账（PaymentService 校验 PaymentOrder 后调用；事务内幂等）
export async function creditRechargePackageTx(
  tx: WalletDb & { bottleRechargePackage: Prisma.TransactionClient['bottleRechargePackage']; user: Prisma.TransactionClient['user'] },
  params: { orderId: string; userId: string; packageCode: string; now?: Date },
): Promise<{ wallet: WalletState; idempotent: boolean }> {
  const now = params.now ?? new Date();
  const pkg = await tx.bottleRechargePackage.findUnique({ where: { code: params.packageCode } });
  if (!pkg || !pkg.enabled) {
    throw new BizException(50014, '充值套餐不存在或已下架', HttpStatus.NOT_FOUND);
  }
  const rechargeKey = `recharge:${params.orderId}`;
  const existing = await findLogByIdempotencyKey(tx, rechargeKey);
  if (existing) {
    const wallet = await loadWalletTx(tx, params.userId, now);
    return { wallet, idempotent: true };
  }
  const wallet = await loadWalletTx(tx, params.userId, now);
  const addPerm = pkg.beans + pkg.bonusBeans;
  const addTemp = pkg.tempBeans;
  const addFly = pkg.flyCards;
  const vipDays = pkg.vipDays;

  let userRow: { vipLevel: number; vipExpireAt: Date | null } | null = null;
  if (vipDays > 0) {
    userRow = await tx.user.findUnique({
      where: { id: params.userId },
      select: { vipLevel: true, vipExpireAt: true },
    });
    if (!userRow) {
      throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    }
  }

  const nextPerm = wallet.beanPerm + addPerm;
  const nextTemp = wallet.beanTemp + addTemp;
  const nextFly = wallet.flyCard + addFly;
  const nextExpire = nextTemp > 0 ? nextShanghaiFourAm(now) : wallet.tempExpireAt;
  const updated = await tx.bottleWallet.updateMany({
    where: { userId: params.userId, beanPerm: wallet.beanPerm, beanTemp: wallet.beanTemp, flyCard: wallet.flyCard },
    data: {
      beanPerm: nextPerm,
      beanTemp: nextTemp,
      flyCard: nextFly,
      tempExpireAt: nextExpire,
    },
  });
  if (updated.count !== 1) {
    throw new BizException(BOTTLE_FULL_ERROR_CODES.WALLET_CONFLICT, '钱包余额已变化，请重试', HttpStatus.CONFLICT);
  }

  const beanDelta = addPerm + addTemp;
  if (beanDelta !== 0 || pkg.kind === BottlePackageKind.BEAN) {
    await tx.bottleWalletLog.create({
      data: {
        userId: params.userId,
        asset: BottleWalletAsset.BEAN,
        delta: beanDelta,
        balanceAfter: nextPerm + nextTemp,
        source: BottleWalletSource.RECHARGE,
        idempotencyKey: rechargeKey,
        refType: 'payment_order',
        refId: params.orderId,
        remark: `${pkg.name}${vipDays > 0 ? `（含会员 ${vipDays} 天）` : ''}`,
      },
    });
  }
  if (addFly > 0) {
    await tx.bottleWalletLog.create({
      data: {
        userId: params.userId,
        asset: BottleWalletAsset.FLY_CARD,
        delta: addFly,
        balanceAfter: nextFly,
        source: BottleWalletSource.RECHARGE,
        idempotencyKey: addFly > 0 && beanDelta === 0 && pkg.kind !== BottlePackageKind.BEAN ? rechargeKey : `${rechargeKey}:fly`,
        refType: 'payment_order',
        refId: params.orderId,
        remark: pkg.name,
      },
    });
  }

  if (vipDays > 0 && userRow) {
    const baseMs = userRow.vipExpireAt && userRow.vipExpireAt.getTime() > now.getTime()
      ? userRow.vipExpireAt.getTime()
      : now.getTime();
    await tx.user.update({
      where: { id: params.userId },
      data: {
        vipLevel: Math.max(1, userRow.vipLevel ?? 0),
        vipExpireAt: new Date(baseMs + vipDays * 24 * 60 * 60 * 1000),
      },
    });
  }

  return {
    wallet: { ...wallet, beanPerm: nextPerm, beanTemp: nextTemp, tempExpireAt: nextExpire, flyCard: nextFly },
    idempotent: false,
  };
}

// 自动退款回滚（仅平台侧自动退款触发）：回收永久豆与飞行卡（不回收已过期临时豆与已发放会员），幂等
export async function reverseRechargeTx(
  tx: WalletDb & { bottleRechargePackage: Prisma.TransactionClient['bottleRechargePackage'] },
  params: { orderId: string; userId: string; packageCode: string | null; now?: Date },
): Promise<void> {
  const now = params.now ?? new Date();
  const key = `refund:${params.orderId}`;
  const existing = await findLogByIdempotencyKey(tx, key);
  if (existing) return;
  if (!params.packageCode) return;
  const pkg = await tx.bottleRechargePackage.findUnique({ where: { code: params.packageCode } });
  if (!pkg) return;
  const wallet = await loadWalletTx(tx, params.userId, now);
  const revokeBeans = Math.min(wallet.beanPerm, pkg.beans + pkg.bonusBeans);
  const revokeFly = Math.min(wallet.flyCard, pkg.flyCards);
  if (revokeBeans === 0 && revokeFly === 0) return;
  const nextPerm = wallet.beanPerm - revokeBeans;
  const nextFly = wallet.flyCard - revokeFly;
  const updated = await tx.bottleWallet.updateMany({
    where: { userId: params.userId, beanPerm: wallet.beanPerm, beanTemp: wallet.beanTemp, flyCard: wallet.flyCard },
    data: { beanPerm: nextPerm, flyCard: nextFly },
  });
  if (updated.count !== 1) return;
  await tx.bottleWalletLog.create({
    data: {
      userId: params.userId,
      asset: revokeBeans > 0 ? BottleWalletAsset.BEAN : BottleWalletAsset.FLY_CARD,
      delta: revokeBeans > 0 ? -revokeBeans : -revokeFly,
      balanceAfter: revokeBeans > 0 ? nextPerm + wallet.beanTemp : nextFly,
      source: BottleWalletSource.REFUND,
      idempotencyKey: key,
      refType: 'payment_order',
      refId: params.orderId,
      remark: '订单退款回滚充值道具',
    },
  });
}
