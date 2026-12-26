import type { Request } from 'express';
import type { AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import { AnnouncementController } from '../../src/modules/announcement/announcement.controller';
import { AnnouncementService } from '../../src/modules/announcement/announcement.service';
import type { AuthenticatedRequest } from '../../src/modules/auth/types';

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

const baseAnnouncement = {
  id: 'ann_1',
  title: '旧标题',
  content: '旧内容',
  active: true,
  createdAt: new Date('2026-12-26T00:00:00.000Z'),
  updatedAt: new Date('2026-12-26T00:00:00.000Z'),
};

function buildService(options: { existing?: typeof baseAnnouncement | null } = {}) {
  const create = jest.fn().mockImplementation(async (args: { data: { title: string; content: string } }) => ({
    ...baseAnnouncement,
    id: 'ann_created',
    title: args.data.title,
    content: args.data.content,
    active: true,
  }));
  const update = jest.fn().mockImplementation(async (args: { where: { id: string }; data: Record<string, unknown> }) => ({
    ...baseAnnouncement,
    ...args.data,
  }));
  const remove = jest.fn().mockResolvedValue(baseAnnouncement);
  const findUnique = jest.fn().mockResolvedValue(
    options.existing === undefined ? baseAnnouncement : options.existing,
  );
  const audit = jest.fn().mockResolvedValue(undefined);
  const prisma = {
    announcement: { create, update, delete: remove, findUnique },
  };
  const accessService = { audit };
  const service = new AnnouncementService(prisma as never, accessService as never);
  return { service, create, update, remove, findUnique, audit };
}

describe('AnnouncementService 审计接入', () => {
  it('创建公告后写入 announcement.create 审计，响应结构保持不变', async () => {
    const { service, audit } = buildService();

    const result = await service.create({ title: '新公告', content: '公告内容' }, platformAccess);

    expect(result).toEqual({
      id: 'ann_created',
      title: '新公告',
      content: '公告内容',
      active: true,
      createdAt: '2026-12-26T00:00:00.000Z',
    });
    expect(audit).toHaveBeenCalledWith(
      platformAccess,
      'announcement.create',
      'announcement',
      'ann_created',
      { title: '新公告', active: true },
    );
  });

  it('更新公告后写入 announcement.update 审计，仅记录标题与字段摘要', async () => {
    const { service, audit } = buildService();

    const result = await service.update('ann_1', { title: '改后标题', active: false }, platformAccess);

    expect(result).toEqual({
      id: 'ann_1',
      title: '改后标题',
      content: '旧内容',
      active: false,
      updatedAt: '2026-12-26T00:00:00.000Z',
    });
    expect(audit).toHaveBeenCalledWith(
      platformAccess,
      'announcement.update',
      'announcement',
      'ann_1',
      { title: '改后标题', fields: ['title', 'active'], active: false },
    );
  });

  it('更新不存在的公告抛 90005 且不写审计', async () => {
    const { service, audit, update } = buildService({ existing: null });

    await expect(service.update('ann_missing', { title: 'x' }, platformAccess)).rejects.toMatchObject({
      bizCode: 90005,
    });
    expect(update).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('删除公告后写入 announcement.delete 审计，仅记录原题', async () => {
    const { service, audit } = buildService();

    await expect(service.delete('ann_1', platformAccess)).resolves.toEqual({ deleted: true });
    expect(audit).toHaveBeenCalledWith(
      platformAccess,
      'announcement.delete',
      'announcement',
      'ann_1',
      { title: '旧标题' },
    );
  });

  it('删除不存在的公告抛 90005 且不写审计', async () => {
    const { service, audit, remove } = buildService({ existing: null });

    await expect(service.delete('ann_missing', platformAccess)).rejects.toMatchObject({
      bizCode: 90005,
    });
    expect(remove).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('创建写入抛出异常时不写审计', async () => {
    const { service, audit, create } = buildService();
    create.mockRejectedValueOnce(new Error('db down'));

    await expect(service.create({ title: 't', content: 'c' }, platformAccess)).rejects.toThrow('db down');
    expect(audit).not.toHaveBeenCalled();
  });
});

describe('AnnouncementController 传递 adminAccess', () => {
  function buildController() {
    const announcement = {
      create: jest.fn().mockResolvedValue({ id: 'ann_1' }),
      update: jest.fn().mockResolvedValue({ id: 'ann_1' }),
      delete: jest.fn().mockResolvedValue({ deleted: true }),
    };
    const controller = new AnnouncementController(announcement as never);
    const request = { adminAccess: platformAccess } as AuthenticatedRequest as Request;
    return { controller, announcement, request };
  }

  it('create 把 req.adminAccess 传给 service 并保持 ok 响应', async () => {
    const { controller, announcement, request } = buildController();

    const res = await controller.create({ title: '标题', content: '内容' }, request);

    expect(announcement.create).toHaveBeenCalledWith({ title: '标题', content: '内容' }, platformAccess);
    expect(res).toEqual({ code: 0, data: { id: 'ann_1' }, message: 'ok' });
  });

  it('update 把 req.adminAccess 传给 service 并保持 ok 响应', async () => {
    const { controller, announcement, request } = buildController();

    const res = await controller.update('ann_1', { active: false }, request);

    expect(announcement.update).toHaveBeenCalledWith('ann_1', { active: false }, platformAccess);
    expect(res).toEqual({ code: 0, data: { id: 'ann_1' }, message: 'ok' });
  });

  it('delete 把 req.adminAccess 传给 service 并保持 ok 响应', async () => {
    const { controller, announcement, request } = buildController();

    const res = await controller.delete('ann_1', request);

    expect(announcement.delete).toHaveBeenCalledWith('ann_1', platformAccess);
    expect(res).toEqual({ code: 0, data: { deleted: true }, message: 'ok' });
  });
});
