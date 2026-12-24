import { PATH_METADATA } from '@nestjs/common/constants';
import { ContentVisibilityScope, PostStatus, PublicationScope } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../../src/modules/auth/public.decorator';
import { ConfessionController } from '../../src/modules/confession/confession.controller';
import { ConfessionService } from '../../src/modules/confession/confession.service';

const now = new Date('2026-12-24T10:00:00.000Z');

function postRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'post_1',
    circleId: 'circle_1',
    communityId: 'community_a',
    authorId: 'user_author',
    content: '分享单页正文内容',
    images: ['https://example.com/a.jpg'],
    tags: ['校园'],
    isAnonymous: false,
    anonName: null,
    videoUrl: null,
    videoCover: null,
    likeCount: 3,
    shareCount: 5,
    viewCount: 10,
    status: PostStatus.APPROVED,
    publisherScope: PublicationScope.COMMUNITY,
    visibilityScope: ContentVisibilityScope.COMMUNITY,
    visibility: 'PUBLIC',
    pinned: false,
    featured: false,
    boostUntil: null,
    publishAt: null,
    allowComment: true,
    boardId: null,
    board: null,
    peizhenInfo: null,
    rewardCount: 0,
    rewardAmount: '0',
    vote: null,
    createdAt: now,
    updatedAt: now,
    editedAt: null,
    deletedAt: null,
    author: { id: 'user_author', nickname: '作者昵称', avatarUrl: 'https://example.com/avatar.jpg' },
    _count: { comments: 2 },
    postLikes: [],
    ...overrides,
  };
}

function commentRow(id: string, authorId: string, content: string) {
  return {
    id,
    postId: 'post_1',
    authorId,
    content,
    image: null,
    deletedAt: null,
    parentId: null,
    likeCount: 1,
    pinned: false,
    createdAt: now,
    author: { nickname: `评论者-${id}`, avatarUrl: null },
    replyToUser: null,
    likes: [],
    replies: [],
    _count: { replies: 0 },
  };
}

function buildShareService(options: {
  post?: Record<string, unknown> | null;
  comments?: ReturnType<typeof commentRow>[];
  updateCount?: number;
  shareCountAfter?: number;
} = {}) {
  const visibilityMarker = { marker: 'visibility' };
  const postFindFirst = jest
    .fn()
    .mockResolvedValue(options.post === undefined ? postRow() : options.post);
  const postUpdateMany = jest.fn().mockResolvedValue({ count: options.updateCount ?? 1 });
  const postFindUnique = jest.fn().mockResolvedValue({ shareCount: options.shareCountAfter ?? 6 });
  const comments = options.comments ?? [commentRow('c1', 'user_c1', '评论1'), commentRow('c2', 'user_c2', '评论2')];
  const commentFindMany = jest.fn().mockResolvedValueOnce(comments).mockResolvedValueOnce([]);
  const commentCount = jest.fn().mockResolvedValue(comments.length);
  const postLikeFindMany = jest
    .fn()
    .mockResolvedValue([{ user: { id: 'user_liker', nickname: '点赞者', avatarUrl: null } }]);
  const postRewardFindMany = jest.fn().mockResolvedValue([]);
  const prisma = {
    post: { findFirst: postFindFirst, updateMany: postUpdateMany, findUnique: postFindUnique },
    comment: { findMany: commentFindMany, count: commentCount },
    postLike: { findMany: postLikeFindMany },
    postReward: { findMany: postRewardFindMany },
  };
  const publicationPolicy = {
    postVisibilityFilter: jest.fn().mockReturnValue(visibilityMarker),
  };
  const points = {
    getAdmireDetail: jest.fn().mockResolvedValue({
      count: 2,
      total: 66,
      admired: false,
      recentAdmirers: [{ userId: 'user_admirer', nickname: '赞赏者', avatarUrl: null, isMe: false }],
    }),
    getAdmireStatsMap: jest.fn().mockResolvedValue(new Map()),
  };
  const service = new ConfessionService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    publicationPolicy as never,
    {} as never,
    points as never,
  );
  return {
    service,
    postFindFirst,
    postUpdateMany,
    postFindUnique,
    commentFindMany,
    postLikeFindMany,
    publicationPolicy,
    visibilityMarker,
  };
}

