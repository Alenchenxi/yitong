import { ContentVisibilityScope, PublicationScope } from '@prisma/client';
import { ConfessionService } from '../../src/modules/confession/confession.service';
import { BizException } from '../../src/common/exceptions/biz.exception';

const now = new Date('2026-12-24T08:00:00.000Z');

// ===== P3 返工：editPost 版块校验（null / 父版块 / 正常切换） =====

function editPostRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'post_1',
    circleId: 'circle_1',
    communityId: 'community_a',
    authorId: 'user_1',
    content: '原文内容',
    images: [],
    tags: [],
    isAnonymous: false,
    anonName: null,
    videoUrl: null,
    videoCover: null,
    likeCount: 0,
    viewCount: 0,
    status: 'APPROVED',
    publisherScope: PublicationScope.PLATFORM,
    visibilityScope: ContentVisibilityScope.ALL_COMMUNITIES,
    visibility: 'PUBLIC',
    pinned: false,
    featured: false,
    boostUntil: null,
    publishAt: null,
    allowComment: true,
    boardId: 'bd_tg_qushi',
    board: { id: 'bd_tg_qushi', name: '身边趣事' },
    peizhenInfo: null,
    rewardCount: 0,
    rewardAmount: '0',
    vote: null,
    createdAt: now,
    updatedAt: now,
    editedAt: null,
    deletedAt: null,
    author: { id: 'user_1', nickname: '作者', avatarUrl: null },
    _count: { comments: 0 },
    postLikes: [],
    ...overrides,
  };
}

function buildEditService(options: {
  boardParentId?: string | null;
  childCount?: number;
  existingBoardId?: string | null;
} = {}) {
  const postFindFirst = jest.fn().mockResolvedValue({
    id: 'post_1',
    authorId: 'user_1',
    isAnonymous: false,
    anonName: null,
    publisherScope: PublicationScope.PLATFORM,
    communityId: 'community_a',
    visibility: 'PUBLIC',
    boardId: options.existingBoardId === undefined ? 'bd_tg_qushi' : options.existingBoardId,
    vote: null,
  });
  const boardFindFirst = jest.fn().mockResolvedValue(
    options.boardParentId === undefined
      ? { id: 'bd_tg_qushi', parentId: null }
      : { id: 'bd_xz_free', parentId: options.boardParentId },
  );
  const boardCount = jest.fn().mockResolvedValue(options.childCount ?? 0);
  const postUpdate = jest.fn().mockImplementation((args: { data: Record<string, unknown> }) =>
    Promise.resolve(
      editPostRow({
        ...(args.data.boardId !== undefined ? { boardId: args.data.boardId } : {}),
        content: args.data.content,
      }),
    ),
  );
  const prisma = {
    post: { findFirst: postFindFirst, update: postUpdate },
    board: { findFirst: boardFindFirst, count: boardCount },
  };
  const moderation = {
    checkText: jest.fn().mockResolvedValue(undefined),
    checkImage: jest.fn().mockResolvedValue(undefined),
    checkVideoStub: jest.fn(),
  };
  const subscriptionNotify = { schedule: jest.fn() };
  const publicationPolicy = {
    assertOwnerCanManage: jest.fn().mockResolvedValue(undefined),
    assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined),
  };
  const community = { getActiveCommunityId: jest.fn().mockResolvedValue('community_a') };
  const service = new ConfessionService(
    prisma as never,
    moderation as never,
    { create: jest.fn() } as never,
    community as never,
    publicationPolicy as never,
    subscriptionNotify as never,
  );
  return { service, postUpdate, boardFindFirst, boardCount };
}

