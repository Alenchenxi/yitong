import { PointSource, Prisma } from '@prisma/client';
import { PointsService } from '../../src/modules/points/points.service';
import { PublicationPolicyService } from '../../src/modules/publication/publication-policy.service';
import { shanghaiDateOnly } from '../../src/modules/points/points.constants';

type AccountRow = { id: string; userId: string; balance: number; checkinStreak: number; lastCheckinDate: Date | null; makeupCards: number };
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
type PostRow = {
  id: string;
  authorId: string;
  status: string;
  visibility: string;
  deletedAt: Date | null;
  communityId: string;
  publisherScope: string;
  visibilityScope: string;
  communityStatus: string;
};
type CommentRow = { id: string; authorId: string; postId: string; deletedAt: Date | null };
type UserRow = { id: string; nickname: string; avatarUrl: string | null; deletedAt: Date | null };
type BanRow = { id: string; userId: string; communityId: string; active: boolean };

function uniqueError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '5.22.0',
  });
}

function createFake() {
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}${String(++seq).padStart(6, '0')}`;
  const accounts: AccountRow[] = [];
  const ledgers: LedgerRow[] = [];
  const posts = new Map<string, PostRow>();
  const comments = new Map<string, CommentRow>();
  const users = new Map<string, UserRow>();
  const bans: BanRow[] = [];
  const clone = <T>(v: T): T => structuredClone(v);

  const matchesLedger = (l: LedgerRow, where: any = {}): boolean => {
    if (where.userId !== undefined && l.userId !== where.userId) return false;
    if (where.idempotencyKey !== undefined && l.idempotencyKey !== where.idempotencyKey) return false;
    if (where.bizType !== undefined && l.bizType !== where.bizType) return false;
    if (where.bizId !== undefined) {
      if (typeof where.bizId === 'string') {
        if (l.bizId !== where.bizId) return false;
      } else if (Array.isArray(where.bizId?.in)) {
        if (!l.bizId || !where.bizId.in.includes(l.bizId)) return false;
      }
    }
    if (where.source !== undefined) {
      if (Array.isArray(where.source)) {
        if (!where.source.includes(l.source)) return false;
      } else if (typeof where.source === 'object' && Array.isArray(where.source.in)) {
        if (!where.source.in.includes(l.source)) return false;
      } else if (l.source !== where.source) {
        return false;
      }
    }
    if (where.statDate !== undefined) {
      if (typeof where.statDate === 'object' && where.statDate.gt !== undefined) {
        if (!(l.statDate.getTime() > where.statDate.gt.getTime())) return false;
      } else if (l.statDate.getTime() !== where.statDate.getTime()) return false;
    }
    if (where.delta !== undefined) {
      if (typeof where.delta === 'number') {
        if (l.delta !== where.delta) return false;
      } else if (where.delta.gt !== undefined && !(l.delta > where.delta.gt)) return false;
    }
    return true;
  };

  // 简化版 Prisma Post where 匹配：覆盖 id/status/visibility/deletedAt + postVisibilityFilter 的 AND/OR 结构
  const matchPostWhere = (p: PostRow, where: any = {}): boolean => {
    if (!where) return true;
    if (where.id !== undefined && p.id !== where.id) return false;
    if (where.status !== undefined && p.status !== where.status) return false;
    if (where.visibility !== undefined && p.visibility !== where.visibility) return false;
    if (where.deletedAt === null && p.deletedAt !== null) return false;
    if (where.publisherScope !== undefined && p.publisherScope !== where.publisherScope) return false;
    if (where.visibilityScope !== undefined && p.visibilityScope !== where.visibilityScope) return false;
    if (where.community !== undefined) {
      const status = where.community?.is?.status;
      if (status !== undefined && p.communityStatus !== status) return false;
    }
    if (Array.isArray(where.AND)) {
      for (const cond of where.AND) {
        if (!matchPostWhere(p, cond)) return false;
      }
    }
    if (Array.isArray(where.OR)) {
      if (!where.OR.some((cond: any) => matchPostWhere(p, cond))) return false;
    }
    return true;
  };

  const findPostWithAuthor = (p: PostRow) => ({
    ...clone(p),
    author: { deletedAt: users.get(p.authorId)?.deletedAt ?? null },
  });

  const tx = {
    $queryRaw: async () => [{ id: 'locked' }],
    $queryRawUnsafe: async () => [{ id: 'locked' }],
    pointAccount: {
      findUnique: async ({ where }: any) => {
        const row = accounts.find((a) => (where.userId !== undefined ? a.userId === where.userId : a.id === where.id));
        return row ? clone(row) : null;
      },
      create: async ({ data }: any) => {
        if (accounts.some((a) => a.userId === data.userId)) throw uniqueError();
        const row: AccountRow = {
          id: nextId('acc'),
          userId: data.userId,
          balance: data.balance ?? 100,
          checkinStreak: 0,
          lastCheckinDate: null,
          makeupCards: 0,
        };
        accounts.push(row);
        return clone(row);
      },
      update: async ({ where, data }: any) => {
        const row = accounts.find((a) => a.userId === where.userId);
        if (!row) throw new Error('account missing');
        if (typeof data.balance === 'number') row.balance = data.balance;
        else if (data.balance?.increment !== undefined) row.balance += data.balance.increment;
        else if (data.balance?.decrement !== undefined) row.balance -= data.balance.decrement;
        return clone(row);
      },
      updateMany: async ({ where, data }: any) => {
        const row = accounts.find((a) => a.userId === where.userId);
        if (!row) return { count: 0 };
        if (where.balance?.gte !== undefined && row.balance < where.balance.gte) return { count: 0 };
        if (data.balance?.decrement !== undefined) row.balance -= data.balance.decrement;
        if (data.balance?.increment !== undefined) row.balance += data.balance.increment;
        return { count: 1 };
      },
    },
    pointLedger: {
      findUnique: async ({ where }: any) => {
        const row = ledgers.find((l) => (where.idempotencyKey !== undefined ? l.idempotencyKey === where.idempotencyKey : l.id === where.id));
        return row ? clone(row) : null;
      },
      findFirst: async ({ where }: any = {}) => {
        const row = ledgers.find((l) => matchesLedger(l, where));
        return row ? clone(row) : null;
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
          createdAt: new Date(Date.now() + seq),
        };
        ledgers.push(row);
        return clone(row);
      },
      findMany: async ({ where, take }: any = {}) => {
        const rows = ledgers
          .filter((l) => matchesLedger(l, where))
          .sort((a, b) => {
            const t = b.createdAt.getTime() - a.createdAt.getTime();
            if (t !== 0) return t;
            return a.id < b.id ? 1 : -1;
          });
        const limited = typeof take === 'number' ? rows.slice(0, take) : rows;
        return limited.map((r) => clone(r));
      },
      aggregate: async ({ where }: any) => {
        const matched = ledgers.filter((l) => matchesLedger(l, where));
        const sum = matched.reduce((s, l) => s + l.delta, 0);
        return { _sum: { delta: matched.length > 0 ? sum : 0 } };
      },
      groupBy: async ({ by, where }: any) => {
        const matched = ledgers.filter((l) => matchesLedger(l, where));
        const groups = new Map<string, { row: Record<string, unknown>; sum: number; count: number }>();
        for (const l of matched) {
          const key = by.map((k: string) => String((l as unknown as Record<string, unknown>)[k] ?? '')).join('|');
          let group = groups.get(key);
          if (!group) {
            const row: Record<string, unknown> = {};
            for (const k of by) row[k] = (l as unknown as Record<string, unknown>)[k];
            group = { row, sum: 0, count: 0 };
            groups.set(key, group);
          }
          group.sum += l.delta;
          group.count += 1;
        }
        return [...groups.values()].map((g) => ({
          ...g.row,
          _sum: { delta: g.sum },
          _count: { _all: g.count },
        }));
      },
    },
    post: {
      findFirst: async ({ where }: any) => {
        for (const p of posts.values()) {
          if (matchPostWhere(p, where)) return findPostWithAuthor(p);
        }
        return null;
      },
    },
    comment: {
      findFirst: async ({ where }: any) => {
        const c = comments.get(where.id);
        if (!c) return null;
        if (where.deletedAt === null && c.deletedAt !== null) return null;
        const post = posts.get(c.postId);
        return {
          ...clone(c),
          author: { deletedAt: users.get(c.authorId)?.deletedAt ?? null },
          post: post ? clone(post) : null,
        };
      },
    },
    user: {
      findUnique: async ({ where }: any) => {
        const u = users.get(where.id);
        return u ? clone(u) : null;
      },
      findMany: async ({ where }: any) => {
        const ids: string[] = where?.id?.in ?? [];
        return ids.map((id) => users.get(id)).filter((u): u is UserRow => !!u).map(clone);
      },
    },
    communityUserBan: {
      findFirst: async ({ where }: any) => {
        const row = bans.find(
          (b) =>
            b.userId === where.userId &&
            b.communityId === where.communityId &&
            (where.active === undefined || b.active === where.active),
        );
        return row ? clone(row) : null;
      },
    },
  };

  const prisma = {
    ...tx,
    $transaction: async (arg: any) => {
      if (typeof arg !== 'function') return Promise.all(arg);
      return arg(tx);
    },
  };

  return {
    prisma,
    accounts,
    ledgers,
    addPost: (p: Partial<PostRow> & { id: string; authorId: string }) => {
      posts.set(p.id, {
        id: p.id,
        authorId: p.authorId,
        status: p.status ?? 'APPROVED',
        visibility: p.visibility ?? 'PUBLIC',
        deletedAt: p.deletedAt ?? null,
        communityId: p.communityId ?? 'c1',
        publisherScope: p.publisherScope ?? 'COMMUNITY',
        visibilityScope: p.visibilityScope ?? 'ALL_COMMUNITIES',
        communityStatus: p.communityStatus ?? 'ACTIVE',
      });
    },
    addComment: (c: Partial<CommentRow> & { id: string; authorId: string; postId: string }) => {
      comments.set(c.id, { id: c.id, authorId: c.authorId, postId: c.postId, deletedAt: c.deletedAt ?? null });
    },
    addUser: (u: { id: string; nickname: string; avatarUrl?: string | null; deletedAt?: Date | null }) => {
      users.set(u.id, {
        id: u.id,
        nickname: u.nickname,
        avatarUrl: u.avatarUrl ?? null,
        deletedAt: u.deletedAt ?? null,
      });
    },
    addBan: (userId: string, communityId: string) => {
      bans.push({ id: nextId('ban'), userId, communityId, active: true });
    },
    addAdmireLedger: (row: { userId: string; bizType: string; bizId: string; amount: number }) => {
      const id = nextId('led');
      ledgers.push({
        id,
        userId: row.userId,
        source: PointSource.ADMIRE,
        delta: -row.amount,
        balanceAfter: 0,
        idempotencyKey: `seed:${id}`,
        statDate: shanghaiDateOnly(),
        bizType: row.bizType,
        bizId: row.bizId,
        remark: null,
        createdAt: new Date(Date.now() + seq),
      });
    },
  };
}

describe('PointsService 校园豆赞赏（P7）', () => {
  function setup() {
    const fake = createFake();
    const policy = new PublicationPolicyService(fake.prisma as never);
    const service = new PointsService(fake.prisma as never, policy);
    fake.addUser({ id: 'a1', nickname: '阿一', avatarUrl: 'https://img/a1.png' });
    fake.addUser({ id: 'a2', nickname: '阿二', avatarUrl: null });
    fake.addUser({ id: 'a3', nickname: '阿三', avatarUrl: 'https://img/a3.png' });
    fake.addPost({ id: 'post1', authorId: 'a2' });
    fake.addComment({ id: 'cmt1', authorId: 'a2', postId: 'post1' });
    return { fake, service };
  }

  it('赞赏帖子：双向流水 ADMIRE/ADMIRE_INCOME，返回累计/人数/已赞态/余额', async () => {
    const { fake, service } = setup();
    const r = await service.admire('a1', 'POST', 'post1', 66, 'req-1');
    expect(r).toMatchObject({ targetType: 'POST', targetId: 'post1', amount: 66, total: 66, count: 1, admired: true, balance: 34, already: false });
    expect(fake.accounts.find((a) => a.userId === 'a1')?.balance).toBe(34);
    expect(fake.accounts.find((a) => a.userId === 'a2')?.balance).toBe(166);
    const out = fake.ledgers.find((l) => l.idempotencyKey.endsWith(':out'));
    const inc = fake.ledgers.find((l) => l.idempotencyKey.endsWith(':in'));
    expect(out).toMatchObject({ userId: 'a1', source: PointSource.ADMIRE, delta: -66, balanceAfter: 34, bizType: 'admire_post', bizId: 'post1' });
    expect(inc).toMatchObject({ userId: 'a2', source: PointSource.ADMIRE_INCOME, delta: 66, balanceAfter: 166, bizType: 'admire_post', bizId: 'post1' });
  });

  it('幂等：相同 requestId 重复提交不重复扣加、不新增流水', async () => {
    const { fake, service } = setup();
    await service.admire('a1', 'POST', 'post1', 20, 'same-req');
    const again = await service.admire('a1', 'POST', 'post1', 20, 'same-req');
    expect(again).toMatchObject({ amount: 20, total: 20, count: 1, already: true, balance: 80 });
    expect(fake.accounts.find((a) => a.userId === 'a1')?.balance).toBe(80);
    expect(fake.accounts.find((a) => a.userId === 'a2')?.balance).toBe(120);
    expect(fake.ledgers).toHaveLength(4); // a1 init + a2 init + ADMIRE out/in 各一条
    expect(fake.ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(1);
    expect(fake.ledgers.filter((l) => l.source === PointSource.ADMIRE_INCOME)).toHaveLength(1);
  });

  it('余额不足：抛 81001「校园豆不足」，不透支且不写流水', async () => {
    const { fake, service } = setup();
    await expect(service.admire('a1', 'POST', 'post1', 233, 'req-insufficient')).rejects.toMatchObject({
      bizCode: 81001,
    });
    try {
      await service.admire('a1', 'POST', 'post1', 233, 'req-insufficient-2');
    } catch (e) {
      const body = (e as { getResponse: () => { code: number; message: string } }).getResponse();
      expect(body).toMatchObject({ code: 81001, message: '校园豆不足' });
    }
    expect(fake.accounts.find((a) => a.userId === 'a1')?.balance).toBe(100);
    expect(fake.ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(0);
  });

  it('不能赞赏自己的帖子（81006）/ 自己的评论（81006）', async () => {
    const { fake, service } = setup();
    await expect(service.admire('a2', 'POST', 'post1', 20, 'self-post')).rejects.toMatchObject({ bizCode: 81006 });
    await expect(service.admire('a2', 'COMMENT', 'cmt1', 20, 'self-comment')).rejects.toMatchObject({ bizCode: 81006 });
    expect(fake.ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(0);
  });

  it('赞赏评论：bizType=admire_comment；目标不存在/已删/金额非法负向', async () => {
    const { fake, service } = setup();
    const r = await service.admire('a1', 'COMMENT', 'cmt1', 99, 'cmt-req');
    expect(r).toMatchObject({ targetType: 'COMMENT', targetId: 'cmt1', amount: 99, total: 99, count: 1, balance: 1 });
    expect(fake.ledgers.find((l) => l.source === PointSource.ADMIRE)).toMatchObject({ bizType: 'admire_comment', bizId: 'cmt1' });

    await expect(service.admire('a1', 'POST', 'missing', 20, 'x')).rejects.toMatchObject({ bizCode: 20003 });
    await expect(service.admire('a1', 'COMMENT', 'missing', 20, 'x')).rejects.toMatchObject({ bizCode: 20005 });
    await expect(service.admire('a1', 'POST', 'post1', 0, 'x')).rejects.toMatchObject({ bizCode: 81005 });
    await expect(service.admire('a1', 'POST', 'post1', 1000000, 'x')).rejects.toMatchObject({ bizCode: 81005 });
    await expect(service.admire('a1', 'POST', 'post1', 20.5, 'x')).rejects.toMatchObject({ bizCode: 81005 });
  });

  it('权限：封禁用户赞赏 80015；注销账号赞赏 10005（与 payment 圈内互动口径一致）', async () => {
    const { fake, service } = setup();
    fake.addBan('a1', 'c1');
    await expect(service.admire('a1', 'POST', 'post1', 20, 'ban-req')).rejects.toMatchObject({ bizCode: 80015 });
    fake.addUser({ id: 'a3', nickname: '阿三', avatarUrl: 'https://img/a3.png', deletedAt: new Date() });
    await expect(service.admire('a3', 'POST', 'post1', 20, 'deleted-req')).rejects.toMatchObject({ bizCode: 10005 });
    expect(fake.ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(0);
  });

  it('可见性：非活跃圈子帖子赞赏/赞赏墙/详情均 20003；评论同口径 20005', async () => {
    const { fake, service } = setup();
    fake.addPost({ id: 'post-inactive', authorId: 'a2', communityId: 'c2', communityStatus: 'INACTIVE' });
    fake.addComment({ id: 'cmt-inactive', authorId: 'a2', postId: 'post-inactive' });
    await expect(service.admire('a1', 'POST', 'post-inactive', 20, 'inactive-post')).rejects.toMatchObject({ bizCode: 20003 });
    await expect(service.admire('a1', 'COMMENT', 'cmt-inactive', 20, 'inactive-cmt')).rejects.toMatchObject({ bizCode: 20005 });
    await expect(service.getAdmireWall('POST', 'post-inactive', 'a1')).rejects.toMatchObject({ bizCode: 20003 });
    await expect(service.getAdmireDetail('POST', 'post-inactive', 'a1')).rejects.toMatchObject({ bizCode: 20003 });
  });

  it('注销作者：帖子/评论赞赏均 20003', async () => {
    const { fake, service } = setup();
    fake.addUser({ id: 'a4', nickname: '阿四', avatarUrl: null, deletedAt: new Date() });
    fake.addPost({ id: 'post-del-author', authorId: 'a4' });
    fake.addComment({ id: 'cmt-del-author', authorId: 'a4', postId: 'post1' });
    await expect(service.admire('a1', 'POST', 'post-del-author', 20, 'del-post-author')).rejects.toMatchObject({ bizCode: 20003 });
    await expect(service.admire('a1', 'COMMENT', 'cmt-del-author', 20, 'del-cmt-author')).rejects.toMatchObject({ bizCode: 20003 });
    expect(fake.ledgers.filter((l) => l.source === PointSource.ADMIRE)).toHaveLength(0);
  });

  it('赞赏墙/详情读路径不校验赞赏者封禁（封禁用户仍可查看）', async () => {
    const { fake, service } = setup();
    await service.admire('a3', 'POST', 'post1', 20, 'wall-1');
    fake.addBan('a1', 'c1');
    const wall = await service.getAdmireWall('POST', 'post1', 'a1');
    expect(wall).toMatchObject({ count: 1, total: 20, admired: false });
    const detail = await service.getAdmireDetail('POST', 'post1', 'a1', 8);
    expect(detail).toMatchObject({ count: 1, total: 20, admired: false });
  });

  it('赞赏墙：去重人数/累计校园豆/头像列表，同一人多次赞赏只计 1 人', async () => {
    const { fake, service } = setup();
    await service.admire('a1', 'POST', 'post1', 20, 'w1');
    await service.admire('a1', 'POST', 'post1', 66, 'w2');
    await service.admire('a3', 'POST', 'post1', 99, 'w3');
    const wall = await service.getAdmireWall('POST', 'post1', 'a1');
    expect(wall).toMatchObject({ targetId: 'post1', count: 2, total: 185, admired: true });
    expect(wall.avatarList).toHaveLength(2);
    expect(wall.avatarList).toContain('https://img/a1.png');
    expect(wall.avatarList).toContain('https://img/a3.png');
  });

  it('超上限赞赏者：count/total 仍准确，wall 头像截断 50，detail 最近列表截断 limit', async () => {
    const { fake, service } = setup();
    fake.addPost({ id: 'post-many', authorId: 'a2' });
    fake.addComment({ id: 'cmt-many', authorId: 'a2', postId: 'post-many' });
    for (let i = 0; i < 60; i += 1) {
      const uid = `u${i}`;
      fake.addUser({ id: uid, nickname: `用户${i}`, avatarUrl: `https://img/${uid}.png` });
      fake.addAdmireLedger({ userId: uid, bizType: 'admire_post', bizId: 'post-many', amount: 10 });
      fake.addAdmireLedger({ userId: uid, bizType: 'admire_comment', bizId: 'cmt-many', amount: 10 });
    }
    // 同一人再次赞赏，只计 1 人但累计金额继续累加
    fake.addAdmireLedger({ userId: 'u0', bizType: 'admire_post', bizId: 'post-many', amount: 5 });
    fake.addAdmireLedger({ userId: 'u0', bizType: 'admire_comment', bizId: 'cmt-many', amount: 5 });

    const wall = await service.getAdmireWall('POST', 'post-many', 'u1');
    expect(wall.count).toBe(60);
    expect(wall.total).toBe(605);
    expect(wall.avatarList).toHaveLength(50);
    expect(new Set(wall.avatarList).size).toBe(50);
    expect(wall.admired).toBe(true);

    const detail = await service.getAdmireDetail('POST', 'post-many', 'u0', 8);
    expect(detail.count).toBe(60);
    expect(detail.total).toBe(605);
    expect(detail.admired).toBe(true);
    expect(detail.recentAdmirers).toHaveLength(8);
    expect(new Set(detail.recentAdmirers.map((x) => x.userId)).size).toBe(8);
    expect(detail.recentAdmirers[0]?.isMe).toBe(true);

    const map = await service.getAdmireStatsMap('COMMENT', ['cmt-many'], 'u1');
    expect(map.get('cmt-many')).toEqual({ count: 60, total: 605, admired: true });
  });

  it('详情聚合：最近赞赏者（isMe）/已赞态；评论批量统计 map', async () => {
    const { fake, service } = setup();
    await service.admire('a1', 'POST', 'post1', 66, 'd1');
    const detail = await service.getAdmireDetail('POST', 'post1', 'a1', 8);
    expect(detail).toMatchObject({ count: 1, total: 66, admired: true });
    expect(detail.recentAdmirers).toEqual([
      { userId: 'a1', nickname: '阿一', avatarUrl: 'https://img/a1.png', isMe: true },
    ]);
    const detailOther = await service.getAdmireDetail('POST', 'post1', 'a2', 8);
    expect(detailOther.admired).toBe(false);
    expect(detailOther.recentAdmirers[0]).toMatchObject({ isMe: false });

    fake.addComment({ id: 'cmt2', authorId: 'a2', postId: 'post1' });
    await service.admire('a1', 'COMMENT', 'cmt2', 20, 'm1');
    const map = await service.getAdmireStatsMap('COMMENT', ['cmt1', 'cmt2'], 'a1');
    expect(map.get('cmt1')).toEqual({ count: 0, total: 0, admired: false });
    expect(map.get('cmt2')).toEqual({ count: 1, total: 20, admired: true });
  });
});
