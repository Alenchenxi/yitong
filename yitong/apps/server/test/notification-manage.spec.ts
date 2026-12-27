import { NotificationService } from '../src/modules/notification/notification.service';
import { NotificationController } from '../src/modules/notification/notification.controller';

function buildService(overrides: Record<string, unknown> = {}) {
  const prisma: Record<string, any> = {
    notification: {
      findFirst: jest.fn().mockResolvedValue({ id: 'n1' }),
      delete: jest.fn().mockResolvedValue({ id: 'n1' }),
    },
    moderationRecord: {
      create: jest.fn().mockResolvedValue({ id: 'mr1' }),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({ openid: 'openid_u1' }),
    },
    ...overrides,
  };
  const moderation = { checkText: jest.fn().mockResolvedValue(undefined) };
  const service = new NotificationService(prisma as never, {} as never, undefined, undefined, moderation as never);
  return { service, prisma, moderation };
}

describe('P26-W3 通知长按删除 / 举报', () => {
  it('removeNotification：仅删除本人通知', async () => {
    const { service, prisma } = buildService();
    const res = await service.removeNotification('u1', 'n1');
    expect(prisma.notification.findFirst).toHaveBeenCalledWith({
      where: { id: 'n1', userId: 'u1', deletedAt: null },
      select: { id: true },
    });
    expect(prisma.notification.delete).toHaveBeenCalledWith({ where: { id: 'n1' } });
    expect(res).toEqual({ deleted: true });
  });

  it('removeNotification：通知不存在/非本人 → 40001/404 且不删除', async () => {
    const { service, prisma } = buildService({
      notification: {
        findFirst: jest.fn().mockResolvedValue(null),
        delete: jest.fn(),
      },
    });
    await expect(service.removeNotification('u1', 'n-missing')).rejects.toMatchObject({
      bizCode: 40001,
      status: 404,
    });
    expect(prisma.notification.delete).not.toHaveBeenCalled();
  });

  it('reportNotification：校验原因内容安全并写入 ModerationRecord（targetType=notification）', async () => {
    const { service, prisma, moderation } = buildService();
    const res = await service.reportNotification('u1', 'n1', '辱骂骚扰');
    expect(prisma.notification.findFirst).toHaveBeenCalledWith({
      where: { id: 'n1', userId: 'u1', deletedAt: null },
      select: { id: true },
    });
    expect(moderation.checkText).toHaveBeenCalledWith('辱骂骚扰', 'openid_u1');
    expect(prisma.moderationRecord.create).toHaveBeenCalledWith({
      data: {
        targetType: 'notification',
        targetId: 'n1',
        reason: '辱骂骚扰',
        reporterId: 'u1',
      },
    });
    expect(res).toEqual({ reported: true });
  });

  it('reportNotification：无原因默认用户举报；非本人通知 → 40001', async () => {
    const { service, prisma, moderation } = buildService();
    await service.reportNotification('u1', 'n1');
    expect(moderation.checkText).not.toHaveBeenCalled();
    expect(prisma.moderationRecord.create).toHaveBeenCalledWith({
      data: {
        targetType: 'notification',
        targetId: 'n1',
        reason: '用户举报',
        reporterId: 'u1',
      },
    });

    const missing = buildService({
      notification: { findFirst: jest.fn().mockResolvedValue(null) },
    });
    await expect(missing.service.reportNotification('u1', 'n2', '广告')).rejects.toMatchObject({
      bizCode: 40001,
      status: 404,
    });
    expect(missing.prisma.moderationRecord.create).not.toHaveBeenCalled();
  });

  it('NotificationController：删除/举报路由传递 uid 并解析举报原因', async () => {
    const service = {
      removeNotification: jest.fn().mockResolvedValue({ deleted: true }),
      reportNotification: jest.fn().mockResolvedValue({ reported: true }),
    };
    const appConfig = {
      resolveReportReason: jest.fn().mockResolvedValue('广告引流'),
    };
    const controller = new NotificationController(service as never, appConfig as never);
    const req = { user: { uid: 'u1' } } as never;

    await expect(controller.removeNotification('n1', req)).resolves.toMatchObject({
      code: 0,
      data: { deleted: true },
    });
    expect(service.removeNotification).toHaveBeenCalledWith('u1', 'n1');

    await expect(
      controller.reportNotification('n1', { reasonId: '广告引流' } as never, req),
    ).resolves.toMatchObject({ code: 0, data: { reported: true } });
    expect(appConfig.resolveReportReason).toHaveBeenCalledWith({ reasonId: '广告引流' });
    expect(service.reportNotification).toHaveBeenCalledWith('u1', 'n1', '广告引流');
  });
});
