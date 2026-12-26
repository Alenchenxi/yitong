import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ERRAND_ERR } from './errand.constants';
import { ErrandTransferService } from './errand-transfer.service';

export interface ErrandWalletLogVo {
  id: string;
  type: string;
  status: string;
  amount: string;
  balanceAfter: string;
  title: string;
  detail: string | null;
  refType: string | null;
  refId: string | null;
  canRetry: boolean;
  createdAt: string;
}

export function formatMoney(value: unknown): string {
  if (value === null || value === undefined) return '0.00';
  const raw = typeof value === 'object' && typeof (value as { toString?: unknown }).toString === 'function'
    ? (value as { toString: () => string }).toString()
    : String(value);
  const n = Number(raw);
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

const WITHDRAW_MIN_FEN = 100; // 最低提现 1 元
const WITHDRAW_MAX_FEN = 5_000_000; // 单笔上限 5 万元

// 跑者钱包：余额/流水/提现（失败可重试，不重复扣款）/接单收入结算
@Injectable()
export class ErrandWalletService {
  private readonly logger = new Logger(ErrandWalletService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transfer: ErrandTransferService,
  ) {}

  async getWallet(userId: string) {
    const wallet = await this.prisma.errandWallet.findUnique({ where: { userId } });
    return {
      balance: formatMoney(wallet?.balance ?? 0),
      totalIncome: formatMoney(wallet?.totalIncome ?? 0),
      withdrawMin: (WITHDRAW_MIN_FEN / 100).toFixed(2),
    };
  }

  async listLogs(userId: string, query: { cursor?: string; limit?: number; type?: string }) {
    const limit = Math.min(50, Math.max(1, Math.trunc(query.limit || 20)));
    const where: Prisma.ErrandWalletLogWhereInput = { userId };
    if (query.type && ['INCOME', 'WITHDRAW', 'REFUND', 'ADJUST'].includes(query.type)) {
      where.type = query.type as Prisma.EnumErrandWalletLogTypeFilter['equals'];
    }
    const rows = await this.prisma.errandWalletLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      list: page.map((row) => this.toLogVo(row)),
      nextCursor: hasMore ? page[page.length - 1]!.id : null,
      hasMore,
    };
  }

  private async safeTransfer(params: { userId: string; openid: string | null; amountFen: number; outBatchNo: string }): Promise<{ success: boolean; error?: string }> {
    try {
      return await this.transfer.transfer(params);
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async withdraw(userId: string, amountInput: string | number) {
    const { fen, dec } = this.parseWithdrawAmount(amountInput);
    if (!this.transfer.isReady() && process.env.NODE_ENV === 'production') {
      throw new BizException(90003, '微信商家转账凭证未配置，暂不支持提现', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { openid: true },
    });
    const { log } = await this.prisma.$transaction(async (tx) => {
      await tx.errandWallet.upsert({
        where: { userId },
        create: { userId, balance: new Prisma.Decimal(0), totalIncome: new Prisma.Decimal(0) },
        update: {},
      });
      const deducted = await tx.errandWallet.updateMany({
        where: { userId, balance: { gte: dec } },
        data: { balance: { decrement: dec } },
      });
      if (deducted.count !== 1) {
        throw new BizException(ERRAND_ERR.BALANCE_NOT_ENOUGH, '钱包余额不足', HttpStatus.BAD_REQUEST);
      }
      const wallet = await tx.errandWallet.findUniqueOrThrow({ where: { userId } });
      const created = await tx.errandWalletLog.create({
        data: {
          userId,
          type: 'WITHDRAW',
          status: 'PROCESSING',
          amount: dec.neg(),
          balanceAfter: wallet.balance,
          title: '申请提现',
          detail: '提现至微信零钱',
          refType: 'withdraw',
        },
      });
      return { log: created };
    });
    const result = await this.safeTransfer({ userId, openid: user?.openid ?? null, amountFen: fen, outBatchNo: log.id });
    const updated = await this.prisma.errandWalletLog.update({
      where: { id: log.id },
      data: result.success
        ? { status: 'SUCCESS', detail: '提现成功，已打款至微信零钱' }
        : { status: 'FAILED', detail: `打款失败：${result.error ?? '未知原因'}，可在账户明细重试` },
    });
    const wallet = await this.getWallet(userId);
    return { log: this.toLogVo(updated), ...wallet };
  }

  async retryWithdraw(userId: string, logId: string) {
    const log = await this.prisma.errandWalletLog.findFirst({ where: { id: logId, userId } });
    if (!log || log.type !== 'WITHDRAW') {
      throw new BizException(ERRAND_ERR.WITHDRAW_LOG_INVALID, '提现记录不存在', HttpStatus.NOT_FOUND);
    }
    if (log.status === 'SUCCESS') {
      return { log: this.toLogVo(log), alreadySucceeded: true };
    }
    if (log.status === 'PROCESSING') {
      throw new BizException(ERRAND_ERR.WITHDRAW_LOG_INVALID, '提现处理中，请稍后查看', HttpStatus.CONFLICT);
    }
    if (!this.transfer.isReady() && process.env.NODE_ENV === 'production') {
      throw new BizException(90003, '微信商家转账凭证未配置，暂不支持提现', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { openid: true },
    });
    const amountFen = Math.round(Math.abs(Number(formatMoney(log.amount))) * 100);
    // 先原子占位 FAILED→PROCESSING，防止并发重试重复打款
    const claimed = await this.prisma.errandWalletLog.updateMany({
      where: { id: log.id, userId, status: 'FAILED' },
      data: { status: 'PROCESSING' },
    });
    if (claimed.count !== 1) {
      const latest = await this.prisma.errandWalletLog.findUniqueOrThrow({ where: { id: log.id } });
      if (latest.status === 'SUCCESS') return { log: this.toLogVo(latest), alreadySucceeded: true };
      throw new BizException(ERRAND_ERR.WITHDRAW_LOG_INVALID, '提现处理中或状态已变更，请稍后查看', HttpStatus.CONFLICT);
    }
    const result = await this.safeTransfer({ userId, openid: user?.openid ?? null, amountFen, outBatchNo: `${log.id}_retry` });
    const latest = await this.prisma.errandWalletLog.update({
      where: { id: log.id },
      data: result.success
        ? { status: 'SUCCESS', detail: '提现成功（重试），已打款至微信零钱' }
        : { status: 'FAILED', detail: `打款失败：${result.error ?? '未知原因'}，可在账户明细重试` },
    });
    return { log: this.toLogVo(latest), alreadySucceeded: false };
  }

  // 订单完成结算：必须在订单状态流转事务内调用（idempotencyKey 唯一兜底不重复入账）
  async settleIncomeInTx(
    tx: Prisma.TransactionClient,
    params: { runnerId: string; orderId: string; amount: Prisma.Decimal | string | number },
  ) {
    const idempotencyKey = `errand_income:${params.orderId}`;
    const existed = await tx.errandWalletLog.findUnique({ where: { idempotencyKey } });
    if (existed) return existed;
    const amount = new Prisma.Decimal(params.amount);
    await tx.errandWallet.upsert({
      where: { userId: params.runnerId },
      create: { userId: params.runnerId, balance: new Prisma.Decimal(0), totalIncome: new Prisma.Decimal(0) },
      update: {},
    });
    const wallet = await tx.errandWallet.update({
      where: { userId: params.runnerId },
      data: {
        balance: { increment: amount },
        totalIncome: { increment: amount },
      },
    });
    return tx.errandWalletLog.create({
      data: {
        userId: params.runnerId,
        type: 'INCOME',
        status: 'SUCCESS',
        amount,
        balanceAfter: wallet.balance,
        title: '跑腿订单收入',
        detail: `订单完成结算（${params.orderId}）`,
        refType: 'errand_order',
        refId: params.orderId,
        idempotencyKey,
      },
    });
  }

  private parseWithdrawAmount(amountInput: string | number): { fen: number; dec: Prisma.Decimal } {
    const raw = typeof amountInput === 'number' ? String(amountInput) : (amountInput ?? '').trim();
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
      throw new BizException(ERRAND_ERR.WITHDRAW_INVALID, '提现金额格式不正确（最多两位小数）', HttpStatus.BAD_REQUEST);
    }
    const fen = Math.round(Number(raw) * 100);
    if (!Number.isFinite(fen) || fen < WITHDRAW_MIN_FEN) {
      throw new BizException(ERRAND_ERR.WITHDRAW_INVALID, '单笔提现最低 1 元', HttpStatus.BAD_REQUEST);
    }
    if (fen > WITHDRAW_MAX_FEN) {
      throw new BizException(ERRAND_ERR.WITHDRAW_INVALID, '单笔提现不能超过 50000 元', HttpStatus.BAD_REQUEST);
    }
    return { fen, dec: new Prisma.Decimal(fen).div(100) };
  }

  private toLogVo(row: {
    id: string;
    type: string;
    status: string;
    amount: unknown;
    balanceAfter: unknown;
    title: string;
    detail: string | null;
    refType: string | null;
    refId: string | null;
    createdAt: Date;
  }): ErrandWalletLogVo {
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      amount: formatMoney(row.amount),
      balanceAfter: formatMoney(row.balanceAfter),
      title: row.title,
      detail: row.detail,
      refType: row.refType,
      refId: row.refId,
      canRetry: row.type === 'WITHDRAW' && row.status === 'FAILED',
      createdAt: row.createdAt.toISOString(),
    };
  }
}
