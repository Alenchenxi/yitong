import { ActivityService } from '../src/modules/activity/activity.service';
import { NotificationService, NotificationType } from '../src/modules/notification/notification.service';

function activityRow(overrides: Record<string, unknown> = {}) {
  const t = new Date('2026-12-30T10:00:00.000Z');
  return {
    id: 'act_1',
    scope: 'PLATFORM',
    communityId: null,
    societyId: null,
    title: '迎新跑',
    coverImage: 'https://img.example/cover.png',
    description: '活动介绍',
    format: 'OFFLINE',
    location: '体育馆',
    joinLink: null,
    infoVisibility: 'PUBLIC',
    startTime: t,
    endTime: new Date(t.getTime() + 3600 * 1000),
    enrollStartAt: null,
    enrollEndAt: null,
    joinMode: 'DIRECT',
    capacity: null,
    form: [],
    status: 'PUBLISHED',
    initiatorId: 'u_initiator',
    larkConnectionId: null,
    larkBitableApp: null,
    larkBitableTable: null,
    publishedAt: new Date('2026-12-20T00:00:00.000Z'),
    chatReadonlyAt: null,
    createdAt: new Date('2026-12-20T00:00:00.000Z'),
    updatedAt: new Date('2026-12-20T00:00:00.000Z'),
    ...overrides,
  };
}

function buildActivityService() {
  const prisma: any = {
    activityInterest: { findMany: jest.fn().mockResolvedValue([{ userId: 'u_interested' }, { userId: 'u_both' }, { userId: 'u_initiator' }]) },
    activityEnrollment: { findMany: jest.fn().mockResolvedValue([{ userId: 'u_both' }, { userId: 'u_enrolled' }, { userId: 'u_initiator' }]) },
  };
  const notification = { createOnce: jest.fn().mockResolvedValue({ created: true, notification: { id: 'n_1' } }) };
  const gateway = { sendToUser: jest.fn() };
  const service = new ActivityService(
    prisma as never,
    notification as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    gateway as never,
  );
  return { service, prisma, notification, gateway };
}

describe('P23-01 活动感兴趣订阅推送', () => {
  it('活动上线：仅通知 INTERESTED 用户（跳过发起人），类型 activity_published + activity_notify WS 帧', async () => {
    const { service, prisma, notification, gateway } = buildActivityService();
    const activity = activityRow();
    await (service as any).notifyInterestedPublished(activity);

    const interestWhere = prisma.activityInterest.findMany.mock.calls[0][0].where;
    expect(interestWhere).toEqual({ activityId: 'act_1', state: 'INTERESTED' });
    expect(prisma.activityEnrollment.findMany).not.toHaveBeenCalled();

    expect(notification.createOnce).toHaveBeenCalledTimes(2);
    const targets = notification.createOnce.mock.calls.map((c: any[]) => c[0].userId).sort();
    expect(targets).toEqual(['u_both', 'u_interested']);
    const first = notification.createOnce.mock.calls[0][0];
    expect(first).toMatchObject({
      type: NotificationType.ACTIVITY_PUBLISHED,
      title: '感兴趣的活动上线了',
      targetType: 'activity',
      targetId: 'act_1',
      dedupKey: 'activity_publish:act_1',
      thumbUrl: 'https://img.example/cover.png',
    });
    expect(first.content).toContain('迎新跑');

    expect(gateway.sendToUser).toHaveBeenCalledTimes(2);
    expect(gateway.sendToUser).toHaveBeenCalledWith(
      'u_interested',
      expect.objectContaining({
        type: 'activity_notify',
        kind: 'published',
        activityId: 'act_1',
        activityTitle: '迎新跑',
        notificationId: 'n_1',
      }),
    );
  });

  it('关键信息变更：通知参与人 + 感兴趣用户（去重跳过发起人），按变更指纹幂等', async () => {
    const { service, prisma, notification, gateway } = buildActivityService();
    const activity = activityRow();
    await (service as any).notifyActivityChanged(activity);

    expect(prisma.activityInterest.findMany.mock.calls[0][0].where).toEqual({
      activityId: 'act_1',
      state: 'INTERESTED',
    });
    expect(prisma.activityEnrollment.findMany.mock.calls[0][0].where).toEqual({
      activityId: 'act_1',
      status: 'APPROVED',
    });
    const targets = notification.createOnce.mock.calls.map((c: any[]) => c[0].userId).sort();
    expect(targets).toEqual(['u_both', 'u_enrolled', 'u_interested']);
    const call = notification.createOnce.mock.calls[0][0];
    expect(call).toMatchObject({
      type: NotificationType.ACTIVITY_INFO_CHANGED,
      title: '活动信息变更',
      targetType: 'activity',
      targetId: 'act_1',
    });
    expect(call.dedupKey).toMatch(/^activity_change:act_1:[0-9a-f]{16}$/);
    expect(gateway.sendToUser).toHaveBeenCalledTimes(3);

    // 同一份关键信息再次调用（重试/并发）dedupKey 相同，交给 createOnce 去重
    const second = buildActivityService();
    await (second.service as any).notifyActivityChanged(activity);
    expect(second.notification.createOnce.mock.calls[0][0].dedupKey).toBe(call.dedupKey);

    // 时间/地点变更 → 指纹变化
    const third = buildActivityService();
    await (third.service as any).notifyActivityChanged(activityRow({ location: '新体育馆' }));
    expect(third.notification.createOnce.mock.calls[0][0].dedupKey).not.toBe(call.dedupKey);
  });

  it('已通知过（createOnce created=false）不重复推 WS；通知失败不抛出', async () => {
    const { service, notification, gateway } = buildActivityService();
    notification.createOnce.mockResolvedValue({ created: false, notification: { id: 'n_old' } });
    await (service as any).notifyInterestedPublished(activityRow());
    expect(notification.createOnce).toHaveBeenCalled();
    expect(gateway.sendToUser).not.toHaveBeenCalled();

    const failing = buildActivityService();
    failing.prisma.activityInterest.findMany.mockRejectedValue(new Error('db down'));
    await expect((failing.service as any).notifyInterestedPublished(activityRow())).resolves.toBeUndefined();
  });
});

