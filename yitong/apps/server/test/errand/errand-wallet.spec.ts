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

function makeWallet(overrides: { transfer?: Record<string, any>; log?: Record<string, unknown> } = {}) {
  let currentLog: Record<string, any> = logRow(overrides.log ?? {});
  const tx: Record<string, any> = {
    errandWallet: {
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ userId: 'runner', balance: '15.00', totalIncome: '25.00' }),
      update: jest.fn().mockResolvedValue({ userId: 'runner', balance: '25.00', totalIncome: '25.00' }),
    },
    errandWalletLog: {
      create: jest.fn(async ({ data }: any) => {
        currentLog = logRow({ ...data, id: 'log1', amount: String(data.amount), balanceAfter: String(data.balanceAfter) });
        return currentLog;
      }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
  const statusMatches = (cond: unknown, status: string): boolean => {
    if (!cond) return true;
    if (typeof cond === 'string') return cond === status;
    if (Array.isArray((cond as { in?: unknown[] }).in)) {
      return ((cond as { in: unknown[] }).in as string[]).includes(status);
    }
    return true;
  };
  const updateMany = jest.fn(async ({ where, data }: any) => {
    if (where?.id && where.id === currentLog.id) {
      if (!statusMatches(where.status, currentLog.status)) return { count: 0 };
      currentLog = { ...currentLog, ...data };
      return { count: 1 };
    }
    return { count: 1 };
  });
  const prisma: Record<string, any> = {
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_runner' }) },
    errandWallet: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    errandWalletLog: {
      findMany: jest.fn().mockResolvedValue([]),
      create: tx.errandWalletLog.create,
      findFirst: jest.fn(async () => currentLog),
      findUnique: jest.fn(async () => currentLog),
      findUniqueOrThrow: jest.fn(async () => currentLog),
      update: jest.fn(async ({ data }: any) => {
        currentLog = { ...currentLog, ...data };
        return currentLog;
      }),
      updateMany,
    },
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const transfer = {
    isReady: jest.fn().mockReturnValue(false),
    transfer: jest.fn().mockResolvedValue({ success: true, status: 'SUCCESS', transferId: 'mock_1' }),
    query: jest.fn().mockResolvedValue({ success: true, status: 'SUCCESS' }),
    getClientConfig: jest.fn().mockReturnValue({ mchId: 'mch1', appId: 'app1' }),
    verifyNotify: jest.fn(),
    normalizeRawState: jest.fn((raw: string) => raw),
    ...(overrides.transfer ?? {}),
  };
  const service = new ErrandWalletService(prisma as never, transfer as never);
  return {
    service,
    prisma,
    tx,
    transfer,
    getLog: () => currentLog,
    setLog: (row: Record<string, any>) => {
      currentLog = row;
    },
    setLogStatus: (status: string) => {
      currentLog = { ...currentLog, status };
    },
  };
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
    const { service, tx, transfer } = makeWallet();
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
      expect.objectContaining({ userId: 'runner', amountFen: 1000, outBatchNo: 'log1' }),
    );
    expect(res.log.status).toBe('SUCCESS');
    expect(res.needConfirm).toBe(false);
  });

  it('余额不足返回 73010 且不发起打款', async () => {
    const { service, tx, transfer } = makeWallet();
    tx.errandWallet.updateMany.mockResolvedValue({ count: 0 });
    await expectBiz(service.withdraw('runner', '999'), ERRAND_ERR.BALANCE_NOT_ENOUGH);
    expect(transfer.transfer).not.toHaveBeenCalled();
  });

  it('mock 打款失败置 FAILED 可重试；重试成功不重复扣余额；已成功幂等返回', async () => {
    const { service, prisma, transfer, setLogStatus } = makeWallet({
      transfer: { transfer: jest.fn().mockResolvedValue({ success: false, status: 'FAILED', error: 'mock 打款失败' }) },
    });
    const failed = await service.withdraw('runner', '10');
    expect(prisma.errandWalletLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'log1', status: 'PROCESSING' }),
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
    expect(failed.log.status).toBe('FAILED');
    expect(failed.log.canRetry).toBe(true);

    // 重试：本次打款成功；使用新的唯一 outBatchNo（<=32 位）并写入 refId 占位
    setLogStatus('FAILED');
    transfer.transfer.mockResolvedValueOnce({ success: true, status: 'SUCCESS', transferId: 'mock_2' });
    const retried = await service.retryWithdraw('runner', 'log1');
    expect(prisma.errandWalletLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'log1', userId: 'runner', status: 'FAILED' }),
        data: expect.objectContaining({ status: 'PROCESSING', refId: expect.stringMatching(/^log1_r[0-9a-f]{5}$/) }),
      }),
    );
    expect(transfer.transfer).toHaveBeenCalledWith(
      expect.objectContaining({ outBatchNo: expect.stringMatching(/^log1_r[0-9a-f]{5}$/) }),
    );
    expect(retried.log.status).toBe('SUCCESS');
    expect(retried.alreadySucceeded).toBe(false);

    // 已成功再点重试：幂等返回，不再打款
    transfer.transfer.mockClear();
    setLogStatus('SUCCESS');
    const again = await service.retryWithdraw('runner', 'log1');
    expect(again.alreadySucceeded).toBe(true);
    expect(transfer.transfer).not.toHaveBeenCalled();

    // 处理中不允许重试
    setLogStatus('PROCESSING');
    await expectBiz(service.retryWithdraw('runner', 'log1'), ERRAND_ERR.WITHDRAW_LOG_INVALID);

    // 非本人 / 非提现记录
    prisma.errandWalletLog.findFirst.mockResolvedValueOnce(null);
    await expectBiz(service.retryWithdraw('other', 'log1'), ERRAND_ERR.WITHDRAW_LOG_INVALID);
    prisma.errandWalletLog.findFirst.mockResolvedValueOnce(logRow({ type: 'INCOME', status: 'FAILED' }));
    await expectBiz(service.retryWithdraw('runner', 'log1'), ERRAND_ERR.WITHDRAW_LOG_INVALID);
  });

  it('重试并发占位失败（已被其他请求抢占）返回 73012 不重复打款', async () => {
    const { service, prisma, transfer, setLogStatus } = makeWallet({ log: { status: 'FAILED' } });
    setLogStatus('FAILED');
    prisma.errandWalletLog.updateMany.mockResolvedValueOnce({ count: 0 });
    await expectBiz(service.retryWithdraw('runner', 'log1'), ERRAND_ERR.WITHDRAW_LOG_INVALID);
    expect(transfer.transfer).not.toHaveBeenCalled();
  });

  it('生产环境无打款凭证时 fail-closed 90003', async () => {
    process.env.NODE_ENV = 'production';
    const { service, prisma } = makeWallet();
    await expectBiz(service.withdraw('runner', '10'), 90003);
    expect(prisma.$transaction).not.toHaveBeenCalled();

    prisma.errandWalletLog.findFirst.mockResolvedValueOnce(logRow({ status: 'FAILED' }));
    await expectBiz(service.retryWithdraw('runner', 'log1'), 90003);
  });

  it('真实通道 PROCESSING：保持处理中，不置失败、不可重试', async () => {
    const { service, transfer, prisma } = makeWallet({
      transfer: {
        isReady: () => true,
        transfer: jest.fn().mockResolvedValue({
          success: false,
          status: 'PROCESSING',
          error: '打款处理中，请稍后查看进度',
          outBillNo: 'log1',
        }),
      },
      log: { detail: '提现至微信零钱' },
    });
    const res = await service.withdraw('runner', '10');
    expect(res.log.status).toBe('PROCESSING');
    expect(res.log.canRetry).toBe(false);
    expect(res.log.needConfirm).toBe(false);
    expect(prisma.errandWalletLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'log1', status: 'PROCESSING' }),
        data: expect.objectContaining({ status: 'PROCESSING' }),
      }),
    );
  });

  it('真实通道不确定异常（超时/网络）：保持 PROCESSING 待收敛，不误置 FAILED', async () => {
    const { service, prisma } = makeWallet({
      transfer: {
        isReady: () => true,
        transfer: jest.fn().mockRejectedValue(new Error('微信商家转账请求超时或网络异常')),
      },
    });
    const res = await service.withdraw('runner', '10');
    expect(res.log.status).toBe('PROCESSING');
    expect(res.log.canRetry).toBe(false);
    expect(prisma.errandWalletLog.updateMany).not.toHaveBeenCalled();
  });

  it('真实通道 WAIT_USER_CONFIRM：保持处理中并返回 packageInfo/mchId/appId', async () => {
    const { service, prisma } = makeWallet({
      transfer: {
        isReady: () => true,
        transfer: jest.fn().mockResolvedValue({
          success: false,
          status: 'WAIT_USER_CONFIRM',
          packageInfo: 'pkg_confirm_1',
          mchId: 'mch1',
          appId: 'app1',
          outBillNo: 'log1',
        }),
      },
    });
    const res = await service.withdraw('runner', '10');
    expect(res.log.status).toBe('PROCESSING');
    expect(res.log.needConfirm).toBe(true);
    expect(res.log.detail).toContain('确认收款');
    expect(res.needConfirm).toBe(true);
    expect(res.packageInfo).toBe('pkg_confirm_1');
    expect(res.mchId).toBe('mch1');
    expect(res.appId).toBe('app1');
    expect(prisma.errandWalletLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'log1', status: 'PROCESSING' }),
        data: expect.objectContaining({ detail: expect.stringContaining('确认收款') }),
      }),
    );
  });

  it('真实通道 FAILED：置 FAILED 可重试', async () => {
    const { service } = makeWallet({
      transfer: {
        isReady: () => true,
        transfer: jest.fn().mockResolvedValue({ success: false, status: 'FAILED', error: '余额不足', outBillNo: 'log1' }),
      },
    });
    const res = await service.withdraw('runner', '10');
    expect(res.log.status).toBe('FAILED');
    expect(res.log.canRetry).toBe(true);
    expect(res.log.detail).toContain('打款失败：余额不足');
    expect(res.needConfirm).toBe(false);
  });

  it('刷新进度：查询 SUCCESS 收敛；WAIT_USER_CONFIRM 返回 packageInfo；不确定保持处理中；非处理中直接返回', async () => {
    const { service, transfer, setLogStatus, prisma } = makeWallet({
      transfer: {
        isReady: () => true,
        query: jest.fn().mockResolvedValue({ success: true, status: 'SUCCESS' }),
      },
    });
    const done = await service.refreshWithdraw('runner', 'log1');
    expect(transfer.query).toHaveBeenCalledWith('log1');
    expect(done.log.status).toBe('SUCCESS');
    expect(done.needConfirm).toBe(false);

    // WAIT_USER_CONFIRM 重新下发 packageInfo
    setLogStatus('PROCESSING');
    transfer.query.mockResolvedValueOnce({
      success: false,
      status: 'WAIT_USER_CONFIRM',
      packageInfo: 'pkg_refresh',
      mchId: 'mch1',
      appId: 'app1',
    });
    const confirm = await service.refreshWithdraw('runner', 'log1');
    expect(confirm.needConfirm).toBe(true);
    expect(confirm.packageInfo).toBe('pkg_refresh');
    expect(confirm.mchId).toBe('mch1');
    expect(confirm.appId).toBe('app1');
    expect(confirm.log.status).toBe('PROCESSING');

    // 查询不确定：保持原样，不覆盖确认文案也不置失败
    setLogStatus('PROCESSING');
    transfer.query.mockResolvedValueOnce({ success: false, status: 'PROCESSING', error: '网络异常', uncertain: true });
    const keep = await service.refreshWithdraw('runner', 'log1');
    expect(keep.log.status).toBe('PROCESSING');
    expect(keep.log.detail).toContain('确认收款');

    // 已终态不再查询
    setLogStatus('SUCCESS');
    transfer.query.mockClear();
    const finalRes = await service.refreshWithdraw('runner', 'log1');
    expect(finalRes.log.status).toBe('SUCCESS');
    expect(transfer.query).not.toHaveBeenCalled();

    // 记录不存在
    prisma.errandWalletLog.findFirst.mockResolvedValueOnce(null);
    await expectBiz(service.refreshWithdraw('other', 'log1'), ERRAND_ERR.WITHDRAW_LOG_INVALID);
  });

  it('真实模式查询：FAILED/notFound 置失败可重试', async () => {
    const { service } = makeWallet({
      transfer: {
        isReady: () => true,
        query: jest.fn().mockResolvedValue({
          success: false,
          status: 'FAILED',
          error: '转账单不存在或已关闭',
          notFound: true,
        }),
      },
    });
    const res = await service.refreshWithdraw('runner', 'log1');
    expect(res.log.status).toBe('FAILED');
    expect(res.log.canRetry).toBe(true);
  });

  it('回调：验签结果按 out_bill_no 更新；过期单号忽略；FAILED 收到 SUCCESS 纠正', async () => {
    const { service, transfer, setLog, getLog } = makeWallet({
      transfer: {
        isReady: () => true,
        verifyNotify: jest.fn().mockReturnValue({ outBillNo: 'log1', state: 'SUCCESS', rawState: 'SUCCESS' }),
      },
      log: { status: 'PROCESSING' },
    });
    const ok = await service.handleTransferNotify('{}', { timestamp: '1', nonce: 'n', signature: 's' });
    expect(ok.code).toBe('SUCCESS');
    expect(transfer.verifyNotify).toHaveBeenCalled();
    expect(getLog().status).toBe('SUCCESS');
    expect(getLog().detail).toBe('提现成功，已打款至微信零钱');

    // 重试后的过期回调（当前 refId 已是新单号）：忽略，不改状态
    setLog(logRow({ status: 'PROCESSING', refId: 'log1_rable1' }));
    transfer.verifyNotify.mockReturnValueOnce({ outBillNo: 'log1', state: 'SUCCESS', rawState: 'SUCCESS' });
    const stale = await service.handleTransferNotify('{}', { timestamp: '1', nonce: 'n', signature: 's' });
    expect(stale.code).toBe('SUCCESS');
    expect(getLog().status).toBe('PROCESSING');

    // 重试新单号回调 FAILED -> FAILED
    transfer.verifyNotify.mockReturnValueOnce({
      outBillNo: 'log1_rable1',
      state: 'FAILED',
      rawState: 'FAIL',
      failReason: '账户异常',
    });
    await service.handleTransferNotify('{}', { timestamp: '1', nonce: 'n', signature: 's' });
    expect(getLog().status).toBe('FAILED');
    expect(getLog().detail).toContain('账户异常');

    // 本地 FAILED 收到 SUCCESS 回调：纠正为 SUCCESS
    setLog(logRow({ status: 'FAILED', refId: 'log1_rable1' }));
    transfer.verifyNotify.mockReturnValueOnce({ outBillNo: 'log1_rable1', state: 'SUCCESS', rawState: 'SUCCESS' });
    const correct = await service.handleTransferNotify('{}', { timestamp: '1', nonce: 'n', signature: 's' });
    expect(correct.code).toBe('SUCCESS');
    expect(getLog().status).toBe('SUCCESS');
  });

  it('回调：验签失败返回 FAIL；dev 无凭证走明文 body；生产无凭证 FAIL', async () => {
    const { service, transfer, setLog } = makeWallet({
      transfer: {
        isReady: () => true,
        verifyNotify: jest.fn(() => {
          throw new Error('微信转账回调验签失败');
        }),
      },
    });
    const bad = await service.handleTransferNotify('{}', { timestamp: '1', nonce: 'n', signature: 's' });
    expect(bad.code).toBe('FAIL');

    // dev 无凭证明文直达
    process.env.NODE_ENV = 'development';
    const dev = makeWallet();
    dev.setLog(logRow({ status: 'PROCESSING' }));
    const devOk = await dev.service.handleTransferNotify(JSON.stringify({ out_bill_no: 'log1', state: 'SUCCESS' }), {});
    expect(devOk.code).toBe('SUCCESS');
    expect((await dev.service.refreshWithdraw('runner', 'log1')).log.status).toBe('SUCCESS');

    // 生产无凭证 fail-closed
    process.env.NODE_ENV = 'production';
    const prod = makeWallet();
    const prodRes = await prod.service.handleTransferNotify('{}', {});
    expect(prodRes.code).toBe('FAIL');
    void transfer;
    void setLog;
  });

  it('定时收敛：未就绪跳过；就绪时查询 PROCESSING 流水并更新', async () => {
    const notReady = makeWallet();
    await expect(notReady.service.reconcileProcessingWithdrawals(10)).resolves.toBe(0);
    expect(notReady.prisma.errandWalletLog.findMany).not.toHaveBeenCalled();

    const { service, prisma, transfer } = makeWallet({
      transfer: {
        isReady: () => true,
        query: jest.fn().mockResolvedValue({ success: true, status: 'SUCCESS' }),
      },
      log: { status: 'PROCESSING' },
    });
    prisma.errandWalletLog.findMany.mockResolvedValueOnce([logRow({ status: 'PROCESSING' })]);
    const changed = await service.reconcileProcessingWithdrawals(10);
    expect(changed).toBe(1);
    expect(transfer.query).toHaveBeenCalledWith('log1');
    expect(prisma.errandWalletLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ type: 'WITHDRAW', status: 'PROCESSING' }),
        take: 10,
      }),
    );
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
