import { BizException } from '../../src/common/exceptions/biz.exception';
import { BoardService } from '../../src/modules/board/board.service';

// P24-10 版块贡献榜 + 媒体流（无 schema 变更，复用 Post/Comment/PostLike/CommentLike 与版块帖子流口径）
type PrismaMockOptions = {
  boardFindFirst?: unknown;
  boardFindMany?: unknown[];
  posts?: unknown[];
  comments?: unknown[];
  postLikes?: unknown[];
  commentLikes?: unknown[];
  users?: unknown[];
  postRowsForMedia?: unknown[];
};

function buildService(opts: PrismaMockOptions = {}) {
  const boardFindFirst = jest
    .fn()
    .mockResolvedValue('boardFindFirst' in opts ? opts.boardFindFirst : { id: 'bd_1', name: '测试版块' });
  const boardFindMany = jest.fn().mockResolvedValue(opts.boardFindMany ?? [{ id: 'bd_1' }]);
  const postFindMany = jest.fn().mockImplementation(() =>
    Promise.resolve(
      opts.postRowsForMedia !== undefined && postFindMany.mock.calls.length === 1
        ? opts.postRowsForMedia
        : opts.posts ?? [],
    ),
  );
  const commentFindMany = jest.fn().mockResolvedValue(opts.comments ?? []);
  const postLikeFindMany = jest.fn().mockResolvedValue(opts.postLikes ?? []);
  const commentLikeFindMany = jest.fn().mockResolvedValue(opts.commentLikes ?? []);
  const userFindMany = jest.fn().mockResolvedValue(opts.users ?? []);
  const prisma = {
    board: { findFirst: boardFindFirst, findMany: boardFindMany },
    post: { findMany: postFindMany },
    comment: { findMany: commentFindMany },
    postLike: { findMany: postLikeFindMany },
    commentLike: { findMany: commentLikeFindMany },
    user: { findMany: userFindMany },
  };
  const community = { resolveFeedCommunityId: jest.fn().mockResolvedValue('cm_default') };
  const service = new BoardService(prisma as never, community as never);
  return {
    service,
    prismaMocks: {
      boardFindFirst,
      boardFindMany,
      postFindMany,
      commentFindMany,
      postLikeFindMany,
      commentLikeFindMany,
      userFindMany,
    },
    community,
  };
}

const mediaPost = {
  id: 'post_1',
  circleId: 'c_1',
  authorId: 'u_1',
  content: '图文帖',
  images: ['https://img/1.jpg'],
  tags: [],
  isAnonymous: false,
  anonName: null,
  videoUrl: null,
  videoCover: null,
  likeCount: 3,
  shareCount: 0,
  viewCount: 10,
  publisherScope: 'COMMUNITY',
  visibility: 'PUBLIC',
  pinned: false,
  featured: false,
  boostUntil: null,
  publishAt: null,
  allowComment: true,
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
  updatedAt: new Date('2026-12-20T10:00:00.000Z'),
  editedAt: null,
  author: { nickname: '用户一', avatarUrl: null },
  _count: { comments: 1 },
  postLikes: [],
  boardId: 'bd_1',
  board: { id: 'bd_1', name: '测试版块', groupId: 'bg_1' },
  vote: null,
};

