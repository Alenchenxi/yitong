import { PartyService } from '../../src/modules/party/party.service';

const NOW = new Date('2026-12-27T10:00:00.000Z');

function buildService() {
  const prisma: Record<string, any> = {
    party: { findUnique: jest.fn() },
    partySupplement: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'sup_1',
          partyId: 'p1',
          authorId: 'host_1',
          content: '已订好车',
          createdAt: NOW,
          author: { id: 'host_1', nickname: '局长', avatarUrl: null },
        },
      ]),
    },
  };
  const service = new PartyService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, prisma };
}

describe('P30 攒局 listSupplements 可见性校验', () => {
  it('攒局不存在抛 72001', async () => {
    const { service, prisma } = buildService();
    prisma.party.findUnique.mockResolvedValueOnce(null);
    await expect(service.listSupplements('u1', 'missing')).rejects.toMatchObject({ bizCode: 72001 });
    expect(prisma.partySupplement.findMany).not.toHaveBeenCalled();
  });

  it('已解散攒局抛 72003，不返回补充内容', async () => {
    const { service, prisma } = buildService();
    prisma.party.findUnique.mockResolvedValueOnce({ id: 'p1', state: 'DISBANDED' });
    await expect(service.listSupplements('u1', 'p1')).rejects.toMatchObject({ bizCode: 72003 });
    expect(prisma.partySupplement.findMany).not.toHaveBeenCalled();
  });

  it('正常 OPEN 攒局：任意登录用户可按详情同口径读取补充列表', async () => {
    const { service, prisma } = buildService();
    prisma.party.findUnique.mockResolvedValueOnce({ id: 'p1', state: 'OPEN' });
    const rows = await service.listSupplements('u1', 'p1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'sup_1', content: '已订好车', authorNickname: '局长' });
    expect(prisma.party.findUnique).toHaveBeenCalledWith({
      where: { id: 'p1' },
      select: { id: true, state: true },
    });
  });
});
