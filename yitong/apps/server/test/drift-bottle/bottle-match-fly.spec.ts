import { BottleMatchService } from '../../src/modules/drift-bottle/bottle-match.service';
import { BottleFlyService } from '../../src/modules/drift-bottle/bottle-fly.service';
import { BizException } from '../../src/common/exceptions/biz.exception';

type AnyFn = jest.Mock;

function recordRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    anonId: 'anon_a',
    gender: null,
    targetGroupId: null,
    answers: {},
    state: 'INIT',
    peerAnonId: null,
    expanded: false,
    usedFree: true,
    costBeans: 0,
    requestId: null,
    expiresAt: null,
    createdAt: new Date('2026-12-27T02:00:00.000Z'),
    updatedAt: new Date('2026-12-27T02:00:00.000Z'),
    ...overrides,
  };
}

function createMatchMocks() {
  const profiles: Record<string, any> = {
    anon_a: { anonId: 'anon_a', userId: 'u_a', nickname: '夜行人', avatar: null, personalityTags: [], interestTags: [], moodState: null },
    anon_b: { anonId: 'anon_b', userId: 'u_b', nickname: '拾星人', avatar: null, personalityTags: [], interestTags: [], moodState: null },
  };
  const prisma: Record<string, any> = {
    anonymousProfile: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.anonId) return profiles[where.anonId] ?? null;
        if (where.userId) return Object.values(profiles).find((p) => p.userId === where.userId) ?? null;
        return null;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        (where?.anonId?.in ?? []).filter((id: string) => profiles[id]).map((id: string) => profiles[id]),
      ),
    },
    user: {
      findUnique: jest.fn(async ({ where, select }: any) => {
        if (where.id === 'u_a') {
          return select?.school
            ? { vipLevel: 1, vipExpireAt: new Date(Date.now() + 86_400_000), school: '温州大学', activeCommunityId: 'c1', gender: 'male', deletedAt: null }
            : { gender: 'male', school: '温州大学', mbti: 'INFP', tags: ['电影'] };
        }
        if (where.id === 'u_b') {
          return { gender: 'female', school: '温州大学', mbti: 'INFP', tags: ['电影'] };
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        (where?.id?.in ?? []).map((id: string) => ({
          id,
          gender: id === 'u_a' ? 'male' : 'female',
          school: '温州大学',
          mbti: 'INFP',
          tags: ['电影'],
        })),
      ),
    },
    anonBlock: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    bottleMatchPool: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    chatMatch: {
      upsert: jest.fn().mockResolvedValue({}),
    },
    driftBottleMatchRecord: {
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(prisma)),
  };
  const im = { getImCredential: jest.fn().mockResolvedValue({ loginUserId: 'anon_a', loginToken: 't', wsUrl: 'ws://x' }) };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const service = new BottleMatchService(prisma as never, im as never, notification as never);
  return { service, prisma, im, notification };
}

