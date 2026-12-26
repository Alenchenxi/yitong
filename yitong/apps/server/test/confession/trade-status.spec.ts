import { PublicationScope } from '@prisma/client';
import { ConfessionService } from '../../src/modules/confession/confession.service';

// ===== P22 W2 闲置交易：作者标记已售出 / 重新上架（trade-status） =====

function buildService(options: {
  post?: Record<string, unknown> | null;
} = {}) {
  const postFindFirst = jest.fn().mockResolvedValue(
    options.post === undefined
      ? {
          id: 'post_1',
          authorId: 'user_1',
          publisherScope: PublicationScope.COMMUNITY,
          communityId: 'community_a',
          board: { groupId: 'bg_xianzhi' },
        }
      : options.post,
  );
  const postUpdate = jest.fn().mockResolvedValue({ id: 'post_1' });
  const prisma = {
    post: { findFirst: postFindFirst, update: postUpdate },
  };
  const publicationPolicy = {
    assertOwnerCanManage: jest.fn().mockResolvedValue(undefined),
    assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ConfessionService(
    prisma as never,
    { checkText: jest.fn(), checkImage: jest.fn(), checkVideoStub: jest.fn() } as never,
    { create: jest.fn() } as never,
    { getActiveCommunityId: jest.fn().mockResolvedValue('community_a') } as never,
    publicationPolicy as never,
    { schedule: jest.fn() } as never,
  );
  return { service, postFindFirst, postUpdate };
}

describe('ConfessionService.updateTradeStatus（P22 W2 闲置交易）', () => {
  it('作者可标记已售出（SOLD）并返回最新状态', async () => {
    const { service, postUpdate } = buildService();

    const result = await service.updateTradeStatus('user_1', 'post_1', { status: 'SOLD' });

    expect(result).toEqual({ id: 'post_1', tradeStatus: 'SOLD' });
    expect(postUpdate).toHaveBeenCalledWith({
      where: { id: 'post_1' },
      data: { tradeStatus: 'SOLD' },
    });
  });

  it('作者可重新上架（ON_SALE）', async () => {
    const { service, postUpdate } = buildService();

    const result = await service.updateTradeStatus('user_1', 'post_1', { status: 'ON_SALE' });

    expect(result).toEqual({ id: 'post_1', tradeStatus: 'ON_SALE' });
    expect(postUpdate).toHaveBeenCalledWith({
      where: { id: 'post_1' },
      data: { tradeStatus: 'ON_SALE' },
    });
  });

  it('非作者操作被拒（10003），不写库', async () => {
    const { service, postUpdate } = buildService();

    await expect(service.updateTradeStatus('user_2', 'post_1', { status: 'SOLD' })).rejects.toMatchObject({
      bizCode: 10003,
    });
    expect(postUpdate).not.toHaveBeenCalled();
  });

  it('非闲置交易版块帖子被拒（20021），不写库', async () => {
    const { service, postUpdate } = buildService({
      post: {
        id: 'post_2',
        authorId: 'user_1',
        publisherScope: PublicationScope.COMMUNITY,
        communityId: 'community_a',
        board: { groupId: 'bg_tougao' },
      },
    });

    await expect(service.updateTradeStatus('user_1', 'post_2', { status: 'SOLD' })).rejects.toMatchObject({
      bizCode: 20021,
    });
    expect(postUpdate).not.toHaveBeenCalled();
  });

  it('非法状态被拒（20022），不查库不写库', async () => {
    const { service, postFindFirst, postUpdate } = buildService();

    await expect(
      service.updateTradeStatus('user_1', 'post_1', { status: 'DELETED' as never }),
    ).rejects.toMatchObject({ bizCode: 20022 });
    expect(postFindFirst).not.toHaveBeenCalled();
    expect(postUpdate).not.toHaveBeenCalled();
  });

  it('帖子不存在返回 20003（404），不写库', async () => {
    const { service, postUpdate } = buildService({ post: null });

    await expect(service.updateTradeStatus('user_1', 'post_x', { status: 'SOLD' })).rejects.toMatchObject({
      bizCode: 20003,
      status: 404,
    });
    expect(postUpdate).not.toHaveBeenCalled();
  });
});
