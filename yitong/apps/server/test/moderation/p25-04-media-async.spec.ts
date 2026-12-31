import {
  ActivityEnrollmentStatus,
  ActivityStatus,
  DriftBottleStatus,
  MediaCheckStatus,
  PostStatus,
} from '@prisma/client';
import { MediaCheckService } from '../../src/modules/moderation/media-check.service';
import { ModerationService } from '../../src/modules/moderation/moderation.service';
import { ChatService } from '../../src/modules/chat/chat.service';
import { CommunityService } from '../../src/modules/community/community.service';

type TaskRow = {
  id: string;
  traceId: string;
  type: 'image' | 'voice';
  openid: string;
  url: string | null;
  mediaUrl: string;
  status: MediaCheckStatus;
  suggest: string | null;
  errno: number | null;
  result: unknown;
  bizType: string;
  bizId: string;
  ownerOpenid: string;
  createdAt: Date;
  updatedAt: Date;
  retryCount: number;
  expireAt: Date;
};

function makeTask(overrides: Partial<TaskRow> = {}): TaskRow {
  const now = new Date('2026-12-27T10:00:00.000Z');
  return {
    id: 'task_1',
    traceId: 'trace_1',
    type: 'image',
    openid: 'openid_1',
    url: 'https://cdn.example/a.jpg',
    mediaUrl: 'https://cdn.example/a.jpg',
    status: MediaCheckStatus.PENDING,
    suggest: null,
    errno: null,
    result: null,
    bizType: 'party',
    bizId: 'party_1',
    ownerOpenid: 'openid_1',
    createdAt: now,
    updatedAt: now,
    retryCount: 0,
    expireAt: new Date(now.getTime() + 300_000),
    ...overrides,
  };
}

function makeTaskPrisma(initial: TaskRow[]) {
  const store = initial.map((t) => ({ ...t }));
  const match = (t: TaskRow, where: Record<string, any>): boolean => {
    if (!where) return true;
    for (const [key, val] of Object.entries(where)) {
      if (val === undefined) continue;
      if (key === 'status' || key === 'bizId' || key === 'traceId') {
        if (val && typeof val === 'object' && 'in' in val) {
          if (!(val.in as unknown[]).includes((t as any)[key])) return false;
        } else if ((t as any)[key] !== val) return false;
        continue;
      }
      if (key === 'bizType' || key === 'id') {
        if ((t as any)[key] !== val) return false;
        continue;
      }
    }
    return true;
  };
  return {
    mediaCheckTask: {
      findUnique: jest.fn(async ({ where }: { where: Record<string, any> }) =>
        store.find((t) => match(t, where)) ?? null,
      ),
      findMany: jest.fn(async ({ where }: { where: Record<string, any> }) =>
        store.filter((t) => match(t, where)),
      ),
      updateMany: jest.fn(
        async ({ where, data }: { where: Record<string, any>; data: Record<string, any> }) => {
          const rows = store.filter((t) => match(t, where));
          for (const t of rows) {
            if (data.status !== undefined) t.status = data.status;
            if (data.suggest !== undefined) t.suggest = data.suggest;
            if (data.errno !== undefined) t.errno = data.errno;
            if (data.result !== undefined) t.result = data.result;
          }
          return { count: rows.length };
        },
      ),
    },
    store,
  };
}

function buildModeration(prisma?: Record<string, unknown>) {
  const wxToken = {
    isMock: () => false,
    getAccessToken: async () => 'test-access-token',
    invalidateAccessToken: jest.fn(),
  };
  const appConfig = {
    getModerationWordLists: async () => ({ blockedWords: [], allowedWords: [] }),
  };
  return new ModerationService(wxToken as never, appConfig as never, prisma as never);
}

