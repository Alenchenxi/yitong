import { BizException } from '../../src/common/exceptions/biz.exception';
import { PaymentService } from '../../src/modules/payment/payment.service';

function makePaymentService(overrides: { prisma?: Record<string, any>; wxPayReady?: boolean; [k: string]: any } = {}) {
  const paymentOrderRow = {
    id: 'pay1',
    scene: 'ERRAND',
    channel: 'WXPAY_V3',
    userId: 'author',
    errandOrderId: 'o1',
    amount: { toString: () => '10.00' },
    status: 'PENDING',
    wxTransactionId: null,
    wxPrepayId: null,
    fulfillmentApplied: false,
    waived: false,
    refundStatus: null,
  };
  const tx: Record<string, any> = {
    $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'o1', expiredHour: 2 }]),
    paymentOrder: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue({ id: 'pay1', status: 'REFUNDED' }),
    },
    errandOrder: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma: Record<string, any> = {
    paymentOrder: {
      findUnique: jest.fn().mockResolvedValue(paymentOrderRow),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ ...paymentOrderRow, id: 'pay2' }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_author' }) },
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    ...(overrides.prisma ?? {}),
  };
  const config = { get: jest.fn().mockReturnValue('https://example.com/notify') };
  const wxPay = {
    isReady: jest.fn().mockReturnValue(overrides.wxPayReady ?? false),
    createJsapiOrder: jest.fn().mockResolvedValue({
      prepayId: 'prepay_1',
      wxPayParams: { timeStamp: '1', nonceStr: 'n', package: 'prepay_id=prepay_1', signType: 'RSA', paySign: 's' },
    }),
    refund: jest.fn(),
  };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const service = new PaymentService(
    prisma as never,
    config as never,
    wxPay as never,
    { isReady: jest.fn().mockReturnValue(false) } as never,
    { assertBoostPropReadyOrThrow: jest.fn() } as never,
    notification as never,
    { getPlan: jest.fn(), applyBoostRefund: jest.fn() } as never,
    { invalidateFeedCache: jest.fn() } as never,
    {
      assertOwnerCanManage: jest.fn(),
      assertCommunityInteractionAllowed: jest.fn(),
    } as never,
  );
  return { service, prisma, tx, config, wxPay, notification };
}

async function expectBiz(promise: Promise<unknown>, code: number) {
  await expect(promise).rejects.toBeInstanceOf(BizException);
  await promise.catch((e: BizException) => expect(e.bizCode).toBe(code));
}

