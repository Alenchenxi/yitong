import { SocietyService } from '../../src/modules/society/society.service';

const now = new Date('2026-12-27T10:00:00.000Z');

function buildService() {
  const prisma: Record<string, any> = {
    society: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'soc_1',
        communityId: 'cm_default',
        name: '摄影协会',
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      }),
    },
    societyPost: {
      findMany: jest.fn().mockResolvedValue([
        {
          post: {
            id: 'p1',
            content: '帖子一',
            images: [],
            createdAt: now,
            likeCount: 2,
            hateCount: 4,
            isAnonymous: false,
            author: { id: 'u1', nickname: '甲', avatarUrl: null },
            board: null,
            _count: { comments: 0 },
          },
        },
        {
          post: {
            id: 'p2',
            content: '帖子二',
            images: [],
            createdAt: now,
            likeCount: 0,
            hateCount: 1,
            isAnonymous: false,
            author: { id: 'u2', nickname: '乙', avatarUrl: null },
            board: null,
            _count: { comments: 0 },
          },
        },
      ]),
    },
    postLike: { findMany: jest.fn().mockResolvedValue([]) },
    postHate: { findMany: jest.fn().mockResolvedValue([{ postId: 'p1' }]) },
  };
  const community = { resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_default') };
  const publicationPolicy = {
    isPlatformUser: jest.fn().mockResolvedValue(false),
    postVisibilityFilter: jest.fn().mockReturnValue({ marker: 'visible' }),
  };
  const moderation = { checkText: jest.fn() };
  const service = new SocietyService(
    prisma as never,
    community as never,
    publicationPolicy as never,
    moderation as never,
  );
  return { service, prisma };
}

describe('P27 社团流水踩/反对态', () => {
  it('stream 批量查询当前用户踩态并透出 hateCount/hated', async () => {
    const { service, prisma } = buildService();
    const res = await service.stream('u1', 'soc_1', { sort: 'hot', limit: 10 });

    expect(prisma.postHate.findMany).toHaveBeenCalledWith({
      where: { userId: 'u1', postId: { in: ['p1', 'p2'] } },
      select: { postId: true },
    });
    expect(res.list[0]).toMatchObject({ id: 'p1', hateCount: 4, hated: true });
    expect(res.list[1]).toMatchObject({ id: 'p2', hateCount: 1, hated: false });
  });

  it('postHate 缺失字段时回落 0/false（兼容旧数据）', async () => {
    const { service, prisma } = buildService();
    prisma.postHate.findMany.mockResolvedValue([]);
    prisma.societyPost.findMany.mockResolvedValue([
      {
        post: {
          id: 'p3',
          content: '旧帖',
          images: [],
          createdAt: now,
          likeCount: 0,
          isAnonymous: false,
          author: { id: 'u1', nickname: '甲', avatarUrl: null },
          board: null,
          _count: { comments: 0 },
        },
      },
    ]);
    const res = await service.stream('u1', 'soc_1', { sort: 'time', limit: 10 });
    expect(res.list[0]).toMatchObject({ id: 'p3', hateCount: 0, hated: false });
  });
});
