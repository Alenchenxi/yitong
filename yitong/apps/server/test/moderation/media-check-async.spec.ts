import crypto from 'node:crypto';
import {
  ContentVisibilityScope,
  MediaCheckStatus,
  ModerationAuthority,
  PostStatus,
  PublicationScope,
} from '@prisma/client';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { MediaCheckService } from '../../src/modules/moderation/media-check.service';
import { ModerationService } from '../../src/modules/moderation/moderation.service';
import { WxPushController } from '../../src/modules/payment/wx-push.controller';
import { ConfessionService } from '../../src/modules/confession/confession.service';
import { TreeholeService } from '../../src/modules/treehole/treehole.service';
import { LocationService } from '../../src/modules/job/location.service';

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
  const now = new Date('2026-12-26T10:00:00.000Z');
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
    bizType: 'post',
    bizId: 'post_1',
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
      if (key === 'expireAt') {
        if (val && typeof val === 'object' && 'lte' in val) {
          if (!(t.expireAt.getTime() <= new Date(val.lte).getTime())) return false;
        }
        continue;
      }
      if (key === 'status' || key === 'bizId' || key === 'traceId' || key === 'trace_id') {
        if (val && typeof val === 'object' && 'in' in val) {
          if (!(val.in as unknown[]).includes((t as any)[key])) return false;
        } else if ((t as any)[key] !== val) return false;
        continue;
      }
      if ((t as any)[key] !== val) return false;
    }
    return true;
  };
  const mediaCheckTask = {
    findUnique: jest.fn(async ({ where }: { where: Record<string, any> }) =>
      store.find((t) => match(t, where)) ?? null,
    ),
    findMany: jest.fn(async ({ where, take }: { where: Record<string, any>; take?: number }) =>
      store.filter((t) => match(t, where)).slice(0, take ?? 100),
    ),
    updateMany: jest.fn(async ({ where, data }: { where: Record<string, any>; data: Record<string, any> }) => {
      const rows = store.filter((t) => match(t, where));
      for (const t of rows) {
        if (data.status !== undefined) t.status = data.status;
        if (data.suggest !== undefined) t.suggest = data.suggest;
        if (data.errno !== undefined) t.errno = data.errno;
        if (data.result !== undefined) t.result = data.result;
        if (data.traceId !== undefined) t.traceId = data.traceId;
        if (data.expireAt !== undefined) t.expireAt = new Date(data.expireAt);
        if (data.retryCount && typeof data.retryCount === 'object' && 'increment' in data.retryCount) {
          t.retryCount += data.retryCount.increment;
        }
      }
      return { count: rows.length };
    }),
  };
  return { prisma: { mediaCheckTask }, store };
}

function buildModeration(overrides: { mock?: boolean; prisma?: Record<string, unknown> } = {}) {
  const wxToken = {
    isMock: () => overrides.mock === true,
    getAccessToken: async () => 'test-access-token',
    invalidateAccessToken: jest.fn(),
  };
  const appConfig = {
    getModerationWordLists: async () => ({ blockedWords: [], allowedWords: [] }),
  };
  return new ModerationService(wxToken as never, appConfig as never, overrides.prisma as never);
}

async function expectBizCode(promise: Promise<unknown>, code: number): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(BizException);
  expect((caught as BizException).bizCode).toBe(code);
}