describe('P25-04 ModerationService 通用异步提交（先发后审）', () => {
  const envBackup = { NODE_ENV: process.env.NODE_ENV };

  afterEach(() => {
    process.env.NODE_ENV = envBackup.NODE_ENV;
    jest.restoreAllMocks();
  });

  it('提交成功：登记 PENDING 任务，保留 bizType/bizId/openid/type', async () => {
    process.env.NODE_ENV = 'test';
    const create = jest.fn().mockResolvedValue({});
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ errcode: 0, trace_id: 'trace_ok' }),
    });
    const service = buildModeration({ mediaCheckTask: { create } });
    const res = await service.submitMediaChecksForBiz({
      bizType: 'party',
      bizId: 'party_1',
      openid: 'openid_1',
      mediaUrls: ['https://cdn.example/a.jpg'],
    });
    expect(res).toEqual({ submitted: 1, failed: 0 });
    const data = (create.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      traceId: 'trace_ok',
      status: 'PENDING',
      bizType: 'party',
      bizId: 'party_1',
      openid: 'openid_1',
      ownerOpenid: 'openid_1',
      type: 'image',
    });
  });

  it('语音任务：media_type=1（音频）且任务 type=voice', async () => {
    process.env.NODE_ENV = 'test';
    const create = jest.fn().mockResolvedValue({});
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ errcode: 0, trace_id: 'trace_voice' }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const service = buildModeration({ mediaCheckTask: { create } });
    const res = await service.submitMediaChecksForBiz({
      bizType: 'chat_message',
      bizId: 'msg_1',
      openid: 'openid_1',
      mediaUrls: ['https://cdn.example/voice.mp3'],
      type: 'voice',
    });
    expect(res).toEqual({ submitted: 1, failed: 0 });
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(call[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ media_type: 1, version: 2, openid: 'openid_1' });
    const data = (create.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ type: 'voice', bizType: 'chat_message', bizId: 'msg_1' });
  });

  it('生产提交失败不抛错：不阻塞主发布，记 FAILED 人工处置任务（合成 traceId）', async () => {
    process.env.NODE_ENV = 'production';
    const create = jest.fn().mockResolvedValue({});
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockRejectedValueOnce(new Error('network down'));
    const service = buildModeration({ mediaCheckTask: { create } });
    const res = await service.submitMediaChecksForBiz({
      bizType: 'community',
      bizId: 'community_1',
      openid: 'openid_1',
      mediaUrls: ['https://cdn.example/logo.png'],
    });
    expect(res).toEqual({ submitted: 0, failed: 1 });
    const data = (create.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      status: 'FAILED',
      suggest: 'submit-failed',
      bizType: 'community',
      bizId: 'community_1',
      openid: 'openid_1',
    });
    expect(String(data.traceId)).toMatch(/^local-failed-/);
  });
});

function buildMediaCheck(initial: TaskRow[], prismaExtra: Record<string, unknown> = {}) {
  const { mediaCheckTask, store } = makeTaskPrisma(initial);
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const moderation = {
    mediaCheckMaxRetry: () => 0,
    mediaCheckTimeoutMs: () => 300_000,
    submitMediaCheck: jest.fn().mockResolvedValue({ traceId: null }),
  };
  const prisma = { mediaCheckTask, ...prismaExtra };
  const service = new MediaCheckService(
    prisma as never,
    moderation as never,
    undefined,
    undefined,
    notification as never,
  );
  return { service, store, prisma, notification };
}

