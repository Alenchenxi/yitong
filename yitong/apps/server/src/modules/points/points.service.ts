import { HttpStatus, Injectable } from '@nestjs/common';
import { PointSource, PostStatus, Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import {
  POINTS_DAILY_CAP,
  POINTS_EARNING_SOURCES,
  POINTS_ERR,
  POINTS_INITIAL_BALANCE,
  POINTS_REWARD,
  POINTS_TASK_MESSAGES,
  addDays,
  formatDateOnly,
  parseDateOnly,
  parseMonthRange,
  shanghaiDateOnly,
} from './points.constants';

// 人品积分体系（P1 后端底座）
// - 账户 1:1，新用户/存量用户初始 100；balance 非负（条件 updateMany + DB CHECK 兜底），不透支
// - 流水双向记账（收入正 / 支出负），idempotencyKey 唯一保证任务幂等；
//   与 PaymentOrder / PostReward 人民币体系完全隔离
// - 每日上限 100（北京时间自然日 0 点重置）：按 POINTS_EARNING_SOURCES 聚合当日正流水；
//   超上限仍可做任务但不再发分，返回 message「今日人品已达上限」
// - 签到：每日 +5；连续每满 7 天当天额外 +15；连续每满 30 天送 1 张补签卡（补签不发奖励）
//   连续天数以 PointAccount.checkinStreak/lastCheckinDate 持久化推导（支持 >61 天长连续），
//   PointCheckin 扫描仅作存量兼容回退
// - 每日任务：评论（≥5 字未删）最多 3 条每条 +5；分享首次 +5；浏览 5 条不同帖子 +5；
//   发帖（审核通过）最多 2 条每条 +20；投票 1 次 +2
// - 一次性任务：完善个人资料 +50；首次发帖 +10
// - 风控：发帖奖励关联 bizType='post'/bizId=postId，帖子被删/下架时 revokePostReward 扣回
export interface PointAwardOptions {
  source: PointSource;
  amount: number;
  idempotencyKey: string;
  bizType?: string;
  bizId?: string;
  remark?: string;
  dailyCap?: boolean; // 是否计入每日 100 上限（任务获取 true，初始/赞赏/攒局 false）
  statDate?: Date;
}

export interface PointAwardResult {
  awarded: boolean;
  already: boolean;
  amount: number; // 实际发放（已上限时为 0，部分截断时为剩余额度）
  capped: boolean;
  message?: string;
  balance: number;
}

export interface PointDebitOptions {
  amount: number;
  source: PointSource;
  idempotencyKey: string;
  bizType?: string;
  bizId?: string;
  remark?: string;
}

export interface PointDebitResult {
  deducted: boolean;
  already: boolean;
  amount: number; // 正数表示实际扣减
  balance: number;
}

export interface PointTransferOptions {
  fromUid: string;
  toUid: string;
  amount: number;
  sourceOut: PointSource;
  sourceIn: PointSource;
  idempotencyKey: string;
  bizType?: string;
  bizId?: string;
  remark?: string;
}

export interface PointTransferResult {
  transferred: boolean;
  already: boolean;
  amount: number;
  fromBalance: number;
  toBalance: number;
}

export interface CheckinResult {
  checkedIn: true;
  alreadyCheckedIn: boolean;
  awarded: boolean;
  amount: number;
  baseAmount: number;
  bonusAmount: number;
  capped: boolean;
  message?: string;
  balance: number;
  streakDay: number;
  makeupCardAwarded: boolean;
  makeupCards: number;
}

export interface MakeupResult {
  date: string;
  reward: 0;
  balance: number;
  makeupCards: number;
  checkinStreak: number;
}

export interface PointLedgerVo {
  id: string;
  source: PointSource;
  delta: number;
  balanceAfter: number;
  bizType: string | null;
  bizId: string | null;
  remark: string | null;
  createdAt: string;
}

export interface PointLedgerPage {
  list: PointLedgerVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PointsSummary {
  balance: number;
  makeupCards: number;
  checkinStreak: number;
  todayCheckedIn: boolean;
  todayEarned: number;
  dailyCap: number;
  remaining: number;
  capped: boolean;
}

export interface CheckinCalendar {
  month: string;
  days: Array<{
    date: string;
    checkedIn: boolean;
    isMakeup: boolean;
    reward: number;
    isToday: boolean;
  }>;
  checkedDays: number;
  todayCheckedIn: boolean;
  checkinStreak: number;
  makeupCards: number;
}

export interface PointsTaskVo {
  code: string;
  title: string;
  reward: number;
  progress: number;
  target: number;
  completed: boolean;
}

export interface PointsTasksResult {
  dailyCap: number;
  todayEarned: number;
  remaining: number;
  capped: boolean;
  dailyTasks: PointsTaskVo[];
  oneTimeTasks: PointsTaskVo[];
}

interface TxClient {
  // 行级锁：事务内串行化同一用户的积分账户操作（签到连续天数/每日上限/余额并发）
  $queryRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  pointAccount: {
    findUnique: (args: Prisma.PointAccountFindUniqueArgs) => Promise<{ balance: number; makeupCards: number; checkinStreak: number } | null>;
    create: (args: Prisma.PointAccountCreateArgs) => Promise<{ id: string; userId: string; balance: number; makeupCards: number; checkinStreak: number; lastCheckinDate: Date | null }>;
    update: (args: Prisma.PointAccountUpdateArgs) => Promise<{ balance: number; makeupCards: number }>;
    updateMany: (args: Prisma.PointAccountUpdateManyArgs) => Promise<{ count: number }>;
  };
  pointLedger: {
    findUnique: (args: Prisma.PointLedgerFindUniqueArgs) => Promise<{ id: string; delta: number; balanceAfter: number } | null>;
    create: (args: Prisma.PointLedgerCreateArgs) => Promise<{ id: string }>;
    count: (args: Prisma.PointLedgerCountArgs) => Promise<number>;
    aggregate: (args: Prisma.PointLedgerAggregateArgs) => Promise<{ _sum: { delta: number | null } }>;
  };
  pointCheckin: {
    findUnique: (args: Prisma.PointCheckinFindUniqueArgs) => Promise<{ id: string; reward: number; streakDay: number; isMakeup: boolean } | null>;
    create: (args: Prisma.PointCheckinCreateArgs) => Promise<{ id: string }>;
    update: (args: Prisma.PointCheckinUpdateArgs) => Promise<unknown>;
    findMany: (args: Prisma.PointCheckinFindManyArgs) => Promise<Array<{ checkinDate: Date }>>;
  };
}

@Injectable()
export class PointsService {
  constructor(private readonly prisma: PrismaService) {}

  // ===== 账户与基础查询 =====

  /** 确保账户存在（新用户初始 100 + INITIAL 流水；并发安全） */
  async ensureAccount(uid: string): Promise<{
    id: string;
    userId: string;
    balance: number;
    makeupCards: number;
    checkinStreak: number;
    lastCheckinDate: Date | null;
  }> {
    const existing = await this.prisma.pointAccount.findUnique({ where: { userId: uid } });
    if (existing) return existing;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const account = await tx.pointAccount.create({
          data: { userId: uid, balance: POINTS_INITIAL_BALANCE },
        });
        await tx.pointLedger.create({
          data: {
            userId: uid,
            source: PointSource.INITIAL,
            delta: POINTS_INITIAL_BALANCE,
            balanceAfter: POINTS_INITIAL_BALANCE,
            idempotencyKey: `init:${uid}`,
            statDate: shanghaiDateOnly(),
            remark: '新用户初始人品',
          },
        });
        return account;
      });
    } catch (e) {
      if (this.isUniqueError(e)) {
        const again = await this.prisma.pointAccount.findUnique({ where: { userId: uid } });
        if (again) return again;
      }
      throw e;
    }
  }

  async getAccount(uid: string) {
    return this.ensureAccount(uid);
  }

  async getSummary(uid: string): Promise<PointsSummary> {
    const account = await this.ensureAccount(uid);
    const today = shanghaiDateOnly();
    const earned = await this.earnedOn(uid, today);
    const todayCheckin = await this.prisma.pointCheckin.findUnique({
      where: { userId_checkinDate: { userId: uid, checkinDate: today } },
      select: { id: true, reward: true, streakDay: true },
    });
    return {
      balance: account.balance,
      makeupCards: account.makeupCards,
      checkinStreak: this.effectiveStreak(account, today),
      todayCheckedIn: !!todayCheckin,
      todayEarned: earned,
      dailyCap: POINTS_DAILY_CAP,
      remaining: Math.max(0, POINTS_DAILY_CAP - earned),
      capped: earned >= POINTS_DAILY_CAP,
    };
  }

  async listLedger(uid: string, cursor?: string, limit = 20): Promise<PointLedgerPage> {
    const clamped = Math.min(Math.max(Math.trunc(limit) || 20, 1), 50);
    const decoded = cursor ? this.decodeCursor(cursor) : null;
    const where: Prisma.PointLedgerWhereInput = {
      userId: uid,
      ...(decoded
        ? {
            OR: [
              { createdAt: { lt: decoded.createdAt } },
              { createdAt: { equals: decoded.createdAt }, id: { lt: decoded.id } },
            ],
          }
        : {}),
    };
    const rows = await this.prisma.pointLedger.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: clamped + 1,
    });
    const hasMore = rows.length > clamped;
    const slice = hasMore ? rows.slice(0, clamped) : rows;
    const last = slice[slice.length - 1];
    return {
      list: slice.map((r) => ({
        id: r.id,
        source: r.source,
        delta: r.delta,
        balanceAfter: r.balanceAfter,
        bizType: r.bizType,
        bizId: r.bizId,
        remark: r.remark,
        createdAt: r.createdAt.toISOString(),
      })),
      nextCursor: hasMore && last ? this.encodeCursor(last.createdAt, last.id) : null,
      hasMore,
    };
  }

  // ===== 签到与补签 =====

  async checkin(uid: string): Promise<CheckinResult> {
    await this.ensureAccount(uid);
    const today = shanghaiDateOnly();
    const dateStr = formatDateOnly(today);
    const existing = await this.prisma.pointCheckin.findUnique({
      where: { userId_checkinDate: { userId: uid, checkinDate: today } },
      select: { id: true, reward: true, streakDay: true, isMakeup: true },
    });
    if (existing) {
      const account = await this.prisma.pointAccount.findUnique({ where: { userId: uid } });
      return {
        checkedIn: true,
        alreadyCheckedIn: true,
        awarded: false,
        amount: existing.reward,
        baseAmount: 0,
        bonusAmount: 0,
        capped: false,
        balance: account?.balance ?? 0,
        streakDay: existing.streakDay,
        makeupCardAwarded: false,
        makeupCards: account?.makeupCards ?? 0,
      };
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const txc = tx as unknown as TxClient;
        await this.lockAccount(txc, uid);
        // 事务内二次检查当日签到（并发双击：锁内命中直接幂等返回）
        const dup = await tx.pointCheckin.findUnique({
          where: { userId_checkinDate: { userId: uid, checkinDate: today } },
          select: { id: true, reward: true, streakDay: true, isMakeup: true },
        });
        const current = await tx.pointAccount.findUnique({
          where: { userId: uid },
          select: { balance: true, makeupCards: true, checkinStreak: true, lastCheckinDate: true },
        });
        if (dup) {
          return {
            checkedIn: true as const,
            alreadyCheckedIn: true,
            awarded: false,
            amount: dup.reward,
            baseAmount: 0,
            bonusAmount: 0,
            capped: false,
            balance: current?.balance ?? 0,
            streakDay: dup.streakDay,
            makeupCardAwarded: false,
            makeupCards: current?.makeupCards ?? 0,
          };
        }
        // 连续签到天数：以 PointAccount.checkinStreak/lastCheckinDate 持久化推导（支持 >61 天）
        const streak = await this.deriveCheckinStreak(txc, uid, today, {
          checkinStreak: current?.checkinStreak ?? 0,
          lastCheckinDate: current?.lastCheckinDate ?? null,
        });
        const created = await tx.pointCheckin.create({
          data: { userId: uid, checkinDate: today, streakDay: streak, reward: 0, isMakeup: false },
        });
        const bonusRequested =
          streak > 0 && streak % POINTS_REWARD.CHECKIN_STREAK_BONUS_EVERY === 0
            ? POINTS_REWARD.CHECKIN_STREAK_BONUS
            : 0;
        const cardAwarded =
          streak > 0 && streak % POINTS_REWARD.CHECKIN_MAKEUP_CARD_EVERY === 0;

        const baseRes = await this.applyAward(tx as unknown as TxClient, uid, {
          source: PointSource.CHECKIN,
          amount: POINTS_REWARD.CHECKIN_BASE,
          idempotencyKey: `checkin:${uid}:${dateStr}`,
          bizType: 'checkin',
          bizId: dateStr,
          remark: '每日签到',
          dailyCap: true,
          statDate: today,
        });
        const bonusRes =
          bonusRequested > 0
            ? await this.applyAward(tx as unknown as TxClient, uid, {
                source: PointSource.CHECKIN_STREAK_BONUS,
                amount: bonusRequested,
                idempotencyKey: `checkin_bonus:${uid}:${dateStr}`,
                bizType: 'checkin',
                bizId: dateStr,
                remark: `连续签到第 ${streak} 天奖励`,
                dailyCap: true,
                statDate: today,
              })
            : null;

        const total = baseRes.amount + (bonusRes?.amount ?? 0);
        const capped = baseRes.capped || !!bonusRes?.capped;
        const updated = await tx.pointAccount.update({
          where: { userId: uid },
          data: {
            checkinStreak: streak,
            lastCheckinDate: today,
            ...(cardAwarded ? { makeupCards: { increment: 1 } } : {}),
          },
          select: { balance: true, makeupCards: true },
        });
        await tx.pointCheckin.update({
          where: { id: created.id },
          data: { streakDay: streak, reward: total },
        });
        return {
          checkedIn: true as const,
          alreadyCheckedIn: false,
          awarded: total > 0,
          amount: total,
          baseAmount: baseRes.amount,
          bonusAmount: bonusRes?.amount ?? 0,
          capped,
          ...(capped ? { message: POINTS_TASK_MESSAGES.DAILY_CAP_REACHED } : {}),
          balance: updated.balance,
          streakDay: streak,
          makeupCardAwarded: cardAwarded,
          makeupCards: updated.makeupCards,
        };
      });
    } catch (e) {
      // 并发双击：唯一约束命中 → 按已签到幂等返回
      if (this.isUniqueError(e)) {
        const again = await this.prisma.pointCheckin.findUnique({
          where: { userId_checkinDate: { userId: uid, checkinDate: today } },
          select: { reward: true, streakDay: true },
        });
        const account = await this.prisma.pointAccount.findUnique({ where: { userId: uid } });
        return {
          checkedIn: true,
          alreadyCheckedIn: true,
          awarded: false,
          amount: again?.reward ?? 0,
          baseAmount: 0,
          bonusAmount: 0,
          capped: false,
          balance: account?.balance ?? 0,
          streakDay: again?.streakDay ?? 0,
          makeupCardAwarded: false,
          makeupCards: account?.makeupCards ?? 0,
        };
      }
      throw e;
    }
  }

  async makeupCheckin(uid: string, dateStr: string): Promise<MakeupResult> {
    const target = parseDateOnly(dateStr);
    if (!target) throw new BizException(...POINTS_ERR.MAKEUP_DATE_INVALID);
    const today = shanghaiDateOnly();
    if (target.getTime() >= today.getTime()) {
      throw new BizException(...POINTS_ERR.MAKEUP_DATE_INVALID, HttpStatus.BAD_REQUEST);
    }
    if (target.getTime() < addDays(today, -30).getTime()) {
      throw new BizException(81002, '仅支持补签近 30 天内的日期', HttpStatus.BAD_REQUEST);
    }
    await this.ensureAccount(uid);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const txc = tx as unknown as TxClient;
        await this.lockAccount(txc, uid);
        const existed = await tx.pointCheckin.findUnique({
          where: { userId_checkinDate: { userId: uid, checkinDate: target } },
          select: { id: true, reward: true, streakDay: true, isMakeup: true },
        });
        if (existed) throw new BizException(...POINTS_ERR.MAKEUP_ALREADY_CHECKED);
        // 补签卡原子条件扣减（makeupCards > 0 才扣）：并发不扣成负数
        const dec = await tx.pointAccount.updateMany({
          where: { userId: uid, makeupCards: { gt: 0 } },
          data: { makeupCards: { decrement: 1 } },
        });
        if (dec.count !== 1) {
          throw new BizException(...POINTS_ERR.MAKEUP_CARD_INSUFFICIENT);
        }
        // 补签只补日期、不发奖励（reward 0），也不写积分流水
        await tx.pointCheckin.create({
          data: { userId: uid, checkinDate: target, streakDay: 0, reward: 0, isMakeup: true },
        });
        // 补签会改变历史连续性：按 PointCheckin 记录重算连续天数（不发补签奖励）
        const { streak, lastCheckinDate } = await this.computeStreak(txc, uid, today);
        await tx.pointAccount.update({
          where: { userId: uid },
          data: { checkinStreak: streak, ...(lastCheckinDate ? { lastCheckinDate } : {}) },
        });
        const updated = await tx.pointAccount.findUnique({
          where: { userId: uid },
          select: { balance: true, makeupCards: true, checkinStreak: true },
        });
        return {
          date: dateStr,
          reward: 0 as const,
          balance: updated?.balance ?? 0,
          makeupCards: updated?.makeupCards ?? 0,
          checkinStreak: updated?.checkinStreak ?? streak,
        };
      });
    } catch (e) {
      if (this.isUniqueError(e)) throw new BizException(...POINTS_ERR.MAKEUP_ALREADY_CHECKED);
      throw e;
    }
  }

  async getCheckinCalendar(uid: string, month?: string): Promise<CheckinCalendar> {
    const today = shanghaiDateOnly();
    const monthStr = month ?? `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
    const range = parseMonthRange(monthStr);
    if (!range) throw new BizException(...POINTS_ERR.MONTH_INVALID);
    const account = await this.ensureAccount(uid);
    const rows = await this.prisma.pointCheckin.findMany({
      where: {
        userId: uid,
        checkinDate: { gte: range.start, lt: range.end },
      },
      select: { checkinDate: true, isMakeup: true, reward: true },
    });
    const byDate = new Map(rows.map((r) => [formatDateOnly(r.checkinDate), r]));
    const todayStr = formatDateOnly(today);
    const days = Array.from({ length: range.days }, (_, i) => {
      const dateStr = formatDateOnly(new Date(range.start.getTime() + i * 86400000));
      const row = byDate.get(dateStr);
      return {
        date: dateStr,
        checkedIn: !!row,
        isMakeup: !!row?.isMakeup,
        reward: row?.reward ?? 0,
        isToday: dateStr === todayStr,
      };
    });
    const todayRow = await this.prisma.pointCheckin.findUnique({
      where: { userId_checkinDate: { userId: uid, checkinDate: today } },
      select: { id: true },
    });
    return {
      month: monthStr,
      days,
      checkedDays: rows.length,
      todayCheckedIn: !!todayRow,
      checkinStreak: this.effectiveStreak(account, today),
      makeupCards: account.makeupCards,
    };
  }

  // ===== 任务列表 =====

  async listTasks(uid: string): Promise<PointsTasksResult> {
    await this.ensureAccount(uid);
    const today = shanghaiDateOnly();
    const dateStr = formatDateOnly(today);
    const [earned, commentCount, postCount, browseCount, shareLedger, voteLedger, todayCheckin, profileLedger, firstPostLedger] =
      await Promise.all([
        this.earnedOn(uid, today),
        this.prisma.pointLedger.count({ where: { userId: uid, source: PointSource.COMMENT, statDate: today } }),
        this.prisma.pointLedger.count({ where: { userId: uid, source: PointSource.POST, statDate: today } }),
        this.prisma.pointPostView.count({ where: { userId: uid, statDate: today } }),
        this.prisma.pointLedger.findUnique({ where: { idempotencyKey: `share:${uid}:${dateStr}` }, select: { id: true } }),
        this.prisma.pointLedger.findUnique({ where: { idempotencyKey: `vote:${uid}:${dateStr}` }, select: { id: true } }),
        this.prisma.pointCheckin.findUnique({
          where: { userId_checkinDate: { userId: uid, checkinDate: today } },
          select: { id: true },
        }),
        this.prisma.pointLedger.findUnique({ where: { idempotencyKey: `profile:${uid}` }, select: { id: true } }),
        this.prisma.pointLedger.findUnique({ where: { idempotencyKey: `first_post:${uid}` }, select: { id: true } }),
      ]);
    const capped = earned >= POINTS_DAILY_CAP;
    const dailyTasks: PointsTaskVo[] = [
      {
        code: 'checkin',
        title: '每日签到',
        reward: POINTS_REWARD.CHECKIN_BASE,
        progress: todayCheckin ? 1 : 0,
        target: 1,
        completed: !!todayCheckin,
      },
      {
        code: 'comment',
        title: `评论帖子（≥${POINTS_REWARD.COMMENT_MIN_LENGTH}字）`,
        reward: POINTS_REWARD.COMMENT,
        progress: Math.min(commentCount, POINTS_REWARD.COMMENT_DAILY_MAX),
        target: POINTS_REWARD.COMMENT_DAILY_MAX,
        completed: commentCount >= POINTS_REWARD.COMMENT_DAILY_MAX,
      },
      {
        code: 'share',
        title: '分享帖子或小程序',
        reward: POINTS_REWARD.SHARE,
        progress: shareLedger ? 1 : 0,
        target: 1,
        completed: !!shareLedger,
      },
      {
        code: 'browse',
        title: `浏览${POINTS_REWARD.BROWSE_POSTS_REQUIRED}条帖子`,
        reward: POINTS_REWARD.BROWSE,
        progress: Math.min(browseCount, POINTS_REWARD.BROWSE_POSTS_REQUIRED),
        target: POINTS_REWARD.BROWSE_POSTS_REQUIRED,
        completed: browseCount >= POINTS_REWARD.BROWSE_POSTS_REQUIRED,
      },
      {
        code: 'post',
        title: '发布帖子（审核通过）',
        reward: POINTS_REWARD.POST,
        progress: Math.min(postCount, POINTS_REWARD.POST_DAILY_MAX),
        target: POINTS_REWARD.POST_DAILY_MAX,
        completed: postCount >= POINTS_REWARD.POST_DAILY_MAX,
      },
      {
        code: 'vote',
        title: '参与帖子投票',
        reward: POINTS_REWARD.VOTE,
        progress: voteLedger ? 1 : 0,
        target: 1,
        completed: !!voteLedger,
      },
    ];
    const oneTimeTasks: PointsTaskVo[] = [
      {
        code: 'profile',
        title: '完善个人资料',
        reward: POINTS_REWARD.PROFILE,
        progress: profileLedger ? 1 : 0,
        target: 1,
        completed: !!profileLedger,
      },
      {
        code: 'first_post',
        title: '首次发帖',
        reward: POINTS_REWARD.FIRST_POST,
        progress: firstPostLedger ? 1 : 0,
        target: 1,
        completed: !!firstPostLedger,
      },
    ];
    return {
      dailyCap: POINTS_DAILY_CAP,
      todayEarned: earned,
      remaining: Math.max(0, POINTS_DAILY_CAP - earned),
      capped,
      dailyTasks,
      oneTimeTasks,
    };
  }

  // ===== 通用收入 / 支出 / 双向转账（P7 赞赏、P10 攒局复用） =====

  async award(uid: string, opts: PointAwardOptions): Promise<PointAwardResult> {
    this.assertAmount(opts.amount);
    await this.ensureAccount(uid);
    try {
      return await this.prisma.$transaction((tx) =>
        this.applyAward(tx as unknown as TxClient, uid, opts),
      );
    } catch (e) {
      if (this.isUniqueError(e)) return this.existingAwardResult(uid, opts.idempotencyKey);
      throw e;
    }
  }

  async credit(uid: string, opts: PointAwardOptions): Promise<PointAwardResult> {
    return this.award(uid, opts);
  }

  async debit(uid: string, opts: PointDebitOptions): Promise<PointDebitResult> {
    this.assertAmount(opts.amount);
    await this.ensureAccount(uid);
    try {
      return await this.prisma.$transaction((tx) =>
        this.applyDebit(tx as unknown as TxClient, uid, opts),
      );
    } catch (e) {
      if (this.isUniqueError(e)) return this.existingDebitResult(uid, opts.idempotencyKey);
      throw e;
    }
  }

  /** 双向记账转赠（赞赏/攒局等）：同一事务内支出方 -amount、收入方 +amount，各写一条流水 */
  async transfer(opts: PointTransferOptions): Promise<PointTransferResult> {
    this.assertAmount(opts.amount);
    if (opts.fromUid === opts.toUid) {
      throw new BizException(...POINTS_ERR.TRANSFER_SELF);
    }
    await Promise.all([this.ensureAccount(opts.fromUid), this.ensureAccount(opts.toUid)]);
    const outKey = `${opts.idempotencyKey}:out`;
    const inKey = `${opts.idempotencyKey}:in`;
    const statDate = shanghaiDateOnly();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const txc = tx as unknown as TxClient;
        // 双方账户按 uid 排序加锁，避免并发转账死锁
        for (const lockUid of [opts.fromUid, opts.toUid].sort()) {
          await this.lockAccount(txc, lockUid);
        }
        const existedOut = await tx.pointLedger.findUnique({ where: { idempotencyKey: outKey } });
        if (existedOut) {
          const existedIn = await tx.pointLedger.findUnique({ where: { idempotencyKey: inKey } });
          return {
            transferred: false,
            already: true,
            amount: Math.abs(existedOut.delta),
            fromBalance: existedOut.balanceAfter,
            toBalance: existedIn?.balanceAfter ?? (await this.getBalance(opts.toUid)),
          };
        }
        const res = await tx.pointAccount.updateMany({
          where: { userId: opts.fromUid, balance: { gte: opts.amount } },
          data: { balance: { decrement: opts.amount } },
        });
        if (res.count !== 1) throw new BizException(...POINTS_ERR.INSUFFICIENT);
        const fromAccount = await tx.pointAccount.findUnique({
          where: { userId: opts.fromUid },
          select: { balance: true },
        });
        const fromBalance = fromAccount?.balance ?? 0;
        await tx.pointLedger.create({
          data: {
            userId: opts.fromUid,
            source: opts.sourceOut,
            delta: -opts.amount,
            balanceAfter: fromBalance,
            idempotencyKey: outKey,
            statDate,
            bizType: opts.bizType,
            bizId: opts.bizId,
            remark: opts.remark ?? '人品转赠支出',
          },
        });
        const toAccount = await tx.pointAccount.update({
          where: { userId: opts.toUid },
          data: { balance: { increment: opts.amount } },
          select: { balance: true },
        });
        await tx.pointLedger.create({
          data: {
            userId: opts.toUid,
            source: opts.sourceIn,
            delta: opts.amount,
            balanceAfter: toAccount.balance,
            idempotencyKey: inKey,
            statDate,
            bizType: opts.bizType,
            bizId: opts.bizId,
            remark: opts.remark ?? '人品转赠收入',
          },
        });
        return {
          transferred: true,
          already: false,
          amount: opts.amount,
          fromBalance,
          toBalance: toAccount.balance,
        };
      });
    } catch (e) {
      if (this.isUniqueError(e)) {
        const existedOut = await this.prisma.pointLedger.findUnique({ where: { idempotencyKey: outKey } });
        const existedIn = await this.prisma.pointLedger.findUnique({ where: { idempotencyKey: inKey } });
        if (existedOut) {
          return {
            transferred: false,
            already: true,
            amount: Math.abs(existedOut.delta),
            fromBalance: existedOut.balanceAfter,
            toBalance: existedIn?.balanceAfter ?? (await this.getBalance(opts.toUid)),
          };
        }
      }
      throw e;
    }
  }

  // ===== 任务发放（业务模块钩子 / 接口触发） =====

  /** 评论奖励：内容 trim 后 ≥5 字；每日最多 3 条每条 +5（幂等键 comment:uid:date:seq） */
  async awardComment(uid: string, commentId: string, content: string): Promise<PointAwardResult | null> {
    if (content.trim().length < POINTS_REWARD.COMMENT_MIN_LENGTH) return null;
    await this.ensureAccount(uid);
    const today = shanghaiDateOnly();
    const dateStr = formatDateOnly(today);
    const count = await this.prisma.pointLedger.count({
      where: { userId: uid, source: PointSource.COMMENT, statDate: today },
    });
    if (count >= POINTS_REWARD.COMMENT_DAILY_MAX) return null;
    return this.award(uid, {
      source: PointSource.COMMENT,
      amount: POINTS_REWARD.COMMENT,
      idempotencyKey: `comment:${uid}:${dateStr}:${count + 1}`,
      bizType: 'comment',
      bizId: commentId,
      remark: '评论奖励',
      dailyCap: true,
    });
  }

  /** 分享奖励：帖子/小程序每日首次 +5（幂等键 share:uid:date） */
  async awardShare(uid: string, kind: 'post' | 'miniprogram' = 'post', postId?: string): Promise<PointAwardResult> {
    const today = shanghaiDateOnly();
    const dateStr = formatDateOnly(today);
    return this.award(uid, {
      source: PointSource.SHARE,
      amount: POINTS_REWARD.SHARE,
      idempotencyKey: `share:${uid}:${dateStr}`,
      bizType: 'share',
      bizId: postId ?? kind,
      remark: kind === 'miniprogram' ? '分享小程序奖励' : '分享帖子奖励',
      dailyCap: true,
    });
  }

  /** 浏览埋点：同帖同日去重；当日浏览量达 5 条不同帖子时 +5（幂等键 browse:uid:date） */
  async recordBrowse(uid: string, postId: string, authorId?: string): Promise<PointAwardResult | null> {
    if (!postId || authorId === uid) return null;
    await this.ensureAccount(uid);
    const today = shanghaiDateOnly();
    const dateStr = formatDateOnly(today);
    try {
      await this.prisma.pointPostView.create({
        data: { userId: uid, postId, statDate: today },
      });
    } catch (e) {
      if (this.isUniqueError(e)) {
        // 同帖同日重复浏览：不计数，但仍允许继续检查是否已达标（已达标则幂等返回）
      } else {
        throw e;
      }
    }
    const count = await this.prisma.pointPostView.count({
      where: { userId: uid, statDate: today },
    });
    if (count < POINTS_REWARD.BROWSE_POSTS_REQUIRED) return null;
    return this.award(uid, {
      source: PointSource.BROWSE,
      amount: POINTS_REWARD.BROWSE,
      idempotencyKey: `browse:${uid}:${dateStr}`,
      remark: `浏览${POINTS_REWARD.BROWSE_POSTS_REQUIRED}条帖子奖励`,
      dailyCap: true,
    });
  }

  /**
   * 发帖（审核通过）奖励：每帖终身一次 +20（幂等键 post:uid:postId，防重复发奖刷分），
   * 每日最多 2 条（按当日 source=POST 流水数 < 2 判断）；首次发帖一次性 +10；
   * 仅本人且 status=APPROVED 未删除的帖子才发奖；流水 bizType='post'/bizId=postId 供删帖/下架扣回。
   */
  async awardPost(
    uid: string,
    postId: string,
  ): Promise<{ postAward: PointAwardResult | null; firstPostAward: PointAwardResult | null }> {
    await this.ensureAccount(uid);
    // 风控：校验帖子归属与审核状态，草稿/私密/已删/已下架/非本人帖子不发分
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { authorId: true, status: true, deletedAt: true },
    });
    if (!post || post.authorId !== uid || post.status !== PostStatus.APPROVED || post.deletedAt) {
      return { postAward: null, firstPostAward: null };
    }
    const today = shanghaiDateOnly();
    const postKey = `post:${uid}:${postId}`;
    let postAward: PointAwardResult | null = null;
    try {
      postAward = await this.prisma.$transaction(async (tx) => {
        const txc = tx as unknown as TxClient;
        await this.lockAccount(txc, uid);
        // 每帖终身只发一次：重复调用（如编辑 visibility 切换）幂等返回
        const existed = await tx.pointLedger.findUnique({
          where: { idempotencyKey: postKey },
          select: { id: true, delta: true, balanceAfter: true },
        });
        if (existed) {
          const current = await tx.pointAccount.findUnique({
            where: { userId: uid },
            select: { balance: true },
          });
          return {
            awarded: false,
            already: true,
            amount: existed.delta,
            capped: false,
            balance: current?.balance ?? existed.balanceAfter,
          };
        }
        // 每日最多 2 条上限：锁内按当日 POST 流水数判断（并发安全）
        const count = await tx.pointLedger.count({
          where: { userId: uid, source: PointSource.POST, statDate: today },
        });
        if (count >= POINTS_REWARD.POST_DAILY_MAX) return null;
        return this.applyAward(txc, uid, {
          source: PointSource.POST,
          amount: POINTS_REWARD.POST,
          idempotencyKey: postKey,
          bizType: 'post',
          bizId: postId,
          remark: '发帖奖励',
          dailyCap: true,
          statDate: today,
        });
      });
    } catch (e) {
      if (this.isUniqueError(e)) {
        const existing = await this.prisma.pointLedger.findUnique({
          where: { idempotencyKey: postKey },
        });
        postAward = existing
          ? {
              awarded: false,
              already: true,
              amount: existing.delta,
              capped: false,
              balance: existing.balanceAfter,
            }
          : null;
      } else {
        throw e;
      }
    }
    let firstPostAward: PointAwardResult | null = null;
    const firstExisted = await this.prisma.pointLedger.findUnique({
      where: { idempotencyKey: `first_post:${uid}` },
      select: { id: true },
    });
    if (!firstExisted) {
      firstPostAward = await this.award(uid, {
        source: PointSource.FIRST_POST,
        amount: POINTS_REWARD.FIRST_POST,
        idempotencyKey: `first_post:${uid}`,
        bizType: 'post',
        bizId: postId,
        remark: '首次发帖奖励',
        dailyCap: true,
      });
    }
    return { postAward, firstPostAward };
  }

  /** 投票奖励：每日首次投票 +2（幂等键 vote:uid:date） */
  async awardVote(uid: string, postId: string): Promise<PointAwardResult> {
    const dateStr = formatDateOnly(shanghaiDateOnly());
    return this.award(uid, {
      source: PointSource.VOTE,
      amount: POINTS_REWARD.VOTE,
      idempotencyKey: `vote:${uid}:${dateStr}`,
      bizType: 'post',
      bizId: postId,
      remark: '投票奖励',
      dailyCap: true,
    });
  }

  /** 完善个人资料（一次性 +50）：头像 + 性别（male/female/other）+ 生日（合法 YYYY-MM-DD）+ 个人介绍均非空视为完善 */
  async maybeAwardProfileComplete(uid: string): Promise<PointAwardResult | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { avatarUrl: true, gender: true, birthday: true, introduction: true },
    });
    if (!user) return null;
    const gender = user.gender?.trim() ?? '';
    const genderOk = gender === 'male' || gender === 'female' || gender === 'other';
    const birthday = user.birthday?.trim() ?? '';
    const birthdayOk = !!birthday && parseDateOnly(birthday) !== null;
    const complete = !!(
      user.avatarUrl &&
      user.avatarUrl.trim() &&
      genderOk &&
      birthdayOk &&
      user.introduction &&
      user.introduction.trim()
    );
    if (!complete) return null;
    return this.award(uid, {
      source: PointSource.PROFILE,
      amount: POINTS_REWARD.PROFILE,
      idempotencyKey: `profile:${uid}`,
      bizType: 'user',
      bizId: uid,
      remark: '完善个人资料奖励',
      dailyCap: true,
    });
  }

  /**
   * 帖子被删/下架扣回：扣回该帖已发放的 POST（+20）与 FIRST_POST（+10）奖励；
   * 余额不足时最多扣到 0（不透支）；幂等键 post_revoke:uid:postId 防重复扣回。
   */
  async revokePostReward(
    uid: string,
    postId: string,
  ): Promise<{ revoked: boolean; already: boolean; amount: number; balance: number }> {
    const key = `post_revoke:${uid}:${postId}`;
    const existed = await this.prisma.pointLedger.findUnique({
      where: { idempotencyKey: key },
      select: { id: true, delta: true, balanceAfter: true },
    });
    if (existed) {
      return { revoked: false, already: true, amount: Math.abs(existed.delta), balance: existed.balanceAfter };
    }
    const awarded = await this.prisma.pointLedger.findMany({
      where: {
        userId: uid,
        bizType: 'post',
        bizId: postId,
        delta: { gt: 0 },
        source: { in: [PointSource.POST, PointSource.FIRST_POST] },
      },
      select: { delta: true },
    });
    const reward = awarded.reduce((sum, row) => sum + row.delta, 0);
    if (reward <= 0) {
      return { revoked: false, already: false, amount: 0, balance: await this.getBalance(uid) };
    }
    await this.ensureAccount(uid);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const txc = tx as unknown as TxClient;
        await this.lockAccount(txc, uid);
        const again = await tx.pointLedger.findUnique({ where: { idempotencyKey: key } });
        if (again) {
          return { revoked: false, already: true, amount: Math.abs(again.delta), balance: again.balanceAfter };
        }
        let deducted = 0;
        let balance = 0;
        for (let i = 0; i < 3; i++) {
          const account = await tx.pointAccount.findUnique({
            where: { userId: uid },
            select: { balance: true },
          });
          balance = account?.balance ?? 0;
          const target = Math.min(balance, reward);
          if (target <= 0) {
            deducted = 0;
            balance = 0;
            break;
          }
          const res = await tx.pointAccount.updateMany({
            where: { userId: uid, balance: { gte: target } },
            data: { balance: { decrement: target } },
          });
          if (res.count === 1) {
            deducted = target;
            balance -= target;
            break;
          }
        }
        await tx.pointLedger.create({
          data: {
            userId: uid,
            source: PointSource.POST_REVOKE,
            delta: -deducted,
            balanceAfter: balance,
            idempotencyKey: key,
            statDate: shanghaiDateOnly(),
            bizType: 'post',
            bizId: postId,
            remark: `帖子被删除/下架扣回奖励（应扣 ${reward}，实扣 ${deducted}）`,
          },
        });
        return { revoked: deducted > 0, already: false, amount: deducted, balance };
      });
    } catch (e) {
      if (this.isUniqueError(e)) {
        const race = await this.prisma.pointLedger.findUnique({ where: { idempotencyKey: key } });
        if (race) {
          return { revoked: false, already: true, amount: Math.abs(race.delta), balance: race.balanceAfter };
        }
      }
      throw e;
    }
  }

  // ===== 内部原子记账 =====

  private async applyAward(
    tx: TxClient,
    uid: string,
    opts: PointAwardOptions,
  ): Promise<PointAwardResult> {
    this.assertAmount(opts.amount);
    const statDate = opts.statDate ?? shanghaiDateOnly();
    // 账户行锁：同一用户的发放/上限校验/记账在同一事务内串行，避免并发超每日上限
    await this.lockAccount(tx, uid);
    const existing = await tx.pointLedger.findUnique({
      where: { idempotencyKey: opts.idempotencyKey },
    });
    const account = await tx.pointAccount.findUnique({
      where: { userId: uid },
      select: { balance: true, makeupCards: true, checkinStreak: true },
    });
    if (!account) throw new Error(`point account missing: ${uid}`);
    if (existing) {
      return {
        awarded: false,
        already: true,
        amount: existing.delta,
        capped: false,
        balance: account.balance,
      };
    }
    let actual = opts.amount;
    let capped = false;
    if (opts.dailyCap) {
      const earned = await this.earnedOnTx(tx, uid, statDate);
      const remaining = Math.max(0, POINTS_DAILY_CAP - earned);
      if (remaining <= 0) {
        return {
          awarded: false,
          already: false,
          amount: 0,
          capped: true,
          message: POINTS_TASK_MESSAGES.DAILY_CAP_REACHED,
          balance: account.balance,
        };
      }
      if (opts.amount > remaining) {
        actual = remaining;
        capped = true;
      }
    }
    const updated = await tx.pointAccount.update({
      where: { userId: uid },
      data: { balance: { increment: actual } },
      select: { balance: true },
    });
    await tx.pointLedger.create({
      data: {
        userId: uid,
        source: opts.source,
        delta: actual,
        balanceAfter: updated.balance,
        idempotencyKey: opts.idempotencyKey,
        statDate,
        bizType: opts.bizType,
        bizId: opts.bizId,
        remark: opts.remark,
      },
    });
    return {
      awarded: true,
      already: false,
      amount: actual,
      capped,
      ...(capped ? { message: POINTS_TASK_MESSAGES.DAILY_CAP_REACHED } : {}),
      balance: updated.balance,
    };
  }

  private async applyDebit(
    tx: TxClient,
    uid: string,
    opts: PointDebitOptions,
  ): Promise<PointDebitResult> {
    this.assertAmount(opts.amount);
    await this.lockAccount(tx, uid);
    const existing = await tx.pointLedger.findUnique({
      where: { idempotencyKey: opts.idempotencyKey },
    });
    if (existing) {
      const current = await tx.pointAccount.findUnique({
        where: { userId: uid },
        select: { balance: true },
      });
      return {
        deducted: false,
        already: true,
        amount: Math.abs(existing.delta),
        balance: current?.balance ?? existing.balanceAfter,
      };
    }
    // 条件更新防并发透支：balance >= amount 才扣，返回 count=0 即余额不足
    const res = await tx.pointAccount.updateMany({
      where: { userId: uid, balance: { gte: opts.amount } },
      data: { balance: { decrement: opts.amount } },
    });
    if (res.count !== 1) throw new BizException(...POINTS_ERR.INSUFFICIENT);
    const account = await tx.pointAccount.findUnique({
      where: { userId: uid },
      select: { balance: true },
    });
    const balance = account?.balance ?? 0;
    await tx.pointLedger.create({
      data: {
        userId: uid,
        source: opts.source,
        delta: -opts.amount,
        balanceAfter: balance,
        idempotencyKey: opts.idempotencyKey,
        statDate: shanghaiDateOnly(),
        bizType: opts.bizType,
        bizId: opts.bizId,
        remark: opts.remark ?? '人品支出',
      },
    });
    return { deducted: true, already: false, amount: opts.amount, balance };
  }

  // ===== 内部工具 =====

  private async earnedOn(uid: string, statDate: Date): Promise<number> {
    const agg = await this.prisma.pointLedger.aggregate({
      where: {
        userId: uid,
        statDate,
        delta: { gt: 0 },
        source: { in: POINTS_EARNING_SOURCES },
      },
      _sum: { delta: true },
    });
    return agg._sum.delta ?? 0;
  }

  private async earnedOnTx(tx: TxClient, uid: string, statDate: Date): Promise<number> {
    const agg = await tx.pointLedger.aggregate({
      where: {
        userId: uid,
        statDate,
        delta: { gt: 0 },
        source: { in: POINTS_EARNING_SOURCES },
      },
      _sum: { delta: true },
    });
    return agg._sum.delta ?? 0;
  }

  private async getBalance(uid: string): Promise<number> {
    const account = await this.prisma.pointAccount.findUnique({
      where: { userId: uid },
      select: { balance: true },
    });
    return account?.balance ?? 0;
  }

  private async existingAwardResult(uid: string, idempotencyKey: string): Promise<PointAwardResult> {
    const ledger = await this.prisma.pointLedger.findUnique({ where: { idempotencyKey } });
    if (ledger) {
      return {
        awarded: false,
        already: true,
        amount: ledger.delta,
        capped: false,
        balance: ledger.balanceAfter,
      };
    }
    return { awarded: false, already: true, amount: 0, capped: false, balance: await this.getBalance(uid) };
  }

  private async existingDebitResult(uid: string, idempotencyKey: string): Promise<PointDebitResult> {
    const ledger = await this.prisma.pointLedger.findUnique({ where: { idempotencyKey } });
    if (ledger) {
      return {
        deducted: false,
        already: true,
        amount: Math.abs(ledger.delta),
        balance: ledger.balanceAfter,
      };
    }
    return { deducted: false, already: true, amount: 0, balance: await this.getBalance(uid) };
  }

  /** 账户行锁：事务内串行化同一用户操作（SELECT ... FOR UPDATE） */
  private async lockAccount(tx: TxClient, uid: string): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "point_accounts" WHERE "user_id" = ${uid} FOR UPDATE`;
  }

  /**
   * 签到当日连续天数推导（主路径）：基于 PointAccount.checkinStreak/lastCheckinDate 持久化推导，
   * 支持 >61 天连续（不受 PointCheckin 扫描窗口限制）；最后签到=昨天则 +1，否则重置为 1。
   * 仅当存量账户缺少持久化状态（checkinStreak<=0 或 lastCheckinDate 为空）时回退扫描 PointCheckin。
   */
  private async deriveCheckinStreak(
    tx: TxClient,
    uid: string,
    today: Date,
    stored: { checkinStreak: number; lastCheckinDate: Date | null },
  ): Promise<number> {
    const todayStr = formatDateOnly(today);
    if (stored.checkinStreak > 0 && stored.lastCheckinDate) {
      const last = formatDateOnly(stored.lastCheckinDate);
      if (last === todayStr) return stored.checkinStreak;
      if (last === formatDateOnly(addDays(today, -1))) return stored.checkinStreak + 1;
      return 1;
    }
    // 存量兼容回退：扫描历史签到记录（今天尚未入库，从昨天起向前数 + 今天 1 天）
    const rows = await tx.pointCheckin.findMany({
      where: { userId: uid, checkinDate: { lte: today } },
      orderBy: { checkinDate: 'desc' },
      select: { checkinDate: true },
      take: 1000,
    });
    const dates = new Set(rows.map((r) => formatDateOnly(r.checkinDate)));
    let streak = 1;
    let cursor = addDays(today, -1);
    while (dates.has(formatDateOnly(cursor))) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    return streak;
  }

  /** 从今天（或昨天）向前数连续签到天数（补签重算 / 存量兼容回退）；补签占位同样计入连续性 */
  private async computeStreak(
    tx: TxClient,
    uid: string,
    today: Date,
  ): Promise<{ streak: number; lastCheckinDate: Date | null }> {
    const rows = await tx.pointCheckin.findMany({
      where: {
        userId: uid,
        checkinDate: { lte: today },
      },
      orderBy: { checkinDate: 'desc' },
      select: { checkinDate: true },
      take: 1000,
    });
    if (rows.length === 0) return { streak: 0, lastCheckinDate: null };
    const dates = new Set(rows.map((r) => formatDateOnly(r.checkinDate)));
    let anchor = today;
    if (!dates.has(formatDateOnly(anchor))) {
      anchor = addDays(today, -1);
      if (!dates.has(formatDateOnly(anchor))) {
        return { streak: 0, lastCheckinDate: rows[0]?.checkinDate ?? null };
      }
    }
    let streak = 0;
    let cursor = anchor;
    while (dates.has(formatDateOnly(cursor))) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    return { streak, lastCheckinDate: rows[0]?.checkinDate ?? null };
  }

  /** 展示用连续签到天数：最后签到日不是今天/昨天则已断签显示 0 */
  private effectiveStreak(
    account: { checkinStreak: number; lastCheckinDate: Date | null },
    today: Date,
  ): number {
    if (!account.lastCheckinDate) return 0;
    const last = formatDateOnly(account.lastCheckinDate);
    if (last === formatDateOnly(today) || last === formatDateOnly(addDays(today, -1))) {
      return account.checkinStreak;
    }
    return 0;
  }

  private assertAmount(amount: number): void {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new BizException(...POINTS_ERR.AMOUNT_INVALID);
    }
  }

  private isUniqueError(e: unknown): boolean {
    return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
  }

  private encodeCursor(createdAt: Date, id: string): string {
    return Buffer.from(JSON.stringify({ t: createdAt.toISOString(), id }), 'utf8').toString('base64url');
  }

  private decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
    try {
      const raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { t?: string; id?: string };
      if (!raw?.t || !raw?.id) return null;
      const createdAt = new Date(raw.t);
      if (Number.isNaN(createdAt.getTime())) return null;
      return { createdAt, id: raw.id };
    } catch {
      return null;
    }
  }
}