describe('P23-06 ModerationService mediaCheckAsync v2', () => {
  const envBackup = {
    NODE_ENV: process.env.NODE_ENV,
    WX_MEDIA_CHECK_ASYNC: process.env.WX_MEDIA_CHECK_ASYNC,
    WX_MEDIA_CHECK_TIMEOUT_SECONDS: process.env.WX_MEDIA_CHECK_TIMEOUT_SECONDS,
  };
  afterEach(() => {
    process.env.NODE_ENV = envBackup.NODE_ENV;
    if (envBackup.WX_MEDIA_CHECK_ASYNC === undefined) delete process.env.WX_MEDIA_CHECK_ASYNC;
    else process.env.WX_MEDIA_CHECK_ASYNC = envBackup.WX_MEDIA_CHECK_ASYNC;
    if (envBackup.WX_MEDIA_CHECK_TIMEOUT_SECONDS === undefined) delete process.env.WX_MEDIA_CHECK_TIMEOUT_SECONDS;
    else process.env.WX_MEDIA_CHECK_TIMEOUT_SECONDS = envBackup.WX_MEDIA_CHECK_TIMEOUT_SECONDS;
    jest.restoreAllMocks();
  });

  it('环境开关默认关闭；开启且有凭证时启用，dev mock 凭证缺失回退同步', () => {
    delete process.env.WX_MEDIA_CHECK_ASYNC;
    expect(buildModeration().isImageAsyncEnabled()).toBe(false);
    process.env.WX_MEDIA_CHECK_ASYNC = 'true';
    expect(buildModeration().isImageAsyncEnabled()).toBe(true);
    expect(buildModeration({ mock: true }).isImageAsyncEnabled()).toBe(false);
  });

  it('提交 mediaCheckAsync v2 请求体正确并返回 trace_id', async () => {
    process.env.NODE_ENV = 'production';
    const fetchMock = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ errcode: 0, errmsg: 'ok', trace_id: 'trace_abc' }),
    });
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const res = await buildModeration().submitMediaCheck({
      mediaUrl: 'https://cdn.example/a.jpg',
      openid: 'openid_1',
    });
    expect(res.traceId).toBe('trace_abc');
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(call[0])).toContain('/wxa/media_check_async');
    expect(call[1]?.headers).toMatchObject({ 'Content-Type': 'application/json' });
    const body = JSON.parse(String(call[1]?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      media_url: 'https://cdn.example/a.jpg',
      media_type: 2,
      version: 2,
      scene: 4,
      openid: 'openid_1',
    });
  });

  it('生产缺 openid / 接口报错 / 缺 trace_id 一律 90003 fail-closed', async () => {
    process.env.NODE_ENV = 'production';
    await expectBizCode(
      buildModeration().submitMediaCheck({ mediaUrl: 'https://cdn.example/a.jpg' }),
      90003,
    );
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ errcode: 40001, errmsg: 'invalid credential' }),
    });
    await expectBizCode(
      buildModeration().submitMediaCheck({ mediaUrl: 'https://cdn.example/a.jpg', openid: 'o1' }),
      90003,
    );
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ errcode: 0 }),
    });
    await expectBizCode(
      buildModeration().submitMediaCheck({ mediaUrl: 'https://cdn.example/a.jpg', openid: 'o1' }),
      90003,
    );
  });

  it('非生产接口失败 fail-open 返回 null；无凭证 dev mock 跳过；prod mock 抛 90003', async () => {
    process.env.NODE_ENV = 'test';
    (globalThis as { fetch: unknown }).fetch = jest.fn().mockRejectedValueOnce(new Error('network down'));
    await expect(
      buildModeration().submitMediaCheck({ mediaUrl: 'https://cdn.example/a.jpg', openid: 'o1' }),
    ).resolves.toEqual({ traceId: null });
    await expect(
      buildModeration({ mock: true }).submitMediaCheck({ mediaUrl: 'https://cdn.example/a.jpg', openid: 'o1' }),
    ).resolves.toEqual({ traceId: null });
    process.env.NODE_ENV = 'production';
    await expectBizCode(
      buildModeration({ mock: true }).submitMediaCheck({ mediaUrl: 'https://cdn.example/a.jpg', openid: 'o1' }),
      90003,
    );
  });

  it('trackMediaCheckTask 写入内部审核表（PENDING + expireAt + biz 关联）', async () => {
    process.env.WX_MEDIA_CHECK_TIMEOUT_SECONDS = '120';
    const create = jest.fn().mockResolvedValue({});
    const service = buildModeration({ prisma: { mediaCheckTask: { create } } });
    await service.trackMediaCheckTask({
      traceId: 'trace_1',
      mediaUrl: 'https://cdn.example/a.jpg',
      openid: 'openid_1',
      bizType: 'anon_post',
      bizId: 'anon_1',
    });
    expect(create).toHaveBeenCalledTimes(1);
    const data = (create.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      traceId: 'trace_1',
      status: 'PENDING',
      openid: 'openid_1',
      ownerOpenid: 'openid_1',
      bizType: 'anon_post',
      bizId: 'anon_1',
      type: 'image',
    });
    expect((data.expireAt as Date).getTime()).toBeGreaterThan(Date.now() + 100_000);
  });

  it('同步 checkImage 在开关关闭时保持 img_sec_check v1 协议不变', async () => {
    delete process.env.WX_MEDIA_CHECK_ASYNC;
    process.env.NODE_ENV = 'test';
    const svc = buildModeration();
    expect(svc.isImageAsyncEnabled()).toBe(false);
  });
});

