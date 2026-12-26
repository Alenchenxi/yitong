import { BizException } from '../../src/common/exceptions/biz.exception';
import { ERRAND_DEFAULT_PRICING, ERRAND_ERR } from '../../src/modules/errand/errand.constants';
import { ErrandService } from '../../src/modules/errand/errand.service';

const NOW = new Date('2026-12-26T06:00:00.000Z');

function orderRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o1',
    orderNo: 'PT202612261400000001',
    type: 'ERRAND',
    state: 'WAITING_TAKE',
    authorId: 'author',
    runnerId: null,
    cargo: {
      type: 'express',
      express: { small: 1, medium: 0, large: 0 },
      takeout: 0,
      otherDesc: '',
      weight: 0,
    },
    startPoint: {
      username: '张三',
      gender: 1,
      phone: '13800000001',
      addressName: '菜鸟驿站',
      address: '温州大学茶山校区',
      detail: '1号楼101',
      latitude: 27.9,
      longitude: 120.7,
    },
    endPoint: {
      username: '李四',
      gender: 2,
      phone: '13900000002',
      addressName: '溯初学区',
      address: '温州大学溯初学区',
      detail: '5号楼302',
      latitude: 27.91,
      longitude: 120.7,
    },
    deliveryRequirement: { gender: 0, upstairs: 0, elevator: 1, floors: '' },
    bounty: '0.00',
    pricing: { totalPrice: '10.00' },
    amount: '10.00',
    runnerIncome: '10.00',
    remark: '放门口即可',
    privateInfo: { content: '隐私备注', images: ['https://img.example/private.png'] },
    summary: '校内跑腿 快递 1件 放门口即可',
    expiredHour: 1,
    expireAt: new Date(Date.now() + 3_600_000),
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

function addressRow(id: string, lat: number, lng: number) {
  return {
    id,
    userId: 'author',
    username: '张三',
    gender: 1,
    phone: '13800000001',
    addressName: id === 'addr_start' ? '菜鸟驿站' : '溯初学区',
    address: '温州大学茶山校区',
    detail: '1号楼101',
    latitude: lat,
    longitude: lng,
    isDefault: false,
  };
}

function makeService(overrides: { prisma?: Record<string, any>; [k: string]: any } = {}) {
  const tx: Record<string, any> = {
    errandOrder: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    errandWalletLog: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'log1' }) },
    errandWallet: {
      upsert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({ balance: '10.00' }),
    },
  };
  const prisma: Record<string, any> = {
    user: {
      findUnique: jest.fn().mockResolvedValue({ openid: 'openid_author', gender: 'male', phone: '13800000000', nickname: '发单人' }),
      findMany: jest.fn().mockResolvedValue([
        { id: 'author', nickname: '发单人', avatarUrl: null },
        { id: 'runner', nickname: '接单员', avatarUrl: null },
      ]),
    },
    errandOrder: {
      findUnique: jest.fn().mockResolvedValue(null),
      findUniqueOrThrow: jest.fn().mockResolvedValue(orderRow()),
      create: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    errandRunner: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    ...(overrides.prisma ?? {}),
  };
  const pricing = { getRules: jest.fn().mockResolvedValue(ERRAND_DEFAULT_PRICING) };
  const addresses = {
    findOwned: jest.fn(async (_uid: string, id: string) =>
      id === 'addr_start' ? addressRow('addr_start', 27.9, 120.7) : addressRow('addr_end', 27.91, 120.7)),
    findOwnedMany: jest.fn().mockResolvedValue(new Map()),
  };
  const wallet = { settleIncomeInTx: jest.fn().mockResolvedValue({ id: 'log1' }) };
  const runners = {
    requireActiveRunner: jest.fn().mockResolvedValue({ id: 'r1', userId: 'runner', status: 'APPROVED', enabled: true }),
  };
  const moderation = {
    checkText: jest.fn().mockResolvedValue(undefined),
    checkImage: jest.fn().mockResolvedValue(undefined),
  };
  const notification = {
    create: jest.fn().mockResolvedValue({}),
    createFromActor: jest.fn().mockResolvedValue(undefined),
  };
  const payment = {
    assertErrandPaymentAvailable: jest.fn(),
    createErrandPaymentOrder: jest.fn().mockResolvedValue({ paymentOrderId: 'pay1', mockPaid: true, wxPayParams: null }),
    payErrandOrder: jest.fn().mockResolvedValue({ paymentOrderId: 'pay1', mockPaid: true, wxPayParams: null }),
    refundErrandOrder: jest.fn().mockResolvedValue({ status: 'REFUNDED', refundStatus: 'SUCCESS' }),
  };
  const gateway = { sendToUser: jest.fn() };
  const service = new ErrandService(
    prisma as never,
    pricing as never,
    addresses as never,
    wallet as never,
    runners as never,
    moderation as never,
    notification as never,
    payment as never,
    gateway as never,
  );
  return { service, prisma, tx, pricing, addresses, wallet, runners, moderation, notification, payment, gateway };
}

