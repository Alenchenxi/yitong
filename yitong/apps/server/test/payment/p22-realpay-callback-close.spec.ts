import { PayScene, PayStatus } from '@prisma/client';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { PaymentService } from '../../src/modules/payment/payment.service';

const APPID = 'wx_app_1';
const MCHID = 'mch_1';

function baseOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pay1',
    scene: 'ERRAND',
    channel: 'WXPAY_V3',
    userId: 'author',
    errandOrderId: 'o1',
    amount: { toString: () => '10.00' },
    status: 'PENDING',
    wxTransactionId: null,
    wxPrepayId: null,
    wxRefundId: null,
    refundedAt: null,
    paidAt: null,
    refundReason: null,
    refundStatus: null,
    refundAttempt: 0,
    refundRetryAt: new Date(),
    fulfillmentApplied: false,
    waived: false,
    duration: null,
    jobPostId: null,
    merchantId: null,
    postId: null,
    anonPostId: null,
    boostPlanId: null,
    createdAt: new Date('2026-12-26T00:00:00.000Z'),
    ...overrides,
  };
}

function makeService(overrides: {
  prisma?: Record<string, any>;
  wxPay?: Record<string, any>;
  config?: Record<string, any>;
} = {}) {
  const prisma: Record<string, any> = {
    paymentOrder: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    errandOrder: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_author' }) },
    $transaction: jest.fn(async (fn: (tx: Record<string, any>) => Promise<unknown>) => fn({})),
    ...(overrides.prisma ?? {}),
  };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'WX_USER_APPID') return APPID;
      if (key === 'WX_PAY_MCH_ID') return MCHID;
      if (key === 'WX_PAY_NOTIFY_URL') return 'https://example.com/api/v1/payments/notify';
      if (key === 'WX_PAY_REFUND_NOTIFY_URL') return 'https://example.com/api/v1/payments/refund-notify';
      return undefined;
    }),
    ...(overrides.config ?? {}),
  };
  const wxPay: Record<string, any> = {
    isReady: jest.fn().mockReturnValue(true),
    closeOrder: jest.fn().mockResolvedValue(undefined),
    queryOrder: jest.fn(),
    refund: jest.fn(),
    verifyAndParseCallback: jest.fn(),
    verifyAndParseRefundCallback: jest.fn(),
    ...(overrides.wxPay ?? {}),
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
  return { service, prisma, config, wxPay, notification };
}

