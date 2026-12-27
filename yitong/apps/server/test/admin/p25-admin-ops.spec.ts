import { CommunityStatus, PostStatus } from '@prisma/client';
import { AdminService } from '../../src/modules/admin/admin.service';
import type { AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import {
  normalizeTrendPinnedConfig,
  TREND_PINNED_KEY,
  validateTrendPinnedConfigInput,
} from '../../src/modules/admin/trend-pinned.config';
import { HotService } from '../../src/modules/hot/hot.service';

const platformAccess: AdminAccessContext = {
  adminId: 'admin_platform',
  openid: 'openid_platform',
  adminTypeId: 'type_platform',
  adminTypeName: '平台管理员',
  isPlatform: true,
  allCommunities: true,
  communityIds: [],
  permissions: [],
};

function buildAdminService(overrides: { prisma?: Record<string, unknown> } = {}) {
  const prisma: any = {
    appConfig: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockImplementation(async (args: any) => ({
        key: args.where.key,
        value: args.create?.value ?? args.update?.value,
      })),
    },
    community: {
      findUnique: jest.fn().mockResolvedValue({ id: 'cm_a', status: CommunityStatus.DISABLED, deletedAt: null }),
      update: jest.fn().mockImplementation(async (args: any) => ({ id: 'cm_a', ...args.data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    activityTopic: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'at1',
        title: '专题',
        coverUrl: null,
        description: null,
        status: 'DRAFT',
        sortOrder: 0,
        createdAt: new Date('2026-12-27T00:00:00Z'),
        updatedAt: new Date('2026-12-27T00:00:00Z'),
      }),
    },
    activityTopicPost: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    topic: {
      findUnique: jest.fn().mockResolvedValue({
        id: 't1',
        name: '话题',
        description: null,
        coverUrl: null,
        status: 'DRAFT',
        sortOrder: 0,
        createdAt: new Date('2026-12-27T00:00:00Z'),
      }),
    },
    post: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    ...(overrides.prisma ?? {}),
  };
  const confession = { invalidateFeedCache: jest.fn() };
  const accessService = {
    assertPlatform: jest.fn(),
    assertCommunity: jest.fn().mockResolvedValue(undefined),
    audit: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AdminService(
    prisma as never,
    confession as never,
    {} as never,
    {} as never,
    accessService as never,
  );
  return { service, prisma, confession, accessService };
}

describe('P25 hot.trend_pinned 运营配置校验与读取', () => {
  it('默认值与归一化：缺失/脏值降级为空数组，兼容对象与 JSON 字符串', () => {
    expect(normalizeTrendPinnedConfig(undefined)).toEqual({ topics: [], activities: [], communities: [] });
    expect(normalizeTrendPinnedConfig('not-json')).toEqual({ topics: [], activities: [], communities: [] });
    expect(normalizeTrendPinnedConfig({ topics: [' t1 ', 't1', '', 1], activities: 'x' })).toEqual({
      topics: ['t1'],
      activities: [],
      communities: [],
    });
    expect(normalizeTrendPinnedConfig(JSON.stringify({ topics: ['t1'], communities: ['c1'] }))).toEqual({
      topics: ['t1'],
      activities: [],
      communities: ['c1'],
    });
  });

  it('写入校验：结构/类型/空串/超长/超上限/未知键均拒绝', () => {
    expect(validateTrendPinnedConfigInput({
      topics: ['t1', ' t2 ', 't1'],
      activities: ['a1'],
      communities: [],
    })).toEqual({ topics: ['t1', 't2'], activities: ['a1'], communities: [] });

    expect(() => validateTrendPinnedConfigInput(null)).toThrow();
    expect(() => validateTrendPinnedConfigInput([])).toThrow();
    expect(() => validateTrendPinnedConfigInput({ topics: 't1' })).toThrow();
    expect(() => validateTrendPinnedConfigInput({ topics: [1] })).toThrow();
    expect(() => validateTrendPinnedConfigInput({ topics: [''] })).toThrow();
    expect(() => validateTrendPinnedConfigInput({ topics: ['x'.repeat(65)] })).toThrow();
    expect(() => validateTrendPinnedConfigInput({ topics: Array.from({ length: 21 }, (_, i) => `t${i}`) })).toThrow();
    expect(() => validateTrendPinnedConfigInput({ unknown: [] })).toThrow();
  });

  it('getSettings 返回 hot.trend_pinned 默认/归一化值', async () => {
    const { service } = buildAdminService();
    const list = await service.getSettings(platformAccess);
    const item = list.find((row) => row.key === TREND_PINNED_KEY);
    expect(item?.value).toEqual({ topics: [], activities: [], communities: [] });

    const withData = buildAdminService({
      prisma: {
        appConfig: {
          findMany: jest.fn().mockResolvedValue([
            {
              key: TREND_PINNED_KEY,
              value: { topics: ['t1'], activities: ['a1'], communities: ['c1'] },
              updatedAt: new Date('2026-12-27T00:00:00Z'),
              updatedBy: 'openid_admin',
            },
          ]),
          upsert: jest.fn(),
        },
      },
    });
    const list2 = await withData.service.getSettings(platformAccess);
    expect(list2.find((row) => row.key === TREND_PINNED_KEY)?.value).toEqual({
      topics: ['t1'],
      activities: ['a1'],
      communities: ['c1'],
    });
  });

  it('updateSetting 校验并保存 hot.trend_pinned 对象 + 写审计；非法值 40003 不落库', async () => {
    const { service, prisma, accessService } = buildAdminService();
    await service.updateSetting(
      TREND_PINNED_KEY,
      { topics: [' t1 '], activities: ['a1', 'a1'], communities: ['c1'] },
      'openid_admin',
      platformAccess,
    );
    expect(prisma.appConfig.upsert).toHaveBeenCalledWith({
      where: { key: TREND_PINNED_KEY },
      update: { value: { topics: ['t1'], activities: ['a1'], communities: ['c1'] }, updatedBy: 'openid_admin' },
      create: { key: TREND_PINNED_KEY, value: { topics: ['t1'], activities: ['a1'], communities: ['c1'] }, updatedBy: 'openid_admin' },
    });
    expect(accessService.audit).toHaveBeenCalledWith(
      platformAccess,
      'setting.update',
      'app_config',
      TREND_PINNED_KEY,
      expect.anything(),
    );

    const bad = buildAdminService();
    await expect(
      bad.service.updateSetting(TREND_PINNED_KEY, { topics: 'x' }, 'openid_admin', platformAccess),
    ).rejects.toMatchObject({ bizCode: 40003 });
    expect(bad.prisma.appConfig.upsert).not.toHaveBeenCalled();
  });

  it('HotService 读取对象形态的 hot.trend_pinned 置顶兼容', async () => {
    const prisma: any = {
      appConfig: {
        findUnique: jest.fn().mockResolvedValue({
          value: { topics: ['t_low', 't_high'] },
        }),
      },
      topic: {
        findMany: jest.fn().mockResolvedValue([
          { id: 't_high', name: 'H', description: null, coverUrl: null, sortOrder: 1 },
          { id: 't_low', name: 'L', description: null, coverUrl: null, sortOrder: 2 },
        ]),
      },
      post: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'p1', topicId: 't_high', createdAt: new Date(), likeCount: 1, viewCount: 0, rewardCount: 0, featured: false, pinned: false, _count: { comments: 0 } },
          { id: 'p2', topicId: 't_low', createdAt: new Date(), likeCount: 5, viewCount: 0, rewardCount: 0, featured: false, pinned: false, _count: { comments: 0 } },
        ]),
      },
    };
    const community = { resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_cur') };
    const publication = { postVisibilityFilter: jest.fn().mockReturnValue({ VISIBLE_FILTER: true }) };
    const hot = new HotService(prisma as never, community as never, publication as never);
    const res = await hot.topics('u1', { communityId: 'cm_cur', limit: 10 });
    expect(res.list.map((t) => t.id)).toEqual(['t_low', 't_high']);
    expect(res.list.every((t) => t.pinned)).toBe(true);
  });
});

