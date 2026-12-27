import { FavoriteService } from '../src/modules/favorite/favorite.service';

function createPrisma(overrides: Record<string, any> = {}) {
  const prisma: any = {
    favorite: { findMany: jest.fn().mockResolvedValue([]) },
    post: { findMany: jest.fn().mockResolvedValue([]) },
    anonymousPost: { findMany: jest.fn().mockResolvedValue([]) },
    anonymousProfile: { findMany: jest.fn().mockResolvedValue([]) },
    jobPost: { findMany: jest.fn().mockResolvedValue([]) },
    board: { findMany: jest.fn().mockResolvedValue([]) },
    ...overrides,
  };
  return prisma;
}

const at = (min: number) => new Date(Date.UTC(2026, 11, 27, 10, min));

describe('P31 我的收藏列表真实卡片', () => {
  it('默认列表排除 post_track、并入 board_follow；匿名帖仅匿名昵称、不泄露真实 uid/昵称/头像', async () => {
    const favorites = [
      { id: 'f1', userId: 'u1', targetType: 'post', targetId: 'p1', createdAt: at(5) },
      { id: 'f2', userId: 'u1', targetType: 'anon_post', targetId: 'a1', createdAt: at(4) },
      { id: 'f3', userId: 'u1', targetType: 'job_post', targetId: 'j1', createdAt: at(3) },
      { id: 'f4', userId: 'u1', targetType: 'board_follow', targetId: 'b1', createdAt: at(2) },
    ];
    const prisma = createPrisma({
      favorite: { findMany: jest.fn().mockResolvedValue(favorites) },
      post: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'p1',
            content: '温州大学二手教材转让，九成新',
            images: ['https://img.example/cover.jpg'],
            videoCover: null,
            isAnonymous: false,
            anonName: null,
            author: { nickname: '真实作者昵称', avatarUrl: 'https://img.example/avatar.png' },
            board: { name: '闲置交易' },
          },
        ]),
      },
      anonymousPost: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'a1', anonId: 'anon_1', content: '树洞匿名内容', images: [], videoCover: null },
        ]),
      },
      anonymousProfile: {
        findMany: jest.fn().mockResolvedValue([{ anonId: 'anon_1', nickname: '匿名小鹿' }]),
      },
      jobPost: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'j1',
            title: '校园便利店店员',
            salary: '20元/小时',
            location: '温州大学城',
            merchant: { shopName: '示例便利店', logo: 'https://img.example/logo.png' },
          },
        ]),
      },
      board: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'b1',
            name: '二手闲置',
            intro: '校内闲置转让',
            logo: null,
            group: { name: '生活服务' },
          },
        ]),
      },
    });
    const service = new FavoriteService(prisma as never);

    const res = await service.list('u1', { page: 1, pageSize: 20 });

    expect(res.total).toBe(4);
    expect(res.list.map((item) => item.targetType)).toEqual(['post', 'anon_post', 'job_post', 'board_follow']);
    const favoriteWhere = prisma.favorite.findMany.mock.calls[0][0].where;
    expect(favoriteWhere).toEqual({ userId: 'u1', targetType: { notIn: ['post_track'] } });

    const post = res.list[0]!;
    expect(post).toMatchObject({
      title: '温州大学二手教材转让，九成新',
      summary: '版块 · 闲置交易',
      coverUrl: 'https://img.example/cover.jpg',
      authorName: '真实作者昵称',
      authorAvatarUrl: 'https://img.example/avatar.png',
      targetAnonymous: false,
      targetRoute: '/pages/post-detail/index?id=p1',
    });

    const anon = res.list[1]!;
    expect(anon).toMatchObject({
      title: '树洞匿名内容',
      authorName: '匿名小鹿',
      authorAvatarUrl: null,
      targetAnonymous: true,
      targetRoute: '/pages/treehole/detail/index?id=a1',
    });
    const anonSerialized = JSON.stringify(anon);
    expect(anonSerialized).not.toContain('真实');
    expect(anonSerialized).not.toContain('avatar.png');
    expect(anonSerialized).not.toContain('anonId');

    expect(res.list[2]).toMatchObject({
      title: '校园便利店店员',
      summary: '20元/小时 · 温州大学城',
      authorName: '示例便利店',
      targetRoute: '/pages/job/detail/index?id=j1',
    });
    expect(res.list[3]).toMatchObject({
      title: '二手闲置',
      summary: '校内闲置转让',
      authorName: '版块 · 生活服务',
      targetRoute: '/pages/board/board/index?boardId=b1&boardName=%E4%BA%8C%E6%89%8B%E9%97%B2%E7%BD%AE',
    });

    // 可见性过滤下推查询（不可见/已删目标不返回）
    const postWhere = prisma.post.findMany.mock.calls[0][0].where;
    expect(postWhere).toMatchObject({
      status: 'APPROVED',
      visibility: 'PUBLIC',
      deletedAt: null,
    });
    expect(Array.isArray(postWhere.AND)).toBe(true);
    const anonWhere = prisma.anonymousPost.findMany.mock.calls[0][0].where;
    expect(anonWhere).toMatchObject({ status: 'APPROVED', visibility: 'PUBLIC', deletedAt: null });
    const jobWhere = prisma.jobPost.findMany.mock.calls[0][0].where;
    expect(jobWhere).toMatchObject({ status: 'PUBLISHED', deletedAt: null });
    const boardWhere = prisma.board.findMany.mock.calls[0][0].where;
    expect(boardWhere).toMatchObject({ status: 'ENABLED' });
  });

  it('按 targetType 过滤：board_follow 单独查询返回版块卡片；不可见目标不计入 total', async () => {
    const prisma = createPrisma({
      favorite: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'f1', userId: 'u1', targetType: 'board_follow', targetId: 'b1', createdAt: at(2) },
          { id: 'f2', userId: 'u1', targetType: 'board_follow', targetId: 'b_missing', createdAt: at(1) },
        ]),
      },
      board: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'b1', name: '互助', intro: null, logo: 'https://img.example/b.png', group: { name: '校园' } },
        ]),
      },
    });
    const service = new FavoriteService(prisma as never);

    const res = await service.list('u1', { targetType: 'board_follow', page: 1, pageSize: 20 });

    expect(prisma.favorite.findMany.mock.calls[0][0].where).toEqual({
      userId: 'u1',
      targetType: 'board_follow',
    });
    expect(res.total).toBe(1);
    expect(res.list[0]).toMatchObject({
      id: 'f1',
      targetId: 'b1',
      title: '互助',
      summary: '版块 · 校园',
      authorName: '版块 · 校园',
    });
  });

  it('keyword 在标题/摘要/作者筛选后再分页，total 为筛选后口径', async () => {
    const prisma = createPrisma({
      favorite: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'f1', userId: 'u1', targetType: 'post', targetId: 'p1', createdAt: at(3) },
          { id: 'f2', userId: 'u1', targetType: 'post', targetId: 'p2', createdAt: at(2) },
          { id: 'f3', userId: 'u1', targetType: 'post', targetId: 'p3', createdAt: at(1) },
        ]),
      },
      post: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'p1', content: '校园歌手大赛报名', images: [], videoCover: null, isAnonymous: false, anonName: null, author: { nickname: '小明', avatarUrl: null }, board: { name: '活动' } },
          { id: 'p2', content: '二手自行车', images: [], videoCover: null, isAnonymous: false, anonName: null, author: { nickname: '校园达人', avatarUrl: null }, board: { name: '闲置' } },
          { id: 'p3', content: '求推荐图书馆座位', images: [], videoCover: null, isAnonymous: false, anonName: null, author: { nickname: '小红', avatarUrl: null }, board: null },
        ]),
      },
    });
    const service = new FavoriteService(prisma as never);

    const all = await service.list('u1', { keyword: '校园', page: 1, pageSize: 20 });
    expect(all.total).toBe(2);
    expect(all.list.map((item) => item.targetId)).toEqual(['p1', 'p2']);

    const page2 = await service.list('u1', { keyword: '校园', page: 2, pageSize: 1 });
    expect(page2.total).toBe(2);
    expect(page2.list.map((item) => item.targetId)).toEqual(['p2']);
  });

  it('匿名帖缺少匿名档案时回落「匿名同学」，不回落真实作者信息', async () => {
    const prisma = createPrisma({
      favorite: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'f1', userId: 'u1', targetType: 'anon_post', targetId: 'a9', createdAt: at(1) },
        ]),
      },
      anonymousPost: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'a9', anonId: 'anon_missing', content: '匿名帖', images: [], videoCover: null },
        ]),
      },
    });
    const service = new FavoriteService(prisma as never);
    const res = await service.list('u1', { targetType: 'anon_post', page: 1, pageSize: 20 });
    expect(res.list[0]?.authorName).toBe('匿名同学');
    expect(res.list[0]?.authorAvatarUrl).toBeNull();
    expect(res.list[0]?.targetAnonymous).toBe(true);
  });
});