function walletPrisma(initial: { beanPerm?: number; beanTemp?: number; flyCard?: number } = {}) {
  const state = {
    id: 'w1',
    userId: 'u_a',
    beanPerm: initial.beanPerm ?? 0,
    beanTemp: initial.beanTemp ?? 0,
    tempExpireAt: null as Date | null,
    flyCard: initial.flyCard ?? 0,
  };
  const logs: any[] = [];
  return {
    state,
    logs,
    attach(prisma: Record<string, any>) {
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
    },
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

describe('P24-03 匹配状态机', () => {
  it('config：免费次数、VIP 折扣扣豆、飞行卡余额；输出不含真实 uid', async () => {
    const { service, prisma } = createMatchMocks();
    walletPrisma({ beanPerm: 100, flyCard: 2 }).attach(prisma);
    prisma.driftBottleMatchRecord.count.mockResolvedValue(0);

    const res = await service.getConfig('anon_a');

    expect(res.freeChance).toBe(1);
    expect(res.heidouCost).toBe(25);
    expect(res.isVip).toBe(true);
    expect(res.flyCards).toBe(2);
    expect(res.beanBalance).toBe(100);
    expect(res.exams.length).toBe(5);
    expect(JSON.stringify(res)).not.toContain('u_a');
  });

  it('initMatch：当日免费次数未用时不扣豆；重复 requestId 幂等返回同一条记录', async () => {
    const { service, prisma } = createMatchMocks();
    walletPrisma({ beanPerm: 100 }).attach(prisma);
    const created = recordRow({ requestId: 'req1', usedFree: true, costBeans: 0 });
    prisma.$transaction.mockImplementation(async (fn: (tx: any) => Promise<unknown>) => fn(prisma));
    prisma.bottleWallet.findUnique.mockClear();
    prisma.driftBottleMatchRecord.count.mockResolvedValue(0);
    prisma.driftBottleMatchRecord.create.mockResolvedValue(created);
    // 第一次：findUnique 查 requestId 无记录
    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(null);

    const res = await service.initMatch('anon_a', {
      answers: { q1: 'A', q2: 'B' },
      gender: 'female',
      requestId: 'req1',
    });

    expect(prisma.driftBottleMatchRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ anonId: 'anon_a', usedFree: true, costBeans: 0, requestId: 'req1', gender: 'female' }),
      }),
    );
    expect(prisma.bottleWalletLog.create).not.toHaveBeenCalled();
    expect(res).toMatchObject({ recordId: 'r1', state: 'INIT', usedFree: true, costBeans: 0 });
    expect(JSON.stringify(res)).not.toContain('u_a');

    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(created);
    const replay = await service.initMatch('anon_a', { answers: { q1: 'A' }, requestId: 'req1' });
    expect(replay.recordId).toBe('r1');
    expect(prisma.driftBottleMatchRecord.create).toHaveBeenCalledTimes(1);
  });

  it('initMatch：免费次数用完后扣豆；余额不足抛 30020 且不建记录', async () => {
    const { service, prisma } = createMatchMocks();
    walletPrisma({ beanPerm: 10 }).attach(prisma);
    prisma.driftBottleMatchRecord.count.mockResolvedValue(1);
    await expectBizError(
      () => service.initMatch('anon_a', { answers: { q1: 'A' }, requestId: 'req_low' }),
      30020,
    );
    expect(prisma.driftBottleMatchRecord.create).not.toHaveBeenCalled();
  });

  it('initMatch：非 VIP 扣 50 豆成功建记录', async () => {
    const { service, prisma } = createMatchMocks();
    const wallet = walletPrisma({ beanPerm: 60 });
    wallet.attach(prisma);
    prisma.user.findUnique.mockImplementation(async ({ where }: any) =>
      where.id === 'u_a'
        ? { vipLevel: 0, vipExpireAt: null, school: '温州大学', activeCommunityId: null, gender: 'male', deletedAt: null }
        : null,
    );
    prisma.driftBottleMatchRecord.count.mockResolvedValue(1);
    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(null);
    prisma.driftBottleMatchRecord.create.mockResolvedValue(recordRow({ requestId: 'req2', usedFree: false, costBeans: 50 }));

    const res = await service.initMatch('anon_a', { answers: { q1: 'A' }, requestId: 'req2' });

    expect(res).toMatchObject({ usedFree: false, costBeans: 50 });
    expect(wallet.state.beanPerm).toBe(10);
    expect(wallet.logs[0]).toMatchObject({ source: 'MATCH_COST', delta: -50 });
  });

  it('startMatch -> 匹配成功（返回匿名卡，写 DIRECT ChatMatch）-> creatChat 复用 IM 凭据', async () => {
    const { service, prisma, im } = createMatchMocks();
    walletPrisma({ beanPerm: 0 }).attach(prisma);
    const init = recordRow();
    const searching = recordRow({ state: 'SEARCHING' });
    const matched = recordRow({ state: 'MATCHED', peerAnonId: 'anon_b' });
    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(init);
    prisma.driftBottleMatchRecord.update
      .mockResolvedValueOnce(searching)
      .mockResolvedValueOnce(matched);
    prisma.bottleMatchPool.findMany.mockResolvedValue([{ anonId: 'anon_b', isInPool: true, updatedAt: new Date() }]);

    const res = await service.startMatch('anon_a', 'r1');

    expect(prisma.chatMatch.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { directKey: 'anon_a:anon_b' } }),
    );
    expect(res.state).toBe('MATCHED');
    expect(res.peer?.anonId).toBe('anon_b');
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain('u_a');
    expect(serialized).not.toContain('u_b');

    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(matched);
    const chat = await service.creatChat('anon_a', 'r1');
    expect(im.getImCredential).toHaveBeenCalledWith('anon_a');
    expect(chat.peerAnonId).toBe('anon_b');
    expect(chat.card?.anonId).toBe('anon_b');
    expect(JSON.stringify(chat)).not.toContain('u_b');
  });

  it('abortMatch 置 ABORTED；已匹配后不可取消', async () => {
    const { service, prisma } = createMatchMocks();
    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(recordRow({ state: 'SEARCHING' }));
    prisma.driftBottleMatchRecord.update.mockResolvedValue(recordRow({ state: 'ABORTED' }));
    const res = await service.abortMatch('anon_a', 'r1');
    expect(res.state).toBe('ABORTED');

    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(recordRow({ state: 'MATCHED', peerAnonId: 'anon_b' }));
    await expectBizError(() => service.abortMatch('anon_a', 'r1'), 30023);
  });

  it('expandMatchScope：优先消耗飞行卡，成功后 expanded=true 跨校搜索', async () => {
    const { service, prisma } = createMatchMocks();
    const wallet = walletPrisma({ beanPerm: 100, flyCard: 1 });
    wallet.attach(prisma);
    const record = recordRow({ targetGroupId: '温州大学' });
    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(record);
    const updated = recordRow({ expanded: true, targetGroupId: null, state: 'SEARCHING' });
    prisma.driftBottleMatchRecord.update.mockResolvedValue(updated);
    prisma.bottleMatchPool.findMany.mockResolvedValue([]);

    const res = await service.expandMatchScope('anon_a', 'r1');

    expect(res.usedAsset).toBe('FLY_CARD');
    expect(wallet.state.flyCard).toBe(0);
    expect(wallet.state.beanPerm).toBe(100);
    expect(prisma.driftBottleMatchRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ expanded: true, targetGroupId: null }) }),
    );
    expect(res.expanded).toBe(true);
  });

  it('expandMatchScope：无飞行卡时扣 50 豆；豆不足抛 30020', async () => {
    const { service, prisma } = createMatchMocks();
    const wallet = walletPrisma({ beanPerm: 60, flyCard: 0 });
    wallet.attach(prisma);
    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(recordRow());
    prisma.driftBottleMatchRecord.update.mockResolvedValue(recordRow({ expanded: true }));
    prisma.bottleMatchPool.findMany.mockResolvedValue([]);
    const res = await service.expandMatchScope('anon_a', 'r1');
    expect(res.usedAsset).toBe('BEAN');
    expect(wallet.state.beanPerm).toBe(10);

    const poor = createMatchMocks();
    const poorWallet = walletPrisma({ beanPerm: 10, flyCard: 0 });
    poorWallet.attach(poor.prisma);
    poor.prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(recordRow({ id: 'r2' }));
    await expectBizError(() => poor.service.expandMatchScope('anon_a', 'r2'), 30020);
  });

  it('匹配记录越权访问抛 30022', async () => {
    const { service, prisma } = createMatchMocks();
    prisma.driftBottleMatchRecord.findUnique.mockResolvedValue(recordRow({ anonId: 'anon_b' }));
    await expectBizError(() => service.getMatchState('anon_a', 'r1'), 30022);
  });
});

