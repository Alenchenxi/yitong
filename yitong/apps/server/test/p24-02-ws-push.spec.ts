import {
  NotificationService,
  NotificationType,
  REALTIME_PUSH_TYPE_MAP,
  buildRealtimePushFrame,
  type RealtimeNotificationSource,
} from '../src/modules/notification/notification.service';

function source(overrides: Partial<RealtimeNotificationSource> = {}): RealtimeNotificationSource {
  return {
    id: 'n_1',
    type: NotificationType.POST_COMMENT,
    title: '表白墙 · 新评论',
    content: '小明 评论了你的帖子',
    targetType: 'post',
    targetId: 'post_1',
    extraId: 'comment_1',
    actorNickname: '小明',
    actorAvatarUrl: 'https://img.example/a.png',
    actorAnonymous: false,
    thumbUrl: null,
    ...overrides,
  };
}

function buildNotificationService(overrides: {
  gateway?: { sendToUser: jest.Mock };
  prisma?: Record<string, unknown>;
} = {}) {
  const gateway = overrides.gateway ?? { sendToUser: jest.fn() };
  const prisma: any = {
    notification: {
      create: jest.fn(async ({ data }: any) => ({
        id: 'n_created',
        createdAt: new Date('2026-12-27T10:00:00.000Z'),
        ...data,
      })),
      findFirst: jest.fn(),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ openid: null, nickname: '作者', avatarUrl: 'https://img.example/author.png' }) },
    post: { findFirst: jest.fn() },
    follow: { findMany: jest.fn().mockResolvedValue([]) },
    userBlock: { findMany: jest.fn().mockResolvedValue([]) },
    ...overrides.prisma,
  };
  const wxSubscribe = { sendForNotification: jest.fn().mockResolvedValue({ sent: false, errcode: null, errmsg: 'mock' }) };
  const service = new NotificationService(prisma as never, wxSubscribe as never, undefined, gateway as never);
  return { service, prisma, gateway, wxSubscribe };
}

describe('P24-02 WS 帧映射契约', () => {
  it('评论/点赞/赞赏映射为 comment/like/reward，带 postId/commentId 与 interactGroup', () => {
    expect(buildRealtimePushFrame(source())).toMatchObject({
      type: 'comment',
      notificationId: 'n_1',
      postId: 'post_1',
      commentId: 'comment_1',
      interactGroup: 'comment',
    });
    expect(buildRealtimePushFrame(source({ type: NotificationType.COMMENT_REPLY }))).toMatchObject({ type: 'comment' });
    expect(buildRealtimePushFrame(source({ type: NotificationType.COMMENT_MENTION }))).toMatchObject({ type: 'comment' });
    expect(
      buildRealtimePushFrame(source({ type: NotificationType.POST_LIKE, extraId: null })),
    ).toMatchObject({ type: 'like', postId: 'post_1', commentId: null, interactGroup: 'like' });
    expect(
      buildRealtimePushFrame(source({ type: NotificationType.COMMENT_LIKE, extraId: 'c_9' })),
    ).toMatchObject({ type: 'like', commentId: 'c_9' });
    expect(
      buildRealtimePushFrame(source({ type: NotificationType.POST_REWARD, extraId: null })),
    ).toMatchObject({ type: 'reward', interactGroup: 'like' });
    expect(buildRealtimePushFrame(source({ type: NotificationType.COMMENT_REWARD }))).toMatchObject({
      type: 'reward',
      commentId: 'comment_1',
    });
  });

  it('攒局事件映射为 party，攒局私聊映射为定向 party_chat（带 partyId/messageId）', () => {
    const party = buildRealtimePushFrame(
      source({
        type: 'party_join',
        targetType: 'party',
        targetId: 'party_1',
        extraId: null,
      }),
    );
    expect(party).toMatchObject({
      type: 'party',
      partyId: 'party_1',
      event: 'party_join',
      interactGroup: 'party',
    });
    const chat = buildRealtimePushFrame(
      source({
        type: 'party_chat',
        title: '局内私聊新消息',
        content: '小明：大家好',
        targetType: 'party',
        targetId: 'party_1',
        extraId: 'msg_1',
      }),
    );
    expect(chat).toMatchObject({
      type: 'party_chat',
      partyId: 'party_1',
      messageId: 'msg_1',
      interactGroup: 'party',
    });
  });

  it('关注等治理类通知映射为 notify；已有专用帧类型不重复映射', () => {
    expect(
      buildRealtimePushFrame(
        source({
          type: NotificationType.POST_FOLLOW,
          targetType: 'user',
          targetId: 'follower_1',
          extraId: null,
        }),
      ),
    ).toMatchObject({ type: 'notify', targetType: 'user', targetId: 'follower_1' });
    for (const type of [
      NotificationType.SEARCH_SUBSCRIPTION,
      NotificationType.ACTIVITY_PUBLISHED,
      NotificationType.ACTIVITY_INFO_CHANGED,
      NotificationType.ERRAND_TAKEN,
      NotificationType.JOB_APPLY,
      NotificationType.BOTTLE_RECEIVED,
    ]) {
      expect(REALTIME_PUSH_TYPE_MAP[type]).toBeUndefined();
      expect(buildRealtimePushFrame(source({ type }))).toBeNull();
    }
  });

  it('匿名来源不泄露真实 uid/头像：仅匿名昵称快照，avatarUrl 恒空', () => {
    const frame = buildRealtimePushFrame(
      source({
        type: NotificationType.POST_COMMENT,
        actorAnonymous: true,
        actorNickname: '匿名同学',
        actorAvatarUrl: 'https://img.example/real-avatar.png',
        content: '匿名同学 评论了你的帖子',
      }),
    );
    expect(frame).not.toBeNull();
    expect(frame).toMatchObject({
      type: 'comment',
      senderAnonymous: true,
      actorNickname: '匿名同学',
      actorAvatarUrl: null,
    });
    const serialized = JSON.stringify(frame);
    expect(serialized).not.toContain('real-avatar');
    expect(serialized).not.toMatch(/userId|actorUid|openid|authorId/);
  });
});

