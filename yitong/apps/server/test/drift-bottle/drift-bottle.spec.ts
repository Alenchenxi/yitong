import { HttpStatus } from '@nestjs/common';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { DriftBottleService } from '../../src/modules/drift-bottle/drift-bottle.service';

// P23-04 漂流瓶单测：覆盖匿名红线（瓶表仅 anonId）、内容安全传 openid、每日/内容限制、
// 捞瓶排除（自己/已捞/拉黑/举报作者）、扔回/收下/举报状态机、越权访问、瓶聊仅匹配双方、匹配池筛选与通知。

type AnyFn = jest.Mock;

interface PrismaMock {
  anonymousProfile: { findUnique: AnyFn; findMany: AnyFn };
  user: { findUnique: AnyFn; findMany: AnyFn };
  anonBlock: { findFirst: AnyFn; findMany: AnyFn };
  userBlock: { findMany: AnyFn };
  moderationRecord: { findMany: AnyFn; create: AnyFn };
  driftBottle: {
    count: AnyFn;
    findUnique: AnyFn;
    findMany: AnyFn;
    create: AnyFn;
    update: AnyFn;
    updateMany: AnyFn;
  };
  driftBottlePick: {
    count: AnyFn;
    findMany: AnyFn;
    findUnique: AnyFn;
    findFirst: AnyFn;
    create: AnyFn;
    update: AnyFn;
    updateMany: AnyFn;
  };
  bottleMatchPool: { findUnique: AnyFn; findMany: AnyFn; upsert: AnyFn };
  chatMatch: { findFirst: AnyFn; upsert: AnyFn };
  chatSession: { findMany: AnyFn };
  chatMessage: { count: AnyFn };
}

interface Mocks {
  prisma: PrismaMock;
  moderation: { checkText: AnyFn; checkImage: AnyFn };
  chat: { sendMessage: AnyFn; listMessages: AnyFn; markRead: AnyFn };
  im: { getImCredential: AnyFn };
  notification: { create: AnyFn };
}

function profileRow(anonId = 'anon_a', userId = 'user_a', nickname = '夜行人') {
  return {
    anonId,
    userId,
    nickname,
    avatar: null,
    personalityTags: ['慢热'],
    interestTags: ['电影'],
    moodState: '开心',
  };
}

function bottleRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bottle_1',
    anonId: 'anon_b',
    channel: 1,
    content: '把今天的晚霞装进瓶子里',
    imageUrl: null,
    status: 'ACTIVE',
    deletedAt: null,
    createdAt: new Date('2026-12-26T04:00:00.000Z'),
    updatedAt: new Date('2026-12-26T04:00:00.000Z'),
    ...overrides,
  };
}

function pickRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pick_1',
    bottleId: 'bottle_1',
    pickerAnonId: 'anon_a',
    action: 'PICKED',
    createdAt: new Date('2026-12-26T04:10:00.000Z'),
    updatedAt: new Date('2026-12-26T04:10:00.000Z'),
    ...overrides,
  };
}

function createMocks(): { service: DriftBottleService; mocks: Mocks } {
  const prisma: PrismaMock = {
    anonymousProfile: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    user: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    anonBlock: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    userBlock: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    moderationRecord: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'mod_1' }),
    },
    driftBottle: {
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    driftBottlePick: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(pickRow()),
      update: jest.fn().mockResolvedValue(pickRow()),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    bottleMatchPool: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn(),
    },
    chatMatch: {
      findFirst: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    chatSession: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    chatMessage: {
      count: jest.fn().mockResolvedValue(0),
    },
  };
  const moderation = {
    checkText: jest.fn().mockResolvedValue(undefined),
    checkImage: jest.fn().mockResolvedValue(undefined),
  };
  const chat = {
    sendMessage: jest.fn().mockResolvedValue({ id: 'msg_1', fromId: 'anon_a', toId: 'anon_b', content: 'hi', type: 'text' }),
    listMessages: jest.fn().mockResolvedValue({ list: [], nextCursor: null, hasMore: false, peerReadAt: null }),
    markRead: jest.fn().mockResolvedValue({ readAt: '2026-12-26T04:20:00.000Z' }),
  };
  const im = {
    getImCredential: jest.fn().mockResolvedValue({
      loginUserId: 'anon_a',
      loginToken: 'ws-token',
      wsUrl: 'ws://example.test',
    }),
  };
  const notification = { create: jest.fn().mockResolvedValue({ id: 'n1' }) };
  const service = new DriftBottleService(
    prisma as never,
    moderation as never,
    chat as never,
    im as never,
    notification as never,
  );
  return { service, mocks: { prisma, moderation, chat, im, notification } };
}