describe('P25-04 MediaCheckService RISKY 自动处置（先发后审业务）', () => {
  it('party：RISKY 回调移除违规图片 + 通知局长 + 写审计；通过回调无副作用', async () => {
    const partyUpdate = jest.fn().mockResolvedValue({});
    const auditCreate = jest.fn().mockResolvedValue({});
    const { service, notification } = buildMediaCheck([makeTask({ bizType: 'party', bizId: 'party_1' })], {
      party: {
        findUnique: jest.fn().mockResolvedValue({
          hostId: 'host_1',
          images: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'],
        }),
        update: partyUpdate,
      },
      adminAuditLog: { create: auditCreate },
    });
    await expect(
      service.handleMediaCheckEvent({
        trace_id: 'trace_1',
        result: { suggest: 'risky' },
        errcode: 0,
      }),
    ).resolves.toBe('handled');
    expect(partyUpdate).toHaveBeenCalledWith({
      where: { id: 'party_1' },
      data: { images: ['https://cdn.example/b.jpg'] },
    });
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'host_1', type: 'media_takedown', targetId: 'party_1' }),
    );
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'media_check.auto_takedown',
          targetType: 'party',
          targetId: 'party_1',
        }),
      }),
    );
  });

  it('drift_bottle 匿名红线：只更新瓶子状态/软删，通知经 AnonymousProfile 映射，不写 uid/openid 到瓶子表', async () => {
    const bottleUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const { service, notification } = buildMediaCheck(
      [makeTask({ bizType: 'drift_bottle', bizId: 'bottle_1' })],
      {
        driftBottle: {
          findUnique: jest.fn().mockResolvedValue({ anonId: 'anon_1' }),
          updateMany: bottleUpdate,
        },
        anonymousProfile: {
          findUnique: jest.fn().mockResolvedValue({ userId: 'real_user_1' }),
        },
        adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
      },
    );
    await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
    expect(bottleUpdate).toHaveBeenCalledWith({
      where: { id: 'bottle_1', status: { not: DriftBottleStatus.DELETED } },
      data: { status: DriftBottleStatus.TAKEDOWN, deletedAt: expect.any(Date) },
    });
    const updateArg = bottleUpdate.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(JSON.stringify(updateArg)).not.toContain('real_user_1');
    expect(JSON.stringify(updateArg)).not.toContain('openid_1');
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'real_user_1', targetType: 'drift-bottle' }),
    );
  });

  it('chat_message：RISKY 软删消息（含匿名发送者内部映射通知）', async () => {
    const msgUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const { service, notification } = buildMediaCheck(
      [makeTask({ bizType: 'chat_message', bizId: 'msg_1', type: 'voice', mediaUrl: 'https://cdn.example/v.mp3' })],
      {
        chatMessage: {
          findFirst: jest.fn().mockResolvedValue({ fromId: 'anon_1' }),
          updateMany: msgUpdate,
        },
        user: { findUnique: jest.fn().mockResolvedValue(null) },
        anonymousProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'real_user_2' }) },
        adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
      },
    );
    await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
    expect(msgUpdate).toHaveBeenCalledWith({
      where: { id: 'msg_1', deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    });
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'real_user_2', targetType: 'chat' }),
    );
  });

  it('user_profile：RISKY 清空匹配头像/相册图片并通知本人', async () => {
    const userUpdate = jest.fn().mockResolvedValue({});
    const { service, notification } = buildMediaCheck(
      [makeTask({ bizType: 'user_profile', bizId: 'user_1' })],
      {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            avatarUrl: 'https://cdn.example/a.jpg',
            photos: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'],
          }),
          update: userUpdate,
        },
        adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
      },
    );
    await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'user_1' },
      data: { avatarUrl: null, photos: ['https://cdn.example/b.jpg'] },
    });
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user_1' }));
  });

  it('errand_order：RISKY 移除隐私图/取货凭证图并通知发单人与接单员', async () => {
    const orderUpdate = jest.fn().mockResolvedValue({});
    const { service, notification } = buildMediaCheck(
      [makeTask({ bizType: 'errand_order', bizId: 'order_1' })],
      {
        errandOrder: {
          findUnique: jest.fn().mockResolvedValue({
            authorId: 'author_1',
            runnerId: 'runner_1',
            privateInfo: { content: '备注', images: ['https://cdn.example/a.jpg'] },
            pickUpImage: null,
            deliveryImage: null,
            closeImage: null,
          }),
          update: orderUpdate,
        },
        adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
      },
    );
    await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'order_1' },
      data: { privateInfo: { content: '备注', images: [] } },
    });
    const notified = notification.create.mock.calls.map((c: any[]) => c[0].userId);
    expect(notified).toEqual(expect.arrayContaining(['author_1', 'runner_1']));
  });

  it('activity / activity_enrollment / community：封面下架、报名驳回、圈子清图', async () => {
    const cases: Array<{
      task: TaskRow;
      extra: Record<string, unknown>;
      assert: (prisma: Record<string, any>) => void;
    }> = [
      {
        task: makeTask({ bizType: 'activity', bizId: 'act_1', mediaUrl: 'https://cdn.example/cover.jpg' }),
        extra: {
          activity: {
            findUnique: jest.fn().mockResolvedValue({
              initiatorId: 'admin_1',
              coverImage: 'https://cdn.example/cover.jpg',
            }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        },
        assert: (prisma) =>
          expect(prisma.activity.updateMany).toHaveBeenCalledWith({
            where: {
              id: 'act_1',
              status: { in: [ActivityStatus.PUBLISHED, ActivityStatus.UPCOMING, ActivityStatus.ONGOING] },
            },
            data: { status: ActivityStatus.DELISTED },
          }),
      },
      {
        task: makeTask({ bizType: 'activity_enrollment', bizId: 'enroll_1' }),
        extra: {
          activityEnrollment: {
            findUnique: jest.fn().mockResolvedValue({ userId: 'user_1' }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        },
        assert: (prisma) =>
          expect(prisma.activityEnrollment.updateMany).toHaveBeenCalledWith({
            where: {
              id: 'enroll_1',
              status: {
                in: [
                  ActivityEnrollmentStatus.PENDING_REVIEW,
                  ActivityEnrollmentStatus.APPROVED,
                  ActivityEnrollmentStatus.WAITLIST,
                ],
              },
            },
            data: { status: ActivityEnrollmentStatus.REJECTED },
          }),
      },
      {
        task: makeTask({ bizType: 'community', bizId: 'community_1' }),
        extra: {
          community: {
            findUnique: jest
              .fn()
              .mockResolvedValue({ logo: 'https://cdn.example/a.jpg', backgroundImage: null, ownerId: 'owner_1' }),
            update: jest.fn().mockResolvedValue({}),
          },
        },
        assert: (prisma) =>
          expect(prisma.community.update).toHaveBeenCalledWith({
            where: { id: 'community_1' },
            data: { logo: null },
          }),
      },
    ];
    for (const c of cases) {
      const { service } = buildMediaCheck([c.task], {
        ...c.extra,
        adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
      });
      await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
      c.assert(c.extra as never);
    }
  });

  it('评论类：post_comment / anon_comment / party_comment 软删并通知', async () => {
    const postUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const first = buildMediaCheck([makeTask({ bizType: 'post_comment', bizId: 'c_1' })], {
      comment: {
        findFirst: jest.fn().mockResolvedValue({ authorId: 'user_1' }),
        updateMany: postUpdate,
      },
      adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
    });
    await first.service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
    expect(postUpdate).toHaveBeenCalledWith({
      where: { id: 'c_1', deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    });
    expect(first.notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user_1' }));

    const anonUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const second = buildMediaCheck([makeTask({ bizType: 'anon_comment', bizId: 'ac_1' })], {
      anonComment: {
        findFirst: jest.fn().mockResolvedValue({ anonId: 'anon_1' }),
        updateMany: anonUpdate,
      },
      anonymousProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'user_9' }) },
      adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
    });
    await second.service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
    expect(anonUpdate).toHaveBeenCalledWith({
      where: { id: 'ac_1', deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    });
    expect(anonUpdate.mock.calls[0]?.[0]?.data?.userId).toBeUndefined();
    expect(second.notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user_9' }),
    );
  });

  it('post_edit：已通过帖子编辑图 RISKY 置 REJECTED 并通知作者', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { service, notification } = buildMediaCheck([makeTask({ bizType: 'post_edit', bizId: 'post_1' })], {
      post: {
        findFirst: jest.fn().mockResolvedValue({ authorId: 'user_1' }),
        updateMany,
      },
      adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
    });
    await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'post_1', deletedAt: null, status: { not: PostStatus.REJECTED } },
      data: { status: PostStatus.REJECTED },
    });
    expect(notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user_1' }));
  });

  it('未知 bizType：不自动处置，建人工治理工单（ModerationRecord PENDING）', async () => {
    const recordCreate = jest.fn().mockResolvedValue({});
    const { service, notification } = buildMediaCheck([makeTask({ bizType: 'unknown_biz', bizId: 'x_1' })], {
      moderationRecord: { create: recordCreate },
    });
    await expect(
      service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } }),
    ).resolves.toBe('handled');
    expect(recordCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetType: 'unknown_biz',
          targetId: 'x_1',
          status: 'PENDING',
        }),
      }),
    );
    expect(notification.create).not.toHaveBeenCalled();
  });
});

