import { BizException } from '../../src/common/exceptions/biz.exception';
import { ADMIN_PERMISSIONS, ADMIN_PERMISSION_CATALOG } from '../../src/modules/admin/admin-permissions';
import { ERRAND_AGREEMENT_VERSION, ERRAND_ERR } from '../../src/modules/errand/errand.constants';
import { ErrandAdminService } from '../../src/modules/errand/errand-admin.service';

const NOW = new Date('2026-12-26T06:00:00.000Z');

function orderRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o1',
    orderNo: 'PT202612261400000001',
    type: 'ERRAND',
    state: 'WAITING_TAKE',
    authorId: 'author',
    runnerId: 'runner',
    cargo: {},
    startPoint: { phone: '13800000001' },
    endPoint: { phone: '13900000002' },
    deliveryRequirement: {},
    bounty: '0.00',
    pricing: {},
    amount: '10.00',
    runnerIncome: '10.00',
    remark: '备注',
    privateInfo: { content: '隐私' },
    summary: '摘要',
    expiredHour: 1,
    expireAt: NOW,
    paidAt: NOW,
    takenAt: null,
    pickUpImage: null,
    pickUpTime: null,
    deliveryImage: null,
    deliveryTime: null,
    finishTime: null,
    cancelTime: null,
    cancelReason: null,
    closeReason: null,
    closeImage: null,
    closePrevState: null,
    closedBy: null,
    closeReviewNote: null,
    paymentOrderId: 'pay1',
    settled: false,
    settledAt: null,
    takenDownAt: null,
    takenDownBy: null,
    takenDownReason: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function runnerRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    userId: 'runner',
    realName: '跑腿王',
    phone: '13700000003',
    studentNo: '20230001',
    status: 'APPROVED',
    enabled: true,
    agreementVersion: ERRAND_AGREEMENT_VERSION,
    agreedAt: NOW,
    reviewNote: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeAdmin(overrides: { prisma?: Record<string, any>; [k: string]: any } = {}) {
  const prisma: Record<string, any> = {
    errandOrder: {
      findUnique: jest.fn().mockResolvedValue(null),
      findUniqueOrThrow: jest.fn().mockResolvedValue(orderRow()),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    errandRunner: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(async ({ data }: any) => runnerRow(data)),
    },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    ...(overrides.prisma ?? {}),
  };
  const access = { audit: jest.fn().mockResolvedValue(undefined) } as any;
  const pricing = {
    getRules: jest.fn().mockResolvedValue({ initPrice: 3 }),
    saveRules: jest.fn().mockResolvedValue({ initPrice: 4 }),
  };
  const payment = {
    refundErrandOrder: jest.fn().mockResolvedValue({ status: 'REFUNDED', refundStatus: 'SUCCESS' }),
  };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const service = new ErrandAdminService(
    prisma as never,
    { audit: access.audit } as never,
    pricing as never,
    payment as never,
    notification as never,
  );
  return { service, prisma, access, pricing, payment, notification };
}

async function expectBiz(promise: Promise<unknown>, code: number) {
  await expect(promise).rejects.toBeInstanceOf(BizException);
  await promise.catch((e: BizException) => expect(e.bizCode).toBe(code));
}

