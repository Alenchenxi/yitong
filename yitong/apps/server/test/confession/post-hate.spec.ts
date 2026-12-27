import { ConfessionService } from '../../src/modules/confession/confession.service';

function buildService() {
  const prisma: Record<string, any> = {
    post: {
      findFirst: jest.fn().mockResolvedValue({ id: 'post_1' }),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    postLike: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'l1' }),
      delete: jest.fn().mockResolvedValue({ id: 'l1' }),
    },
    postHate: {
      findUnique: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'h1' }),
      delete: jest.fn().mockResolvedValue({ id: 'h1' }),
    },
  };
  prisma.$transaction = jest.fn(async (arg: unknown) => {
    if (Array.isArray(arg)) return Promise.all(arg);
    return (arg as (tx: typeof prisma) => unknown)(prisma);
  });
  const community = {
    getActiveCommunityId: jest.fn().mockResolvedValue('cm_default'),
    resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_default'),
  };
  const publicationPolicy = {
    postVisibilityFilter: jest.fn().mockReturnValue({ marker: 'visible' }),
    assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ConfessionService(
    prisma as never,
    { checkText: jest.fn(), checkImage: jest.fn() } as never,
    { create: jest.fn(), createFromActor: jest.fn() } as never,
    community as never,
    publicationPolicy as never,
    { schedule: jest.fn() } as never,
  );
  return { service, prisma, publicationPolicy };
}

describe('P27 帖子踩/反对（POST /posts/:id/hate）', () => {
  it('首次踩：写入 PostHate 并 hateCount +1，返回 hated/hateCount', async () => {
    const { service, prisma, publicationPolicy } = buildService();
    prisma.postHate.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'h1' });
    prisma.post.findUnique.mockResolvedValueOnce({ hateCount: 1 });

    const res = await service.toggleHate('u1', 'post_1');

    expect(res).toEqual({ hated: true, hateCount: 1 });
    expect(prisma.postHate.create).toHaveBeenCalledWith({ data: { postId: 'post_1', userId: 'u1' } });
    expect(prisma.post.update).toHaveBeenCalledWith({
      where: { id: 'post_1' },
      data: { hateCount: { increment: 1 } },
    });
    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'post_1',
          status: 'APPROVED',
          deletedAt: null,
          visibility: 'PUBLIC',
        }),
      }),
    );
    expect(publicationPolicy.assertCommunityInteractionAllowed).toHaveBeenCalledWith('u1', 'cm_default');
  });

  it('重复踩（toggle）：删除 PostHate 并 hateCount -1，计数不低于 0', async () => {
    const { service, prisma } = buildService();
    prisma.postHate.findUnique
      .mockResolvedValueOnce({ id: 'h1' })
      .mockResolvedValueOnce(null);
    prisma.post.findUnique.mockResolvedValueOnce({ hateCount: 0 });

    const res = await service.toggleHate('u1', 'post_1');

    expect(res).toEqual({ hated: false, hateCount: 0 });
    expect(prisma.postHate.delete).toHaveBeenCalledWith({ where: { id: 'h1' } });
    expect(prisma.post.update).toHaveBeenCalledWith({
      where: { id: 'post_1' },
      data: { hateCount: { decrement: 1 } },
    });
  });

  it('不可见/已删/未审核帖子抛 20003 且不写库', async () => {
    const { service, prisma } = buildService();
    prisma.post.findFirst.mockResolvedValueOnce(null);
    await expect(service.toggleHate('u1', 'hidden')).rejects.toMatchObject({ bizCode: 20003 });
    expect(prisma.postHate.create).not.toHaveBeenCalled();
    expect(prisma.postHate.delete).not.toHaveBeenCalled();
  });

  it('PostVo 透出 hateCount/hated（帖子映射）', () => {
    const { service } = buildService();
    const post = {
      id: 'post_1',
      circleId: 'c1',
      authorId: 'author_1',
      anonName: null,
      isAnonymous: false,
      content: '帖子内容',
      images: [],
      tags: [],
      videoUrl: null,
      videoCover: null,
      likeCount: 3,
      hateCount: 2,
      shareCount: 0,
      viewCount: 5,
      visibility: 'PUBLIC',
      status: 'APPROVED',
      publisherScope: 'COMMUNITY',
      pinned: false,
      featured: false,
      boostUntil: null,
      publishAt: null,
      allowComment: true,
      createdAt: new Date('2026-12-27T00:00:00.000Z'),
      updatedAt: new Date('2026-12-27T00:00:00.000Z'),
      editedAt: null,
      boardId: null,
      peizhenInfo: null,
      tradeStatus: null,
      rewardCount: 0,
      rewardAmount: { toString: () => '0' },
      author: { id: 'author_1', nickname: '作者', avatarUrl: null },
      _count: { comments: 1 },
      postLikes: [],
      postHates: [{ id: 'h1' }],
      board: null,
      vote: null,
    };
    const vo = (service as any).toPostVo(post);
    expect(vo.hateCount).toBe(2);
    expect(vo.hated).toBe(true);
  });

  it('PostController 暴露 POST /posts/:id/hate（需登录）', () => {
    const { service } = buildService();
    const controller = new (require('../../src/modules/confession/confession.controller').ConfessionController)(
      service,
      { resolveReportReason: jest.fn() },
      {},
    );
    const spy = jest.spyOn(service, 'toggleHate').mockResolvedValue({ hated: true, hateCount: 1 });
    const req = { user: { uid: 'u1' } } as never;
    return controller.hate('post_1', req).then((res: any) => {
      expect(spy).toHaveBeenCalledWith('u1', 'post_1');
      expect(res).toMatchObject({ code: 0, data: { hated: true, hateCount: 1 } });
    });
  });
});
