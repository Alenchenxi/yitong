import { MemberAutoRenewStatus, MemberRenewStatus, PayStatus } from '@prisma/client';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { isVipActive } from '../../src/common/profile/profile.util';
import { MEMBER_ERROR_CODES } from '../../src/modules/member/member.constants';
import { MemberAutoRenewService } from '../../src/modules/member/member-auto-renew.service';
import { reverseMemberRenewTx } from '../../src/modules/member/member.util';
import { WxAutoRenewService } from '../../src/modules/payment/wx-auto-renew.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function createFakePrisma() {
  const users = new Map<string, any>();
  const plans = new Map<string, any>();
  const contracts = new Map<string, any>();
  const records = new Map<string, any>();
  const orders = new Map<string, any>();
  const wallets = new Map<string, any>();
  const walletLogs: Array<Record<string, any>> = [];
  let seq = 0;
  const genId = (prefix: string) => `${prefix}_${++seq}`;
  const clone = (row: any) => (row ? { ...row } : row);
  const recordMatches = (row: Record<string, any>, where: Record<string, any>) => {
    if (where.id && row.id !== where.id) return false;
    if (where.contractId && row.contractId !== where.contractId) return false;
    if (where.orderId && row.orderId !== where.orderId) return false;
    if (where.status) {
      if (Array.isArray(where.status.in)) {
        if (!where.status.in.includes(row.status)) return false;
      } else if (row.status !== where.status) {
        return false;
      }
    }
    if (where.attempt !== undefined && row.attempt !== where.attempt) return false;
    if (where.nextRetryAt?.lte) {
      const limit = new Date(where.nextRetryAt.lte).getTime();
      if (!row.nextRetryAt || row.nextRetryAt.getTime() > limit) return false;
    }
    return true;
  };

  const prisma: any = {
    users,
    plans,
    contracts,
    records,
    orders,
    wallets,
    walletLogs,
    user: {
      findUnique: async ({ where }: any) => clone(users.get(where.id)) ?? null,
      update: async ({ where, data }: any) => {
        const row = users.get(where.id);
        if (!row) throw new Error('user not found');
        Object.assign(row, data);
        return clone(row);
      },
    },
    vipPlan: {
      findUnique: async ({ where }: any) => clone(plans.get(where.code)) ?? null,
    },
    memberAutoRenewContract: {
      findUnique: async ({ where }: any) => {
        if (where.id) return clone(contracts.get(where.id)) ?? null;
        if (where.userId) {
          const row = [...contracts.values()].find((c) => c.userId === where.userId);
          return row ? clone(row) : null;
        }
        return null;
      },
      findMany: async ({ where }: any) => {
        let rows = [...contracts.values()];
        if (where?.status) rows = rows.filter((c) => c.status === where.status);
        if (where?.OR) {
          rows = rows.filter((c) =>
            where.OR.some((cond: any) => {
              if (cond.nextChargeAt?.lte) {
                return !!c.nextChargeAt && c.nextChargeAt.getTime() <= new Date(cond.nextChargeAt.lte).getTime();
              }
              if (cond.nextRetryAt?.lte) {
                return !!c.nextRetryAt && c.nextRetryAt.getTime() <= new Date(cond.nextRetryAt.lte).getTime();
              }
              return false;
            }),
          );
        }
        rows.sort((a, b) => (a.nextChargeAt?.getTime() ?? Infinity) - (b.nextChargeAt?.getTime() ?? Infinity));
        return rows.map(clone);
      },
      create: async ({ data }: any) => {
        const row = {
          id: data.id ?? genId('contract'),
          status: MemberAutoRenewStatus.ACTIVE,
          channel: 'WXPAY_CONTRACT',
          signedAt: data.signedAt ?? new Date(),
          cancelledAt: null,
          cancelReason: null,
          nextChargeAt: data.nextChargeAt ?? null,
          retryCount: 0,
          nextRetryAt: null,
          lastFailureAt: null,
          lastFailureReason: null,
          lastOrderId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        contracts.set(row.id, row);
        return clone(row);
      },
      update: async ({ where, data }: any) => {
        const row = contracts.get(where.id);
        if (!row) throw new Error('contract not found');
        Object.assign(row, data);
        return clone(row);
      },
    },
    memberRenewRecord: {
      findUnique: async ({ where }: any) => {
        if (where.id) return clone(records.get(where.id)) ?? null;
        if (where.contractId_cycleKey) {
          const { contractId, cycleKey } = where.contractId_cycleKey;
          const row = [...records.values()].find((r) => r.contractId === contractId && r.cycleKey === cycleKey);
          return row ? clone(row) : null;
        }
        return null;
      },
      findFirst: async ({ where, orderBy }: any) => {
        const rows = [...records.values()]
          .filter((r) => recordMatches(r, where ?? {}))
          .sort((a, b) =>
            orderBy?.createdAt === 'asc'
              ? a.createdAt.getTime() - b.createdAt.getTime()
              : b.createdAt.getTime() - a.createdAt.getTime(),
          );
        return rows[0] ? clone(rows[0]) : null;
      },
      findMany: async ({ where }: any) =>
        [...records.values()]
          .filter((r) => !where?.userId || r.userId === where.userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map(clone),
      create: async ({ data }: any) => {
        const dup = [...records.values()].find(
          (r) => r.contractId === data.contractId && r.cycleKey === data.cycleKey,
        );
        if (dup) {
          const err: any = new Error('unique');
          err.code = 'P2002';
          throw err;
        }
        const row = {
          id: data.id ?? genId('rec'),
          status: MemberRenewStatus.PENDING,
          attempt: 1,
          orderId: null,
          chargedAt: null,
          failedAt: null,
          failureReason: null,
          nextRetryAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        records.set(row.id, row);
        return clone(row);
      },
      update: async ({ where, data }: any) => {
        const row = records.get(where.id);
        if (!row) throw new Error('record not found');
        Object.assign(row, data);
        return clone(row);
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const row of records.values()) {
          if (!recordMatches(row, where ?? {})) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      },
    },
    paymentOrder: {
      create: async ({ data }: any) => {
        const row = {
          id: data.id ?? genId('order'),
          autoRenew: false,
          renewContractId: null,
          renewRecordId: null,
          status: PayStatus.PENDING,
          paidAt: null,
          refundedAt: null,
          refundReason: null,
          wxTransactionId: null,
          fulfillmentApplied: false,
          createdAt: new Date(),
          ...data,
        };
        orders.set(row.id, row);
        return clone(row);
      },
      updateMany: async ({ where, data }: any) => {
        const row = orders.get(where.id);
        if (!row) return { count: 0 };
        if (where.status && row.status !== where.status) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
      findUnique: async ({ where }: any) => clone(orders.get(where.id)) ?? null,
    },
    bottleWallet: {
      findUnique: async ({ where }: any) => clone(wallets.get(where.userId)) ?? null,
      create: async ({ data }: any) => {
        const row = {
          id: genId('wallet'),
          userId: data.userId,
          beanPerm: 0,
          beanTemp: 0,
          tempExpireAt: null,
          flyCard: 0,
        };
        wallets.set(row.userId, row);
        return clone(row);
      },
      updateMany: async ({ where, data }: any) => {
        const row = wallets.get(where.userId);
        if (!row) return { count: 0 };
        if (where.beanPerm !== undefined && row.beanPerm !== where.beanPerm) return { count: 0 };
        if (where.beanTemp !== undefined && row.beanTemp !== where.beanTemp) return { count: 0 };
        if (where.flyCard !== undefined && row.flyCard !== where.flyCard) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    bottleWalletLog: {
      findUnique: async ({ where }: any) => {
        const row = walletLogs.find(
          (l) => (where.idempotencyKey && l.idempotencyKey === where.idempotencyKey) || (where.id && l.id === where.id),
        );
        return row ? clone(row) : null;
      },
      create: async ({ data }: any) => {
        if (data.idempotencyKey && walletLogs.some((l) => l.idempotencyKey === data.idempotencyKey)) {
          const err: any = new Error('unique');
          err.code = 'P2002';
          throw err;
        }
        const row = { id: genId('log'), ...data };
        walletLogs.push(row);
        return clone(row);
      },
    },
    $transaction: async (fn: (tx: any) => Promise<unknown>) => fn(prisma),
  };
  return prisma;
}

function seedPlan(prisma: any, overrides: Record<string, any> = {}) {
  const plan = {
    code: 'VIP_MONTH',
    name: '月卡会员',
    days: 30,
    price: { toString: () => '30.00' },
    bonusBeans: 300,
    autoRenew: true,
    enabled: true,
    ...overrides,
  };
  prisma.plans.set(plan.code, plan);
  return plan;
}

function seedUser(prisma: any, overrides: Record<string, any> = {}) {
  const user = {
    id: 'u1',
    openid: 'op1',
    nickname: '小明',
    avatarUrl: null,
    vipLevel: 0,
    vipExpireAt: null,
    deletedAt: null,
    ...overrides,
  };
  prisma.users.set(user.id, user);
  return user;
}

function seedContract(prisma: any, overrides: Record<string, any> = {}) {
  const row = {
    id: 'c1',
    userId: 'u1',
    planCode: 'VIP_MONTH',
    status: MemberAutoRenewStatus.ACTIVE,
    channel: 'WXPAY_CONTRACT',
    contractNo: 'AR-C1',
    wxContractId: 'wx_c1',
    signedAt: new Date(),
    cancelledAt: null,
    cancelReason: null,
    nextChargeAt: null,
    retryCount: 0,
    nextRetryAt: null,
    lastFailureAt: null,
    lastFailureReason: null,
    lastOrderId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
  prisma.contracts.set(row.id, row);
  return row;
}

function makeWx(overrides: Record<string, any> = {}) {
  return {
    isReady: jest.fn().mockReturnValue(false),
    signContract: jest.fn(async ({ contractCode }: any) => ({
      contractCode,
      wxContractId: `mock_contract_${contractCode}`,
      signParams: null,
      mock: true,
    })),
    chargeContract: jest.fn().mockResolvedValue({ success: true, transactionId: 'tx_mock', mock: true }),
    terminateContract: jest.fn().mockResolvedValue({ success: true, mock: true }),
    ...overrides,
  };
}

function makeService() {
  const prisma = createFakePrisma();
  const notification = { createOnce: jest.fn().mockResolvedValue({ created: true }) };
  const wx = makeWx();
  const service = new MemberAutoRenewService(prisma as never, notification as never, wx as never);
  return { service, prisma, notification, wx };
}

async function expectBizError(action: () => Promise<unknown>, code: number): Promise<void> {
  let caught: unknown;
  try {
    await action();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(BizException);
  expect((caught as BizException).bizCode).toBe(code);
}

describe('P25 会员自动续费：签约 / 开启 / 关闭', () => {
  it('有效会员开启自动续费：签约成功、不立即扣款，下次续费日为当前到期日', async () => {
    const { service, prisma, notification, wx } = makeService();
    const now = new Date('2026-12-27T00:00:00.000Z');
    seedPlan(prisma);
    const expire = new Date(now.getTime() + 10 * DAY_MS);
    seedUser(prisma, { vipLevel: 1, vipExpireAt: expire });
    const res = await service.enable('u1', 'VIP_MONTH', now);
    expect(wx.signContract).toHaveBeenCalledWith(
      expect.objectContaining({ openid: 'op1', planCode: 'VIP_MONTH' }),
    );
    expect(res.charged).toBe(false);
    expect(res.orderId).toBeNull();
    expect(res.mock).toBe(true);
    expect(res.autoRenew.enabled).toBe(true);
    expect(res.autoRenew.planCode).toBe('VIP_MONTH');
    expect(res.autoRenew.nextChargeAt).toBe(expire.toISOString());
    expect(prisma.orders.size).toBe(0);
    expect(wx.chargeContract).not.toHaveBeenCalled();
    expect(notification.createOnce).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', type: 'member_auto_renew_on' }),
    );
  });

  it('非会员开启自动续费：签约 + 立即扣首期，开通会员并赠豆，续费记录 SUCCESS', async () => {
    const { service, prisma, notification } = makeService();
    const now = new Date('2026-12-27T00:00:00.000Z');
    seedPlan(prisma);
    seedUser(prisma);
    const res = await service.enable('u1', 'VIP_MONTH', now);
    expect(res.charged).toBe(true);
    expect(res.orderId).toBeTruthy();
    expect(res.failureReason).toBeNull();
    const user = prisma.users.get('u1');
    expect(user.vipLevel).toBe(1);
    expect(user.vipExpireAt.getTime()).toBe(now.getTime() + 30 * DAY_MS);
    expect(prisma.wallets.get('u1').beanPerm).toBe(300);
    const order = prisma.orders.get(res.orderId);
    expect(order).toMatchObject({ status: PayStatus.PAID, autoRenew: true, vipPlanCode: 'VIP_MONTH' });
    const record = [...prisma.records.values()][0];
    expect(record).toMatchObject({ status: MemberRenewStatus.SUCCESS, orderId: res.orderId, attempt: 1 });
    const contract = [...prisma.contracts.values()][0];
    expect(contract.status).toBe(MemberAutoRenewStatus.ACTIVE);
    expect(contract.nextChargeAt.getTime()).toBe(now.getTime() + 30 * DAY_MS);
    const types = notification.createOnce.mock.calls.map((c: any[]) => c[0].type);
    expect(types).toContain('member_renewed');
    expect(types).toContain('member_auto_renew_on');
  });

  it('档位不支持自动续费抛 56004，档位不存在抛 56001', async () => {
    const { service, prisma } = makeService();
    seedPlan(prisma, { autoRenew: false });
    seedUser(prisma);
    await expectBizError(
      () => service.enable('u1', 'VIP_MONTH'),
      MEMBER_ERROR_CODES.AUTO_RENEW_PLAN_UNSUPPORTED,
    );
    await expectBizError(() => service.enable('u1', 'NOPE'), MEMBER_ERROR_CODES.PLAN_NOT_FOUND);
  });

  it('关闭自动续费：合同 CANCELLED、未完成记录 CANCELLED，之后定时任务不再扣款；重复关闭幂等', async () => {
    const { service, prisma, wx, notification } = makeService();
    const now = new Date('2026-12-27T00:00:00.000Z');
    seedPlan(prisma);
    const expire = new Date(now.getTime() + 2 * HOUR_MS);
    seedUser(prisma, { vipLevel: 1, vipExpireAt: expire });
    seedContract(prisma, { nextChargeAt: expire });
    prisma.records.set('r_pending', {
      id: 'r_pending',
      contractId: 'c1',
      userId: 'u1',
      planCode: 'VIP_MONTH',
      cycleKey: 'cycle:c1:2026-12-27',
      orderId: null,
      amount: { toString: () => '30.00' },
      status: MemberRenewStatus.FAILED,
      attempt: 2,
      scheduledFor: expire,
      chargedAt: null,
      failedAt: now,
      failureReason: '余额不足',
      nextRetryAt: new Date(now.getTime() + 6 * HOUR_MS),
      createdAt: now,
      updatedAt: now,
    });
    const status = await service.disable('u1', 'user_closed', now);
    expect(status.enabled).toBe(false);
    expect(status.status).toBe(MemberAutoRenewStatus.CANCELLED);
    expect(status.nextChargeDate).toBeNull();
    expect(wx.terminateContract).toHaveBeenCalledWith(
      expect.objectContaining({ contractCode: 'AR-C1' }),
    );
    const contract = prisma.contracts.get('c1');
    expect(contract).toMatchObject({
      status: MemberAutoRenewStatus.CANCELLED,
      cancelReason: 'user_closed',
      nextChargeAt: null,
      nextRetryAt: null,
    });
    expect(prisma.records.get('r_pending').status).toBe(MemberRenewStatus.CANCELLED);
    expect(prisma.records.get('r_pending').nextRetryAt).toBeNull();
    expect(notification.createOnce).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'member_auto_renew_off' }),
    );

    const again = await service.disable('u1', 'user_closed', now);
    expect(again.enabled).toBe(false);
    expect(wx.terminateContract).toHaveBeenCalledTimes(1);

    const run = await service.chargeDueContracts(new Date(now.getTime() + 10 * HOUR_MS));
    expect(run).toEqual({ processed: 0, success: 0, failed: 0 });
    expect(wx.chargeContract).not.toHaveBeenCalled();
  });

  it('重新开启时更换方案：同一合同行更新方案与签约信息', async () => {
    const { service, prisma } = makeService();
    const now = new Date('2026-12-27T00:00:00.000Z');
    seedPlan(prisma);
    seedPlan(prisma, {
      code: 'VIP_QUARTER',
      name: '季卡会员',
      days: 90,
      price: { toString: () => '88.00' },
      bonusBeans: 900,
    });
    seedUser(prisma, { vipLevel: 1, vipExpireAt: new Date(now.getTime() + 5 * DAY_MS) });
    seedContract(prisma, {
      status: MemberAutoRenewStatus.ACTIVE,
      planCode: 'VIP_MONTH',
      nextChargeAt: new Date(now.getTime() + 5 * DAY_MS),
    });
    const res = await service.enable('u1', 'VIP_QUARTER', now);
    expect(res.autoRenew.planCode).toBe('VIP_QUARTER');
    expect(res.autoRenew.planName).toBe('季卡会员');
    expect(prisma.contracts.size).toBe(1);
  });
});

describe('P25 会员自动续费：定时续费 / 失败重试 / 幂等 / 到期回落', () => {
  it('到期前 24h 窗口内自动续费成功：延长会员天数 + 赠豆 + 记录 SUCCESS + 下次扣款日顺延；重复执行幂等', async () => {
    const { service, prisma, wx } = makeService();
    const now = new Date('2026-12-27T00:00:00.000Z');
    seedPlan(prisma);
    const expire = new Date(now.getTime() + 2 * HOUR_MS);
    seedUser(prisma, { vipLevel: 1, vipExpireAt: expire });
    seedContract(prisma, { nextChargeAt: expire });

    const run = await service.chargeDueContracts(now);
    expect(run).toEqual({ processed: 1, success: 1, failed: 0 });
    expect(wx.chargeContract).toHaveBeenCalledTimes(1);
    const user = prisma.users.get('u1');
    expect(user.vipExpireAt.getTime()).toBe(expire.getTime() + 30 * DAY_MS);
    expect(prisma.wallets.get('u1').beanPerm).toBe(300);
    const record = [...prisma.records.values()][0];
    expect(record).toMatchObject({ status: MemberRenewStatus.SUCCESS, attempt: 1 });
    expect(record.chargedAt).toBeTruthy();
    expect(prisma.orders.get(record.orderId)).toMatchObject({
      status: PayStatus.PAID,
      autoRenew: true,
      renewRecordId: record.id,
      renewContractId: 'c1',
    });
    const contract = prisma.contracts.get('c1');
    expect(contract.nextChargeAt.getTime()).toBe(expire.getTime() + 30 * DAY_MS);
    expect(contract.retryCount).toBe(0);

    const runAgain = await service.chargeDueContracts(now);
    expect(runAgain).toEqual({ processed: 0, success: 0, failed: 0 });
    expect(wx.chargeContract).toHaveBeenCalledTimes(1);
    expect(prisma.orders.size).toBe(1);

    // 异常状态：合同 nextChargeAt 仍停在已成功周期，重复任务不应再次扣款
    contract.nextChargeAt = expire;
    const runStale = await service.chargeDueContracts(now);
    expect(runStale).toEqual({ processed: 0, success: 0, failed: 0 });
    expect(wx.chargeContract).toHaveBeenCalledTimes(1);
    expect(prisma.contracts.get('c1').nextChargeAt.getTime()).toBe(expire.getTime() + 30 * DAY_MS);
  });

  it('扣款失败：记录 FAILED + 6h 后自动重试，重试成功最终 SUCCESS 并通知', async () => {
    const { service, prisma, wx, notification } = makeService();
    const now = new Date('2026-12-27T00:00:00.000Z');
    seedPlan(prisma);
    const expire = new Date(now.getTime() + HOUR_MS);
    seedUser(prisma, { vipLevel: 1, vipExpireAt: expire });
    seedContract(prisma, { nextChargeAt: expire });
    wx.chargeContract
      .mockResolvedValueOnce({ success: false, failureReason: '余额不足', mock: true })
      .mockResolvedValueOnce({ success: true, transactionId: 'tx_retry', mock: true });

    const first = await service.chargeDueContracts(now);
    expect(first).toEqual({ processed: 1, success: 0, failed: 1 });
    const record = [...prisma.records.values()][0];
    expect(record).toMatchObject({ status: MemberRenewStatus.FAILED, attempt: 2, failureReason: '余额不足' });
    expect(record.nextRetryAt.getTime()).toBe(now.getTime() + 6 * HOUR_MS);
    expect(record.orderId).toBeTruthy();
    expect(prisma.orders.get(record.orderId).status).toBe(PayStatus.CLOSED);
    const contractAfterFail = prisma.contracts.get('c1');
    expect(contractAfterFail.retryCount).toBe(1);
    expect(contractAfterFail.nextRetryAt.getTime()).toBe(now.getTime() + 6 * HOUR_MS);
    expect(prisma.users.get('u1').vipExpireAt.getTime()).toBe(expire.getTime());
    expect(notification.createOnce).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'member_renew_failed', title: '会员 · 自动续费扣款失败' }),
    );

    // 未到重试时间不扣款
    const early = await service.chargeDueContracts(new Date(now.getTime() + 2 * HOUR_MS));
    expect(early.processed).toBe(0);
    expect(wx.chargeContract).toHaveBeenCalledTimes(1);

    const retryAt = new Date(now.getTime() + 7 * HOUR_MS);
    const second = await service.chargeDueContracts(retryAt);
    expect(second).toEqual({ processed: 1, success: 1, failed: 0 });
    expect(wx.chargeContract).toHaveBeenCalledTimes(2);
    const recordAfter = prisma.records.get(record.id);
    expect(recordAfter).toMatchObject({ status: MemberRenewStatus.SUCCESS, attempt: 2 });
    expect(prisma.users.get('u1').vipExpireAt.getTime()).toBe(retryAt.getTime() + 30 * DAY_MS);
    expect(prisma.contracts.get('c1').retryCount).toBe(0);
    expect(prisma.contracts.get('c1').nextChargeAt.getTime()).toBe(retryAt.getTime() + 30 * DAY_MS);
    const notifyTypes = notification.createOnce.mock.calls.map((c: any[]) => c[0].type);
    expect(notifyTypes).toContain('member_renewed');
  });

  it('连续 3 次扣款失败：停止自动续费（EXHAUSTED）不再扣款，会员到期后回落非会员', async () => {
    const { service, prisma, wx, notification } = makeService();
    const now = new Date('2026-12-27T00:00:00.000Z');
    seedPlan(prisma);
    const expire = new Date(now.getTime() + HOUR_MS);
    seedUser(prisma, { vipLevel: 1, vipExpireAt: expire });
    seedContract(prisma, { nextChargeAt: expire });
    wx.chargeContract.mockResolvedValue({ success: false, failureReason: '余额不足', mock: true });

    await service.chargeDueContracts(now);
    await service.chargeDueContracts(new Date(now.getTime() + 7 * HOUR_MS));
    const finalRun = await service.chargeDueContracts(new Date(now.getTime() + 32 * HOUR_MS));
    expect(finalRun).toEqual({ processed: 1, success: 0, failed: 1 });
    expect(wx.chargeContract).toHaveBeenCalledTimes(3);
    const record = [...prisma.records.values()][0];
    expect(record).toMatchObject({ status: MemberRenewStatus.FAILED, attempt: 3 });
    expect(record.nextRetryAt).toBeNull();
    const contract = prisma.contracts.get('c1');
    expect(contract).toMatchObject({
      status: MemberAutoRenewStatus.EXHAUSTED,
      cancelReason: 'renewal_failed',
      nextChargeAt: null,
      nextRetryAt: null,
      retryCount: 3,
    });
    expect(prisma.users.get('u1').vipExpireAt.getTime()).toBe(expire.getTime());
    expect(isVipActive(prisma.users.get('u1'), new Date(now.getTime() + 48 * HOUR_MS))).toBe(false);
    const finalNotify = notification.createOnce.mock.calls
      .map((c: any[]) => c[0])
      .find((p: any) => p.title === '会员 · 自动续费已停止');
    expect(finalNotify).toBeTruthy();
    expect(finalNotify.content).toContain('可手动续费');

    const after = await service.chargeDueContracts(new Date(now.getTime() + 50 * HOUR_MS));
    expect(after).toEqual({ processed: 0, success: 0, failed: 0 });
    expect(wx.chargeContract).toHaveBeenCalledTimes(3);
    const status = await service.getStatus('u1');
    expect(status.enabled).toBe(false);
    expect(status.status).toBe(MemberAutoRenewStatus.EXHAUSTED);
  });

  it('prod 缺委托代扣凭证：开启自动续费 fail-closed 90003', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const prisma = createFakePrisma();
      const notification = { createOnce: jest.fn().mockResolvedValue({ created: true }) };
      const wx = makeWx({
        signContract: jest.fn().mockRejectedValue(new BizException(90003, '微信委托代扣凭证未配置，无法使用自动续费', 503)),
      });
      const service = new MemberAutoRenewService(prisma as never, notification as never, wx as never);
      seedPlan(prisma);
      seedUser(prisma, { vipLevel: 1, vipExpireAt: new Date(Date.now() + DAY_MS) });
      await expectBizError(() => service.enable('u1', 'VIP_MONTH'), 90003);
      expect(prisma.contracts.size).toBe(0);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});

describe('P25 会员自动续费：退款回滚', () => {
  it('续费订单退款：续费记录置 REFUNDED；仍有剩余会员期则重算下次扣款日，无剩余则关闭合同；幂等', async () => {
    const prisma = createFakePrisma();
    const now = new Date('2026-12-27T00:00:00.000Z');
    seedUser(prisma, { vipLevel: 1, vipExpireAt: new Date(now.getTime() + 20 * DAY_MS) });
    seedContract(prisma, { nextChargeAt: new Date(now.getTime() + 20 * DAY_MS) });
    prisma.records.set('r1', {
      id: 'r1',
      contractId: 'c1',
      userId: 'u1',
      planCode: 'VIP_MONTH',
      cycleKey: 'cycle:c1:2026-12-27',
      orderId: 'o_renew_1',
      amount: { toString: () => '30.00' },
      status: MemberRenewStatus.SUCCESS,
      attempt: 1,
      scheduledFor: now,
      chargedAt: now,
      failedAt: null,
      failureReason: null,
      nextRetryAt: null,
      createdAt: now,
      updatedAt: now,
    });
    await reverseMemberRenewTx(prisma as never, { orderId: 'o_renew_1', renewRecordId: 'r1', now });
    expect(prisma.records.get('r1').status).toBe(MemberRenewStatus.REFUNDED);
    expect(prisma.contracts.get('c1').nextChargeAt.getTime()).toBe(
      prisma.users.get('u1').vipExpireAt.getTime(),
    );
    const snapshot = { nextChargeAt: prisma.contracts.get('c1').nextChargeAt.getTime() };
    await reverseMemberRenewTx(prisma as never, { orderId: 'o_renew_1', renewRecordId: 'r1', now });
    expect(prisma.contracts.get('c1').nextChargeAt.getTime()).toBe(snapshot.nextChargeAt);

    // 无剩余会员期：关闭合同避免立即再次扣款
    prisma.users.get('u1').vipExpireAt = null;
    prisma.records.set('r2', {
      id: 'r2',
      contractId: 'c1',
      userId: 'u1',
      planCode: 'VIP_MONTH',
      cycleKey: 'cycle:c1:2026-12-28',
      orderId: 'o_renew_2',
      amount: { toString: () => '30.00' },
      status: MemberRenewStatus.SUCCESS,
      attempt: 1,
      scheduledFor: now,
      chargedAt: now,
      failedAt: null,
      failureReason: null,
      nextRetryAt: null,
      createdAt: now,
      updatedAt: now,
    });
    await reverseMemberRenewTx(prisma as never, { orderId: 'o_renew_2', now });
    expect(prisma.records.get('r2').status).toBe(MemberRenewStatus.REFUNDED);
    expect(prisma.contracts.get('c1')).toMatchObject({
      status: MemberAutoRenewStatus.CANCELLED,
      cancelReason: 'renewal_refunded',
      nextChargeAt: null,
    });
  });
});

describe('P25 WxAutoRenewService：委托代扣凭证策略', () => {
  const makeWxService = (env: Record<string, string>, wxReady: boolean) =>
    new WxAutoRenewService(
      { get: (k: string) => env[k] ?? '' } as never,
      { isReady: () => wxReady } as never,
    );

  it('dev 缺凭证：isReady=false，签约/扣款走 mock，WX_AUTO_RENEW_MOCK_FAIL=1 模拟扣款失败', async () => {
    const svc = makeWxService({}, false);
    expect(svc.isReady()).toBe(false);
    const signed = await svc.signContract({
      contractCode: 'AR1',
      openid: 'op',
      userId: 'u1',
      planCode: 'VIP_MONTH',
    });
    expect(signed).toMatchObject({ contractCode: 'AR1', mock: true });
    expect(signed.wxContractId).toContain('AR1');
    const charged = await svc.chargeContract({
      contractCode: 'AR1',
      outTradeNo: 'o1',
      amountFen: 3000,
      description: '续费',
      openid: 'op',
    });
    expect(charged).toMatchObject({ success: true, mock: true });

    const prev = process.env.WX_AUTO_RENEW_MOCK_FAIL;
    process.env.WX_AUTO_RENEW_MOCK_FAIL = '1';
    try {
      const failed = await svc.chargeContract({
        contractCode: 'AR1',
        outTradeNo: 'o2',
        amountFen: 3000,
        description: '续费',
        openid: 'op',
      });
      expect(failed.success).toBe(false);
      expect(failed.failureReason).toContain('mock');
    } finally {
      if (prev === undefined) delete process.env.WX_AUTO_RENEW_MOCK_FAIL;
      else process.env.WX_AUTO_RENEW_MOCK_FAIL = prev;
    }
  });

  it('prod 缺凭证：签约/扣款 fail-closed 抛 90003', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const svc = makeWxService({ WX_PAY_CONTRACT_TEMPLATE_ID: 'tpl', WX_PAY_CONTRACT_PLAN_ID: 'plan' }, false);
      expect(svc.isReady()).toBe(false);
      await expectBizError(
        () =>
          svc.signContract({
            contractCode: 'AR1',
            openid: 'op',
            userId: 'u1',
            planCode: 'VIP_MONTH',
          }),
        90003,
      );
      await expectBizError(
        () =>
          svc.chargeContract({
            contractCode: 'AR1',
            outTradeNo: 'o1',
            amountFen: 3000,
            description: '续费',
            openid: 'op',
          }),
        90003,
      );
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});