describe('P22 真实微信支付闭环：关单 / 回调校验 / 迟到支付自动退款 / 人工退款重试 / 对账关闭', () => {
  it('PENDING 跑腿单关闭：真实通道先调微信关单，成功后本地置 CLOSED', async () => {
    const order = baseOrder();
    const { service, prisma, wxPay } = makeService({
      prisma: { paymentOrder: { findFirst: jest.fn().mockResolvedValue(order), updateMany: jest.fn().mockResolvedValue({ count: 1 }) } },
    });
    const res = await service.refundErrandOrder('o1', '发单人取消');
    expect(wxPay.closeOrder).toHaveBeenCalledWith('pay1');
    expect(prisma.paymentOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay1', status: PayStatus.PENDING },
      data: { status: PayStatus.CLOSED, refundReason: '发单人取消' },
    });
    expect(res).toEqual({ status: PayStatus.CLOSED, refundStatus: null });
  });

  it('PENDING 跑腿单关单失败：不本地关闭，标记 CLOSE_REQUIRED 等待重试', async () => {
    const order = baseOrder();
    const { service, prisma, wxPay } = makeService({
      prisma: { paymentOrder: { findFirst: jest.fn().mockResolvedValue(order), updateMany: jest.fn().mockResolvedValue({ count: 1 }) } },
      wxPay: { closeOrder: jest.fn().mockRejectedValue(new BizException(90003, '微信支付接口失败：ORDERPAID 订单已支付')) },
    });
    const res = await service.refundErrandOrder('o1', '发单人取消');
    expect(res).toEqual({ status: PayStatus.PENDING, refundStatus: 'CLOSE_REQUIRED' });
    expect(prisma.paymentOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay1', status: PayStatus.PENDING },
      data: {
        refundStatus: 'CLOSE_REQUIRED',
        refundReason: '发单人取消',
        refundRetryAt: expect.any(Date),
      },
    });
    expect(prisma.paymentOrder.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: PayStatus.CLOSED }) }),
    );
  });

  it('关单重试队列：重试成功后本地置 CLOSED 并清理 CLOSE_REQUIRED', async () => {
    const order = baseOrder({ refundStatus: 'CLOSE_REQUIRED' });
    const { service, prisma, wxPay } = makeService({
      prisma: {
        paymentOrder: {
          findMany: jest.fn().mockResolvedValue([{ id: 'pay1' }]),
          findUnique: jest.fn().mockResolvedValue(order),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      },
    });
    await service.retryPendingCloseOrders();
    expect(prisma.paymentOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        status: PayStatus.PENDING,
        refundStatus: 'CLOSE_REQUIRED',
        refundRetryAt: { lte: expect.any(Date) },
      },
    }));
    expect(wxPay.closeOrder).toHaveBeenCalledWith('pay1');
    expect(prisma.paymentOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay1', status: PayStatus.PENDING },
      data: { status: PayStatus.CLOSED, refundStatus: null },
    });
  });

  it('CLOSED 订单收到迟到支付成功回调：落账并进入 REQUIRED 自动退款队列', async () => {
    const closedOrder = baseOrder({ status: 'CLOSED', refundReason: '发单人取消' });
    const requiredOrder = baseOrder({
      status: 'PAID',
      refundStatus: 'REQUIRED',
      refundReason: '支付成功但履约失败：订单已关闭后收到支付成功回调，自动退款',
      refundAttempt: 1,
    });
    const { service, prisma, wxPay } = makeService({
      prisma: {
        paymentOrder: {
          findUnique: jest.fn()
            .mockResolvedValueOnce(closedOrder)
            .mockResolvedValueOnce(requiredOrder),
          updateMany: jest.fn()
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValueOnce({ count: 1 }),
        },
      },
      wxPay: {
        verifyAndParseCallback: jest.fn().mockReturnValue({
          appid: APPID,
          mchid: MCHID,
          out_trade_no: 'pay1',
          transaction_id: 'wx_tx_late',
          trade_state: 'SUCCESS',
          amount: { total: 1000 },
        }),
        refund: jest.fn().mockResolvedValue({ refundId: 'refund_late', status: 'PROCESSING' }),
      },
    });
    const fulfillSpy = jest.spyOn(service, 'fulfillOrder');

    const res = await service.notify('{}', { serial: 's' });

    expect(res).toEqual({ code: 'SUCCESS', message: 'payment refund refunding' });
    expect(fulfillSpy).not.toHaveBeenCalled();
    expect(prisma.paymentOrder.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'pay1', status: PayStatus.CLOSED },
      data: expect.objectContaining({
        status: PayStatus.PAID,
        refundStatus: 'REQUIRED',
        fulfillmentApplied: false,
        refundAttempt: 1,
        wxTransactionId: 'wx_tx_late',
        refundReason: expect.stringContaining('订单已关闭'),
      }),
    });
    expect(wxPay.refund).toHaveBeenCalledWith(expect.objectContaining({
      outTradeNo: 'pay1',
      outRefundNo: 'pay1_R1',
      amountInFen: 1000,
    }));
    expect(prisma.paymentOrder.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { id: 'pay1', status: PayStatus.PAID, refundStatus: 'REQUIRED', refundAttempt: 1 },
      data: expect.objectContaining({ status: PayStatus.REFUNDING, refundStatus: 'PROCESSING' }),
    }));
  });

  it('支付回调金额与订单不一致：拒绝且不改单', async () => {
    const order = baseOrder();
    const { service, prisma } = makeService({
      prisma: {
        paymentOrder: {
          findUnique: jest.fn().mockResolvedValue(order),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      },
      wxPay: {
        verifyAndParseCallback: jest.fn().mockReturnValue({
          appid: APPID,
          mchid: MCHID,
          out_trade_no: 'pay1',
          transaction_id: 'wx_tx',
          trade_state: 'SUCCESS',
          amount: { total: 999 },
        }),
      },
    });
    const fulfillSpy = jest.spyOn(service, 'fulfillOrder');
    const res = await service.notify('{}', { serial: 's' });
    expect(res.code).toBe('FAIL');
    expect(res.message).toContain('金额');
    expect(prisma.paymentOrder.updateMany).not.toHaveBeenCalled();
    expect(fulfillSpy).not.toHaveBeenCalled();
  });

  it('支付回调商户号/appid 不匹配：拒绝且不改单', async () => {
    const { service, prisma } = makeService({
      wxPay: {
        verifyAndParseCallback: jest.fn().mockReturnValue({
          appid: APPID,
          mchid: 'mch_other',
          out_trade_no: 'pay1',
          trade_state: 'SUCCESS',
          amount: { total: 1000 },
        }),
      },
    });
    const res = await service.notify('{}', { serial: 's' });
    expect(res).toEqual({ code: 'FAIL', message: '微信回调商户号与配置不一致' });
    expect(prisma.paymentOrder.findUnique).not.toHaveBeenCalled();
    expect(prisma.paymentOrder.updateMany).not.toHaveBeenCalled();
  });

  it.each(['ABNORMAL', 'CLOSED'] as const)(
    '人工退款回调 %s：回到 PAID + REQUIRED，并由重试队列用新退款单号重试',
    async (callbackStatus) => {
      const refundingOrder = baseOrder({
        id: 'pay_refund',
        scene: PayScene.POST_BOOST,
        userId: 'user_1',
        errandOrderId: null,
        postId: 'post_1',
        boostPlanId: 'plan_1',
        amount: { toString: () => '1.00' },
        status: 'REFUNDING',
        refundStatus: 'PROCESSING',
        refundReason: '申请退款',
        refundAttempt: 0,
        fulfillmentApplied: true,
        wxTransactionId: 'tx_1',
      });
      const requiredOrder = {
        ...refundingOrder,
        status: PayStatus.PAID,
        refundStatus: 'REQUIRED',
        refundReason: '申请退款；退款回调状态 ' + callbackStatus,
        refundAttempt: 2,
        refundRetryAt: new Date(0),
      };
      const paymentOrder = {
        findUnique: jest.fn()
          .mockResolvedValueOnce(refundingOrder)
          .mockResolvedValueOnce(requiredOrder),
        findMany: jest.fn().mockResolvedValue([{ id: 'pay_refund' }]),
        updateMany: jest.fn()
          .mockResolvedValueOnce({ count: 1 })
          .mockResolvedValueOnce({ count: 1 }),
      };
      const { service, prisma, wxPay } = makeService({
        prisma: {
          paymentOrder,
          $transaction: jest.fn(async (fn: (tx: Record<string, any>) => Promise<unknown>) =>
            fn({
              paymentOrder,
              $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'post_1' }]),
            }),
          ),
        },
        wxPay: {
          verifyAndParseRefundCallback: jest.fn().mockReturnValue({
            mchid: MCHID,
            out_trade_no: 'pay_refund',
            out_refund_no: 'pay_refund_R1',
            refund_status: callbackStatus,
            refund_id: 'wx_refund_bad',
            amount: { total: 100, refund: 100 },
          }),
          refund: jest.fn().mockResolvedValue({ refundId: 'refund_retry_2', status: 'SUCCESS' }),
        },
      });
      const boost = (service as unknown as { boost: { applyBoostRefund: jest.Mock } }).boost;

      await expect(service.refundNotify('{}', { serial: 's' })).resolves.toEqual({
        code: 'SUCCESS',
        message: 'OK',
      });
      expect(prisma.paymentOrder.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'pay_refund', status: PayStatus.REFUNDING, refundAttempt: 0 },
        data: expect.objectContaining({
          status: PayStatus.PAID,
          refundStatus: 'REQUIRED',
          refundAttempt: 2,
          refundRetryAt: expect.any(Date),
          wxRefundId: 'wx_refund_bad',
        }),
      });

      await service.retryRequiredFulfillmentRefunds();
      expect(wxPay.refund).toHaveBeenCalledWith(expect.objectContaining({
        outTradeNo: 'pay_refund',
        outRefundNo: 'pay_refund_R2',
        amountInFen: 100,
      }));
      expect(prisma.paymentOrder.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
        where: { id: 'pay_refund', status: PayStatus.PAID, refundStatus: 'REQUIRED' },
        data: expect.objectContaining({ status: PayStatus.REFUNDED, refundStatus: 'SUCCESS' }),
      }));
      expect(boost.applyBoostRefund).toHaveBeenCalledWith('post', 'post_1', expect.anything());
    },
  );

  it('退款回调金额与订单不一致：拒绝且不改单', async () => {
    const order = baseOrder({
      id: 'pay_refund',
      scene: PayScene.POST_BOOST,
      userId: 'user_1',
      amount: { toString: () => '1.00' },
      status: 'REFUNDING',
      refundStatus: 'PROCESSING',
      fulfillmentApplied: true,
    });
    const { service, prisma } = makeService({
      prisma: {
        paymentOrder: {
          findUnique: jest.fn().mockResolvedValue(order),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      },
      wxPay: {
        verifyAndParseRefundCallback: jest.fn().mockReturnValue({
          mchid: MCHID,
          out_trade_no: 'pay_refund',
          out_refund_no: 'pay_refund_R1',
          refund_status: 'SUCCESS',
          refund_id: 'wx_refund_bad',
          amount: { total: 999, refund: 999 },
        }),
      },
    });
    const res = await service.refundNotify('{}', { serial: 's' });
    expect(res.code).toBe('FAIL');
    expect(res.message).toContain('金额');
    expect(prisma.paymentOrder.updateMany).not.toHaveBeenCalled();
  });

  it('对账查到微信 CLOSED：本地支付单关闭并安全回写跑腿单 CANCELLED（仅 PENDING_PAY）', async () => {
    const order = baseOrder({ status: 'PENDING', refundStatus: null });
    const closedOrder = { ...order, status: 'CLOSED' };
    const { service, prisma, notification } = makeService({
      prisma: {
        paymentOrder: {
          findUnique: jest.fn()
            .mockResolvedValueOnce(order)
            .mockResolvedValueOnce(closedOrder),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      },
      wxPay: { queryOrder: jest.fn().mockResolvedValue({ transactionId: '', tradeState: 'CLOSED' }) },
    });

    const result = await service.syncOrderStatus('author', 'pay1');

    expect(result.status).toBe(PayStatus.CLOSED);
    expect(result.message).toBe('微信订单状态 CLOSED，本地已置关闭');
    expect(prisma.paymentOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay1', status: PayStatus.PENDING },
      data: { status: PayStatus.CLOSED },
    });
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', state: 'PENDING_PAY' },
      data: expect.objectContaining({
        state: 'CANCELLED',
        closedBy: 'system',
        cancelReason: expect.stringContaining('微信支付单已关闭'),
      }),
    });
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'author',
      type: 'errand_cancelled',
      targetType: 'errand_order',
      targetId: 'o1',
    }));
  });

  it('对账关闭时跑腿单已非待支付：不覆盖状态机终态也不发取消通知', async () => {
    const order = baseOrder({ status: 'PENDING', refundStatus: null });
    const closedOrder = { ...order, status: 'CLOSED' };
    const { service, prisma, notification } = makeService({
      prisma: {
        paymentOrder: {
          findUnique: jest.fn()
            .mockResolvedValueOnce(order)
            .mockResolvedValueOnce(closedOrder),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        errandOrder: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      },
      wxPay: { queryOrder: jest.fn().mockResolvedValue({ transactionId: '', tradeState: 'CLOSED' }) },
    });

    const result = await service.syncOrderStatus('author', 'pay1');
    expect(result.status).toBe(PayStatus.CLOSED);
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'o1', state: 'PENDING_PAY' },
    }));
    expect(notification.create).not.toHaveBeenCalled();
  });
});