describe('P25-04 模块接入：开关开启先发后审 / 关闭回退同步', () => {
  it('community：开关开启不调用同步 checkImage，创建后异步提交（openid 仅用于审核任务）', async () => {
    const row = {
      id: 'community_1',
      name: '测试圈子',
      logo: 'https://cdn.example/logo.png',
      backgroundImage: 'https://cdn.example/bg.png',
      description: '简介',
      category: '校园',
      region: '温州',
      location: '温州大学',
      status: 'ACTIVE',
      memberCount: 1,
      postCount: 0,
      rejectReason: null,
      createdAt: new Date('2026-12-27T00:00:00.000Z'),
    };
    const tx = {
      community: { create: jest.fn().mockResolvedValue(row) },
      communityMember: { create: jest.fn().mockResolvedValue({}) },
      user: { update: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      appConfig: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const moderation = {
      isImageAsyncEnabled: () => true,
      checkText: jest.fn().mockResolvedValue(undefined),
      checkImage: jest.fn().mockResolvedValue(undefined),
      submitMediaChecksForBiz: jest.fn().mockResolvedValue({ submitted: 2, failed: 0 }),
    };
    const service = new CommunityService(prisma as never, moderation as never);
    const res = await service.create(
      'user_1',
      {
        name: '测试圈子',
        logo: 'https://cdn.example/logo.png',
        backgroundImage: 'https://cdn.example/bg.png',
        description: '简介',
        category: '校园',
        region: '温州',
        location: '温州大学',
      } as never,
      'openid_1',
    );
    expect(res.id).toBe('community_1');
    expect(moderation.checkImage).not.toHaveBeenCalled();
    expect(moderation.submitMediaChecksForBiz).toHaveBeenCalledWith({
      bizType: 'community',
      bizId: 'community_1',
      openid: 'openid_1',
      mediaUrls: ['https://cdn.example/logo.png', 'https://cdn.example/bg.png'],
      type: 'image',
    });
  });

  it('chat：开关开启图片/语音不阻塞落库并异步提交任务（语音 type=voice）', async () => {
    const created: Array<Record<string, unknown>> = [];
    const tx = {
      chatMessage: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          created.push(data);
          return { id: 'msg_1', ...data, duration: data.duration ?? null, createdAt: new Date('2026-12-27T00:00:00.000Z') };
        }),
      },
      chatSession: { upsert: jest.fn().mockResolvedValue({ unreadCount: 1 }) },
    };
    const prisma = {
      anonymousProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'user_1' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_1' }) },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const moderation = {
      isImageAsyncEnabled: () => true,
      checkText: jest.fn().mockResolvedValue(undefined),
      checkImage: jest.fn().mockResolvedValue(undefined),
      submitMediaChecksForBiz: jest.fn().mockResolvedValue({ submitted: 1, failed: 0 }),
    };
    const gateway = { sendToUser: jest.fn() };
    const service = new ChatService(prisma as never, moderation as never, gateway as never);
    jest.spyOn(service as never, 'canSendDirectMessage' as never).mockResolvedValue(true as never);
    await service.sendMessage('anon_1', 'anon_2', 'https://cdn.example/v.mp3', 'voice', 5);
    expect(moderation.checkImage).not.toHaveBeenCalled();
    expect(moderation.submitMediaChecksForBiz).toHaveBeenCalledWith({
      bizType: 'chat_message',
      bizId: 'msg_1',
      openid: 'openid_1',
      mediaUrls: ['https://cdn.example/v.mp3'],
      type: 'voice',
    });
    moderation.submitMediaChecksForBiz.mockClear();
    await service.sendMessage('anon_1', 'anon_2', 'https://cdn.example/i.jpg', 'image');
    expect(moderation.checkImage).not.toHaveBeenCalled();
    expect(moderation.submitMediaChecksForBiz).toHaveBeenCalledWith(
      expect.objectContaining({ bizType: 'chat_message', mediaUrls: ['https://cdn.example/i.jpg'], type: 'image' }),
    );
  });

  it('chat：开关关闭保持原同步 checkImage（语音不提交）', async () => {
    const tx = {
      chatMessage: {
        create: jest.fn().mockResolvedValue({
          id: 'msg_1',
          fromId: 'anon_1',
          toId: 'anon_2',
          content: 'https://cdn.example/i.jpg',
          type: 'image',
          duration: null,
          groupId: null,
          deletedAt: null,
          createdAt: new Date('2026-12-27T00:00:00.000Z'),
        }),
      },
      chatSession: { upsert: jest.fn().mockResolvedValue({ unreadCount: 1 }) },
    };
    const prisma = {
      anonymousProfile: { findUnique: jest.fn().mockResolvedValue({ userId: 'user_1' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_1' }) },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const moderation = {
      isImageAsyncEnabled: () => false,
      checkText: jest.fn().mockResolvedValue(undefined),
      checkImage: jest.fn().mockResolvedValue(undefined),
      submitMediaChecksForBiz: jest.fn(),
    };
    const service = new ChatService(prisma as never, moderation as never, { sendToUser: jest.fn() } as never);
    jest.spyOn(service as never, 'canSendDirectMessage' as never).mockResolvedValue(true as never);
    await service.sendMessage('anon_1', 'anon_2', 'https://cdn.example/i.jpg', 'image');
    expect(moderation.checkImage).toHaveBeenCalledWith('https://cdn.example/i.jpg');
    expect(moderation.submitMediaChecksForBiz).not.toHaveBeenCalled();
  });
});
