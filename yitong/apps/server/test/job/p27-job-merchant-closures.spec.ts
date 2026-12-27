import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  JobApplyMode,
  JobCategory,
  JobDuration,
  JobPostStatus,
  JobVisibilityScope,
  MerchantStatus,
  PublicationScope,
  Settlement,
} from '@prisma/client';
import { JobVisibilityPolicyService } from '../../src/modules/job-visibility/job-visibility.service';
import { ApplyDto, JobListQueryDto } from '../../src/modules/job/dto/job.dto';
import { JobService } from '../../src/modules/job/job.service';
import { LocationService } from '../../src/modules/job/location.service';
import { TutorJobPolicyService } from '../../src/modules/tutor-sync/tutor-job-policy.service';
import { MerchantService } from '../../src/modules/merchant/merchant.service';
import { RegisterMerchantDto } from '../../src/modules/merchant/dto/register-merchant.dto';
import { UpdateMerchantDto } from '../../src/modules/merchant/dto/update-merchant.dto';

const NOW = new Date('2026-12-27T08:00:00.000Z');

function jobFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job_1',
    merchantId: 'merchant_1',
    communityId: 'community_a',
    title: '周末兼职',
    description: '工作内容',
    requirements: null,
    contactPhoneSnapshot: '13800000000',
    contactWechatSnapshot: null,
    salary: '150元/天',
    salaryAmount: 150,
    location: '茶山校区南门',
    locationLng: 120.7,
    locationLat: 27.9,
    locationCity: '温州',
    category: JobCategory.CATERING,
    customCategory: null,
    settlement: Settlement.DAILY,
    workDates: ['周六'],
    workPeriods: ['全天'],
    headcount: 2,
    urgent: false,
    featured: false,
    online: false,
    questions: [],
    duration: JobDuration.D30,
    expireAt: new Date('2027-01-27T08:00:00.000Z'),
    visibilityScope: JobVisibilityScope.ALL_COMMUNITIES,
    publisherScope: PublicationScope.COMMUNITY,
    applyMode: JobApplyMode.IN_APP,
    publisherName: null,
    status: JobPostStatus.PUBLISHED,
    takenDownAt: null,
    deletedAt: null,
    publishedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    merchant: {
      userId: 'merchant_user',
      shopName: '测试店铺',
      contactPhone: '13800000000',
      contactWechat: null,
      logo: 'https://img/logo.png',
      companyType: '民营企业',
      companySize: '20-99人',
      industry: '餐饮',
      user: { avatarUrl: 'https://img/avatar.png', nickname: '店主', tags: ['餐饮', '招人'] },
    },
    ...overrides,
  };
}

function buildJobService(prismaOverrides: Record<string, any> = {}) {
  const prisma: Record<string, any> = {
    jobPost: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    jobApplication: { create: jest.fn(), findUnique: jest.fn().mockResolvedValue(null) },
    jobView: { create: jest.fn() },
    ...prismaOverrides,
  };
  const community = {
    resolveFeedCommunityId: jest.fn().mockResolvedValue('community_a'),
    getActiveCommunityId: jest.fn().mockResolvedValue('community_a'),
    assertUserCanParticipate: jest.fn().mockResolvedValue(undefined),
  };
  const service = new JobService(
    prisma as never,
    { checkText: jest.fn(), checkImage: jest.fn() } as never,
    { create: jest.fn().mockResolvedValue({}) } as never,
    new LocationService(),
    community as never,
    new JobVisibilityPolicyService(),
    new TutorJobPolicyService(),
  );
  return { service, prisma, community };
}

