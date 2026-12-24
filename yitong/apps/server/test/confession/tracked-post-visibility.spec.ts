import { FavoriteService } from '../../src/modules/favorite/favorite.service';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { NotificationController } from '../../src/modules/notification/notification.controller';
import { BizException } from '../../src/common/exceptions/biz.exception';

describe('P9 返工：帖子动态（post_track）可见性与计数', () => {
  it('FavoriteService.toggle：post/post_track 仅允许可见公开帖，私密/待审/已删/不可见圈一律 70002', async () => {
    const prisma = {
      post: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const service = new FavoriteService(prisma as never);
    for (const targetType of ['post', 'post_track'] as const) {
      await expect(service.toggle('u1', targetType, 'private-post')).rejects.toMatchObject({
        bizCode: 70002,
        status: 404,
      });
      const where = prisma.post.findFirst.mock.calls.at(-1)?.[0]?.where;
      expect(where).toMatchObject({
        id: 'private-post',
        status: 'APPROVED',
        visibility: 'PUBLIC',
        deletedAt: null,
      });
      expect(Array.isArray(where.AND)).toBe(true);
      expect(where.AND[0]).toHaveProperty('OR');
    }
  });

  it('listTrackedPosts：只返回可见公开帖，total 为可见帖口径，评论数单次查询按追踪时间分桶', async () => {
    const at = (hm: string) => new Date(`2026-12-24T${hm}:00.000Z`);
    const favorites = [
      { id: 'f1', targetId: 'p1', createdAt: at('10:00') },
      { id: 'f2', targetId: 'p2-private', createdAt: at('09:30') },
      { id: 'f3', targetId: 'p3', createdAt: at('09:00') },
      { id: 'f4', targetId: 'p4-deleted', createdAt: at('08:00') },
    ];
    const prisma = {
      favorite: {
        findMany: jest.fn().mockResolvedValue(favorites),
      },
      post: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'p1', content: '帖1', images: ['img1'], isAnonymous: false },
          { id: 'p3', content: '帖3', images: [], isAnonymous: true },
        ]),
      },
      comment: {
        findMany: jest.fn().mockResolvedValue([
          { postId: 'p1', createdAt: at('09:30') }, // p1 追踪前，不计
          { postId: 'p1', createdAt: at('10:05') }, // 计
          { postId: 'p1', createdAt: at('10:10') }, // 计 + 最后一条
          { postId: 'p3', createdAt: at('09:05') }, // 计
          { postId: 'p2-private', createdAt: at('11:00') }, // 非可见帖，不计
        ]),
        count: jest.fn(() => {
          throw new Error('禁止逐条 comment.count（N+1）');
        }),
      },
    };
    const service = new NotificationService(prisma as never, {} as never);
    const result = await service.listTrackedPosts('u1', 1, 20);

    expect(result.total).toBe(2);
    expect(result.list.map((p) => p.postId)).toEqual(['p1', 'p3']);
    const p1 = result.list[0]!;
    expect(p1.commentCount).toBe(2);
    expect(p1.hasNew).toBe(true);
    expect(p1.lastCommentAt).toBe(at('10:10').toISOString());
    expect(p1.targetAnonymous).toBe(false);
    const p3 = result.list[1]!;
    expect(p3.commentCount).toBe(1);
    expect(p3.targetAnonymous).toBe(true);
    expect(p3.lastCommentAt).toBe(at('09:05').toISOString());
    expect(prisma.comment.findMany).toHaveBeenCalledTimes(1);
    // 可见性过滤下推到查询
    const postWhere = prisma.post.findMany.mock.calls[0]?.[0]?.where;
    expect(postWhere).toMatchObject({ status: 'APPROVED', visibility: 'PUBLIC', deletedAt: null });
    expect(Array.isArray(postWhere.AND)).toBe(true);
  });

  it('listTrackedPosts：分页在可见帖集合上切片', async () => {
    const at = (min: number) => new Date(Date.UTC(2026, 11, 24, 10, min));
    const favorites = [
      { id: 'f1', targetId: 'p1', createdAt: at(3) },
      { id: 'f2', targetId: 'p2', createdAt: at(2) },
      { id: 'f3', targetId: 'p3', createdAt: at(1) },
    ];
    const prisma = {
      favorite: { findMany: jest.fn().mockResolvedValue(favorites) },
      post: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'p1', content: 'c1', images: [], isAnonymous: false },
          { id: 'p2', content: 'c2', images: [], isAnonymous: false },
        ]),
      },
      comment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new NotificationService(prisma as never, {} as never);
    const page2 = await service.listTrackedPosts('u1', 2, 1);
    expect(page2.total).toBe(2);
    expect(page2.list.map((p) => p.postId)).toEqual(['p2']);
  });
});

describe('P9 返工：read-all 分类白名单', () => {
  it('显式传入非法 category 抛 40000/400 且不执行 markAllRead；合法/缺省正常', async () => {
    const notification = { markAllRead: jest.fn().mockResolvedValue({ updated: 0 }) };
    const controller = new NotificationController(notification as never);
    const req = { user: { uid: 'u1' } } as never;

    await expect(controller.markAllRead('foo', req)).rejects.toBeInstanceOf(BizException);
    await expect(controller.markAllRead('foo', req)).rejects.toMatchObject({
      bizCode: 40000,
      status: 400,
    });
    expect(notification.markAllRead).not.toHaveBeenCalled();

    await controller.markAllRead('interact', req);
    expect(notification.markAllRead).toHaveBeenLastCalledWith('u1', 'interact');
    await controller.markAllRead(undefined, req);
    expect(notification.markAllRead).toHaveBeenLastCalledWith('u1', undefined);
  });
});
