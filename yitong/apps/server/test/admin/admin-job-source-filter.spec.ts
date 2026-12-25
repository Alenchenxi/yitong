import { JobApplyMode, JobPostStatus, ModerationAuthority, PublicationScope } from '@prisma/client';
import type { AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import { AdminService } from '../../src/modules/admin/admin.service';
import { TutorJobPolicyService } from '../../src/modules/tutor-sync/tutor-job-policy.service';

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

const circleAccess: AdminAccessContext = {
  ...platformAccess,
  adminId: 'admin_circle',
  openid: 'openid_circle',
  isPlatform: false,
  allCommunities: false,
  communityIds: ['community_a'],
};

const tutorPublisherNames = ['燚桐家教', '森阳家教'];

function makePost(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job_1',
    title: '岗位',
    status: JobPostStatus.PUBLISHED,
    communityId: null,
    publisherScope: PublicationScope.PLATFORM,
    moderationAuthority: ModerationAuthority.PLATFORM,
    moderationVersion: 1,
    urgent: false,
    featured: false,
    applyMode: JobApplyMode.IN_APP,
    publisherName: null,
    merchant: null,
    createdAt: new Date('2026-12-20T00:00:00.000Z'),
    ...overrides,
  };
}

const tutorPost = makePost({
  id: 'job_tutor',
  title: '家教同步岗',
  applyMode: JobApplyMode.CONTACT_ONLY,
  publisherName: '燚桐家教',
});
const legacyTutorPost = makePost({
  id: 'job_tutor_legacy',
  title: '历史家教岗',
  applyMode: JobApplyMode.CONTACT_ONLY,
  publisherName: '森阳家教',
});
const yitongTutorPost = makePost({
  id: 'job_tutor_yitong',
  title: '燚桐家教历史岗',
  applyMode: JobApplyMode.CONTACT_ONLY,
  publisherName: '燚桐家教',
});
const localPost = makePost({ id: 'job_local', title: '平台兼职', applyMode: JobApplyMode.IN_APP });
const contactOtherPost = makePost({
  id: 'job_contact_other',
  title: '平台电话联系岗位',
  applyMode: JobApplyMode.CONTACT_ONLY,
  publisherName: '校园墙运营',
});
const communityPost = makePost({
  id: 'job_community',
  title: '商家兼职',
  communityId: 'community_a',
  publisherScope: PublicationScope.COMMUNITY,
  moderationAuthority: ModerationAuthority.COMMUNITY,
});

function createService(
  prisma: Record<string, unknown>,
  resolvedScope: 'PLATFORM' | 'COMMUNITY',
) {
  const prismaWithTransaction = prisma as Record<string, unknown> & {
    $transaction?: (callback: (tx: Record<string, unknown>) => unknown) => unknown;
  };
  prismaWithTransaction.$transaction ??= jest.fn(
    (callback: (tx: Record<string, unknown>) => unknown) => callback(prismaWithTransaction),
  );
  const accessService = {
    assertModerationContext: jest.fn().mockResolvedValue(resolvedScope),
    communityIdWhere: jest.fn().mockReturnValue({ in: ['community_a'] }),
  };
  const service = new AdminService(
    prismaWithTransaction as never,
    {} as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    new TutorJobPolicyService(),
    accessService as never,
  );
  return { service, accessService };
}

