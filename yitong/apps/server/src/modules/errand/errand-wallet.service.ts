import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ERRAND_ERR } from './errand.constants';
import { ErrandTransferService, type ErrandTransferResult, type ErrandTransferStatus } from './errand-transfer.service';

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
  needConfirm: boolean;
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
const DETAIL_SUCCESS = '提现成功，已打款至微信零钱';
const DETAIL_RETRY_SUCCESS = '提现成功（重试），已打款至微信零钱';
const DETAIL_PROCESSING = '打款处理中，请稍后查看进度';
const DETAIL_CONFIRM = '请在微信中确认收款，确认后到账';

interface AppliedTransfer {
  log: ErrandWalletLogVo;
  needConfirm: boolean;
  packageInfo: string | null;
  mchId: string | null;
  appId: string | null;
}

interface WalletLogRow {
  id: string;
  userId?: string;
  type: string;
  status: string;
  amount: unknown;
  balanceAfter: unknown;
  title: string;
  detail: string | null;
  refType: string | null;
  refId: string | null;
  createdAt: Date;
}

// 跑者钱包：余额/流水/提现（失败可重试，不重复扣款）/接单收入结算
// 真实微信商家转账：处理中/待用户确认/失败可重试；定时查询收敛 + 回调更新，均按 PROCESSING 条件更新保证幂等并发安全。
@Injectable()
export class ErrandWalletService {
  private readonly logger = new Logger(ErrandWalletService.name);
  private reconciling = false;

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

  private resultStatus(result: ErrandTransferResult): ErrandTransferStatus {
    return result.status ?? (result.success ? 'SUCCESS' : 'FAILED');
  }

  private async safeTransfer(params: {
    userId: string;
    openid: string | null;
    userName?: string | null;
    amountFen: number;
    outBatchNo: string;
  }): Promise<ErrandTransferResult> {
    try {
      return await this.transfer.transfer(params);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (this.transfer.isReady()) {
        // 真实通道调用异常：结果未知，保持处理中，等待查询/回调收敛
        return { success: false, status: 'PROCESSING', error, uncertain: true, outBillNo: params.outBatchNo };
      }
      return { success: false, status: 'FAILED', error, outBillNo: params.outBatchNo };
    }
  }

  private clientConfig(): { mchId: string | null; appId: string | null } {
    try {
      const cfg = this.transfer.getClientConfig();
      return { mchId: cfg?.mchId || null, appId: cfg?.appId || null };
    } catch {
      return { mchId: null, appId: null };
    }
  }

  // 将转账结果落到流水：成功/失败为终态（仅 PROCESSING 可迁移，防并发覆盖）；处理中/待确认保持 PROCESSING
  private async applyTransferResult(
    log: { id: string },
    result: ErrandTransferResult,
    retried: boolean,
  ): Promise<AppliedTransfer> {
    const status = this.resultStatus(result);
    if (status === 'SUCCESS') {
      await this.prisma.errandWalletLog.updateMany({
        where: { id: log.id, status: 'PROCESSING' },
        data: { status: 'SUCCESS', detail: retried ? DETAIL_RETRY_SUCCESS : DETAIL_SUCCESS },
      });
      const latest = await this.prisma.errandWalletLog.findUniqueOrThrow({ where: { id: log.id } });
      return { log: this.toLogVo(latest), needConfirm: false, packageInfo: null, mchId: null, appId: null };
    }
    if (status === 'FAILED') {
      const reason = result.error ?? '未知原因';
      await this.prisma.errandWalletLog.updateMany({
        where: { id: log.id, status: 'PROCESSING' },
        data: { status: 'FAILED', detail: `打款失败：${reason}，可在账户明细重试` },
      });
      const latest = await this.prisma.errandWalletLog.findUniqueOrThrow({ where: { id: log.id } });
      return { log: this.toLogVo(latest), needConfirm: false, packageInfo: null, mchId: null, appId: null };
    }
    if (status === 'WAIT_USER_CONFIRM') {
      await this.prisma.errandWalletLog.updateMany({
        where: { id: log.id, status: 'PROCESSING' },
        data: { detail: DETAIL_CONFIRM },
      });
      const latest = await this.prisma.errandWalletLog.findUniqueOrThrow({ where: { id: log.id } });
      const cfg = this.clientConfig();
      return {
        log: this.toLogVo(latest),
        needConfirm: true,
        packageInfo: result.packageInfo ?? null,
        mchId: result.mchId ?? cfg.mchId,
        appId: result.appId ?? cfg.appId,
      };
    }
    // PROCESSING：保持处理中，更新文案（不确定结果不覆盖已有确认文案）
    if (!result.uncertain) {
      await this.prisma.errandWalletLog.updateMany({
        where: { id: log.id, status: 'PROCESSING' },
        data: { status: 'PROCESSING', detail: result.error || DETAIL_PROCESSING },
      });
    }
    const latest = await this.prisma.errandWalletLog.findUniqueOrThrow({ where: { id: log.id } });
    return { log: this.toLogVo(latest), needConfirm: false, packageInfo: null, mchId: null, appId: null };
  }

