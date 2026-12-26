import type { AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import { AdminService } from '../../src/modules/admin/admin.service';

const access: AdminAccessContext = {
  adminId: 'admin_1',
  openid: 'openid_1',
  adminTypeId: 'type_platform',
  adminTypeName: '平台管理员',
  isPlatform: true,
  allCommunities: true,
  communityIds: [],
  permissions: [],
};

function buildService() {
  const audit = jest.fn().mockResolvedValue(undefined);
  const row = {
    id: 'hs_1',
    keyword: '火锅',
    count: 3,
    isBusiness: false,
    updatedAt: new Date('2026-12-26T00:00:00.000Z'),
  };
  const prisma = {
    hotSearch: {
      findMany: jest.fn().mockResolvedValue([{ ...row, isBusiness: true }]),
      findUnique: jest.fn().mockResolvedValue(row),
      update: jest.fn(async ({ data }: { data: { isBusiness: boolean } }) => ({
        ...row,
        ...data,
      })),
    },
  };
  const accessService = { audit };
  const service = new AdminService(prisma as never, {} as never, {} as never, {} as never, accessService as never);
  return { service, prisma, audit };
}

describe('管理端热搜词商业标记（P21-04）', () => {
  it('列表返回 isBusiness 并支持关键词筛选', async () => {
    const { service, prisma } = buildService();
    const res = await service.listHotSearches(' 火锅 ');
    expect(res).toEqual([
      {
        id: 'hs_1',
        keyword: '火锅',
        count: 3,
        isBusiness: true,
        updatedAt: '2026-12-26T00:00:00.000Z',
      },
    ]);
    expect(prisma.hotSearch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { keyword: { contains: '火锅', mode: 'insensitive' } },
        take: 100,
      }),
    );
  });

  it('切换 business 标记并写入审计', async () => {
    const { service, prisma, audit } = buildService();
    const res = await service.updateHotSearchBusiness('hs_1', true, access);
    expect(res.isBusiness).toBe(true);
    expect(prisma.hotSearch.update).toHaveBeenCalledWith({
      where: { id: 'hs_1' },
      data: { isBusiness: true },
    });
    expect(audit).toHaveBeenCalledWith(access, 'hot_search.update_business', 'hot_search', 'hs_1', {
      isBusiness: true,
    });
  });

  it('热搜词不存在抛 40001', async () => {
    const { service, prisma } = buildService();
    prisma.hotSearch.findUnique.mockResolvedValueOnce(null);
    await expect(service.updateHotSearchBusiness('missing', true, access)).rejects.toMatchObject({
      bizCode: 40001,
    });
    expect(prisma.hotSearch.update).not.toHaveBeenCalled();
  });
});