describe('admin job-posts source filter', () => {
  it('PLATFORM + TUTOR filters by contact-only tutor publisher names and tags source', async () => {
    const findMany = jest.fn().mockResolvedValue([tutorPost, legacyTutorPost]);
    const count = jest.fn().mockResolvedValue(2);
    const { service, accessService } = createService({ jobPost: { findMany, count } }, 'PLATFORM');

    const result = await service.listJobPostsAdmin(
      1,
      20,
      'PLATFORM',
      undefined,
      platformAccess,
      'TUTOR',
    );

    expect(accessService.assertModerationContext).toHaveBeenCalledWith(
      platformAccess,
      'PLATFORM',
      undefined,
    );
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        publisherScope: PublicationScope.PLATFORM,
        deletedAt: null,
        AND: [{ applyMode: JobApplyMode.CONTACT_ONLY, publisherName: { in: tutorPublisherNames } }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 0,
      take: 20,
    }));
    expect(count).toHaveBeenCalledWith({
      where: {
        publisherScope: PublicationScope.PLATFORM,
        deletedAt: null,
        AND: [{ applyMode: JobApplyMode.CONTACT_ONLY, publisherName: { in: tutorPublisherNames } }],
      },
    });
    expect(result.total).toBe(2);
    expect(result.list).toHaveLength(2);
    expect(result.list.map((item) => item.source)).toEqual(['TUTOR', 'TUTOR']);
    expect(result.list.map((item) => item.applyMode)).toEqual([
      JobApplyMode.CONTACT_ONLY,
      JobApplyMode.CONTACT_ONLY,
    ]);
    expect(result.list.map((item) => item.publisherName)).toEqual(['燚桐家教', '森阳家教']);
  });

  it('treats 燚桐家教 legacy publisher as TUTOR', async () => {
    const findMany = jest.fn().mockResolvedValue([yitongTutorPost]);
    const count = jest.fn().mockResolvedValue(1);
    const { service } = createService({ jobPost: { findMany, count } }, 'PLATFORM');

    const result = await service.listJobPostsAdmin(
      1,
      20,
      'PLATFORM',
      undefined,
      platformAccess,
      'TUTOR',
    );

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        publisherScope: PublicationScope.PLATFORM,
        deletedAt: null,
        AND: [{ applyMode: JobApplyMode.CONTACT_ONLY, publisherName: { in: tutorPublisherNames } }],
      },
    }));
    expect(result.list.map((item) => item.source)).toEqual(['TUTOR']);
    expect(result.list.map((item) => item.publisherName)).toEqual(['燚桐家教']);
  });

  it('PLATFORM + LOCAL excludes tutor posts including null publisherName rows', async () => {
    const findMany = jest.fn().mockResolvedValue([localPost, contactOtherPost]);
    const count = jest.fn().mockResolvedValue(2);
    const { service } = createService({ jobPost: { findMany, count } }, 'PLATFORM');

    const result = await service.listJobPostsAdmin(
      1,
      20,
      'PLATFORM',
      undefined,
      platformAccess,
      'LOCAL',
    );

    const expectedWhere = {
      publisherScope: PublicationScope.PLATFORM,
      deletedAt: null,
      AND: [{
        OR: [
          { applyMode: { not: JobApplyMode.CONTACT_ONLY } },
          { publisherName: null },
          { publisherName: { notIn: tutorPublisherNames } },
        ],
      }],
    };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expectedWhere }));
    expect(count).toHaveBeenCalledWith({ where: expectedWhere });
    expect(result.list.map((item) => item.source)).toEqual(['LOCAL', 'LOCAL']);
    expect(result.list.map((item) => item.applyMode)).toEqual([
      JobApplyMode.IN_APP,
      JobApplyMode.CONTACT_ONLY,
    ]);
    expect(result.list.map((item) => item.publisherName)).toEqual([null, '校园墙运营']);
  });

  it('COMMUNITY + TUTOR always returns an empty page without hitting the database', async () => {
    const findMany = jest.fn();
    const count = jest.fn();
    const { service, accessService } = createService({ jobPost: { findMany, count } }, 'COMMUNITY');

    await expect(
      service.listJobPostsAdmin(2, 10, 'COMMUNITY', undefined, circleAccess, 'TUTOR'),
    ).resolves.toEqual({ list: [], total: 0, page: 2, pageSize: 10 });
    expect(accessService.assertModerationContext).toHaveBeenCalledWith(
      circleAccess,
      'COMMUNITY',
      undefined,
    );
    expect(findMany).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
  });

  it('omitting jobSource keeps the unfiltered behavior and still exposes source', async () => {
    const findMany = jest.fn().mockResolvedValue([tutorPost, localPost]);
    const count = jest.fn().mockResolvedValue(2);
    const { service } = createService({ jobPost: { findMany, count } }, 'PLATFORM');

    const result = await service.listJobPostsAdmin(1, 20, 'PLATFORM', undefined, platformAccess);

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { publisherScope: PublicationScope.PLATFORM, deletedAt: null },
      skip: 0,
      take: 20,
    }));
    expect(count).toHaveBeenCalledWith({ where: { publisherScope: PublicationScope.PLATFORM, deletedAt: null } });
    expect(result.list.map((item) => item.source)).toEqual(['TUTOR', 'LOCAL']);
  });

  it('COMMUNITY without jobSource scopes to the community and tags merchant jobs LOCAL', async () => {
    const findMany = jest.fn().mockResolvedValue([communityPost]);
    const count = jest.fn().mockResolvedValue(1);
    const { service, accessService } = createService({ jobPost: { findMany, count } }, 'COMMUNITY');

    const result = await service.listJobPostsAdmin(
      1,
      20,
      'COMMUNITY',
      'community_a',
      circleAccess,
    );

    expect(accessService.assertModerationContext).toHaveBeenCalledWith(
      circleAccess,
      'COMMUNITY',
      'community_a',
    );
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        publisherScope: PublicationScope.COMMUNITY,
        communityId: 'community_a',
        deletedAt: null,
      },
    }));
    expect(result.list.map((item) => ({
      source: item.source,
      publisherScope: item.publisherScope,
    }))).toEqual([{
      source: 'LOCAL',
      publisherScope: PublicationScope.COMMUNITY,
    }]);
  });

  it('ignores unknown jobSource values as no filter', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const { service } = createService({ jobPost: { findMany, count } }, 'PLATFORM');

    await service.listJobPostsAdmin(
      1,
      20,
      'PLATFORM',
      undefined,
      platformAccess,
      'UNKNOWN' as never,
    );

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { publisherScope: PublicationScope.PLATFORM, deletedAt: null },
    }));
  });
});
