import { PointsService } from '../../src/modules/points/points.service';
import { ADMIRE_BIZ_TYPE } from '../../src/modules/points/points.constants';

// P27 树洞/表白墙评论赞赏通知锚点：评论赞赏通知 targetId=所属帖子（区分帖子目标），extraId=commentId（便于前端定位）
describe('P27 评论赞赏通知锚点（extraId=commentId）', () => {
  it('表白墙评论赞赏：targetType=post、targetId=postId、extraId=commentId', async () => {
    const notification = { createFromActor: jest.fn().mockResolvedValue(undefined) };
    const publication = { assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined) };
    const service = new PointsService({} as never, publication as never, notification as never);
    jest.spyOn(service as any, 'resolveAdmireTarget').mockResolvedValue({
      authorId: 'author_1',
      communityId: 'cm_default',
      bizType: ADMIRE_BIZ_TYPE.COMMENT,
      bizId: 'cmt_1',
      postId: 'post_1',
    });
    jest.spyOn(service as any, 'transfer').mockResolvedValue({
      transferred: true,
      already: false,
      amount: 20,
      fromBalance: 80,
      toBalance: 120,
    });
    jest.spyOn(service as any, 'getAdmireStatsForTarget').mockResolvedValue({
      count: 1,
      total: 20,
      admired: true,
    });

    await service.admire('payer_1', 'COMMENT', 'cmt_1', 20, 'req-anchor');

    expect(notification.createFromActor).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'comment_reward',
        targetType: 'post',
        targetId: 'post_1',
        extraId: 'cmt_1',
      }),
    );
  });

  it('帖子赞赏：extraId 不写 commentId（保持 undefined）', async () => {
    const notification = { createFromActor: jest.fn().mockResolvedValue(undefined) };
    const publication = { assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined) };
    const service = new PointsService({} as never, publication as never, notification as never);
    jest.spyOn(service as any, 'resolveAdmireTarget').mockResolvedValue({
      authorId: 'author_1',
      communityId: 'cm_default',
      bizType: ADMIRE_BIZ_TYPE.POST,
      bizId: 'post_1',
      postId: 'post_1',
    });
    jest.spyOn(service as any, 'transfer').mockResolvedValue({
      transferred: true,
      already: false,
      amount: 20,
      fromBalance: 80,
      toBalance: 120,
    });
    jest.spyOn(service as any, 'getAdmireStatsForTarget').mockResolvedValue({
      count: 1,
      total: 20,
      admired: true,
    });

    await service.admire('payer_1', 'POST', 'post_1', 20, 'req-post');

    expect(notification.createFromActor).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'post_reward',
        targetType: 'post',
        targetId: 'post_1',
        extraId: undefined,
      }),
    );
  });
});