async function expectBizError(
  action: () => Promise<unknown>,
  code: number,
  label: string,
  status?: number,
): Promise<void> {
  let caught: unknown;
  try {
    await action();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(BizException);
  expect((caught as BizException).bizCode).toBe(code);
  if (status !== undefined) {
    expect((caught as BizException).getStatus()).toBe(status);
  }
  expect(label.length).toBeGreaterThan(0);
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('P23-04 漂流瓶：扔瓶子', () => {
  it('checkText/checkImage 必须传真实 openid 解析值；返回体不含真实身份', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'));
    mocks.prisma.user.findUnique!.mockResolvedValueOnce({ openid: 'openid_secret', nickname: '真实姓名' });
    const created = bottleRow({ id: 'b_new', anonId: 'anon_a', imageUrl: 'https://cdn.example.com/a.jpg' });
    mocks.prisma.driftBottle.create!.mockResolvedValueOnce(created);

    const res = await service.createBottle('anon_a', {
      content: '  校园的秋天  ',
      channel: 1,
      imageUrl: 'https://cdn.example.com/a.jpg',
    });

    expect(mocks.moderation.checkText).toHaveBeenCalledWith('校园的秋天', 'openid_secret');
    expect(mocks.moderation.checkImage).toHaveBeenCalledWith('https://cdn.example.com/a.jpg');
    expect(mocks.prisma.driftBottle.create).toHaveBeenCalledWith({
      data: {
        anonId: 'anon_a',
        channel: 1,
        content: '校园的秋天',
        imageUrl: 'https://cdn.example.com/a.jpg',
      },
    });
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain('user_a');
    expect(serialized).not.toContain('openid_secret');
    expect(serialized).not.toContain('真实姓名');
    expect(res.id).toBe('b_new');
  });

  it('内容安全命中 90002 时抛错且不落库', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValueOnce(profileRow());
    mocks.prisma.user.findUnique!.mockResolvedValueOnce({ openid: 'openid_a' });
    mocks.moderation.checkText.mockRejectedValueOnce(new BizException(90002, '违规', HttpStatus.BAD_REQUEST));

    await expectBizError(
      () => service.createBottle('anon_a', { content: 'bad', channel: 1 }),
      90002,
      '内容安全命中',
    );
    expect(mocks.prisma.driftBottle.create).not.toHaveBeenCalled();
  });

  it('每日次数达到上限抛 30019，且不再调用内容安全', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValueOnce(profileRow());
    mocks.prisma.driftBottle.count!.mockResolvedValueOnce(10);

    await expectBizError(
      () => service.createBottle('anon_a', { content: 'hello', channel: 1 }),
      30019,
      '每日上限',
    );
    expect(mocks.moderation.checkText).not.toHaveBeenCalled();
  });

  it('非法频道与非法图片地址拒绝', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValue(profileRow());
    await expectBizError(
      () => service.createBottle('anon_a', { content: 'hello', channel: 9 as never }),
      30004,
      '非法频道',
    );
    await expectBizError(
      () => service.createBottle('anon_a', { content: 'hello', channel: 1, imageUrl: 'file://etc/passwd' }),
      30004,
      '非法图片地址',
    );
  });
});

