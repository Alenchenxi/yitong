import { BottleUnlockService } from '../../src/modules/drift-bottle/bottle-unlock.service';
import { QiuboService } from '../../src/modules/drift-bottle/qiubo.service';
import { ChatService } from '../../src/modules/chat/chat.service';
import { BizException } from '../../src/common/exceptions/biz.exception';

function createQiuboMocks() {
  const profiles: Record<string, any> = {
    u1: { anonId: 'anon_1', userId: 'u1', nickname: '我', avatar: null, personalityTags: [], interestTags: [], moodState: null },
    u2: { anonId: 'anon_2', userId: 'u2', nickname: '对方', avatar: null, personalityTags: [], interestTags: [], moodState: null },
  };
  const users: Record<string, any> = {
    u1: { id: 'u1', openid: 'openid_1', gender: 'female', nickname: '真实我', deletedAt: null },
    u2: { id: 'u2', openid: 'openid_2', gender: 'male', nickname: '真实对方', deletedAt: null },
  };
  const cards: Record<string, any> = {
    u1: { gender: 'female', school: '温州大学', mbti: 'INFP', tags: ['电影'] },
    u2: { gender: 'male', school: '温州大学', mbti: 'ENTP', tags: ['音乐'] },
  };
  const prisma: Record<string, any> = {
    user: {
      findUnique: jest.fn(async ({ where }: any) => users[where.id] ?? null),
      findMany: jest.fn(async ({ where }: any) =>
        (where?.id?.in ?? []).map((id: string) => ({ id, ...cards[id] })),
      ),
    },
    anonymousProfile: {
      findUnique: jest.fn(async ({ where, select }: any) => {
        if (where.userId) {
          const p = profiles[where.userId];
          return p ? (select?.anonId ? { anonId: p.anonId, nickname: p.nickname, avatar: p.avatar } : p) : null;
        }
        if (where.anonId) {
          return Object.values(profiles).find((p) => p.anonId === where.anonId) ?? null;
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: any) => {
        if (where?.userId?.in) return where.userId.in.map((id: string) => profiles[id]).filter(Boolean);
        if (where?.anonId?.in) return where.anonId.in.map((id: string) => Object.values(profiles).find((p) => p.anonId === id)).filter(Boolean);
        return [];
      }),
    },
    qiuBoCode: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    qiuBoMessage: {
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    qiuBoGuessLog: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    qiuBoApplaud: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    moderationRecord: { create: jest.fn().mockResolvedValue({ id: 'mod1' }) },
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(prisma)),
  };
  const moderation = { checkText: jest.fn().mockResolvedValue(undefined) };
  const notification = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const treehole = {
    getAnonymousToken: jest.fn(async (uid: string) => ({ anonId: profiles[uid]?.anonId ?? 'anon_x', nickname: 'x' })),
  };
  const service = new QiuboService(prisma as never, moderation as never, notification as never, treehole as never);
  return { service, prisma, moderation, notification, treehole };
}

function attachWallet(prisma: Record<string, any>, beanPerm: number) {
  const state = { id: 'w1', userId: 'u1', beanPerm, beanTemp: 0, tempExpireAt: null as Date | null, flyCard: 0 };
  const logs: any[] = [];
  prisma.bottleWallet = {
    findUnique: jest.fn(async () => ({ ...state })),
    create: jest.fn(async () => ({ ...state })),
    updateMany: jest.fn(async ({ where, data }: any) => {
      if (where.beanPerm === state.beanPerm && where.beanTemp === state.beanTemp && where.flyCard === state.flyCard) {
        Object.assign(state, data);
        return { count: 1 };
      }
      return { count: 0 };
    }),
  };
  prisma.bottleWalletLog = {
    findUnique: jest.fn(async ({ where }: any) => logs.find((l) => l.idempotencyKey === where.idempotencyKey) ?? null),
    create: jest.fn(async ({ data }: any) => {
      const row = { id: `log_${logs.length}`, createdAt: new Date(), ...data };
      logs.push(row);
      return row;
    }),
  };
  return { state, logs };
}

function codeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    userId: 'u2',
    code: '2024-ZXL-XGG',
    enrollYear: 2024,
    initials: 'ZXL',
    genderTag: 'XGG',
    guessCount: 0,
    applaudCount: 0,
    sendCount: 0,
    createdAt: new Date('2026-12-27T00:00:00.000Z'),
    updatedAt: new Date('2026-12-27T00:00:00.000Z'),
    ...overrides,
  };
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

