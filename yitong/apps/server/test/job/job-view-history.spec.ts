import { JobVisibilityPolicyService } from '../../src/modules/job-visibility/job-visibility.service';
import { JobService } from '../../src/modules/job/job.service';
import { LocationService } from '../../src/modules/job/location.service';
import { TutorJobPolicyService } from '../../src/modules/tutor-sync/tutor-job-policy.service';

// P24-10 兼职浏览历史（GET /job-posts/views）：复用 JobView 聚合去重 + 可见性过滤 + 脱敏
function buildService(opts: {
  groups: Array<{ jobPostId: string; _max: { createdAt: Date | null } }>;
  posts: Array<Record<string, unknown>>;
}) {
  const groupBy = jest.fn().mockResolvedValue(opts.groups);
  const findMany = jest.fn().mockResolvedValue(opts.posts);
  const resolveFeedCommunityId = jest.fn().mockResolvedValue('community_a');
  const prisma = { jobView: { groupBy }, jobPost: { findMany } };
  const service = new JobService(
    prisma as never,
    { checkText: jest.fn() } as never,
    { create: jest.fn() } as never,
    new LocationService(),
    { resolveFeedCommunityId } as never,
    new JobVisibilityPolicyService(),
    new TutorJobPolicyService(),
  );
  return { service, groupBy, findMany, resolveFeedCommunityId };
}

const basePost = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title: `岗位-${id}`,
  salary: '100元/天',
  location: '温州大学',
  category: 'CATERING',
  customCategory: null,
  urgent: false,
  online: false,
  expireAt: null,
  duration: 'D30',
  publisherName: null,
  merchant: { shopName: '测试商家' },
  ...overrides,
});

describe('JobService.listJobViewHistory（P24-10 兼职浏览历史）', () => {
  it('无浏览记录时直接返回空分页且不查岗位', async () => {
    const { service, findMany } = buildService({ groups: [], posts: [] });
    const res = await service.listJobViewHistory('user_1', { page: 1, pageSize: 20 });
    expect(res).toEqual({ list: [], total: 0, page: 1, pageSize: 20 });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('按最近浏览时间倒序去重分页，仅返回仍可见岗位，且脱敏不含联系方式', async () => {
    const t1 = new Date('2026-12-20T10:00:00.000Z');
    const t2 = new Date('2026-12-21T10:00:00.000Z');
    const t3 = new Date('2026-12-22T10:00:00.000Z');
    const { service, groupBy, findMany } = buildService({
      groups: [
        { jobPostId: 'job_a', _max: { createdAt: t1 } },
        { jobPostId: 'job_b', _max: { createdAt: t3 } },
        { jobPostId: 'job_expired', _max: { createdAt: t2 } },
      ],
      // job_expired 不在可见岗位查询结果中（已下架/过期/软删被过滤）
      posts: [basePost('job_a'), basePost('job_b', { publisherName: '平台管理员' })],
    });

    const res = await service.listJobViewHistory('user_1', { page: 1, pageSize: 1 });

    expect(groupBy).toHaveBeenCalledWith({
      by: ['jobPostId'],
      where: { userId: 'user_1' },
      _max: { createdAt: true },
    });
    // 可见性口径：PUBLISHED + 未软删 + 当前圈子可见性过滤
    const where = findMany.mock.calls[0][0].where;
    expect(where.status).toBe('PUBLISHED');
    expect(where.deletedAt).toBe(null);
    expect(where.id).toEqual({ in: ['job_a', 'job_b', 'job_expired'] });
    expect(where.AND).toHaveLength(new JobVisibilityPolicyService().buildFilters('community_a').length);

    expect(res.total).toBe(2);
    expect(res.page).toBe(1);
    expect(res.pageSize).toBe(1);
    expect(res.list).toHaveLength(1);
    expect(res.list[0]).toMatchObject({
      jobId: 'job_b',
      viewedAt: t3.toISOString(),
      title: '岗位-job_b',
      salary: '100元/天',
      merchantShopName: '平台管理员',
      location: '温州大学',
      validityText: '长期有效',
    });
    // 脱敏：不返回联系方式 / 报名问题 / 简历等字段
    const item = res.list[0] as unknown as Record<string, unknown>;
    for (const key of ['contactPhone', 'contactWechat', 'questions', 'description', 'requirements']) {
      expect(item[key]).toBeUndefined();
    }
  });

  it('第二页返回剩余岗位并保留最新浏览时间', async () => {
    const t1 = new Date('2026-12-20T10:00:00.000Z');
    const t2 = new Date('2026-12-21T10:00:00.000Z');
    const { service } = buildService({
      groups: [
        { jobPostId: 'job_a', _max: { createdAt: t1 } },
        { jobPostId: 'job_b', _max: { createdAt: t2 } },
      ],
      posts: [basePost('job_a'), basePost('job_b')],
    });
    const res = await service.listJobViewHistory('user_1', { page: 2, pageSize: 1 });
    expect(res.total).toBe(2);
    expect(res.page).toBe(2);
    expect(res.list.map((i) => i.jobId)).toEqual(['job_a']);
  });
});