  private async fetchRunnerRealName(userId: string): Promise<string | null> {
    try {
      const runner = await this.prisma.errandRunner.findUnique({
        where: { userId },
        select: { realName: true },
      });
      return runner?.realName ?? null;
    } catch {
      return null;
    }
  }

  async withdraw(userId: string, amountInput: string | number) {
    const { fen, dec } = this.parseWithdrawAmount(amountInput);
    if (!this.transfer.isReady() && process.env.NODE_ENV === 'production') {
      throw new BizException(90003, '微信商家转账凭证未配置，暂不支持提现', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const [user, realName] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { openid: true } }),
      this.fetchRunnerRealName(userId),
    ]);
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
    const outBillNo = log.id;
    const result = await this.safeTransfer({ userId, openid: user?.openid ?? null, userName: realName, amountFen: fen, outBatchNo: outBillNo });
    const applied = await this.applyTransferResult(log, result, false);
    const wallet = await this.getWallet(userId);
    return {
      log: applied.log,
      ...wallet,
      needConfirm: applied.needConfirm,
      packageInfo: applied.packageInfo,
      mchId: applied.mchId,
      appId: applied.appId,
    };
  }

  // 重试生成新的商户单号（out_bill_no 唯一，<=32 位：cuid 25 + _r + 5 随机 hex）
  private buildRetryOutNo(logId: string): string {
    const prefix = logId.length <= 25 ? logId : logId.slice(0, 25);
    return `${prefix}_r${randomBytes(3).toString('hex').slice(0, 5)}`;
  }

  async retryWithdraw(userId: string, logId: string) {
    const log = await this.prisma.errandWalletLog.findFirst({ where: { id: logId, userId } });
    if (!log || log.type !== 'WITHDRAW') {
      throw new BizException(ERRAND_ERR.WITHDRAW_LOG_INVALID, '提现记录不存在', HttpStatus.NOT_FOUND);
    }
    if (log.status === 'SUCCESS') {
      return {
        log: this.toLogVo(log),
        alreadySucceeded: true,
        needConfirm: false,
        packageInfo: null,
        mchId: null,
        appId: null,
      };
    }
    if (log.status === 'PROCESSING') {
      throw new BizException(ERRAND_ERR.WITHDRAW_LOG_INVALID, '提现处理中，请稍后查看', HttpStatus.CONFLICT);
    }
    if (!this.transfer.isReady() && process.env.NODE_ENV === 'production') {
      throw new BizException(90003, '微信商家转账凭证未配置，暂不支持提现', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const [user, realName] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { openid: true } }),
      this.fetchRunnerRealName(userId),
    ]);
    const amountFen = Math.round(Math.abs(Number(formatMoney(log.amount))) * 100);
    const outBillNo = this.buildRetryOutNo(log.id);
    // 先原子占位 FAILED→PROCESSING 并记录本次商户单号（refId），防止并发重试重复打款
    const claimed = await this.prisma.errandWalletLog.updateMany({
      where: { id: log.id, userId, status: 'FAILED' },
      data: { status: 'PROCESSING', refId: outBillNo },
    });
    if (claimed.count !== 1) {
      const latest = await this.prisma.errandWalletLog.findUniqueOrThrow({ where: { id: log.id } });
      if (latest.status === 'SUCCESS') {
        return {
          log: this.toLogVo(latest),
          alreadySucceeded: true,
          needConfirm: false,
          packageInfo: null,
          mchId: null,
          appId: null,
        };
      }
      throw new BizException(ERRAND_ERR.WITHDRAW_LOG_INVALID, '提现处理中或状态已变更，请稍后查看', HttpStatus.CONFLICT);
    }
    const result = await this.safeTransfer({ userId, openid: user?.openid ?? null, userName: realName, amountFen, outBatchNo: outBillNo });
    const applied = await this.applyTransferResult({ id: log.id }, result, true);
    return {
      log: applied.log,
      alreadySucceeded: false,
      needConfirm: applied.needConfirm,
      packageInfo: applied.packageInfo,
      mchId: applied.mchId,
      appId: applied.appId,
    };
  }

  private emptyConfirmFields(row: WalletLogRow) {
    const vo = this.toLogVo(row);
    return { log: vo, needConfirm: vo.needConfirm, packageInfo: null, mchId: null, appId: null };
  }

  // 用户主动刷新待处理提现进度（同时可重新获取 WAIT_USER_CONFIRM 的 packageInfo）
  async refreshWithdraw(userId: string, logId: string) {
    const log = await this.prisma.errandWalletLog.findFirst({ where: { id: logId, userId, type: 'WITHDRAW' } });
    if (!log) {
      throw new BizException(ERRAND_ERR.WITHDRAW_LOG_INVALID, '提现记录不存在', HttpStatus.NOT_FOUND);
    }
    if (log.status !== 'PROCESSING') return this.emptyConfirmFields(log);
    if (!this.transfer.isReady()) return this.emptyConfirmFields(log);
    return this.reconcileLog(log);
  }

  private async reconcileLog(row: WalletLogRow): Promise<AppliedTransfer> {
    const outBillNo = row.refId || row.id;
    let result: ErrandTransferResult;
    try {
      result = await this.transfer.query(outBillNo);
    } catch (e) {
      result = {
        success: false,
        status: 'PROCESSING',
        outBillNo,
        error: e instanceof Error ? e.message : String(e),
        uncertain: true,
      };
    }
    if (result.status === 'PROCESSING' && result.uncertain) {
      return {
        log: this.toLogVo(row),
        needConfirm: this.toLogVo(row).needConfirm,
        packageInfo: null,
        mchId: null,
        appId: null,
      };
    }
    const retried = !!row.refId && row.refId !== row.id;
    return this.applyTransferResult({ id: row.id }, result, retried);
  }

  // 定时收敛 PROCESSING 提现流水（仅真实通道；留 15s 窗口避免与刚发起的请求竞争）
  @Cron('40 * * * * *')
  async reconcileProcessingWithdrawals(limit = 20): Promise<number> {
    if (!this.transfer.isReady() || this.reconciling) return 0;
    this.reconciling = true;
    try {
      const rows = await this.prisma.errandWalletLog.findMany({
        where: {
          type: 'WITHDRAW',
          status: 'PROCESSING',
          updatedAt: { lt: new Date(Date.now() - 15_000) },
        },
        orderBy: { updatedAt: 'asc' },
        take: Math.min(50, Math.max(1, limit)),
      });
      let changed = 0;
      for (const row of rows) {
        try {
          const applied = await this.reconcileLog(row);
          if (applied.log.status !== row.status) changed += 1;
        } catch (e) {
          this.logger.warn(`reconcile withdraw log ${row.id} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (changed > 0) this.logger.log(`reconcile withdraw logs updated: ${changed}`);
      return changed;
    } catch (e) {
      this.logger.error(`reconcile withdraw logs failed: ${e instanceof Error ? e.message : String(e)}`);
      return 0;
    } finally {
      this.reconciling = false;
    }
  }

  // 微信商家转账回调（新版）：验签 + 解密后按 out_bill_no 定位流水并更新；返回 {code} 由 controller 转 200/500
  async handleTransferNotify(
    rawBody: string,
    headers: { timestamp?: string; nonce?: string; signature?: string },
  ): Promise<{ code: string; message: string }> {
    if (!this.transfer.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        return { code: 'FAIL', message: '微信转账回调未接入' };
      }
      // dev 直达：body 明文带 out_bill_no + state（无凭证本地联调）
      let data: { out_bill_no?: string; outBillNo?: string; state?: string; fail_reason?: string } = {};
      try {
        data = JSON.parse(rawBody) as typeof data;
      } catch {
        /* ignore */
      }
      const outBillNo = data.out_bill_no ?? data.outBillNo ?? '';
      const rawState = data.state ?? '';
      if (!outBillNo || !rawState) {
        return { code: 'SUCCESS', message: 'ignored: no bill state' };
      }
      try {
        await this.applyNotifyState(outBillNo, this.transfer.normalizeRawState(rawState), data.fail_reason);
        return { code: 'SUCCESS', message: 'OK' };
      } catch (e) {
        return { code: 'FAIL', message: e instanceof Error ? e.message : String(e) };
      }
    }
    try {
      const verified = this.transfer.verifyNotify(rawBody, headers);
      await this.applyNotifyState(verified.outBillNo, verified.state, verified.failReason);
      return { code: 'SUCCESS', message: 'OK' };
    } catch (e) {
      return { code: 'FAIL', message: e instanceof Error ? e.message : String(e) };
    }
  }

  private async applyNotifyState(
    outBillNo: string,
    state: ErrandTransferStatus,
    failReason?: string,
  ): Promise<void> {
    const logId = outBillNo.split('_')[0] ?? '';
    if (!logId) return;
    const log = await this.prisma.errandWalletLog.findUnique({ where: { id: logId } });
    if (!log || log.type !== 'WITHDRAW') return;
    const currentOutNo = log.refId || log.id;
    if (currentOutNo !== outBillNo) {
      this.logger.warn(`transfer notify for stale outBillNo=${outBillNo} log=${log.id} current=${currentOutNo}`);
      return;
    }
    if (state === 'SUCCESS') {
      const updated = await this.prisma.errandWalletLog.updateMany({
        where: { id: log.id, status: 'PROCESSING' },
        data: { status: 'SUCCESS', detail: DETAIL_SUCCESS },
      });
      if (updated.count === 0 && log.status === 'FAILED') {
        // 本地曾误判失败但微信实际已打款：纠正为成功，避免账实不符
        this.logger.error(`transfer notify SUCCESS on FAILED log=${log.id}; correcting status`);
        await this.prisma.errandWalletLog.updateMany({
          where: { id: log.id, status: 'FAILED' },
          data: { status: 'SUCCESS', detail: DETAIL_SUCCESS },
        });
      }
      return;
    }
    if (state === 'FAILED') {
      await this.prisma.errandWalletLog.updateMany({
        where: { id: log.id, status: 'PROCESSING' },
        data: { status: 'FAILED', detail: `打款失败：${failReason ?? '微信侧返回失败'}，可在账户明细重试` },
      });
      return;
    }
    if (state === 'WAIT_USER_CONFIRM') {
      await this.prisma.errandWalletLog.updateMany({
        where: { id: log.id, status: 'PROCESSING' },
        data: { detail: DETAIL_CONFIRM },
      });
      return;
    }
    // PROCESSING：保持处理中等待下一次查询/回调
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

  private toLogVo(row: WalletLogRow): ErrandWalletLogVo {
    const detail = row.detail ?? null;
    const needConfirm = row.type === 'WITHDRAW' && row.status === 'PROCESSING' && !!detail && detail.includes('确认收款');
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      amount: formatMoney(row.amount),
      balanceAfter: formatMoney(row.balanceAfter),
      title: row.title,
      detail,
      refType: row.refType,
      refId: row.refId,
      canRetry: row.type === 'WITHDRAW' && row.status === 'FAILED',
      needConfirm,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
