import type { AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import { BoardAdminService } from '../../src/modules/admin/board-admin.service';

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
  const prisma = {
    boardGroup: {
      findUnique: jest.fn().mockResolvedValue({ id: 'bg_1', status: 'ENABLED' }),
    },
    board: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'bd_1',
        groupId: 'bg_1',
        parentId: null,
        name: '情感',
        intro: null,
        logo: null,
      }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'bd_new',
        createdAt: new Date('2026-12-26T00:00:00.000Z'),
        ...data,
      })),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
        id: where.id,
        ...data,
      })),
      count: jest.fn().mockResolvedValue(0),
    },
  };
  const accessService = { audit };
  const service = new BoardAdminService(prisma as never, accessService as never);
  return { service, prisma, audit };
}

describe('BoardAdminService 版块 logo（P21-04）', () => {
  it('创建版块支持合法 http(s) logo 并写入审计', async () => {
    const { service, prisma, audit } = buildService();
    await service.createBoard(
      { groupId: 'bg_1', name: '情感', logo: '  https://cdn.example.com/bd/logo.png  ' },
      access,
    );
    const data = prisma.board.create.mock.calls[0]![0]!.data;
    expect(data.logo).toBe('https://cdn.example.com/bd/logo.png');
    expect(audit).toHaveBeenCalledWith(
      access,
      'board.create',
      'board',
      'bd_new',
      expect.objectContaining({ name: '情感' }),
    );
  });

  it('创建版块空 logo 归一为 null', async () => {
    const { service, prisma } = buildService();
    await service.createBoard({ groupId: 'bg_1', name: '情感', logo: '   ' }, access);
    expect(prisma.board.create.mock.calls[0]![0]!.data.logo).toBeNull();
  });

  it('创建版块拒绝非法 logo URL（40024）', async () => {
    const { service, prisma } = buildService();
    await expect(
      service.createBoard({ groupId: 'bg_1', name: '情感', logo: 'not-a-url' }, access),
    ).rejects.toMatchObject({ bizCode: 40024 });
    expect(prisma.board.create).not.toHaveBeenCalled();
  });

  it('创建版块拒绝非 http(s) 协议与超长 logo（40024）', async () => {
    const { service } = buildService();
    await expect(
      service.createBoard({ groupId: 'bg_1', name: '情感', logo: 'javascript:alert(1)' }, access),
    ).rejects.toMatchObject({ bizCode: 40024 });
    await expect(
      service.createBoard(
        { groupId: 'bg_1', name: '情感', logo: `https://cdn.example.com/${'a'.repeat(500)}` },
        access,
      ),
    ).rejects.toMatchObject({ bizCode: 40024 });
  });

  it('更新版块可设置/清空 logo，未传 logo 不改动', async () => {
    const { service, prisma } = buildService();
    await service.updateBoard('bd_1', { logo: 'https://cdn.example.com/logo.png' }, access);
    expect(prisma.board.update.mock.calls[0]![0]!.data.logo).toBe('https://cdn.example.com/logo.png');

    await service.updateBoard('bd_1', { logo: '' }, access);
    expect(prisma.board.update.mock.calls[1]![0]!.data.logo).toBeNull();

    await service.updateBoard('bd_1', { name: '新名' }, access);
    expect(prisma.board.update.mock.calls[2]![0]!.data).not.toHaveProperty('logo');
  });

  it('更新版块拒绝非法 logo URL（40024）', async () => {
    const { service, prisma } = buildService();
    await expect(service.updateBoard('bd_1', { logo: 'ftp://x/y.png' }, access)).rejects.toMatchObject({
      bizCode: 40024,
    });
    expect(prisma.board.update).not.toHaveBeenCalled();
  });
});