describe('P25 圈子 enable/disable 清空历史 rejectReason', () => {
  it('enableCommunity 条件更新同时清空 rejectReason', async () => {
    const { service, prisma, confession, accessService } = buildAdminService();
    await service.enableCommunity('cm_a', platformAccess);
    expect(prisma.community.updateMany).toHaveBeenCalledWith({
      where: { id: 'cm_a', status: CommunityStatus.DISABLED, deletedAt: null },
      data: { status: CommunityStatus.ACTIVE, rejectReason: null },
    });
    expect(confession.invalidateFeedCache).toHaveBeenCalled();
    expect(accessService.audit).toHaveBeenCalledWith(
      platformAccess,
      'community.enable',
      'community',
      'cm_a',
    );
  });

  it('disableCommunity 更新同时清空 rejectReason（旧拒绝理由不可被 resubmit 复用）', async () => {
    const { service, prisma, confession } = buildAdminService();
    await service.disableCommunity('cm_a', platformAccess);
    expect(prisma.community.update).toHaveBeenCalledWith({
      where: { id: 'cm_a' },
      data: { status: CommunityStatus.DISABLED, rejectReason: null },
    });
    expect(confession.invalidateFeedCache).toHaveBeenCalled();
  });
});

describe('P25 话题/专题关联帖子管理列表（含草稿/各状态，分页+搜索）', () => {
  it('活动专题列表：草稿专题可查、包含全部状态、分页与关键词传参', async () => {
    const { service, prisma } = buildAdminService({
      prisma: {
        activityTopicPost: {
          findMany: jest.fn().mockResolvedValue([
            {
              sortOrder: 3,
              post: {
                id: 'p1',
                content: '草稿帖',
                status: PostStatus.PENDING,
                visibility: 'DRAFT',
                pinned: false,
                featured: false,
                deletedAt: null,
                createdAt: new Date('2026-12-27T00:00:00Z'),
                author: { nickname: '作者' },
                community: { name: '温大圈' },
              },
            },
          ]),
          count: jest.fn().mockResolvedValue(1),
        },
      },
    });
    const res = await service.listActivityTopicPostsAdmin('at1', { page: 2, pageSize: 10, keyword: '草稿' });
    expect(res.topic.status).toBe('DRAFT');
    expect(prisma.activityTopicPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          topicId: 'at1',
          post: {
            OR: [
              { content: { contains: '草稿', mode: 'insensitive' } },
              { id: '草稿' },
            ],
          },
        },
        skip: 10,
        take: 10,
      }),
    );
    expect(res.posts).toMatchObject({
      total: 1,
      page: 2,
      pageSize: 10,
      list: [
        {
          id: 'p1',
          content: '草稿帖',
          authorNickname: '作者',
          communityName: '温大圈',
          status: 'PENDING',
          visibility: 'DRAFT',
          sortOrder: 3,
        },
      ],
    });
  });

  it('活动专题不存在 20001', async () => {
    const { service } = buildAdminService({
      prisma: { activityTopic: { findUnique: jest.fn().mockResolvedValue(null) } },
    });
    await expect(service.listActivityTopicPostsAdmin('missing')).rejects.toMatchObject({ bizCode: 20001 });
  });

  it('话题列表：草稿话题可查、关键词匹配内容或帖子 ID、默认排除前台可见性过滤', async () => {
    const { service, prisma } = buildAdminService({
      prisma: {
        post: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'p2',
              content: '私密帖',
              status: PostStatus.APPROVED,
              visibility: 'PRIVATE',
              pinned: true,
              featured: false,
              deletedAt: null,
              createdAt: new Date('2026-12-27T00:00:00Z'),
              author: { nickname: '作者2' },
              community: { name: '圈2' },
            },
          ]),
          count: jest.fn().mockResolvedValue(1),
        },
      },
    });
    const res = await service.listTopicPostsAdmin('t1', { page: 1, pageSize: 20, keyword: 'p2' });
    const call = prisma.post.findMany.mock.calls[0][0];
    expect(call.where).toEqual({
      topicId: 't1',
      OR: [
        { content: { contains: 'p2', mode: 'insensitive' } },
        { id: 'p2' },
      ],
    });
    expect(call.where).not.toHaveProperty('visibility');
    expect(call.where).not.toHaveProperty('status');
    expect(res.topic).toMatchObject({ id: 't1', name: '话题', status: 'DRAFT', postCount: 1 });
    expect(res.posts.list[0]).toMatchObject({ id: 'p2', visibility: 'PRIVATE', pinned: true });
  });

  it('话题不存在 20001', async () => {
    const { service } = buildAdminService({
      prisma: { topic: { findUnique: jest.fn().mockResolvedValue(null) } },
    });
    await expect(service.listTopicPostsAdmin('missing')).rejects.toMatchObject({ bizCode: 20001 });
  });
});
