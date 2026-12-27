import { PayScene, PayStatus } from '@prisma/client';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { MemberService } from '../../src/modules/member/member.service';
import { MEMBER_ERROR_CODES } from '../../src/modules/member/member.constants';
import { applyMemberVipTx, reverseMemberVipTx } from '../../src/modules/member/member.util';
import { PaymentService } from '../../src/modules/payment/payment.service';

const DAY_MS = 24 * 60 * 60 * 1000;

const PLAN_MONTH = {
  id: 'vip_plan_month',
  code: 'VIP_MONTH',
  name: '月卡会员',
  days: 30,
  price: { toString: () => '30.00' },
  bonusBeans: 300,
  tag: '热门',
  description: '30 天会员权益 + 300 校园豆',
  xpayProductId: null,
  autoRenew: false,
  sortOrder: 10,
  enabled: true,
};

function createTx(initial: {
  vipLevel?: number;
  vipExpireAt?: Date | null;
  beanPerm?: number;
  beanTemp?: number;
} = {}) {
  const user = { id: 'u1', vipLevel: initial.vipLevel ?? 0, vipExpireAt: initial.vipExpireAt ?? null };
  const wallet = {
    id: 'w1',
    userId: 'u1',
    beanPerm: initial.beanPerm ?? 0,
    beanTemp: initial.beanTemp ?? 0,
    tempExpireAt: null as Date | null,
    flyCard: 0,
  };
  const logs: Array<Record<string, any>> = [];
  const tx: any = {
    vipPlan: { findUnique: jest.fn(async ({ where }: any) => (where.code === PLAN_MONTH.code ? PLAN_MONTH : null)) },
    user: {
      findUnique: jest.fn(async () => ({ ...user })),
      update: jest.fn(async ({ data }: any) => {
        if (data.vipLevel !== undefined) user.vipLevel = data.vipLevel;
        if (data.vipExpireAt !== undefined) user.vipExpireAt = data.vipExpireAt;
        return { ...user };
      }),
    },
    bottleWallet: {
      findUnique: jest.fn(async () => ({ ...wallet })),
      create: jest.fn(async ({ data }: any) => ({ ...wallet, ...data })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const matches =
          where.userId === wallet.userId
          && (where.beanPerm === undefined || where.beanPerm === wallet.beanPerm)
          && (where.beanTemp === undefined || where.beanTemp === wallet.beanTemp)
          && (where.flyCard === undefined || where.flyCard === wallet.flyCard);
        if (!matches) return { count: 0 };
        Object.assign(wallet, data);
        return { count: 1 };
      }),
    },
    bottleWalletLog: {
      findUnique: jest.fn(async ({ where }: any) =>
        logs.find((l) => l.idempotencyKey === where.idempotencyKey) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        if (logs.some((l) => l.idempotencyKey === data.idempotencyKey)) {
          const err: any = new Error('unique');
          err.code = 'P2002';
          throw err;
        }
        const row = { id: `log_${logs.length}`, ...data };
        logs.push(row);
        return row;
      }),
    },
  };
  return { tx, user, wallet, logs };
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

