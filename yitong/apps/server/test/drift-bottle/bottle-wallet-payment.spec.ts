import { HttpStatus } from '@nestjs/common';
import { PayScene, PayStatus } from '@prisma/client';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { PaymentService } from '../../src/modules/payment/payment.service';
import {
  creditRechargePackageTx,
  exchangeBeansToFlyCardsTx,
  loadWalletTx,
  reverseRechargeTx,
  spendBeansTx,
  type WalletState,
} from '../../src/modules/drift-bottle/bottle-wallet.util';

type AnyFn = jest.Mock;

function createWalletTx(initial: Partial<WalletState> = {}, userId = 'u1') {
  const state: WalletState = {
    id: 'w1',
    userId,
    beanPerm: 0,
    beanTemp: 0,
    tempExpireAt: null,
    flyCard: 0,
    ...initial,
  };
  const logs: Array<Record<string, unknown>> = [];
  const tx: any = {
    bottleWallet: {
      findUnique: jest.fn(async ({ where }: any) => (where.userId === state.userId ? { ...state } : null)),
      create: jest.fn(async ({ data }: any) => ({ ...state, ...data })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const matches =
          where.userId === state.userId
          && (where.beanPerm === undefined || where.beanPerm === state.beanPerm)
          && (where.beanTemp === undefined || where.beanTemp === state.beanTemp)
          && (where.flyCard === undefined || where.flyCard === state.flyCard);
        if (matches) {
          Object.assign(state, data);
          return { count: 1 };
        }
        return { count: 0 };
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
        const row = { id: `log_${logs.length}`, createdAt: new Date(), ...data };
        logs.push(row);
        return row;
      }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    bottleRechargePackage: { findUnique: jest.fn() },
    user: {
      findUnique: jest.fn().mockResolvedValue({ vipLevel: 0, vipExpireAt: null }),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  return { tx, state, logs };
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

describe('P24-03 钱包事务：扣豆/临时豆/幂等/兑换/充值入账', () => {
  it('扣豆优先消耗临时豆，同一幂等键重复调用不重复扣减', async () => {
    const { tx, state, logs } = createWalletTx({ beanPerm: 30, beanTemp: 20 });
    const first = await spendBeansTx(tx, 'u1', 35, {
      source: 'MATCH_COST',
      idempotencyKey: 'k1',
      remark: '匹配',
    });
    expect(first.fromTemp).toBe(20);
    expect(first.fromPerm).toBe(15);
    expect(state.beanTemp).toBe(0);
    expect(state.beanPerm).toBe(15);
    expect(state.tempExpireAt).toBeNull();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ delta: -35, balanceAfter: 15, source: 'MATCH_COST' });

    const replay = await spendBeansTx(tx, 'u1', 35, {
      source: 'MATCH_COST',
      idempotencyKey: 'k1',
    });
    expect(replay.idempotent).toBe(true);
    expect(state.beanPerm).toBe(15);
    expect(logs).toHaveLength(1);
  });

  it('余额不足抛 30020 且不写流水', async () => {
    const { tx, state, logs } = createWalletTx({ beanPerm: 5, beanTemp: 5 });
    await expectBizError(
      () => spendBeansTx(tx, 'u1', 20, { source: 'QIU_BO_SEND', idempotencyKey: 'k_ins' }),
      30020,
    );
    expect(state.beanPerm).toBe(5);
    expect(logs).toHaveLength(0);
  });

  it('临时豆到期（超过 4:00 过期时间）惰性清零并记 TEMP_EXPIRE 流水', async () => {
    const past = new Date(Date.now() - 60_000);
    const { tx, state, logs } = createWalletTx({
      beanPerm: 5,
      beanTemp: 10,
      tempExpireAt: past,
    });
    const wallet = await loadWalletTx(tx, 'u1');
    expect(wallet.beanTemp).toBe(0);
    expect(state.beanTemp).toBe(0);
    expect(logs[0]).toMatchObject({ source: 'TEMP_EXPIRE', delta: -10, balanceAfter: 5 });
  });

  it('豆兑换飞行卡原子更新并幂等', async () => {
    const { tx, state, logs } = createWalletTx({ beanPerm: 250 });
    const res = await exchangeBeansToFlyCardsTx(tx, {
      userId: 'u1',
      count: 2,
      costBeans: 200,
      idempotencyKey: 'fly_k',
    });
    expect(res.idempotent).toBe(false);
    expect(state.beanPerm).toBe(50);
    expect(state.flyCard).toBe(2);
    expect(logs).toHaveLength(2);
    const replay = await exchangeBeansToFlyCardsTx(tx, {
      userId: 'u1',
      count: 2,
      costBeans: 200,
      idempotencyKey: 'fly_k',
    });
    expect(replay.idempotent).toBe(true);
    expect(state.flyCard).toBe(2);
    expect(logs).toHaveLength(2);
  });

  it('充值入账：豆/会员天数，同一订单重放不重复入账', async () => {
    const { tx, state, logs } = createWalletTx({ beanPerm: 0 });
    tx.bottleRechargePackage.findUnique.mockResolvedValue({
      code: 'VIP_MONTH',
      name: '月卡会员 +300 豆',
      kind: 'VIP',
      price: 30,
      beans: 300,
      tempBeans: 0,
      flyCards: 0,
      vipDays: 30,
      bonusBeans: 0,
      enabled: true,
    });
    const res = await creditRechargePackageTx(tx, {
      orderId: 'o1',
      userId: 'u1',
      packageCode: 'VIP_MONTH',
    });
    expect(res.idempotent).toBe(false);
    expect(state.beanPerm).toBe(300);
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1' },
        data: expect.objectContaining({ vipLevel: 1 }),
      }),
    );
    const vipExpire = tx.user.update.mock.calls[0][0].data.vipExpireAt as Date;
    expect(vipExpire.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect(logs[0]).toMatchObject({ source: 'RECHARGE', delta: 300, refId: 'o1' });

    const replay = await creditRechargePackageTx(tx, {
      orderId: 'o1',
      userId: 'u1',
      packageCode: 'VIP_MONTH',
    });
    expect(replay.idempotent).toBe(true);
    expect(state.beanPerm).toBe(300);
    expect(tx.user.update).toHaveBeenCalledTimes(1);
  });

  it('充值入账：临时豆设置下一个 4:00 过期；飞行卡包增加飞行卡', async () => {
    const { tx: tx1, state: state1 } = createWalletTx({ beanPerm: 0 });
    tx1.bottleRechargePackage.findUnique.mockResolvedValue({
      code: 'BEAN_TEMP_6',
      name: '限时豆',
      kind: 'BEAN',
      price: 6,
      beans: 0,
      tempBeans: 80,
      flyCards: 0,
      vipDays: 0,
      bonusBeans: 0,
      enabled: true,
    });
    await creditRechargePackageTx(tx1, { orderId: 'o2', userId: 'u1', packageCode: 'BEAN_TEMP_6' });
    expect(state1.beanTemp).toBe(80);
    expect(state1.tempExpireAt).toBeInstanceOf(Date);
    expect(state1.tempExpireAt!.getTime()).toBeGreaterThan(Date.now());

    const { tx: tx2, state: state2, logs: logs2 } = createWalletTx({ flyCard: 0 });
    tx2.bottleRechargePackage.findUnique.mockResolvedValue({
      code: 'FLY_CARD_5',
      name: '5 张飞行卡',
      kind: 'FLY_CARD',
      price: 25,
      beans: 0,
      tempBeans: 0,
      flyCards: 5,
      vipDays: 0,
      bonusBeans: 0,
      enabled: true,
    });
    await creditRechargePackageTx(tx2, { orderId: 'o3', userId: 'u1', packageCode: 'FLY_CARD_5' });
    expect(state2.flyCard).toBe(5);
    expect(logs2[0]).toMatchObject({ asset: 'FLY_CARD', delta: 5, balanceAfter: 5 });
  });

  it('自动退款回滚回收永久豆与飞行卡且幂等', async () => {
    const { tx, state, logs } = createWalletTx({ beanPerm: 100, flyCard: 2 });
    tx.bottleRechargePackage.findUnique.mockResolvedValue({
      code: 'BEAN_6',
      name: '60 豆',
      kind: 'BEAN',
      price: 6,
      beans: 60,
      tempBeans: 0,
      flyCards: 0,
      vipDays: 0,
      bonusBeans: 0,
      enabled: true,
    });
    await reverseRechargeTx(tx, { orderId: 'o4', userId: 'u1', packageCode: 'BEAN_6' });
    expect(state.beanPerm).toBe(40);
    expect(logs[0]).toMatchObject({ source: 'REFUND', delta: -60, balanceAfter: 40 });
    await reverseRechargeTx(tx, { orderId: 'o4', userId: 'u1', packageCode: 'BEAN_6' });
    expect(state.beanPerm).toBe(40);
    expect(logs).toHaveLength(1);
  });
});