describe('ConfessionService.editPost 版块校验（P3 返工）', () => {
  it('boardId=null 清空应拒绝（40021 请选择版块，与创建必选一致）', async () => {
    const { service, postUpdate, boardFindFirst } = buildEditService();

    await expect(
      service.editPost('user_1', 'post_1', 'openid_1', { content: '改内容', boardId: null }),
    ).rejects.toMatchObject({ bizCode: 40021, message: '请选择版块' });

    expect(boardFindFirst).not.toHaveBeenCalled();
    expect(postUpdate).not.toHaveBeenCalled();
  });

  it('切换到有启用子版块的父版块应拒绝（40021 请选择子版块）', async () => {
    const { service, postUpdate } = buildEditService({ boardParentId: null, childCount: 3 });

    await expect(
      service.editPost('user_1', 'post_1', 'openid_1', { content: '改内容', boardId: 'bd_xz_free' }),
    ).rejects.toMatchObject({ bizCode: 40021, message: '请选择子版块' });

    expect(postUpdate).not.toHaveBeenCalled();
  });

  it('切换到启用叶子版块应成功并写入新 boardId', async () => {
    const { service, postUpdate } = buildEditService({ boardParentId: null, childCount: 0 });

    const result = await service.editPost('user_1', 'post_1', 'openid_1', {
      content: '改内容',
      boardId: 'bd_tg_qushi',
    });

    expect(postUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ boardId: 'bd_tg_qushi' }),
      }),
    );
    expect(result.boardId).toBe('bd_tg_qushi');
  });

  it('不传 boardId 保持原版块（不触发版块校验）', async () => {
    const { service, postUpdate, boardFindFirst } = buildEditService();

    await service.editPost('user_1', 'post_1', 'openid_1', { content: '仅改内容' });

    expect(boardFindFirst).not.toHaveBeenCalled();
    expect(postUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ boardId: undefined }),
      }),
    );
  });
});

// ===== P3 返工：castVote 并发竞态（事务行锁 + 自愈兜底） =====

interface VoteRecord {
  postId: string;
  userId: string;
  optionIndex: number;
}