describe('P24-06 会员履约/退款事务', () => {
  it('开通会员：30 天有效 + 赠 300 豆；同一订单重放不重复延长或赠豆', async () => {
    const now = new Date('2026-12-27T00:00:00.000Z');
    const { tx, user, wallet, logs } = createTx();
    const first = await applyMemberVipTx(tx, { orderId: 'o1', userId: 'u1', planCode: 'VIP_MONTH', now });
    expect(first.idempotent).toBe(false);
    expect(first.days).toBe(30);
    expect(first.expiresAt.getTime()).toBe(now.getTime() + 30 * DAY_MS);
    expect(user.vipLevel).toBe(1);
    expect(user.vipExpireAt?.getTime()).toBe(now.getTime() + 30 * DAY_MS);
    expect(wallet.beanPerm).toBe(300);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ source: 'RECHARGE', delta: 300, idempotencyKey: 'member:o1', refId: 'o1' });

    const replay = await applyMemberVipTx(tx, { orderId: 'o1', userId: 'u1', planCode: 'VIP_MONTH', now });
    expect(replay.idempotent).toBe(true);
    expect(user.vipExpireAt?.getTime()).toBe(now.getTime() + 30 * DAY_MS);
    expect(wallet.beanPerm).toBe(300);
    expect(logs).toHaveLength(1);
  });

  it('续费累加：有效会员从当前到期日顺延，而非从当前时间重算', async () => {
    const now = new Date('2026-12-27T00:00:00.000Z');
    const currentExpire = new Date(now.getTime() + 10 * DAY_MS);
    const { tx, user } = createTx({ vipLevel: 1, vipExpireAt: currentExpire, beanPerm: 10 });
    await applyMemberVipTx(tx, { orderId: 'o2', userId: 'u1', planCode: 'VIP_MONTH', now });
    expect(user.vipExpireAt?.getTime()).toBe(currentExpire.getTime() + 30 * DAY_MS);
  });

  it('已过期会员续费从当前时间起算', async () => {
    const now = new Date('2026-12-27T00:00:00.000Z');
    const { tx, user } = createTx({ vipLevel: 1, vipExpireAt: new Date(now.getTime() - 5 * DAY_MS) });
    await applyMemberVipTx(tx, { orderId: 'o3', userId: 'u1', planCode: 'VIP_MONTH', now });
    expect(user.vipExpireAt?.getTime()).toBe(now.getTime() + 30 * DAY_MS);
  });

  it('档位不存在抛 56001', async () => {
    const { tx } = createTx();
    await expectBizError(
      () => applyMemberVipTx(tx, { orderId: 'o4', userId: 'u1', planCode: 'NOPE' }),
      MEMBER_ERROR_CODES.PLAN_NOT_FOUND,
    );
  });

  it('退款回滚：回收赠豆 + 回退 30 天，重复调用幂等', async () => {
    const now = new Date('2026-12-27T00:00:00.000Z');
    const { tx, user, wallet, logs } = createTx({ beanPerm: 100 });
    await applyMemberVipTx(tx, { orderId: 'o5', userId: 'u1', planCode: 'VIP_MONTH', now });
    expect(wallet.beanPerm).toBe(400);
    await reverseMemberVipTx(tx, { orderId: 'o5', userId: 'u1', planCode: 'VIP_MONTH', now });
    expect(wallet.beanPerm).toBe(100);
    expect(user.vipLevel).toBe(0);
    expect(user.vipExpireAt).toBeNull();
    expect(logs[logs.length - 1]).toMatchObject({ source: 'REFUND', delta: -300, idempotencyKey: 'member_refund:o5' });

    await reverseMemberVipTx(tx, { orderId: 'o5', userId: 'u1', planCode: 'VIP_MONTH', now });
    expect(wallet.beanPerm).toBe(100);
    expect(logs.filter((l) => l.idempotencyKey === 'member_refund:o5')).toHaveLength(1);
  });
});

function makeMemberService(overrides: {
  user?: Record<string, any> | null;
  cosmetic?: Record<string, any> | null;
  plans?: any[];
  createOnce?: jest.Mock;
  payment?: Record<string, any>;
} = {}) {
  const user = overrides.user === undefined
    ? { id: 'u1', nickname: '小明', avatarUrl: null, vipLevel: 0, vipExpireAt: null }
    : overrides.user;
  const cosmetic = overrides.cosmetic ?? null;
  const prisma: any = {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    userVipCosmetic: {
      findUnique: jest.fn().mockResolvedValue(cosmetic),
      upsert: jest.fn(async ({ create }: any) => ({ id: 'c1', ...create })),
    },
    vipPlan: { findMany: jest.fn().mockResolvedValue(overrides.plans ?? [PLAN_MONTH]) },
    paymentOrder: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
  };
  const payment = overrides.payment ?? { createMemberVipOrder: jest.fn().mockResolvedValue({ orderId: 'o1' }) };
  const notification = { createOnce: overrides.createOnce ?? jest.fn().mockResolvedValue({ created: true }) };
  const service = new MemberService(prisma as never, payment as never, notification as never);
  return { service, prisma, payment, notification };
}