describe('P23-06 MediaCheckService 回调/幂等/超时/人工处理', () => {
  const envBackup = process.env.WX_MEDIA_CHECK_MAX_RETRY;
  afterEach(() => {
    if (envBackup === undefined) delete process.env.WX_MEDIA_CHECK_MAX_RETRY;
    else process.env.WX_MEDIA_CHECK_MAX_RETRY = envBackup;
  });

  function build(initial: TaskRow[], opts: { maxRetrySubmit?: string | null; timeoutMs?: number } = {}) {
    const { prisma, store } = makeTaskPrisma(initial);
    const moderation = {
      mediaCheckMaxRetry: () => Number(process.env.WX_MEDIA_CHECK_MAX_RETRY ?? 0),
      mediaCheckTimeoutMs: () => opts.timeoutMs ?? 300_000,
      submitMediaCheck: jest.fn().mockResolvedValue({ traceId: opts.maxRetrySubmit ?? null }),
    };
    const confession = {
      onMediaCheckApproved: jest.fn().mockResolvedValue(true),
      onMediaCheckRejected: jest.fn().mockResolvedValue(true),
    };
    const treehole = {
      onMediaCheckApproved: jest.fn().mockResolvedValue(true),
      onMediaCheckRejected: jest.fn().mockResolvedValue(true),
    };
    const service = new MediaCheckService(
      prisma as never,
      moderation as never,
      confession as never,
      treehole as never,
    );
    return { service, store, moderation, confession, treehole };
  }

  it('回调 suggest=pass 更新 APPROVED 并触发一次通过副作用；重复回调幂等忽略', async () => {
    const { service, confession, store } = build([makeTask()]);
    const payload = { trace_id: 'trace_1', result: { suggest: 'pass', label: 100 }, errcode: 0 };
    await expect(service.handleMediaCheckEvent(payload)).resolves.toBe('handled');
    expect(store[0]?.status).toBe(MediaCheckStatus.APPROVED);
    expect(confession.onMediaCheckApproved).toHaveBeenCalledTimes(1);
    expect(confession.onMediaCheckApproved).toHaveBeenCalledWith('post_1');
    await expect(service.handleMediaCheckEvent(payload)).resolves.toBe('ignored');
    expect(confession.onMediaCheckApproved).toHaveBeenCalledTimes(1);
  });

  it('回调 suggest=risky 标 RISKY 并触发驳回；多图任一违规即驳回', async () => {
    const { service, confession, store } = build([
      makeTask({ id: 'task_1', traceId: 'trace_1' }),
      makeTask({ id: 'task_2', traceId: 'trace_2', mediaUrl: 'https://cdn.example/b.jpg' }),
    ]);
    await service.handleMediaCheckEvent({ trace_id: 'trace_2', result: { suggest: 'risky' }, errcode: 0 });
    expect(store.find((t) => t.traceId === 'trace_2')?.status).toBe(MediaCheckStatus.RISKY);
    expect(confession.onMediaCheckRejected).toHaveBeenCalledTimes(1);
    expect(confession.onMediaCheckRejected).toHaveBeenCalledWith('post_1', '图片审核未通过');
    // 另一张后到 pass 也不得放行
    await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'pass' }, errcode: 0 });
    expect(confession.onMediaCheckApproved).not.toHaveBeenCalled();
  });

  it('多图全部 pass 后才触发通过；部分通过保持待审', async () => {
    const { service, confession, store } = build([
      makeTask({ id: 'task_1', traceId: 'trace_1' }),
      makeTask({ id: 'task_2', traceId: 'trace_2', mediaUrl: 'https://cdn.example/b.jpg' }),
    ]);
    await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'pass' } });
    expect(confession.onMediaCheckApproved).not.toHaveBeenCalled();
    expect(store[0]?.status).toBe(MediaCheckStatus.APPROVED);
    await service.handleMediaCheckEvent({ trace_id: 'trace_2', result: { suggest: 'pass' } });
    expect(confession.onMediaCheckApproved).toHaveBeenCalledTimes(1);
    expect(confession.onMediaCheckApproved).toHaveBeenCalledWith('post_1');
  });

  it('匿名树洞帖回调走 anon_post 处理分支', async () => {
    const { service, treehole, confession } = build([
      makeTask({ bizType: 'anon_post', bizId: 'anon_post_1' }),
    ]);
    await service.handleMediaCheckEvent({ trace_id: 'trace_1', result: { suggest: 'risky' } });
    expect(treehole.onMediaCheckRejected).toHaveBeenCalledWith('anon_post_1', '图片审核未通过');
    expect(confession.onMediaCheckRejected).not.toHaveBeenCalled();
  });

  it('未知 trace 忽略；errcode 非 0 标 FAILED 不自动放行；review 保持 PENDING 不自动放行', async () => {
    const { service, confession, store } = build([
      makeTask({ id: 'task_1', traceId: 'trace_1' }),
      makeTask({ id: 'task_2', traceId: 'trace_2' }),
      makeTask({ id: 'task_3', traceId: 'trace_3' }),
    ]);
    await expect(service.handleMediaCheckEvent({ trace_id: 'unknown' })).resolves.toBe('ignored');
    await expect(
      service.handleMediaCheckEvent({ trace_id: 'trace_1', errcode: 40001, result: { suggest: 'pass' } }),
    ).resolves.toBe('handled');
    expect(store.find((t) => t.traceId === 'trace_1')?.status).toBe(MediaCheckStatus.FAILED);
    await service.handleMediaCheckEvent({ trace_id: 'trace_2', result: { suggest: 'review' }, errcode: 0 });
    expect(store.find((t) => t.traceId === 'trace_2')?.status).toBe(MediaCheckStatus.PENDING);
    expect(confession.onMediaCheckApproved).not.toHaveBeenCalled();
    expect(confession.onMediaCheckRejected).not.toHaveBeenCalled();
  });

  it('超时未回调默认标 EXPIRED 保持待审；配置重试时先重提并刷新 traceId/retryCount', async () => {
    delete process.env.WX_MEDIA_CHECK_MAX_RETRY;
    const now = new Date('2026-12-26T10:10:00.000Z');
    const overdue = makeTask({ expireAt: new Date('2026-12-26T10:05:00.000Z') });
    const first = build([overdue]);
    const r1 = await first.service.expireOverdueTasks(now);
    expect(r1).toEqual({ expired: 1, retried: 0 });
    expect(first.store[0]?.status).toBe(MediaCheckStatus.EXPIRED);
    expect(first.confession.onMediaCheckApproved).not.toHaveBeenCalled();
    expect(first.confession.onMediaCheckRejected).not.toHaveBeenCalled();

    process.env.WX_MEDIA_CHECK_MAX_RETRY = '1';
    const second = build([overdue], { maxRetrySubmit: 'trace_retry' });
    const r2 = await second.service.expireOverdueTasks(now);
    expect(r2).toEqual({ expired: 0, retried: 1 });
    expect(second.moderation.submitMediaCheck).toHaveBeenCalledWith({
      mediaUrl: 'https://cdn.example/a.jpg',
      openid: 'openid_1',
      mediaType: 'image',
    });
    expect(second.store[0]).toMatchObject({
      status: MediaCheckStatus.PENDING,
      traceId: 'trace_retry',
      retryCount: 1,
    });

    // 重试次数耗尽 -> EXPIRED
    const third = build([{ ...overdue, retryCount: 1 }]);
    const r3 = await third.service.expireOverdueTasks(now);
    expect(r3).toEqual({ expired: 1, retried: 0 });
    expect(third.store[0]?.status).toBe(MediaCheckStatus.EXPIRED);
  });

  it('管理端人工处理：approve/reject 驱动业务，已处理任务幂等返回 unchanged', async () => {
    const expired = makeTask({ status: MediaCheckStatus.EXPIRED });
    const { service, confession, store } = build([expired]);
    const res = await service.manualResolveTask('task_1', 'approve', '人工确认无误');
    expect(res).toEqual({ id: 'task_1', status: MediaCheckStatus.APPROVED, effect: 'approved' });
    expect(store[0]?.suggest).toBe('manual-approve');
    expect(confession.onMediaCheckApproved).toHaveBeenCalledTimes(1);
    const again = await service.manualResolveTask('task_1', 'reject');
    expect(again.effect).toBe('unchanged');
    expect(confession.onMediaCheckRejected).not.toHaveBeenCalled();
  });

  it('人工 reject 对标 RISKY 并触发驳回', async () => {
    const failed = makeTask({ status: MediaCheckStatus.FAILED });
    const { service, confession } = build([failed]);
    const res = await service.manualResolveTask('task_1', 'reject', '人工判定违规');
    expect(res.status).toBe(MediaCheckStatus.RISKY);
    expect(confession.onMediaCheckRejected).toHaveBeenCalledWith('post_1', '图片审核未通过');
  });
});