describe('P14 分享单页公开接口 + 分享计数', () => {
  it('公开接口路由注册为 /posts/:id/share，GET 免登录、POST 计数需登录', () => {
    const getMethod = ConfessionController.prototype.getSharePost;
    const postMethod = ConfessionController.prototype.sharePost;
    expect(Reflect.getMetadata(PATH_METADATA, getMethod)).toBe('posts/:id/share');
    expect(Reflect.getMetadata(PATH_METADATA, postMethod)).toBe('posts/:id/share');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, getMethod)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, postMethod)).toBeUndefined();
  });

  it('公开单页只查公开已审核未删帖，并复用 visibility 规则', async () => {
    const { service, postFindFirst, publicationPolicy } = buildShareService();
    await service.getSharePost('post_1');

    expect(publicationPolicy.postVisibilityFilter).toHaveBeenCalledWith('');
    expect(postFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'post_1',
          deletedAt: null,
          status: PostStatus.APPROVED,
          visibility: 'PUBLIC',
          AND: [publicationPolicy.postVisibilityFilter.mock.results[0]?.value],
        }),
      }),
    );
  });

  it('公开单页返回正文与脱敏后的展示字段：不泄露作者/用户真实 ID', async () => {
    const { service } = buildShareService();
    const result = await service.getSharePost('post_1');

    expect(result.post.id).toBe('post_1');
    expect(result.post.content).toBe('分享单页正文内容');
    expect(result.post.shareCount).toBe(5);
    expect(result.post.isAuthor).toBe(false);
    expect(result.post.liked).toBe(false);
    expect(result.post.authorNickname).toBe('作者昵称'); // 公开展示昵称保留
    expect(result.post.authorId).toBe(''); // 不暴露作者真实 uid
    expect(result.post.recentLikers?.every((l) => l.userId === '' && l.isMe === false)).toBe(true);
    expect(result.post.recentAdmirers?.every((a) => a.userId === '' && a.isMe === false)).toBe(true);
    expect(result.comments).toHaveLength(2);
    expect(result.total).toBe(2);
    expect(result.comments.every((c) => c.authorId === '' && c.liked === false && c.admired === false)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('user_author');
    expect(JSON.stringify(result)).not.toContain('user_c1');
    expect(JSON.stringify(result)).not.toContain('user_liker');
    expect(JSON.stringify(result)).not.toContain('user_admirer');
  });

  it('非公开/不存在帖子公开接口返回 20003', async () => {
    const { service } = buildShareService({ post: null });
    await expect(service.getSharePost('post_x')).rejects.toMatchObject({ bizCode: 20003 });
  });

  it('分享计数仅对公开已审核未删帖自增并返回最新总数与增量', async () => {
    const { service, postUpdateMany, postFindUnique, publicationPolicy } = buildShareService({
      shareCountAfter: 6,
    });
    const result = await service.incrementShareCount('post_1');

    expect(postUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'post_1',
          deletedAt: null,
          status: PostStatus.APPROVED,
          visibility: 'PUBLIC',
          AND: [publicationPolicy.postVisibilityFilter.mock.results[0]?.value],
        }),
        data: { shareCount: { increment: 1 } },
      }),
    );
    expect(postFindUnique).toHaveBeenCalledWith({
      where: { id: 'post_1' },
      select: { shareCount: true },
    });
    expect(result).toEqual({ shareCount: 6, shareTimesIncrement: 1 });
  });

  it('分享计数对非公开/不存在帖子返回 20003 且不自增', async () => {
    const { service, postFindUnique } = buildShareService({ updateCount: 0 });
    await expect(service.incrementShareCount('post_x')).rejects.toMatchObject({ bizCode: 20003 });
    expect(postFindUnique).not.toHaveBeenCalled();
  });
});