describe('P22-04 跑腿管理端：权限 / 下架 / 关单审核 / 跑者资格 / 计价配置 / 审计', () => {
  it('权限目录包含 errand.manage（平台管理员默认拥有）', () => {
    expect(ADMIN_PERMISSIONS.ERRAND_MANAGE).toBe('errand.manage');
    const item = ADMIN_PERMISSION_CATALOG.find((p) => p.code === ADMIN_PERMISSIONS.ERRAND_MANAGE);
    expect(item).toBeTruthy();
    expect(item?.module).toBe('跑腿');
  });

  it('管理端下架在途订单：取消 + 退款 + 通知双方 + 审计', async () => {
    const { service, prisma, access, payment, notification } = makeAdmin();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'WAITING_TAKE' }));
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(
      orderRow({ state: 'CANCELLED', takenDownAt: NOW, takenDownReason: '违规' }),
    );
    const res = await service.takedownOrder(access, 'o1', '违规');
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', state: 'WAITING_TAKE', takenDownAt: null },
        data: expect.objectContaining({
          state: 'CANCELLED',
          takenDownReason: '违规',
          cancelReason: '平台下架：违规',
        }),
      }),
    );
    expect(payment.refundErrandOrder).toHaveBeenCalledWith('o1', '平台下架：违规');
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'author' }));
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'runner' }));
    expect(access.audit).toHaveBeenCalledWith(
      access,
      'errand.order.takedown',
      'errand_order',
      'o1',
      expect.objectContaining({ reason: '违规', prevState: 'WAITING_TAKE' }),
    );
    expect(res.refundStatus).toBe('REFUNDED');
  });

  it('已完成订单不可下架；重复下架 73003', async () => {
    const { service, access, prisma, payment } = makeAdmin();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'COMPLETED' }));
    await expectBiz(service.takedownOrder(access, 'o1', '违规'), ERRAND_ERR.STATE_CONFLICT);
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'WAITING_TAKE', takenDownAt: NOW }));
    await expectBiz(service.takedownOrder(access, 'o1', '违规'), ERRAND_ERR.STATE_CONFLICT);
    expect(payment.refundErrandOrder).not.toHaveBeenCalled();
  });

  it('关单审核通过：取消 + 退款；驳回：恢复原状态；非关单审核中 73003', async () => {
    const { service, access, prisma, payment, notification } = makeAdmin();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'WAITING_CONFIRM' }));
    await expectBiz(service.reviewClose(access, 'o1', { approve: true }), ERRAND_ERR.STATE_CONFLICT);

    prisma.errandOrder.findUnique.mockResolvedValue(
      orderRow({ state: 'CLOSE_AUDIT', closeReason: '送错了', closePrevState: 'WAITING_CONFIRM' }),
    );
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ state: 'CANCELLED', closeReviewNote: '同意' }));
    await service.reviewClose(access, 'o1', { approve: true, note: '同意' });
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', state: 'CLOSE_AUDIT' },
        data: expect.objectContaining({ state: 'CANCELLED', closeReviewNote: '同意' }),
      }),
    );
    expect(payment.refundErrandOrder).toHaveBeenCalledWith('o1', '关单审核通过：送错了');
    expect(access.audit).toHaveBeenCalledWith(
      access,
      'errand.order.close_review',
      'errand_order',
      'o1',
      expect.objectContaining({ approve: true, note: '同意' }),
    );

    // 驳回恢复原状态
    prisma.errandOrder.updateMany.mockClear();
    prisma.errandOrder.findUnique.mockResolvedValue(
      orderRow({ state: 'CLOSE_AUDIT', closeReason: '送错了', closePrevState: 'DELIVERING' }),
    );
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ state: 'DELIVERING', closeReviewNote: '驳回' }));
    await service.reviewClose(access, 'o1', { approve: false, note: '驳回' });
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ state: 'DELIVERING', closePrevState: null, closeReviewNote: '驳回' }),
      }),
    );
    expect(payment.refundErrandOrder).toHaveBeenCalledTimes(1);
    expect(notification.create).toHaveBeenCalled();
  });

  it('跑者资格审核：停用/启用/驳回写入状态并审计通知；协议过期不可启用', async () => {
    const { service, access, prisma, notification } = makeAdmin();
    prisma.errandRunner.findUnique.mockResolvedValue(runnerRow());
    await service.reviewRunner(access, 'r1', { action: 'DISABLE', note: '多次违规' });
    expect(prisma.errandRunner.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r1' },
        data: expect.objectContaining({ status: 'DISABLED', enabled: false, reviewNote: '多次违规' }),
      }),
    );
    expect(access.audit).toHaveBeenCalledWith(
      access,
      'errand.runner.review',
      'errand_runner',
      'r1',
      expect.objectContaining({ action: 'DISABLE', userId: 'runner' }),
    );
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'runner', type: 'errand_runner_review' }),
    );

    prisma.errandRunner.update.mockClear();
    await service.reviewRunner(access, 'r1', { action: 'ENABLE' });
    expect(prisma.errandRunner.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'APPROVED', enabled: true }) }),
    );

    prisma.errandRunner.findUnique.mockResolvedValue(runnerRow({ agreementVersion: 'old' }));
    await expectBiz(service.reviewRunner(access, 'r1', { action: 'ENABLE' }), ERRAND_ERR.AGREEMENT_OUTDATED);
    prisma.errandRunner.findUnique.mockResolvedValue(null);
    await expectBiz(service.reviewRunner(access, 'missing', { action: 'APPROVE' }), ERRAND_ERR.NOT_RUNNER);
  });

  it('计价规则读写走 AppConfig 并审计', async () => {
    const { service, access, pricing } = makeAdmin();
    await expect(service.getPricing()).resolves.toEqual({ initPrice: 3 });
    const saved = await service.updatePricing(access, { initPrice: 4 });
    expect(pricing.saveRules).toHaveBeenCalledWith({ initPrice: 4 }, access.openid);
    expect(access.audit).toHaveBeenCalledWith(
      access,
      'errand.pricing.update',
      'errand_pricing',
      'errand.pricing',
      expect.objectContaining({ rules: { initPrice: 4 } }),
    );
    expect(saved).toEqual({ initPrice: 4 });
  });

  it('管理端订单列表/详情返回完整敏感信息（与用户端脱敏区分）', async () => {
    const { service, prisma } = makeAdmin();
    prisma.errandOrder.findMany.mockResolvedValue([orderRow()]);
    prisma.errandOrder.count.mockResolvedValue(1);
    const list = await service.listOrders({ page: 1, pageSize: 20 });
    expect(list.total).toBe(1);
    expect(list.list[0]!.startPoint).toEqual({ phone: '13800000001' });
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow());
    const detail = (await service.getOrder('o1')) as Record<string, any>;
    expect(detail.privateInfo).toEqual({ content: '隐私' });
    expect(detail.paymentOrderId).toBe('pay1');
  });

  it('管理端订单列表支持按类型筛选（ERRAND / HELP / 不传=全部）', async () => {
    const { service, prisma } = makeAdmin();
    await service.listOrders({ type: 'HELP', page: 1, pageSize: 20 });
    const helpWhere = prisma.errandOrder.findMany.mock.calls[0][0].where;
    expect(helpWhere.type).toBe('HELP');
    expect(helpWhere).not.toHaveProperty('state');

    prisma.errandOrder.findMany.mockClear();
    await service.listOrders({ type: 'ERRAND', state: 'WAITING_TAKE', page: 1, pageSize: 20 });
    const errandWhere = prisma.errandOrder.findMany.mock.calls[0][0].where;
    expect(errandWhere).toMatchObject({ type: 'ERRAND', state: 'WAITING_TAKE' });

    prisma.errandOrder.findMany.mockClear();
    await service.listOrders({ page: 1, pageSize: 20 });
    expect(prisma.errandOrder.findMany.mock.calls[0][0].where).not.toHaveProperty('type');
  });
});
