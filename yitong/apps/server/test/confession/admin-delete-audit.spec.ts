import { PublicationScope } from '@prisma/client';
import { ConfessionService } from '../../src/modules/confession/confession.service';

// ===== P25 管理员删评/删帖审计（平台管理员 AdminAuditLog / 社团管理员 ModerationRecord）=====

function buildService(options: {
  platform?: boolean;
  societyLink?: Record<string, unknown> | null;
  comment?: Record<string, unknown> | null;
  post?: Record<string, unknown> | null;
} = {}) {
  const adminAuditLogCreate = jest.fn().mockResolvedValue({ id: 'audit_1' });
  const moderationRecordCreate = jest.fn().mockResolvedValue({ id: 'mr_1' });
  const prisma: any = {
    comment: {
      findFirst: jest.fn().mockResolvedValue(
        options.comment === undefined
          ? {
              id: 'c1',
              authorId: 'author_1',
              deletedAt: null,
              postId: 'post_1',
              post: { publisherScope: PublicationScope.COMMUNITY, communityId: 'cm_a' },
            }
          : options.comment,
      ),
      update: jest.fn().mockResolvedValue({ id: 'c1' }),
    },
    post: {
      findFirst: jest.fn().mockResolvedValue(
        options.post === undefined
          ? {
              id: 'post_1',
              authorId: 'author_1',
              communityId: 'cm_a',
              publisherScope: PublicationScope.COMMUNITY,
            }
          : options.post,
      ),
      update: jest.fn().mockResolvedValue({ id: 'post_1' }),
    },
    societyPost: { findFirst: jest.fn().mockResolvedValue(options.societyLink ?? null) },
    community: { update: jest.fn().mockResolvedValue({ id: 'cm_a' }) },
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_platform' }) },
    adminUser: { findUnique: jest.fn().mockResolvedValue({ id: 'admin_platform' }) },
    adminAuditLog: { create: adminAuditLogCreate },
    moderationRecord: { create: moderationRecordCreate },
  };
  const publicationPolicy = {
    isPlatformUser: jest.fn().mockResolvedValue(options.platform ?? false),
    assertOwnerCanManage: jest.fn().mockResolvedValue(undefined),
    assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ConfessionService(
    prisma as never,
    { checkText: jest.fn(), checkImage: jest.fn(), checkVideoStub: jest.fn() } as never,
    { create: jest.fn() } as never,
    { getActiveCommunityId: jest.fn().mockResolvedValue('cm_a') } as never,
    publicationPolicy as never,
    { schedule: jest.fn() } as never,
  );
  return { service, prisma, publicationPolicy, adminAuditLogCreate, moderationRecordCreate };
}

describe('P25 管理员删帖/删评审计', () => {
  it('平台管理员删帖写 AdminAuditLog action=post.delete（关联 admin/openid）', async () => {
    const { service, adminAuditLogCreate, moderationRecordCreate } = buildService({ platform: true });
    await expect(service.deletePost('platform_uid', 'post_1')).resolves.toEqual({ deleted: true });
    expect(adminAuditLogCreate).toHaveBeenCalledWith({
      data: {
        actorAdminId: 'admin_platform',
        actorOpenid: 'openid_platform',
        action: 'post.delete',
        targetType: 'post',
        targetId: 'post_1',
        details: { via: 'platform_admin' },
      },
    });
    expect(moderationRecordCreate).not.toHaveBeenCalled();
  });

  it('社团管理员删帖写 ModerationRecord（ reviewerId=社团管理员，保留软删）', async () => {
    const { service, prisma, moderationRecordCreate, adminAuditLogCreate } = buildService({
      societyLink: { id: 'sp_1' },
    });
    await expect(service.deletePost('soc_admin', 'post_1')).resolves.toEqual({ deleted: true });
    expect(prisma.post.update).toHaveBeenCalledWith({
      where: { id: 'post_1' },
      data: { deletedAt: expect.any(Date) },
    });
    expect(moderationRecordCreate).toHaveBeenCalledWith({
      data: {
        targetType: 'post',
        targetId: 'post_1',
        targetPublisherScope: PublicationScope.COMMUNITY,
        targetCommunityId: 'cm_a',
        reason: '社团管理员删除帖子',
        status: 'APPROVED',
        reviewerId: 'soc_admin',
        result: '社团管理员删除',
        resolvedAt: expect.any(Date),
      },
    });
    expect(adminAuditLogCreate).not.toHaveBeenCalled();
  });

  it('作者本人删帖不写管理审计（不影响原有软删/奖励扣回逻辑）', async () => {
    const { service, adminAuditLogCreate, moderationRecordCreate } = buildService();
    await expect(service.deletePost('author_1', 'post_1')).resolves.toEqual({ deleted: true });
    expect(adminAuditLogCreate).not.toHaveBeenCalled();
    expect(moderationRecordCreate).not.toHaveBeenCalled();
  });

  it('平台管理员删评论写 AdminAuditLog action=comment.delete', async () => {
    const { service, adminAuditLogCreate } = buildService({ platform: true });
    await expect(service.deleteComment('platform_uid', 'c1')).resolves.toEqual({ deleted: true });
    expect(adminAuditLogCreate).toHaveBeenCalledWith({
      data: {
        actorAdminId: 'admin_platform',
        actorOpenid: 'openid_platform',
        action: 'comment.delete',
        targetType: 'comment',
        targetId: 'c1',
        details: { via: 'platform_admin' },
      },
    });
  });

  it('社团管理员删评论写 ModerationRecord（含帖子发布范围/圈子）', async () => {
    const { service, moderationRecordCreate, adminAuditLogCreate } = buildService({
      societyLink: { id: 'sp_1' },
    });
    await expect(service.deleteComment('soc_admin', 'c1')).resolves.toEqual({ deleted: true });
    expect(moderationRecordCreate).toHaveBeenCalledWith({
      data: {
        targetType: 'comment',
        targetId: 'c1',
        targetPublisherScope: PublicationScope.COMMUNITY,
        targetCommunityId: 'cm_a',
        reason: '社团管理员删除评论',
        status: 'APPROVED',
        reviewerId: 'soc_admin',
        result: '社团管理员删除',
        resolvedAt: expect.any(Date),
      },
    });
    expect(adminAuditLogCreate).not.toHaveBeenCalled();
  });

  it('作者本人删评论不写管理审计；已删评论幂等不重复写', async () => {
    const author = buildService();
    await expect(author.service.deleteComment('author_1', 'c1')).resolves.toEqual({ deleted: true });
    expect(author.adminAuditLogCreate).not.toHaveBeenCalled();
    expect(author.moderationRecordCreate).not.toHaveBeenCalled();

    const deleted = buildService({
      platform: true,
      comment: {
        id: 'c1',
        authorId: 'author_1',
        deletedAt: new Date(),
        postId: 'post_1',
        post: { publisherScope: PublicationScope.COMMUNITY, communityId: 'cm_a' },
      },
    });
    await expect(deleted.service.deleteComment('platform_uid', 'c1')).resolves.toEqual({ deleted: true });
    expect(deleted.adminAuditLogCreate).not.toHaveBeenCalled();
  });

  it('审计写库失败不阻断删除（软删仍生效）', async () => {
    const { service, adminAuditLogCreate } = buildService({ platform: true });
    adminAuditLogCreate.mockRejectedValue(new Error('db down'));
    await expect(service.deletePost('platform_uid', 'post_1')).resolves.toEqual({ deleted: true });
  });
});