describe('P23-04 漂流瓶：捞瓶子', () => {
  it('排除自己/已捞/拉黑/我举报过的作者，并记录捞瓶', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a'))
      // buildCard(chosen.anonId)
      .mockResolvedValueOnce(profileRow('anon_c', 'user_c', '拾星人'));
    // P26 捞瓶前置门槛：已扔过至少一个瓶子
    mocks.prisma.driftBottle.count!.mockResolvedValueOnce(1);
    mocks.prisma.anonBlock.findMany!.mockResolvedValueOnce([
      { blockerAnonId: 'anon_a', blockedAnonId: 'anon_b' },
    ]);
    mocks.prisma.moderationRecord.findMany!.mockResolvedValueOnce([{ targetId: 'b_report' }]);
    mocks.prisma.driftBottle.findMany!
      // 举报过的瓶子 → 作者 anon_r
      .mockResolvedValueOnce([{ anonId: 'anon_r' }])
      // 候选瓶子
      .mockResolvedValueOnce([bottleRow({ id: 'b_ok', anonId: 'anon_c' })]);
    mocks.prisma.driftBottlePick.findMany!.mockResolvedValueOnce([{ bottleId: 'b_old' }]);
    mocks.prisma.user.findUnique!.mockResolvedValueOnce({
      gender: 'female',
      school: '温州大学',
      mbti: 'INFP',
      tags: ['电影'],
    });

    const res = await service.pickBottle('anon_a', {});

    const findArgs = mocks.prisma.driftBottle.findMany!.mock.calls[1]![0] as {
      where: { anonId: { notIn: string[] }; id: { notIn: string[] }; status: string };
    };
    expect(findArgs.where.status).toBe('ACTIVE');
    expect(findArgs.where.anonId.notIn).toEqual(
      expect.arrayContaining(['anon_a', 'anon_b', 'anon_r']),
    );
    expect(findArgs.where.id.notIn).toEqual(['b_old']);
    expect(mocks.prisma.driftBottlePick.create).toHaveBeenCalledWith({
      data: { bottleId: 'b_ok', pickerAnonId: 'anon_a', action: 'PICKED' },
    });
    expect(res.bottle.id).toBe('b_ok');
    expect(res.author?.anonId).toBe('anon_c');
    expect(JSON.stringify(res)).not.toContain('user_c');
    expect(JSON.stringify(res)).not.toContain('user_a');
  });

  it('P26 捞瓶前置门槛：从未扔过瓶子抛 30035 且不捞瓶', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValue(profileRow());
    mocks.prisma.driftBottle.count!.mockResolvedValueOnce(0);
    await expectBizError(() => service.pickBottle('anon_a', {}), 30035, '未扔过瓶子', 403);
    expect(mocks.prisma.driftBottle.findMany).not.toHaveBeenCalled();
    expect(mocks.prisma.driftBottlePick.create).not.toHaveBeenCalled();
  });

  it('无可用瓶子抛 30002；每日捞瓶上限抛 30019', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValue(profileRow());
    mocks.prisma.driftBottle.count!.mockResolvedValueOnce(1);
    mocks.prisma.driftBottle.findMany!.mockResolvedValueOnce([]);
    await expectBizError(() => service.pickBottle('anon_a', {}), 30002, '无瓶子');

    mocks.prisma.driftBottle.count!.mockResolvedValueOnce(1);
    mocks.prisma.driftBottlePick.count!.mockResolvedValueOnce(30);
    await expectBizError(() => service.pickBottle('anon_a', {}), 30019, '每日捞瓶上限');
  });

  it('湖频道只匹配同校作者', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a'))
      .mockResolvedValueOnce(profileRow('anon_d', 'user_d', '同校人'));
    mocks.prisma.driftBottle.count!.mockResolvedValueOnce(1);
    mocks.prisma.driftBottle.findMany!.mockResolvedValueOnce([
      bottleRow({ id: 'b_same', anonId: 'anon_d', channel: 3 }),
      bottleRow({ id: 'b_other', anonId: 'anon_e', channel: 3 }),
    ]);
    mocks.prisma.user.findUnique!
      .mockResolvedValueOnce({ school: '温州大学', activeCommunityId: 'comm_1' })
      // buildCard for chosen author
      .mockResolvedValueOnce({ gender: 'male', school: '温州大学', mbti: 'INFP', tags: [] });
    mocks.prisma.anonymousProfile.findMany!.mockResolvedValueOnce([
      { anonId: 'anon_d', userId: 'user_d' },
      { anonId: 'anon_e', userId: 'user_e' },
    ]);
    mocks.prisma.user.findMany!.mockResolvedValueOnce([
      { id: 'user_d', school: '温州大学', activeCommunityId: 'comm_2' },
      { id: 'user_e', school: '别的大学', activeCommunityId: 'comm_1' },
    ]);

    const res = await service.pickBottle('anon_a', { channel: 3 });
    expect(res.bottle.id).toBe('b_same');
    expect(mocks.prisma.driftBottlePick.create).toHaveBeenCalledWith({
      data: { bottleId: 'b_same', pickerAnonId: 'anon_a', action: 'PICKED' },
    });
  });
});

