import { PointSource, Prisma } from '@prisma/client';
import {
  POINTS_DAILY_CAP,
  POINTS_INITIAL_BALANCE,
  addDays,
  formatDateOnly,
  shanghaiDateOnly,
} from '../../src/modules/points/points.constants';
import { PointsService } from '../../src/modules/points/points.service';
import { ConfessionService } from '../../src/modules/confession/confession.service';

type AccountRow = {
  id: string;
  userId: string;
  balance: number;
  checkinStreak: number;
  lastCheckinDate: Date | null;
  makeupCards: number;
  createdAt: Date;
  updatedAt: Date;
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
type CheckinRow = {
  id: string;
  userId: string;
  checkinDate: Date;
  streakDay: number;
  reward: number;
  isMakeup: boolean;
  createdAt: Date;
};
type ViewRow = { id: string; userId: string; postId: string; statDate: Date; createdAt: Date };

function uniqueError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '5.22.0',
  });
}

const sameTime = (a: Date | null | undefined, b: Date | null | undefined) =>
  !!a && !!b && a.getTime() === b.getTime();

function ledgerMatches(l: LedgerRow, where: any = {}): boolean {
  if (where.userId !== undefined && l.userId !== where.userId) return false;
  if (where.idempotencyKey !== undefined && l.idempotencyKey !== where.idempotencyKey) return false;
  if (where.bizType !== undefined && l.bizType !== where.bizType) return false;
  if (where.bizId !== undefined && l.bizId !== where.bizId) return false;
  if (where.statDate !== undefined && !sameTime(l.statDate, where.statDate)) return false;
  if (where.delta !== undefined) {
    if (typeof where.delta === 'number') {
      if (l.delta !== where.delta) return false;
    } else if (where.delta.gt !== undefined && !(l.delta > where.delta.gt)) {
      return false;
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
  if (where.OR) {
    const ok = where.OR.some((sub: any) => {
      if (sub.createdAt?.lt && !(l.createdAt.getTime() < sub.createdAt.lt.getTime())) return false;
      if (sub.createdAt?.equals && l.createdAt.getTime() !== sub.createdAt.equals.getTime()) return false;
      if (sub.id?.lt !== undefined && !(l.id < sub.id.lt)) return false;
      return true;
    });
    if (!ok) return false;
  }
  return true;
}

function createFakePrisma() {
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}${String(++seq).padStart(6, '0')}`;
  let accounts: AccountRow[] = [];
  let ledgers: LedgerRow[] = [];
  let checkins: CheckinRow[] = [];
  let views: ViewRow[] = [];
  let users: Record<string, any> = {};
  let posts: Record<string, any> = {};
  let txChain: Promise<unknown> = Promise.resolve();

  const clone = <T>(value: T): T => structuredClone(value);

  const tx = {
    $queryRaw: async () => [{ id: 'locked' }],
    post: {
      findUnique: async ({ where }: any) => {
        const row = posts[where.id];
        return row ? clone(row) : null;
      },
    },
    pointAccount: {
      findUnique: async ({ where }: any) => {
        const row = accounts.find((a) => (where.userId !== undefined ? a.userId === where.userId : a.id === where.id));
        return row ? clone(row) : null;
      },
      create: async ({ data }: any) => {
        if (accounts.some((a) => a.userId === data.userId)) throw uniqueError();
        const now = new Date();
        const row: AccountRow = {
          id: nextId('acc'),
          userId: data.userId,
          balance: data.balance ?? POINTS_INITIAL_BALANCE,
          checkinStreak: data.checkinStreak ?? 0,
          lastCheckinDate: data.lastCheckinDate ?? null,
          makeupCards: data.makeupCards ?? 0,
          createdAt: now,
          updatedAt: now,
        };
        accounts.push(row);
        return clone(row);
      },
      update: async ({ where, data }: any) => {
        const row = accounts.find((a) => a.userId === where.userId);
        if (!row) throw new Error('account not found');
        if (data.balance !== undefined) {
          if (typeof data.balance === 'number') row.balance = data.balance;
          else if (data.balance.increment !== undefined) row.balance += data.balance.increment;
          else if (data.balance.decrement !== undefined) row.balance -= data.balance.decrement;
        }
        if (data.makeupCards !== undefined) {
          if (typeof data.makeupCards === 'number') row.makeupCards = data.makeupCards;
          else if (data.makeupCards.increment !== undefined) row.makeupCards += data.makeupCards.increment;
          else if (data.makeupCards.decrement !== undefined) row.makeupCards -= data.makeupCards.decrement;
        }
        if (data.checkinStreak !== undefined) row.checkinStreak = data.checkinStreak;
        if (data.lastCheckinDate !== undefined) row.lastCheckinDate = data.lastCheckinDate;
        row.updatedAt = new Date();
        return clone(row);
      },
      updateMany: async ({ where, data }: any) => {
        const row = accounts.find((a) => a.userId === where.userId);
        if (!row) return { count: 0 };
        if (where.balance?.gte !== undefined && row.balance < where.balance.gte) return { count: 0 };
        if (where.makeupCards?.gt !== undefined && !(row.makeupCards > where.makeupCards.gt)) return { count: 0 };
        if (data.balance?.decrement !== undefined) row.balance -= data.balance.decrement;
        if (data.balance?.increment !== undefined) row.balance += data.balance.increment;
        if (data.makeupCards?.decrement !== undefined) row.makeupCards -= data.makeupCards.decrement;
        if (data.makeupCards?.increment !== undefined) row.makeupCards += data.makeupCards.increment;
        return { count: 1 };
      },
    },
    pointLedger: {
      findUnique: async ({ where }: any) => {
        const row = ledgers.find((l) =>
          where.idempotencyKey !== undefined ? l.idempotencyKey === where.idempotencyKey : l.id === where.id,
        );
        return row ? clone(row) : null;
      },
      create: async ({ data }: any) => {
        if (ledgers.some((l) => l.idempotencyKey === data.idempotencyKey)) throw uniqueError();
        const row: LedgerRow = {
          id: nextId('led'),
          createdAt: data.createdAt ?? new Date(),
          userId: data.userId,
          source: data.source,
          delta: data.delta,
          balanceAfter: data.balanceAfter,
          idempotencyKey: data.idempotencyKey,
          statDate: data.statDate,
          bizType: data.bizType ?? null,
          bizId: data.bizId ?? null,
          remark: data.remark ?? null,
        };
        ledgers.push(row);
        return clone(row);
      },
      count: async ({ where }: any) => ledgers.filter((l) => ledgerMatches(l, where)).length,
      aggregate: async ({ where }: any) => {
        const sum = ledgers.filter((l) => ledgerMatches(l, where)).reduce((s, l) => s + l.delta, 0);
        return { _sum: { delta: sum } };
      },
      findMany: async ({ where, take }: any = {}) => {
        let rows = ledgers.filter((l) => ledgerMatches(l, where));
        rows = [...rows].sort((a, b) => {
          const t = b.createdAt.getTime() - a.createdAt.getTime();
          if (t !== 0) return t;
          return a.id < b.id ? 1 : -1;
        });
        if (typeof take === 'number') rows = rows.slice(0, take);
        return rows.map((r) => clone(r));
      },
    },
    pointCheckin: {
      findUnique: async ({ where }: any) => {
        const key = where.userId_checkinDate;
        const row = checkins.find((c) => c.userId === key.userId && sameTime(c.checkinDate, key.checkinDate));
        return row ? clone(row) : null;
      },
      create: async ({ data }: any) => {
        if (checkins.some((c) => c.userId === data.userId && sameTime(c.checkinDate, data.checkinDate))) {
          throw uniqueError();
        }
        const row: CheckinRow = {
          id: nextId('chk'),
          userId: data.userId,
          checkinDate: data.checkinDate,
          streakDay: data.streakDay ?? 0,
          reward: data.reward ?? 0,
          isMakeup: data.isMakeup ?? false,
          createdAt: new Date(),
        };
        checkins.push(row);
        return clone(row);
      },
      update: async ({ where, data }: any) => {
        const row = checkins.find((c) => c.id === where.id);
        if (!row) throw new Error('checkin not found');
        if (data.streakDay !== undefined) row.streakDay = data.streakDay;
        if (data.reward !== undefined) row.reward = data.reward;
        return clone(row);
      },
      findMany: async ({ where }: any = {}) => {
        const rows = checkins
          .filter((c) => {
            if (where.userId !== undefined && c.userId !== where.userId) return false;
            if (where.checkinDate?.gte && c.checkinDate.getTime() < where.checkinDate.gte.getTime()) return false;
            if (where.checkinDate?.lte && c.checkinDate.getTime() > where.checkinDate.lte.getTime()) return false;
            if (where.checkinDate?.lt && c.checkinDate.getTime() >= where.checkinDate.lt.getTime()) return false;
            return true;
          })
          .sort((a, b) => b.checkinDate.getTime() - a.checkinDate.getTime());
        return rows.map((r) => clone(r));
      },
    },
    user: {
      findUnique: async ({ where }: any) => {
        const row = users[where.id];
        return row ? clone(row) : null;
      },
    },
  };

  const pointPostView = {
    create: async ({ data }: any) => {
      if (views.some((v) => v.userId === data.userId && v.postId === data.postId && sameTime(v.statDate, data.statDate))) {
        throw uniqueError();
      }
      const row: ViewRow = {
        id: nextId('view'),
        userId: data.userId,
        postId: data.postId,
        statDate: data.statDate,
        createdAt: new Date(),
      };
      views.push(row);
      return clone(row);
    },
    count: async ({ where }: any = {}) =>
      views.filter(
        (v) =>
          (where.userId === undefined || v.userId === where.userId) &&
          (where.statDate === undefined || sameTime(v.statDate, where.statDate)),
      ).length,
  };

  const snapshot = () => ({
    accounts: clone(accounts),
    ledgers: clone(ledgers),
    checkins: clone(checkins),
    views: clone(views),
  });
  const restore = (snap: ReturnType<typeof snapshot>) => {
    accounts = snap.accounts;
    ledgers = snap.ledgers;
    checkins = snap.checkins;
    views = snap.views;
  };

  const prisma = {
    ...tx,
    pointPostView,
    // 事务串行化模拟数据库行锁；回调抛错时回滚内存状态
    $transaction: async (arg: any) => {
      if (typeof arg !== 'function') return Promise.all(arg);
      const run = async () => {
        const snap = snapshot();
        try {
          return await arg(tx);
        } catch (e) {
          restore(snap);
          throw e;
        }
      };
      const next = txChain.then(run, run);
      txChain = next.catch(() => undefined);
      return next;
    },
  };

  return {
    prisma,
    state: () => ({ accounts, ledgers, checkins, views }),
    setUser: (id: string, user: any) => {
      users = { ...users, [id]: user };
    },
    setPost: (id: string, post: { authorId: string; status?: string; deletedAt?: Date | null }) => {
      posts = {
        ...posts,
        [id]: {
          id,
          authorId: post.authorId,
          status: post.status ?? 'APPROVED',
          deletedAt: post.deletedAt ?? null,
        },
      };
    },
    seedAccount: (row: Partial<AccountRow> & { userId: string }) => {
      const now = new Date();
      accounts.push({
        id: nextId('acc'),
        userId: row.userId,
        balance: row.balance ?? POINTS_INITIAL_BALANCE,
        checkinStreak: row.checkinStreak ?? 0,
        lastCheckinDate: row.lastCheckinDate ?? null,
        makeupCards: row.makeupCards ?? 0,
        createdAt: now,
        updatedAt: now,
      });
    },
    seedCheckin: (userId: string, checkinDate: Date, extra: Partial<CheckinRow> = {}) => {
      checkins.push({
        id: nextId('chk'),
        userId,
        checkinDate,
        streakDay: extra.streakDay ?? 0,
        reward: extra.reward ?? 0,
        isMakeup: extra.isMakeup ?? false,
        createdAt: new Date(),
      });
    },
    seedLedger: (row: Partial<LedgerRow> & { userId: string; source: PointSource; delta: number; idempotencyKey: string }) => {
      ledgers.push({
        id: nextId('led'),
        userId: row.userId,
        source: row.source,
        delta: row.delta,
        balanceAfter: row.balanceAfter ?? 0,
        idempotencyKey: row.idempotencyKey,
        statDate: row.statDate ?? shanghaiDateOnly(),
        bizType: row.bizType ?? null,
        bizId: row.bizId ?? null,
        remark: row.remark ?? null,
        createdAt: row.createdAt ?? new Date(),
      });
    },
  };
}

function makeService() {
  const fake = createFakePrisma();
  const service = new PointsService(fake.prisma as never);
  return { fake, service };
}

describe('PointsService 账户与初始校园豆', () => {
  it('新用户 ensureAccount 初始 100 并写 INITIAL 流水，重复调幂等不重复发放', async () => {
    const { fake, service } = makeService();
    const a1 = await service.ensureAccount('u1');
    expect(a1.balance).toBe(POINTS_INITIAL_BALANCE);
    const a2 = await service.ensureAccount('u1');
    expect(a2.balance).toBe(100);
    const ledgers = fake.state().ledgers;
    expect(ledgers).toHaveLength(1);
    expect(ledgers[0]).toMatchObject({
      source: PointSource.INITIAL,
      delta: 100,
      balanceAfter: 100,
      idempotencyKey: 'init:u1',
    });
  });

  it('summary 返回余额 / 今日已得 / 每日上限 / 签到状态', async () => {
    const { service } = makeService();
    const s = await service.getSummary('u1');
    expect(s).toMatchObject({
      balance: 100,
      makeupCards: 0,
      checkinStreak: 0,
      todayCheckedIn: false,
      todayEarned: 0,
      dailyCap: POINTS_DAILY_CAP,
      remaining: 100,
      capped: false,
    });
  });
});

describe('PointsService 签到与补签', () => {
  it('首次签到 +5；当日重复签到幂等不重复发分', async () => {
    const { fake, service } = makeService();
    const r1 = await service.checkin('u1');
    expect(r1).toMatchObject({
      checkedIn: true,
      alreadyCheckedIn: false,
      awarded: true,
      amount: 5,
      streakDay: 1,
      balance: 105,
    });
    const r2 = await service.checkin('u1');
    expect(r2).toMatchObject({ alreadyCheckedIn: true, awarded: false, streakDay: 1, balance: 105 });
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.CHECKIN)).toHaveLength(1);
    expect(fake.state().checkins).toHaveLength(1);
  });

  it('连续第 7 天当天额外 +15', async () => {
    const { fake, service } = makeService();
    const today = shanghaiDateOnly();
    fake.seedAccount({ userId: 'u1', balance: 100, checkinStreak: 6, lastCheckinDate: addDays(today, -1) });
    for (let i = 1; i <= 6; i++) fake.seedCheckin('u1', addDays(today, -i), { streakDay: 7 - i, reward: 5 });
    const r = await service.checkin('u1');
    expect(r).toMatchObject({
      alreadyCheckedIn: false,
      amount: 20,
      baseAmount: 5,
      bonusAmount: 15,
      streakDay: 7,
      balance: 120,
    });
    const bonus = fake.state().ledgers.find((l) => l.source === PointSource.CHECKIN_STREAK_BONUS);
    expect(bonus).toMatchObject({ delta: 15, bizType: 'checkin' });
  });

  it('连续第 30 天送 1 张补签卡', async () => {
    const { fake, service } = makeService();
    const today = shanghaiDateOnly();
    fake.seedAccount({ userId: 'u1', balance: 100, checkinStreak: 29, lastCheckinDate: addDays(today, -1), makeupCards: 0 });
    for (let i = 1; i <= 29; i++) fake.seedCheckin('u1', addDays(today, -i), { reward: 5 });
    const r = await service.checkin('u1');
    expect(r.streakDay).toBe(30);
    expect(r.makeupCardAwarded).toBe(true);
    expect(r.makeupCards).toBe(1);
    expect(r.bonusAmount).toBe(0);
    expect(r.balance).toBe(105);
  });

  it('连续签到超过 61 天不被扫描窗口截断（持久化推导）：第 70→71 天 / 第 69→70 天额外 +15', async () => {
    const today = shanghaiDateOnly();
    const s71 = makeService();
    s71.fake.seedAccount({ userId: 'u1', balance: 100, checkinStreak: 70, lastCheckinDate: addDays(today, -1) });
    const r71 = await s71.service.checkin('u1');
    expect(r71).toMatchObject({ streakDay: 71, baseAmount: 5, bonusAmount: 0, balance: 105 });

    const s70 = makeService();
    s70.fake.seedAccount({ userId: 'u1', balance: 100, checkinStreak: 69, lastCheckinDate: addDays(today, -1) });
    const r70 = await s70.service.checkin('u1');
    expect(r70).toMatchObject({ streakDay: 70, baseAmount: 5, bonusAmount: 15, balance: 120 });
  });

  it('存量账户缺少持久化连续天数时回退扫描 PointCheckin', async () => {
    const { fake, service } = makeService();
    const today = shanghaiDateOnly();
    fake.seedAccount({ userId: 'u1', balance: 100, checkinStreak: 0, lastCheckinDate: null });
    for (let i = 1; i <= 3; i++) fake.seedCheckin('u1', addDays(today, -i), { reward: 5 });
    const r = await service.checkin('u1');
    expect(r).toMatchObject({ streakDay: 4, baseAmount: 5, bonusAmount: 0, balance: 105 });
  });

  it('并发补签：仅 1 张补签卡时两笔并发只成功 1 笔，补签卡不扣成负数', async () => {
    const { fake, service } = makeService();
    const today = shanghaiDateOnly();
    fake.seedAccount({ userId: 'u1', balance: 100, makeupCards: 1 });
    const results = await Promise.allSettled([
      service.makeupCheckin('u1', formatDateOnly(addDays(today, -2))),
      service.makeupCheckin('u1', formatDateOnly(addDays(today, -3))),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ bizCode: 81004 });
    expect(fake.state().accounts.find((a) => a.userId === 'u1')?.makeupCards).toBe(0);
    expect(fake.state().checkins).toHaveLength(1);
    expect(fake.state().ledgers.filter((l) => l.delta > 0 && l.source !== PointSource.INITIAL)).toHaveLength(0);
  });

  it('补签：消耗补签卡、不发奖励、不写流水、重复补签拒绝', async () => {
    const { fake, service } = makeService();
    const today = shanghaiDateOnly();
    fake.seedAccount({ userId: 'u1', balance: 100, makeupCards: 1 });
    const r = await service.makeupCheckin('u1', formatDateOnly(addDays(today, -2)));
    expect(r.reward).toBe(0);
    expect(r.makeupCards).toBe(0);
    expect(r.balance).toBe(100);
    const ledgerCount = fake.state().ledgers.length;
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.CHECKIN)).toHaveLength(0);
    // 再次补签同一天 → 81003（已签到）
    await expect(service.makeupCheckin('u1', formatDateOnly(addDays(today, -2)))).rejects.toMatchObject({
      bizCode: 81003,
    });
    expect(fake.state().ledgers.length).toBe(ledgerCount);
    // 未来/今天/超 30 天/非法格式 → 81002
    await expect(service.makeupCheckin('u1', formatDateOnly(today))).rejects.toMatchObject({ bizCode: 81002 });
    await expect(service.makeupCheckin('u1', formatDateOnly(addDays(today, -31)))).rejects.toMatchObject({ bizCode: 81002 });
    await expect(service.makeupCheckin('u1', '2026-02-30')).rejects.toMatchObject({ bizCode: 81002 });
  });

  it('无补签卡补签抛 81004；补签可接续连续签到（不发补签奖励）', async () => {
    const { fake, service } = makeService();
    const today = shanghaiDateOnly();
    await service.ensureAccount('u1');
    await expect(service.makeupCheckin('u1', formatDateOnly(addDays(today, -2)))).rejects.toMatchObject({
      bizCode: 81004,
    });
    // 昨天已签到 + 补签前天 → 连续 2 天（今天尚未签）
    fake.seedAccount({ userId: 'u2', balance: 100, makeupCards: 1, checkinStreak: 1, lastCheckinDate: addDays(today, -1) });
    fake.seedCheckin('u2', addDays(today, -1), { streakDay: 1, reward: 5 });
    const r = await service.makeupCheckin('u2', formatDateOnly(addDays(today, -2)));
    expect(r.checkinStreak).toBe(2);
    expect(r.makeupCards).toBe(0);
    expect(fake.state().checkins.find((c) => c.userId === 'u2' && c.isMakeup)?.reward).toBe(0);
  });

  it('签到日历返回当月每日状态、今日签到与连续天数', async () => {
    const { service } = makeService();
    await service.checkin('u1');
    const today = shanghaiDateOnly();
    const month = formatDateOnly(today).slice(0, 7);
    const cal = await service.getCheckinCalendar('u1', month);
    expect(cal.month).toBe(month);
    expect(cal.todayCheckedIn).toBe(true);
    expect(cal.checkedDays).toBe(1);
    expect(cal.checkinStreak).toBe(1);
    const todayCell = cal.days.find((d) => d.date === formatDateOnly(today));
    expect(todayCell).toMatchObject({ checkedIn: true, reward: 5, isToday: true, isMakeup: false });
    await expect(service.getCheckinCalendar('u1', '2026-13')).rejects.toMatchObject({ bizCode: 81007 });
  });
});

describe('PointsService 每日任务与一次性任务', () => {
  it('评论奖励：≥5 字才发，每日最多 3 条每条 +5', async () => {
    const { fake, service } = makeService();
    expect(await service.awardComment('u1', 'c0', '太短')).toBeNull();
    const r1 = await service.awardComment('u1', 'c1', '这条评论够五个字');
    expect(r1).toMatchObject({ awarded: true, amount: 5, balance: 105 });
    const r2 = await service.awardComment('u1', 'c2', '第二条评论内容');
    const r3 = await service.awardComment('u1', 'c3', '第三条评论内容');
    expect(r2?.amount).toBe(5);
    expect(r3?.amount).toBe(5);
    expect(await service.awardComment('u1', 'c4', '第四条评论内容')).toBeNull();
    const rows = fake.state().ledgers.filter((l) => l.source === PointSource.COMMENT);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.idempotencyKey).sort()).toEqual([
      `comment:u1:${formatDateOnly(shanghaiDateOnly())}:1`,
      `comment:u1:${formatDateOnly(shanghaiDateOnly())}:2`,
      `comment:u1:${formatDateOnly(shanghaiDateOnly())}:3`,
    ]);
  });

  it('分享：每日首次 +5，重复上报幂等不重复发分', async () => {
    const { fake, service } = makeService();
    const r1 = await service.awardShare('u1', 'post', 'p1');
    expect(r1).toMatchObject({ awarded: true, amount: 5, balance: 105 });
    const r2 = await service.awardShare('u1', 'miniprogram');
    expect(r2).toMatchObject({ awarded: false, already: true, amount: 5, balance: 105 });
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.SHARE)).toHaveLength(1);
  });

  it('浏览：同帖同日去重，5 条不同帖子才 +5，自己的帖子不计', async () => {
    const { service } = makeService();
    await service.ensureAccount('u1');
    for (let i = 0; i < 5; i++) {
      expect(await service.recordBrowse('u1', 'p1', 'other')).toBeNull();
    }
    for (const p of ['p2', 'p3', 'p4']) {
      expect(await service.recordBrowse('u1', p, 'other')).toBeNull();
    }
    // 自己的帖子不计数
    expect(await service.recordBrowse('u1', 'own-post', 'u1')).toBeNull();
    const r = await service.recordBrowse('u1', 'p5', 'other');
    expect(r).toMatchObject({ awarded: true, amount: 5, balance: 105 });
    // 第 6 条不重复发
    const r2 = await service.recordBrowse('u1', 'p6', 'other');
    expect(r2).toMatchObject({ awarded: false, already: true });
  });

  it('发帖：每帖终身一次 + 每日最多 2 条每条 +20，首次发帖额外一次性 +10', async () => {
    const { fake, service } = makeService();
    fake.setPost('post1', { authorId: 'u1' });
    fake.setPost('post2', { authorId: 'u1' });
    fake.setPost('post3', { authorId: 'u1' });
    const p1 = await service.awardPost('u1', 'post1');
    expect(p1.postAward).toMatchObject({ awarded: true, amount: 20, balance: 120 });
    expect(p1.firstPostAward).toMatchObject({ awarded: true, amount: 10, balance: 130 });
    const p2 = await service.awardPost('u1', 'post2');
    expect(p2.postAward).toMatchObject({ awarded: true, amount: 20, balance: 150 });
    expect(p2.firstPostAward).toBeNull();
    const p3 = await service.awardPost('u1', 'post3');
    expect(p3.postAward).toBeNull();
    expect(p3.firstPostAward).toBeNull();
    expect((await service.getSummary('u1')).balance).toBe(150);
  });

  it('同帖重复发奖幂等（编辑 visibility 切换/重复回调不刷分），非审核通过或非本人帖子不发分', async () => {
    const { fake, service } = makeService();
    fake.setPost('post1', { authorId: 'u1' });
    const first = await service.awardPost('u1', 'post1');
    expect(first.postAward).toMatchObject({ awarded: true, amount: 20, balance: 120 });
    // 同帖再次调用（如草稿/私密转公开后重复触发）：幂等不重复发
    const repeat = await service.awardPost('u1', 'post1');
    expect(repeat.postAward).toMatchObject({ awarded: false, already: true, amount: 20, balance: 130 });
    expect(repeat.firstPostAward).toBeNull();
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.POST)).toHaveLength(1);
    expect(fake.state().ledgers.filter((l) => l.idempotencyKey === 'post:u1:post1')).toHaveLength(1);
    expect((await service.getSummary('u1')).balance).toBe(130);

    // 非 APPROVED（下架/待审）、已删除、非本人帖子不发奖
    fake.setPost('pending', { authorId: 'u1', status: 'PENDING' });
    fake.setPost('deleted', { authorId: 'u1', deletedAt: new Date() });
    fake.setPost('other', { authorId: 'u2' });
    expect((await service.awardPost('u1', 'pending')).postAward).toBeNull();
    expect((await service.awardPost('u1', 'deleted')).postAward).toBeNull();
    expect((await service.awardPost('u1', 'other')).postAward).toBeNull();
    expect((await service.awardPost('u1', 'missing')).postAward).toBeNull();
    expect((await service.getSummary('u1')).balance).toBe(130);
  });

  it('并发发帖上限：同日多帖并发仅前 2 条发 POST 奖励，首次发帖仅 1 次', async () => {
    const { fake, service } = makeService();
    for (const id of ['c1', 'c2', 'c3', 'c4']) fake.setPost(id, { authorId: 'u1' });
    const results = await Promise.all([
      service.awardPost('u1', 'c1'),
      service.awardPost('u1', 'c2'),
      service.awardPost('u1', 'c3'),
      service.awardPost('u1', 'c4'),
    ]);
    const postAwarded = results.filter((r) => r.postAward?.awarded);
    expect(postAwarded).toHaveLength(2);
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.POST)).toHaveLength(2);
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.FIRST_POST)).toHaveLength(1);
    expect((await service.getSummary('u1')).balance).toBe(150);
  });

  it('投票每日首次 +2；完善资料头像+性别+生日+介绍齐全一次性 +50', async () => {
    const { fake, service } = makeService();
    const v1 = await service.awardVote('u1', 'post1');
    expect(v1).toMatchObject({ awarded: true, amount: 2, balance: 102 });
    const v2 = await service.awardVote('u1', 'post2');
    expect(v2).toMatchObject({ awarded: false, already: true, amount: 2, balance: 102 });

    fake.setUser('u1', { avatarUrl: '', gender: 'male', birthday: '2000-01-01', introduction: 'hi' });
    expect(await service.maybeAwardProfileComplete('u1')).toBeNull();
    // 性别枚举与生日日期格式校验：非法不入账
    fake.setUser('u1', { avatarUrl: 'a.png', gender: 'unknown', birthday: '2000-01-01', introduction: 'hi' });
    expect(await service.maybeAwardProfileComplete('u1')).toBeNull();
    fake.setUser('u1', { avatarUrl: 'a.png', gender: 'male', birthday: '2000-13-40', introduction: 'hi' });
    expect(await service.maybeAwardProfileComplete('u1')).toBeNull();
    fake.setUser('u1', { avatarUrl: 'a.png', gender: 'male', birthday: '2000-02-30', introduction: 'hi' });
    expect(await service.maybeAwardProfileComplete('u1')).toBeNull();
    fake.setUser('u1', { avatarUrl: 'a.png', gender: 'male', birthday: '2000-01-01', introduction: 'hi' });
    const p = await service.maybeAwardProfileComplete('u1');
    expect(p).toMatchObject({ awarded: true, amount: 50, balance: 152 });
    const again = await service.maybeAwardProfileComplete('u1');
    expect(again).toMatchObject({ awarded: false, already: true, amount: 50, balance: 152 });
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.PROFILE)).toHaveLength(1);
  });

  it('每日上限 100：满上限不再发分并返回提示，超出部分按剩余额度截断', async () => {
    const { fake, service } = makeService();
    await service.ensureAccount('u1');
    // 合成已获 98（EARNING 来源），剩余额度 2
    fake.seedLedger({
      userId: 'u1',
      source: PointSource.POST,
      delta: 98,
      idempotencyKey: 'seed:post:98',
      statDate: shanghaiDateOnly(),
    });
    const share = await service.awardShare('u1');
    expect(share).toMatchObject({ awarded: true, amount: 2, capped: true, balance: 102 });
    expect(share.message).toBe('今日校园豆已达上限');
    const vote = await service.awardVote('u1', 'post1');
    expect(vote).toMatchObject({ awarded: false, amount: 0, capped: true, balance: 102 });
    expect(vote.message).toBe('今日校园豆已达上限');
    const s = await service.getSummary('u1');
    expect(s).toMatchObject({ todayEarned: 100, remaining: 0, capped: true });
    // 签到在满上限后仍记录签到/连续天数，但不发分
    const checkin = await service.checkin('u1');
    expect(checkin).toMatchObject({ checkedIn: true, alreadyCheckedIn: false, awarded: false, amount: 0, capped: true, streakDay: 1 });
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.CHECKIN)).toHaveLength(0);
  });

  it('并发奖励不突破每日上限 100（事务内上限校验 + 账户行锁）', async () => {
    const { fake, service } = makeService();
    await service.ensureAccount('u1');
    fake.seedLedger({
      userId: 'u1',
      source: PointSource.POST,
      delta: 95,
      idempotencyKey: 'seed:95',
      statDate: shanghaiDateOnly(),
    });
    const [a, b] = await Promise.all([
      service.award('u1', { source: PointSource.CHECKIN, amount: 10, idempotencyKey: 'cap:1', dailyCap: true }),
      service.award('u1', { source: PointSource.CHECKIN, amount: 10, idempotencyKey: 'cap:2', dailyCap: true }),
    ]);
    expect(a.amount + b.amount).toBe(5);
    expect([a.capped, b.capped].filter(Boolean)).toHaveLength(2);
    const summary = await service.getSummary('u1');
    expect(summary.todayEarned).toBe(100);
    expect(summary.balance).toBe(105);
  });

  it('任务列表返回每日任务与一次性任务进度', async () => {
    const { service } = makeService();
    await service.checkin('u1');
    await service.awardComment('u1', 'c1', '评论内容够五字');
    const tasks = await service.listTasks('u1');
    expect(tasks.todayEarned).toBe(10);
    expect(tasks.dailyTasks.find((t) => t.code === 'checkin')).toMatchObject({ completed: true, progress: 1 });
    expect(tasks.dailyTasks.find((t) => t.code === 'comment')).toMatchObject({ progress: 1, target: 3, completed: false });
    expect(tasks.oneTimeTasks.find((t) => t.code === 'profile')).toMatchObject({ completed: false });
  });
});

describe('PointsService 双向记账 / 余额不足 / 并发扣减 / 幂等', () => {
  it('transfer 双向记账各一条流水，幂等键重复不重复扣加', async () => {
    const { fake, service } = makeService();
    await service.ensureAccount('a');
    await service.ensureAccount('b');
    const r = await service.transfer({
      fromUid: 'a',
      toUid: 'b',
      amount: 30,
      sourceOut: PointSource.ADMIRE,
      sourceIn: PointSource.ADMIRE_INCOME,
      idempotencyKey: 'admire:p1',
      bizType: 'post',
      bizId: 'p1',
      remark: '赞赏帖子',
    });
    expect(r).toMatchObject({ transferred: true, already: false, amount: 30, fromBalance: 70, toBalance: 130 });
    const outRow = fake.state().ledgers.find((l) => l.idempotencyKey === 'admire:p1:out');
    const inRow = fake.state().ledgers.find((l) => l.idempotencyKey === 'admire:p1:in');
    expect(outRow).toMatchObject({ userId: 'a', delta: -30, source: PointSource.ADMIRE, balanceAfter: 70 });
    expect(inRow).toMatchObject({ userId: 'b', delta: 30, source: PointSource.ADMIRE_INCOME, balanceAfter: 130 });
    const again = await service.transfer({
      fromUid: 'a',
      toUid: 'b',
      amount: 30,
      sourceOut: PointSource.ADMIRE,
      sourceIn: PointSource.ADMIRE_INCOME,
      idempotencyKey: 'admire:p1',
    });
    expect(again).toMatchObject({ transferred: false, already: true, amount: 30, fromBalance: 70, toBalance: 130 });
    expect(fake.state().ledgers.filter((l) => l.idempotencyKey.startsWith('admire:p1'))).toHaveLength(2);
  });

  it('余额不足抛 81001 且不透支；不能给自己转赠（81006）', async () => {
    const { fake, service } = makeService();
    await service.ensureAccount('a');
    await expect(
      service.debit('a', { amount: 101, source: PointSource.PARTY, idempotencyKey: 'debit:1' }),
    ).rejects.toMatchObject({ bizCode: 81001 });
    await expect(
      service.transfer({
        fromUid: 'a',
        toUid: 'a',
        amount: 1,
        sourceOut: PointSource.ADMIRE,
        sourceIn: PointSource.ADMIRE_INCOME,
        idempotencyKey: 'self',
      }),
    ).rejects.toMatchObject({ bizCode: 81006 });
    expect(fake.state().accounts.find((x) => x.userId === 'a')?.balance).toBe(100);
    await expect(
      service.debit('a', { amount: 0, source: PointSource.PARTY, idempotencyKey: 'debit:0' }),
    ).rejects.toMatchObject({ bizCode: 81005 });
  });

  it('并发扣减：余额 100 同时扣两笔 60，仅一笔成功、余额不为负', async () => {
    const { fake, service } = makeService();
    await service.ensureAccount('a');
    const results = await Promise.allSettled([
      service.debit('a', { amount: 60, source: PointSource.PARTY, idempotencyKey: 'concurrent:1' }),
      service.debit('a', { amount: 60, source: PointSource.PARTY, idempotencyKey: 'concurrent:2' }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ bizCode: 81001 });
    const account = fake.state().accounts.find((x) => x.userId === 'a');
    expect(account?.balance).toBe(40);
    expect(account!.balance).toBeGreaterThanOrEqual(0);
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.PARTY)).toHaveLength(1);
  });

  it('并发相同幂等键：只扣一次，另一个返回 already', async () => {
    const { fake, service } = makeService();
    await service.ensureAccount('a');
    const [r1, r2] = await Promise.all([
      service.debit('a', { amount: 30, source: PointSource.PARTY, idempotencyKey: 'same-key' }),
      service.debit('a', { amount: 30, source: PointSource.PARTY, idempotencyKey: 'same-key' }),
    ]);
    expect([r1.deducted, r2.deducted].filter(Boolean)).toHaveLength(1);
    expect([r1.already, r2.already].filter(Boolean)).toHaveLength(1);
    expect(fake.state().accounts.find((x) => x.userId === 'a')?.balance).toBe(70);
    expect(fake.state().ledgers.filter((l) => l.idempotencyKey === 'same-key')).toHaveLength(1);
  });

  it('award 相同幂等键重复调用不重复加分', async () => {
    const { fake, service } = makeService();
    const opts = {
      source: PointSource.ADJUST,
      amount: 20,
      idempotencyKey: 'adjust:1',
      remark: '补偿',
    };
    const r1 = await service.award('u1', opts);
    const r2 = await service.award('u1', opts);
    expect(r1).toMatchObject({ awarded: true, amount: 20, balance: 120 });
    expect(r2).toMatchObject({ awarded: false, already: true, amount: 20, balance: 120 });
    expect(fake.state().ledgers.filter((l) => l.idempotencyKey === 'adjust:1')).toHaveLength(1);
  });
});

describe('PointsService 帖子删/下架扣回', () => {
  it('删帖/下架扣回该帖 POST+FIRST_POST 奖励，重复扣回幂等', async () => {
    const { fake, service } = makeService();
    fake.setPost('post1', { authorId: 'u1' });
    await service.awardPost('u1', 'post1');
    expect((await service.getSummary('u1')).balance).toBe(130);
    const rev = await service.revokePostReward('u1', 'post1');
    expect(rev).toMatchObject({ revoked: true, already: false, amount: 30, balance: 100 });
    const revokeLedger = fake.state().ledgers.find((l) => l.source === PointSource.POST_REVOKE);
    expect(revokeLedger).toMatchObject({ delta: -30, bizId: 'post1', balanceAfter: 100 });
    const again = await service.revokePostReward('u1', 'post1');
    expect(again).toMatchObject({ revoked: false, already: true, amount: 30, balance: 100 });
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.POST_REVOKE)).toHaveLength(1);
  });

  it('余额不足时扣回最多扣到 0，不透支', async () => {
    const { fake, service } = makeService();
    fake.setPost('post1', { authorId: 'u1' });
    await service.awardPost('u1', 'post1'); // +30 → 130
    await service.debit('u1', { amount: 125, source: PointSource.PARTY, idempotencyKey: 'spend:1' }); // 5
    const rev = await service.revokePostReward('u1', 'post1');
    expect(rev).toMatchObject({ revoked: true, amount: 5, balance: 0 });
    expect((await service.getSummary('u1')).balance).toBe(0);
  });

  it('未发过奖励的帖子扣回为空操作', async () => {
    const { fake, service } = makeService();
    await service.ensureAccount('u1');
    const rev = await service.revokePostReward('u1', 'never-rewarded');
    expect(rev).toMatchObject({ revoked: false, already: false, amount: 0, balance: 100 });
    expect(fake.state().ledgers.filter((l) => l.source === PointSource.POST_REVOKE)).toHaveLength(0);
  });
});

describe('PointsService 业务钩子：编辑 visibility 切换', () => {
  function buildConfession(fromVisibility: string, toVisibility: string) {
    const service = Object.create(ConfessionService.prototype) as ConfessionService;
    const subject = service as any;
    const awardPost = jest.fn().mockResolvedValue({ postAward: { awarded: true, amount: 20 }, firstPostAward: null });
    const schedule = jest.fn();
    subject.prisma = {
      post: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'p1',
          authorId: 'u1',
          isAnonymous: false,
          anonName: null,
          publisherScope: 'PLATFORM',
          communityId: 'c1',
          visibility: fromVisibility,
          boardId: null,
          vote: null,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'p1',
          authorId: 'u1',
          communityId: 'c1',
          content: 'hello',
          visibility: toVisibility,
        }),
      },
    };
    subject.moderation = {
      checkText: jest.fn().mockResolvedValue(undefined),
      checkImage: jest.fn().mockResolvedValue(undefined),
      checkVideoStub: jest.fn(),
    };
    subject.publicationPolicy = {
      assertOwnerCanManage: jest.fn().mockResolvedValue(undefined),
      assertCommunityInteractionAllowed: jest.fn().mockResolvedValue(undefined),
    };
    subject.subscriptionNotify = { schedule };
    subject.points = { awardPost };
    subject.toPostVo = (p: Record<string, unknown>) => p;
    subject.logger = { warn: jest.fn() };
    return { service, awardPost };
  }

  it('草稿/私密→公开触发 awardPost，公开→公开或公开→私密不触发', async () => {
    const draft = buildConfession('DRAFT', 'PUBLIC');
    await draft.service.editPost('u1', 'p1', 'openid', { content: 'hello', visibility: 'PUBLIC' } as never);
    expect(draft.awardPost).toHaveBeenCalledTimes(1);
    expect(draft.awardPost).toHaveBeenCalledWith('u1', 'p1');

    const pub = buildConfession('PUBLIC', 'PUBLIC');
    await pub.service.editPost('u1', 'p1', 'openid', { content: 'hello', visibility: 'PUBLIC' } as never);
    expect(pub.awardPost).not.toHaveBeenCalled();

    const back = buildConfession('PUBLIC', 'PRIVATE');
    await back.service.editPost('u1', 'p1', 'openid', { content: 'hello', visibility: 'PRIVATE' } as never);
    expect(back.awardPost).not.toHaveBeenCalled();
  });
});