describe('P23-06 WxPushController wxa_media_check 事件分支', () => {
  function buildController(token?: string) {
    const payment = {
      xpayDeliverNotify: jest.fn().mockResolvedValue({ ErrCode: 0 }),
      xpayRefundNotify: jest.fn().mockResolvedValue({ ErrCode: 0 }),
    };
    const config = { get: jest.fn((k: string) => (k === 'WX_PUSH_TOKEN' ? token : undefined)) };
    const mediaCheck = { handleMediaCheckEvent: jest.fn().mockResolvedValue('handled') };
    const controller = new WxPushController(payment as never, config as never, mediaCheck as never);
    return { controller, payment, mediaCheck };
  }
  const oldEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = oldEnv;
  });

  function req(payload: Record<string, unknown>, query: Record<string, string> = {}) {
    return {
      rawBody: Buffer.from(JSON.stringify(payload), 'utf8'),
      query,
    } as never;
  }

  it('未配置 token 时开发态放行并调用 handleMediaCheckEvent；生产态 403 拒绝', async () => {
    process.env.NODE_ENV = 'test';
    const { controller, mediaCheck } = buildController(undefined);
    const res = { status: jest.fn() };
    const out = await controller.handle(
      req({ Event: 'wxa_media_check', trace_id: 'trace_1', result: { suggest: 'pass' } }),
      res as never,
    );
    expect(out).toBe('success');
    expect(mediaCheck.handleMediaCheckEvent).toHaveBeenCalledTimes(1);
    expect(mediaCheck.handleMediaCheckEvent).toHaveBeenCalledWith(
      expect.objectContaining({ trace_id: 'trace_1' }),
    );

    process.env.NODE_ENV = 'production';
    const res2 = { status: jest.fn() };
    const out2 = await controller.handle(
      req({ Event: 'wxa_media_check', trace_id: 'trace_1' }),
      res2 as never,
    );
    expect(out2).toBe('invalid signature');
    expect(res2.status).toHaveBeenCalledWith(403);
    expect(mediaCheck.handleMediaCheckEvent).toHaveBeenCalledTimes(1);
  });

  it('配置 token 后校验 sha1 签名：合法通过，非法 403 且不处理', async () => {
    const token = 'push-token';
    const timestamp = '1700000000';
    const nonce = 'nonce123';
    const signature = crypto
      .createHash('sha1')
      .update([token, timestamp, nonce].sort().join(''))
      .digest('hex');
    const { controller, mediaCheck } = buildController(token);
    const res = { status: jest.fn() };
    const out = await controller.handle(
      req({ Event: 'wxa_media_check', trace_id: 'trace_1' }, { signature, timestamp, nonce }),
      res as never,
    );
    expect(out).toBe('success');
    expect(mediaCheck.handleMediaCheckEvent).toHaveBeenCalledTimes(1);

    const res2 = { status: jest.fn() };
    const out2 = await controller.handle(
      req({ Event: 'wxa_media_check', trace_id: 'trace_1' }, { signature: 'bad', timestamp, nonce }),
      res2 as never,
    );
    expect(out2).toBe('invalid signature');
    expect(res2.status).toHaveBeenCalledWith(403);
    expect(mediaCheck.handleMediaCheckEvent).toHaveBeenCalledTimes(1);
  });

  it('支付事件分支保持兼容（xpay_goods_deliver_notify）', async () => {
    const { controller, payment, mediaCheck } = buildController(undefined);
    const out = await controller.handle(
      req({ Event: 'xpay_goods_deliver_notify', OrderId: 'o1' }),
      { status: jest.fn() } as never,
    );
    expect(payment.xpayDeliverNotify).toHaveBeenCalledTimes(1);
    expect(mediaCheck.handleMediaCheckEvent).not.toHaveBeenCalled();
    expect(out).toEqual({ ErrCode: 0 });
  });
});

