import { HotService } from '../src/modules/hot/hot.service';

function postRow(id: string, createdAt: Date, everTop3At: Date | null, overrides: Record<string, unknown> = {}) {
  return {
    id,
    authorId: 'u_author',
    content: `post ${id}`,
    images: [],
    videoUrl: null as string | null,
    videoCover: null as string | null,
    isAnonymous: false,
    anonName: null,
    likeCount: 1,
    viewCount: 10,
    rewardCount: 0,
    featured: false,
    pinned: false,
    createdAt,
    everTop3At,
    boardId: null,
    author: { nickname: '作者', avatarUrl: null },
    board: null,
    _count: { comments: 0 },
    ...overrides,
  };
}

function buildService(findMany: jest.Mock) {
  const prisma = { post: { findMany } };
  const community = { resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_1') };
  const publication = { postVisibilityFilter: jest.fn().mockReturnValue({}) };
  const service = new HotService(prisma as never, community as never, publication as never);
  return { service, prisma, community, publication };
}

describe('HotService history createdAt ordering/cursor (P21-04)', () => {
  const createdAt = new Date('2026-12-01T08:00:00.000Z');
  const everTop3At = new Date('2026-12-20T08:00:00.000Z');

  it('orders by createdAt desc + id desc and encodes cursor with createdAt (not everTop3At)', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([
        postRow('p_c', createdAt, everTop3At),
        postRow('p_b', createdAt, everTop3At),
        postRow('p_a', createdAt, everTop3At),
      ]);
    const { service } = buildService(findMany);

    const first = await service.history('u1', { limit: 2 });
    expect(first.list.map((item) => item.id)).toEqual(['p_c', 'p_b']);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toBeTruthy();
    expect(first.list[0]?.everTop3At).toBe(everTop3At.toISOString());
    expect(first.list[0]?.createdAt).toBe(createdAt.toISOString());

    const decoded = JSON.parse(Buffer.from(first.nextCursor!, 'base64url').toString('utf8'));
    expect(decoded).toEqual({ t: createdAt.toISOString(), id: 'p_b' });
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 3,
      }),
    );
  });

  it('uses createdAt tie-breaker on next page and keeps everTop3At snapshot filter', async () => {
    const findMany = jest.fn().mockResolvedValueOnce([postRow('p_a', createdAt, everTop3At)]);
    const { service } = buildService(findMany);
    const cursor = Buffer.from(
      JSON.stringify({ t: createdAt.toISOString(), id: 'p_b' }),
      'utf8',
    ).toString('base64url');

    const page = await service.history('u1', { limit: 2, cursor, timestamp: 1797000000 });
    expect(page.list.map((item) => item.id)).toEqual(['p_a']);
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({
      OR: [
        { createdAt: { lt: createdAt } },
        { createdAt: { equals: createdAt }, id: { lt: 'p_b' } },
      ],
    });
    expect(where.everTop3At).toEqual({
      not: null,
      lte: new Date(1797000000 * 1000),
    });
  });

  it('exposes video fields and isVideo flag on hot items', async () => {
    const findMany = jest.fn().mockResolvedValueOnce([
      postRow('p_v', createdAt, everTop3At, {
        videoUrl: 'https://example.com/v.mp4',
        videoCover: 'https://example.com/v.jpg',
        images: [],
      }),
    ]);
    const { service } = buildService(findMany);

    const res = await service.history('u1', { limit: 5 });
    expect(res.list[0]).toMatchObject({
      videoUrl: 'https://example.com/v.mp4',
      videoCover: 'https://example.com/v.jpg',
      isVideo: true,
      cover: 'https://example.com/v.jpg',
    });
  });
});
