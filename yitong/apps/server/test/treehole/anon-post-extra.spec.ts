import { PointSource, Prisma } from '@prisma/client';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { TreeholeService } from '../../src/modules/treehole/treehole.service';
import { PointsService } from '../../src/modules/points/points.service';
import { LocationService } from '../../src/modules/job/location.service';
import { shanghaiDateOnly } from '../../src/modules/points/points.constants';

// P24 树洞开放评论（allowComment）+ 匿名帖校园豆赞赏（anon_post_rewards）
// 自包含 fake，不连 DB / 不碰 docker；使用真实 PointsService.transfer 验证余额扣减与幂等。

type AccountRow = {
  id: string;
  userId: string;
  balance: number;
  checkinStreak: number;
  lastCheckinDate: Date | null;
  makeupCards: number;
};
type LedgerRow = {
  id: string;
  userId: string;
  source: PointSource;
  delta: number;
  balanceAfter: number;
  idempotencyKey: string;
  statDate: Date;
  bizType: string | null;
  bizId: string | null;
  remark: string | null;
  createdAt: Date;
};
type ProfileRow = { anonId: string; userId: string; nickname: string; avatar: string | null };
type UserRow = { id: string; nickname: string; openid: string; deletedAt: Date | null };
type PostRow = {
  id: string;
  anonId: string;
  communityId: string;
  content: string;
  images: string[];
  videoUrl: string | null;
  videoCover: string | null;
  mood: string | null;
  locationCity: string | null;
  locationDistrict: string | null;
  status: string;
  visibility: string;
  allowComment?: boolean;
  publisherScope: string;
  visibilityScope: string;
  likeCount: number;
  viewCount: number;
  boostUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  likes: Array<{ id: string }>;
  _count: { comments: number };
};
type RewardRow = {
  id: string;
  postId: string;
  payerAnonId: string;
  amount: number;
  requestId: string;
  createdAt: Date;
};
type CommentRow = {
  id: string;
  postId: string;
  anonId: string;
  content: string;
  images: string[];
  parentId: string | null;
  replyToAnonId: string | null;
  likeCount: number;
  deletedAt: Date | null;
  createdAt: Date;
};
type CommentRewardRow = {
  id: string;
  commentId: string;
  payerAnonId: string;
  amount: number;
  requestId: string;
  createdAt: Date;
};

function uniqueError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '5.22.0',
  });
}