// ===== 业务接入：confession / treehole 发帖与回调副作用 =====

const now = new Date('2026-12-26T10:00:00.000Z');

function postRow(data: Record<string, unknown>) {
  return {
    id: 'post_1',
    circleId: 'circle_1',
    communityId: 'community_a',
    authorId: 'user_1',
    content: '带图帖子',
    images: [],
    tags: [],
    isAnonymous: false,
    anonName: null,
    videoUrl: null,
    videoCover: null,
    likeCount: 0,
    viewCount: 0,
    status: (data.status as string) ?? 'APPROVED',
    publisherScope: PublicationScope.COMMUNITY,
    visibilityScope: ContentVisibilityScope.ALL_COMMUNITIES,
    moderationAuthority: ModerationAuthority.COMMUNITY,
    moderationVersion: 0,
    visibility: 'PUBLIC',
    pinned: false,
    featured: false,
    boostUntil: null,
    topicId: null,
    publishAt: null,
    rewardCount: 0,
    rewardAmount: '0',
    createdAt: now,
    updatedAt: now,
    editedAt: null,
    deletedAt: null,
    allowComment: true,
    tradeStatus: null,
    boardId: 'bd_1',
    author: { id: 'user_1', nickname: '小明', avatarUrl: null },
    _count: { comments: 0 },
    postLikes: [],
    ...data,
  };
}