describe('P24-03 秋波暗号', () => {
  it('setMyQiuboCode：生成 入学年-首字母-性别 暗号，输出仅匿名卡不含真实 uid/openid；已设置不可改', async () => {
    const { service, prisma } = createQiuboMocks();
    prisma.qiuBoCode.findUnique
      .mockResolvedValueOnce(null) // 按 userId 查是否已设置
      .mockResolvedValueOnce(null); // code 占位校验
    prisma.qiuBoCode.create.mockResolvedValue(codeRow({ userId: 'u1', code: '2024-ZXL-XJJ', genderTag: 'XJJ' }));

    const res = await service.setMyQiuboCode('u1', { enrollYear: 2024, initials: 'zxl' });

    expect(res).toMatchObject({ hasCode: true, code: '2024-ZXL-XJJ', card: expect.objectContaining({ anonId: 'anon_1' }) });
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain('u1');
    expect(serialized).not.toContain('openid_1');
    expect(serialized).not.toContain('真实我');

    prisma.qiuBoCode.findUnique.mockResolvedValueOnce(codeRow({ userId: 'u1' }));
    await expectBizError(() => service.setMyQiuboCode('u1', { enrollYear: 2024, initials: 'abc' }), 30024);
  });

  it('setMyQiuboCode：性别缺失抛 30026，暗号被占用抛 30034', async () => {
    const missing = createQiuboMocks();
    missing.prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'op', gender: null, nickname: 'n', deletedAt: null });
    missing.prisma.qiuBoCode.findUnique.mockResolvedValueOnce(null);
    await expectBizError(() => missing.service.setMyQiuboCode('u1', { enrollYear: 2024, initials: 'abc' }), 30026);

    const taken = createQiuboMocks();
    taken.prisma.qiuBoCode.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(codeRow({ userId: 'u2' }));
    await expectBizError(() => taken.service.setMyQiuboCode('u1', { enrollYear: 2024, initials: 'zxl' }), 30034);
  });

  it('sendQiuBo：月免费 1 次不扣豆且传 openid 审核；超出后扣 20 豆', async () => {
    const { service, prisma, moderation, notification } = createQiuboMocks();
    prisma.qiuBoCode.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.code) return codeRow();
      if (where.userId === 'u1') return codeRow({ id: 'c0', userId: 'u1', code: '2024-ZXL-XJJ', genderTag: 'XJJ' });
      return null;
    });
    prisma.qiuBoMessage.findUnique.mockResolvedValue(null);
    prisma.qiuBoMessage.create.mockResolvedValue({
      id: 'm1', content: '你好呀', status: 'ACTIVE', createdAt: new Date('2026-12-27T03:00:00.000Z'),
    });
    prisma.qiuBoCode.update.mockResolvedValue({});
    prisma.qiuBoMessage.count.mockResolvedValue(0);

    const free = await service.sendQiuBo('u1', { toCode: '2024-zxl-xgg', fromCode: '2024-zxl-xjj', content: '你好呀' });

    expect(moderation.checkText).toHaveBeenCalledWith('你好呀', 'openid_1');
    expect(free).toMatchObject({
      usedFree: true,
      costBeans: 0,
      code: '2024-ZXL-XGG',
      toCode: '2024-ZXL-XGG',
      fromCode: '2024-ZXL-XJJ',
      matched: false,
    });
    const notifyPayload = notification.create.mock.calls[0]?.[0];
    expect(notifyPayload).toEqual(
      expect.objectContaining({ type: 'qiubo_received', actorAnonymous: true, actorNickname: '我' }),
    );
    // P31 隐私：content 用 fromCode 暗号文案，不出现真实昵称/匿名昵称
    expect(notifyPayload.content).toContain('2024-ZXL-XJJ');
    expect(notifyPayload.content).not.toContain('真实我');
    expect(notifyPayload.content).not.toContain('「我」');

    const wallet = attachWallet(prisma, 20);
    prisma.qiuBoMessage.count.mockResolvedValue(1);
    prisma.qiuBoMessage.create.mockResolvedValue({
      id: 'm2', content: '再来一条', status: 'ACTIVE', createdAt: new Date('2026-12-27T04:00:00.000Z'),
    });
    const paid = await service.sendQiuBo('u1', { code: '2024-ZXL-XGG', content: '再来一条' });
    expect(paid).toMatchObject({ usedFree: false, costBeans: 20, toCode: '2024-ZXL-XGG', fromCode: '2024-ZXL-XJJ' });
    expect(wallet.state.beanPerm).toBe(0);
    expect(wallet.logs[0]).toMatchObject({ source: 'QIU_BO_SEND', delta: -20 });
  });

  it('P26 双向暗号：无正文不调 checkText；对方曾发给自己则 matched=true；fromCode 不匹配/未设置我的暗号拒绝', async () => {
    const { service, prisma, moderation } = createQiuboMocks();
    prisma.qiuBoCode.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.code) return codeRow();
      if (where.userId === 'u1') return codeRow({ id: 'c0', userId: 'u1', code: '2024-ZXL-XJJ', genderTag: 'XJJ' });
      return null;
    });
    prisma.qiuBoMessage.findUnique.mockResolvedValue(null);
    prisma.qiuBoMessage.findFirst.mockResolvedValueOnce({ id: 'in_1' });
    prisma.qiuBoMessage.create.mockResolvedValue({
      id: 'm3', content: '', status: 'ACTIVE', createdAt: new Date('2026-12-27T05:00:00.000Z'),
    });
    prisma.qiuBoCode.update.mockResolvedValue({});
    prisma.qiuBoMessage.count.mockResolvedValue(0);

    const res = await service.sendQiuBo('u1', { toCode: '2024-ZXL-XGG', fromCode: '2024-ZXL-XJJ' });
    expect(res).toMatchObject({ toCode: '2024-ZXL-XGG', fromCode: '2024-ZXL-XJJ', matched: true, content: '' });
    expect(moderation.checkText).not.toHaveBeenCalled();

    await expectBizError(
      () => service.sendQiuBo('u1', { toCode: '2024-ZXL-XGG', fromCode: '2024-ABC-XJJ' }),
      30026,
    );

    prisma.qiuBoCode.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.code) return codeRow();
      return null;
    });
    await expectBizError(() => service.sendQiuBo('u1', { toCode: '2024-ZXL-XGG' }), 30025);
  });

  it('sendQiuBo：给自己发送/暗号不存在/内容违规均被拒绝', async () => {
    const { service, prisma, moderation } = createQiuboMocks();
    prisma.qiuBoCode.findUnique.mockResolvedValueOnce(codeRow({ userId: 'u1' }));
    await expectBizError(() => service.sendQiuBo('u1', { code: '2024-ZXL-XJJ', content: 'hi' }), 30004);

    prisma.qiuBoCode.findUnique.mockResolvedValueOnce(null);
    await expectBizError(() => service.sendQiuBo('u1', { code: '2024-ZXL-XGG', content: 'hi' }), 30025);

    prisma.qiuBoCode.findUnique
      .mockResolvedValueOnce(codeRow())
      .mockResolvedValueOnce(codeRow({ id: 'c0', userId: 'u1', code: '2024-ZXL-XJJ', genderTag: 'XJJ' }));
    moderation.checkText.mockRejectedValueOnce(new BizException(90002, '违规', 400));
    await expectBizError(() => service.sendQiuBo('u1', { code: '2024-ZXL-XGG', content: 'bad' }), 90002);
  });

  it('guessCode：日免费 1 次；超出扣 10 豆；格式非法抛 30026', async () => {
    const { service, prisma } = createQiuboMocks();
    prisma.qiuBoCode.findUnique.mockResolvedValue(codeRow());
    prisma.qiuBoGuessLog.count.mockResolvedValue(0);
    prisma.qiuBoGuessLog.create.mockResolvedValue({ id: 'g1' });
    prisma.qiuBoCode.update.mockResolvedValue({});

    const free = await service.guessCode('u1', { code: '2024-ZXL-XGG' });
    expect(free).toMatchObject({ matched: true, usedFree: true, costBeans: 0, guessCount: 1 });
    expect(free.card?.anonId).toBe('anon_2');
    expect(JSON.stringify(free)).not.toContain('u2');

    const wallet = attachWallet(prisma, 10);
    prisma.qiuBoGuessLog.count.mockResolvedValue(1);
    prisma.qiuBoGuessLog.create.mockResolvedValue({ id: 'g2' });
    const paid = await service.guessCode('u1', { code: '2024-ZXL-XGG' });
    expect(paid).toMatchObject({ matched: true, usedFree: false, costBeans: 10 });
    expect(wallet.state.beanPerm).toBe(0);
    expect(wallet.logs[0]).toMatchObject({ source: 'QIU_BO_GUESS', delta: -10 });

    await expectBizError(() => service.guessCode('u1', { code: 'bad-code' }), 30026);
  });

  it('applaud：同一暗号重复鼓掌幂等；每日上限 10 次抛 30027', async () => {
    const { service, prisma } = createQiuboMocks();
    prisma.qiuBoCode.findUnique.mockResolvedValue(codeRow());
    prisma.qiuBoApplaud.findUnique.mockResolvedValueOnce(null);
    prisma.qiuBoApplaud.count.mockResolvedValueOnce(0);
    prisma.qiuBoCode.update.mockResolvedValueOnce(codeRow({ applaudCount: 1 }));

    const first = await service.applaud('u1', { code: '2024-ZXL-XGG' });
    expect(first).toMatchObject({ applauded: true, already: false, applaudCount: 1 });

    prisma.qiuBoApplaud.findUnique.mockResolvedValueOnce({ id: 'ap1' });
    const again = await service.applaud('u1', { code: '2024-ZXL-XGG' });
    expect(again).toMatchObject({ applauded: true, already: true });

    prisma.qiuBoApplaud.findUnique.mockResolvedValueOnce(null);
    prisma.qiuBoApplaud.count.mockResolvedValueOnce(10);
    await expectBizError(() => service.applaud('u1', { code: '2024-ZXL-XGG' }), 30027);
  });

  it('search / leaderboard / statistics：匿名输出不泄露真实 uid', async () => {
    const { service, prisma } = createQiuboMocks();
    const row = codeRow({ userId: 'u2', sendCount: 3, applaudCount: 2 });
    prisma.qiuBoCode.findMany.mockResolvedValue([row]);
    prisma.qiuBoApplaud.findMany.mockResolvedValue([{ toUserId: 'u2' }]);

    const search = await service.searchQiuBoCode('u1', { keyword: 'ZXL' });
    expect(search.list[0]).toMatchObject({
      code: '2024-ZXL-XGG',
      count: 3,
      sendCount: 3,
      applauded: true,
      poster: expect.objectContaining({ code: '2024-ZXL-XGG' }),
    });
    expect((search.list[0] as Record<string, unknown>).card).toBeUndefined();
    const searchJson = JSON.stringify(search);
    expect(searchJson).not.toContain('u2');
    expect(searchJson).not.toContain('anon_2');
    expect(searchJson).not.toContain('真实对方');
    expect(searchJson).not.toContain('openid_2');
    expect(searchJson).not.toContain('温州大学');
    expect(searchJson).not.toContain('INFP');

    const board = await service.leaderboard('u1', 'applaud');
    expect(board.list[0]).toMatchObject({ rank: 1, code: '2024-ZXL-XGG' });
    expect(JSON.stringify(board)).not.toContain('u2');

    await expectBizError(() => service.leaderboard('u1', 'nope'), 30004);

    prisma.qiuBoCode.count.mockResolvedValue(3);
    prisma.qiuBoGuessLog.count.mockResolvedValueOnce(2).mockResolvedValueOnce(5);
    prisma.qiuBoMessage.count.mockResolvedValue(7);
    prisma.qiuBoApplaud.count.mockResolvedValue(9);
    const stats = await service.statistics();
    expect(stats).toEqual({ allCount: 3, matchCount: 2, guessCount: 5, sendCount: 7, applaudCount: 9 });
  });

  it('withdrawQiubo 仅发送者可撤回；received 列表输出匿名卡与 FROM/TO 暗号/匹配标记', async () => {
    const { service, prisma } = createQiuboMocks();
    prisma.qiuBoMessage.findUnique.mockResolvedValueOnce({
      id: 'm1', fromAnonId: 'anon_2', toAnonId: 'anon_1', content: 'x', status: 'ACTIVE',
    });
    await expectBizError(() => service.withdrawQiubo('u1', 'm1'), 10003);

    prisma.qiuBoMessage.findUnique.mockResolvedValueOnce({
      id: 'm1', fromAnonId: 'anon_1', toAnonId: 'anon_2', content: 'x', status: 'ACTIVE',
    });
    prisma.qiuBoMessage.update.mockResolvedValue({ id: 'm1', status: 'WITHDRAWN' });
    expect(await service.withdrawQiubo('u1', 'm1')).toEqual({ id: 'm1', status: 'WITHDRAWN' });

    prisma.qiuBoMessage.findMany.mockImplementation(async ({ where, orderBy }: any) => {
      if (where?.toAnonId === 'anon_1' && orderBy) {
        return [{ id: 'm2', fromAnonId: 'anon_2', content: '', status: 'ACTIVE', createdAt: new Date('2026-12-27T03:00:00.000Z') }];
      }
      if (where?.fromAnonId === 'anon_1' && !orderBy) return [{ toAnonId: 'anon_2' }];
      return [];
    });
    prisma.qiuBoCode.findUnique.mockResolvedValue({ code: '2024-ZXL-XJJ' });
    prisma.qiuBoCode.findMany.mockResolvedValue([{ userId: 'u2', code: '2024-ZXL-XGG' }]);
    const received = await service.receivedQiuBoList('u1');
    expect(received.unreadCount).toBe(1);
    expect((received.list[0] as Record<string, unknown>).from).toBeUndefined();
    expect(received.list[0]).toMatchObject({
      fromCode: '2024-ZXL-XGG',
      toCode: '2024-ZXL-XJJ',
      matched: true,
    });
    expect(JSON.stringify(received)).not.toContain('u2');

    // records：发出记录带 FROM/TO 暗号与匹配标记，不含真实 uid
    prisma.qiuBoMessage.findMany.mockImplementation(async ({ where, orderBy }: any) => {
      if (where?.fromAnonId === 'anon_1' && orderBy) {
        return [{ id: 'm3', toAnonId: 'anon_2', content: '', status: 'ACTIVE', createdAt: new Date('2026-12-27T03:00:00.000Z') }];
      }
      if (where?.toAnonId === 'anon_1' && !orderBy) return [{ fromAnonId: 'anon_2' }];
      return [];
    });
    const records = await service.records('u1');
    expect(records.sent[0]).toMatchObject({
      fromCode: '2024-ZXL-XJJ',
      toCode: '2024-ZXL-XGG',
      matched: true,
    });
    expect(JSON.stringify(records)).not.toContain('u2');
  });

  it('撤回的秋波仍计入当月免费次数（防发送→撤回无限刷量）', async () => {
    const { service, prisma } = createQiuboMocks();
    prisma.qiuBoCode.findUnique.mockImplementation(async ({ where }: any) => {
      if (where.code) return codeRow();
      if (where.userId === 'u1') return codeRow({ id: 'c0', userId: 'u1', code: '2024-ZXL-XJJ', genderTag: 'XJJ' });
      return null;
    });
    prisma.qiuBoMessage.findUnique.mockResolvedValue(null);
    prisma.qiuBoMessage.create.mockResolvedValue({
      id: 'm_withdraw_free', content: '', status: 'ACTIVE', createdAt: new Date('2026-12-27T06:00:00.000Z'),
    });
    prisma.qiuBoCode.update.mockResolvedValue({});
    prisma.qiuBoMessage.count.mockResolvedValue(0);

    const res = await service.sendQiuBo('u1', { toCode: '2024-ZXL-XGG', fromCode: '2024-ZXL-XJJ' });

    expect(res).toMatchObject({ usedFree: true, costBeans: 0 });
    const countArg = prisma.qiuBoMessage.count.mock.calls[0][0];
    expect(countArg.where).toMatchObject({
      fromAnonId: 'anon_1',
      createdAt: { gte: expect.any(Date) },
    });
    expect((countArg.where as Record<string, unknown>).status).toBeUndefined();
  });
});

