import { PublicationScope } from '@prisma/client';
import { ConfessionService } from '../../src/modules/confession/confession.service';

// ===== P24-05 管理员删评/删帖权限：评论作者本人 OR 帖子所属社团管理员 OR 平台管理员 =====

function buildService(options: {
  comment?: Record<string, unknown> | null;
  post?: Record<string, unknown> | null;
  societyLink?: Record<string, unknown> | null;
  platform?: boolean;
} = {}) {
  const commentFindFirst = jest.fn().mockResolvedValue(
    options.comment === undefined
      ? { id: 'c1', authorId: 'author_1', deletedAt: null, postId: 'post_1' }
      : options.comment,
  );
  const commentUpdate = jest.fn().mockResolvedValue({ id: 'c1' });
  const postFindFirst = jest.fn().mockResolvedValue(
    options.post === undefined
      ? { id: 'post_1', authorId: 'author_1', communityId: 'cm_a', publisherScope: PublicationScope.COMMUNITY }
      : options.post,
  );
  const postUpdate = jest.fn().mockResolvedValue({ id: 'post_1' });
  const societyPostFindFirst = jest.fn().mockResolvedValue(options.societyLink ?? null);
  const prisma = {
    comment: { findFirst: commentFindFirst, update: commentUpdate },
    post: { findFirst: postFindFirst, update: postUpdate },
    societyPost: { findFirst: societyPostFindFirst },
    community: { update: jest.fn().mockResolvedValue({ id: 'cm_a' }) },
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
  return { service, prisma, publicationPolicy, commentFindFirst, commentUpdate, postFindFirst, postUpdate, societyPostFindFirst };
}

describe('ConfessionService 管理员删评/删帖权限（P24-05）', () => {
  it('评论作者本人可删除，不查社团归属', async () => {
    const { service, commentUpdate, societyPostFindFirst, publicationPolicy } = buildService();
    const res = await service.deleteComment('author_1', 'c1');
    expect(res).toEqual({ deleted: true });
    expect(commentUpdate).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: expect.objectContaining({ pinned: false, pinSource: null }),
    });
    expect(societyPostFindFirst).not.toHaveBeenCalled();
    expect(publicationPolicy.isPlatformUser).not.toHaveBeenCalled();
  });

  it('非作者且非管理员删除评论被拒 10003，不写库', async () => {
    const { service, commentUpdate } = buildService();
    await expect(service.deleteComment('random_uid', 'c1')).rejects.toMatchObject({ bizCode: 10003 });
    expect(commentUpdate).not.toHaveBeenCalled();
  });

  it('账号级非法用户（uid 空）删除评论被拒', async () => {
    const { service, commentUpdate } = buildService();
    await expect(service.deleteComment('', 'c1')).rejects.toMatchObject({ bizCode: 10003 });
    expect(commentUpdate).not.toHaveBeenCalled();
  });

  it('帖子所属社团 ADMIN 可删除他人评论（校验 ACTIVE 社团 + role=ADMIN）', async () => {
    const { service, commentUpdate, societyPostFindFirst } = buildService({
      societyLink: { id: 'sp_1' },
    });
    const res = await service.deleteComment('soc_admin', 'c1');
    expect(res).toEqual({ deleted: true });
    expect(societyPostFindFirst).toHaveBeenCalledWith({
      where: {
        postId: 'post_1',
        society: { status: 'ACTIVE', members: { some: { userId: 'soc_admin', role: 'ADMIN' } } },
      },
      select: { id: true },
    });
    expect(commentUpdate).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: expect.objectContaining({ pinned: false, pinSource: null }),
    });
  });

  it('平台管理员可删除任意评论（无需社团归属）', async () => {
    const { service, commentUpdate, societyPostFindFirst } = buildService({ platform: true });
    const res = await service.deleteComment('platform_uid', 'c1');
    expect(res).toEqual({ deleted: true });
    expect(societyPostFindFirst).not.toHaveBeenCalled();
    expect(commentUpdate).toHaveBeenCalled();
  });

  it('已删除评论：管理员/作者重复删除幂等返回 deleted=true 不再写库', async () => {
    const { service, commentUpdate } = buildService({
      comment: { id: 'c1', authorId: 'author_1', deletedAt: new Date(), postId: 'post_1' },
      platform: true,
    });
    const res = await service.deleteComment('platform_uid', 'c1');
    expect(res).toEqual({ deleted: true });
    expect(commentUpdate).not.toHaveBeenCalled();
  });

  it('删帖：社团 ADMIN 可删他人帖子（不触发作者奖励扣回/作者权限断言）', async () => {
    const { service, postUpdate, publicationPolicy, societyPostFindFirst } = buildService({
      societyLink: { id: 'sp_1' },
    });
    const res = await service.deletePost('soc_admin', 'post_1');
    expect(res).toEqual({ deleted: true });
    expect(societyPostFindFirst).toHaveBeenCalledWith({
      where: {
        postId: 'post_1',
        society: { status: 'ACTIVE', members: { some: { userId: 'soc_admin', role: 'ADMIN' } } },
      },
      select: { id: true },
    });
    expect(postUpdate).toHaveBeenCalledWith({
      where: { id: 'post_1' },
      data: { deletedAt: expect.any(Date) },
    });
    expect(publicationPolicy.assertOwnerCanManage).not.toHaveBeenCalled();
    expect(publicationPolicy.assertCommunityInteractionAllowed).not.toHaveBeenCalled();
  });

  it('删帖：平台管理员可删他人帖子；普通用户越权 10003；作者本人保持原校验', async () => {
    const platform = buildService({ platform: true });
    await expect(platform.service.deletePost('platform_uid', 'post_1')).resolves.toEqual({ deleted: true });
    expect(platform.postUpdate).toHaveBeenCalled();

    const normal = buildService();
    await expect(normal.service.deletePost('random_uid', 'post_1')).rejects.toMatchObject({ bizCode: 10003 });
    expect(normal.postUpdate).not.toHaveBeenCalled();

    const author = buildService();
    await expect(author.service.deletePost('author_1', 'post_1')).resolves.toEqual({ deleted: true });
    expect(author.publicationPolicy.assertOwnerCanManage).toHaveBeenCalled();
    expect(author.publicationPolicy.assertCommunityInteractionAllowed).toHaveBeenCalled();
  });
});