function buildConfession(opts: { asyncEnabled?: boolean } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const txPostCreate = jest.fn(async (args: { data: Record<string, unknown> }) => {
    created.push(args.data);
    return postRow(args.data);
  });
  const tx = {
    post: { create: txPostCreate },
    community: { update: jest.fn().mockResolvedValue({}) },
    societyPost: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    circle: { findUnique: jest.fn().mockResolvedValue({ id: 'circle_1' }) },
    board: {
      findFirst: jest.fn().mockResolvedValue({ id: 'bd_1', parentId: null, groupId: 'bg_tougao' }),
      count: jest.fn().mockResolvedValue(0),
    },
    post: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      create: txPostCreate,
    },
    moderationRecord: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const moderation = {
    isImageAsyncEnabled: () => opts.asyncEnabled === true,
    checkText: jest.fn().mockResolvedValue(undefined),
    checkImage: jest.fn().mockResolvedValue(undefined),
    submitMediaCheck: jest.fn(async ({ mediaUrl }: { mediaUrl: string }) => ({
      traceId: `trace_${mediaUrl.slice(-5, -4)}`,
    })),
    trackMediaCheckTask: jest.fn().mockResolvedValue(undefined),
    checkVideoStub: jest.fn(),
  };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const community = {
    getActiveCommunityId: jest.fn().mockResolvedValue('community_a'),
    resolveFeedCommunityId: jest.fn().mockResolvedValue('community_a'),
  };
  const publicationPolicy = {
    assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined),
    resolveForUser: jest.fn().mockResolvedValue(PublicationScope.COMMUNITY),
    assertOwnerCanManageInTransaction: jest.fn().mockResolvedValue(undefined),
    assertCommunityInteractionAllowedInTransaction: jest.fn().mockResolvedValue(undefined),
    assertOwnerCanManage: jest.fn().mockResolvedValue(undefined),
  };
  const subscriptionNotify = { schedule: jest.fn() };
  const points = { awardPost: jest.fn().mockResolvedValue(undefined) };
  const service = new ConfessionService(
    prisma as never,
    moderation as never,
    notification as never,
    community as never,
    publicationPolicy as never,
    subscriptionNotify as never,
    points as never,
  );
  return { service, prisma, moderation, subscriptionNotify, points, notification, created, tx };
}

describe('P23-06 表白墙异步图片审核接入', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('开关开启：带图发帖先落 PENDING 并登记任务，不发订阅/发帖奖励', async () => {
    const { service, moderation, created, subscriptionNotify, points, tx } = buildConfession({ asyncEnabled: true });
    const res = await service.createPost('user_1', 'openid_1', 'circle_1', {
      content: '带图帖子',
      boardId: 'bd_1',
      images: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'],
    } as never);
    expect(res.status).toBe(PostStatus.PENDING);
    expect(created[0]?.status).toBe(PostStatus.PENDING);
    expect(moderation.submitMediaCheck).toHaveBeenCalledTimes(2);
    expect(moderation.submitMediaCheck).toHaveBeenCalledWith({
      mediaUrl: 'https://cdn.example/a.jpg',
      openid: 'openid_1',
    });
    expect(moderation.trackMediaCheckTask).toHaveBeenCalledTimes(2);
    expect(moderation.trackMediaCheckTask).toHaveBeenCalledWith(
      expect.objectContaining({
        openid: 'openid_1',
        bizType: 'post',
        bizId: 'post_1',
        type: 'image',
      }),
      tx,
    );
    expect(moderation.checkImage).not.toHaveBeenCalled();
    expect(subscriptionNotify.schedule).not.toHaveBeenCalled();
    expect(points.awardPost).not.toHaveBeenCalled();
  });

  it('开关关闭（默认）：行为与现完全一致，同步 checkImage → APPROVED + 发布副作用', async () => {
    const { service, moderation, created, subscriptionNotify, points } = buildConfession({ asyncEnabled: false });
    const res = await service.createPost('user_1', 'openid_1', 'circle_1', {
      content: '带图帖子',
      boardId: 'bd_1',
      images: ['https://cdn.example/a.jpg'],
    } as never);
    expect(res.status).toBe(PostStatus.APPROVED);
    expect(created[0]?.status).toBe(PostStatus.APPROVED);
    expect(moderation.checkImage).toHaveBeenCalledWith('https://cdn.example/a.jpg');
    expect(moderation.submitMediaCheck).not.toHaveBeenCalled();
    expect(moderation.trackMediaCheckTask).not.toHaveBeenCalled();
    expect(subscriptionNotify.schedule).toHaveBeenCalledTimes(1);
    expect(points.awardPost).toHaveBeenCalledWith('user_1', 'post_1');
  });

  it('回调通过：PENDING→APPROVED + 发布副作用仅执行一次', async () => {
    const { service, prisma, subscriptionNotify, points } = buildConfession();
    prisma.post.findFirst.mockResolvedValue({
      id: 'post_1',
      authorId: 'user_1',
      communityId: 'community_a',
      content: '带图帖子',
      visibility: 'PUBLIC',
    });
    prisma.post.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(service.onMediaCheckApproved('post_1')).resolves.toBe(true);
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { id: 'post_1', status: PostStatus.PENDING, deletedAt: null },
      data: { status: PostStatus.APPROVED },
    });
    expect(subscriptionNotify.schedule).toHaveBeenCalledTimes(1);
    expect(points.awardPost).toHaveBeenCalledTimes(1);
    await expect(service.onMediaCheckApproved('post_1')).resolves.toBe(false);
    expect(subscriptionNotify.schedule).toHaveBeenCalledTimes(1);
    expect(points.awardPost).toHaveBeenCalledTimes(1);
  });

  it('回调违规：PENDING→REJECTED + 留痕 + 通知作者', async () => {
    const { service, prisma, notification } = buildConfession();
    prisma.post.findFirst.mockResolvedValue({ id: 'post_1', authorId: 'user_1', status: 'PENDING' });
    prisma.post.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.onMediaCheckRejected('post_1', '图片审核未通过')).resolves.toBe(true);
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      where: { id: 'post_1', status: PostStatus.PENDING, deletedAt: null },
      data: { status: PostStatus.REJECTED },
    });
    expect(prisma.moderationRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ targetType: 'post', targetId: 'post_1', status: 'REJECTED' }),
      }),
    );
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user_1', type: 'post_takedown', targetId: 'post_1' }),
    );
  });

  it('审核中帖子禁止编辑（20003/409）', async () => {
    const { service, prisma } = buildConfession();
    prisma.post.findFirst.mockResolvedValue({
      id: 'post_1',
      authorId: 'user_1',
      isAnonymous: false,
      anonName: null,
      publisherScope: PublicationScope.COMMUNITY,
      communityId: 'community_a',
      status: 'PENDING',
      visibility: 'PUBLIC',
      boardId: 'bd_1',
      tradeStatus: null,
      board: { groupId: 'bg_tougao' },
      vote: null,
    });
    await expect(
      service.editPost('user_1', 'post_1', 'openid_1', { content: '修改' } as never),
    ).rejects.toMatchObject({ bizCode: 20003, status: 409 });
    expect(prisma.post.updateMany).not.toHaveBeenCalled();
  });
});