describe('P23-04 漂流瓶：详情/可见性/删除', () => {
  it('非主人且无捞瓶记录不可见（30018）；被下架瓶子非主人不可见', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow());
    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(null);
    await expectBizError(() => service.getBottle('anon_x', 'bottle_1'), 30018, '无捞瓶记录不可见');

    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ status: 'TAKEDOWN' }));
    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(pickRow());
    await expectBizError(() => service.getBottle('anon_a', 'bottle_1'), 30018, '下架不可见');
  });

  it('主人可看详情与 keptCount；删除仅主人可操作', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ anonId: 'anon_a' }));
    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(null);
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValueOnce(profileRow('anon_a', 'user_a'));
    mocks.prisma.user.findUnique!.mockResolvedValueOnce({ gender: 'male', school: '温大', mbti: 'INTP', tags: [] });
    mocks.prisma.driftBottlePick.count!.mockResolvedValueOnce(2);

    const detail = await service.getBottle('anon_a', 'bottle_1');
    expect(detail.isOwner).toBe(true);
    expect(detail.keptCount).toBe(2);

    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ anonId: 'anon_b' }));
    await expectBizError(() => service.deleteBottle('anon_a', 'bottle_1'), 30018, '删除越权');
    expect(mocks.prisma.driftBottle.update).not.toHaveBeenCalled();
  });
});

describe('P23-04 漂流瓶：扔回/收下/举报', () => {
  it('扔回：PICKED → RETURNED；已收下不能再扔回', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(pickRow({ action: 'PICKED' }));
    const res = await service.returnBottle('anon_a', 'bottle_1');
    expect(res.action).toBe('RETURNED');
    expect(mocks.prisma.driftBottlePick.update).toHaveBeenCalledWith({
      where: { id: 'pick_1' },
      data: { action: 'RETURNED' },
    });

    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(pickRow({ action: 'KEPT' }));
    await expectBizError(() => service.returnBottle('anon_a', 'bottle_1'), 30004, '已收下不能扔回');
  });

  it('收下：建 DIRECT 匹配 + 匿名通知主人（不落真实 uid），幂等不重复通知', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'))
      .mockResolvedValueOnce({ userId: 'owner_user' });
    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ anonId: 'anon_b' }));
    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(pickRow({ action: 'PICKED' }));

    const res = await service.keepBottle('anon_a', 'bottle_1');
    expect(mocks.prisma.driftBottlePick.update).toHaveBeenCalledWith({
      where: { id: 'pick_1' },
      data: { action: 'KEPT' },
    });
    expect(mocks.prisma.chatMatch.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { directKey: 'anon_a:anon_b' },
        create: expect.objectContaining({ kind: 'DIRECT', status: 'ACTIVE' }),
      }),
    );
    expect(mocks.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'owner_user',
        type: 'bottle_received',
        actorAnonymous: true,
        actorNickname: '夜行人',
      }),
    );
    const notifyArg = mocks.notification.create.mock.calls[0]![0] as Record<string, unknown>;
    expect(JSON.stringify(notifyArg)).not.toContain('user_a');
    expect(res.peerAnonId).toBe('anon_b');
    expect(JSON.stringify(res)).not.toContain('user_a');
    expect(JSON.stringify(res)).not.toContain('owner_user');

    // 幂等：再次收下不重复通知
    mocks.notification.create.mockClear();
    mocks.prisma.anonymousProfile.findUnique.mockReset();
    mocks.prisma.anonymousProfile.findUnique.mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'));
    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ anonId: 'anon_b' }));
    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(pickRow({ action: 'KEPT' }));
    await service.keepBottle('anon_a', 'bottle_1');
    expect(mocks.notification.create).not.toHaveBeenCalled();
  });

  it('收下：自己的瓶子/已扔回/被屏蔽/未捞起均拒绝', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValue(profileRow('anon_a', 'user_a'));

    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ anonId: 'anon_a' }));
    await expectBizError(() => service.keepBottle('anon_a', 'bottle_1'), 30004, '不能收下自己的瓶子');

    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ anonId: 'anon_b' }));
    mocks.prisma.anonBlock.findFirst!.mockResolvedValueOnce({ id: 'blk_1' });
    await expectBizError(() => service.keepBottle('anon_a', 'bottle_1'), 30005, '屏蔽隔离', 403);

    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ anonId: 'anon_b' }));
    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(null);
    await expectBizError(() => service.keepBottle('anon_a', 'bottle_1'), 30018, '未捞起');

    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce(bottleRow({ anonId: 'anon_b' }));
    mocks.prisma.driftBottlePick.findUnique!.mockResolvedValueOnce(pickRow({ action: 'RETURNED' }));
    await expectBizError(() => service.keepBottle('anon_a', 'bottle_1'), 30004, '已扔回不能收下');
  });

  it('举报：匿名红线（reporterId=anonId，0 真实 uid）、理由过 checkText(openid)、标记 REPORTED', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValueOnce(profileRow('anon_a', 'user_a'));
    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce({
      id: 'bottle_1',
      anonId: 'anon_b',
      status: 'ACTIVE',
      deletedAt: null,
    });
    mocks.prisma.user.findUnique!.mockResolvedValueOnce({ openid: 'openid_a' });

    const res = await service.reportBottle('anon_a', 'bottle_1', '垃圾广告');
    expect(res.reported).toBe(true);
    expect(mocks.moderation.checkText).toHaveBeenCalledWith('垃圾广告', 'openid_a');
    const createArg = mocks.prisma.moderationRecord.create!.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(createArg.data).toEqual(
      expect.objectContaining({
        targetType: 'drift-bottle',
        targetId: 'bottle_1',
        reporterId: 'anon_a',
        targetPublisherScope: 'PLATFORM',
      }),
    );
    expect(createArg.data.userId).toBeUndefined();
    expect(JSON.stringify(createArg.data)).not.toContain('user_a');
    expect(mocks.prisma.driftBottlePick.updateMany).toHaveBeenCalledWith({
      where: { bottleId: 'bottle_1', pickerAnonId: 'anon_a', action: 'PICKED' },
      data: { action: 'REPORTED' },
    });
  });

  it('不能举报自己的瓶子', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValueOnce(profileRow('anon_a', 'user_a'));
    mocks.prisma.driftBottle.findUnique!.mockResolvedValueOnce({
      id: 'bottle_1',
      anonId: 'anon_a',
      status: 'ACTIVE',
      deletedAt: null,
    });
    await expectBizError(() => service.reportBottle('anon_a', 'bottle_1'), 30004, '不能举报自己');
  });
});

