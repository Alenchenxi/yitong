import { JobApplyMode, JobCategory, JobDuration, JobPostStatus, ModerationAuthority, PostStatus, PostVisibility, PublicationScope } from '@prisma/client';
import { AdminController } from '../../src/modules/admin/admin.controller';
import { ADMIN_PERMISSION_KEY } from '../../src/modules/admin/admin-access.decorator';
import { ADMIN_PERMISSIONS } from '../../src/modules/admin/admin-permissions';
import { AdminAccessService, type AdminAccessContext } from '../../src/modules/admin/admin-access.service';
import { AdminService } from '../../src/modules/admin/admin.service';
import { TUTOR_SYNC_CONTACT } from '../../src/modules/tutor-sync/tutor-sync.types';

const circleAccess: AdminAccessContext = {
  adminId: 'admin_circle',
  openid: 'openid_circle',
  adminTypeId: 'type_circle',
  adminTypeName: '圈子管理员',
  isPlatform: false,
  allCommunities: false,
  communityIds: ['community_a'],
  permissions: [],
};

const platformAccess: AdminAccessContext = {
  ...circleAccess,
  adminId: 'admin_platform',
  openid: 'openid_platform',
  isPlatform: true,
  allCommunities: true,
  communityIds: [],
};

function createService(prisma: Record<string, unknown>, jobService?: Record<string, unknown>) {
  const prismaWithTransaction = prisma as Record<string, unknown> & {
    $transaction?: (callback: (tx: Record<string, unknown>) => unknown) => unknown;
  };
  prismaWithTransaction.$transaction ??= jest.fn(
    (callback: (tx: Record<string, unknown>) => unknown) => callback(prismaWithTransaction),
  );
  return new AdminService(
    prismaWithTransaction as never,
    { invalidateFeedCache: jest.fn() } as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    new AdminAccessService({} as never),
    undefined,
    undefined,
    jobService as never,
  );
}

const createdAt = new Date('2026-12-20T02:00:00.000Z');
const editedAt = new Date('2026-12-21T03:00:00.000Z');

function postRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'post_1',
    content: '表白墙正文',
    images: ['https://img/a.jpg'],
    tags: ['校园'],
    isAnonymous: true,
    anonName: '匿名小鹿',
    videoUrl: null,
    videoCover: null,
    status: PostStatus.APPROVED,
    visibility: PostVisibility.PUBLIC,
    publisherScope: PublicationScope.COMMUNITY,
    communityId: 'community_a',
    moderationAuthority: ModerationAuthority.COMMUNITY,
    moderationVersion: 2,
    pinned: false,
    featured: true,
    allowComment: true,
    likeCount: 5,
    peizhenInfo: { hospital: '附一医' },
    tradeStatus: null,
    createdAt,
    editedAt,
    deletedAt: null,
    circle: { name: '温州大学圈' },
    board: { name: '表白墙' },
    author: { nickname: '真实昵称' },
    ...overrides,
  };
}

function anonRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'anon_1',
    anonId: 'anon_abc',
    content: '树洞正文',
    images: [],
    videoUrl: null,
    videoCover: null,
    mood: 'emo',
    locationCity: '温州市',
    locationDistrict: '瓯海区',
    status: PostStatus.PENDING,
    visibility: PostVisibility.PUBLIC,
    publisherScope: PublicationScope.COMMUNITY,
    communityId: 'community_a',
    moderationAuthority: null,
    moderationVersion: 0,
    likeCount: 1,
    createdAt,
    editedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function commentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'comment_1',
    content: '这是一条评论',
    image: 'https://img/comment.jpg',
    postId: 'post_1',
    likeCount: 3,
    pinned: true,
    pinSource: 'manual',
    deletedAt: null,
    createdAt,
    post: {
      content: '很长的帖子标题内容',
      status: PostStatus.APPROVED,
      publisherScope: PublicationScope.COMMUNITY,
      communityId: 'community_a',
      deletedAt: null,
    },
    author: { nickname: '评论作者' },
    replyToUser: { nickname: '被回复者' },
    ...overrides,
  };
}

function merchantRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'merchant_1',
    userId: 'user_secret_id',
    shopName: '茶百道温大店',
    licenseNo: '91330300XXXX',
    contactPhone: '13800000000',
    contactWechat: 'wx_shop',
    status: 'PENDING',
    createdAt,
    ...overrides,
  };
}

function jobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job_1',
    title: '传单派发',
    description: '岗位描述',
    requirements: '认真负责',
    contactPhoneSnapshot: null,
    contactWechatSnapshot: null,
    salary: '100元/天',
    location: '温州大学城',
    locationCity: '温州市',
    category: JobCategory.PROMOTION,
    customCategory: null,
    settlement: 'DAILY',
    workDates: ['周一'],
    workPeriods: ['上午'],
    headcount: 5,
    urgent: true,
    featured: false,
    online: false,
    questions: ['可到岗时间'],
    duration: JobDuration.D30,
    applyMode: JobApplyMode.IN_APP,
    publisherName: '校园商家',
    status: JobPostStatus.PUBLISHED,
    publisherScope: PublicationScope.COMMUNITY,
    communityId: 'community_a',
    moderationAuthority: ModerationAuthority.COMMUNITY,
    moderationVersion: 1,
    publishedAt: createdAt,
    expireAt: null,
    takenDownAt: null,
    createdAt,
    deletedAt: null,
    merchant: { shopName: '茶百道温大店', contactPhone: '13800000000', contactWechat: 'wx_shop' },
    ...overrides,
  };
}