function buildVoteService(options: {
  concurrentGate?: boolean;
  selfHealAfterCount?: number;
} = {}) {
  const records: VoteRecord[] = [];
  let deleteMany = jest.fn().mockImplementation((args: { where: { postId: string; userId: string } }) => {
    const before = records.length;
    for (let i = records.length - 1; i >= 0; i -= 1) {
      const r = records[i];
      if (r && r.postId === args.where.postId && r.userId === args.where.userId) records.splice(i, 1);
    }
    return Promise.resolve({ count: before - records.length });
  });

  const countRecords = (where: { postId: string; userId?: string }) =>
    records.filter(
      (r) => r.postId === where.postId && (where.userId === undefined || r.userId === where.userId),
    ).length;

  let outerCountCalls = 0;
  let releaseOuter: (() => void) | null = null;
  const outerGate = new Promise<void>((resolve) => {
    releaseOuter = resolve;
  });

  const postVoteRecord = {
    count: jest.fn().mockImplementation(async (args: { where: { postId: string; userId?: string } }) => {
      if (options.concurrentGate) {
        outerCountCalls += 1;
        if (outerCountCalls >= 2) releaseOuter?.();
        await outerGate;
      }
      return countRecords(args.where);
    }),
    findMany: jest
      .fn()
      .mockImplementation((args: { where: { postId: string; userId?: string } }) =>
        Promise.resolve(
          records
            .filter(
              (r) =>
                r.postId === args.where.postId &&
                (args.where.userId === undefined || r.userId === args.where.userId),
            )
            .map((r) => ({ optionIndex: r.optionIndex })),
        ),
      ),
    groupBy: jest.fn().mockImplementation((args: { by: string[]; where: { postId: string; userId?: string } }) => {
      const rows = records.filter(
        (r) =>
          r.postId === args.where.postId &&
          (args.where.userId === undefined || r.userId === args.where.userId),
      );
      if (args.by[0] === 'optionIndex') {
        const counts = new Map<number, number>();
        for (const r of rows) counts.set(r.optionIndex, (counts.get(r.optionIndex) ?? 0) + 1);
        return Promise.resolve(
          [...counts.entries()].map(([optionIndex, count]) => ({
            optionIndex,
            _count: { _all: count },
          })),
        );
      }
      const users = new Set(rows.map((r) => r.userId));
      return Promise.resolve([...users].map((userId) => ({ userId, _count: { _all: 1 } })));
    }),
    createMany: jest.fn().mockImplementation((args: { data: VoteRecord[] }) => {
      records.push(...args.data);
      return Promise.resolve({ count: args.data.length });
    }),
    deleteMany,
  };

  let txCountCalls = 0;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    postVoteRecord: {
      count: jest.fn().mockImplementation(async (args: { where: { postId: string; userId?: string } }) => {
        txCountCalls += 1;
        if (options.selfHealAfterCount !== undefined && txCountCalls >= 2) {
          return options.selfHealAfterCount;
        }
        return countRecords(args.where);
      }),
      createMany: postVoteRecord.createMany,
      deleteMany,
    },
  };

  // 模拟数据库行锁：同一事务串行执行（tx 内先 FOR UPDATE 再 count/createMany）
  let txChain: Promise<void> = Promise.resolve();
  const transaction = jest.fn().mockImplementation(async (cb: (t: typeof tx) => Promise<unknown>) => {
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = txChain;
    txChain = next;
    await prev;
    try {
      return await cb(tx);
    } finally {
      release();
    }
  });

  const prisma = {
    post: { findFirst: jest.fn().mockResolvedValue({ id: 'post_1' }) },
    postVote: {
      findUnique: jest.fn().mockResolvedValue({
        options: ['选项A', '选项B'],
        expireAt: new Date(Date.now() + 3600_000),
        type: 1,
        createdAt: now,
      }),
    },
    postVoteRecord,
    $transaction: transaction,
  };
  const community = { getActiveCommunityId: jest.fn().mockResolvedValue('community_a') };
  const publicationPolicy = {
    assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined),
    postVisibilityFilter: jest.fn().mockReturnValue({}),
  };
  const service = new ConfessionService(
    prisma as never,
    { checkText: jest.fn(), checkImage: jest.fn(), checkVideoStub: jest.fn() } as never,
    { create: jest.fn() } as never,
    community as never,
    publicationPolicy as never,
    { schedule: jest.fn() } as never,
  );
  return { service, records, deleteMany, postVoteRecord, transaction };
}

describe('ConfessionService.castVote 并发竞态（P3 返工）', () => {
  it('并发两请求不同 option 恰一成功，另一抛 20012', async () => {
    const { service, records } = buildVoteService({ concurrentGate: true });

    const [r1, r2] = await Promise.allSettled([
      service.castVote('user_1', 'post_1', { optionIndex: 0 }),
      service.castVote('user_1', 'post_1', { optionIndex: 1 }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = (rejected[0] as PromiseRejectedResult).reason as BizException;
    expect(reason).toBeInstanceOf(BizException);
    expect(reason.bizCode).toBe(20012);
    // 只保留成功请求的一票（2~6 选项中的 1 个），无半票残留
    expect(records).toHaveLength(1);
    // 成功返回的 VO 参与人数按人去重（DB groupBy）
    const winnerVo = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<ConfessionService['castVote']>>>).value;
    expect(winnerVo.totalCount).toBe(1);
    expect(winnerVo.myOptionIndexes).toHaveLength(1);
  });

  it('createMany 后复查 count 超限时 deleteMany 回滚并抛 20012（自愈兜底）', async () => {
    const { service, deleteMany } = buildVoteService({ selfHealAfterCount: 2 });

    await expect(service.castVote('user_1', 'post_1', { optionIndex: 0 })).rejects.toMatchObject({
      bizCode: 20012,
    });
    expect(deleteMany).toHaveBeenCalledWith({ where: { postId: 'post_1', userId: 'user_1' } });
  });
});