function makePaymentService(overrides: {
  prisma?: Record<string, any>;
  wxXPay?: Record<string, any>;
  xpayPropSync?: Record<string, any>;
} = {}) {
  const prisma: Record<string, any> = {
    paymentOrder: {
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(),
    },
    bottleRechargePackage: { findUnique: jest.fn() },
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

const pkgBean6 = {
  code: 'BEAN_6',
  name: '60 校园豆',
  kind: 'BEAN',
  price: { toString: () => '6.00' },
  beans: 60,
  tempBeans: 0,
  flyCards: 0,
  vipDays: 0,
  bonusBeans: 0,
  xpayProductId: null,
  enabled: true,
};

const bottleOrder = (overrides: Record<string, unknown> = {}) => ({
  id: 'o_bottle',
  scene: PayScene.BOTTLE_RECHARGE,
  channel: 'XPAY',
  userId: 'u1',
  bottlePackageCode: 'BEAN_6',
  amount: { toString: () => '6.00' },
  status: PayStatus.PENDING,
  wxTransactionId: null,
  fulfillmentApplied: false,
  createdAt: new Date('2026-12-27T00:00:00.000Z'),
  ...overrides,
});

describe('P24-03 充值下单与履约（BOTTLE_RECHARGE）', () => {
  it('dev mock：返回 PAID 且建单场景/通道/套餐正确（金额服务端取套餐价）', async () => {
    const created = bottleOrder();
    const { service, prisma } = makePaymentService();
    prisma.bottleRechargePackage.findUnique.mockResolvedValue(pkgBean6);
    prisma.paymentOrder.create.mockResolvedValue(created);
    prisma.paymentOrder.findUnique.mockResolvedValue({ ...created, status: PayStatus.PAID });
    const fulfillSpy = jest.spyOn(service, 'fulfillOrder').mockResolvedValue(undefined);

    const res = await service.createBottleRechargeOrder('u1', { packageCode: 'BEAN_6' });

    expect(prisma.paymentOrder.create).toHaveBeenCalledWith({
      data: {
        scene: PayScene.BOTTLE_RECHARGE,
        channel: 'XPAY',
        userId: 'u1',
        bottlePackageCode: 'BEAN_6',
        amount: pkgBean6.price,
        status: PayStatus.PENDING,
      },
    });
    expect(fulfillSpy).toHaveBeenCalledWith('o_bottle');
    expect(res).toMatchObject({ orderId: 'o_bottle', status: PayStatus.PAID, mock: true, packageCode: 'BEAN_6' });
  });

  it('prod 凭证缺失 fail-closed 抛 90003；套餐不存在抛 50014', async () => {
    const { service, prisma } = makePaymentService();
    prisma.bottleRechargePackage.findUnique.mockResolvedValue(pkgBean6);
    prisma.paymentOrder.create.mockResolvedValue(bottleOrder());
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await expectBizError(() => service.createBottleRechargeOrder('u1', { packageCode: 'BEAN_6' }), 90003);
    } finally {
      process.env.NODE_ENV = prev;
    }
    prisma.bottleRechargePackage.findUnique.mockResolvedValue(null);
    await expectBizError(() => service.createBottleRechargeOrder('u1', { packageCode: 'NOPE' }), 50014);
  });

  it('真实 XPAY 路径：复用同价 PENDING 订单并返回虚拟支付参数（productId 由 XpayPropSync 守卫给出）', async () => {
    const existing = bottleOrder({ id: 'o_existing' });
    const { service, prisma, wxXPay, xpayPropSync } = makePaymentService({
      wxXPay: { isReady: jest.fn().mockReturnValue(true) },
    });
    prisma.bottleRechargePackage.findUnique.mockResolvedValue(pkgBean6);
    prisma.paymentOrder.findFirst.mockResolvedValue(existing);
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_u1', sessionKey: 'sk' });

    const res = await service.createBottleRechargeOrder('u1', { packageCode: 'BEAN_6' });

    expect(xpayPropSync.assertBottlePropReadyOrThrow).toHaveBeenCalledWith(pkgBean6);
    // 改价后旧价 PENDING 单先被关闭，只复用同价 PENDING 单
    expect(prisma.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          scene: PayScene.BOTTLE_RECHARGE,
          userId: 'u1',
          bottlePackageCode: 'BEAN_6',
          status: PayStatus.PENDING,
          amount: { not: pkgBean6.price },
        }),
        data: { status: PayStatus.CLOSED },
      }),
    );
    expect(prisma.paymentOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          scene: PayScene.BOTTLE_RECHARGE,
          userId: 'u1',
          bottlePackageCode: 'BEAN_6',
          amount: pkgBean6.price,
          status: PayStatus.PENDING,
        }),
      }),
    );
    expect(prisma.paymentOrder.create).not.toHaveBeenCalled();
    expect(wxXPay.buildGoodsPayParams).toHaveBeenCalledWith(
      expect.objectContaining({ outTradeNo: 'o_existing', goodsPriceFen: 600, productId: 'bp_bean6_p600', sessionKey: 'sk' }),
    );
    expect(res).toMatchObject({ orderId: 'o_existing', status: PayStatus.PENDING, mock: false });
    expect(res.virtualPayParams).toBeTruthy();
  });

  it('真实 XPAY 道具未 READY：抛 50008 且不建单/不关闭订单', async () => {
    const { service, prisma } = makePaymentService({
      wxXPay: { isReady: jest.fn().mockReturnValue(true) },
      xpayPropSync: {
        assertBottlePropReadyOrThrow: jest.fn(() => {
          throw new BizException(50008, '当前支付人数过多，请稍后重试', HttpStatus.CONFLICT);
        }),
      },
    });
    prisma.bottleRechargePackage.findUnique.mockResolvedValue(pkgBean6);
    await expectBizError(() => service.createBottleRechargeOrder('u1', { packageCode: 'BEAN_6' }), 50008);
    expect(prisma.paymentOrder.updateMany).not.toHaveBeenCalled();
    expect(prisma.paymentOrder.create).not.toHaveBeenCalled();
  });

  it('履约：事务内置 PAID + 钱包入账；重放幂等不重复加豆', async () => {
    const { tx, state, logs } = createWalletTx({ beanPerm: 0 });
    tx.bottleRechargePackage.findUnique.mockResolvedValue({
      code: 'BEAN_6',
      name: '60 校园豆',
      kind: 'BEAN',
      price: 6,
      beans: 60,
      tempBeans: 0,
      flyCards: 0,
      vipDays: 0,
      bonusBeans: 0,
      enabled: true,
    });
    tx.paymentOrder = {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const { service, prisma, notification } = makePaymentService();
    prisma.$transaction.mockImplementation(async (fn: (t: any) => Promise<unknown>) => fn(tx));
    prisma.paymentOrder.findUnique.mockResolvedValue(bottleOrder());

    await service.fulfillOrder('o_bottle');

    expect(tx.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o_bottle', status: PayStatus.PENDING },
        data: expect.objectContaining({ status: PayStatus.PAID, fulfillmentApplied: true }),
      }),
    );
    expect(state.beanPerm).toBe(60);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ source: 'RECHARGE', delta: 60, refId: 'o_bottle' });
    expect(notification.create).toHaveBeenCalled();

    // 回调重放：订单已 PAID，updateMany 领取失败 -> 不再入账
    tx.paymentOrder.updateMany.mockResolvedValue({ count: 0 });
    prisma.paymentOrder.findUnique.mockResolvedValue(bottleOrder({ status: PayStatus.PAID }));
    await service.fulfillOrder('o_bottle');
    expect(state.beanPerm).toBe(60);
    expect(logs).toHaveLength(1);
  });

  it('用户自助退款入口拒绝 50013，已支付订单归属校验仍生效', async () => {
    const { service, prisma } = makePaymentService();
    prisma.paymentOrder.findUnique.mockResolvedValue(
      bottleOrder({ status: PayStatus.PAID, fulfillmentApplied: true }),
    );
    await expectBizError(() => service.refundOrder('u1', 'o_bottle'), 50013);
    await expect(
      service.refundOrder('u_other', 'o_bottle'),
    ).rejects.toMatchObject({ bizCode: 10003 });
  });
});