describe('P24-06 会员服务：状态/档位/装扮门槛/到期提醒', () => {
  it('非会员状态：isVip=false，提示开通', async () => {
    const { service } = makeMemberService();
    const st = await service.getStatus('u1');
    expect(st.isVip).toBe(false);
    expect(st.daysRemaining).toBe(0);
    expect(st.expiringSoon).toBe(false);
    expect(st.benefits.length).toBeGreaterThan(0);
    expect(st.cosmetics.effective).toMatchObject({ skinId: 'default', avatarFrame: 'frame-none' });
  });

  it('会员剩余 ≤7 天：expiringSoon=true 且提示续费', async () => {
    const expire = new Date(Date.now() + 2 * DAY_MS);
    const { service } = makeMemberService({ user: { id: 'u1', nickname: '小明', avatarUrl: null, vipLevel: 1, vipExpireAt: expire } });
    const st = await service.getStatus('u1');
    expect(st.isVip).toBe(true);
    expect(st.expiringSoon).toBe(true);
    expect(st.daysRemaining).toBe(2);
    expect(st.renewTip).toContain('到期');
  });

  it('已过期会员：isVip=false 且 expired=true', async () => {
    const expire = new Date(Date.now() - DAY_MS);
    const { service } = makeMemberService({ user: { id: 'u1', nickname: '小明', avatarUrl: null, vipLevel: 1, vipExpireAt: expire } });
    const st = await service.getStatus('u1');
    expect(st.isVip).toBe(false);
    expect(st.expired).toBe(true);
    expect(st.renewTip).toContain('过期');
  });

  it('会员过期后历史 VIP 皮肤回落默认，但 raw 仍保留选择', async () => {
    const { service } = makeMemberService({
      user: { id: 'u1', nickname: '小明', avatarUrl: null, vipLevel: 1, vipExpireAt: new Date(Date.now() - 1000) },
      cosmetic: { skinId: 'royal', avatarFrame: 'frame-gold', bubbleDeco: 'deco-star', title: 'title-vip' },
    });
    const c = await service.getCosmetics('u1');
    expect(c.isVip).toBe(false);
    expect(c.raw).toMatchObject({ skinId: 'royal', title: 'title-vip' });
    expect(c.effective).toMatchObject({ skinId: 'default', avatarFrame: 'frame-none', bubbleDeco: 'deco-none', title: 'title-none' });
  });

  it('非会员保存会员专属皮肤抛 56002；免费皮肤可保存', async () => {
    const { service, prisma } = makeMemberService();
    await expectBizError(() => service.saveCosmetics('u1', { skinId: 'royal' }), MEMBER_ERROR_CODES.VIP_ONLY_COSMETIC);
    expect(prisma.userVipCosmetic.upsert).not.toHaveBeenCalled();
    const res = await service.saveCosmetics('u1', { skinId: 'sakura' });
    expect(res.raw.skinId).toBe('sakura');
    expect(prisma.userVipCosmetic.upsert).toHaveBeenCalled();
  });

  it('不存在的皮肤抛 56003', async () => {
    const { service } = makeMemberService({
      user: { id: 'u1', nickname: '小明', avatarUrl: null, vipLevel: 1, vipExpireAt: new Date(Date.now() + DAY_MS) },
    });
    await expectBizError(() => service.saveCosmetics('u1', { avatarFrame: 'nope' }), MEMBER_ERROR_CODES.COSMETIC_INVALID);
  });

  it('会员可保存会员专属装扮（皮肤/头像框/气泡/称号）', async () => {
    const { service } = makeMemberService({
      user: { id: 'u1', nickname: '小明', avatarUrl: null, vipLevel: 1, vipExpireAt: new Date(Date.now() + 10 * DAY_MS) },
    });
    const res = await service.saveCosmetics('u1', {
      skinId: 'royal',
      avatarFrame: 'frame-gold',
      bubbleDeco: 'deco-star',
      title: 'title-vip',
    });
    expect(res.isVip).toBe(true);
    expect(res.effective).toMatchObject({
      skinId: 'royal',
      avatarFrame: 'frame-gold',
      bubbleDeco: 'deco-star',
      title: 'title-vip',
    });
  });

  it('getPlans 返回启用档位（含价格字符串/天数/赠豆）与权益列表', async () => {
    const { service } = makeMemberService();
    const res = await service.getPlans();
    expect(res.list[0]).toMatchObject({ code: 'VIP_MONTH', price: '30.00', days: 30, bonusBeans: 300 });
    expect(res.benefits.length).toBeGreaterThan(0);
  });

  it('到期提醒：每个用户按到期时间幂等通知', async () => {
    const now = new Date('2026-12-27T00:00:00.000Z');
    const soon = new Date(now.getTime() + 2 * DAY_MS);
    const createOnce = jest.fn().mockResolvedValue({ created: true });
    const prisma: any = {
      user: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ id: 'u1', vipExpireAt: soon }])
          .mockResolvedValueOnce([{ id: 'u2', vipExpireAt: new Date(now.getTime() - 3600_000) }]),
      },
    };
    const service = new MemberService(prisma as never, {} as never, { createOnce } as never);
    const r = await service.sendVipExpiryReminders(now);
    expect(r).toEqual({ expiringNotified: 1, expiredNotified: 1 });
    expect(createOnce).toHaveBeenCalledTimes(2);
    const first = createOnce.mock.calls[0][0];
    expect(first).toMatchObject({ userId: 'u1', type: 'member_expiring' });
    expect(first.dedupKey).toContain('vip_expiring:');
  });
});