describe('P23-04 漂流瓶：会话列表与瓶聊权限', () => {
  it('会话列表聚合未读并隐藏拉黑对象，返回体不含真实 uid', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.driftBottlePick.findMany!.mockResolvedValueOnce([
      {
        ...pickRow({ action: 'KEPT', pickerAnonId: 'anon_a' }),
        bottle: { id: 'bottle_1', anonId: 'anon_b', content: 'hello', imageUrl: null, status: 'ACTIVE' },
      },
      {
        ...pickRow({ id: 'pick_2', action: 'KEPT', pickerAnonId: 'anon_c' }),
        bottle: { id: 'bottle_2', anonId: 'anon_a', content: 'mine', imageUrl: null, status: 'ACTIVE' },
      },
    ]);
    mocks.prisma.anonymousProfile.findMany!.mockResolvedValueOnce([
      { anonId: 'anon_b', nickname: '深海', avatar: null },
      { anonId: 'anon_c', nickname: '被拉黑', avatar: null },
    ]);
    mocks.prisma.chatSession.findMany!.mockResolvedValueOnce([
      { peerId: 'anon_b', lastMessage: '你好', lastAt: new Date('2026-12-26T05:00:00.000Z'), unreadCount: 3 },
      { peerId: 'anon_c', lastMessage: 'x', lastAt: new Date('2026-12-26T05:00:00.000Z'), unreadCount: 1 },
    ]);
    mocks.prisma.anonBlock.findMany!.mockResolvedValueOnce([
      { blockerAnonId: 'anon_a', blockedAnonId: 'anon_c' },
    ]);

    const res = await service.listConversations('anon_a');
    expect(res.unreadTotal).toBe(3);
    expect(res.list).toHaveLength(1);
    expect(res.list[0]).toEqual(
      expect.objectContaining({ peerAnonId: 'anon_b', unreadCount: 3, lastMessage: '你好' }),
    );
    expect(JSON.stringify(res)).not.toContain('userId');
  });

  it('瓶聊：未解锁禁止发送/查看；解锁后首次消息通知对方；第二次不再通知', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'))
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'))
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'))
      .mockResolvedValueOnce({ userId: 'peer_user' });
    mocks.prisma.driftBottlePick.findFirst!.mockResolvedValueOnce(null);
    mocks.prisma.chatMatch.findFirst!.mockResolvedValueOnce(null);

    await expectBizError(
      () => service.sendBottleMessage('anon_a', 'anon_b', '你好', 'text'),
      30003,
      '未解锁发送',
      403,
    );
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();

    await expectBizError(
      () => service.listBottleMessages('anon_a', 'anon_b'),
      30003,
      '未解锁查看',
      403,
    );

    // 解锁（KEPT 记录）
    mocks.prisma.driftBottlePick.findFirst!.mockResolvedValueOnce({ id: 'pick_1' });
    mocks.prisma.chatMessage.count!.mockResolvedValueOnce(0);
    await service.sendBottleMessage('anon_a', 'anon_b', '你好', 'text');
    expect(mocks.chat.sendMessage).toHaveBeenCalledWith('anon_a', 'anon_b', '你好', 'text');
    expect(mocks.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'peer_user', type: 'bottle_message', actorAnonymous: true }),
    );

    // 非首次消息不再通知
    mocks.notification.create.mockClear();
    mocks.prisma.anonymousProfile.findUnique.mockReset();
    mocks.prisma.anonymousProfile.findUnique.mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'));
    mocks.prisma.driftBottlePick.findFirst!.mockResolvedValueOnce({ id: 'pick_1' });
    mocks.prisma.chatMessage.count!.mockResolvedValueOnce(2);
    await service.sendBottleMessage('anon_a', 'anon_b', '在吗', 'text');
    await flush();
    expect(mocks.notification.create).not.toHaveBeenCalled();
  });

  it('瓶聊：屏蔽后禁止发送', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValueOnce(profileRow('anon_a', 'user_a'));
    mocks.prisma.anonBlock.findFirst!.mockResolvedValueOnce({ id: 'blk_1' });
    await expectBizError(
      () => service.sendBottleMessage('anon_a', 'anon_b', '你好', 'text'),
      30005,
      '屏蔽禁止',
      403,
    );
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
  });
});