describe('P23-01 通知分类：activity_* 进入四卡分类/未读', () => {
  function makeNotificationService() {
    const prisma: any = {
      notification: {
        findFirst: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: 'n_created' }),
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ openid: null }) },
    };
    const service = new NotificationService(prisma as never, {
      sendForNotification: jest.fn(),
    } as never);
    (service as any).logger = { warn: jest.fn(), log: jest.fn() };
    return { service, prisma };
  }

  it('所有 activity_* 通知类型都归入四卡之一且互斥（apply/system）', () => {
    const categoryMap = (NotificationService as any).CATEGORY_TYPE_MAP as Record<string, string[]>;
    const activityTypes = Object.values(NotificationType).filter((t) => t.startsWith('activity_'));
    expect(activityTypes.length).toBeGreaterThanOrEqual(11);
    expect(activityTypes).toContain('activity_published');
    for (const type of activityTypes) {
      const owners = Object.entries(categoryMap)
        .filter(([, types]) => types.includes(type))
        .map(([category]) => category);
      expect(owners).toHaveLength(1);
    }
    expect(categoryMap.apply).toEqual(expect.arrayContaining([
      'activity_enroll_success',
      'activity_review_pass',
      'activity_waitlisted',
    ]));
    expect(categoryMap.system).toEqual(expect.arrayContaining([
      'activity_info_changed',
      'activity_cancelled',
      'activity_reminder',
      'activity_published',
    ]));
  });

  it('unreadCountByCategory 未读查询包含 activity_* 类型（apply/system 各自口径）', async () => {
    const { service, prisma } = makeNotificationService();
    prisma.notification.count.mockImplementation(async ({ where }: any) => {
      const types: string[] = where?.type?.in ?? [];
      if (types.includes('activity_enroll_success')) return 2;
      if (types.includes('activity_published')) return 3;
      return 0;
    });
    const counts = await service.unreadCountByCategory('u1');
    expect(counts.apply).toBe(2);
    expect(counts.system).toBe(3);
    expect(counts.order).toBe(0);
    expect(counts.interact).toBe(0);
    const applyWhere = prisma.notification.count.mock.calls.find((c: any[]) =>
      (c[0].where?.type?.in ?? []).includes('activity_enroll_success'))?.[0].where;
    expect(applyWhere).toMatchObject({ userId: 'u1', read: false });
    const systemWhere = prisma.notification.count.mock.calls.find((c: any[]) =>
      (c[0].where?.type?.in ?? []).includes('activity_published'))?.[0].where;
    expect(systemWhere).toMatchObject({ userId: 'u1', read: false });
  });

  it('createOnce：dedupKey 命中已有通知时不再创建；未命中正常落库', async () => {
    const { service, prisma } = makeNotificationService();
    prisma.notification.findFirst.mockResolvedValueOnce(null);
    const first = await service.createOnce({
      userId: 'u1',
      type: NotificationType.ACTIVITY_PUBLISHED,
      title: '上线',
      content: '内容',
      targetType: 'activity',
      targetId: 'act_1',
      dedupKey: 'activity_publish:act_1',
    });
    expect(first).toEqual({ created: true, notification: { id: 'n_created' } });
    expect(prisma.notification.findFirst).toHaveBeenCalledWith({
      where: {
        userId: 'u1',
        type: 'activity_published',
        targetType: 'activity',
        targetId: 'act_1',
        extraId: 'activity_publish:act_1',
      },
      select: { id: true },
    });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(prisma.notification.create.mock.calls[0][0].data.extraId).toBe('activity_publish:act_1');

    prisma.notification.findFirst.mockResolvedValueOnce({ id: 'n_existed' });
    const second = await service.createOnce({
      userId: 'u1',
      type: NotificationType.ACTIVITY_PUBLISHED,
      title: '上线',
      content: '内容',
      targetType: 'activity',
      targetId: 'act_1',
      dedupKey: 'activity_publish:act_1',
    });
    expect(second).toEqual({ created: false, notification: { id: 'n_existed' } });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
  });
});