function anonPostRow(data: Record<string, unknown>) {
  return {
    id: 'anon_post_1',
    communityId: 'community_a',
    anonId: 'anon_1',
    content: '带图树洞',
    images: [],
    mood: null,
    status: (data.status as string) ?? 'APPROVED',
    visibility: 'PUBLIC',
    visibilityScope: ContentVisibilityScope.ALL_COMMUNITIES,
    publisherScope: PublicationScope.COMMUNITY,
    createdAt: now,
    updatedAt: now,
    editedAt: null,
    likeCount: 0,
    viewCount: 0,
    boostUntil: null,
    likes: [],
    _count: { comments: 0 },
    ...data,
  };
}

function buildTreehole(opts: { asyncEnabled?: boolean } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const create = jest.fn(async (args: { data: Record<string, unknown> }) => {
    created.push(args.data);
    return anonPostRow(args.data);
  });
  const tx = { anonymousPost: { create } };
  const prisma = {
    anonymousProfile: {
      findUnique: jest.fn().mockResolvedValue({ userId: 'user_1', anonId: 'anon_1' }),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ openid: 'openid_1' }) },
    anonymousPost: {
      create,
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    anonPostLike: { count: jest.fn().mockResolvedValue(0), findUnique: jest.fn() },
    moderationRecord: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const moderation = {
    isImageAsyncEnabled: () => opts.asyncEnabled === true,
    checkText: jest.fn().mockResolvedValue(undefined),
    checkImage: jest.fn().mockResolvedValue(undefined),
    submitMediaCheck: jest.fn(async ({ mediaUrl }: { mediaUrl: string }) => ({
      traceId: `trace_${mediaUrl.slice(-5, -4)}`,
    })),
    trackMediaCheckTask: jest.fn().mockResolvedValue(undefined),
    checkVideoStub: jest.fn(),
  };
  const community = {
    getActiveCommunityId: jest.fn().mockResolvedValue('community_a'),
    resolveFeedCommunityId: jest.fn().mockResolvedValue('community_a'),
  };
  const publicationPolicy = {
    resolveForAnon: jest.fn().mockResolvedValue(PublicationScope.COMMUNITY),
    assertAnonCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined),
    assertOwnerCanManageInTransaction: jest.fn().mockResolvedValue(undefined),
    assertCommunityInteractionAllowedInTransaction: jest.fn().mockResolvedValue(undefined),
    anonymousPostVisibilityFilter: jest.fn().mockReturnValue({}),
  };
  const subscriptionNotify = { schedule: jest.fn() };
  const notification = { create: jest.fn().mockResolvedValue({}) };
  const service = new TreeholeService(
    prisma as never,
    {} as never,
    moderation as never,
    {} as never,
    {} as never,
    community as never,
    publicationPolicy as never,
    new LocationService(),
    subscriptionNotify as never,
    notification as never,
  );
  return { service, prisma, moderation, subscriptionNotify, notification, created, tx };
}

