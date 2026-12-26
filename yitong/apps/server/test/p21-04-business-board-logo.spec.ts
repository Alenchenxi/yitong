import { ConfessionService } from '../src/modules/confession/confession.service';
import { HotService } from '../src/modules/hot/hot.service';

function buildHotService() {
  const boards = [
    { id: 'bd_1', name: '情感', logo: 'https://cdn.example.com/bd/logo.png', sortOrder: 0, group: { id: 'bg_1', name: '投稿' } },
    { id: 'bd_2', name: '闲聊', logo: null, sortOrder: 1, group: { id: 'bg_1', name: '投稿' } },
  ];
  const prisma = {
    board: {
      findMany: jest.fn().mockResolvedValueOnce(boards).mockResolvedValueOnce([]),
    },
    post: {
      groupBy: jest.fn().mockResolvedValue([]),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const community = { resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_1') };
  const publication = { postVisibilityFilter: jest.fn().mockReturnValue({}) };
  const service = new HotService(prisma as never, community as never, publication as never);
  return { service, prisma };
}

describe('P21-04 热门版块 logo 透出', () => {
  it('boards 返回版块 logo，缺省为 null，并保持排序/活跃度字段', async () => {
    const { service, prisma } = buildHotService();
    const res = await service.boards('u1', { limit: 10 });
    expect(res.list).toHaveLength(2);
    const byId = new Map(res.list.map((item) => [item.id, item]));
    expect(byId.get('bd_1')?.logo).toBe('https://cdn.example.com/bd/logo.png');
    expect(byId.get('bd_2')?.logo).toBeNull();
    expect(prisma.board.findMany.mock.calls[0][0].select).toMatchObject({ logo: true, name: true });
    expect(byId.get('bd_1')).toMatchObject({ activityScore: 0, lastPostContent: null });
  });
});

describe('P21-04 热搜词 business 标记透出', () => {
  it('hotKeywords 返回 isBusiness 且查询 select 含该字段', async () => {
    const prisma = {
      hotSearch: {
        findMany: jest.fn().mockResolvedValue([
          { keyword: '火锅', count: 8, isBusiness: true },
          { keyword: '考研', count: 5, isBusiness: false },
        ]),
      },
    };
    const service = new ConfessionService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const res = await service.hotKeywords();
    expect(res.list).toEqual([
      { keyword: '火锅', count: 8, isBusiness: true },
      { keyword: '考研', count: 5, isBusiness: false },
    ]);
    expect(prisma.hotSearch.findMany.mock.calls[0][0].select).toEqual({
      keyword: true,
      count: true,
      isBusiness: true,
    });
  });
});