describe('P27 岗位/商家信息补齐', () => {
  it('JobPostVo 映射商家扩展字段与发布者头像/城市/标签', () => {
    const { service } = buildJobService();
    const vo = service.toPostVo(jobFixture(), false, null);
    expect(vo).toMatchObject({
      merchantShopName: '测试店铺',
      merchantLogoUrl: 'https://img/logo.png',
      companyType: '民营企业',
      companySize: '20-99人',
      industry: '餐饮',
      publisherAvatarUrl: 'https://img/avatar.png',
      publisherTags: ['餐饮', '招人'],
      locationCity: '温州',
      location: '茶山校区南门',
    });
  });

  it('getPost 详情返回商家扩展字段，缺失时回落 null/空数组', async () => {
    const { service, prisma, community } = buildJobService();
    prisma.jobPost.findUnique.mockResolvedValueOnce(jobFixture());
    prisma.jobPost.findFirst.mockResolvedValueOnce({ id: 'job_1' });
    const detail = await service.getPost('job_1', 'viewer_1');
    expect(detail).toMatchObject({
      id: 'job_1',
      merchantLogoUrl: 'https://img/logo.png',
      companyType: '民营企业',
      publisherAvatarUrl: 'https://img/avatar.png',
    });
    expect(community.resolveFeedCommunityId).toHaveBeenCalledWith('viewer_1');

    const missing = buildJobService();
    missing.prisma.jobPost.findUnique.mockResolvedValueOnce(
      jobFixture({
        merchant: { userId: 'merchant_user', shopName: '无扩展店铺', contactPhone: '13800000000', contactWechat: null },
      }),
    );
    missing.prisma.jobPost.findFirst.mockResolvedValueOnce({ id: 'job_1' });
    const detail2 = await missing.service.getPost('job_1', 'viewer_1');
    expect(detail2).toMatchObject({
      merchantLogoUrl: null,
      companyType: null,
      companySize: null,
      industry: null,
      publisherAvatarUrl: null,
      publisherTags: [],
    });
  });

  it('GET /job-posts?merchantId=... 按商家过滤在招岗位并返回 total 计数', async () => {
    const { service, prisma } = buildJobService();
    prisma.jobPost.findMany.mockResolvedValueOnce([jobFixture()]);
    prisma.jobPost.count.mockResolvedValueOnce(3);

    const res = await service.listPosts('viewer_1', { merchantId: 'merchant_1', limit: 20 });

    const where = prisma.jobPost.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      status: JobPostStatus.PUBLISHED,
      deletedAt: null,
      merchantId: 'merchant_1',
    });
    expect(prisma.jobPost.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          merchantId: 'merchant_1',
          status: JobPostStatus.PUBLISHED,
          deletedAt: null,
        }),
      }),
    );
    expect(res).toMatchObject({ total: 3, hasMore: false });
    expect(res.list[0]).toMatchObject({ id: 'job_1', merchantLogoUrl: 'https://img/logo.png' });
  });

  it('报名 ApplyDto.phoneAuth 校验并落库返回（旧客户端缺省 false）', async () => {
    const { service, prisma } = buildJobService();
    const post = jobFixture({ questions: [], applyMode: JobApplyMode.IN_APP });
    prisma.jobPost.findUnique.mockResolvedValue(post);
    prisma.jobPost.findFirst.mockResolvedValueOnce({ id: 'job_1' });
    prisma.jobApplication.create.mockResolvedValueOnce({
      id: 'app_1',
      jobPostId: 'job_1',
      userId: 'user_1',
      resumeId: null,
      answers: null,
      phoneAuth: true,
      status: 'PENDING',
      createdAt: NOW,
      jobPost: { title: '周末兼职' },
    });

    const res = await service.apply('user_1', 'job_1', { phoneAuth: true });
    expect(prisma.jobApplication.create.mock.calls[0][0].data).toMatchObject({ phoneAuth: true });
    expect(res).toMatchObject({ id: 'app_1', phoneAuth: true });

    const old = buildJobService();
    old.prisma.jobPost.findUnique.mockResolvedValue(post);
    old.prisma.jobPost.findFirst.mockResolvedValueOnce({ id: 'job_1' });
    old.prisma.jobApplication.create.mockResolvedValueOnce({
      id: 'app_2',
      jobPostId: 'job_1',
      userId: 'user_1',
      resumeId: null,
      answers: null,
      phoneAuth: false,
      status: 'PENDING',
      createdAt: NOW,
      jobPost: { title: '周末兼职' },
    });
    const res2 = await old.service.apply('user_1', 'job_1', {});
    expect(old.prisma.jobApplication.create.mock.calls[0][0].data).toMatchObject({ phoneAuth: false });
    expect(res2).toMatchObject({ id: 'app_2', phoneAuth: false });
  });

  it('DTO 校验：merchantId 长度、ApplyDto.phoneAuth 布尔、商家扩展字段长度', async () => {
    const badQuery = plainToInstance(JobListQueryDto, { merchantId: 'x'.repeat(65) });
    expect((await validate(badQuery)).length).toBeGreaterThan(0);
    const okQuery = plainToInstance(JobListQueryDto, { merchantId: 'merchant_1', limit: 20 });
    expect((await validate(okQuery)).length).toBe(0);

    const badPhoneAuth = plainToInstance(ApplyDto, { phoneAuth: 'yes' });
    expect((await validate(badPhoneAuth)).length).toBeGreaterThan(0);
    const okPhoneAuth = plainToInstance(ApplyDto, { phoneAuth: true });
    expect((await validate(okPhoneAuth)).length).toBe(0);

    const badMerchant = plainToInstance(RegisterMerchantDto, {
      shopName: '店',
      licenseNo: 'L1',
      contactPhone: '13800138000',
      companyType: 'x'.repeat(31),
    });
    expect((await validate(badMerchant)).length).toBeGreaterThan(0);
    const okUpdate = plainToInstance(UpdateMerchantDto, {
      logo: 'https://img/logo.png',
      companyType: '个体户',
      companySize: '1-19人',
      industry: '餐饮',
    });
    expect((await validate(okUpdate)).length).toBe(0);
  });
});