describe('P23-06 树洞异步图片审核接入（匿名红线）', () => {
  it('开关开启：带图树洞帖落 PENDING，openid 只进内部审核表不写 AnonymousPost', async () => {
    const { service, moderation, created, subscriptionNotify, tx } = buildTreehole({ asyncEnabled: true });
    const res = await service.createPost('anon_1', {
      content: '带图树洞',
      images: ['https://cdn.example/a.jpg'],
    } as never);
    expect(res.status).toBe(PostStatus.PENDING);
    expect(created[0]?.status).toBe(PostStatus.PENDING);
    // 匿名红线：匿名业务表 data 不含 openid/userId/uid
    expect(created[0]).not.toHaveProperty('openid');
    expect(created[0]).not.toHaveProperty('userId');
    expect(created[0]).not.toHaveProperty('uid');
    expect(JSON.stringify(created[0])).not.toContain('openid_1');
    expect(moderation.submitMediaCheck).toHaveBeenCalledWith({
      mediaUrl: 'https://cdn.example/a.jpg',
      openid: 'openid_1',
    });
    expect(moderation.trackMediaCheckTask).toHaveBeenCalledWith(
      expect.objectContaining({
        openid: 'openid_1',
        bizType: 'anon_post',
        bizId: 'anon_post_1',
        type: 'image',
      }),
      tx,
    );
    expect(subscriptionNotify.schedule).not.toHaveBeenCalled();
    expect(res).not.toHaveProperty('uid');
    expect(res).not.toHaveProperty('userId');
    expect(res).not.toHaveProperty('openid');
  });

  it('开关关闭：同步 checkImage 并直接 APPROVED + 订阅通知', async () => {
    const { service, moderation, created, subscriptionNotify } = buildTreehole({ asyncEnabled: false });
    const res = await service.createPost('anon_1', {
      content: '带图树洞',
      images: ['https://cdn.example/a.jpg'],
    } as never);
    expect(res.status).toBe(PostStatus.APPROVED);
    expect(created[0]?.status).toBe(PostStatus.APPROVED);
    expect(moderation.checkImage).toHaveBeenCalledWith('https://cdn.example/a.jpg');
    expect(subscriptionNotify.schedule).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'anon_post_1', anonymous: true }),
    );
  });

  it('回调通过：PENDING→APPROVED 并触发匿名订阅通知仅一次', async () => {
    const { service, prisma, subscriptionNotify } = buildTreehole();
    prisma.anonymousPost.findFirst.mockResolvedValue({
      id: 'anon_post_1',
      communityId: 'community_a',
      content: '带图树洞',
      visibility: 'PUBLIC',
    });
    prisma.anonymousPost.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(service.onMediaCheckApproved('anon_post_1')).resolves.toBe(true);
    expect(prisma.anonymousPost.updateMany).toHaveBeenCalledWith({
      where: { id: 'anon_post_1', status: PostStatus.PENDING, deletedAt: null },
      data: { status: PostStatus.APPROVED },
    });
    expect(subscriptionNotify.schedule).toHaveBeenCalledTimes(1);
    expect(subscriptionNotify.schedule).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'anon_post_1', anonymous: true }),
    );
    await expect(service.onMediaCheckApproved('anon_post_1')).resolves.toBe(false);
    expect(subscriptionNotify.schedule).toHaveBeenCalledTimes(1);
  });

  it('回调违规：PENDING→REJECTED + 留痕 + 经 AnonymousProfile 内部映射通知作者', async () => {
    const { service, prisma, notification } = buildTreehole();
    prisma.anonymousPost.findFirst.mockResolvedValue({
      id: 'anon_post_1',
      anonId: 'anon_1',
      status: 'PENDING',
    });
    prisma.anonymousPost.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.onMediaCheckRejected('anon_post_1', '图片审核未通过')).resolves.toBe(true);
    expect(prisma.anonymousPost.updateMany).toHaveBeenCalledWith({
      where: { id: 'anon_post_1', status: PostStatus.PENDING, deletedAt: null },
      data: { status: PostStatus.REJECTED },
    });
    expect(prisma.moderationRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ targetType: 'anon-post', targetId: 'anon_post_1' }),
      }),
    );
    expect(notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user_1',
        type: 'post_takedown',
        targetType: 'anon-post',
        targetId: 'anon_post_1',
      }),
    );
  });

  it('审核中树洞帖禁止编辑（409）', async () => {
    const { service, prisma } = buildTreehole();
    prisma.anonymousPost.findFirst.mockResolvedValue({
      id: 'anon_post_1',
      anonId: 'anon_1',
      publisherScope: PublicationScope.COMMUNITY,
      communityId: 'community_a',
      status: 'PENDING',
    });
    await expect(
      service.editPost('anon_1', 'anon_post_1', { content: '修改' } as never),
    ).rejects.toMatchObject({ bizCode: 40001, status: 409 });
  });
});