describe('P24-02 NotificationService 落库后推送 WS 帧', () => {
  it('创建评论通知后推送 comment 帧给目标用户；帧内不含 actor uid/openid', async () => {
    const { service, prisma, gateway } = buildNotificationService();
    await service.createFromActor({
      actorUid: 'uid_secret_actor',
      targetUid: 'uid_target',
      type: NotificationType.POST_COMMENT,
      title: '表白墙 · 新评论',
      content: (a) => `${a} 评论了你的帖子`,
      targetType: 'post',
      targetId: 'post_1',
      extraId: 'comment_1',
    });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(gateway.sendToUser).toHaveBeenCalledTimes(1);
    const [target, frame] = gateway.sendToUser.mock.calls[0];
    expect(target).toBe('uid_target');
    expect(frame).toMatchObject({
      type: 'comment',
      postId: 'post_1',
      commentId: 'comment_1',
      actorNickname: '作者',
      thumbUrl: null,
    });
    const serialized = JSON.stringify(frame);
    expect(serialized).not.toContain('uid_secret_actor');
    expect(serialized).not.toContain('uid_target');
  });

  it('匿名来源（createFromActor actorAnonymous=true）不查真实用户，帧无真实头像/uid', async () => {
    const { service, prisma, gateway } = buildNotificationService();
    await service.createFromActor({
      actorUid: 'uid_secret_actor',
      targetUid: 'uid_target',
      type: NotificationType.POST_LIKE,
      title: '表白墙 · 新点赞',
      content: (a) => `${a} 赞了你的帖子`,
      targetType: 'post',
      targetId: 'post_1',
      actorAnonymous: true,
      actorNickname: '匿名同学',
    });
    // 只可能被 trySendSubscribeMessage 调用一次，createFromActor 不查 actor 真实资料
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(gateway.sendToUser).toHaveBeenCalledWith(
      'uid_target',
      expect.objectContaining({
        type: 'like',
        senderAnonymous: true,
        actorNickname: '匿名同学',
        actorAvatarUrl: null,
      }),
    );
    const frame = gateway.sendToUser.mock.calls[0][1];
    expect(JSON.stringify(frame)).not.toContain('uid_secret_actor');
  });

  it('攒局私聊 party_chat 定向推给每个应通知成员（单条 create 只推该成员）', async () => {
    const { service, gateway } = buildNotificationService();
    await service.create({
      userId: 'uid_member_b',
      type: 'party_chat',
      title: '局内私聊新消息',
      content: '小明：今晚几点',
      targetType: 'party',
      targetId: 'party_1',
      extraId: 'msg_1',
      actorNickname: '小明',
      actorAvatarUrl: 'https://img.example/m.png',
    });
    expect(gateway.sendToUser).toHaveBeenCalledTimes(1);
    expect(gateway.sendToUser).toHaveBeenCalledWith(
      'uid_member_b',
      expect.objectContaining({
        type: 'party_chat',
        partyId: 'party_1',
        messageId: 'msg_1',
        content: '小明：今晚几点',
      }),
    );
  });

  it('WS 推送抛错不影响站内通知创建（不双失败）', async () => {
    const gateway = {
      sendToUser: jest.fn(() => {
        throw new Error('socket down');
      }),
    };
    const { service, prisma } = buildNotificationService({ gateway });
    await expect(
      service.create({
        userId: 'u1',
        type: NotificationType.POST_LIKE,
        title: '表白墙 · 新点赞',
        content: '有人赞了你',
        targetType: 'post',
        targetId: 'post_1',
      }),
    ).resolves.toMatchObject({ id: 'n_created' });
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    expect(gateway.sendToUser).toHaveBeenCalledTimes(1);
  });

  it('createAndAwaitSubscribe 落库后同样推送（活动提醒类型不额外发通用帧）', async () => {
    const { service, gateway, prisma } = buildNotificationService();
    await service.createAndAwaitSubscribe({
      userId: 'u1',
      type: NotificationType.ACTIVITY_REMINDER,
      title: '活动提醒',
      content: '活动即将开始',
      targetType: 'activity',
      targetId: 'act_1',
    });
    // activity_reminder 不在通用映射内（activity_notify 由 activity.service 专用推送）
    expect(gateway.sendToUser).not.toHaveBeenCalled();
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);

    await service.createAndAwaitSubscribe({
      userId: 'u2',
      type: NotificationType.POST_COMMENT,
      title: '表白墙 · 新评论',
      content: '有人评论了你',
      targetType: 'post',
      targetId: 'post_2',
      extraId: 'c_2',
    });
    expect(gateway.sendToUser).toHaveBeenCalledWith(
      'u2',
      expect.objectContaining({ type: 'comment', postId: 'post_2', commentId: 'c_2' }),
    );
  });
});