describe('BoardService.getLeaderboard（P24-10 版块贡献榜）', () => {
  it('实名作者/评论作者/获赞归属真实用户；匿名帖聚合为匿名条目不泄露真实身份', async () => {
    const { service, prismaMocks } = buildService({
      boardFindFirst: { id: 'bd_1', name: '测试版块' },
      boardFindMany: [{ id: 'bd_2' }], // 子版块
      posts: [
        { authorId: 'u_1', isAnonymous: false },
        { authorId: 'u_anon_secret', isAnonymous: true },
      ],
      comments: [{ authorId: 'u_2' }],
      postLikes: [
        { post: { authorId: 'u_1', isAnonymous: false } },
        { post: { authorId: 'u_anon_secret', isAnonymous: true } },
      ],
      commentLikes: [{ comment: { authorId: 'u_2' } }],
      users: [
        { id: 'u_1', nickname: 'Alice', avatarUrl: 'https://a/1.png' },
        { id: 'u_2', nickname: 'Bob', avatarUrl: null },
        { id: 'u_anon_secret', nickname: '不应出现', avatarUrl: null },
      ],
    });

    const res = await service.getLeaderboard('u_2', {
      boardId: 'bd_1',
      days: 7,
      limit: 20,
    });

    // 版块含启用子版块
    expect(prismaMocks.boardFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { parentId: 'bd_1', status: 'ENABLED' } }),
    );
    // 帖子口径：APPROVED + PUBLIC + 未删除 + 当前圈子
    const postWhere = prismaMocks.postFindMany.mock.calls[0][0].where;
    expect(postWhere).toMatchObject({
      boardId: { in: ['bd_1', 'bd_2'] },
      communityId: 'cm_default',
      status: 'APPROVED',
      visibility: 'PUBLIC',
      deletedAt: null,
    });
    expect(postWhere.createdAt.gte).toBeInstanceOf(Date);

    expect(res.boardId).toBe('bd_1');
    expect(res.boardName).toBe('测试版块');
    expect(res.days).toBe(7);

    const alice = res.list.find((i) => i.userId === 'u_1');
    expect(alice).toMatchObject({ nickname: 'Alice', avatarUrl: 'https://a/1.png', postCount: 1, likeCount: 1, commentCount: 0, score: 6 });
    const bob = res.list.find((i) => i.userId === 'u_2');
    expect(bob).toMatchObject({ nickname: 'Bob', commentCount: 1, likeCount: 1, postCount: 0, score: 3 });
    const anon = res.list.find((i) => i.anonymous);
    expect(anon).toMatchObject({ userId: '', nickname: '匿名同学', avatarUrl: null, postCount: 1, commentCount: 0, likeCount: 1, score: 6 });
    // 红线：匿名帖真实作者不进入榜单、不泄露身份
    expect(res.list.some((i) => i.userId === 'u_anon_secret' || i.nickname === '不应出现')).toBe(false);
    // 榜单按分值降序
    expect(res.list.map((i) => i.score)).toEqual([...res.list.map((i) => i.score)].sort((a, b) => b - a));
    // 当前用户排名
    expect(res.me).toMatchObject({ userId: 'u_2', rank: bob?.rank });
  });

  it('版块不存在抛 40021；limit 截断榜单但 me 保留真实排名', async () => {
    const { service } = buildService({ boardFindFirst: null });
    await expect(
      service.getLeaderboard('u_1', { boardId: 'bd_missing' }),
    ).rejects.toBeInstanceOf(BizException);

    const built = buildService({
      boardFindMany: [{ id: 'bd_1' }],
      posts: [{ authorId: 'u_1', isAnonymous: false }],
      comments: [{ authorId: 'u_1' }, { authorId: 'u_1' }],
      postLikes: [],
      commentLikes: [],
      users: [{ id: 'u_1', nickname: 'Alice', avatarUrl: null }],
    });
    const res = await built.service.getLeaderboard('u_1', { days: 30, limit: 1 });
    expect(res.list).toHaveLength(1);
    expect(res.me).toMatchObject({ rank: 1, userId: 'u_1' });
  });
});

describe('BoardService.listMedia（P24-10 版块媒体流）', () => {
  it('仅筛选 images 或 videoUrl 非空帖子，按 hot 游标分页', async () => {
    const { service, prismaMocks } = buildService({
      boardFindFirst: { id: 'bd_1' },
      boardFindMany: [{ id: 'bd_2' }],
      postRowsForMedia: [mediaPost],
    });

    const res = await service.listMedia('u_1', { boardId: 'bd_1', sort: 'hot', limit: 20 });

    const args = prismaMocks.postFindMany.mock.calls[0][0];
    expect(args.where).toMatchObject({
      boardId: { in: ['bd_1', 'bd_2'] },
      communityId: 'cm_default',
      status: 'APPROVED',
      visibility: 'PUBLIC',
      deletedAt: null,
    });
    expect(args.where.OR).toEqual([
      { images: { isEmpty: false } },
      { videoUrl: { not: null } },
    ]);
    // hot 排序：likeCount desc
    expect(args.orderBy[0]).toEqual({ likeCount: 'desc' });
    expect(res.list).toHaveLength(1);
    expect(res.list[0]).toMatchObject({ id: 'post_1', images: ['https://img/1.jpg'] });
    expect(res.hasMore).toBe(false);
    expect(res.nextCursor).toBeNull();
  });

  it('版块不存在抛 40021；无启用版块直接返回空', async () => {
    const missing = buildService({ boardFindFirst: null });
    await expect(missing.service.listMedia('u_1', { boardId: 'bd_missing' })).rejects.toBeInstanceOf(BizException);

    const empty = buildService({ boardFindMany: [] });
    const res = await empty.service.listMedia('u_1', {});
    expect(res).toEqual({ list: [], nextCursor: null, hasMore: false });
  });
});