describe('P27 商家扩展资料接口', () => {
  function buildMerchant(initial: Record<string, unknown> | null = null) {
    let row = initial as Record<string, any> | null;
    const prisma: Record<string, any> = {
      merchant: {
        findUnique: jest.fn(async () => row),
        create: jest.fn(async ({ data }: any) => {
          row = { id: 'm1', createdAt: NOW, ...data };
          return row;
        }),
        update: jest.fn(async ({ data }: any) => {
          row = { ...(row ?? {}), ...data };
          return row;
        }),
      },
      moderationRecord: { create: jest.fn(), findFirst: jest.fn().mockResolvedValue(null) },
      userRole: { upsert: jest.fn(), deleteMany: jest.fn() },
    };
    const appConfig = { isMerchantReviewEnabled: jest.fn().mockResolvedValue(true) };
    const service = new MerchantService(prisma as never, { create: jest.fn() } as never, appConfig as never);
    return { service, prisma };
  }

  it('注册落库扩展字段并在 VO 返回', async () => {
    const { service, prisma } = buildMerchant(null);
    const vo = await service.register('u1', {
      shopName: '奶茶店',
      licenseNo: 'LIC-1',
      contactPhone: '13800138000',
      logo: ' https://img/logo.png ',
      companyType: '个体户',
      companySize: '1-19人',
      industry: '餐饮',
    } as never);
    expect(prisma.merchant.create.mock.calls[0][0].data).toMatchObject({
      logo: 'https://img/logo.png',
      companyType: '个体户',
      companySize: '1-19人',
      industry: '餐饮',
    });
    expect(vo).toMatchObject({
      logo: 'https://img/logo.png',
      companyType: '个体户',
      companySize: '1-19人',
      industry: '餐饮',
    });
  });

  it('资料更新支持扩展字段并允许空串清除', async () => {
    const { service, prisma } = buildMerchant({
      id: 'm1',
      userId: 'u1',
      shopName: '奶茶店',
      licenseNo: 'LIC-1',
      contactPhone: '13800138000',
      logo: 'https://img/old.png',
      companyType: '个体户',
      companySize: '1-19人',
      industry: '餐饮',
      status: MerchantStatus.APPROVED,
      createdAt: NOW,
    });
    const vo = await service.updateProfile('u1', {
      logo: '',
      companyType: '民营',
      industry: '  零售  ',
    } as never);
    expect(prisma.merchant.update.mock.calls[0][0].data).toMatchObject({
      logo: null,
      companyType: '民营',
      industry: '零售',
    });
    expect(vo).toMatchObject({ logo: null, companyType: '民营', industry: '零售', companySize: '1-19人' });
  });
});