describe('P24-02 新帖 / 新闲置推送（关注者、权限与匿名红线）', () => {
  const tradingPost = {
    id: 'post_1',
    authorId: 'uid_author',
    communityId: 'c_1',
    content: '出二手自行车\n九成新',
    images: ['https://img.example/bike.png'],
    videoCover: null,
    board: { groupId: 'bg_xianzhi' },
  };
  const normalPost = { ...tradingPost, board: { groupId: 'bg_tg_qushi' }, images: [] };

  it('新闲置：推 new_trade 给同圈关注者，过滤作者本人与拉黑关系，帧内不含 authorId', async () => {
    const { service, prisma, gateway } = buildNotificationService();
    prisma.post.findFirst.mockResolvedValue(tradingPost);
    prisma.follow.findMany.mockResolvedValue([{ followerId: 'uid_f1' }, { followerId: 'uid_blocked' }]);
    prisma.userBlock.findMany.mockResolvedValue([{ blockerId: 'uid_blocked', blockedId: 'uid_author' }]);

    await service.pushPostPublished({ postId: 'post_1', authorId: 'uid_author', communityId: 'c_1' });

    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'post_1',
          deletedAt: null,
          status: 'APPROVED',
          visibility: 'PUBLIC',
          isAnonymous: false,
        }),
      }),
    );
    expect(prisma.follow.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          followeeId: 'uid_author',
          followerId: { not: 'uid_author' },
          follower: { deletedAt: null, activeCommunityId: 'c_1' },
        }),
        take: 500,
      }),
    );
    expect(gateway.sendToUser).toHaveBeenCalledTimes(1);
    expect(gateway.sendToUser).toHaveBeenCalledWith(
      'uid_f1',
      expect.objectContaining({
        type: 'new_trade',
        postId: 'post_1',
        thumbUrl: 'https://img.example/bike.png',
        content: expect.stringContaining('出二手自行车'),
      }),
    );
    const frame = gateway.sendToUser.mock.calls[0][1];
    expect(JSON.stringify(frame)).not.toContain('uid_author');
  });

  it('普通新帖推 new_post；无关注者不推送', async () => {
    const { service, prisma, gateway } = buildNotificationService();
    prisma.post.findFirst.mockResolvedValue(normalPost);
    prisma.follow.findMany.mockResolvedValue([{ followerId: 'uid_f1' }]);
    await service.pushPostPublished({ postId: 'post_1', authorId: 'uid_author', communityId: 'c_1' });
    expect(gateway.sendToUser).toHaveBeenCalledWith(
      'uid_f1',
      expect.objectContaining({ type: 'new_post', postId: 'post_1' }),
    );

    const empty = buildNotificationService();
    empty.prisma.post.findFirst.mockResolvedValue(normalPost);
    empty.prisma.follow.findMany.mockResolvedValue([]);
    await empty.service.pushPostPublished({ postId: 'post_1', authorId: 'uid_author', communityId: 'c_1' });
    expect(empty.gateway.sendToUser).not.toHaveBeenCalled();
  });

  it('匿名帖/非公开帖被查询条件拦截时不推送（匿名红线）', async () => {
    const { service, prisma, gateway } = buildNotificationService();
    prisma.post.findFirst.mockResolvedValue(null);
    await service.pushPostPublished({ postId: 'post_anon', authorId: 'uid_author', communityId: 'c_1' });
    expect(prisma.post.findFirst.mock.calls[0][0].where).toMatchObject({
      isAnonymous: false,
      visibility: 'PUBLIC',
      status: 'APPROVED',
      deletedAt: null,
    });
    expect(gateway.sendToUser).not.toHaveBeenCalled();
  });

  it('schedulePostPublished 异步触发且失败不抛出', async () => {
    const { service, prisma } = buildNotificationService();
    prisma.post.findFirst.mockRejectedValue(new Error('db down'));
    expect(() =>
      service.schedulePostPublished({ postId: 'post_1', authorId: 'uid_author', communityId: 'c_1' }),
    ).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(prisma.post.findFirst).toHaveBeenCalled();
  });
});