describe('admin content detail', () => {
  it('declares the expected admin permissions on the detail routes', () => {
    expect(Reflect.getMetadata(ADMIN_PERMISSION_KEY, AdminController.prototype.getPostDetail)).toEqual([ADMIN_PERMISSIONS.CONTENT_MODERATE]);
    expect(Reflect.getMetadata(ADMIN_PERMISSION_KEY, AdminController.prototype.getAnonPostDetail)).toEqual([ADMIN_PERMISSIONS.CONTENT_MODERATE]);
    expect(Reflect.getMetadata(ADMIN_PERMISSION_KEY, AdminController.prototype.getJobPostDetail)).toEqual([ADMIN_PERMISSIONS.CONTENT_MODERATE]);
    expect(Reflect.getMetadata(ADMIN_PERMISSION_KEY, AdminController.prototype.getCommentDetail)).toEqual([ADMIN_PERMISSIONS.CONTENT_MODERATE]);
    expect(Reflect.getMetadata(ADMIN_PERMISSION_KEY, AdminController.prototype.getMerchantDetail)).toEqual([ADMIN_PERMISSIONS.MERCHANT_REVIEW]);
    expect(Reflect.getMetadata(ADMIN_PERMISSION_KEY, AdminController.prototype.listMediaChecks)).toEqual([ADMIN_PERMISSIONS.CONTENT_MODERATE]);
    expect(Reflect.getMetadata(ADMIN_PERMISSION_KEY, AdminController.prototype.resolveMediaCheck)).toEqual([ADMIN_PERMISSIONS.CONTENT_MODERATE]);
  });

  it('returns both anonName and authorNickname for anonymous posts', async () => {
    const prisma = { post: { findUnique: jest.fn().mockResolvedValue(postRow()) } };
    const service = createService(prisma);

    const detail = await service.getPostDetail('post_1', circleAccess);

    expect(Object.keys(detail).sort()).toEqual([
      'allowComment',
      'anonName',
      'authorNickname',
      'boardName',
      'circleName',
      'communityId',
      'content',
      'createdAt',
      'editedAt',
      'featured',
      'id',
      'images',
      'isAnonymous',
      'likeCount',
      'mediaChecks',
      'moderationAuthority',
      'moderationVersion',
      'peizhenInfo',
      'pinned',
      'publisherScope',
      'status',
      'tags',
      'tradeStatus',
      'videoCover',
      'videoUrl',
      'visibility',
    ]);
    expect(detail.anonName).toBe('匿名小鹿');
    expect(detail.authorNickname).toBe('真实昵称');
    expect(detail.circleName).toBe('温州大学圈');
    expect(detail.boardName).toBe('表白墙');
    expect(detail.createdAt).toBe('2026-12-20T02:00:00.000Z');
    expect(detail.editedAt).toBe('2026-12-21T03:00:00.000Z');
    expect(prisma.post.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.not.objectContaining({ authorId: true, viewCount: true }),
    }));
  });

  it('returns authorNickname and a null anonName for non-anonymous posts', async () => {
    const prisma = {
      post: { findUnique: jest.fn().mockResolvedValue(postRow({ isAnonymous: false, anonName: null })) },
    };
    const service = createService(prisma);

    const detail = await service.getPostDetail('post_1', platformAccess);

    expect(detail.authorNickname).toBe('真实昵称');
    expect(detail.anonName).toBeNull();
  });

  it('returns the anon post detail whitelist without real identity fields', async () => {
    const prisma = {
      anonymousPost: { findUnique: jest.fn().mockResolvedValue(anonRow()) },
    };
    const service = createService(prisma);

    const detail = await service.getAnonPostDetail('anon_1', circleAccess);

    expect(Object.keys(detail).sort()).toEqual([
      'allowComment',
      'anonId',
      'communityId',
      'content',
      'createdAt',
      'editedAt',
      'id',
      'images',
      'likeCount',
      'locationCity',
      'locationDistrict',
      'mediaChecks',
      'moderationAuthority',
      'moderationVersion',
      'mood',
      'publisherScope',
      'rewardCount',
      'rewardTotal',
      'status',
      'videoCover',
      'videoUrl',
      'visibility',
    ]);
    expect(detail.anonId).toBe('anon_abc');
    expect(detail.editedAt).toBeNull();
    for (const forbidden of ['userId', 'authorId', 'openid', 'nickname', 'profile', 'anonToken']) {
      expect(detail).not.toHaveProperty(forbidden);
    }
    expect(prisma.anonymousPost.findUnique).toHaveBeenCalledWith({
      where: { id: 'anon_1' },
      select: expect.not.objectContaining({ userId: true, profile: true }),
    });
  });

  it('returns the job detail whitelist without merchant id or coordinates', async () => {
    const prisma = {
      jobPost: { findUnique: jest.fn().mockResolvedValue(jobRow()) },
      jobView: { create: jest.fn() },
    };
    const service = createService(prisma);

    const detail = await service.getJobPostDetail('job_1', circleAccess);

    expect(Object.keys(detail).sort()).toEqual([
      'applyMode',
      'category',
      'communityId',
      'contactPhone',
      'contactWechat',
      'createdAt',
      'customCategory',
      'description',
      'duration',
      'expireAt',
      'featured',
      'headcount',
      'id',
      'location',
      'locationCity',
      'merchantShopName',
      'moderationAuthority',
      'moderationVersion',
      'online',
      'publishedAt',
      'publisherName',
      'publisherScope',
      'questions',
      'requirements',
      'salary',
      'settlement',
      'source',
      'status',
      'takenDownAt',
      'title',
      'urgent',
      'workDates',
      'workPeriods',
    ]);
    expect(detail.source).toBe('LOCAL');
    expect(detail.merchantShopName).toBe('茶百道温大店');
    expect(detail.contactPhone).toBe('13800000000');
    expect(detail.contactWechat).toBe('wx_shop');
    for (const forbidden of ['merchantId', 'contactPhoneSnapshot', 'contactWechatSnapshot', 'locationLng', 'locationLat', 'merchant', 'userId', 'openid']) {
      expect(detail).not.toHaveProperty(forbidden);
    }
    expect(prisma.jobView.create).not.toHaveBeenCalled();
  });

  it('prefers job contact snapshots over merchant contacts for non-tutor jobs', async () => {
    const service = createService({
      jobPost: {
        findUnique: jest.fn().mockResolvedValue(jobRow({
          contactPhoneSnapshot: '13900000000',
          contactWechatSnapshot: 'wx_snapshot',
        })),
      },
    });

    const detail = await service.getJobPostDetail('job_1', circleAccess);

    expect(detail.contactPhone).toBe('13900000000');
    expect(detail.contactWechat).toBe('wx_snapshot');
  });

  it('derives the tutor job source and fixed tutor contact with the same rule as the job list', async () => {
    const resolveCommunityOwnerContact = jest.fn().mockResolvedValue({
      phone: '13700000000',
      wechat: 'wx_owner',
    });
    const prisma = {
      jobPost: {
        findUnique: jest.fn().mockResolvedValue(jobRow({
          id: 'job_tutor',
          applyMode: JobApplyMode.CONTACT_ONLY,
          publisherName: '燚桐家教',
          publisherScope: PublicationScope.PLATFORM,
          communityId: 'community_platform',
          contactPhoneSnapshot: '13900000000',
          contactWechatSnapshot: 'wx_snapshot',
        })),
      },
    };
    const service = createService(prisma, { resolveCommunityOwnerContact });

    const detail = await service.getJobPostDetail('job_tutor', platformAccess);

    expect(detail.source).toBe('TUTOR');
    expect(detail.contactPhone).toBe(TUTOR_SYNC_CONTACT);
    expect(detail.contactWechat).toBe(TUTOR_SYNC_CONTACT);
    expect(detail.userContactPhone).toBe('13700000000');
    expect(detail.userContactWechat).toBe('wx_owner');
    expect(resolveCommunityOwnerContact).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 'job_tutor' })],
      'community_platform',
    );
  });

  it('returns null tutor user contacts when the community owner has no contact info', async () => {
    const resolveCommunityOwnerContact = jest.fn().mockResolvedValue(null);
    const prisma = {
      jobPost: {
        findUnique: jest.fn().mockResolvedValue(jobRow({
          applyMode: JobApplyMode.CONTACT_ONLY,
          publisherName: '燚桐家教',
          publisherScope: PublicationScope.PLATFORM,
          communityId: 'community_platform',
        })),
      },
    };
    const service = createService(prisma, { resolveCommunityOwnerContact });

    const detail = await service.getJobPostDetail('job_tutor', platformAccess);

    expect(detail.source).toBe('TUTOR');
    expect(detail.userContactPhone).toBeNull();
    expect(detail.userContactWechat).toBeNull();
    expect(detail.contactPhone).toBe(TUTOR_SYNC_CONTACT);
  });

  it('does not return user contact fields for non-tutor jobs', async () => {
    const resolveCommunityOwnerContact = jest.fn();
    const prisma = {
      jobPost: { findUnique: jest.fn().mockResolvedValue(jobRow()) },
    };
    const service = createService(prisma, { resolveCommunityOwnerContact });

    const detail = await service.getJobPostDetail('job_1', circleAccess);

    expect(resolveCommunityOwnerContact).not.toHaveBeenCalled();
    expect(detail).not.toHaveProperty('userContactPhone');
    expect(detail).not.toHaveProperty('userContactWechat');
  });

  it('filters deleted comments and posts deleted in both platform and circle comment lists', async () => {
    const platformFindMany = jest.fn().mockResolvedValue([]);
    const platformCount = jest.fn().mockResolvedValue(0);
    const platformService = createService({
      comment: { findMany: platformFindMany, count: platformCount },
    });

    await platformService.listCommentsAdmin(undefined, 1, 20, undefined, undefined, undefined, undefined, platformAccess);

    expect(platformFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { deletedAt: null, post: { deletedAt: null } },
    }));
    expect(platformCount).toHaveBeenCalledWith({
      where: { deletedAt: null, post: { deletedAt: null } },
    });

    const circleFindMany = jest.fn().mockResolvedValue([]);
    const circleCount = jest.fn().mockResolvedValue(0);
    const circleService = createService({
      comment: { findMany: circleFindMany, count: circleCount },
    });

    await circleService.listCommentsAdmin(undefined, 1, 20, undefined, undefined, undefined, undefined, circleAccess);

    expect(circleFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        deletedAt: null,
        post: {
          deletedAt: null,
          publisherScope: PublicationScope.COMMUNITY,
          communityId: { in: ['community_a'] },
        },
      },
    }));
    expect(circleCount).toHaveBeenCalledWith({
      where: {
        deletedAt: null,
        post: {
          deletedAt: null,
          publisherScope: PublicationScope.COMMUNITY,
          communityId: { in: ['community_a'] },
        },
      },
    });
  });

  it('filters soft-deleted job posts from the admin job list and count', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const service = createService({ jobPost: { findMany, count } });

    await service.listJobPostsAdmin(1, 20, 'PLATFORM', undefined, platformAccess);

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { publisherScope: PublicationScope.PLATFORM, deletedAt: null },
    }));
    expect(count).toHaveBeenCalledWith({
      where: { publisherScope: PublicationScope.PLATFORM, deletedAt: null },
    });
  });

  it('rejects platform content for circle administrators and other-community content', async () => {
    const platformService = createService({
      post: { findUnique: jest.fn().mockResolvedValue(postRow({ publisherScope: PublicationScope.PLATFORM })) },
    });
    await expect(platformService.getPostDetail('post_1', circleAccess)).rejects.toMatchObject({ bizCode: 10003 });

    const otherCommunityService = createService({
      anonymousPost: { findUnique: jest.fn().mockResolvedValue(anonRow({ communityId: 'community_b' })) },
    });
    await expect(otherCommunityService.getAnonPostDetail('anon_1', circleAccess)).rejects.toMatchObject({ bizCode: 10003 });

    const jobPlatformService = createService({
      jobPost: { findUnique: jest.fn().mockResolvedValue(jobRow({ publisherScope: PublicationScope.PLATFORM })) },
    });
    await expect(jobPlatformService.getJobPostDetail('job_1', circleAccess)).rejects.toMatchObject({ bizCode: 10003 });
  });

  it('allows platform administrators to read platform content', async () => {
    const service = createService({
      post: { findUnique: jest.fn().mockResolvedValue(postRow({ publisherScope: PublicationScope.PLATFORM })) },
    });
    await expect(service.getPostDetail('post_1', platformAccess)).resolves.toMatchObject({ id: 'post_1' });
  });

  it('returns 40001 for missing or soft-deleted records', async () => {
    const missingService = createService({
      post: { findUnique: jest.fn().mockResolvedValue(null) },
      anonymousPost: { findUnique: jest.fn().mockResolvedValue(null) },
      jobPost: { findUnique: jest.fn().mockResolvedValue(null) },
    });
    await expect(missingService.getPostDetail('missing', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });
    await expect(missingService.getAnonPostDetail('missing', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });
    await expect(missingService.getJobPostDetail('missing', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });

    const deletedService = createService({
      post: { findUnique: jest.fn().mockResolvedValue(postRow({ deletedAt: createdAt })) },
      anonymousPost: { findUnique: jest.fn().mockResolvedValue(anonRow({ deletedAt: createdAt })) },
      jobPost: { findUnique: jest.fn().mockResolvedValue(jobRow({ deletedAt: createdAt })) },
    });
    await expect(deletedService.getPostDetail('post_1', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });
    await expect(deletedService.getAnonPostDetail('anon_1', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });
    await expect(deletedService.getJobPostDetail('job_1', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });
  });

  it('is read-only: does not increment post viewCount or job views', async () => {
    const postUpdate = jest.fn();
    const jobUpdate = jest.fn();
    const jobViewCreate = jest.fn();
    const service = createService({
      post: { findUnique: jest.fn().mockResolvedValue(postRow()), update: postUpdate },
      jobPost: { findUnique: jest.fn().mockResolvedValue(jobRow()), update: jobUpdate },
      jobView: { create: jobViewCreate },
    });

    await service.getPostDetail('post_1', platformAccess);
    await service.getJobPostDetail('job_1', platformAccess);

    expect(postUpdate).not.toHaveBeenCalled();
    expect(jobUpdate).not.toHaveBeenCalled();
    expect(jobViewCreate).not.toHaveBeenCalled();
  });

  it('lists anonymous posts with the user nickname (not anonName) for the reviewer list', async () => {
    const service = createService({
      post: {
        findMany: jest.fn().mockResolvedValue([
          postRow(),
          postRow({ id: 'post_2', isAnonymous: false, anonName: null, author: { nickname: '公开昵称' } }),
        ]),
        count: jest.fn().mockResolvedValue(2),
      },
    });

    const result = await service.listPostsAdmin(1, 20, undefined, undefined, 'COMMUNITY', 'community_a', circleAccess);

    expect(result.list[0]?.authorNickname).toBe('真实昵称');
    expect(result.list[1]?.authorNickname).toBe('公开昵称');
  });

  it('returns the comment detail whitelist without author or reply user ids', async () => {
    const prisma = { comment: { findUnique: jest.fn().mockResolvedValue(commentRow()) } };
    const service = createService(prisma);

    const detail = await service.getCommentDetail('comment_1', circleAccess);

    expect(Object.keys(detail).sort()).toEqual([
      'authorNickname',
      'content',
      'createdAt',
      'deletedAt',
      'id',
      'image',
      'likeCount',
      'pinSource',
      'pinned',
      'postId',
      'postStatus',
      'postTitle',
      'replyToNickname',
    ]);
    expect(detail.postTitle).toBe('很长的帖子标题内容');
    expect(detail.authorNickname).toBe('评论作者');
    expect(detail.replyToNickname).toBe('被回复者');
    expect(detail.deletedAt).toBeNull();
    expect(prisma.comment.findUnique).toHaveBeenCalledWith({
      where: { id: 'comment_1' },
      select: expect.not.objectContaining({ authorId: true, replyToUserId: true }),
    });
    for (const forbidden of ['authorId', 'replyToUserId', 'userId', 'openid', 'author', 'replyToUser', 'post']) {
      expect(detail).not.toHaveProperty(forbidden);
    }
  });

  it('rejects comment detail for unauthorized circles and platform content', async () => {
    const otherCommunityService = createService({
      comment: {
        findUnique: jest.fn().mockResolvedValue(commentRow({
          post: { content: 'x', status: PostStatus.APPROVED, publisherScope: PublicationScope.COMMUNITY, communityId: 'community_b', deletedAt: null },
        })),
      },
    });
    await expect(otherCommunityService.getCommentDetail('comment_1', circleAccess)).rejects.toMatchObject({ bizCode: 10003 });

    const platformService = createService({
      comment: {
        findUnique: jest.fn().mockResolvedValue(commentRow({
          post: { content: 'x', status: PostStatus.APPROVED, publisherScope: PublicationScope.PLATFORM, communityId: 'community_a', deletedAt: null },
        })),
      },
    });
    await expect(platformService.getCommentDetail('comment_1', circleAccess)).rejects.toMatchObject({ bizCode: 10003 });
  });

  it('returns 40001 when the comment or its post is missing or deleted', async () => {
    const missingService = createService({
      comment: { findUnique: jest.fn().mockResolvedValue(null) },
    });
    await expect(missingService.getCommentDetail('missing', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });

    const deletedCommentService = createService({
      comment: { findUnique: jest.fn().mockResolvedValue(commentRow({ deletedAt: createdAt })) },
    });
    await expect(deletedCommentService.getCommentDetail('comment_1', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });

    const deletedPostService = createService({
      comment: {
        findUnique: jest.fn().mockResolvedValue(commentRow({
          post: { content: 'x', status: PostStatus.APPROVED, publisherScope: PublicationScope.COMMUNITY, communityId: 'community_a', deletedAt: createdAt },
        })),
      },
    });
    await expect(deletedPostService.getCommentDetail('comment_1', platformAccess)).rejects.toMatchObject({ bizCode: 40001 });
  });

  it('returns the merchant detail whitelist without user ids or openid', async () => {
    const prisma = {
      merchant: { findUnique: jest.fn().mockResolvedValue(merchantRow()) },
      user: { findUnique: jest.fn().mockResolvedValue({ nickname: '申请人昵称' }) },
    };
    const service = createService(prisma);

    const detail = await service.getMerchantDetail('merchant_1');

    expect(Object.keys(detail).sort()).toEqual([
      'contactPhone',
      'contactWechat',
      'createdAt',
      'id',
      'licenseNo',
      'shopName',
      'status',
      'userNickname',
    ]);
    expect(detail.userNickname).toBe('申请人昵称');
    expect(detail.contactWechat).toBe('wx_shop');
    for (const forbidden of ['userId', 'openid', 'user', 'jobPosts']) {
      expect(detail).not.toHaveProperty(forbidden);
    }
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user_secret_id' },
      select: { nickname: true },
    });
  });

  it('returns 40001 for a missing merchant', async () => {
    const service = createService({
      merchant: { findUnique: jest.fn().mockResolvedValue(null) },
      user: { findUnique: jest.fn() },
    });

    await expect(service.getMerchantDetail('missing')).rejects.toMatchObject({ bizCode: 40001 });
  });
});
