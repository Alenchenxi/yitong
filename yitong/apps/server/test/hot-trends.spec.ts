import { HotService } from '../src/modules/hot/hot.service';

function buildService(overrides: {
  prisma?: Record<string, unknown>;
  appConfigValue?: unknown;
} = {}) {
  const appConfigValue = overrides.appConfigValue ?? null;
  const prisma: any = {
    appConfig: {
      findUnique: jest.fn().mockResolvedValue(appConfigValue === null ? null : { value: appConfigValue }),
    },
    topic: { findMany: jest.fn().mockResolvedValue([]) },
    post: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
    activity: { findMany: jest.fn().mockResolvedValue([]) },
    activityInterest: { groupBy: jest.fn().mockResolvedValue([]) },
    activityEnrollment: { groupBy: jest.fn().mockResolvedValue([]) },
    community: { findMany: jest.fn().mockResolvedValue([]) },
    ...(overrides.prisma ?? {}),
  };
  const community = { resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_cur') };
  const publication = { postVisibilityFilter: jest.fn().mockReturnValue({ VISIBLE_FILTER: true }) };
  const service = new HotService(prisma as never, community as never, publication as never);
  return { service, prisma, community, publication };
}

describe('P23-01 趋势榜单：热门话题 / 热门活动 / 热门圈子', () => {
  describe('computeHeat 统一热度权重', () => {
    it('like×3 + comment×2 + view×0.1 + reward×5 + featured10 + pinned8，保留 1 位小数', () => {
      const { service } = buildService();
      expect(service.computeHeat({
        likeCount: 10,
        commentCount: 5,
        viewCount: 20,
        rewardCount: 2,
        featured: true,
        pinned: true,
      })).toBe(70);
      expect(service.computeHeat({
        likeCount: 0,
        commentCount: 0,
        viewCount: 1,
        rewardCount: 0,
        featured: false,
        pinned: false,
      })).toBe(0.1);
      expect(service.computeHeat({
        likeCount: 1,
        commentCount: 0,
        viewCount: 13,
        rewardCount: 0,
        featured: false,
        pinned: false,
      })).toBe(4.3);
    });
  });

  describe('GET /hot/topics（热门话题）', () => {
    const now = Date.now();
    const recent = new Date(now - 24 * 3600 * 1000);
    const old = new Date(now - 10 * 24 * 3600 * 1000);

    it('按近 7 天帖子热度聚合排序；可见性口径走 APPROVED/PUBLIC/未删除 + postVisibilityFilter；空数据返回空', async () => {
      const { service, prisma, community, publication } = buildService();
      prisma.topic.findMany.mockResolvedValue([
        { id: 't1', name: '校园生活', description: null, coverUrl: null, sortOrder: 1 },
        { id: 't2', name: '学习打卡', description: 'd', coverUrl: 'c', sortOrder: 2 },
        { id: 't3', name: '空话题', description: null, coverUrl: null, sortOrder: 3 },
      ]);
      prisma.post.findMany.mockResolvedValue([
        // t1: 近 7 天 1 帖 heat = 2*3 + 1*2 + 10*0.1 = 9
        { id: 'p1', topicId: 't1', createdAt: recent, likeCount: 2, viewCount: 10, rewardCount: 0, featured: false, pinned: false, _count: { comments: 1 } },
        // t1: 旧帖只计总数不参与热度
        { id: 'p2', topicId: 't1', createdAt: old, likeCount: 100, viewCount: 0, rewardCount: 0, featured: true, pinned: true, _count: { comments: 100 } },
        // t2: 近 7 天 2 帖 heat = (5*3 + 0.1*10=0.1? view 10) -> 15.1? use simple: 3*3 + 18*0.1 = 10.8 and 1*3=3 -> 13.8
        { id: 'p3', topicId: 't2', createdAt: recent, likeCount: 3, viewCount: 18, rewardCount: 0, featured: false, pinned: false, _count: { comments: 0 } },
        { id: 'p4', topicId: 't2', createdAt: recent, likeCount: 1, viewCount: 0, rewardCount: 0, featured: false, pinned: false, _count: { comments: 0 } },
      ]);

      const res = await service.topics('u1', { communityId: 'cm_cur', limit: 10 });

      expect(community.resolveFeedCommunityId).toHaveBeenCalledWith('u1', 'cm_cur');
      const postWhere = prisma.post.findMany.mock.calls[0][0].where;
      expect(postWhere).toMatchObject({
        status: 'APPROVED',
        visibility: 'PUBLIC',
        deletedAt: null,
      });
      expect(postWhere.topicId).toEqual({ in: ['t1', 't2', 't3'] });
      expect(Array.isArray(postWhere.AND)).toBe(true);
      expect(publication.postVisibilityFilter).toHaveBeenCalledWith('cm_cur');
      expect(postWhere.AND[0]).toEqual({ VISIBLE_FILTER: true });

      expect(res.list.map((t) => t.id)).toEqual(['t2', 't1']);
      expect(res.list[0]).toMatchObject({
        id: 't2',
        name: '学习打卡',
        postCount: 2,
        recentPostCount: 2,
        heat: 13.8,
        pinned: false,
      });
      expect(res.list[1]).toMatchObject({
        id: 't1',
        postCount: 2,
        recentPostCount: 1,
        heat: 9,
      });
    });

    it('limit 截断；空话题（当前圈无可见帖）不返回', async () => {
      const { service, prisma } = buildService();
      prisma.topic.findMany.mockResolvedValue([
        { id: 't1', name: 'A', description: null, coverUrl: null, sortOrder: 1 },
        { id: 't2', name: 'B', description: null, coverUrl: null, sortOrder: 2 },
      ]);
      prisma.post.findMany.mockResolvedValue([
        { id: 'p1', topicId: 't1', createdAt: recent, likeCount: 2, viewCount: 0, rewardCount: 0, featured: false, pinned: false, _count: { comments: 0 } },
        { id: 'p2', topicId: 't2', createdAt: recent, likeCount: 9, viewCount: 0, rewardCount: 0, featured: false, pinned: false, _count: { comments: 0 } },
      ]);
      const res = await service.topics('u1', { limit: 1 });
      expect(res.list.map((t) => t.id)).toEqual(['t2']);
    });

    it('无已发布话题 → 空列表且不查帖子', async () => {
      const { service, prisma } = buildService();
      prisma.topic.findMany.mockResolvedValue([]);
      const res = await service.topics('u1', { limit: 10 });
      expect(res).toEqual({ list: [] });
      expect(prisma.post.findMany).not.toHaveBeenCalled();
    });

    it('AppConfig hot.trend_pinned.topics 置顶优先并带 pinned 标记', async () => {
      const { service, prisma } = buildService({
        appConfigValue: JSON.stringify({ topics: ['t_low', 'not_exist', 't_high'] }),
      });
      prisma.topic.findMany.mockResolvedValue([
        { id: 't_high', name: 'H', description: null, coverUrl: null, sortOrder: 1 },
        { id: 't_low', name: 'L', description: null, coverUrl: null, sortOrder: 2 },
      ]);
      prisma.post.findMany.mockResolvedValue([
        { id: 'p1', topicId: 't_high', createdAt: recent, likeCount: 5, viewCount: 0, rewardCount: 0, featured: false, pinned: false, _count: { comments: 0 } },
        { id: 'p2', topicId: 't_low', createdAt: recent, likeCount: 1, viewCount: 0, rewardCount: 0, featured: false, pinned: false, _count: { comments: 0 } },
      ]);
      const res = await service.topics('u1', { limit: 10 });
      expect(res.list.map((t) => t.id)).toEqual(['t_low', 't_high']);
      expect(res.list.map((t) => t.pinned)).toEqual([true, true]);
      const limited = await service.topics('u1', { limit: 1 });
      expect(limited.list.map((t) => t.id)).toEqual(['t_low']);
    });
  });

  describe('GET /hot/activities（热门活动）', () => {
    const now = Date.now();
    const recent = new Date(now - 24 * 3600 * 1000);
    const old = new Date(now - 10 * 24 * 3600 * 1000);

    it('仅公开有效状态 + 当前圈可见（平台/本圈）；热度=感兴趣×3+报名×2+近7天发布5；按热度排序', async () => {
      const { service, prisma, community } = buildService();
      prisma.activity.findMany.mockResolvedValue([
        {
          id: 'a1', title: '老活动', coverImage: 'img1', description: '旧  活动\n介绍', format: 'OFFLINE',
          status: 'PUBLISHED', scope: 'PLATFORM', communityId: null, location: '体育馆',
          startTime: recent, endTime: null, publishedAt: old, createdAt: old,
        },
        {
          id: 'a2', title: '新活动', coverImage: 'img2', description: '新活动介绍', format: 'ONLINE',
          status: 'PUBLISHED', scope: 'COMMUNITY', communityId: 'cm_cur', location: null,
          startTime: recent, endTime: null, publishedAt: recent, createdAt: recent,
        },
      ]);
      prisma.activityInterest.groupBy.mockResolvedValue([
        { activityId: 'a1', _count: { _all: 4 } },
        { activityId: 'a2', _count: { _all: 1 } },
      ]);
      prisma.activityEnrollment.groupBy.mockResolvedValue([
        { activityId: 'a1', _count: { _all: 3 } },
        { activityId: 'a2', _count: { _all: 1 } },
      ]);
      prisma.community.findMany.mockResolvedValue([{ id: 'cm_cur', name: '温大圈' }]);

      const res = await service.activities('u1', { communityId: 'cm_cur', limit: 10 });

      expect(community.resolveFeedCommunityId).toHaveBeenCalledWith('u1', 'cm_cur');
      const where = prisma.activity.findMany.mock.calls[0][0].where;
      expect(where.status).toEqual({ in: ['PUBLISHED', 'UPCOMING', 'ONGOING'] });
      expect(where.OR).toEqual([
        { scope: 'PLATFORM' },
        { scope: 'COMMUNITY', communityId: 'cm_cur' },
      ]);
      const interestWhere = prisma.activityInterest.groupBy.mock.calls[0][0].where;
      expect(interestWhere.state).toBe('INTERESTED');
      const enrollWhere = prisma.activityEnrollment.groupBy.mock.calls[0][0].where;
      expect(enrollWhere.status).toBe('APPROVED');

      // a1: 4*3 + 3*2 + 0 = 18；a2: 1*3 + 1*2 + 5 = 10
      expect(res.list.map((a) => a.id)).toEqual(['a1', 'a2']);
      expect(res.list[0]).toMatchObject({
        id: 'a1',
        interestCount: 4,
        approvedCount: 3,
        heat: 18,
        communityName: null,
        summary: '旧 活动 介绍',
        pinned: false,
      });
      expect(res.list[1]).toMatchObject({
        id: 'a2',
        interestCount: 1,
        approvedCount: 1,
        heat: 10,
        communityId: 'cm_cur',
        communityName: '温大圈',
      });
    });

    it('同分按感兴趣/报名/发布时间倒序兜底；limit 生效；空数据不查分组', async () => {
      const { service, prisma } = buildService();
      prisma.activity.findMany.mockResolvedValue([]);
      expect(await service.activities('u1', { limit: 10 })).toEqual({ list: [] });
      expect(prisma.activityInterest.groupBy).not.toHaveBeenCalled();

      prisma.activity.findMany.mockResolvedValue([
        {
          id: 'a_old', title: '旧', coverImage: 'c', description: 'd', format: 'OFFLINE',
          status: 'PUBLISHED', scope: 'PLATFORM', communityId: null, location: 'l',
          startTime: null, endTime: null, publishedAt: old, createdAt: old,
        },
        {
          id: 'a_new', title: '新', coverImage: 'c', description: 'd', format: 'OFFLINE',
          status: 'PUBLISHED', scope: 'PLATFORM', communityId: null, location: 'l',
          startTime: null, endTime: null, publishedAt: recent, createdAt: recent,
        },
      ]);
      prisma.activityInterest.groupBy.mockResolvedValue([]);
      prisma.activityEnrollment.groupBy.mockResolvedValue([]);
      const res = await service.activities('u1', { limit: 1 });
      expect(res.list.map((a) => a.id)).toEqual(['a_new']);
      const all = await service.activities('u1', { limit: 10 });
      expect(all.list.map((a) => a.id)).toEqual(['a_new', 'a_old']);
    });

    it('AppConfig 置顶 activities 生效', async () => {
      const { service, prisma } = buildService({
        appConfigValue: { activities: ['a_old'] },
      });
      prisma.activity.findMany.mockResolvedValue([
        {
          id: 'a_new', title: '新', coverImage: 'c', description: 'd', format: 'OFFLINE',
          status: 'PUBLISHED', scope: 'PLATFORM', communityId: null, location: 'l',
          startTime: null, endTime: null, publishedAt: recent, createdAt: recent,
        },
        {
          id: 'a_old', title: '旧', coverImage: 'c', description: 'd', format: 'OFFLINE',
          status: 'PUBLISHED', scope: 'PLATFORM', communityId: null, location: 'l',
          startTime: null, endTime: null, publishedAt: old, createdAt: old,
        },
      ]);
      prisma.activityInterest.groupBy.mockResolvedValue([]);
      prisma.activityEnrollment.groupBy.mockResolvedValue([]);
      const res = await service.activities('u1', { limit: 10 });
      expect(res.list.map((a) => a.id)).toEqual(['a_old', 'a_new']);
      expect(res.list.map((a) => a.pinned)).toEqual([true, false]);
    });
  });

  describe('GET /hot/communities（热门圈子）', () => {
    it('仅 ACTIVE 未删除圈子；activityScore=近7天新帖×3+成员×0.1；按活跃度排序', async () => {
      const { service, prisma } = buildService();
      prisma.community.findMany.mockResolvedValue([
        { id: 'c1', name: 'A圈', logo: null, category: '校园', description: null, memberCount: 100, postCount: 20, createdAt: new Date('2026-01-01') },
        { id: 'c2', name: 'B圈', logo: 'l', category: '兴趣', description: 'd', memberCount: 50, postCount: 5, createdAt: new Date('2026-02-01') },
      ]);
      prisma.post.groupBy.mockResolvedValue([
        { communityId: 'c1', _count: { _all: 1 } },
        { communityId: 'c2', _count: { _all: 3 } },
      ]);
      const res = await service.communities({ limit: 10 });
      const where = prisma.community.findMany.mock.calls[0][0].where;
      expect(where).toEqual({ status: 'ACTIVE', deletedAt: null });
      const postWhere = prisma.post.groupBy.mock.calls[0][0].where;
      expect(postWhere).toMatchObject({
        status: 'APPROVED',
        visibility: 'PUBLIC',
        deletedAt: null,
      });
      expect(postWhere.createdAt.gte).toBeInstanceOf(Date);
      // c1: 1*3 + 100*0.1 = 13；c2: 3*3 + 50*0.1 = 14
      expect(res.list.map((c) => c.id)).toEqual(['c2', 'c1']);
      expect(res.list[0]).toMatchObject({
        id: 'c2',
        memberCount: 50,
        postCount: 5,
        recentPostCount: 3,
        activityScore: 14,
        pinned: false,
      });
      expect(res.list[1]).toMatchObject({ id: 'c1', activityScore: 13 });
    });

    it('空数据返回空列表；置顶生效', async () => {
      const { service, prisma } = buildService();
      prisma.community.findMany.mockResolvedValue([]);
      expect(await service.communities({ limit: 10 })).toEqual({ list: [] });
      expect(prisma.post.groupBy).not.toHaveBeenCalled();

      const pinned = buildService({ appConfigValue: JSON.stringify({ communities: ['c1'] }) });
      pinned.prisma.community.findMany.mockResolvedValue([
        { id: 'c1', name: 'A', logo: null, category: '校园', description: null, memberCount: 1, postCount: 0, createdAt: new Date('2026-01-01') },
        { id: 'c2', name: 'B', logo: null, category: '校园', description: null, memberCount: 99, postCount: 0, createdAt: new Date('2026-01-01') },
      ]);
      pinned.prisma.post.groupBy.mockResolvedValue([]);
      const res = await pinned.service.communities({ limit: 10 });
      expect(res.list.map((c) => c.id)).toEqual(['c1', 'c2']);
      expect(res.list.map((c) => c.pinned)).toEqual([true, false]);
    });
  });
});