function makePaymentService(overrides: { prisma?: Record<string, any>; wxXPay?: Record<string, any>; xpayPropSync?: Record<string, any> } = {}) {
  const prisma: Record<string, any> = {
    paymentOrder: {
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(),
    },
    vipPlan: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    $transaction: jest.fn(async (fn: (tx: Record<string, any>) => Promise<unknown>) => fn(prisma)),
    ...(overrides.prisma ?? {}),
  };
  const wxXPay: Record<string, any> = {
    isReady: jest.fn().mockReturnValue(false),
    buildGoodsPayParams: jest.fn().mockReturnValue({ signData: 's', paySig: 'p', signature: 'x', mode: 'short_series_goods' }),
    ...(overrides.wxXPay ?? {}),
  };
  const xpayPropSync: Record<string, any> = {
    assertBottlePropReadyOrThrow: jest.fn().mockReturnValue('bp_bean6_p600'),
    assertVipPropReadyOrThrow: jest.fn().mockReturnValue('vp_vipmonth_p3000'),
    ...(overrides.xpayPropSync ?? {}),
  };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const service = new PaymentService(
    prisma as never,
    { get: jest.fn() } as never,
    { isReady: jest.fn().mockReturnValue(false) } as never,
    wxXPay as never,
    xpayPropSync as never,
    notification as never,
    {} as never,
    { invalidateFeedCache: jest.fn() } as never,
    {} as never,
  );
  return { service, prisma, wxXPay, xpayPropSync, notification };
}

const memberOrder = (overrides: Record<string, unknown> = {}) => ({
  id: 'o_member',
  scene: PayScene.MEMBER_VIP,
  channel: 'XPAY',
  userId: 'u1',
  vipPlanCode: 'VIP_MONTH',
  amount: { toString: () => '30.00' },
  status: PayStatus.PENDING,
  wxTransactionId: null,
  fulfillmentApplied: false,
  createdAt: new Date('2026-12-27T00:00:00.000Z'),
  ...overrides,
});