describe('P24-03 跨校 flyGroup 飞行卡', () => {
  function flyMocks() {
    const state = {
      id: 'w1',
      userId: 'u_a',
      beanPerm: 250,
      beanTemp: 0,
      tempExpireAt: null as Date | null,
      flyCard: 0,
    };
    const logs: any[] = [];
    const prisma: Record<string, any> = {
      anonymousProfile: {
        findUnique: jest.fn().mockResolvedValue({ anonId: 'anon_a', userId: 'u_a' }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'u_a', school: '温州大学', gender: 'male', mbti: 'INFP', deletedAt: null }),
        findMany: jest.fn().mockResolvedValue([{ school: '温州大学' }, { school: '温州医科大学' }]),
      },
      community: {
        findMany: jest.fn().mockResolvedValue([{ name: '温州大学' }]),
      },
      $transaction: jest.fn(async (fn: (tx: any) => Promise<unknown>) => fn(prisma)),
    };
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
    return { service: new BottleFlyService(prisma as never), prisma, state, logs };
  }

  it('getStatus：合并学校列表与条件校验，输出不含 uid', async () => {
    const { service } = flyMocks();
    const res = await service.getStatus('anon_a');
    expect(res.schools).toEqual(expect.arrayContaining(['温州大学', '温州医科大学']));
    expect(res.canFly).toBe(true);
    expect(res.requirements.every((r) => r.met)).toBe(true);
    expect(res.wallet).toMatchObject({ beanTotal: 250, flyCard: 0 });
    expect(JSON.stringify(res)).not.toContain('u_a');
  });

  it('exchangeFlyCard：200 豆换 2 张飞行卡；幂等 requestId 不重复兑换', async () => {
    const { service, state, logs } = flyMocks();
    const res = await service.exchangeFlyCard('anon_a', { count: 2, requestId: 'f1' });
    expect(res).toMatchObject({ exchanged: true, count: 2, costBeans: 200, flyCards: 2 });
    expect(state.beanPerm).toBe(50);
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(res)).not.toContain('u_a');

    const replay = await service.exchangeFlyCard('anon_a', { count: 2, requestId: 'f1' });
    expect(replay.exchanged).toBe(false);
    expect(state.flyCard).toBe(2);
  });

  it('exchangeFlyCard：豆不足抛 30020，超限抛 30004', async () => {
    const { service, state } = flyMocks();
    state.beanPerm = 50;
    await expectBizError(() => service.exchangeFlyCard('anon_a', { count: 1, requestId: 'f2' }), 30020);
    await expectBizError(() => service.exchangeFlyCard('anon_a', { count: 11, requestId: 'f3' }), 30004);
  });
});
