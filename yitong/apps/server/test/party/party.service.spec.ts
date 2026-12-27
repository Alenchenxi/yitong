import 'reflect-metadata';
import { PointSource } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdatePartyChatFormDto } from '../../src/modules/party/dto';
import { PartyService } from '../../src/modules/party/party.service';

const NOW = new Date('2026-12-25T10:00:00.000Z');

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'u1',
    nickname: '局长',
    avatarUrl: 'https://example.com/a.png',
    gender: 'male',
    birthday: '2000-01-01',
    height: 175,
    weight: 65,
    hometown: '浙江省-温州市',
    mbti: 'INFP',
    hobbies: [],
    signature: 'hello',
    openid: 'openid_u1',
    ...overrides,
  };
}

function memberRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    partyId: 'p1',
    userId: 'u1',
    seatNo: 0,
    role: 'HOST',
    status: 'ACTIVE',
    joinedAt: NOW,
    leftAt: null,
    user: userRow(),
    ...overrides,
  };
}

function partyRow(overrides: Record<string, unknown> = {}) {
  const host = userRow({ id: 'host_1', nickname: '局长', gender: 'male' });
  return {
    id: 'p1',
    communityId: 'cm_default',
    hostId: 'host_1',
    tagId: 1,
    tagName: '拼车',
    content: '周末一起去市区',
    images: [],
    locationName: null,
    addressDetail: null,
    latitude: null,
    longitude: null,
    genderFree: false,
    chatMode: 'NUM',
    total: 4,
    male: 2,
    female: 2,
    memberCount: 1,
    maleCount: 1,
    femaleCount: 0,
    state: 'OPEN',
    publishCost: 10,
    hasExtraCost: false,
    refreshCount: 0,
    refreshedAt: null,
    startedAt: null,
    disbandedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    host,
    members: [memberRow({ userId: 'host_1', seatNo: 0, role: 'HOST', user: host })],
    ...overrides,
  };
}

function buildService() {
  const prisma: Record<string, any> = {
    user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
    party: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      delete: jest.fn().mockResolvedValue({}),
      aggregate: jest.fn().mockResolvedValue({ _sum: { memberCount: 0 } }),
      count: jest.fn().mockResolvedValue(0),
    },
    partyMember: {
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    partyComment: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({}),
    },
    moderationRecord: { create: jest.fn().mockResolvedValue({}) },
    notification: {
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    appConfig: { findMany: jest.fn().mockResolvedValue([]) },
  };
  prisma.$transaction = jest.fn(async (fn: (tx: typeof prisma) => unknown) => fn(prisma));
  prisma.$queryRaw = jest.fn().mockResolvedValue([]);
  const community = {
    resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_default'),
    getActiveCommunityId: jest.fn().mockResolvedValue('cm_default'),
  };
  const moderation = {
    checkText: jest.fn().mockResolvedValue(undefined),
    checkImage: jest.fn().mockResolvedValue(undefined),
  };
  const chat = {
    listGroupMessages: jest.fn().mockResolvedValue({ list: [], nextCursor: null, hasMore: false }),
    sendGroupMessage: jest.fn(),
  };
  const points = {
    getSummary: jest.fn().mockResolvedValue({ balance: 100 }),
    debit: jest.fn().mockResolvedValue({ deducted: true, already: false, amount: 10, balance: 90 }),
  };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const publication = { resolveForUser: jest.fn().mockResolvedValue('COMMUNITY') };
  const service = new PartyService(
    prisma as never,
    community as never,
    moderation as never,
    chat as never,
    points as never,
    notification as never,
    publication as never,
  );
  return { service, prisma, community, moderation, chat, points, notification, publication };
}

async function expectBiz(promise: Promise<unknown>, bizCode: number) {
  await expect(promise).rejects.toMatchObject({ bizCode });
}

