import { SocietyService } from '../../src/modules/society/society.service';

const now = new Date('2026-12-24T10:00:00.000Z');

function societyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'soc_1',
    communityId: 'cm_default',
    name: '摄影协会',
    abbr: '摄影',
    logo: 'https://example.com/logo.png',
    coverImage: null,
    slogan: '记录校园',
    intro: '摄影协会介绍',
    category: '兴趣',
    popularity: 100,
    followerCount: 5,
    loginCode: 'code_123',
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
    members: [],
    _count: { posts: 3 },
    ...overrides,
  };
}

function buildService(overrides: Record<string, unknown> = {}, points?: unknown) {
  const prisma: Record<string, any> = {
    postLike: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    society: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
    },
    societyMember: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    societyPost: {
      create: jest.fn(),
      upsert: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    communityMember: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_uid' }) },
    post: { findFirst: jest.fn().mockResolvedValue(null) },
    activity: { findMany: jest.fn().mockResolvedValue([]) },
    activityEnrollment: { groupBy: jest.fn().mockResolvedValue([]) },
    ...overrides,
  };
  prisma.$transaction = jest.fn(async (fn: (tx: typeof prisma) => unknown) => fn(prisma));
  const community = {
    resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_default'),
  };
  const publicationPolicy = {
    isPlatformUser: jest.fn().mockResolvedValue(false),
    postVisibilityFilter: jest.fn().mockReturnValue({ marker: 'visible' }),
  };
  const moderation = {
    checkText: jest.fn().mockResolvedValue(undefined),
  };
  const service = new SocietyService(
    prisma as never,
    community as never,
    publicationPolicy as never,
    moderation as never,
    points as never,
  );
  return { service, prisma, community, publicationPolicy, moderation };
}

async function expectBiz(promise: Promise<unknown>, bizCode: number) {
  await expect(promise).rejects.toMatchObject({ bizCode });
}