describe('P24-03 掉马 / 解冻', () => {
  function createUnlockMocks(initialWallet = 100) {
    const state = { id: 'w1', userId: 'u_a', beanPerm: initialWallet, beanTemp: 0, tempExpireAt: null as Date | null, flyCard: 0 };
    const logs: any[] = [];
    const prisma: Record<string, any> = {
      driftBottlePick: { findFirst: jest.fn().mockResolvedValue({ id: 'p1' }) },
      chatMatch: { findFirst: jest.fn().mockResolvedValue({ id: 'm1' }) },
      bottleChatUnlock: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn(),
        update: jest.fn(),
      },
      anonymousProfile: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.anonId === 'anon_a') return { userId: 'u_a', nickname: '我' };
          if (where.anonId === 'anon_b') return { userId: 'u_b', nickname: '对方' };
          return null;
        }),
      },
      bottleWallet: {
        findUnique: jest.fn(async () => ({ ...state })),
        create: jest.fn(async () => ({ ...state })),
        updateMany: jest.fn(async ({ where, data }: any) => {
          if (where.beanPerm === state.beanPerm && where.beanTemp === state.beanTemp && where.flyCard === state.flyCard) {
            Object.assign(state, data);
            return { count: 1 };
          }
          return { count: 0 };
        }),
      },
      bottleWalletLog: {
        findUnique: jest.fn(async ({ where }: any) => logs.find((l) => l.idempotencyKey === where.idempotencyKey) ?? null),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `log_${logs.length}`, createdAt: new Date(), ...data };
          logs.push(row);
          return row;
        }),
      },
      $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(prisma)),
    };
    const chat = {
      getUnlockedPeerRealProfile: jest.fn().mockResolvedValue({
        nickname: '真实对方',
        avatarUrl: null,
        gender: 'male',
        school: '温州大学',
        mbti: 'ENTP',
        signature: 'hi',
      }),
    };
    const notification = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
    const service = new BottleUnlockService(prisma as never, chat as never, notification as never);
    return { service, prisma, chat, notification, state, logs };
  }

  it('requestUnlock：发起请求写入 PENDING 并通知对方；1 小时内重复请求抛 30031；有待处理抛 30032', async () => {
    const { service, prisma, notification } = createUnlockMocks();
    const now = new Date();
    const pending = {
      id: 'l1', pairKey: 'anon_a:anon_b', requesterAnonId: 'anon_a', status: 'PENDING',
      lastRequestAt: now, unlockedAt: null, expireAt: null,
    };
    prisma.bottleChatUnlock.upsert.mockResolvedValue(pending);

    const res = await service.requestUnlock('anon_a', 'anon_b');
    expect(res).toMatchObject({ state: 'PENDING', pendingByMe: true, unlocked: false, peer: null });
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u_b', type: 'bottle_unlock_request', actorAnonymous: true }),
    );

    prisma.bottleChatUnlock.findUnique.mockResolvedValueOnce(pending);
    await expectBizError(() => service.requestUnlock('anon_a', 'anon_b'), 30032);

    prisma.bottleChatUnlock.findUnique.mockResolvedValueOnce({
      ...pending, status: 'REJECTED', lastRequestAt: new Date(Date.now() - 10 * 60_000),
    });
    await expectBizError(() => service.requestUnlock('anon_a', 'anon_b'), 30031);
  });

  it('respondUnlock：仅被请求方可处理；同意后解锁 24h 且双方可查对端真实资料', async () => {
    const { service, prisma, chat } = createUnlockMocks();
    const pending = {
      id: 'l1', pairKey: 'anon_a:anon_b', requesterAnonId: 'anon_b', status: 'PENDING',
      lastRequestAt: new Date(), unlockedAt: null, expireAt: null,
    };
    prisma.bottleChatUnlock.findUnique.mockResolvedValue(pending);
    // requester 自己不能处理自己的请求
    await expectBizError(() => service.respondUnlock('anon_b', 'anon_a', true), 30003);

    const unlockedAt = new Date();
    prisma.bottleChatUnlock.update.mockResolvedValue({
      ...pending,
      status: 'APPROVED',
      unlockedAt,
      expireAt: new Date(unlockedAt.getTime() + 24 * 3_600_000),
    });
    const res = await service.respondUnlock('anon_a', 'anon_b', true);
    expect(res.unlocked).toBe(true);
    expect(res.peer?.nickname).toBe('真实对方');
    expect(chat.getUnlockedPeerRealProfile).toHaveBeenCalledWith('anon_a', 'anon_b');
    expect(JSON.stringify(res)).not.toContain('u_b');
  });

  it('perpetuateChatRoom：扣 100 豆永久解冻；余额不足抛 30020', async () => {
    const { service, prisma, state, logs } = createUnlockMocks(100);
    prisma.bottleChatUnlock.upsert.mockResolvedValue({
      id: 'l1', pairKey: 'anon_a:anon_b', requesterAnonId: 'anon_a', status: 'APPROVED',
      lastRequestAt: new Date(), unlockedAt: new Date(), expireAt: null,
    });

    const res = await service.perpetuateChatRoom('anon_a', 'anon_b', 'r1');

    expect(res).toMatchObject({ unlocked: true, charged: true, expireAt: null });
    expect(state.beanPerm).toBe(0);
    expect(logs[0]).toMatchObject({ source: 'PERPETUATE_UNLOCK', delta: -100 });
    expect(res.peer?.nickname).toBe('真实对方');

    const poor = createUnlockMocks(50);
    await expectBizError(() => poor.service.perpetuateChatRoom('anon_a', 'anon_b', 'r2'), 30020);
  });

  it('无会话关系直接抛 30003', async () => {
    const { service, prisma } = createUnlockMocks();
    prisma.driftBottlePick.findFirst.mockResolvedValue(null);
    prisma.chatMatch.findFirst.mockResolvedValue(null);
    await expectBizError(() => service.getStatus('anon_a', 'anon_b'), 30003);
  });

  it('ChatService.getUnlockedPeerRealProfile：仅 APPROVED 且未过期才返回，且不含 uid/openid', async () => {
    const prisma: Record<string, any> = {
      bottleChatUnlock: { findUnique: jest.fn() },
      anonymousProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'u_b' }) },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          nickname: '真实对方', avatarUrl: null, gender: 'male', school: '温州大学', mbti: 'ENTP', signature: 'hi',
        }),
      },
    };
    const service = new ChatService(prisma as never, {} as never, {} as never);

    prisma.bottleChatUnlock.findUnique.mockResolvedValueOnce({ status: 'PENDING' });
    expect(await service.getUnlockedPeerRealProfile('anon_a', 'anon_b')).toBeNull();

    prisma.bottleChatUnlock.findUnique.mockResolvedValueOnce({
      status: 'APPROVED', expireAt: new Date(Date.now() - 1000),
    });
    expect(await service.getUnlockedPeerRealProfile('anon_a', 'anon_b')).toBeNull();

    prisma.bottleChatUnlock.findUnique.mockResolvedValueOnce({
      status: 'APPROVED', expireAt: new Date(Date.now() + 3_600_000),
    });
    const profile = await service.getUnlockedPeerRealProfile('anon_a', 'anon_b');
    expect(profile?.nickname).toBe('真实对方');
    expect(JSON.stringify(profile)).not.toContain('u_b');
  });
});