describe('PartyService (P10)', () => {
  // ===== 发布 =====

  it('create：校验内容安全(openid)、发布扣校园豆并创建局长席位', async () => {
    const { service, prisma, moderation, points } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'openid_u1', nickname: '张三', gender: 'male', avatarUrl: null });
    prisma.party.create.mockResolvedValue({ id: 'p_new' });

    const res = await service.create('u1', { content: '  周末拼车  ', tagId: 1 });

    expect(res).toEqual({ id: 'p_new', cost: 10, balance: 90 });
    expect(moderation.checkText).toHaveBeenCalledWith('周末拼车', 'openid_u1');
    expect(points.debit).toHaveBeenCalledWith('u1', expect.objectContaining({
      amount: 10,
      source: PointSource.PARTY,
      idempotencyKey: 'party:create:p_new',
      bizId: 'p_new',
    }));
    const createArg = prisma.party.create.mock.calls[0][0].data;
    expect(createArg).toMatchObject({
      hostId: 'u1',
      tagId: 1,
      tagName: '拼车',
      content: '周末拼车',
      communityId: 'cm_default',
      genderFree: false,
      chatMode: 'NUM',
      total: 4,
      male: 2,
      female: 2,
      memberCount: 1,
      maleCount: 1,
      femaleCount: 0,
      publishCost: 10,
      hasExtraCost: false,
    });
    expect(prisma.partyMember.create).toHaveBeenCalledWith({
      data: { partyId: 'p_new', userId: 'u1', seatNo: 0, role: 'HOST', status: 'ACTIVE' },
    });
  });

  it('P24-07 create：群聊形态默认 NUM，可指定 DOT 并在编辑时更新', async () => {
    const { service, prisma } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'openid_u1', nickname: '张三', gender: 'male', avatarUrl: null });
    prisma.party.create.mockResolvedValue({ id: 'p_dot' });

    await service.create('u1', { content: '周末拼车', tagId: 1, chatMode: 'DOT' });
    expect(prisma.party.create.mock.calls[0][0].data).toMatchObject({ chatMode: 'DOT' });

    prisma.party.findUnique.mockResolvedValue(partyRow({ chatMode: 'DOT' }));
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_host' });
    await service.update('host_1', 'p1', { chatMode: 'NUM' });
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: expect.objectContaining({ chatMode: 'NUM' }),
    });

    // 未传 chatMode 时保持原值
    prisma.party.findUnique.mockResolvedValue(partyRow({ chatMode: 'NUM' }));
    await service.update('host_1', 'p1', { content: '只改文案' });
    expect(prisma.party.update).toHaveBeenLastCalledWith({
      where: { id: 'p1' },
      data: expect.objectContaining({ chatMode: 'NUM' }),
    });
  });

  it('P24-07b 用户级提示方式：默认 NUM、读写 DOT/NUM/NONE、非法值拒绝', async () => {
    const { service, prisma } = buildService();

    // 旧数据/缺省回落默认 NUM
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(service.getChatForm('u1')).resolves.toEqual({ chatForm: 'NUM' });
    prisma.user.findUnique.mockResolvedValueOnce({ partyChatsForm: 'DOT' });
    await expect(service.getChatForm('u1')).resolves.toEqual({ chatForm: 'DOT' });
    expect(prisma.user.findUnique).toHaveBeenLastCalledWith({
      where: { id: 'u1' },
      select: { partyChatsForm: true },
    });

    // 写 NONE / DOT 并回读
    prisma.user.update.mockResolvedValueOnce({ partyChatsForm: 'NONE' });
    await expect(service.updateChatForm('u1', 'NONE')).resolves.toEqual({ chatForm: 'NONE' });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { partyChatsForm: 'NONE' },
      select: { partyChatsForm: true },
    });
    prisma.user.update.mockResolvedValueOnce({ partyChatsForm: 'DOT' });
    await expect(service.updateChatForm('u1', 'DOT')).resolves.toEqual({ chatForm: 'DOT' });

    // 非法值服务层白名单拦截（72018）且不写库
    await expectBiz(service.updateChatForm('u1', 'ALL' as never), 72018);
    expect(prisma.user.update).toHaveBeenCalledTimes(2);
  });

  it('P24-07b DTO：UpdatePartyChatFormDto 仅接受 DOT/NUM/NONE 白名单', async () => {
    for (const form of ['DOT', 'NUM', 'NONE']) {
      const dto = plainToInstance(UpdatePartyChatFormDto, { chatForm: form });
      await expect(validate(dto)).resolves.toHaveLength(0);
    }
    for (const bad of [{ chatForm: 'ALL' }, { chatForm: 'dot' }, {}, { chatForm: '' }]) {
      const dto = plainToInstance(UpdatePartyChatFormDto, bad);
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    }
  });

  it('P24-07b detail：返回用户级 chatForm，旧 Party.chatMode 保留兼容', async () => {
    const { service, prisma } = buildService();
    prisma.party.findUnique.mockResolvedValue(partyRow({ chatMode: 'DOT' }));
    prisma.user.findUnique.mockResolvedValue({ partyChatsForm: 'NONE' });
    const detail = await service.detail('u1', 'p1');
    expect(detail.chatForm).toBe('NONE');
    expect(detail.chatMode).toBe('DOT');
  });

  it('create：非免费标签修改默认人数触发加价（发布10+加价20）', async () => {
    const { service, prisma, points } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'openid_u1', nickname: '张三', gender: 'male', avatarUrl: null });
    prisma.party.create.mockResolvedValue({ id: 'p_extra' });
    points.debit.mockResolvedValue({ deducted: true, already: false, amount: 30, balance: 70 });

    const res = await service.create('u1', { content: '周五自习', tagId: 5, male: 3, female: 2 });

    expect(res.cost).toBe(30);
    expect(points.debit).toHaveBeenCalledWith('u1', expect.objectContaining({ amount: 30 }));
    expect(prisma.party.create.mock.calls[0][0].data).toMatchObject({ hasExtraCost: true, publishCost: 30 });
  });

  it('create：校园豆不足直接拒绝（81001），不创建攒局', async () => {
    const { service, prisma, points } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'openid_u1', nickname: '张三', gender: 'male', avatarUrl: null });
    points.getSummary.mockResolvedValue({ balance: 0 });

    await expectBiz(service.create('u1', { content: '拼车', tagId: 1 }), 81001);
    expect(prisma.party.create).not.toHaveBeenCalled();
  });

  it('create：未完善性别资料（72009）/ 非法主题（72016）/ 内容违规透传 90002', async () => {
    const { service, prisma, moderation } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o1', nickname: '张三', gender: null, avatarUrl: null });
    await expectBiz(service.create('u1', { content: '拼车', tagId: 1 }), 72009);

    prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o1', nickname: '张三', gender: 'male', avatarUrl: null });
    await expectBiz(service.create('u1', { content: '拼车', tagId: 99 }), 72016);

    moderation.checkText.mockRejectedValue({ bizCode: 90002 });
    await expectBiz(service.create('u1', { content: '违规', tagId: 1 }), 90002);
  });

  it('create：扣分失败时回滚已创建的攒局', async () => {
    const { service, prisma, points } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'o1', nickname: '张三', gender: 'male', avatarUrl: null });
    prisma.party.create.mockResolvedValue({ id: 'p_fail' });
    points.debit.mockRejectedValue({ bizCode: 81001 });

    await expectBiz(service.create('u1', { content: '拼车', tagId: 1 }), 81001);
    expect(prisma.party.delete).toHaveBeenCalledWith({ where: { id: 'p_fail' } });
  });

  // ===== 入局 =====

  it('join：按性别自动选座（女→空位2），通知局长，不扣校园豆', async () => {
    const { service, prisma, points, notification } = buildService();
    const before = partyRow();
    const after = partyRow({
      memberCount: 2,
      femaleCount: 1,
      members: [
        ...before.members,
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, role: 'MEMBER', user: userRow({ id: 'u2', nickname: '李四', gender: 'female' }) }),
      ],
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', nickname: '李四', gender: 'female' });
    prisma.party.findUnique.mockResolvedValueOnce(before).mockResolvedValueOnce(after);

    const detail = await service.join('u2', 'p1', {});

    expect(prisma.partyMember.create).toHaveBeenCalledWith({
      data: { partyId: 'p1', userId: 'u2', seatNo: 2, role: 'MEMBER', status: 'ACTIVE', joinedAt: expect.any(Date) },
    });
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { memberCount: { increment: 1 }, femaleCount: { increment: 1 } },
    });
    expect(points.debit).not.toHaveBeenCalled();
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'host_1',
      type: 'party_join',
      targetType: 'party',
      targetId: 'p1',
    }));
    expect(detail.isIn).toBe(true);
    expect(detail.mySeatNo).toBe(2);
  });

  it('join：指定性别不符座位 72006 / 已满 72004 / 已在局中 72005 / 无性别资料 72009', async () => {
    const { service, prisma } = buildService();
    const before = partyRow();
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', nickname: '李四', gender: 'female' });
    prisma.party.findUnique.mockResolvedValue(before);
    await expectBiz(service.join('u2', 'p1', { seatNo: 1 }), 72006);

    prisma.party.findUnique.mockResolvedValue(partyRow({ memberCount: 4, maleCount: 2, femaleCount: 2 }));
    await expectBiz(service.join('u2', 'p1', {}), 72004);

    prisma.party.findUnique.mockResolvedValue(partyRow({
      memberCount: 2,
      members: [
        memberRow(),
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, status: 'ACTIVE', user: userRow({ id: 'u2', gender: 'female' }) }),
      ],
    }));
    await expectBiz(service.join('u2', 'p1', {}), 72005);

    prisma.user.findUnique.mockResolvedValue({ id: 'u2', nickname: '李四', gender: null });
    await expectBiz(service.join('u2', 'p1', {}), 72009);
  });

  it('join：性别受限局无匹配空位时返回 72006', async () => {
    const { service, prisma } = buildService();
    // 局长男，男1女1：seat0 男(局长)，seat1 女 → 男用户加入无空位
    const before = partyRow({
      total: 2,
      male: 1,
      female: 1,
      memberCount: 1,
      maleCount: 1,
      femaleCount: 0,
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', nickname: '李四', gender: 'male' });
    prisma.party.findUnique.mockResolvedValue(before);
    await expectBiz(service.join('u2', 'p1', {}), 72006);
  });

  it('join：被局长踢出的成员不可复活（72017），席位计数保持不变', async () => {
    const { service, prisma } = buildService();
    const before = partyRow();
    const after = partyRow();
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', nickname: '李四', gender: 'female' });
    prisma.party.findUnique.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    prisma.partyMember.findUnique.mockResolvedValue({ id: 'm_kicked', status: 'KICKED' });

    await expectBiz(service.join('u2', 'p1', {}), 72017);
    expect(prisma.partyMember.update).not.toHaveBeenCalled();
    expect(prisma.partyMember.create).not.toHaveBeenCalled();
    expect(prisma.party.update).not.toHaveBeenCalled();
  });

  // ===== 退局 =====

  it('exit：24h内退局按余额上限扣校园豆（不透支），并释放席位', async () => {
    const { service, prisma, points, notification } = buildService();
    const joined = new Date(Date.now() - 60 * 60 * 1000);
    const base = partyRow();
    const party = partyRow({
      memberCount: 2,
      femaleCount: 1,
      members: [
        base.members[0],
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, role: 'MEMBER', joinedAt: joined, user: userRow({ id: 'u2', nickname: '李四', gender: 'female' }) }),
      ],
    });
    prisma.party.findUnique.mockResolvedValue(party);
    points.getSummary.mockResolvedValue({ balance: 60 });
    points.debit.mockResolvedValue({ deducted: true, already: false, amount: 60, balance: 0 });

    const res = await service.exit('u2', 'p1');

    expect(res).toEqual({ exited: true, penalty: 60, balance: 0 });
    expect(points.debit).toHaveBeenCalledWith('u2', expect.objectContaining({
      amount: 60,
      source: PointSource.PARTY,
      bizType: 'party_leave',
      bizId: 'p1',
      idempotencyKey: 'party:leave:p1:u2',
    }));
    expect(prisma.partyMember.updateMany).toHaveBeenCalledWith({
      where: { id: 'm2', status: 'ACTIVE' },
      data: { status: 'LEFT', leftAt: expect.any(Date) },
    });
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { memberCount: { decrement: 1 }, femaleCount: { decrement: 1 } },
    });
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'host_1', type: 'party_exit' }));
  });

  it('exit：并发双退仅一次成功一次 72007，仅扣一笔 100、计数各减 1', async () => {
    const { service, prisma, points, notification } = buildService();
    const joined = new Date(Date.now() - 60 * 60 * 1000);
    const base = partyRow();
    const party = partyRow({
      memberCount: 2,
      femaleCount: 1,
      members: [
        base.members[0],
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, role: 'MEMBER', joinedAt: joined, user: userRow({ id: 'u2', nickname: '李四', gender: 'female' }) }),
      ],
    });
    prisma.party.findUnique.mockResolvedValue(party);
    let wins = 0;
    prisma.partyMember.updateMany.mockImplementation(async () => {
      wins += 1;
      return { count: wins === 1 ? 1 : 0 };
    });
    points.getSummary.mockResolvedValue({ balance: 100 });
    points.debit.mockResolvedValue({ deducted: true, already: false, amount: 100, balance: 0 });

    const results = await Promise.allSettled([
      service.exit('u2', 'p1'),
      service.exit('u2', 'p1'),
    ]);
    const ok = results.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled');
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason).toMatchObject({ bizCode: 72007 });
    expect(ok[0]!.value).toEqual({ exited: true, penalty: 100, balance: 0 });
    expect(points.debit).toHaveBeenCalledTimes(1);
    expect(points.debit).toHaveBeenCalledWith('u2', expect.objectContaining({
      amount: 100,
      idempotencyKey: 'party:leave:p1:u2',
    }));
    expect(prisma.party.update).toHaveBeenCalledTimes(1);
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { memberCount: { decrement: 1 }, femaleCount: { decrement: 1 } },
    });
    expect(notification.create).toHaveBeenCalledTimes(1);
  });

  it('exit：超过24h不扣校园豆；局长不可退局；非成员拒绝', async () => {
    const { service, prisma, points } = buildService();
    const joined = new Date(Date.now() - 25 * 60 * 60 * 1000);
    prisma.party.findUnique.mockResolvedValue(partyRow({
      memberCount: 2,
      members: [
        memberRow(),
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, joinedAt: joined, user: userRow({ id: 'u2', gender: 'female' }) }),
      ],
    }));
    const res = await service.exit('u2', 'p1');
    expect(res.penalty).toBe(0);
    expect(points.debit).not.toHaveBeenCalled();

    await expectBiz(service.exit('host_1', 'p1'), 72008);

    prisma.party.findUnique.mockResolvedValue(partyRow());
    await expectBiz(service.exit('u3', 'p1'), 72007);
  });

  // ===== 擦亮 =====

  it('refresh：局长擦亮扣 50 校园豆并累计次数；超过三次 72010；非局长 72002', async () => {
    const { service, prisma, points } = buildService();
    prisma.party.findUnique.mockResolvedValue(partyRow());
    prisma.party.updateMany.mockResolvedValue({ count: 1 });
    points.debit.mockResolvedValue({ deducted: true, already: false, amount: 50, balance: 50 });

    const res = await service.refresh('host_1', 'p1');
    expect(res).toMatchObject({ refreshCount: 1, cost: 50, balance: 50 });
    expect(points.debit).toHaveBeenCalledWith('host_1', expect.objectContaining({
      amount: 50,
      source: PointSource.PARTY,
      idempotencyKey: 'party:refresh:p1:1',
      bizType: 'party_refresh',
    }));
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.party.updateMany).toHaveBeenCalledWith({
      where: { id: 'p1', state: 'OPEN', refreshCount: 0 },
      data: { refreshCount: { increment: 1 }, refreshedAt: expect.any(Date) },
    });

    prisma.party.findUnique.mockResolvedValue(partyRow({ refreshCount: 3 }));
    await expectBiz(service.refresh('host_1', 'p1'), 72010);

    prisma.party.findUnique.mockResolvedValue(partyRow());
    await expectBiz(service.refresh('u2', 'p1'), 72002);
  });

  it('refresh：校园豆不足时透传 81001 且不更新擦亮次数', async () => {
    const { service, prisma, points } = buildService();
    prisma.party.findUnique.mockResolvedValue(partyRow());
    prisma.party.updateMany.mockClear();
    points.debit.mockRejectedValue({ bizCode: 81001 });
    await expectBiz(service.refresh('host_1', 'p1'), 81001);
    expect(prisma.party.updateMany).not.toHaveBeenCalled();
  });

  it('refresh：并发 4 次仅成功 3 次（行锁串行），第 4 次 72010，仅扣 3 次分', async () => {
    const { service, prisma, points } = buildService();
    const stored = { id: 'p1', hostId: 'host_1', state: 'OPEN', refreshCount: 0 };
    prisma.party.findUnique.mockImplementation(async () => ({ ...stored }));
    prisma.party.updateMany.mockImplementation(async (args: any) => {
      if (stored.refreshCount !== args.where.refreshCount) return { count: 0 };
      stored.refreshCount += 1;
      return { count: 1 };
    });
    // 模拟 SELECT ... FOR UPDATE 行锁：事务串行执行
    let lock: Promise<void> = Promise.resolve();
    prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => {
      const prev = lock;
      let release!: () => void;
      lock = new Promise<void>((resolve) => { release = resolve; });
      await prev;
      try {
        return await fn(prisma);
      } finally {
        release();
      }
    });
    let seq = 0;
    points.debit.mockImplementation(async () => {
      seq += 1;
      return { deducted: true, already: false, amount: 50, balance: 100 - seq * 50 };
    });

    const results = await Promise.allSettled([
      service.refresh('host_1', 'p1'),
      service.refresh('host_1', 'p1'),
      service.refresh('host_1', 'p1'),
      service.refresh('host_1', 'p1'),
    ]);
    const ok = results.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled');
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(3);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason).toMatchObject({ bizCode: 72010 });
    expect(points.debit).toHaveBeenCalledTimes(3);
    expect(points.debit.mock.calls.map((c) => (c[1] as { idempotencyKey: string }).idempotencyKey).sort())
      .toEqual(['party:refresh:p1:1', 'party:refresh:p1:2', 'party:refresh:p1:3']);
    expect(stored.refreshCount).toBe(3);
    expect(ok.map((r) => r.value.refreshCount).sort()).toEqual([1, 2, 3]);
  });

  // ===== 修改 / 开始 / 解散 / 踢人 =====

  it('update：局长修改人数（非免费标签）扣加价一次；人数不得少于已在局内成员', async () => {
    const { service, prisma, points } = buildService();
    const base = partyRow({ tagId: 5, tagName: '自习' });
    const party = partyRow({
      tagId: 5,
      tagName: '自习',
      memberCount: 2,
      femaleCount: 1,
      members: [
        base.members[0],
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, user: userRow({ id: 'u2', gender: 'female' }) }),
      ],
    });
    prisma.party.findUnique.mockResolvedValue(party);
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_host' });
    points.debit.mockResolvedValue({ deducted: true, already: false, amount: 20, balance: 80 });

    const res = await service.update('host_1', 'p1', { content: '改一下', male: 3, female: 2 });
    expect(res).toEqual({ id: 'p1', cost: 20, balance: 80 });
    expect(points.debit).toHaveBeenCalledWith('host_1', expect.objectContaining({
      amount: 20,
      idempotencyKey: 'party:extra:p1',
      bizType: 'party_update',
    }));
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: expect.objectContaining({ content: '改一下', male: 3, female: 2, hasExtraCost: true }),
    });

    // 人数少于已在局内女生数（1）→ 72013
    await expectBiz(service.update('host_1', 'p1', { female: 0, male: 3 }), 72013);
    // 非局长 → 72002
    await expectBiz(service.update('u2', 'p1', { content: 'x' }), 72002);
  });

  it('start / disband / expel：仅局长可操作并通知相关成员', async () => {
    const { service, prisma, notification } = buildService();
    const base = partyRow();
    const party = partyRow({
      memberCount: 2,
      femaleCount: 1,
      members: [
        base.members[0],
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, user: userRow({ id: 'u2', nickname: '李四', gender: 'female' }) }),
      ],
    });
    prisma.party.findUnique.mockResolvedValue(party);

    await service.start('host_1', 'p1');
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { state: 'START', startedAt: expect.any(Date) },
    });
    await expectBiz(service.start('u2', 'p1'), 72002);

    await service.disband('host_1', 'p1');
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { state: 'DISBANDED', disbandedAt: expect.any(Date) },
    });

    prisma.partyMember.findFirst.mockImplementation(async (args: any) =>
      args.where.seatNo === 2
        ? { id: 'm2', userId: 'u2', user: { id: 'u2', nickname: '李四', gender: 'female' } }
        : null,
    );
    await service.expel('host_1', 'p1', 2);
    expect(prisma.partyMember.updateMany).toHaveBeenCalledWith({
      where: { id: 'm2', status: 'ACTIVE' },
      data: { status: 'KICKED', leftAt: expect.any(Date) },
    });
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { memberCount: { decrement: 1 }, femaleCount: { decrement: 1 } },
    });
    await expectBiz(service.expel('u2', 'p1', 2), 72002);
    await expectBiz(service.expel('host_1', 'p1', 0), 72015);
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({ targetType: 'party' }));
  });

  it('expel：并发双踢仅一次成功一次 72015，计数仅减 1、通知仅 1 条', async () => {
    const { service, prisma, notification } = buildService();
    const party = partyRow({ memberCount: 2, femaleCount: 1 });
    prisma.party.findUnique.mockResolvedValue(party);
    prisma.partyMember.findFirst.mockResolvedValue({
      id: 'm2',
      userId: 'u2',
      user: { id: 'u2', nickname: '李四', gender: 'female' },
    });
    let wins = 0;
    prisma.partyMember.updateMany.mockImplementation(async () => {
      wins += 1;
      return { count: wins === 1 ? 1 : 0 };
    });

    const results = await Promise.allSettled([
      service.expel('host_1', 'p1', 2),
      service.expel('host_1', 'p1', 2),
    ]);
    const ok = results.filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled');
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect(bad[0]!.reason).toMatchObject({ bizCode: 72015 });
    expect(ok[0]!.value).toEqual({ expelled: true });
    expect(prisma.party.update).toHaveBeenCalledTimes(1);
    expect(prisma.party.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { memberCount: { decrement: 1 }, femaleCount: { decrement: 1 } },
    });
    expect(notification.create).toHaveBeenCalledTimes(1);
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'u2',
      type: 'party_kick',
      title: '你已被移出攒局',
    }));
  });

  // ===== 详情隐私 =====

  it('detail：非成员仅能看到局长资料，其他成员信息隐藏（不泄露 uid/昵称/头像/资料卡）', async () => {
    const { service, prisma } = buildService();
    const base = partyRow();
    const party = partyRow({
      memberCount: 2,
      femaleCount: 1,
      members: [
        base.members[0],
        memberRow({
          id: 'm2',
          userId: 'u2',
          seatNo: 2,
          role: 'MEMBER',
          user: userRow({ id: 'u2', nickname: '李四', avatarUrl: 'https://example.com/b.png', gender: 'female' }),
        }),
      ],
    });
    prisma.party.findUnique.mockResolvedValue(party);

    const detail = await service.detail('outsider', 'p1');
    const hostSeat = detail.members[0]!;
    const memberSeat = detail.members[2]!;
    expect(hostSeat).toMatchObject({ hasSeat: true, userId: 'host_1', nickname: '局长', isHost: true });
    expect(hostSeat.card?.userId).toBe('host_1');
    expect(memberSeat).toMatchObject({
      hasSeat: true,
      userId: null,
      nickname: null,
      avatarUrl: null,
      avatarText: '聚',
      card: null,
    });
    expect(detail.flags.canJoin).toBe(true);
    expect(detail.flags.canChat).toBe(false);
    expect(detail.chatMode).toBe('NUM');
    expect(detail.chatForm).toBe('NUM');
  });

  it('detail：局内成员可见所有已入局成员资料卡', async () => {
    const { service, prisma } = buildService();
    const base = partyRow();
    const party = partyRow({
      memberCount: 2,
      femaleCount: 1,
      members: [
        base.members[0],
        memberRow({
          id: 'm2',
          userId: 'u2',
          seatNo: 2,
          role: 'MEMBER',
          user: userRow({ id: 'u2', nickname: '李四', gender: 'female' }),
        }),
      ],
    });
    prisma.party.findUnique.mockResolvedValue(party);
    const detail = await service.detail('u2', 'p1');
    const memberSeat = detail.members[2]!;
    expect(memberSeat).toMatchObject({ userId: 'u2', nickname: '李四', isMe: true });
    expect(memberSeat.card?.userId).toBe('u2');
    expect(detail.flags.canChat).toBe(true);
  });

  // ===== 公开讨论 =====

  it('createComment：校验 openid、通知局长、回复二级评论解析根评论', async () => {
    const { service, prisma, moderation, notification } = buildService();
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_u2', nickname: '李四', avatarUrl: null, gender: 'female' });
    prisma.party.findUnique.mockResolvedValue({ id: 'p1', hostId: 'host_1', content: '攒局' });
    prisma.partyComment.findFirst.mockResolvedValue({
      id: 'root_1',
      partyId: 'p1',
      userId: 'u3',
      content: '原评论',
      rootId: null,
      user: { id: 'u3', nickname: '王五' },
    });
    prisma.partyComment.create.mockResolvedValue({
      id: 'c_new',
      partyId: 'p1',
      userId: 'u2',
      content: '回复内容',
      image: null,
      rootId: 'root_1',
      replyNickname: '王五',
      replyContent: '原评论',
      deletedAt: null,
      createdAt: NOW,
      user: { id: 'u2', nickname: '李四', avatarUrl: null, gender: 'female' },
    });

    const vo = await service.createComment('u2', 'p1', { content: ' 回复内容 ', rootId: 'root_1', replyUserId: 'u3' });

    expect(moderation.checkText).toHaveBeenCalledWith('回复内容', 'openid_u2');
    expect(vo).toMatchObject({ id: 'c_new', rootId: 'root_1', replyNickname: '王五', isMine: true });
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'host_1',
      type: 'party_comment',
      targetId: 'p1',
      extraId: 'c_new',
    }));
  });

  it('内容安全：发布/修改的位置字段与评论 replyContent 落库前均 checkText（传 openid），违规 90002', async () => {
    const { service, prisma, moderation } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', openid: 'openid_u1', nickname: '张三', gender: 'male', avatarUrl: null });
    moderation.checkText.mockImplementation(async (text: string) => {
      if (text.includes('敏感')) throw { bizCode: 90002 };
    });

    // 发布：locationName / addressDetail 敏感词拦截
    await expectBiz(
      service.create('u1', { content: '正常内容', tagId: 1, locationName: '敏感地点' }),
      90002,
    );
    expect(moderation.checkText).toHaveBeenCalledWith('敏感地点', 'openid_u1');
    await expectBiz(
      service.create('u1', { content: '正常内容', tagId: 1, addressDetail: '敏感地址' }),
      90002,
    );
    expect(moderation.checkText).toHaveBeenCalledWith('敏感地址', 'openid_u1');
    expect(prisma.party.create).not.toHaveBeenCalled();

    // 修改：locationName 敏感词拦截
    const party = partyRow();
    prisma.party.findUnique.mockResolvedValue(party);
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_host' });
    await expectBiz(service.update('host_1', 'p1', { locationName: '敏感地点2' }), 90002);
    expect(moderation.checkText).toHaveBeenCalledWith('敏感地点2', 'openid_host');
    expect(prisma.party.update).not.toHaveBeenCalled();

    // 评论 replyContent 敏感词拦截
    prisma.party.findUnique.mockResolvedValue({ id: 'p1', hostId: 'host_1', content: '攒局' });
    prisma.user.findUnique.mockResolvedValueOnce({ openid: 'openid_u2', nickname: '李四', avatarUrl: null, gender: 'female' });
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'u4', nickname: '赵六' });
    prisma.partyComment.findFirst.mockResolvedValue({
      id: 'root_1',
      partyId: 'p1',
      userId: 'u3',
      content: '原评论',
      rootId: null,
      user: { id: 'u3', nickname: '王五' },
    });
    await expectBiz(
      service.createComment('u2', 'p1', {
        content: '正常回复',
        rootId: 'root_1',
        replyUserId: 'u4',
        replyContent: '敏感引用',
      }),
      90002,
    );
    expect(moderation.checkText).toHaveBeenCalledWith('敏感引用', 'openid_u2');
    expect(prisma.partyComment.create).not.toHaveBeenCalled();
  });

  it('createComment：内容与图片均为空 72012；图片走 checkImage；删除仅本人可删', async () => {
    const { service, prisma, moderation } = buildService();
    prisma.party.findUnique.mockResolvedValue({ id: 'p1', hostId: 'host_1', content: '攒局' });
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_u2', nickname: '李四', avatarUrl: null, gender: 'female' });
    await expectBiz(service.createComment('u2', 'p1', { content: '   ' }), 72012);

    prisma.partyComment.create.mockResolvedValue({
      id: 'c_img',
      partyId: 'p1',
      userId: 'u2',
      content: '',
      image: 'https://example.com/x.png',
      rootId: null,
      replyNickname: null,
      replyContent: null,
      deletedAt: null,
      createdAt: NOW,
      user: { id: 'u2', nickname: '李四', avatarUrl: null, gender: 'female' },
    });
    await service.createComment('u2', 'p1', { image: 'https://example.com/x.png' });
    expect(moderation.checkImage).toHaveBeenCalledWith('https://example.com/x.png');

    prisma.partyComment.findFirst.mockResolvedValue({ id: 'c1', userId: 'u2', deletedAt: null });
    await expectBiz(service.deleteComment('u3', 'p1', 'c1'), 72002);
    const del = await service.deleteComment('u2', 'p1', 'c1');
    expect(del.deleted).toBe(true);
    expect(prisma.partyComment.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { deletedAt: expect.any(Date), content: '', image: null },
    });
  });

  it('listComments：根评论挂二级回复、已删除内容清空（隐藏占位）', async () => {
    const { service, prisma } = buildService();
    prisma.party.findUnique.mockResolvedValue({ id: 'p1', hostId: 'host_1' });
    prisma.partyComment.findMany.mockResolvedValue([
      {
        id: 'root_1',
        partyId: 'p1',
        userId: 'u2',
        content: '',
        image: null,
        rootId: null,
        replyNickname: null,
        replyContent: null,
        deletedAt: NOW,
        createdAt: NOW,
        user: { id: 'u2', nickname: '李四', avatarUrl: null, gender: 'female' },
      },
      {
        id: 'reply_1',
        partyId: 'p1',
        userId: 'u3',
        content: '回复',
        image: null,
        rootId: 'root_1',
        replyNickname: '李四',
        replyContent: null,
        deletedAt: null,
        createdAt: NOW,
        user: { id: 'u3', nickname: '王五', avatarUrl: null, gender: 'male' },
      },
    ]);

    const roots = await service.listComments('u3', 'p1');
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ id: 'root_1', deleted: true, content: '', image: null });
    expect(roots[0]!.replies).toHaveLength(1);
    expect(roots[0]!.replies[0]).toMatchObject({ id: 'reply_1', content: '回复', isMine: true });
  });

  // ===== 局内私聊 =====

  it('sendChat：复用 ChatService 群消息并给其他成员写 party_chat 通知；非成员 72007', async () => {
    const { service, prisma, chat, notification } = buildService();
    const base = partyRow();
    const party = partyRow({
      memberCount: 2,
      femaleCount: 1,
      members: [
        base.members[0],
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, user: userRow({ id: 'u2', nickname: '李四', gender: 'female' }) }),
      ],
    });
    prisma.party.findUnique.mockResolvedValue(party);
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', openid: 'openid_u2', nickname: '李四', avatarUrl: null });
    chat.sendGroupMessage.mockResolvedValue({
      id: 'msg_1',
      fromId: 'u2',
      toId: null,
      content: '大家好',
      type: 'text',
      createdAt: NOW.toISOString(),
    });

    const vo = await service.sendChat('u2', 'p1', { content: ' 大家好 ' });

    expect(chat.sendGroupMessage).toHaveBeenCalledWith('u2', 'party-p1', '大家好', 'text', 'openid_u2');
    expect(vo).toMatchObject({ id: 'msg_1', content: '大家好', isMine: true, seatText: '03' });
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'host_1',
      type: 'party_chat',
      targetId: 'p1',
      extraId: 'msg_1',
    }));
    expect(notification.create).not.toHaveBeenCalledWith(expect.objectContaining({ userId: 'u2' }));

    prisma.party.findUnique.mockResolvedValue(partyRow());
    await expectBiz(service.sendChat('u2', 'p1', { content: 'hi' }), 72007);

    prisma.party.findUnique.mockResolvedValue(partyRow({ state: 'DISBANDED' }));
    await expectBiz(service.sendChat('host_1', 'p1', { content: 'hi' }), 72003);
  });

  it('listChat：成员可分页拉取并映射昵称/席位/是否本人', async () => {
    const { service, prisma, chat } = buildService();
    const base = partyRow();
    const party = partyRow({
      members: [
        base.members[0],
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, user: userRow({ id: 'u2', nickname: '李四', gender: 'female' }) }),
      ],
    });
    prisma.party.findUnique.mockResolvedValue(party);
    chat.listGroupMessages.mockResolvedValue({
      list: [
        { id: 'm1', fromId: 'host_1', toId: null, content: 'hi', type: 'text', createdAt: NOW.toISOString() },
        { id: 'm2', fromId: 'u2', toId: null, content: 'yo', type: 'text', createdAt: NOW.toISOString() },
        { id: 'm3', fromId: 'u9', toId: null, content: 'bye', type: 'text', createdAt: NOW.toISOString() },
      ],
      nextCursor: 'cur',
      hasMore: true,
    });
    prisma.user.findMany.mockResolvedValue([
      { id: 'host_1', nickname: '局长', avatarUrl: null },
      { id: 'u2', nickname: '李四', avatarUrl: null },
    ]);

    const res = await service.listChat('u2', 'p1');
    expect(chat.listGroupMessages).toHaveBeenCalledWith('party-p1', undefined, 50);
    expect(res.nextCursor).toBe('cur');
    expect(res.list[0]).toMatchObject({ nickname: '局长', seatText: '局长', isMine: false, isHost: true });
    expect(res.list[1]).toMatchObject({ nickname: '李四', seatText: '03', isMine: true });
    expect(res.list[2]).toMatchObject({ nickname: '已退局成员', seatText: '已退' });
  });

  // ===== 攒局消息 / 列表 =====

  it('listMessages：按 party_ 通知按局聚合未读数；用户级提示方式优先；全部已读', async () => {
    const { service, prisma } = buildService();
    const t1 = new Date('2026-12-25T09:00:00Z');
    const t2 = new Date('2026-12-25T09:05:00Z');
    prisma.notification.findMany.mockResolvedValue([
      { targetId: 'p1', read: false, title: 'A', content: 'x', createdAt: t2 },
      { targetId: 'p1', read: true, title: 'B', content: 'y', createdAt: t1 },
      { targetId: 'p2', read: false, title: 'C', content: 'z', createdAt: t1 },
    ]);
    // 用户级 DOT 优先，不再按旧 Party.chatMode 查询/展示；仅查询缩略图
    prisma.user.findUnique.mockResolvedValue({ partyChatsForm: 'DOT' });
    prisma.party.findMany.mockResolvedValue([
      { id: 'p1', images: ['https://cdn.example.com/p1.jpg'] },
      { id: 'p2', images: [] },
    ]);
    const res = await service.listMessages('u1');
    expect(prisma.party.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['p1', 'p2'] } },
      select: { id: true, images: true },
    });
    expect(res.chatForm).toBe('DOT');
    expect(res.list).toHaveLength(2);
    expect(res.list[0]).toMatchObject({
      partyId: 'p1',
      chatMode: 'DOT',
      unreadCount: 1,
      totalCount: 2,
      lastTitle: 'A',
      thumbUrl: 'https://cdn.example.com/p1.jpg',
    });
    expect(res.list[1]).toMatchObject({ partyId: 'p2', thumbUrl: null });
    expect(res.list[1]).toMatchObject({ partyId: 'p2', chatMode: 'DOT', unreadCount: 1, totalCount: 1 });

    // 用户级 NONE：列表项同步为 NONE；缺省回落 NUM
    prisma.user.findUnique.mockResolvedValue({ partyChatsForm: 'NONE' });
    const resNone = await service.listMessages('u1');
    expect(resNone.chatForm).toBe('NONE');
    expect(resNone.list[0]).toMatchObject({ chatMode: 'NONE' });
    prisma.user.findUnique.mockResolvedValue(null);
    const resDefault = await service.listMessages('u1');
    expect(resDefault.chatForm).toBe('NUM');
    expect(resDefault.list[0]).toMatchObject({ chatMode: 'NUM' });

    prisma.notification.updateMany.mockResolvedValue({ count: 2 });
    const read = await service.readAllMessages('u1');
    expect(read.updated).toBe(2);
    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', type: { startsWith: 'party_' }, read: false },
      data: { read: true },
    });
  });

  it('list：返回进度色块/局长信息，并支持有空位与性别过滤', async () => {
    const { service, prisma } = buildService();
    const open = partyRow({
      memberCount: 2,
      maleCount: 1,
      femaleCount: 1,
      members: [
        memberRow(),
        memberRow({ id: 'm2', userId: 'u2', seatNo: 2, user: userRow({ id: 'u2', gender: 'female' }) }),
      ],
    });
    const fullMale = partyRow({
      id: 'p2',
      total: 2,
      male: 1,
      female: 1,
      memberCount: 2,
      maleCount: 1,
      femaleCount: 1,
      members: [
        memberRow(),
        memberRow({ id: 'm3', userId: 'u3', seatNo: 1, user: userRow({ id: 'u3', gender: 'female' }) }),
      ],
    });
    prisma.party.findMany.mockResolvedValue([open, fullMale]);

    const res = await service.list('u1', { free: '1', gender: 1 });
    expect(res.list).toHaveLength(1);
    expect(res.list[0]).toMatchObject({
      id: 'p1',
      tagName: '拼车',
      hostNickname: '局长',
      memberCount: 2,
      missingTotal: 2,
      missingMale: 1,
      missingFemale: 1,
      chatMode: 'NUM',
    });
    // seat0 男(局长) + 男空位(1) + 女已满(1) + 女空位(1)
    expect(res.list[0]!.progress).toEqual([0, 2, 1, 3]);
    expect(prisma.party.findMany.mock.calls[0][0].where).toMatchObject({
      communityId: 'cm_default',
      state: 'OPEN',
    });
  });

  it('report：创建 ModerationRecord（host 发布者 scope + 归属圈 communityId）；getMeta 返回标签与默认配置', async () => {
    const { service, prisma, publication } = buildService();
    prisma.party.findUnique.mockResolvedValue({ id: 'p1', hostId: 'host_1', communityId: 'cm_default' });
    await service.report('u1', 'p1', '广告引流');
    expect(publication.resolveForUser).toHaveBeenCalledWith('host_1');
    expect(prisma.moderationRecord.create).toHaveBeenCalledWith({
      data: {
        targetType: 'party',
        targetId: 'p1',
        targetPublisherScope: 'COMMUNITY',
        targetCommunityId: 'cm_default',
        reason: '广告引流',
        reporterId: 'u1',
      },
    });

    publication.resolveForUser.mockResolvedValue('PLATFORM');
    prisma.party.findUnique.mockResolvedValue({ id: 'p2', hostId: 'host_platform', communityId: 'cm_default' });
    await service.report('u1', 'p2');
    expect(prisma.moderationRecord.create).toHaveBeenLastCalledWith({
      data: {
        targetType: 'party',
        targetId: 'p2',
        targetPublisherScope: 'PLATFORM',
        targetCommunityId: 'cm_default',
        reason: '用户举报',
        reporterId: 'u1',
      },
    });

    const meta = await service.getMeta();
    expect(meta.tags.length).toBeGreaterThanOrEqual(4);
    expect(meta.config).toEqual({
      publishCost: 10,
      extraCost: 20,
      refreshCost: 50,
      earlyLeaveCost: 100,
      leaveFreeHours: 24,
    });
  });

  it('P13 举报原因内容安全：report 落库前 checkText（传举报人 openid），敏感原因 90002 不落库', async () => {
    const { service, prisma, moderation } = buildService();
    prisma.party.findUnique.mockResolvedValue({ id: 'p1', hostId: 'host_1', communityId: 'cm_default' });
    prisma.user.findUnique.mockResolvedValue({ openid: 'openid_reporter' });

    await service.report('u9', 'p1', '  广告引流  ');
    expect(moderation.checkText).toHaveBeenCalledWith('广告引流', 'openid_reporter');
    expect(prisma.moderationRecord.create).toHaveBeenLastCalledWith({
      data: {
        targetType: 'party',
        targetId: 'p1',
        targetPublisherScope: 'COMMUNITY',
        targetCommunityId: 'cm_default',
        reason: '广告引流',
        reporterId: 'u9',
      },
    });

    prisma.moderationRecord.create.mockClear();
    moderation.checkText.mockRejectedValueOnce({ bizCode: 90002 });
    await expectBiz(service.report('u9', 'p1', '敏感自定义原因'), 90002);
    expect(prisma.moderationRecord.create).not.toHaveBeenCalled();
  });
});