function buildFake() {
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}_${++seq}`;
  let t = 0;
  const nextDate = () => new Date(1_700_000_000_000 + ++t * 1000);

  const profiles = new Map<string, ProfileRow>();
  const users = new Map<string, UserRow>();
  const posts = new Map<string, PostRow>();
  const accounts = new Map<string, AccountRow>();
  const ledgers: LedgerRow[] = [];
  const rewards: RewardRow[] = [];
  const comments = new Map<string, CommentRow>();
  const commentRewards: CommentRewardRow[] = [];
  const blocks: Array<{ blockerAnonId: string; blockedAnonId: string }> = [];

  const seedPost = (overrides: Partial<PostRow> & { id: string; anonId: string }) => {
    const now = nextDate();
    posts.set(overrides.id, {
      id: overrides.id,
      anonId: overrides.anonId,
      communityId: overrides.communityId ?? 'cm_1',
      content: overrides.content ?? '匿名动态',
      images: overrides.images ?? [],
      videoUrl: null,
      videoCover: null,
      mood: null,
      locationCity: null,
      locationDistrict: null,
      status: overrides.status ?? 'APPROVED',
      visibility: overrides.visibility ?? 'PUBLIC',
      allowComment: overrides.allowComment,
      publisherScope: overrides.publisherScope ?? 'COMMUNITY',
      visibilityScope: overrides.visibilityScope ?? 'ALL_COMMUNITIES',
      likeCount: 0,
      viewCount: 0,
      boostUntil: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: overrides.deletedAt ?? null,
      likes: [],
      _count: { comments: 0 },
    });
  };

  const matchPost = (p: PostRow, where: Record<string, unknown> = {}): boolean => {
    if (!where) return true;
    if (where.id !== undefined && p.id !== where.id) return false;
    if (where.anonId !== undefined && p.anonId !== where.anonId) return false;
    if (where.visibility !== undefined && p.visibility !== where.visibility) return false;
    if (where.status !== undefined && p.status !== where.status) return false;
    if (where.deletedAt === null && p.deletedAt !== null) return false;
    if (Array.isArray(where.AND)) {
      for (const cond of where.AND as Array<Record<string, unknown>>) {
        if (!matchPost(p, cond)) return false;
      }
    }
    if (Array.isArray(where.OR)) {
      if (!(where.OR as Array<Record<string, unknown>>).some((cond) => matchPost(p, cond))) return false;
    }
    return true;
  };

  const matchComment = (c: CommentRow, where: Record<string, unknown> = {}): boolean => {
    if (!where) return true;
    if (where.id !== undefined && c.id !== where.id) return false;
    if (where.postId !== undefined && c.postId !== where.postId) return false;
    if (where.deletedAt === null && c.deletedAt !== null) return false;
    if ('parentId' in where) {
      const p = where.parentId as unknown;
      if (p === null && c.parentId !== null) return false;
      if (typeof p === 'string' && c.parentId !== p) return false;
      if (p && typeof p === 'object' && Array.isArray((p as { in?: string[] }).in)) {
        const list = (p as { in: string[] }).in;
        if (!c.parentId || !list.includes(c.parentId)) return false;
      }
    }
    if (where.post && typeof where.post === 'object') {
      const p = posts.get(c.postId);
      if (!p || !matchPost(p, where.post as Record<string, unknown>)) return false;
    }
    return true;
  };

  const seedComment = (overrides: Partial<CommentRow> & { id: string; postId: string; anonId: string }) => {
    comments.set(overrides.id, {
      id: overrides.id,
      postId: overrides.postId,
      anonId: overrides.anonId,
      content: overrides.content ?? '匿名评论',
      images: overrides.images ?? [],
      parentId: overrides.parentId ?? null,
      replyToAnonId: overrides.replyToAnonId ?? null,
      likeCount: overrides.likeCount ?? 0,
      deletedAt: overrides.deletedAt ?? null,
      createdAt: overrides.createdAt ?? nextDate(),
    });
  };

  const matchLedger = (l: LedgerRow, where: Record<string, unknown> = {}): boolean => {
    if (where.userId !== undefined && l.userId !== where.userId) return false;
    if (where.idempotencyKey !== undefined && l.idempotencyKey !== where.idempotencyKey) return false;
    if (where.bizType !== undefined && l.bizType !== where.bizType) return false;
    if (where.bizId !== undefined && l.bizId !== where.bizId) return false;
    if (where.source !== undefined) {
      if (Array.isArray(where.source) && !where.source.includes(l.source)) return false;
      if (!Array.isArray(where.source) && l.source !== where.source) return false;
    }
    return true;
  };

  const prisma: Record<string, any> = {
    $queryRaw: async () => [{ id: 'locked' }],
    anonymousProfile: {
      findUnique: async ({ where }: any) => {
        if (where.anonId) return profiles.get(where.anonId) ?? null;
        if (where.userId) {
          for (const p of profiles.values()) if (p.userId === where.userId) return p;
        }
        return null;
      },
      findMany: async ({ where }: any) => {
        const ids: string[] = where?.anonId?.in ?? [];
        return ids.map((id) => profiles.get(id)).filter((p): p is ProfileRow => !!p);
      },
    },
    user: {
      findUnique: async ({ where }: any) => {
        if (where.id) return users.get(where.id) ?? null;
        return null;
      },
    },
    anonymousPost: {
      findFirst: async ({ where }: any) => {
        for (const p of posts.values()) if (matchPost(p, where)) return { ...p };
        return null;
      },
      create: async ({ data }: any) => {
        const now = nextDate();
        const row: PostRow = {
          id: nextId('post'),
          anonId: data.anonId,
          communityId: data.communityId,
          content: data.content,
          images: data.images ?? [],
          videoUrl: data.videoUrl ?? null,
          videoCover: data.videoCover ?? null,
          mood: data.mood ?? null,
          locationCity: data.locationCity ?? null,
          locationDistrict: data.locationDistrict ?? null,
          status: data.status,
          visibility: data.visibility,
          allowComment: data.allowComment,
          publisherScope: data.publisherScope,
          visibilityScope: data.visibilityScope,
          likeCount: 0,
          viewCount: 0,
          boostUntil: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          likes: [],
          _count: { comments: 0 },
        };
        posts.set(row.id, row);
        return { ...row };
      },
    },
    anonPostReward: {
      create: async ({ data }: any) => {
        if (
          rewards.some(
            (r) =>
              r.postId === data.postId
              && r.payerAnonId === data.payerAnonId
              && r.requestId === data.requestId,
          )
        ) {
          throw uniqueError();
        }
        const row: RewardRow = {
          id: nextId('reward'),
          postId: data.postId,
          payerAnonId: data.payerAnonId,
          amount: data.amount,
          requestId: data.requestId,
          createdAt: nextDate(),
        };
        rewards.push(row);
        return { ...row };
      },
      findFirst: async ({ where }: any) => {
        const row = rewards.find(
          (r) =>
            (where.postId === undefined || r.postId === where.postId)
            && (where.payerAnonId === undefined || r.payerAnonId === where.payerAnonId),
        );
        return row ? { ...row } : null;
      },
      findMany: async ({ where, take }: any) => {
        const rows = rewards
          .filter((r) => where?.postId === undefined || r.postId === where.postId)
          .sort((a, b) => {
            const diff = b.createdAt.getTime() - a.createdAt.getTime();
            return diff !== 0 ? diff : b.id.localeCompare(a.id);
          });
        const limited = typeof take === 'number' ? rows.slice(0, take) : rows;
        return limited.map((r) => ({ payerAnonId: r.payerAnonId, amount: r.amount, createdAt: r.createdAt }));
      },
      aggregate: async ({ where }: any) => {
        const rows = rewards.filter((r) => where?.postId === undefined || r.postId === where.postId);
        const sum = rows.reduce((s, r) => s + r.amount, 0);
        return { _sum: { amount: rows.length > 0 ? sum : null } };
      },
      groupBy: async ({ where }: any) => {
        const rows = rewards.filter((r) => where?.postId === undefined || r.postId === where.postId);
        return [...new Set(rows.map((r) => r.payerAnonId))].map((payerAnonId) => ({ payerAnonId }));
      },
    },
    anonBlock: {
      findFirst: async ({ where }: any) => {
        const pairs = (where?.OR ?? []) as Array<{ blockerAnonId: string; blockedAnonId: string }>;
        const hit = blocks.find((b) =>
          pairs.some((p) => p.blockerAnonId === b.blockerAnonId && p.blockedAnonId === b.blockedAnonId),
        );
        return hit ? { id: 'block_1' } : null;
      },
      findMany: async () => [],
    },
    anonComment: {
      create: async ({ data }: any) => {
        const row: CommentRow = {
          id: nextId('cmt'),
          postId: data.postId,
          anonId: data.anonId,
          content: data.content,
          images: data.images ?? [],
          parentId: data.parentId ?? null,
          replyToAnonId: data.replyToAnonId ?? null,
          likeCount: 0,
          deletedAt: null,
          createdAt: nextDate(),
        };
        comments.set(row.id, row);
        return { ...row };
      },
      findFirst: async ({ where }: any) => {
        for (const c of comments.values()) {
          if (matchComment(c, where)) return { ...c };
        }
        return null;
      },
      findMany: async ({ where, orderBy }: any) => {
        let rows = [...comments.values()].filter((c) => matchComment(c, where));
        if (Array.isArray(orderBy)) {
          rows = [...rows].sort((a, b) => {
            for (const o of orderBy as Array<Record<string, unknown>>) {
              if ('likeCount' in o && a.likeCount !== b.likeCount) {
                return o.likeCount === 'desc' ? b.likeCount - a.likeCount : a.likeCount - b.likeCount;
              }
              if ('createdAt' in o) {
                const diff = a.createdAt.getTime() - b.createdAt.getTime();
                if (diff !== 0) return o.createdAt === 'desc' ? -diff : diff;
              }
              if ('id' in o && a.id !== b.id) {
                return o.id === 'desc' ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id);
              }
            }
            return 0;
          });
        }
        return rows.map((r) => ({ ...r, likes: [] as Array<{ id: string }> }));
      },
      count: async ({ where }: any) =>
        [...comments.values()].filter((c) => matchComment(c, where)).length,
    },
    anonCommentReward: {
      create: async ({ data }: any) => {
        if (
          commentRewards.some(
            (r) =>
              r.commentId === data.commentId
              && r.payerAnonId === data.payerAnonId
              && r.requestId === data.requestId,
          )
        ) {
          throw uniqueError();
        }
        const row: CommentRewardRow = {
          id: nextId('creward'),
          commentId: data.commentId,
          payerAnonId: data.payerAnonId,
          amount: data.amount,
          requestId: data.requestId,
          createdAt: nextDate(),
        };
        commentRewards.push(row);
        return { ...row };
      },
      findFirst: async ({ where }: any) => {
        const row = commentRewards.find(
          (r) =>
            (where.commentId === undefined || r.commentId === where.commentId)
            && (where.payerAnonId === undefined || r.payerAnonId === where.payerAnonId),
        );
        return row ? { ...row } : null;
      },
      findMany: async ({ where, take }: any) => {
        const rows = commentRewards
          .filter((r) => {
            if (where?.commentId === undefined) return true;
            if (typeof where.commentId === 'string') return r.commentId === where.commentId;
            if (Array.isArray(where.commentId?.in)) return where.commentId.in.includes(r.commentId);
            return true;
          })
          .sort((a, b) => {
            const diff = b.createdAt.getTime() - a.createdAt.getTime();
            return diff !== 0 ? diff : b.id.localeCompare(a.id);
          });
        const limited = typeof take === 'number' ? rows.slice(0, take) : rows;
        return limited.map((r) => ({
          commentId: r.commentId,
          payerAnonId: r.payerAnonId,
          amount: r.amount,
          createdAt: r.createdAt,
        }));
      },
      aggregate: async ({ where }: any) => {
        const rows = commentRewards.filter(
          (r) => where?.commentId === undefined || r.commentId === where.commentId,
        );
        const sum = rows.reduce((s, r) => s + r.amount, 0);
        return { _sum: { amount: rows.length > 0 ? sum : null } };
      },
      groupBy: async ({ where }: any) => {
        const rows = commentRewards.filter(
          (r) => where?.commentId === undefined || r.commentId === where.commentId,
        );
        return [...new Set(rows.map((r) => r.payerAnonId))].map((payerAnonId) => ({ payerAnonId }));
      },
    },
    pointAccount: {
      findUnique: async ({ where }: any) => {
        const row = accounts.get(where.userId);
        return row ? { ...row } : null;
      },
      create: async ({ data }: any) => {
        const row: AccountRow = {
          id: nextId('acc'),
          userId: data.userId,
          balance: data.balance ?? 100,
          checkinStreak: 0,
          lastCheckinDate: null,
          makeupCards: 0,
        };
        accounts.set(row.userId, row);
        return { ...row };
      },
      update: async ({ where, data }: any) => {
        const row = accounts.get(where.userId);
        if (!row) throw new Error('account missing');
        if (typeof data.balance === 'number') row.balance = data.balance;
        else if (data.balance?.increment !== undefined) row.balance += data.balance.increment;
        else if (data.balance?.decrement !== undefined) row.balance -= data.balance.decrement;
        return { ...row };
      },
      updateMany: async ({ where, data }: any) => {
        const row = accounts.get(where.userId);
        if (!row) return { count: 0 };
        if (where.balance?.gte !== undefined && row.balance < where.balance.gte) return { count: 0 };
        if (data.balance?.decrement !== undefined) row.balance -= data.balance.decrement;
        return { count: 1 };
      },
    },
    pointLedger: {
      findUnique: async ({ where }: any) => {
        const row = ledgers.find((l) =>
          where.idempotencyKey !== undefined ? l.idempotencyKey === where.idempotencyKey : l.id === where.id,
        );
        return row ? { ...row } : null;
      },
      create: async ({ data }: any) => {
        if (ledgers.some((l) => l.idempotencyKey === data.idempotencyKey)) throw uniqueError();
        const row: LedgerRow = {
          id: nextId('led'),
          userId: data.userId,
          source: data.source,
          delta: data.delta,
          balanceAfter: data.balanceAfter,
          idempotencyKey: data.idempotencyKey,
          statDate: data.statDate ?? shanghaiDateOnly(),
          bizType: data.bizType ?? null,
          bizId: data.bizId ?? null,
          remark: data.remark ?? null,
          createdAt: nextDate(),
        };
        ledgers.push(row);
        return { ...row };
      },
      aggregate: async ({ where }: any) => {
        const rows = ledgers.filter((l) => matchLedger(l, where));
        const sum = rows.reduce((s, l) => s + l.delta, 0);
        return { _sum: { delta: rows.length > 0 ? sum : null } };
      },
    },
  };
  prisma.$transaction = async (arg: any) => {
    if (typeof arg !== 'function') return Promise.all(arg);
    return arg(prisma);
  };

  // 种子：付款人 anon_p / 作者 anon_a / 第二付款人 anon_p2 / 余额不足用户 anon_poor
  profiles.set('anon_p', { anonId: 'anon_p', userId: 'u_payer', nickname: '月光旅人', avatar: 'https://img/p.png' });
  profiles.set('anon_a', { anonId: 'anon_a', userId: 'u_author', nickname: '星河楼主', avatar: null });
  profiles.set('anon_a2', { anonId: 'anon_a2', userId: 'u_author', nickname: '楼主小号', avatar: null });
  profiles.set('anon_p2', { anonId: 'anon_p2', userId: 'u_payer2', nickname: '深海观察', avatar: null });
  profiles.set('anon_poor', { anonId: 'anon_poor', userId: 'u_poor', nickname: '晚风过客', avatar: null });
  users.set('u_payer', { id: 'u_payer', nickname: '真实付款人昵称', openid: 'openid_payer', deletedAt: null });
  users.set('u_author', { id: 'u_author', nickname: '真实作者昵称', openid: 'openid_author', deletedAt: null });
  users.set('u_payer2', { id: 'u_payer2', nickname: '真实二号', openid: 'openid_p2', deletedAt: null });
  users.set('u_poor', { id: 'u_poor', nickname: '真实穷人', openid: 'openid_poor', deletedAt: null });

  const moderation = { checkText: jest.fn(async () => undefined), checkImage: jest.fn(async () => undefined) };
  const notification = { createFromActor: jest.fn(async () => undefined) };
  const policy = {
    anonymousPostVisibilityFilter: () => ({}),
    postVisibilityFilter: () => ({}),
    resolveForAnon: jest.fn(async () => 'COMMUNITY'),
    assertAnonCommunityInteractionAllowed: jest.fn(async () => undefined),
    assertCommunityInteractionAllowed: jest.fn(async () => undefined),
    assertOwnerCanManageInTransaction: jest.fn(async () => undefined),
    assertCommunityInteractionAllowedInTransaction: jest.fn(async () => undefined),
  };
  const community = {
    getActiveCommunityId: async () => 'cm_1',
    resolveFeedCommunityId: async () => 'cm_1',
    recordContentView: jest.fn(async () => undefined),
  };

  const points = new PointsService(prisma as never, policy as never);
  const service = new TreeholeService(
    prisma as never,
    {} as never,
    moderation as never,
    {} as never,
    {} as never,
    community as never,
    policy as never,
    new LocationService(),
    { schedule: jest.fn() } as never,
    notification as never,
    points,
  );

  return {
    service,
    points,
    prisma,
    moderation,
    notification,
    seedPost,
    seedComment,
    rewards,
    commentRewards,
    comments,
    ledgers,
    accounts,
    blocks,
    setAccountBalance: (userId: string, balance: number) => {
      const row = accounts.get(userId);
      if (row) row.balance = balance;
      else accounts.set(userId, { id: nextId('acc'), userId, balance, checkinStreak: 0, lastCheckinDate: null, makeupCards: 0 });
    },
    addBlock: (blockerAnonId: string, blockedAnonId: string) => blocks.push({ blockerAnonId, blockedAnonId }),
  };
}

async function expectBiz(fn: () => Promise<unknown>, code: number): Promise<BizException> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BizException);
    expect((e as BizException).bizCode).toBe(code);
    return e as BizException;
  }
  throw new Error(`expected BizException ${code}, but resolved`);
}

describe('P24 树洞开放评论 allowComment', () => {
  it('发帖默认 allowComment=true，显式 false 落库并透出；存量缺省按 true 兼容', async () => {
    const { service, seedPost } = buildFake();
    const open = await service.createPost('anon_p', { content: '默认开放评论' });
    expect(open.allowComment).toBe(true);

    const closed = await service.createPost('anon_p', { content: '关闭评论', allowComment: false });
    expect(closed.allowComment).toBe(false);

    seedPost({ id: 'post_legacy', anonId: 'anon_a', allowComment: undefined });
    const legacy = await service.getPost('anon_p', 'post_legacy');
    expect(legacy.allowComment).toBe(true);
  });

  it('allowComment=false 拒绝新评论（30004 作者已关闭评论），评论列表仍可展示', async () => {
    const { service, seedPost, moderation } = buildFake();
    seedPost({ id: 'post_closed', anonId: 'anon_a', allowComment: false });

    const err = await expectBiz(
      () => service.createComment('anon_p', 'post_closed', { content: '想评论' }),
      30004,
    );
    expect((err.getResponse() as { message: string }).message).toBe('作者已关闭评论');
    expect(err.getStatus()).toBe(403);
    expect(moderation.checkText).not.toHaveBeenCalled();

    // 作者本人也受关闭约束
    await expectBiz(() => service.createComment('anon_a', 'post_closed', { content: '作者补评' }), 30004);

    const list = await service.listComments('anon_p', 'post_closed', 1, 20);
    expect(list).toEqual({ list: [], total: 0, page: 1, pageSize: 20 });
  });

  it('allowComment=true 可正常评论（存量缺省同样允许）', async () => {
    const { service, seedPost } = buildFake();
    seedPost({ id: 'post_open', anonId: 'anon_a', allowComment: true });
    const c = await service.createComment('anon_p', 'post_open', { content: '正常评论' });
    expect(c.content).toBe('正常评论');
    expect(c.authorAnonId).toBe('anon_p');
  });
});

describe('P24 树洞匿名帖赞赏（points 余额 / 幂等 / 匿名红线）', () => {
  it('赞赏成功：扣减余额、双向流水 ADMIRE/ADMIRE_INCOME、匿名记录仅 anonId、响应 0 真实 uid', async () => {
    const { service, seedPost, accounts, ledgers, rewards } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });

    const r = await service.admireAnonPost('anon_p', 'post_1', 66, 'req-1');
    expect(r).toMatchObject({
      postId: 'post_1',
      amount: 66,
      total: 66,
      count: 1,
      admired: true,
      balance: 34,
      already: false,
    });
    expect(accounts.get('u_payer')?.balance).toBe(34);
    expect(accounts.get('u_author')?.balance).toBe(166);
    const out = ledgers.find((l) => l.source === PointSource.ADMIRE);
    const inc = ledgers.find((l) => l.source === PointSource.ADMIRE_INCOME);
    expect(out).toMatchObject({ userId: 'u_payer', delta: -66, bizType: 'admire_anon_post', bizId: 'post_1' });
    expect(inc).toMatchObject({ userId: 'u_author', delta: 66, bizType: 'admire_anon_post', bizId: 'post_1' });

    // 匿名红线：赞赏记录表仅 anonId，无真实 uid/openid；响应不含真实 uid/openid
    expect(rewards).toHaveLength(1);
    expect(Object.keys(rewards[0] ?? {}).sort()).toEqual(
      ['amount', 'createdAt', 'id', 'payerAnonId', 'postId', 'requestId'],
    );
    expect(rewards[0]?.payerAnonId).toBe('anon_p');
    const payload = JSON.stringify(r);
    for (const forbidden of ['u_payer', 'u_author', 'openid_payer', 'openid_author', 'userId']) {
      expect(payload).not.toContain(forbidden);
    }
  });

  it('幂等：相同 requestId 重放不重复扣加、不新增流水/赞赏记录/通知', async () => {
    const { service, seedPost, accounts, ledgers, rewards, notification } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });

    await service.admireAnonPost('anon_p', 'post_1', 20, 'same-req');
    const again = await service.admireAnonPost('anon_p', 'post_1', 20, 'same-req');
    expect(again).toMatchObject({ amount: 20, total: 20, count: 1, already: true, balance: 80 });
    expect(accounts.get('u_payer')?.balance).toBe(80);
    expect(accounts.get('u_author')?.balance).toBe(120);
    expect(ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(1);
    expect(ledgers.filter((l) => l.source === PointSource.ADMIRE_INCOME)).toHaveLength(1);
    expect(rewards).toHaveLength(1);
    expect(notification.createFromActor).toHaveBeenCalledTimes(1);
  });

  it('余额不足：81001「校园豆不足」，不透支、不写流水/记录', async () => {
    const { service, seedPost, accounts, ledgers, rewards } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    const err = await expectBiz(() => service.admireAnonPost('anon_poor', 'post_1', 233, 'poor-1'), 81001);
    expect((err.getResponse() as { message: string }).message).toBe('校园豆不足');
    expect(accounts.get('u_poor')?.balance).toBe(100);
    expect(ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(0);
    expect(rewards).toHaveLength(0);
  });

  it('禁止自赏：同匿名身份/同真实账号（多匿名身份）均 81006', async () => {
    const { service, seedPost, ledgers } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });

    await expectBiz(() => service.admireAnonPost('anon_a', 'post_1', 20, 'self-1'), 81006);
    await expectBiz(() => service.admireAnonPost('anon_a2', 'post_1', 20, 'self-2'), 81006);
    expect(ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(0);
  });

  it('金额校验：0 / 负数 / 小数 / 超上限 81005', async () => {
    const { service, seedPost } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    for (const amount of [0, -5, 1.5, 1_000_000]) {
      await expectBiz(() => service.admireAnonPost('anon_p', 'post_1', amount, `bad-${amount}`), 81005);
    }
  });

  it('赞赏信息：人数去重 / 累计 / 已赞态 / 匿名昵称头像名单，0 真实 uid', async () => {
    const { service, seedPost } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    await service.admireAnonPost('anon_p', 'post_1', 20, 'i-1');
    await service.admireAnonPost('anon_p', 'post_1', 46, 'i-2');
    await service.admireAnonPost('anon_p2', 'post_1', 99, 'i-3');

    const info = await service.getAnonPostAdmireInfo('anon_p', 'post_1');
    expect(info).toMatchObject({ postId: 'post_1', count: 2, total: 165, admired: true });
    expect(info.list).toHaveLength(2);
    const first = info.list.find((x) => x.nickname === '月光旅人');
    expect(first).toMatchObject({ nickname: '月光旅人', avatar: 'https://img/p.png', amount: 66, isMe: true });
    const second = info.list.find((x) => x.nickname === '深海观察');
    expect(second).toMatchObject({ nickname: '深海观察', avatar: null, amount: 99, isMe: false });
    const payload = JSON.stringify(info);
    for (const forbidden of ['u_payer', 'u_author', 'u_payer2', 'openid', 'userId']) {
      expect(payload).not.toContain(forbidden);
    }

    const other = await service.getAnonPostAdmireInfo('anon_p2', 'post_1');
    expect(other.admired).toBe(true);
    const stranger = await service.getAnonPostAdmireInfo('anon_a2', 'post_1');
    expect(stranger.admired).toBe(false);
    expect(stranger.count).toBe(2);
  });

  it('通知作者：匿名来源（仅匿名昵称，不含真实昵称/uid/openid/头像）', async () => {
    const { service, seedPost, notification } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    await service.admireAnonPost('anon_p', 'post_1', 20, 'n-1');
    expect(notification.createFromActor).toHaveBeenCalledTimes(1);
    const callArgs = notification.createFromActor.mock.calls as unknown as Array<[{
      type: string;
      title: string;
      content: (actor: string) => string;
      targetType: string;
      targetId: string;
      actorAnonymous: boolean;
      actorNickname: string;
      actorAvatarUrl?: string | null;
    }]>;
    const args = callArgs[0]?.[0];
    expect(args).toBeDefined();
    if (!args) return;
    expect(args).toMatchObject({
      type: 'post_reward',
      targetType: 'anon-post',
      targetId: 'post_1',
      actorAnonymous: true,
      actorNickname: '月光旅人',
    });
    const rendered = args.content('月光旅人');
    expect(rendered).toContain('月光旅人');
    expect(rendered).toContain('20 校园豆');
    for (const forbidden of ['真实付款人', '真实作者', 'u_payer', 'u_author', 'openid']) {
      expect(rendered).not.toContain(forbidden);
    }
    expect(args.actorAvatarUrl).toBeUndefined();
  });

  it('可见性/屏蔽/私密帖：非可见 40001，屏蔽关系 30005，作者注销 40001', async () => {
    const { service, seedPost, addBlock, prisma } = buildFake();
    seedPost({ id: 'post_private', anonId: 'anon_a', visibility: 'PRIVATE' });
    await expectBiz(() => service.getAnonPostAdmireInfo('anon_p', 'post_private'), 40001);
    await expectBiz(() => service.admireAnonPost('anon_p', 'post_private', 20, 'pv-1'), 40001);

    seedPost({ id: 'post_blocked', anonId: 'anon_a' });
    addBlock('anon_a', 'anon_p');
    await expectBiz(() => service.getAnonPostAdmireInfo('anon_p', 'post_blocked'), 30005);
    await expectBiz(() => service.admireAnonPost('anon_p', 'post_blocked', 20, 'pb-1'), 30005);

    seedPost({ id: 'post_del_author', anonId: 'anon_a' });
    // 通过替换用户 deletedAt 模拟作者注销（fake user 行对象共享引用）
    const authorUser = await prisma.user.findUnique({ where: { id: 'u_author' } });
    authorUser.deletedAt = new Date();
    await expectBiz(() => service.admireAnonPost('anon_p2', 'post_del_author', 20, 'pd-1'), 40001);
  });
});

describe('P26 树洞匿名评论赞赏（points 余额 / 幂等 / 匿名红线）', () => {
  it('评论赞赏成功：扣减余额、双向流水、匿名记录仅 anonId，响应 0 真实 uid，且评论列表透出赞赏统计', async () => {
    const { service, seedPost, seedComment, accounts, ledgers, commentRewards } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({ id: 'cmt_1', postId: 'post_1', anonId: 'anon_a', content: '楼主评论' });

    const r = await service.admireAnonComment('anon_p', 'cmt_1', 66, 'req-c1');
    expect(r).toMatchObject({
      commentId: 'cmt_1',
      amount: 66,
      total: 66,
      count: 1,
      admired: true,
      balance: 34,
      already: false,
    });
    expect(accounts.get('u_payer')?.balance).toBe(34);
    expect(accounts.get('u_author')?.balance).toBe(166);
    const out = ledgers.find((l) => l.source === PointSource.ADMIRE);
    const inc = ledgers.find((l) => l.source === PointSource.ADMIRE_INCOME);
    expect(out).toMatchObject({ userId: 'u_payer', delta: -66, bizType: 'admire_anon_comment', bizId: 'cmt_1' });
    expect(inc).toMatchObject({ userId: 'u_author', delta: 66, bizType: 'admire_anon_comment', bizId: 'cmt_1' });

    // 匿名红线：记录表仅 anonId/commentId/金额/幂等键；响应不含真实 uid/openid
    expect(commentRewards).toHaveLength(1);
    expect(Object.keys(commentRewards[0] ?? {}).sort()).toEqual(
      ['amount', 'commentId', 'createdAt', 'id', 'payerAnonId', 'requestId'],
    );
    expect(commentRewards[0]?.payerAnonId).toBe('anon_p');
    const payload = JSON.stringify(r);
    for (const forbidden of ['u_payer', 'u_author', 'openid_payer', 'openid_author', 'userId']) {
      expect(payload).not.toContain(forbidden);
    }

    const list = await service.listComments('anon_p', 'post_1', 1, 20);
    expect(list.list[0]).toMatchObject({ id: 'cmt_1', admireCount: 1, admireTotal: 66, admired: true });
    const otherList = await service.listComments('anon_p2', 'post_1', 1, 20);
    expect(otherList.list[0]).toMatchObject({ admireCount: 1, admireTotal: 66, admired: false });
  });

  it('评论点赞排序三态兼容：hot / time_asc / time_desc（latest 等价 time_desc）', async () => {
    const { service, seedPost, seedComment } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({
      id: 'cmt_old', postId: 'post_1', anonId: 'anon_a', content: '旧', likeCount: 5,
      createdAt: new Date(1_700_000_000_000),
    });
    seedComment({
      id: 'cmt_new', postId: 'post_1', anonId: 'anon_p', content: '新', likeCount: 0,
      createdAt: new Date(1_700_000_010_000),
    });
    const asc = await service.listComments('anon_p', 'post_1', 1, 20, 'time_asc');
    expect(asc.list.map((c) => c.id)).toEqual(['cmt_old', 'cmt_new']);
    const desc = await service.listComments('anon_p', 'post_1', 1, 20, 'time_desc');
    expect(desc.list.map((c) => c.id)).toEqual(['cmt_new', 'cmt_old']);
    const latest = await service.listComments('anon_p', 'post_1', 1, 20, 'latest');
    expect(latest.list.map((c) => c.id)).toEqual(['cmt_new', 'cmt_old']);
    const hot = await service.listComments('anon_p', 'post_1', 1, 20, 'hot');
    expect(hot.list.map((c) => c.id)).toEqual(['cmt_old', 'cmt_new']);
  });

  it('幂等：相同 requestId 重放不重复扣加、不新增流水/记录/通知', async () => {
    const { service, seedPost, seedComment, accounts, ledgers, commentRewards, notification } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({ id: 'cmt_1', postId: 'post_1', anonId: 'anon_a' });

    await service.admireAnonComment('anon_p', 'cmt_1', 20, 'same-req');
    const again = await service.admireAnonComment('anon_p', 'cmt_1', 20, 'same-req');
    expect(again).toMatchObject({ amount: 20, total: 20, count: 1, already: true, balance: 80 });
    expect(accounts.get('u_payer')?.balance).toBe(80);
    expect(accounts.get('u_author')?.balance).toBe(120);
    expect(ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(1);
    expect(ledgers.filter((l) => l.source === PointSource.ADMIRE_INCOME)).toHaveLength(1);
    expect(commentRewards).toHaveLength(1);
    expect(notification.createFromActor).toHaveBeenCalledTimes(1);
  });

  it('余额不足：81001「校园豆不足」，不透支、不写流水/记录', async () => {
    const { service, seedPost, seedComment, accounts, ledgers, commentRewards } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({ id: 'cmt_1', postId: 'post_1', anonId: 'anon_a' });
    const err = await expectBiz(() => service.admireAnonComment('anon_poor', 'cmt_1', 233, 'poor-c1'), 81001);
    expect((err.getResponse() as { message: string }).message).toBe('校园豆不足');
    expect(accounts.get('u_poor')?.balance).toBe(100);
    expect(ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(0);
    expect(commentRewards).toHaveLength(0);
  });

  it('禁止自赏：同匿名身份/同真实账号多匿名身份均 81006', async () => {
    const { service, seedPost, seedComment, ledgers } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({ id: 'cmt_1', postId: 'post_1', anonId: 'anon_a' });
    await expectBiz(() => service.admireAnonComment('anon_a', 'cmt_1', 20, 'self-c1'), 81006);
    await expectBiz(() => service.admireAnonComment('anon_a2', 'cmt_1', 20, 'self-c2'), 81006);
    expect(ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(0);
  });

  it('金额校验：0 / 负数 / 小数 / 超上限 81005', async () => {
    const { service, seedPost, seedComment } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({ id: 'cmt_1', postId: 'post_1', anonId: 'anon_a' });
    for (const amount of [0, -5, 1.5, 1_000_000]) {
      await expectBiz(() => service.admireAnonComment('anon_p', 'cmt_1', amount, `bad-${amount}`), 81005);
    }
  });

  it('评论赞赏信息：人数去重 / 累计 / 已赞态 / 匿名昵称头像名单，0 真实 uid', async () => {
    const { service, seedPost, seedComment } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({ id: 'cmt_1', postId: 'post_1', anonId: 'anon_a' });
    await service.admireAnonComment('anon_p', 'cmt_1', 20, 'ci-1');
    await service.admireAnonComment('anon_p', 'cmt_1', 46, 'ci-2');
    await service.admireAnonComment('anon_p2', 'cmt_1', 99, 'ci-3');

    const info = await service.getAnonCommentAdmireInfo('anon_p', 'cmt_1');
    expect(info).toMatchObject({ commentId: 'cmt_1', count: 2, total: 165, admired: true });
    expect(info.list).toHaveLength(2);
    const first = info.list.find((x) => x.nickname === '月光旅人');
    expect(first).toMatchObject({ nickname: '月光旅人', avatar: 'https://img/p.png', amount: 66, isMe: true });
    const second = info.list.find((x) => x.nickname === '深海观察');
    expect(second).toMatchObject({ nickname: '深海观察', avatar: null, amount: 99, isMe: false });
    const payload = JSON.stringify(info);
    for (const forbidden of ['u_payer', 'u_author', 'u_payer2', 'openid', 'userId']) {
      expect(payload).not.toContain(forbidden);
    }
    const stranger = await service.getAnonCommentAdmireInfo('anon_a2', 'cmt_1');
    expect(stranger.admired).toBe(false);
    expect(stranger.count).toBe(2);
  });

  it('通知评论作者：comment_reward + 匿名来源（仅匿名昵称，不含真实昵称/uid/openid/头像）', async () => {
    const { service, seedPost, seedComment, notification } = buildFake();
    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({ id: 'cmt_1', postId: 'post_1', anonId: 'anon_a' });
    await service.admireAnonComment('anon_p', 'cmt_1', 20, 'cn-1');
    expect(notification.createFromActor).toHaveBeenCalledTimes(1);
    const args = (notification.createFromActor.mock.calls as unknown as Array<[Record<string, any>]>)[0]?.[0];
    expect(args).toBeDefined();
    if (!args) return;
    expect(args).toMatchObject({
      type: 'comment_reward',
      targetType: 'anon-post',
      targetId: 'post_1',
      extraId: 'cmt_1',
      actorAnonymous: true,
      actorNickname: '月光旅人',
    });
    const rendered = args.content('月光旅人');
    expect(rendered).toContain('月光旅人');
    expect(rendered).toContain('20 校园豆');
    expect(rendered).toContain('匿名评论');
    for (const forbidden of ['真实付款人', '真实作者', 'u_payer', 'u_author', 'openid']) {
      expect(rendered).not.toContain(forbidden);
    }
    expect(args.actorAvatarUrl).toBeUndefined();
  });

  it('可见性/软删/屏蔽：私密帖评论不可见 30010，软删评论 30010，屏蔽 30005，作者注销 30010', async () => {
    const { service, seedPost, seedComment, addBlock, prisma } = buildFake();
    seedPost({ id: 'post_private', anonId: 'anon_a', visibility: 'PRIVATE' });
    seedComment({ id: 'cmt_private', postId: 'post_private', anonId: 'anon_a' });
    await expectBiz(() => service.getAnonCommentAdmireInfo('anon_p', 'cmt_private'), 30010);
    await expectBiz(() => service.admireAnonComment('anon_p', 'cmt_private', 20, 'cp-1'), 30010);

    seedPost({ id: 'post_1', anonId: 'anon_a' });
    seedComment({ id: 'cmt_deleted', postId: 'post_1', anonId: 'anon_a', deletedAt: new Date() });
    await expectBiz(() => service.admireAnonComment('anon_p', 'cmt_deleted', 20, 'cd-1'), 30010);

    seedComment({ id: 'cmt_blocked', postId: 'post_1', anonId: 'anon_a' });
    addBlock('anon_a', 'anon_p');
    await expectBiz(() => service.getAnonCommentAdmireInfo('anon_p', 'cmt_blocked'), 30005);
    await expectBiz(() => service.admireAnonComment('anon_p', 'cmt_blocked', 20, 'cb-1'), 30005);

    seedComment({ id: 'cmt_del_author', postId: 'post_1', anonId: 'anon_a' });
    const authorUser = await prisma.user.findUnique({ where: { id: 'u_author' } });
    authorUser.deletedAt = new Date();
    await expectBiz(() => service.admireAnonComment('anon_p2', 'cmt_del_author', 20, 'cda-1'), 30010);
  });
});
