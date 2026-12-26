import { NotificationService, NotificationType } from '../src/modules/notification/notification.service';
import { FollowService, buildVisitorItem } from '../src/modules/follow/follow.service';

function makeNotificationService() {
  const service = Object.create(NotificationService.prototype) as NotificationService;
  const subject = service as any;
  const prisma: any = {
    notification: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
    },
    post: { findMany: jest.fn().mockResolvedValue([]) },
    anonymousPost: { findMany: jest.fn().mockResolvedValue([]) },
    activity: { findMany: jest.fn().mockResolvedValue([]) },
    party: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn().mockResolvedValue({ openid: null }) },
  };
  subject.prisma = prisma;
  subject.wxSubscribe = { sendForNotification: jest.fn().mockResolvedValue({ sent: false, errcode: null, errmsg: 'mock_skip' }) };
  subject.logger = { warn: jest.fn(), log: jest.fn() };
  return { service, subject, prisma };
}

const createdAt = new Date('2026-12-26T02:00:00.000Z');

describe('P21-06 通知发送者/头像/缩略图', () => {
  it('list 返回 actor 昵称/头像与派生缩略图（主题帖/树洞帖/活动/攒局），匿名来源头像恒空', async () => {
    const { service, prisma } = makeNotificationService();
    prisma.notification.findMany.mockResolvedValue([
      {
        id: 'n-like',
        type: NotificationType.POST_LIKE,
        title: '表白墙 · 新点赞',
        content: '小明 赞了你的帖子',
        targetType: 'post',
        targetId: 'post-1',
        extraId: null,
        actorNickname: '小明',
        actorAvatarUrl: 'https://img.example/avatar.png',
        actorAnonymous: false,
        thumbUrl: null,
        read: false,
        createdAt,
      },
      {
        id: 'n-anon',
        type: NotificationType.SEARCH_SUBSCRIPTION,
        title: '秘密校园有新帖',
        content: '关键词命中',
        targetType: 'anon-post',
        targetId: 'anon-1',
        extraId: 'sub-1',
        actorNickname: null,
        actorAvatarUrl: null,
        actorAnonymous: false,
        thumbUrl: null,
        read: false,
        createdAt,
      },
      {
        id: 'n-activity',
        type: NotificationType.ACTIVITY_REMINDER,
        title: '活动提醒',
        content: '活动即将开始',
        targetType: 'activity',
        targetId: 'act-1',
        extraId: null,
        actorNickname: null,
        actorAvatarUrl: null,
        actorAnonymous: false,
        thumbUrl: null,
        read: false,
        createdAt,
      },
      {
        id: 'n-party',
        type: 'party_comment',
        title: '攒局有新评论',
        content: '小红：你好',
        targetType: 'party',
        targetId: 'party-1',
        extraId: 'c-1',
        actorNickname: '小红',
        actorAvatarUrl: 'https://img.example/red.png',
        actorAnonymous: false,
        thumbUrl: null,
        read: false,
        createdAt,
      },
      {
        id: 'n-anon-actor',
        type: 'custom_anon',
        title: '匿名来源',
        content: '匿名同学 互动了你',
        targetType: 'user',
        targetId: 'u-x',
        extraId: null,
        actorNickname: '匿名同学',
        actorAvatarUrl: 'https://img.example/should-hide.png',
        actorAnonymous: true,
        thumbUrl: null,
        read: false,
        createdAt,
      },
      {
        id: 'n-stored-thumb',
        type: NotificationType.POST_COMMENT,
        title: '表白墙 · 新评论',
        content: '小刚 评论了你的帖子',
        targetType: 'post',
        targetId: 'post-1',
        extraId: 'c-2',
        actorNickname: '小刚',
        actorAvatarUrl: null,
        actorAnonymous: false,
        thumbUrl: 'https://img.example/stored-thumb.png',
        read: false,
        createdAt,
      },
    ]);
    prisma.notification.count.mockResolvedValue(6);
    // 匿名帖扫描（select 仅 id）返回空；派生缩略图查询返回对应首图
    prisma.post.findMany.mockImplementation(async (args: any) => {
      if (args?.where?.isAnonymous) return [];
      return [{ id: 'post-1', images: ['https://img.example/post-thumb.png'], videoCover: null }];
    });
    prisma.anonymousPost.findMany.mockResolvedValue([
      { id: 'anon-1', images: [], videoCover: 'https://img.example/anon-cover.png' },
    ]);
    prisma.activity.findMany.mockResolvedValue([
      { id: 'act-1', coverImage: 'https://img.example/activity-cover.png' },
    ]);
    prisma.party.findMany.mockResolvedValue([
      { id: 'party-1', images: ['https://img.example/party-thumb.png'] },
    ]);

    const result = await service.list('u-1', false, 1, 20);
    const byId = new Map(result.list.map((item) => [item.id, item]));

    expect(byId.get('n-like')).toMatchObject({
      avatarUrl: 'https://img.example/avatar.png',
      nickname: '小明',
      thumbUrl: 'https://img.example/post-thumb.png',
      senderAnonymous: false,
    });
    expect(byId.get('n-anon')).toMatchObject({
      avatarUrl: null,
      nickname: null,
      thumbUrl: 'https://img.example/anon-cover.png',
      targetAnonymous: true,
    });
    expect(byId.get('n-activity')?.thumbUrl).toBe('https://img.example/activity-cover.png');
    expect(byId.get('n-party')).toMatchObject({
      avatarUrl: 'https://img.example/red.png',
      nickname: '小红',
      thumbUrl: 'https://img.example/party-thumb.png',
    });
    // 匿名来源：即使存量脏数据写入头像，VO 也强制置空
    expect(byId.get('n-anon-actor')).toMatchObject({
      avatarUrl: null,
      nickname: '匿名同学',
      senderAnonymous: true,
    });
    // 已有快照 thumbUrl 优先，不再派生
    expect(byId.get('n-stored-thumb')?.thumbUrl).toBe('https://img.example/stored-thumb.png');
  });

  it('list 无缩略图来源时不查目标表', async () => {
    const { service, prisma } = makeNotificationService();
    prisma.notification.findMany.mockResolvedValue([
      {
        id: 'n-apply',
        type: NotificationType.JOB_APPLY,
        title: '新报名',
        content: '有新用户报名了你的岗位',
        targetType: 'job_post',
        targetId: 'job-1',
        extraId: null,
        actorNickname: null,
        actorAvatarUrl: null,
        actorAnonymous: false,
        thumbUrl: null,
        read: false,
        createdAt,
      },
    ]);
    prisma.notification.count.mockResolvedValue(1);
    const result = await service.list('u-1', false, 1, 20);
    expect(result.list[0]).toMatchObject({ avatarUrl: null, nickname: null, thumbUrl: null });
    expect(prisma.post.findMany).not.toHaveBeenCalled();
    expect(prisma.activity.findMany).not.toHaveBeenCalled();
    expect(prisma.party.findMany).not.toHaveBeenCalled();
  });

  it('createFromActor 写入 actor 昵称/头像/缩略图快照并跳过自通知', async () => {
    const { service, prisma, subject } = makeNotificationService();
    prisma.notification.create.mockResolvedValue({
      id: 'n-1',
      userId: 'u-2',
      type: NotificationType.POST_LIKE,
      title: '表白墙 · 新点赞',
      content: '小明 赞了你的帖子',
      targetType: 'post',
      targetId: 'p-1',
      createdAt,
    });
    prisma.user.findUnique.mockImplementation(async (args: any) => {
      if (args?.where?.id === 'u-1') return { nickname: '小明', avatarUrl: 'https://img.example/a.png' };
      return { openid: null };
    });

    await service.createFromActor({
      actorUid: 'u-1',
      targetUid: 'u-2',
      type: NotificationType.POST_LIKE,
      title: '表白墙 · 新点赞',
      content: (a) => `${a} 赞了你的帖子`,
      targetType: 'post',
      targetId: 'p-1',
      thumbUrl: 'https://img.example/thumb.png',
    });

    const data = prisma.notification.create.mock.calls[0]?.[0]?.data;
    expect(data).toMatchObject({
      userId: 'u-2',
      content: '小明 赞了你的帖子',
      actorNickname: '小明',
      actorAvatarUrl: 'https://img.example/a.png',
      actorAnonymous: false,
      thumbUrl: 'https://img.example/thumb.png',
    });

    prisma.notification.create.mockClear();
    await service.createFromActor({
      actorUid: 'u-1',
      targetUid: 'u-1',
      type: NotificationType.POST_LIKE,
      title: 't',
      content: (a) => a,
      targetType: 'post',
      targetId: 'p-1',
    });
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(subject.logger.warn).not.toHaveBeenCalled();
  });

  it('createFromActor 匿名来源只落匿名昵称/空头像，不查询真实用户资料', async () => {
    const { service, prisma } = makeNotificationService();
    prisma.notification.create.mockResolvedValue({
      id: 'n-2',
      userId: 'u-2',
      type: 'custom_anon',
      title: '匿名互动',
      content: '匿名同学 互动了你',
      targetType: 'post',
      targetId: 'p-1',
      createdAt,
    });
    prisma.user.findUnique.mockImplementation(async (args: any) => {
      if (args?.select?.openid) return { openid: null };
      return { nickname: '真实昵称', avatarUrl: 'https://img.example/real.png' };
    });

    await service.createFromActor({
      actorUid: 'u-1',
      targetUid: 'u-2',
      type: 'custom_anon',
      title: '匿名互动',
      content: (a) => `${a} 互动了你`,
      targetType: 'post',
      targetId: 'p-1',
      actorAnonymous: true,
      actorNickname: '匿名同学',
    });

    const data = prisma.notification.create.mock.calls[0]?.[0]?.data;
    expect(data).toMatchObject({
      content: '匿名同学 互动了你',
      actorNickname: '匿名同学',
      actorAvatarUrl: null,
      actorAnonymous: true,
    });
    // 不得为匿名来源查询真实用户昵称/头像
    const profileLookup = prisma.user.findUnique.mock.calls.some(
      ([arg]: any[]) => arg?.select?.avatarUrl === true,
    );
    expect(profileLookup).toBe(false);

    // 未传匿名昵称时使用兜底「匿名同学」
    prisma.notification.create.mockClear();
    await service.createFromActor({
      actorUid: 'u-1',
      targetUid: 'u-2',
      type: 'custom_anon',
      title: '匿名互动',
      content: (a) => `${a} 互动了你`,
      targetType: 'post',
      targetId: 'p-1',
      actorAnonymous: true,
    });
    expect(prisma.notification.create.mock.calls[0]?.[0]?.data).toMatchObject({
      actorNickname: '匿名同学',
      actorAvatarUrl: null,
    });
  });
});

