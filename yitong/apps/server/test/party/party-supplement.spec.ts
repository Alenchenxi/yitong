import { PartyService } from '../../src/modules/party/party.service';

const NOW = new Date('2026-12-27T10:00:00.000Z');

function buildService(overrides: Record<string, any> = {}) {
  const prisma: Record<string, any> = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'host_1',
        openid: 'openid_host',
        nickname: '局长',
        avatarUrl: 'https://img/host.png',
      }),
    },
    party: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'p1',
        communityId: 'cm_default',
        hostId: 'host_1',
        tagId: 1,
        tagName: '拼车',
        content: '主内容',
        images: ['https://img/p.png'],
        locationName: null,
        addressDetail: null,
        latitude: null,
        longitude: null,
        genderFree: false,
        chatMode: 'NUM',
        total: 4,
        male: 2,
        female: 2,
        memberCount: 2,
        maleCount: 1,
        femaleCount: 1,
        state: 'OPEN',
        publishCost: 10,
        hasExtraCost: false,
        refreshCount: 0,
        refreshedAt: null,
        startedAt: null,
        disbandedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        host: { id: 'host_1', nickname: '局长', avatarUrl: null, gender: 'male', birthday: null, height: null, weight: null, hometown: null, mbti: null, hobbies: [], signature: null },
        members: [
          { userId: 'host_1', seatNo: 0, status: 'ACTIVE', user: { id: 'host_1', nickname: '局长', avatarUrl: null, gender: 'male', birthday: null, height: null, weight: null, hometown: null, mbti: null, hobbies: [], signature: null } },
          { userId: 'u2', seatNo: 1, status: 'ACTIVE', user: { id: 'u2', nickname: '成员', avatarUrl: null, gender: 'female', birthday: null, height: null, weight: null, hometown: null, mbti: null, hobbies: [], signature: null } },
        ],
        supplements: [
          {
            id: 'sup_1',
            partyId: 'p1',
            authorId: 'host_1',
            content: '已订好车',
            createdAt: NOW,
            author: { id: 'host_1', nickname: '局长', avatarUrl: 'https://img/host.png' },
          },
        ],
      }),
    },
    partySupplement: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({
        id: 'sup_new',
        createdAt: NOW,
        author: { id: data.authorId, nickname: '局长', avatarUrl: 'https://img/host.png' },
        ...data,
      })),
      update: jest.fn().mockImplementation(async ({ where, data }: any) => ({
        id: where.id,
        partyId: 'p1',
        authorId: 'host_1',
        createdAt: NOW,
        author: { id: 'host_1', nickname: '局长', avatarUrl: 'https://img/host.png' },
        ...data,
      })),
      delete: jest.fn().mockResolvedValue({}),
      count: jest.fn().mockResolvedValue(0),
    },
    appConfig: { findMany: jest.fn().mockResolvedValue([]) },
    notification: { create: jest.fn().mockResolvedValue({}) },
    ...overrides,
  };
  const moderation = { checkText: jest.fn().mockResolvedValue(undefined), checkImage: jest.fn().mockResolvedValue(undefined) };
  const community = { getActiveCommunityId: jest.fn().mockResolvedValue('cm_default'), resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_default') };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const publication = { isPlatformUser: jest.fn().mockResolvedValue(false), resolveForUser: jest.fn().mockResolvedValue('COMMUNITY') };
  const service = new PartyService(
    prisma as never,
    community as never,
    moderation as never,
    { listGroupMessages: jest.fn(), sendGroupMessage: jest.fn() } as never,
    { getSummary: jest.fn(), debit: jest.fn(), award: jest.fn() } as never,
    notification as never,
    publication as never,
  );
  return { service, prisma, moderation, notification };
}