describe('P22-04 跑腿支付托管：mock 支付 / 回调履约 / 退款 / 结算边界', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  it('支付成功履约：PaymentOrder 置 PAID + 跑腿单 待支付→待接单 并写 expireAt，通知发单人', async () => {
    const { service, prisma, tx, notification } = makePaymentService();
    const before = Date.now();
    await service.fulfillOrder('pay1', 'wx_tx_1');
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(tx.$queryRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining('errand_orders'),
      'o1',
    );
    expect(tx.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pay1', status: 'PENDING' },
        data: expect.objectContaining({ status: 'PAID', fulfillmentApplied: true, wxTransactionId: 'wx_tx_1' }),
      }),
    );
    const errandUpdate = tx.errandOrder.updateMany.mock.calls[0][0];
    expect(errandUpdate.where).toEqual({ id: 'o1', state: 'PENDING_PAY' });
    expect(errandUpdate.data.state).toBe('WAITING_TAKE');
    expect(errandUpdate.data.paidAt).toBeInstanceOf(Date);
    const expireAt: Date = errandUpdate.data.expireAt;
    expect(expireAt.getTime()).toBeGreaterThanOrEqual(before + 2 * 3_600_000 - 50);
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'author',
        type: 'errand_paid',
        targetType: 'errand_order',
        targetId: 'o1',
      }),
    );
  });

  it('履约非待支付状态：抛出 73003（支付后但订单状态变更）', async () => {
    const { service, tx } = makePaymentService();
    tx.errandOrder.updateMany.mockResolvedValue({ count: 0 });
    await expectBiz(service.fulfillOrder('pay1'), 73003);
  });

  it('发单支付：dev 缺凭证 mock 自动支付；生产缺凭证 90003 fail-closed', async () => {
    const { service, prisma, wxPay } = makePaymentService();
    const fulfillSpy = jest
      .spyOn(service as unknown as { fulfillOrder: (id: string) => Promise<void> }, 'fulfillOrder')
      .mockResolvedValue(undefined);
    const res = await service.createErrandPaymentOrder({
      userId: 'author',
      errandOrderId: 'o1',
      amount: '10.00',
    });
    expect(res.mockPaid).toBe(true);
    expect(res.paymentOrderId).toBe('pay2');
    expect(res.wxPayParams).toBeNull();
    expect(prisma.paymentOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scene: 'ERRAND',
          channel: 'WXPAY_V3',
          errandOrderId: 'o1',
          status: 'PENDING',
        }),
      }),
    );
    expect(fulfillSpy).toHaveBeenCalledWith('pay2');

    process.env.NODE_ENV = 'production';
    prisma.paymentOrder.create.mockClear();
    expect(() => service.assertErrandPaymentAvailable()).toThrow(BizException);
    await expectBiz(
      service.createErrandPaymentOrder({ userId: 'author', errandOrderId: 'o1', amount: '10.00' }),
      90003,
    );
    expect(prisma.paymentOrder.create).not.toHaveBeenCalled();
    expect(wxPay.createJsapiOrder).not.toHaveBeenCalled();
  });

  it('真实支付（凭证齐全）：返回 wxPayParams 并记录 wxPrepayId', async () => {
    const { service, prisma } = makePaymentService({ wxPayReady: true });
    prisma.paymentOrder.findFirst.mockResolvedValue({
      id: 'pay_pending',
      scene: 'ERRAND',
      channel: 'WXPAY_V3',
      userId: 'author',
      errandOrderId: 'o1',
      amount: { toString: () => '10.00' },
      status: 'PENDING',
    });
    const res = await service.createErrandPaymentOrder({
      userId: 'author',
      errandOrderId: 'o1',
      amount: '10.00',
    });
    expect(res.mockPaid).toBe(false);
    expect(res.wxPayParams).toEqual(expect.objectContaining({ signType: 'RSA' }));
    expect(prisma.paymentOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'pay_pending' }, data: { wxPrepayId: 'prepay_1' } }),
    );
  });

  it('再次拉起支付：已支付幂等返回；已关闭 50002', async () => {
    const { service, prisma } = makePaymentService();
    prisma.paymentOrder.findFirst.mockResolvedValue({
      id: 'pay1',
      scene: 'ERRAND',
      userId: 'author',
      errandOrderId: 'o1',
      status: 'PAID',
      amount: { toString: () => '10.00' },
    });
    const paid = await service.payErrandOrder('author', 'o1');
    expect(paid.mockPaid).toBe(false);
    expect(paid.wxPayParams).toBeNull();

    prisma.paymentOrder.findFirst.mockResolvedValue({
      id: 'pay1',
      scene: 'ERRAND',
      userId: 'author',
      errandOrderId: 'o1',
      status: 'CLOSED',
      amount: { toString: () => '10.00' },
    });
    await expectBiz(service.payErrandOrder('author', 'o1'), 50002);
  });

  it('未支付订单取消：关闭支付单 CLOSED；无支付单返回 NONE', async () => {
    const { service, prisma } = makePaymentService();
    prisma.paymentOrder.findFirst.mockResolvedValue({
      id: 'pay1',
      scene: 'ERRAND',
      userId: 'author',
      errandOrderId: 'o1',
      status: 'PENDING',
      refundStatus: null,
      amount: { toString: () => '10.00' },
    });
    const closed = await service.refundErrandOrder('o1', '发单人取消');
    expect(closed).toEqual({ status: 'CLOSED', refundStatus: null });
    expect(prisma.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pay1', status: 'PENDING' },
        data: expect.objectContaining({ status: 'CLOSED', refundReason: '发单人取消' }),
      }),
    );

    prisma.paymentOrder.findFirst.mockResolvedValue(null);
    await expect(service.refundErrandOrder('o1', '取消')).resolves.toEqual({ status: 'NONE', refundStatus: null });
  });

  it('已支付订单取消：dev mock 退款置 REFUNDED；幂等已退直接返回', async () => {
    const { service, prisma, tx } = makePaymentService();
    prisma.paymentOrder.findFirst.mockResolvedValue({
      id: 'pay1',
      scene: 'ERRAND',
      channel: 'WXPAY_V3',
      userId: 'author',
      errandOrderId: 'o1',
      status: 'PAID',
      fulfillmentApplied: true,
      refundStatus: null,
      amount: { toString: () => '10.00' },
    });
    const res = await service.refundErrandOrder('o1', '超时未接单自动退款');
    expect(res).toEqual({ status: 'REFUNDED', refundStatus: 'SUCCESS' });
    expect(tx.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('errand_orders'), 'o1');
    expect(tx.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pay1', status: 'PAID' },
        data: expect.objectContaining({ status: 'REFUNDED', refundStatus: 'SUCCESS' }),
      }),
    );

    prisma.paymentOrder.findFirst.mockResolvedValue({
      id: 'pay1',
      scene: 'ERRAND',
      userId: 'author',
      errandOrderId: 'o1',
      status: 'REFUNDED',
      refundStatus: 'SUCCESS',
      amount: { toString: () => '10.00' },
    });
    await expect(service.refundErrandOrder('o1', '重复')).resolves.toEqual({
      status: 'REFUNDED',
      refundStatus: 'SUCCESS',
    });
  });

  it('通用退款入口对跑腿订单拒绝（50012），避免绕过取消状态机', async () => {
    const { service, prisma } = makePaymentService();
    prisma.paymentOrder.findUnique.mockResolvedValue({
      id: 'pay1',
      scene: 'ERRAND',
      channel: 'WXPAY_V3',
      userId: 'author',
      errandOrderId: 'o1',
      status: 'PAID',
      amount: { toString: () => '10.00' },
    });
    await expectBiz(service.refundOrder('author', 'pay1', '退款'), 50012);
  });
});
