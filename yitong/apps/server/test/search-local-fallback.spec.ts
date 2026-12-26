import { SearchService } from '../src/modules/search/search.service';

function buildService() {
  const prisma: Record<string, any> = {
    society: { findMany: jest.fn().mockResolvedValue([]) },
    jobPost: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const moderation = {};
  const confession = {
    searchPostsForAggregate: jest.fn(),
    recordSearchKeyword: jest.fn().mockResolvedValue(undefined),
  };
  const community = { resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_1') };
  const jobVisibility = { buildFilters: jest.fn().mockReturnValue([]) };
  const service = new SearchService(
    prisma as never,
    moderation as never,
    confession as never,
    community as never,
    jobVisibility as never,
  );
  return { service, prisma, confession, community, jobVisibility };
}

describe('SearchService local empty fallback to all (P21-04)', () => {
  it('falls back to all for post types when local first page is empty', async () => {
    const { service, confession } = buildService();
    confession.searchPostsForAggregate
      .mockResolvedValueOnce({ list: [], nextCursor: null, hasMore: false })
      .mockResolvedValueOnce({
        list: [{ id: 'p_all' }],
        nextCursor: 'cursor_all',
        hasMore: true,
      });

    const res = await service.searchResult('u1', {
      q: '火锅',
      type: 'timeline',
      range: 'local',
      sort: 'time',
    } as never);

    expect(res.range).toBe('local');
    expect(res.localFallback).toBe(true);
    expect(res.list.map((item) => (item as { id: string }).id)).toEqual(['p_all']);
    expect(res.nextCursor).toBe('cursor_all');
    const allCall = confession.searchPostsForAggregate.mock.calls[1][3];
    expect(allCall).toMatchObject({ range: 'all', skipRecordSearch: true });
    expect(allCall.cursor).toBeUndefined();
  });

  it('does not fall back when local has results or when paginating with cursor', async () => {
    const { service, confession } = buildService();
    confession.searchPostsForAggregate.mockResolvedValue({
      list: [{ id: 'p_local' }],
      nextCursor: null,
      hasMore: false,
    });

    const withLocal = await service.searchResult('u1', {
      q: '火锅',
      type: 'timeline',
      range: 'local',
    } as never);
    expect(withLocal.localFallback).toBeUndefined();
    expect(confession.searchPostsForAggregate).toHaveBeenCalledTimes(1);

    confession.searchPostsForAggregate.mockClear();
    confession.searchPostsForAggregate.mockResolvedValue({ list: [], nextCursor: null, hasMore: false });
    const withCursor = await service.searchResult('u1', {
      q: '火锅',
      type: 'timeline',
      range: 'local',
      cursor: 'some-cursor',
    } as never);
    expect(withCursor.localFallback).toBeUndefined();
    expect(confession.searchPostsForAggregate).toHaveBeenCalledTimes(1);
  });

  it('falls back to all for society when local is empty', async () => {
    const { service, prisma } = buildService();
    prisma.society.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 's1',
          name: '摄影社',
          logo: '',
          slogan: null,
          category: '兴趣',
          popularity: 1,
          followerCount: 1,
          _count: { posts: 1 },
        },
      ]);

    const res = await service.searchResult('u1', {
      q: '摄影',
      type: 'society',
      range: 'local',
    } as never);
    expect(res.localFallback).toBe(true);
    expect((res.list[0] as { id: string }).id).toBe('s1');
  });

  it('falls back to all for job when local is empty and records keyword once', async () => {
    const { service, prisma, confession } = buildService();
    prisma.jobPost.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'j1',
          title: '家教',
          description: '小学数学',
          salary: '100/时',
          location: '温州',
          publisherName: null,
          publisherScope: 'COMMUNITY',
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
          merchant: { shopName: '机构' },
        },
      ]);

    const res = await service.searchResult('u1', {
      q: '家教',
      type: 'job',
      range: 'local',
    } as never);
    expect(res.localFallback).toBe(true);
    expect((res.list[0] as { id: string }).id).toBe('j1');
    expect(confession.recordSearchKeyword).toHaveBeenCalledTimes(1);
  });
});