describe('P27 攒局多条补充内容', () => {
  it('详情返回 supplements 列表（保留旧 content 主内容兼容）', async () => {
    const { service, prisma } = buildService();
    const vo = await service.detail('u2', 'p1');
    expect(vo.content).toBe('主内容');
    expect(vo.supplements).toHaveLength(1);
    expect(vo.supplements[0]).toMatchObject({
      id: 'sup_1',
      partyId: 'p1',
      authorId: 'host_1',
      authorNickname: '局长',
      content: '已订好车',
      timeText: expect.any(String),
    });
    expect(prisma.party.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'p1' } }),
    );
  });

  it('局长发布补充：checkText 传 openid，落库并通知其他活跃成员', async () => {
    const { service, prisma, moderation, notification } = buildService();
    const vo = await service.createSupplement('host_1', 'p1', { content: '  改到南门集合  ' });
    expect(vo).toMatchObject({
      id: 'sup_new',
      partyId: 'p1',
      authorId: 'host_1',
      content: '改到南门集合',
    });
    expect(moderation.checkText).toHaveBeenCalledWith('改到南门集合', 'openid_host');
    expect(prisma.partySupplement.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { partyId: 'p1', authorId: 'host_1', content: '改到南门集合' } }),
    );
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u2',
        type: 'party_supplement',
        targetType: 'party',
        targetId: 'p1',
        extraId: 'sup_new',
      }),
    );
    expect(notification.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'host_1' }),
    );
  });

  it('非局长且非平台管理员发布补充被拒 72002；平台管理员可发', async () => {
    const { service, prisma, moderation } = buildService();
    await expect(service.createSupplement('u2', 'p1', { content: '我来补充' })).rejects.toMatchObject({
      bizCode: 72002,
    });
    expect(moderation.checkText).not.toHaveBeenCalled();
    expect(prisma.partySupplement.create).not.toHaveBeenCalled();

    const admin = buildService();
    admin.prisma.party.findUnique.mockResolvedValueOnce({
      id: 'p1',
      hostId: 'host_1',
      state: 'OPEN',
      images: [],
    });
    admin.prisma.user.findUnique.mockResolvedValueOnce({
      id: 'admin_1',
      openid: 'openid_admin',
      nickname: '管理员',
      avatarUrl: null,
    });
    (admin.service as any).publication = { isPlatformUser: jest.fn().mockResolvedValue(true) };
    const vo = await admin.service.createSupplement('admin_1', 'p1', { content: '官方补充' });
    expect(vo.content).toBe('官方补充');
  });

  it('频率/总量限制：60 秒内超过 5 条或单局超过 20 条被拒，且不审核/不落库', async () => {
    const recent = buildService();
    recent.prisma.partySupplement.count.mockResolvedValueOnce(5).mockResolvedValueOnce(0);
    await expect(recent.service.createSupplement('host_1', 'p1', { content: '太频繁' })).rejects.toMatchObject({
      bizCode: 72021,
    });
    expect(recent.moderation.checkText).not.toHaveBeenCalled();

    const overflow = buildService();
    overflow.prisma.partySupplement.count.mockResolvedValueOnce(0).mockResolvedValueOnce(20);
    await expect(overflow.service.createSupplement('host_1', 'p1', { content: '超上限' })).rejects.toMatchObject({
      bizCode: 72020,
    });
    expect(overflow.prisma.partySupplement.create).not.toHaveBeenCalled();
  });

  it('编辑/删除补充：局长或作者可操作；不存在抛 72019；非授权用户 72002', async () => {
    const row = {
      id: 'sup_1',
      partyId: 'p1',
      authorId: 'host_1',
      content: '旧补充',
      createdAt: NOW,
      author: { id: 'host_1', nickname: '局长', avatarUrl: null },
    };
    const { service, prisma, moderation } = buildService();
    prisma.partySupplement.findFirst.mockResolvedValueOnce(row);
    const updated = await service.updateSupplement('host_1', 'p1', 'sup_1', { content: ' 新补充 ' });
    expect(updated.content).toBe('新补充');
    expect(moderation.checkText).toHaveBeenCalledWith('新补充', 'openid_host');

    prisma.partySupplement.findFirst.mockResolvedValueOnce({ ...row, authorId: 'host_1' });
    await expect(service.updateSupplement('u2', 'p1', 'sup_1', { content: '越权' })).rejects.toMatchObject({
      bizCode: 72002,
    });

    prisma.partySupplement.findFirst.mockResolvedValueOnce(null);
    await expect(service.updateSupplement('host_1', 'p1', 'missing', { content: 'x' })).rejects.toMatchObject({
      bizCode: 72019,
    });

    prisma.partySupplement.findFirst.mockResolvedValueOnce(row);
    await expect(service.deleteSupplement('host_1', 'p1', 'sup_1')).resolves.toEqual({ deleted: true });
    expect(prisma.partySupplement.delete).toHaveBeenCalledWith({ where: { id: 'sup_1' } });
  });

  it('已解散的攒局不可发布/编辑补充（72003）', async () => {
    const { service, prisma } = buildService();
    prisma.party.findUnique.mockResolvedValueOnce({
      id: 'p1',
      hostId: 'host_1',
      state: 'DISBANDED',
      images: [],
    });
    await expect(service.createSupplement('host_1', 'p1', { content: 'x' })).rejects.toMatchObject({
      bizCode: 72003,
    });
  });
});
