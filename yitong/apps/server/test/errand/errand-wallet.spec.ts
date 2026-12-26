import { BizException } from '../../src/common/exceptions/biz.exception';
import { ERRAND_ERR } from '../../src/modules/errand/errand.constants';
import { ErrandWalletService, formatMoney } from '../../src/modules/errand/errand-wallet.service';

function logRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'log1',
    userId: 'runner',
    type: 'WITHDRAW',
    status: 'PROCESSING',
    amount: '-10.00',
    balanceAfter: '5.00',
    title: '申请提现',
    detail: '提现至微信零钱',
    refType: 'withdraw',
    refId: null,
    createdAt: new Date('2026-12-26T06:00:00.000Z'),
    updatedAt: new Date('2026-12-26T06:00:00.000Z'),
    ...overrides,
  };
}

function makeWallet(overrides: { transfer?: Record<string, any> } = {}) {
  const tx: Record<string, any> = {
    errandWallet: {
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ userId: 'runner', balance: '15.00', totalIncome: '25.00' }),
      update: jest.fn().mockResolvedValue({ userId: 'runner', balance: '25.00', totalIncome: '25.00' }),
    },
    errandWalletLog: {
      create: jest.fn(async ({ data }: any) => logRow({ ...data, id: 'log1', amount: String(data.amount), balanceAfter: String(data.balanceAfter) })),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
  const prisma: Record<string, any> = {
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_runner' }) },
    errandWallet: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    errandWalletLog: {
      findMany: jest.fn().mockResolvedValue([]),
      create: tx.errandWalletLog.create,
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(logRow()),
      findUniqueOrThrow: jest.fn().mockResolvedValue(logRow()),
      update: jest.fn(async ({ data }: any) => logRow({ ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const transfer = {
    isReady: jest.fn().mockReturnValue(false),
    transfer: jest.fn().mockResolvedValue({ success: true, transferId: 'mock_1' }),
    ...(overrides.transfer ?? {}),
  };
  const service = new ErrandWalletService(prisma as never, transfer as never);
  return { service, prisma, tx, transfer };
}

async function expectBiz(promise: Promise<unknown>, code: number) {
  await expect(promise).rejects.toBeInstanceOf(BizException);
  await promise.catch((e: BizException) => expect(e.bizCode).toBe(code));
}

describe('P22-04 跑者钱包：余额 / 提现 / 失败重试 / 接单收入结算', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    delete process.env.ERRAND_MOCK_TRANSFER_FAIL;
  });

  it('空钱包返回 0.00', async () => {
    const { service } = makeWallet();
    await expect(service.getWallet('runner')).resolves.toEqual({
      balance: '0.00',
      totalIncome: '0.00',
      withdrawMin: '1.00',
    });
  });

  it('提现金额校验：格式 / 最低 1 元 / 超上限', async () => {
    const { service, prisma } = makeWallet();
    await expectBiz(service.withdraw('runner', '1.234'), ERRAND_ERR.WITHDRAW_INVALID);
    await expectBiz(service.withdraw('runner', '-5'), ERRAND_ERR.WITHDRAW_INVALID);
    await expectBiz(service.withdraw('runner', '0.50'), ERRAND_ERR.WITHDRAW_INVALID);
    await expectBiz(service.withdraw('runner', '50000.01'), ERRAND_ERR.WITHDRAW_INVALID);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('提现成功：先扣余额并记流水，再 mock 打款置 SUCCESS', async () => {
    const { service, prisma, tx, transfer } = makeWallet();
    const res = await service.withdraw('runner', '10');
    expect(tx.errandWallet.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'runner', balance: { gte: expect.anything() } }),
        data: { balance: { decrement: expect.anything() } },
      }),
    );
    expect(tx.errandWalletLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: 'WITHDRAW', status: 'PROCESSING', amount: expect.anything() }),
      }),
    );
    expect(transfer.transfer).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'runner', amountFen: 1000 }),
    );
    expect(prisma.errandWalletLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'log1' },
        data: expect.objectContaining({ status: 'SUCCESS' }),
      }),
    );
    expect(res.log.status).toBe('SUCCESS');
  });

  it('余额不足返回 73010 且不发起打款', async () => {
    const { service, tx, transfer } = makeWallet();
    tx.errandWallet.updateMany.mockResolvedValue({ count: 0 });
    await expectBiz(service.withdraw('runner', '999'), ERRAND_ERR.BALANCE_NOT_ENOUGH);
    expect(transfer.transfer).not.toHaveBeenCalled();
  });

  it('打款失败置 FAILED 可重试；重试成功不重复扣余额；已成功幂等返回', async () => {
    const { service, prisma, transfer } = makeWallet({
      transfer: { transfer: jest.fn().mockResolvedValue({ success: false, error: 'mock 打款失败' }) },
    });
    const failed = await service.withdraw('runner', '10');
    expect(prisma.errandWalletLog.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }),
    );
    expect(failed.log.status).toBe('FAILED');

    // 重试：本次打款成功
    transfer.transfer.mockResolvedValueOnce({ success: true, transferId: 'mock_2' });
    prisma.errandWalletLog.findFirst.mockResolvedValue(logRow({ status: 'FAILED', amount: '-10.00' }));
    prisma.errandWalletLog.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.errandWalletLog.findUniqueOrThrow.mockResolvedValueOnce(logRow({ status: 'SUCCESS', amount: '-10.00' }));
    const retried = await service.retryWithdraw('runner', 'log1');
    expect(prisma.errandWalletLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'log1', userId: 'runner', status: 'FAILED' },
        data: { status: 'PROCESSING' },
      }),
    );
    expect(prisma.errandWalletLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'log1' },
        data: expect.objectContaining({ status: 'SUCCESS' }),
      }),
    );
    expect(retried.log.status).toBe('SUCCESS');
    expect(retried.alreadySucceeded).toBe(false);

    // 已成功再点重试：幂等返回，不再打款
    transfer.transfer.mockClear();
    prisma.errandWalletLog.findFirst.mockResolvedValue(logRow({ status: 'SUCCESS', amount: '-10.00' }));
    const again = await service.retryWithdraw('runner', 'log1');
    expect(again.alreadySucceeded).toBe(true);
    expect(transfer.transfer).not.toHaveBeenCalled();

    // 处理中不允许重试
    prisma.errandWalletLog.findFirst.mockResolvedValue(logRow({ status: 'PROCESSING' }));
    await expectBiz(service.retryWithdraw('runner', 'log1'), ERRAND_ERR.WITHDRAW_LOG_INVALID);

    // 非本人 / 非提现记录
    prisma.errandWalletLog.findFirst.mockResolvedValue(null);
    await expectBiz(service.retryWithdraw('other', 'log1'), ERRAND_ERR.WITHDRAW_LOG_INVALID);
    prisma.errandWalletLog.findFirst.mockResolvedValue(logRow({ type: 'INCOME', status: 'FAILED' }));
    await expectBiz(service.retryWithdraw('runner', 'log1'), ERRAND_ERR.WITHDRAW_LOG_INVALID);
  });

  it('生产环境无打款凭证时 fail-closed 90003', async () => {
    process.env.NODE_ENV = 'production';
    const { service, prisma } = makeWallet();
    await expectBiz(service.withdraw('runner', '10'), 90003);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('订单完成结算：幂等键唯一，不重复入账；否则入账并记 INCOME 流水', async () => {
    const { service, tx } = makeWallet();
    const first = await service.settleIncomeInTx(tx as never, {
      runnerId: 'runner',
      orderId: 'o1',
      amount: '9.50',
    });
    expect(tx.errandWalletLog.findUnique).toHaveBeenCalledWith({
      where: { idempotencyKey: 'errand_income:o1' },
    });
    expect(tx.errandWallet.upsert).toHaveBeenCalled();
    expect(tx.errandWallet.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'runner' },
        data: expect.objectContaining({ balance: { increment: expect.anything() } }),
      }),
    );
    expect(tx.errandWalletLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'INCOME',
          status: 'SUCCESS',
          refType: 'errand_order',
          refId: 'o1',
          idempotencyKey: 'errand_income:o1',
        }),
      }),
    );
    expect(first).toBeTruthy();

    // 已结算（幂等键命中）不重复加钱
    tx.errandWallet.update.mockClear();
    tx.errandWalletLog.findUnique.mockResolvedValueOnce(logRow({ type: 'INCOME', id: 'log_exist' }));
    const second = await service.settleIncomeInTx(tx as never, {
      runnerId: 'runner',
      orderId: 'o1',
      amount: '9.50',
    });
    expect(second).toEqual(expect.objectContaining({ id: 'log_exist' }));
    expect(tx.errandWallet.update).not.toHaveBeenCalled();
  });

  it('formatMoney 兼容 Decimal / 字符串 / 空值', () => {
    expect(formatMoney({ toString: () => '12.5' })).toBe('12.50');
    expect(formatMoney('-3')).toBe('-3.00');
    expect(formatMoney(null)).toBe('0.00');
  });
});