describe('P21-06 访客三态与隐身访问', () => {
  const lastVisitAt = new Date('2026-12-26T03:00:00.000Z');

  it('buildVisitorItem 三态：普通可访问 / 隐身神秘访客 / 不可访问防御态', () => {
    const normal = buildVisitorItem(
      'visit-1',
      { id: 'visitor-1', nickname: '小王', avatarUrl: 'https://img.example/w.png', visitIncognito: false },
      lastVisitAt,
      3,
    );
    expect(normal).toMatchObject({
      userId: 'visitor-1',
      nickname: '小王',
      avatarUrl: 'https://img.example/w.png',
      visitCount: 3,
      accessible: true,
      isIncognito: false,
      btnText: '查看主页',
    });

    const incognito = buildVisitorItem(
      'visit-2',
      { id: 'visitor-secret', nickname: '真实昵称', avatarUrl: 'https://img.example/secret.png', visitIncognito: true },
      lastVisitAt,
      2,
    );
    expect(incognito).toMatchObject({
      nickname: '神秘访客',
      avatarUrl: null,
      visitCount: 2,
      accessible: false,
      isIncognito: true,
      btnText: '隐身访问',
    });
    expect(incognito.userId).not.toBe('visitor-secret');
    expect(JSON.stringify(incognito)).not.toContain('visitor-secret');
    expect(JSON.stringify(incognito)).not.toContain('真实昵称');
    expect(JSON.stringify(incognito)).not.toContain('secret.png');

    const unavailable = buildVisitorItem('visit-3', null, lastVisitAt, 1);
    expect(unavailable).toMatchObject({
      userId: '',
      accessible: false,
      isIncognito: false,
      btnText: '暂不可访问',
      avatarUrl: null,
    });
  });

  function makeFollowService(overrides: Record<string, unknown> = {}) {
    const service = Object.create(FollowService.prototype) as FollowService;
    const subject = service as any;
    const prisma: any = {
      user: { findUnique: jest.fn(), findFirst: jest.fn() },
      userBlock: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
      userVisit: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        upsert: jest.fn().mockResolvedValue({}),
      },
      follow: {
        findUnique: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
      },
      pointAccount: { findUnique: jest.fn().mockResolvedValue(null) },
      ...overrides,
    };
    subject.prisma = prisma;
    subject.logger = { warn: jest.fn() };
    subject.notification = { createFromActor: jest.fn().mockResolvedValue({}) };
    subject.confession = {
      listPublicAuthorPosts: jest.fn().mockResolvedValue({ list: [], total: 0, page: 1, pageSize: 20 }),
    };
    return { service, subject, prisma };
  }

  it('listMyVisitors 隐身访客返回「神秘访客」且不泄露真实身份，普通访客正常展示', async () => {
    const { service, prisma } = makeFollowService();
    prisma.userVisit.findMany.mockResolvedValue([
      {
        id: 'visit-incognito',
        lastVisitAt,
        visitCount: 4,
        visitor: {
          id: 'visitor-secret',
          nickname: '真实昵称',
          avatarUrl: 'https://img.example/secret.png',
          visitIncognito: true,
        },
      },
      {
        id: 'visit-normal',
        lastVisitAt,
        visitCount: 1,
        visitor: {
          id: 'visitor-normal',
          nickname: '小王',
          avatarUrl: 'https://img.example/w.png',
          visitIncognito: false,
        },
      },
    ]);
    prisma.userVisit.count.mockResolvedValue(2);

    const result = await service.listMyVisitors('u-1', 1, 20);
    expect(result.total).toBe(2);
    expect(result.list[0]).toMatchObject({
      nickname: '神秘访客',
      avatarUrl: null,
      accessible: false,
      isIncognito: true,
      btnText: '隐身访问',
      visitCount: 4,
    });
    expect(JSON.stringify(result.list[0])).not.toContain('visitor-secret');
    expect(JSON.stringify(result.list[0])).not.toContain('真实昵称');
    expect(result.list[1]).toMatchObject({
      userId: 'visitor-normal',
      nickname: '小王',
      avatarUrl: 'https://img.example/w.png',
      accessible: true,
      isIncognito: false,
      btnText: '查看主页',
    });
    expect(prisma.userVisit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          visitor: expect.objectContaining({
            select: expect.objectContaining({ visitIncognito: true }),
          }),
        }),
      }),
    );
  });

  it('getProfile 本人视角最近访客同样对隐身访客脱敏（无真实 userId/昵称/头像）', async () => {
    const { service, prisma } = makeFollowService();
    prisma.user.findFirst.mockResolvedValue({
      id: 'u-1',
      nickname: '本人',
      avatarUrl: null,
      gender: null,
      birthday: null,
      introduction: null,
      photos: [],
      tags: [],
      school: '',
      signature: null,
      mbti: null,
      height: null,
      weight: null,
      hometown: null,
      hobbies: [],
      numberId: 100001,
      showInfo: true,
      showVipBadge: true,
      numberIdDisplay: true,
      vipLevel: 0,
      vipExpireAt: null,
      activeCommunity: null,
    });
    prisma.userVisit.findMany.mockResolvedValue([
      {
        id: 'v-1',
        lastVisitAt,
        visitCount: 2,
        visitor: { id: 'visitor-secret', nickname: '真实昵称', avatarUrl: 'https://img.example/secret.png', visitIncognito: true },
      },
      {
        id: 'v-2',
        lastVisitAt,
        visitCount: 1,
        visitor: { id: 'visitor-normal', nickname: '小王', avatarUrl: 'https://img.example/w.png', visitIncognito: false },
      },
    ]);
    prisma.userVisit.count.mockResolvedValue(2);

    const result = await service.getProfile('u-1', 'u-1', 1, 20);
    expect(result.recentVisitors[0]).toEqual({ nickname: '神秘访客', avatarUrl: null });
    expect(JSON.stringify(result.recentVisitors[0])).not.toContain('visitor-secret');
    expect(result.recentVisitors[1]).toEqual({
      userId: 'visitor-normal',
      nickname: '小王',
      avatarUrl: 'https://img.example/w.png',
    });
    expect(result.recentVisitorCount).toBe(2);
  });

  it('getProfile 他人视角最近访客不暴露隐身访客头像', async () => {
    const { service, prisma } = makeFollowService();
    prisma.user.findFirst.mockResolvedValue({
      id: 'u-1',
      nickname: '目标',
      avatarUrl: null,
      gender: null,
      birthday: null,
      introduction: null,
      photos: [],
      tags: [],
      school: '',
      signature: null,
      mbti: null,
      height: null,
      weight: null,
      hometown: null,
      hobbies: [],
      numberId: 100001,
      showInfo: true,
      showVipBadge: true,
      numberIdDisplay: true,
      vipLevel: 0,
      vipExpireAt: null,
      activeCommunity: null,
    });
    prisma.userVisit.findMany.mockResolvedValue([
      {
        id: 'v-1',
        lastVisitAt,
        visitCount: 1,
        visitor: { id: 'visitor-secret', nickname: '真实昵称', avatarUrl: 'https://img.example/secret.png', visitIncognito: true },
      },
    ]);
    prisma.userVisit.count.mockResolvedValue(1);

    const result = await service.getProfile('viewer', 'u-1', 1, 20);
    expect(result.recentVisitors).toEqual([{ nickname: '神秘访客', avatarUrl: null }]);
    expect(JSON.stringify(result.recentVisitors)).not.toContain('secret.png');
  });

  it('隐身开关读取与持久化（服务端落 User.visitIncognito）', async () => {
    const { service, prisma } = makeFollowService();
    prisma.user.findUnique.mockResolvedValue({ visitIncognito: true });
    await expect(service.getVisitIncognito('u-1')).resolves.toEqual({ visitIncognito: true });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      select: { visitIncognito: true },
    });

    const update = jest.fn().mockResolvedValue({ visitIncognito: false });
    prisma.user.update = update;
    await expect(service.setVisitIncognito('u-1', false)).resolves.toEqual({ visitIncognito: false });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { visitIncognito: false },
      select: { visitIncognito: true },
    });
  });
});