describe('P24-06 会员下单与支付通道', () => {
  it('档位不存在抛 56001', async () => {
    const { service, prisma } = makePaymentService();
    prisma.vipPlan.findUnique.mockResolvedValue(null);
    await expectBizError(() => service.createMemberVipOrder('u1', { planCode: 'NOPE' }), MEMBER_ERROR_CODES.PLAN_NOT_FOUND);
  });

  it('dev mock：无虚拟支付凭证时直接履约并返回 PAID', async () => {
    const order = memberOrder();
    const { service, prisma } = makePaymentService();
    prisma.vipPlan.findUnique.mockResolvedValue(PLAN_MONTH);
    prisma.paymentOrder.findFirst.mockResolvedValue(null);
    prisma.paymentOrder.create.mockResolvedValue(order);
    prisma.paymentOrder.findUnique.mockResolvedValue({ ...order, status: PayStatus.PAID });
    const fulfillSpy = jest.spyOn(service, 'fulfillOrder').mockResolvedValue(undefined);
    const res = await service.createMemberVipOrder('u1', { planCode: 'VIP_MONTH' });
    expect(res).toMatchObject({ orderId: 'o_member', planCode: 'VIP_MONTH', days: 30, bonusBeans: 300, status: PayStatus.PAID, mock: true, virtualPayParams: null });
    expect(fulfillSpy).toHaveBeenCalledWith('o_member');
  });

  it('prod 缺虚拟支付凭证：90003 fail-closed', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { service, prisma } = makePaymentService();
      prisma.vipPlan.findUnique.mockResolvedValue(PLAN_MONTH);
      prisma.paymentOrder.findFirst.mockResolvedValue(null);
      prisma.paymentOrder.create.mockResolvedValue(memberOrder());
      await expectBizError(() => service.createMemberVipOrder('u1', { planCode: 'VIP_MONTH' }), 90003);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('真实 XPAY：缺少 openid / sessionKey 抛 90003；齐全时返回 virtualPayParams（productId 来自 XpayPropSync 守卫）', async () => {
    const { service, prisma, wxXPay, xpayPropSync } = makePaymentService({ wxXPay: { isReady: jest.fn().mockReturnValue(true) } });
    prisma.vipPlan.findUnique.mockResolvedValue(PLAN_MONTH);
    prisma.paymentOrder.findFirst.mockResolvedValue(null);
    prisma.paymentOrder.create.mockResolvedValue(memberOrder());
    prisma.user.findUnique.mockResolvedValue({ openid: 'op', sessionKey: null });
    await expectBizError(() => service.createMemberVipOrder('u1', { planCode: 'VIP_MONTH' }), 90003);

    prisma.user.findUnique.mockResolvedValue({ openid: 'op', sessionKey: 'sk' });
    const res = await service.createMemberVipOrder('u1', { planCode: 'VIP_MONTH' });
    expect(xpayPropSync.assertVipPropReadyOrThrow).toHaveBeenCalledWith(PLAN_MONTH);
    expect(res.mock).toBe(false);
    expect(res.virtualPayParams).toBeTruthy();
    expect(wxXPay.buildGoodsPayParams).toHaveBeenCalledWith(
      expect.objectContaining({ outTradeNo: 'o_member', goodsPriceFen: 3000, productId: 'vp_vipmonth_p3000', sessionKey: 'sk' }),
    );
  });

  it('真实 XPAY：档位道具未 READY 抛 50008 且不关闭/建单', async () => {
    const { service, prisma } = makePaymentService({
      wxXPay: { isReady: jest.fn().mockReturnValue(true) },
      xpayPropSync: {
        assertVipPropReadyOrThrow: jest.fn(() => {
          throw new BizException(50008, '当前支付人数过多，请稍后重试', 409);
        }),
      },
    });
    prisma.vipPlan.findUnique.mockResolvedValue(PLAN_MONTH);
    await expectBizError(() => service.createMemberVipOrder('u1', { planCode: 'VIP_MONTH' }), 50008);
    expect(prisma.paymentOrder.updateMany).not.toHaveBeenCalled();
    expect(prisma.paymentOrder.create).not.toHaveBeenCalled();
  });

  it('改价后旧价 PENDING 单不再复用：置 CLOSED 且 pendingWhere 带当前档位价', async () => {
    const { service, prisma } = makePaymentService();
    prisma.vipPlan.findUnique.mockResolvedValue(PLAN_MONTH);
    prisma.paymentOrder.findFirst.mockResolvedValue(null);
    prisma.paymentOrder.create.mockResolvedValue(memberOrder());
    prisma.paymentOrder.findUnique.mockResolvedValue(memberOrder({ status: PayStatus.PAID }));
    jest.spyOn(service, 'fulfillOrder').mockResolvedValue(undefined);
    await service.createMemberVipOrder('u1', { planCode: 'VIP_MONTH' });
    expect(prisma.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          scene: PayScene.MEMBER_VIP,
          userId: 'u1',
          vipPlanCode: 'VIP_MONTH',
          status: PayStatus.PENDING,
          amount: { not: PLAN_MONTH.price },
        }),
        data: { status: PayStatus.CLOSED },
      }),
    );
    expect(prisma.paymentOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          scene: PayScene.MEMBER_VIP,
          userId: 'u1',
          vipPlanCode: 'VIP_MONTH',
          amount: PLAN_MONTH.price,
          status: PayStatus.PENDING,
        }),
      }),
    );
  });

  it('会员订单不支持用户自助退款（50013）', async () => {
    const { service, prisma } = makePaymentService();
    prisma.paymentOrder.findUnique.mockResolvedValue(memberOrder({ status: PayStatus.PAID }));
    await expectBizError(() => service.refundOrder('u1', 'o_member'), 50013);
  });
});
