import { HttpStatus } from '@nestjs/common';
import { BizException } from '../../src/common/exceptions/biz.exception';
import type { AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import { AdminService } from '../../src/modules/admin/admin.service';

const platformAccess: AdminAccessContext = {
  adminId: 'admin_platform',
  openid: 'openid_platform',
  adminTypeId: 'type_platform',
  adminTypeName: '平台管理员',
  isPlatform: true,
  allCommunities: true,
  communityIds: [],
  permissions: [],
};

const circleAccess: AdminAccessContext = {
  ...platformAccess,
  adminId: 'admin_circle',
  openid: 'openid_circle',
  isPlatform: false,
  allCommunities: false,
  communityIds: ['community_a'],
};

function buildService(options: { failPlatform?: boolean } = {}) {
  const findMany = jest.fn().mockResolvedValue([]);
  const upsert = jest.fn().mockImplementation(async (args) => args.create);
  const appConfigFindMany = jest.fn().mockResolvedValue([]);
  const accessService = {
    assertPlatform: jest.fn((access: AdminAccessContext) => {
      if (options.failPlatform || !access.isPlatform) {
        throw new BizException(10003, '仅平台管理员可管理平台内容', HttpStatus.FORBIDDEN);
      }
    }),
    audit: jest.fn(async () => undefined),
  };
  const prisma = {
    adminAuditLog: { findMany },
    appConfig: { findMany: appConfigFindMany, upsert },
  };
  const service = new AdminService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    accessService as never,
  );
  return { service, accessService, findMany, upsert, appConfigFindMany };
}

describe('listAuditLogs 游标分页与筛选', () => {
  it('平台管理员可查全量并返回 hasMore/nextCursor', async () => {
    const { service, findMany } = buildService();
    findMany.mockResolvedValueOnce([
      { id: 'log_3' },
      { id: 'log_2' },
      { id: 'log_1' },
    ]);

    const result = await service.listAuditLogs(platformAccess, { limit: 2 });

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 3,
    }));
    expect(result).toEqual({
      list: [{ id: 'log_3' }, { id: 'log_2' }],
      nextCursor: 'log_2',
      hasMore: true,
    });
  });

  it('无更多数据时 nextCursor 为 null 且 hasMore=false', async () => {
    const { service, findMany } = buildService();
    findMany.mockResolvedValueOnce([{ id: 'log_2' }, { id: 'log_1' }]);
    await expect(service.listAuditLogs(platformAccess, 2)).resolves.toEqual({
      list: [{ id: 'log_2' }, { id: 'log_1' }],
      nextCursor: null,
      hasMore: false,
    });
  });

  it('传 cursor 时按 cursor 跳过并在 limit 超限时钳制为 100', async () => {
    const { service, findMany } = buildService();
    await service.listAuditLogs(platformAccess, { cursor: 'log_9', limit: 999 });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      take: 101,
      cursor: { id: 'log_9' },
      skip: 1,
    }));
  });

  it('非平台管理员强制仅查询本人记录，不能通过 actorAdminId 越权', async () => {
    const { service, findMany } = buildService();
    await service.listAuditLogs(circleAccess, {
      action: 'post.takedown',
      targetType: 'post',
      actorAdminId: 'admin_other',
      keyword: '下架',
    });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        AND: [
          { actorAdminId: 'admin_circle' },
          { action: 'post.takedown' },
          { targetType: 'post' },
          {
            OR: [
              { action: { contains: '下架', mode: 'insensitive' } },
              { targetType: { contains: '下架', mode: 'insensitive' } },
              { targetId: { contains: '下架', mode: 'insensitive' } },
              { actorOpenid: { contains: '下架', mode: 'insensitive' } },
              { actor: { is: { username: { contains: '下架', mode: 'insensitive' } } } },
            ],
          },
        ],
      },
    }));
  });

  it('平台管理员可按操作人筛选', async () => {
    const { service, findMany } = buildService();
    await service.listAuditLogs(platformAccess, { actorAdminId: 'admin_9' });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { AND: [{ actorAdminId: 'admin_9' }] },
    }));
  });
});

describe('系统设置平台管理员限定与审计', () => {
  it('非平台管理员读取设置被拒绝且不访问数据库', async () => {
    const { service, appConfigFindMany } = buildService({ failPlatform: true });
    await expect(service.getSettings(circleAccess)).rejects.toMatchObject({ bizCode: 10003 });
    expect(appConfigFindMany).not.toHaveBeenCalled();
  });

  it('非平台管理员更新设置被拒绝且不写库不写审计', async () => {
    const { service, upsert, accessService } = buildService({ failPlatform: true });
    await expect(
      service.updateSetting('job.enabled', true, 'openid_circle', circleAccess),
    ).rejects.toMatchObject({ bizCode: 10003 });
    expect(upsert).not.toHaveBeenCalled();
    expect(accessService.audit).not.toHaveBeenCalled();
  });

  it('平台管理员更新设置写入审计日志', async () => {
    const { service, upsert, accessService } = buildService();
    await expect(
      service.updateSetting('job.enabled', true, 'openid_platform', platformAccess),
    ).resolves.toMatchObject({ key: 'job.enabled', value: true });
    expect(upsert).toHaveBeenCalled();
    expect(accessService.audit).toHaveBeenCalledWith(
      platformAccess,
      'setting.update',
      'app_config',
      'job.enabled',
      { value: true },
    );
  });
});