async function expectBiz(promise: Promise<unknown>, code: number) {
  await expect(promise).rejects.toBeInstanceOf(BizException);
  await promise.catch((e: BizException) => expect(e.bizCode).toBe(code));
}

describe('P22-04 跑腿订单：计价 / 发布 / 状态机 / 权限 / 隐私脱敏', () => {
  it('GET price 等计价：按地址坐标算距离，金额只由服务端规则决定', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    const { service, addresses } = makeService();
    const result = await service.quote('author', {
      type: 'ERRAND',
      cargo: {
        type: 'express',
        express: { small: { count: 1 }, medium: { count: 0 }, large: { count: 0 } },
        takeout: { count: 0 },
        other: { desc: '' },
        weight: 0,
      },
      deliveryRequirement: { gender: 0, upstairs: 0, elevator: 1, floors: '' },
      startAddressId: 'addr_start',
      endAddressId: 'addr_end',
      // 即使前端塞了金额字段也不参与计算（DTO whitelist 会剔除，service 入参无金额）
      amount: 0.01,
    } as never);
    expect(addresses.findOwned).toHaveBeenCalledTimes(2);
    // 距离约 1112m → 超出 500m 按 1km 计 1 元；init 3 + cargo(express 1 + 0.3) + distance 1 = 5.3
    expect(result.totalPrice).toBe('5.30');
    expect(result.totalFen).toBe(530);
    jest.useRealTimers();
  });

  it('发布代办小事：悬赏金必填且走内容审核（传真实 openid），服务端落金额', async () => {
    const { service, prisma, moderation, payment } = makeService();
    prisma.errandOrder.create.mockResolvedValue(orderRow({ type: 'HELP', state: 'PENDING_PAY', amount: '15.00' }));
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ type: 'HELP', state: 'WAITING_TAKE', amount: '15.00' }));
    const res = await service.createOrder('author', {
      type: 'HELP',
      remark: '帮取一下资料',
      bounty: 15,
      expiredHour: 3,
    });
    expect(moderation.checkText).toHaveBeenCalledWith('帮取一下资料', 'openid_author');
    const createArg = prisma.errandOrder.create.mock.calls[0][0].data;
    expect(Number(createArg.amount)).toBe(15);
    expect(createArg.state).toBe('PENDING_PAY');
    expect(createArg.type).toBe('HELP');
    expect(createArg.summary).toContain('帮取一下资料'); // 代办小事(HELP) remark 为公开任务描述，summary 需展示
    expect(payment.createErrandPaymentOrder).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'author', errandOrderId: expect.any(String) }),
    );
    expect(prisma.errandOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { paymentOrderId: 'pay1' } }),
    );
    expect(res.payment.mockPaid).toBe(true);
    expect(res.order.orderNo).toBeTruthy();
  });

  it('发布代办小事：缺备注或悬赏金越界返回 73016', async () => {
    const { service } = makeService();
    await expectBiz(service.createOrder('author', { type: 'HELP', bounty: 10 }), ERRAND_ERR.INVALID_INPUT);
    await expectBiz(
      service.createOrder('author', { type: 'HELP', remark: '帮个忙', bounty: 0.5 }),
      ERRAND_ERR.INVALID_INPUT,
    );
    await expectBiz(
      service.createOrder('author', { type: 'HELP', remark: '帮个忙', bounty: 600 }),
      ERRAND_ERR.INVALID_INPUT,
    );
  });

  it('发布校内跑腿：文本/图片审核全部传 openid；缺地址 73008；物品校验 73016', async () => {
    const { service, prisma, moderation } = makeService();
    prisma.errandOrder.create.mockResolvedValue(orderRow({ state: 'PENDING_PAY' }));
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ state: 'WAITING_TAKE' }));
    await service.createOrder('author', {
      type: 'ERRAND',
      cargo: { type: 'other', other: { desc: '帮送一把伞' }, weight: 1 },
      deliveryRequirement: { gender: 0, upstairs: 0, elevator: 1, floors: '' },
      startAddressId: 'addr_start',
      endAddressId: 'addr_end',
      remark: '小心轻放',
      privateInfo: { content: '门禁密码 1234', images: ['https://img.example/a.png'] },
    });
    const texts = moderation.checkText.mock.calls.map((c: unknown[]) => c[0]);
    expect(texts).toEqual(expect.arrayContaining(['小心轻放', '门禁密码 1234', '帮送一把伞']));
    const errandCreate = prisma.errandOrder.create.mock.calls[0][0].data;
    expect(errandCreate.summary).not.toContain('小心轻放'); // 摘要不拼 remark（隐私收敛）
    for (const call of moderation.checkText.mock.calls) {
      expect(call[1]).toBe('openid_author');
    }
    expect(moderation.checkImage).toHaveBeenCalledWith('https://img.example/a.png');

    await expectBiz(
      service.createOrder('author', {
        type: 'ERRAND',
        cargo: { type: 'express', express: { small: { count: 1 } } },
      }),
      ERRAND_ERR.ADDRESS_NOT_FOUND,
    );
    await expectBiz(
      service.createOrder('author', {
        type: 'ERRAND',
        cargo: { type: 'takeout', takeout: { count: 0 } },
        startAddressId: 'addr_start',
        endAddressId: 'addr_end',
      }),
      ERRAND_ERR.INVALID_INPUT,
    );
  });

  it('接单：非跑者 73004 / 不能接自己的单 73005 / 性别不符 73006 / 成功流转并通知发单人', async () => {
    const { service, prisma, runners, notification } = makeService();
    runners.requireActiveRunner.mockRejectedValueOnce(new BizException(ERRAND_ERR.NOT_RUNNER, '请先申请', 403));
    await expectBiz(service.takeOrder('runner', 'o1'), ERRAND_ERR.NOT_RUNNER);

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ authorId: 'runner' }));
    await expectBiz(service.takeOrder('runner', 'o1'), ERRAND_ERR.CANNOT_TAKE_OWN);

    prisma.errandOrder.findUnique.mockResolvedValue(
      orderRow({ deliveryRequirement: { gender: 1, upstairs: 0, elevator: 1, floors: '' } }),
    );
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_runner', gender: 'female' });
    await expectBiz(service.takeOrder('runner', 'o1'), ERRAND_ERR.GENDER_MISMATCH);

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow());
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_runner', gender: 'male' });
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(
      orderRow({ state: 'WAITING_PICKUP', runnerId: 'runner', takenAt: NOW }),
    );
    const detail = await service.takeOrder('runner', 'o1');
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'o1', state: 'WAITING_TAKE', runnerId: null }),
        data: expect.objectContaining({ state: 'WAITING_PICKUP', runnerId: 'runner' }),
      }),
    );
    expect(notification.createFromActor).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUid: 'runner',
        targetUid: 'author',
        type: 'errand_taken',
        targetType: 'errand_order',
        targetId: 'o1',
      }),
    );
    expect(detail.state).toBe('WAITING_PICKUP');
    expect(detail.isRunner).toBe(true);
  });

  it('取货/送达：仅接单员、状态校验、凭证图片审核', async () => {
    const { service, prisma, moderation } = makeService();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'WAITING_PICKUP' }));
    // 发单人不能执行接单员操作
    await expectBiz(service.pickUp('author', 'o1', 'https://img.example/pick.png'), ERRAND_ERR.FORBIDDEN);
    // 状态不对（待取货才可确认取货）
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'DELIVERING' }));
    await expectBiz(service.pickUp('runner', 'o1', 'https://img.example/pick.png'), ERRAND_ERR.STATE_CONFLICT);

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'WAITING_PICKUP' }));
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'DELIVERING' }));
    const picked = await service.pickUp('runner', 'o1', 'https://img.example/pick.png');
    expect(moderation.checkImage).toHaveBeenCalledWith('https://img.example/pick.png');
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', runnerId: 'runner', state: 'WAITING_PICKUP' },
        data: expect.objectContaining({ state: 'DELIVERING', pickUpImage: 'https://img.example/pick.png' }),
      }),
    );
    expect(picked.state).toBe('DELIVERING');

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'DELIVERING' }));
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'WAITING_CONFIRM' }));
    const delivered = await service.deliver('runner', 'o1', 'https://img.example/deliver.png');
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ state: 'WAITING_CONFIRM', deliveryImage: 'https://img.example/deliver.png' }),
      }),
    );
    expect(delivered.state).toBe('WAITING_CONFIRM');
  });

  it('确认完成：仅发单人，事务内置完成并结算跑者收入', async () => {
    const { service, prisma, tx, wallet, notification } = makeService();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'WAITING_CONFIRM', runnerId: 'runner' }));
    await expectBiz(service.confirmOrder('runner', 'o1'), ERRAND_ERR.FORBIDDEN);

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'DELIVERING', runnerId: 'runner' }));
    await expectBiz(service.confirmOrder('author', 'o1'), ERRAND_ERR.STATE_CONFLICT);

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'WAITING_CONFIRM', runnerId: 'runner', runnerIncome: '9.50' }));
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ state: 'COMPLETED', runnerId: 'runner', settled: true }));
    const detail = await service.confirmOrder('author', 'o1');
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(tx.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', authorId: 'author', state: 'WAITING_CONFIRM' },
        data: expect.objectContaining({ state: 'COMPLETED', settled: true }),
      }),
    );
    expect(wallet.settleIncomeInTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ runnerId: 'runner', orderId: 'o1', amount: '9.50' }),
    );
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'runner', type: 'errand_completed' }),
    );
    expect(detail.state).toBe('COMPLETED');
  });

  it('取消订单：权限与状态校验；发单人待接单可取消并触发退款', async () => {
    const { service, prisma, payment, notification } = makeService();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ authorId: 'author', runnerId: 'runner', state: 'WAITING_PICKUP' }));
    await expectBiz(service.cancelOrder('stranger', 'o1'), ERRAND_ERR.FORBIDDEN);
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ authorId: 'author', runnerId: 'runner', state: 'DELIVERING' }));
    await expectBiz(service.cancelOrder('author', 'o1', '不想要了'), ERRAND_ERR.STATE_CONFLICT);

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'WAITING_PICKUP', runnerId: 'runner' }));
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ state: 'CANCELLED', cancelReason: '不想要了' }));
    const res = await service.cancelOrder('author', 'o1', '不想要了');
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'o1', state: 'WAITING_PICKUP', authorId: 'author' },
        data: expect.objectContaining({ state: 'CANCELLED', cancelReason: '不想要了', closedBy: 'author' }),
      }),
    );
    expect(payment.refundErrandOrder).toHaveBeenCalledWith('o1', '跑腿订单取消：不想要了');
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'errand_cancelled' }));
    expect(res.refundStatus).toBe('REFUNDED');
    expect(res.state).toBe('CANCELLED');
  });

  it('申请关闭订单：仅配送中/待确认相关人员，审核文本传 openid', async () => {
    const { service, prisma, moderation } = makeService();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'WAITING_PICKUP' }));
    await expectBiz(service.requestClose('author', 'o1', '想关闭'), ERRAND_ERR.STATE_CONFLICT);
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'WAITING_CONFIRM' }));
    await expectBiz(service.requestClose('stranger', 'o1', '想关闭'), ERRAND_ERR.FORBIDDEN);
    await expectBiz(service.requestClose('author', 'o1', '   '), ERRAND_ERR.INVALID_INPUT);

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ runnerId: 'runner', state: 'WAITING_CONFIRM' }));
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ state: 'CLOSE_AUDIT', runnerId: 'runner' }));
    const detail = await service.requestClose('author', 'o1', '物品损坏', 'https://img.example/close.png');
    expect(moderation.checkText).toHaveBeenCalledWith('物品损坏', 'openid_author');
    expect(moderation.checkImage).toHaveBeenCalledWith('https://img.example/close.png');
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          state: 'CLOSE_AUDIT',
          closePrevState: 'WAITING_CONFIRM',
          closeReason: '物品损坏',
        }),
      }),
    );
    expect(detail.state).toBe('CLOSE_AUDIT');
  });

  it('详情脱敏：非相关人看不到手机号/详细地址/隐私备注/备注/凭证图；相关人员可见', async () => {
    const { service, prisma } = makeService();
    prisma.errandOrder.findUnique.mockResolvedValue(
      orderRow({
        state: 'WAITING_TAKE',
        runnerId: null,
        deliveryRequirement: { gender: 0, upstairs: 1, elevator: 0, floors: '3楼' },
      }),
    );
    const stranger = await service.getDetail('stranger', 'o1');
    expect(stranger.isRelated).toBe(false);
    expect(stranger.startPoint).toMatchObject({ addressName: '菜鸟驿站', phone: '', detail: '', username: '', address: '' });
    expect(stranger.endPoint).toMatchObject({ phone: '', detail: '', latitude: null });
    expect(stranger.privateInfo).toBeNull();
    expect(stranger.remark).toBeNull(); // 非相关人不返回备注
    // 地址名与楼层需求属于公开信息，可展示
    expect(stranger.deliveryRequirement).toMatchObject({ floors: '3楼' });
    expect(stranger.canTake).toBe(true);

    prisma.errandOrder.findUnique.mockResolvedValue(
      orderRow({ state: 'WAITING_PICKUP', runnerId: 'runner', pickUpImage: 'https://img.example/pick.png' }),
    );
    const runner = await service.getDetail('runner', 'o1');
    expect(runner.isRelated).toBe(true);
    expect(runner.remark).toBe('放门口即可');
    expect(runner.startPoint).toMatchObject({ phone: '13800000001', detail: '1号楼101', username: '张三' });
    expect(runner.privateInfo).toEqual({ content: '隐私备注', images: ['https://img.example/private.png'] });
    expect(runner.pickUpImage).toBe('https://img.example/pick.png');
    expect(runner.contactAvailable).toBe(true);
    expect(runner.canPickUp).toBe(true);

    const author = await service.getDetail('author', 'o1');
    expect(author.isRelated).toBe(true);
    expect(author.remark).toBe('放门口即可');
  });

  it('待支付订单非发单人不可见（73018）', async () => {
    const { service, prisma } = makeService();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'PENDING_PAY' }));
    await expectBiz(service.getDetail('stranger', 'o1'), ERRAND_ERR.HIDDEN);
  });

  it('任务大厅：仅待接单未下架未过期且非自己；列表恒脱敏', async () => {
    const { service, prisma } = makeService();
    prisma.errandOrder.findMany.mockResolvedValue([orderRow({ state: 'WAITING_TAKE' })]);
    const res = await service.hall('runner', { type: 'ERRAND', keyword: '快递', limit: 10 });
    // 首次 findMany 为惰性超时扫描，任务大厅查询是最后一次调用
    const calls = prisma.errandOrder.findMany.mock.calls;
    const call = calls[calls.length - 1][0];
    expect(call.where).toEqual(
      expect.objectContaining({
        state: 'WAITING_TAKE',
        takenDownAt: null,
        authorId: { not: 'runner' },
        type: 'ERRAND',
      }),
    );
    const card = res.list[0]!;
    expect(card.startPoint).toMatchObject({ phone: '', detail: '', addressName: '菜鸟驿站' });
    expect(card).not.toHaveProperty('privateInfo');
    expect(card).not.toHaveProperty('remark');
    // 大厅关键词仅搜 summary/orderNo，不搜 remark（防探测）
    const orClause = (call.where as { OR?: Array<Record<string, unknown>> }).OR ?? [];
    expect(orClause).toEqual([
      { summary: { contains: '快递', mode: 'insensitive' } },
      { orderNo: { contains: '快递', mode: 'insensitive' } },
    ]);
    expect(res.hasMore).toBe(false);
  });

  it('联系对方：接单前 73015，非相关人 73002，接单后双方可见对方手机号', async () => {
    const { service, prisma } = makeService();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'WAITING_TAKE', runnerId: null }));
    await expectBiz(service.getContact('author', 'o1'), ERRAND_ERR.CONTACT_UNAVAILABLE);

    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'WAITING_PICKUP', runnerId: 'runner' }));
    await expectBiz(service.getContact('stranger', 'o1'), ERRAND_ERR.FORBIDDEN);

    prisma.errandRunner.findUnique.mockResolvedValue({ realName: '跑腿王', phone: '13700000003' });
    prisma.user.findUnique.mockResolvedValue({ nickname: '接单员', phone: '13700000004' });
    const forAuthor = await service.getContact('author', 'o1');
    expect(forAuthor).toEqual({ role: 'runner', name: '跑腿王', phone: '13700000003' });

    prisma.user.findUnique.mockResolvedValue({ nickname: '发单人', phone: '13800000009' });
    const forRunner = await service.getContact('runner', 'o1');
    expect(forRunner.role).toBe('author');
    expect(forRunner.phone).toBe('13800000001');
  });

  it('超时未接单：自动取消并退款、通知发单人、幂等领取', async () => {
    const { service, prisma, payment, notification } = makeService();
    prisma.errandOrder.findMany.mockResolvedValue([
      { id: 'o1', authorId: 'author', orderNo: 'PT1' },
      { id: 'o2', authorId: 'author', orderNo: 'PT2' },
    ]);
    prisma.errandOrder.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const handled = await service.expireOverdueOrders();
    expect(handled).toBe(1);
    expect(prisma.errandOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'o1', state: 'WAITING_TAKE' }),
        data: expect.objectContaining({ state: 'CANCELLED', closedBy: 'system' }),
      }),
    );
    expect(payment.refundErrandOrder).toHaveBeenCalledWith('o1', '超时未接单自动退款');
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'author', type: 'errand_cancelled' }),
    );
  });

  it('支付待支付订单：非发单人 73002；mock 支付后返回详情', async () => {
    const { service, prisma, payment } = makeService();
    prisma.errandOrder.findUnique.mockResolvedValue(orderRow({ state: 'PENDING_PAY' }));
    await expectBiz(service.payOrder('runner', 'o1'), ERRAND_ERR.FORBIDDEN);
    prisma.errandOrder.findUniqueOrThrow.mockResolvedValue(orderRow({ state: 'WAITING_TAKE' }));
    const res = await service.payOrder('author', 'o1');
    expect(payment.payErrandOrder).toHaveBeenCalledWith('author', 'o1');
    expect(res.order.state).toBe('WAITING_TAKE');
  });
});