describe('P23-04 匹配池与匿名片卡', () => {
  it('匿名片卡不泄露真实 uid/openid/真实昵称', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique
      .mockResolvedValueOnce(profileRow('anon_a', 'user_secret', '夜行人'))
      .mockResolvedValueOnce(profileRow('anon_a', 'user_secret', '夜行人'));
    mocks.prisma.user.findUnique!.mockResolvedValueOnce({
      id: 'user_secret',
      openid: 'openid_secret',
      nickname: '真实姓名',
      gender: 'female',
      school: '温州大学',
      mbti: 'INFP',
      tags: ['摄影'],
    });
    mocks.prisma.bottleMatchPool.findUnique!.mockResolvedValueOnce({ isInPool: true });
    mocks.prisma.driftBottle.count!.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    mocks.prisma.driftBottlePick.count!.mockResolvedValueOnce(2);

    const res = await service.getMyCard('anon_a');
    expect(res.hasThrown).toBe(true);
    expect(res.card).toEqual(
      expect.objectContaining({
        anonId: 'anon_a',
        nickname: '夜行人',
        gender: 'female',
        school: '温州大学',
        mbti: 'INFP',
      }),
    );
    expect(res.isInPool).toBe(true);
    expect(res.limits.throwRemaining).toBe(9);
    expect(res.limits.pickRemaining).toBe(28);
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain('user_secret');
    expect(serialized).not.toContain('openid_secret');
    expect(serialized).not.toContain('真实姓名');
  });

  it('开启匹配池只落 anonId + 资料卡快照（无 userId）', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'));
    mocks.prisma.user.findUnique!.mockResolvedValueOnce({
      gender: 'male',
      school: '温州大学',
      mbti: 'INTP',
      tags: ['电影'],
    });
    mocks.prisma.bottleMatchPool.upsert!.mockResolvedValueOnce({ isInPool: true });

    const res = await service.setMatchPool('anon_a', true);
    expect(res.isInPool).toBe(true);
    const upsertArg = mocks.prisma.bottleMatchPool.upsert!.mock.calls[0]![0] as {
      where: Record<string, unknown>;
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    };
    expect(upsertArg.where).toEqual({ anonId: 'anon_a' });
    expect(upsertArg.create).toEqual(
      expect.objectContaining({ anonId: 'anon_a', isInPool: true, gender: 'male', school: '温州大学', mbti: 'INTP' }),
    );
    expect(upsertArg.create.userId).toBeUndefined();
    expect(upsertArg.update.userId).toBeUndefined();
  });

  it('同步匹配：未开启匹配池拒绝；按筛选条件查询；命中返回卡片与标签分数', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'))
      // 第二次：assertProfile + buildCard(my) + buildCard(chosen)
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'))
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'))
      .mockResolvedValueOnce(profileRow('anon_c', 'user_c', '拾星人'));
    mocks.prisma.bottleMatchPool.findUnique!.mockResolvedValueOnce(null);
    await expectBizError(
      () => service.matchPool('anon_a', {}),
      30004,
      '未开启匹配池',
    );

    mocks.prisma.bottleMatchPool.findUnique!.mockResolvedValueOnce({ anonId: 'anon_a', isInPool: true });
    mocks.prisma.user.findUnique
      .mockResolvedValueOnce({ gender: 'male', school: '温大', mbti: 'INFP', tags: ['电影', '跑步'] })
      .mockResolvedValueOnce({ gender: 'female', school: '温大', mbti: 'ENFP', tags: ['电影', '音乐'] });
    mocks.prisma.bottleMatchPool.findMany!.mockResolvedValueOnce([
      { anonId: 'anon_c', isInPool: true, gender: 'female', school: '温大', mbti: 'ENFP', tags: ['电影', '音乐'] },
    ]);
    mocks.prisma.anonymousProfile.findMany!.mockResolvedValueOnce([{ anonId: 'anon_c' }]);

    const res = await service.matchPool('anon_a', { gender: 'female', school: '温大', mbti: 'enfp', tag: '电影' });
    const whereArg = (mocks.prisma.bottleMatchPool.findMany!.mock.calls[0]![0] as { where: Record<string, unknown> }).where;
    expect(whereArg).toEqual(
      expect.objectContaining({ isInPool: true, gender: 'female', school: '温大', mbti: 'ENFP', tags: { has: '电影' } }),
    );
    expect(res.matched).toBe(true);
    expect(res.card.anonId).toBe('anon_c');
    expect(res.matchedTags).toEqual(['电影', '慢热']);
    expect(res.matchScore).toBeGreaterThan(0);
    expect(JSON.stringify(res)).not.toContain('user_c');
  });

  it('同步匹配：无候选 / 对方不在池 抛 30002', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique!.mockResolvedValue(profileRow('anon_a', 'user_a'));
    mocks.prisma.bottleMatchPool.findUnique!.mockResolvedValue({ anonId: 'anon_a', isInPool: true, gender: null, school: null, mbti: null, tags: [] });
    mocks.prisma.bottleMatchPool.findMany!.mockResolvedValueOnce([]);
    await expectBizError(() => service.matchPool('anon_a', {}), 30002, '无匹配对象');

    mocks.prisma.bottleMatchPool.findUnique!.mockResolvedValueOnce({ isInPool: false });
    await expectBizError(() => service.openMatchChat('anon_a', 'anon_c'), 30002, '对方不在池');
  });

  it('匹配开聊：建 DIRECT 匹配 + 匿名通知对方 + 返回凭证与卡片', async () => {
    const { service, mocks } = createMocks();
    mocks.prisma.anonymousProfile.findUnique
      .mockResolvedValueOnce(profileRow('anon_a', 'user_a', '夜行人'))
      .mockResolvedValueOnce({ userId: 'target_user' })
      .mockResolvedValueOnce(profileRow('anon_c', 'user_c', '拾星人'));
    mocks.prisma.bottleMatchPool.findUnique!.mockResolvedValueOnce({ isInPool: true });
    mocks.prisma.user.findUnique!.mockResolvedValueOnce({ gender: 'female', school: '温大', mbti: 'ENFP', tags: [] });

    const res = await service.openMatchChat('anon_a', 'anon_c');
    expect(mocks.prisma.chatMatch.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { directKey: 'anon_a:anon_c' } }),
    );
    expect(mocks.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'target_user',
        type: 'bottle_match',
        actorAnonymous: true,
        actorNickname: '夜行人',
      }),
    );
    expect(res.peerAnonId).toBe('anon_c');
    expect(res.imCredential.loginUserId).toBe('anon_a');
    expect(res.card?.anonId).toBe('anon_c');
    expect(JSON.stringify(res)).not.toContain('user_c');
    expect(JSON.stringify(res)).not.toContain('target_user');
  });
});