describe('SocietyService (P11)', () => {
  it('list：按圈子/状态过滤，支持关键词与 onlyTracked，映射 level/postCount/canManage', async () => {
    const { service, prisma } = buildService();
    prisma.communityMember.findMany.mockResolvedValue([{ communityId: 'cm_default' }]);
    prisma.society.findMany.mockResolvedValue([
      societyRow({ members: [{ level: 2, role: 'MEMBER' }] }),
    ]);

    const res = await service.list('uid_1', {
      category: 'all',
      keyword: ' 摄影 ',
      onlyTracked: '1',
      limit: 20,
    });

    const where = prisma.society.findMany.mock.calls[0][0].where;
    expect(where.communityId).toBe('cm_default');
    expect(where.status).toBe('ACTIVE');
    expect(where.category).toBeUndefined();
    expect(where.members).toEqual({ some: { userId: 'uid_1' } });
    expect(where.OR).toEqual([
      { name: { contains: '摄影', mode: 'insensitive' } },
      { slogan: { contains: '摄影', mode: 'insensitive' } },
      { intro: { contains: '摄影', mode: 'insensitive' } },
    ]);
    expect(res.list).toHaveLength(1);
    expect(res.list[0]).toMatchObject({
      id: 'soc_1',
      postCount: 3,
      level: 2,
      canManage: true,
      loginCode: 'code_123',
    });
  });

  it('list：非管理员不下发 loginCode，canManage=false', async () => {
    const { service, prisma } = buildService();
    prisma.society.findMany.mockResolvedValue([societyRow({ communityId: 'cm_other' })]);
    const res = await service.list('uid_1', {});
    expect(res.list[0]?.canManage).toBe(false);
    expect(res.list[0]?.loginCode).toBeNull();
  });

  it('leaderboard：hot 用 popularity / track 用 followerCount', async () => {
    const { service, prisma } = buildService();
    prisma.society.findMany.mockResolvedValue([
      { id: 's1', name: 'A', logo: '', popularity: 30, followerCount: 7 },
    ]);
    const hot = await service.leaderboard('uid_1', { type: 'hot', limit: 100 });
    expect(prisma.society.findMany.mock.calls[0][0].orderBy[0]).toEqual({ popularity: 'desc' });
    expect(hot.list[0]?.score).toBe(30);
    const track = await service.leaderboard('uid_1', { type: 'track' });
    expect(prisma.society.findMany.mock.calls[1][0].orderBy[0]).toEqual({ followerCount: 'desc' });
    expect(track.list[0]?.score).toBe(7);
  });

  it('track：新关注 +1、改提醒级别不重复 +1、取消关注 -1', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow({ followerCount: 5 }));
    prisma.society.update.mockResolvedValue({ followerCount: 6 });

    const followed = await service.track('uid_1', 'soc_1', { op: 'track', level: 1 });
    expect(prisma.societyMember.create).toHaveBeenCalledWith({
      data: { societyId: 'soc_1', userId: 'uid_1', level: 1 },
    });
    expect(prisma.society.update).toHaveBeenCalledWith({
      where: { id: 'soc_1' },
      data: { followerCount: { increment: 1 } },
      select: { followerCount: true },
    });
    expect(followed).toEqual({ level: 1, followerCount: 6, tracked: true });

    // 已关注改 level=2：不增减 followerCount
    prisma.societyMember.findUnique.mockResolvedValue({ id: 'm1', role: 'MEMBER', level: 1 });
    prisma.society.findUnique.mockResolvedValue(societyRow({ followerCount: 6 }));
    prisma.society.findUniqueOrThrow = jest.fn().mockResolvedValue({ followerCount: 6 });
    const updated = await service.track('uid_1', 'soc_1', { op: 'track', level: 2 });
    expect(prisma.societyMember.update).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { level: 2 } });
    expect(updated).toEqual({ level: 2, followerCount: 6, tracked: true });

    // 取消关注：普通成员删行 -1
    prisma.societyMember.findUnique.mockResolvedValue({ id: 'm1', role: 'MEMBER', level: 2 });
    prisma.societyMember.delete.mockClear();
    prisma.society.update.mockResolvedValue({ followerCount: 5 });
    const unfollowed = await service.track('uid_1', 'soc_1', { op: 'untrack' });
    expect(prisma.societyMember.delete).toHaveBeenCalledWith({ where: { id: 'm1' } });
    expect(unfollowed).toEqual({ level: -1, followerCount: 5, tracked: false });

    // 管理员取消关注：保留成员行 level=-1（不丢 ADMIN 身份）
    prisma.societyMember.findUnique.mockResolvedValue({ id: 'm2', role: 'ADMIN', level: 1 });
    prisma.societyMember.delete.mockClear();
    prisma.societyMember.update.mockClear();
    await service.track('uid_1', 'soc_1', { op: 'untrack' });
    expect(prisma.societyMember.delete).not.toHaveBeenCalled();
    expect(prisma.societyMember.update).toHaveBeenCalledWith({ where: { id: 'm2' }, data: { level: -1 } });
  });

  it('login：登录码不匹配 71003；匹配时升级为 ADMIN 并计入关注', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow({ followerCount: 5 }));
    await expectBiz(service.login('uid_b', 'soc_1', { code: 'wrong' }), 71003);

    prisma.society.findUnique
      .mockResolvedValueOnce(societyRow({ followerCount: 5 }))
      .mockResolvedValueOnce(societyRow({ followerCount: 6, members: [{ level: 1, role: 'ADMIN' }] }));
    const res = await service.login('uid_b', 'soc_1', { code: 'code_123' });
    expect(prisma.societyMember.create).toHaveBeenCalledWith({
      data: { societyId: 'soc_1', userId: 'uid_b', role: 'ADMIN', level: 1 },
    });
    expect(prisma.society.update).toHaveBeenCalledWith({
      where: { id: 'soc_1' },
      data: { followerCount: { increment: 1 } },
    });
    expect(res.role).toBe('ADMIN');
    expect(res.society.followerCount).toBe(6);
  });

  it('login：非管理范围历史 ADMIN 仍必须校验登录码（缺失/错误 → 71003）', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    prisma.societyMember.findUnique.mockResolvedValue({ id: 'm1', role: 'ADMIN', level: 1 });
    await expectBiz(service.login('uid_b', 'soc_1', {}), 71003);
    await expectBiz(service.login('uid_b', 'soc_1', { code: 'wrong_code' }), 71003);
  });

  it('login：平台管理员/本圈管理员直接提权（免登录码）', async () => {
    const { service, prisma, publicationPolicy } = buildService();
    publicationPolicy.isPlatformUser.mockResolvedValue(true);
    prisma.society.findUnique
      .mockResolvedValueOnce(societyRow())
      .mockResolvedValueOnce(societyRow({ members: [{ level: 1, role: 'ADMIN' }] }));
    prisma.societyMember.findUnique.mockResolvedValue({ id: 'm1', role: 'MEMBER', level: 1 });
    const res = await service.login('uid_admin', 'soc_1', {});
    expect(res.role).toBe('ADMIN');
    expect(prisma.societyMember.update).toHaveBeenCalledWith({
      where: { id: 'm1' },
      data: { role: 'ADMIN', level: 1 },
    });
  });

  it('login 防爆破：同 uid+社团连续 5 次失败后锁定返回 71007；登录成功清零', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    for (let i = 0; i < 5; i += 1) {
      await expectBiz(service.login('uid_b', 'soc_1', { code: 'wrong_code' }), 71003);
    }
    await expectBiz(service.login('uid_b', 'soc_1', { code: 'code_123' }), 71007);
    const lockedLogin = await service.login('uid_b', 'soc_1', { code: 'code_123' }).catch((e) => e);
    expect(lockedLogin.bizCode).toBe(71007);
    expect(lockedLogin.getStatus()).toBe(403); // 非 429：避免被全局过滤器改写为 90001
    // 另一个社团不受该 uid+社团 锁影响
    prisma.society.findUnique.mockResolvedValue(societyRow({ id: 'soc_2' }));
    await expectBiz(service.login('uid_b', 'soc_2', { code: 'wrong_code' }), 71003);

    // 成功登录清空失败计数
    const { service: svc2, prisma: p2 } = buildService();
    p2.society.findUnique.mockResolvedValue(societyRow());
    for (let i = 0; i < 4; i += 1) {
      await expectBiz(svc2.login('uid_c', 'soc_1', { code: 'wrong_code' }), 71003);
    }
    await svc2.login('uid_c', 'soc_1', { code: 'code_123' });
    await expectBiz(svc2.login('uid_c', 'soc_1', { code: 'wrong_code' }), 71003);
  });

  it('loginList：登录码查询限流；非本圈 canManage 置 false', async () => {
    const { service, prisma } = buildService();
    prisma.society.findMany.mockResolvedValue([societyRow()]);
    const res = await service.loginList('uid_b', { code: 'code_123' });
    expect(res.list[0]?.canManage).toBe(false);
    expect(res.list[0]?.loginCode).toBeNull();

    // 无法命中的 code 连续 5 次后锁定 71007
    prisma.society.findMany.mockResolvedValue([]);
    for (let i = 0; i < 5; i += 1) {
      await expect(service.loginList('uid_b', { code: 'nope00' })).resolves.toEqual({ list: [] });
    }
    await expectBiz(service.loginList('uid_b', { code: 'nope00' }), 71007);
    const lockedList = await service.loginList('uid_b', { code: 'nope00' }).catch((e) => e);
    expect(lockedList.bizCode).toBe(71007);
    expect(lockedList.getStatus()).toBe(403);
  });

  it('create/update 文本内容安全：先取 openid 再 checkText，脏词抛 90002', async () => {
    const { service, prisma, publicationPolicy, moderation } = buildService();
    publicationPolicy.isPlatformUser.mockResolvedValue(true);
    prisma.society.create.mockResolvedValue({ id: 'soc_1' });
    prisma.society.findUnique.mockResolvedValue(societyRow());
    await service.create('uid_admin', {
      name: '摄影协会',
      abbr: '摄影',
      logo: 'logo.png',
      slogan: '招新啦',
      intro: '社团介绍',
      category: '兴趣',
      communityId: 'cm_default',
    });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'uid_admin' }, select: { openid: true } });
    expect(moderation.checkText).toHaveBeenCalledWith(expect.stringContaining('摄影协会'), 'openid_uid');
    expect(moderation.checkText.mock.calls[0][0]).toContain('兴趣');

    const risky = Object.assign(new Error('内容包含违规信息，请修改后重试'), { bizCode: 90002 });
    moderation.checkText.mockRejectedValueOnce(risky);
    await expectBiz(service.update('uid_admin', 'soc_1', { name: '违规词', slogan: '违规口号' }), 90002);
    expect(prisma.society.update).not.toHaveBeenCalled();
  });

  it('create/update：非管理员 71004；登录码重复 71005；平台管理员可创建', async () => {
    const { service, prisma, publicationPolicy } = buildService();
    await expectBiz(
      service.create('uid_b', { name: '社团', logo: 'x', loginCode: 'dup' }),
      71004,
    );

    publicationPolicy.isPlatformUser.mockResolvedValue(true);
    prisma.society.findUnique.mockResolvedValue({ id: 'other' });
    await expectBiz(service.create('uid_admin', { name: '社团', logo: 'x', loginCode: 'dup' }), 71005);

    prisma.society.findUnique
      .mockResolvedValueOnce(societyRow({ members: [{ level: -1, role: 'MEMBER' }] })); // detail（无登录码跳过占用检查）
    prisma.society.create.mockResolvedValue({ id: 'soc_1' });
    const created = await service.create('uid_admin', {
      name: ' 新社团 ',
      logo: 'logo.png',
      communityId: 'cm_default',
    });
    expect(prisma.society.create.mock.calls[0][0].data.name).toBe('新社团');
    expect(created.id).toBe('soc_1');

    // update 非管理员
    publicationPolicy.isPlatformUser.mockResolvedValue(false);
    prisma.society.findUnique.mockResolvedValue(societyRow());
    await expectBiz(service.update('uid_b', 'soc_1', { name: 'x' }), 71004);
  });

  it('listPosts：复用可见性过滤；相册过滤会过滤带图帖；热门按 likeCount 倒序', async () => {
    const { service, prisma, publicationPolicy } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    prisma.societyPost.count.mockResolvedValue(1);
    prisma.societyPost.findMany.mockResolvedValue([
      {
        post: {
          id: 'p1',
          content: '社团帖子',
          images: ['img1'],
          createdAt: now,
          likeCount: 9,
          isAnonymous: false,
          author: { id: 'u1', nickname: '作者', avatarUrl: null },
          board: { name: '校园' },
          _count: { comments: 2 },
        },
      },
    ]);

    const res = await service.listPosts('uid_1', 'soc_1', { type: 'photo', sort: 'hot', page: 1, pageSize: 10 });
    const call = prisma.societyPost.findMany.mock.calls[0][0];
    expect(call.where.post).toMatchObject({
      status: 'APPROVED',
      deletedAt: null,
      visibility: 'PUBLIC',
      images: { isEmpty: false },
      AND: [{ marker: 'visible' }],
    });
    expect(publicationPolicy.postVisibilityFilter).toHaveBeenCalledWith('cm_default');
    expect(call.orderBy[0]).toEqual({ post: { likeCount: 'desc' } });
    expect(call.include.post.select.isAnonymous).toBe(true);
    expect(res.list[0]).toMatchObject({
      id: 'p1',
      likeCount: 9,
      commentCount: 2,
      authorNickname: '作者',
      boardName: '校园',
    });
    expect(res.hasMore).toBe(false);
  });

  it('listPosts 匿名帖去匿名化：authorId/nickname/avatar 全部返回 null', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    prisma.societyPost.count.mockResolvedValue(1);
    prisma.societyPost.findMany.mockResolvedValue([
      {
        post: {
          id: 'p_anon',
          content: '匿名帖',
          images: [],
          createdAt: now,
          likeCount: 1,
          isAnonymous: true,
          author: { id: 'secret_uid', nickname: '真实昵称', avatarUrl: 'https://example.com/secret.png' },
          board: null,
          _count: { comments: 0 },
        },
      },
    ]);
    const res = await service.listPosts('uid_1', 'soc_1', {});
    expect(res.list[0]).toMatchObject({
      id: 'p_anon',
      authorId: null,
      authorNickname: null,
      authorAvatarUrl: null,
    });
    expect(JSON.stringify(res.list[0])).not.toContain('secret_uid');
    expect(JSON.stringify(res.list[0])).not.toContain('真实昵称');
  });

  it('attachPost：不可见帖子 71006；非作者且非管理员 71002；作者可关联', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    await expectBiz(service.attachPost('uid_1', 'soc_1', 'missing'), 71006);

    prisma.post.findFirst.mockResolvedValue({ id: 'p1', authorId: 'uid_other' });
    await expectBiz(service.attachPost('uid_1', 'soc_1', 'p1'), 71002);

    prisma.post.findFirst.mockResolvedValue({ id: 'p1', authorId: 'uid_1' });
    const res = await service.attachPost('uid_1', 'soc_1', 'p1');
    expect(res).toEqual({ attached: true });
    expect(prisma.post.findFirst.mock.calls[0][0].where.isAnonymous).toBe(false);
    expect(prisma.societyPost.upsert).toHaveBeenCalledWith({
      where: { societyId_postId: { societyId: 'soc_1', postId: 'p1' } },
      create: { societyId: 'soc_1', postId: 'p1' },
      update: {},
    });
  });

  it('activityFeed：仅返回挂社团活动，带社团名与已审核报名数；societyId 可选筛选', async () => {
    const { service, prisma } = buildService();
    prisma.activity.findMany.mockResolvedValue([
      {
        id: 'act_1',
        societyId: 'soc_1',
        title: '社团招新',
        coverImage: 'c.jpg',
        description: '招新  介绍\n第二行',
        format: 'OFFLINE',
        startTime: now,
        endTime: null,
        status: 'PUBLISHED',
      },
    ]);
    prisma.society.findMany.mockResolvedValue([{ id: 'soc_1', name: '摄影协会' }]);
    prisma.activityEnrollment.groupBy.mockResolvedValue([
      { activityId: 'act_1', _count: { _all: 3 } },
    ]);

    const res = await service.activityFeed('uid_1', { societyId: 'soc_1' });
    const where = prisma.activity.findMany.mock.calls[0][0].where;
    expect(where.societyId).toBe('soc_1');
    expect(where.society).toEqual({ status: 'ACTIVE' });
    expect(res.list[0]).toMatchObject({
      id: 'act_1',
      societyName: '摄影协会',
      summary: '招新 介绍 第二行',
      approvedCount: 3,
    });
  });

  it('listActivities：只查该社团可见活动', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    const res = await service.listActivities('soc_1');
    const where = prisma.activity.findMany.mock.calls[0][0].where;
    expect(where.societyId).toBe('soc_1');
    expect(where.OR).toEqual([
      { scope: 'PLATFORM' },
      { scope: 'COMMUNITY', communityId: 'cm_default' },
    ]);
    expect(res.list).toEqual([]);
  });

  // ===== P24-05 社团运营后台与流水 =====

  it('P24-05 detail：社团后台 ADMIN 可管理（canManage=true / loginCode 下发）；停用社团仍 71001', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    prisma.societyMember.findUnique.mockResolvedValue({ role: 'ADMIN' });
    const res = await service.detail('uid_admin', 'soc_1');
    expect(res.canManage).toBe(true);
    expect(res.loginCode).toBe('code_123');

    prisma.society.findUnique.mockResolvedValue(societyRow({ status: 'DISABLED' }));
    await expectBiz(service.detail('uid_admin', 'soc_1'), 71001);
  });

  it('P24-05 managed：平台管理员返回全部 ACTIVE + memberCount；非管理用户空列表', async () => {
    const { service, prisma, publicationPolicy } = buildService();
    publicationPolicy.isPlatformUser.mockResolvedValue(true);
    prisma.society.findMany.mockResolvedValue([
      societyRow({
        members: [{ level: 1, role: 'ADMIN' }],
        _count: { posts: 2, members: 5 },
      }),
    ]);
    const res = await service.managed('uid_platform', {});
    const where = prisma.society.findMany.mock.calls[0][0].where;
    expect(where).toEqual({ status: 'ACTIVE' });
    expect(res.list[0]).toMatchObject({
      id: 'soc_1',
      postCount: 2,
      memberCount: 5,
      canManage: true,
    });
  });

  it('P24-05 managed：圈子管理员含所管圈社团；社团 ADMIN 含其管理社团；普通用户空', async () => {
    const { service, prisma } = buildService();
    prisma.communityMember.findMany.mockResolvedValue([{ communityId: 'cm_managed' }]);
    prisma.societyMember.findMany.mockResolvedValue([{ societyId: 'soc_admin' }]);
    prisma.society.findMany
      .mockResolvedValueOnce([{ id: 'soc_cm' }])
      .mockResolvedValueOnce([
        societyRow({ id: 'soc_cm', members: [], _count: { posts: 1, members: 3 } }),
        societyRow({ id: 'soc_admin', members: [], _count: { posts: 0, members: 1 } }),
      ]);
    const res = await service.managed('uid_community_admin', {});
    const mainCall = prisma.society.findMany.mock.calls[1][0];
    expect(mainCall.where).toEqual({ status: 'ACTIVE', id: { in: ['soc_admin', 'soc_cm'] } });
    expect(res.list.map((s) => s.id)).toEqual(['soc_cm', 'soc_admin']);
    expect(res.list.every((s) => s.canManage)).toBe(true);

    // 普通用户：无管理圈子、无 ADMIN 成员
    const { service: svc2, prisma: p2 } = buildService();
    p2.society.findMany.mockResolvedValue([]);
    const empty = await svc2.managed('uid_normal', {});
    expect(p2.society.findMany.mock.calls[0][0].where).toEqual({ status: 'ACTIVE', id: { in: [] } });
    expect(empty.list).toEqual([]);
  });

  it('P24-05 stream：sort=hot/time 排序 + 游标分页 + 复用可见性过滤 + 匿名帖去匿名化', async () => {
    const { service, prisma, publicationPolicy } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    const rows = [
      {
        post: {
          id: 'p1',
          content: '热帖1',
          images: ['a.jpg'],
          createdAt: now,
          likeCount: 9,
          isAnonymous: false,
          author: { id: 'u1', nickname: '作者', avatarUrl: null },
          board: { name: '校园' },
          _count: { comments: 2 },
        },
      },
      {
        post: {
          id: 'p2',
          content: '匿名帖',
          images: [],
          createdAt: now,
          likeCount: 8,
          isAnonymous: true,
          author: { id: 'secret', nickname: '真名', avatarUrl: 'secret.png' },
          board: null,
          _count: { comments: 0 },
        },
      },
      {
        post: {
          id: 'p3',
          content: '多出的分页探测行',
          images: [],
          createdAt: now,
          likeCount: 7,
          isAnonymous: false,
          author: { id: 'u3', nickname: '作者3', avatarUrl: null },
          board: null,
          _count: { comments: 0 },
        },
      },
    ];
    prisma.societyPost.findMany.mockResolvedValueOnce(rows);
    const first = await service.stream('uid_1', 'soc_1', { sort: 'hot', limit: 2 });
    const call = prisma.societyPost.findMany.mock.calls[0][0];
    expect(call.where.post).toMatchObject({
      status: 'APPROVED',
      deletedAt: null,
      visibility: 'PUBLIC',
      AND: [{ marker: 'visible' }],
    });
    expect(publicationPolicy.postVisibilityFilter).toHaveBeenCalledWith('cm_default');
    expect(call.orderBy[0]).toEqual({ post: { likeCount: 'desc' } });
    expect(call.orderBy[1]).toEqual({ post: { createdAt: 'desc' } });
    expect(call.skip).toBe(0);
    expect(call.take).toBe(3);
    expect(first.list.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toBe('2');
    expect(first.list[1]).toMatchObject({ authorId: null, authorNickname: null, authorAvatarUrl: null });
    expect(JSON.stringify(first.list[1])).not.toContain('secret');

    prisma.societyPost.findMany.mockResolvedValueOnce([rows[2]]);
    const second = await service.stream('uid_1', 'soc_1', { sort: 'time', cursor: '2', limit: 2 });
    const call2 = prisma.societyPost.findMany.mock.calls[1][0];
    expect(call2.orderBy[0]).toEqual({ post: { createdAt: 'desc' } });
    expect(call2.skip).toBe(2);
    expect(second).toMatchObject({ hasMore: false, nextCursor: null });
    expect(second.list.map((p) => p.id)).toEqual(['p3']);
  });

  it('P26-W3 stream：填充 liked/isAuthor/admireCount/admireTotal/admired（复用帖子点赞 + 人品赞赏）', async () => {
    const points = {
      getAdmireStatsMap: jest.fn().mockResolvedValue(
        new Map([
          ['p1', { count: 2, total: 30, admired: true }],
        ]),
      ),
    };
    const { service, prisma } = buildService({}, points);
    prisma.society.findUnique.mockResolvedValue(societyRow());
    prisma.postLike.findMany.mockResolvedValue([{ postId: 'p1' }]);
    prisma.societyPost.findMany.mockResolvedValue([
      {
        post: {
          id: 'p1',
          content: '我的帖子',
          images: [],
          createdAt: now,
          likeCount: 3,
          isAnonymous: false,
          author: { id: 'uid_1', nickname: '我', avatarUrl: null },
          board: null,
          _count: { comments: 0 },
        },
      },
      {
        post: {
          id: 'p2',
          content: '他人帖子',
          images: [],
          createdAt: now,
          likeCount: 0,
          isAnonymous: false,
          author: { id: 'uid_2', nickname: '他人', avatarUrl: null },
          board: null,
          _count: { comments: 0 },
        },
      },
    ]);

    const res = await service.stream('uid_1', 'soc_1', { sort: 'hot', limit: 10 });
    expect(prisma.postLike.findMany).toHaveBeenCalledWith({
      where: { userId: 'uid_1', postId: { in: ['p1', 'p2'] } },
      select: { postId: true },
    });
    expect(points.getAdmireStatsMap).toHaveBeenCalledWith('POST', ['p1', 'p2'], 'uid_1');
    expect(res.list[0]).toMatchObject({
      id: 'p1',
      liked: true,
      isAuthor: true,
      admireCount: 2,
      admireTotal: 30,
      admired: true,
    });
    expect(res.list[1]).toMatchObject({
      id: 'p2',
      liked: false,
      isAuthor: false,
      admireCount: 0,
      admireTotal: 0,
      admired: false,
    });
  });

  it('P24-05 stream：非法游标按 0 处理；社团不存在/停用 71001', async () => {
    const { service, prisma } = buildService();
    prisma.society.findUnique.mockResolvedValue(societyRow());
    prisma.societyPost.findMany.mockResolvedValue([]);
    await service.stream('uid_1', 'soc_1', { cursor: 'not-a-number', limit: 100 as never });
    expect(prisma.societyPost.findMany.mock.calls[0][0].skip).toBe(0);
    expect(prisma.societyPost.findMany.mock.calls[0][0].take).toBe(31);

    prisma.society.findUnique.mockResolvedValue(null);
    await expectBiz(service.stream('uid_1', 'missing', {}), 71001);
  });

  it('P24-05 loginList：社团 ADMIN 无 code 列表 canManage=true', async () => {
    const { service, prisma } = buildService();
    prisma.societyMember.findMany.mockResolvedValue([{ societyId: 'soc_1' }]);
    prisma.society.findMany.mockResolvedValue([societyRow({ members: [{ level: 1, role: 'ADMIN' }] })]);
    const res = await service.loginList('uid_admin', {});
    expect(res.list[0]?.canManage).toBe(true);
  });
});
