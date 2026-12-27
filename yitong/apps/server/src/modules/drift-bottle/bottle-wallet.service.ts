import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BottleWalletAsset, BottleWalletSource, Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { isVipActive } from '../../common/profile/profile.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BOTTLE_FULL_ERROR_CODES,
  BOTTLE_TASK_DEFS,
  BOTTLE_WALLET_AGREEMENT,
  BOTTLE_WALLET_CUSTOMER_SERVICE,
  startOfShanghaiDay,
  type BottleTaskDef,
} from './drift-bottle.constants';
import { creditBeansTx, loadWalletTx, walletToVo } from './bottle-wallet.util';

interface TaskUserRow {
  id: string;
  phone: string | null;
  wechat: string | null;
  avatarUrl: string | null;
  signature: string | null;
  school: string | null;
  mbti: string | null;
  vipLevel: number;
  vipExpireAt: Date | null;
}

export interface BottleTaskVo {
  code: string;
  name: string;
  description: string;
  rewardBeans: number;
  period: 'once' | 'daily';
  done: boolean;
  claimed: boolean;
  claimable: boolean;
}

// P24-03 漂流瓶钱包（真实登录态：userId 由 JWT 解析；所有响应不返回 userId/openid）
@Injectable()
export class BottleWalletService {
  private readonly logger = new Logger(BottleWalletService.name);

  constructor(private readonly prisma: PrismaService) {}

  // 每日北京时间 4:05 清理过期临时豆（读/扣豆时另有惰性清理兜底，cron 仅保证离线用户也及时归零）
  @Cron('0 5 4 * * *', { timeZone: 'Asia/Shanghai' })
  async expireTempBeansCron(): Promise<void> {
    try {
      const now = new Date();
      const due = await this.prisma.bottleWallet.findMany({
        where: { beanTemp: { gt: 0 }, tempExpireAt: { lte: now } },
        select: { userId: true, beanPerm: true, beanTemp: true, tempExpireAt: true },
        take: 200,
      });
      for (const row of due) {
        if (!row.tempExpireAt) continue;
        const updated = await this.prisma.bottleWallet.updateMany({
          where: {
            userId: row.userId,
            beanTemp: row.beanTemp,
            tempExpireAt: row.tempExpireAt,
          },
          data: { beanTemp: 0, tempExpireAt: null },
        });
        if (updated.count !== 1) continue;
        const key = `temp_expire:${row.userId}:${row.tempExpireAt.getTime()}`;
        try {
          await this.prisma.bottleWalletLog.create({
            data: {
              userId: row.userId,
              asset: BottleWalletAsset.BEAN,
              delta: -row.beanTemp,
              balanceAfter: row.beanPerm,
              source: BottleWalletSource.TEMP_EXPIRE,
              idempotencyKey: key,
              remark: `临时豆过期清零（${row.beanTemp}）`,
            },
          });
        } catch (e) {
          if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        }
      }
    } catch (e) {
      this.logger.warn(`expireTempBeansCron failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async loadUser(uid: string): Promise<TaskUserRow> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: {
        id: true,
        phone: true,
        wechat: true,
        avatarUrl: true,
        signature: true,
        school: true,
        mbti: true,
        vipLevel: true,
        vipExpireAt: true,
        deletedAt: true,
      },
    });
    if (!user || user.deletedAt) {
      throw new BizException(10005, '账号不存在或已被封禁', HttpStatus.FORBIDDEN);
    }
    return user;
  }

  private packageVo(pkg: {
    code: string;
    name: string;
    kind: string;
    price: Prisma.Decimal;
    beans: number;
    tempBeans: number;
    flyCards: number;
    vipDays: number;
    bonusBeans: number;
    sortOrder: number;
  }) {
    return {
      code: pkg.code,
      name: pkg.name,
      kind: pkg.kind,
      price: pkg.price.toString(),
      beans: pkg.beans,
      tempBeans: pkg.tempBeans,
      flyCards: pkg.flyCards,
      vipDays: pkg.vipDays,
      bonusBeans: pkg.bonusBeans,
      totalBeans: pkg.beans + pkg.bonusBeans,
      sortOrder: pkg.sortOrder,
    };
  }

  private logVo(log: {
    id: string;
    asset: string;
    delta: number;
    balanceAfter: number;
    source: string;
    remark: string | null;
    refId: string | null;
    createdAt: Date;
  }) {
    return {
      id: log.id,
      asset: log.asset,
      delta: log.delta,
      balanceAfter: log.balanceAfter,
      source: log.source,
      remark: log.remark,
      orderId: log.refId,
      createdAt: log.createdAt.toISOString(),
    };
  }

  async getPackages() {
    const list = await this.prisma.bottleRechargePackage.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
    });
    return { list: list.map((p) => this.packageVo(p)) };
  }

  async getRechargeHistory(uid: string, cursor?: string, limit = 20) {
    await this.loadUser(uid);
    const take = Math.min(50, Math.max(1, limit));
    const rows = await this.prisma.bottleWalletLog.findMany({
      where: { userId: uid, source: BottleWalletSource.RECHARGE },
      orderBy: { createdAt: 'desc' },
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: take + 1,
    });
    const hasMore = rows.length > take;
    const page = hasMore ? rows.slice(0, take) : rows;
    return {
      list: page.map((l) => this.logVo(l)),
      nextCursor: hasMore ? page[page.length - 1]?.id ?? null : null,
      hasMore,
    };
  }

  async getTasks(uid: string): Promise<{ list: BottleTaskVo[] }> {
    const user = await this.loadUser(uid);
    const list = await this.buildTasks(user);
    return { list };
  }

  private shanghaiDayKey(): string {
    return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }

  private taskIdempotencyKey(def: BottleTaskDef, uid: string): string {
    return def.period === 'daily' ? `task:${def.code}:${uid}:${this.shanghaiDayKey()}` : `task:${def.code}:${uid}`;
  }

  private async buildTasks(user: TaskUserRow): Promise<BottleTaskVo[]> {
    const dayStart = startOfShanghaiDay();
    const [checkin, inviteCount, logs] = await Promise.all([
      this.prisma.pointCheckin.findFirst({
        where: { userId: user.id, createdAt: { gte: dayStart } },
        select: { id: true },
      }),
      this.prisma.referralRecord.count({ where: { referrerId: user.id } }),
      this.prisma.bottleWalletLog.findMany({
        where: { userId: user.id, source: BottleWalletSource.TASK_REWARD },
        select: { idempotencyKey: true },
      }),
    ]);
    const claimedKeys = new Set(logs.map((l) => l.idempotencyKey));
    const condition: Record<string, boolean> = {
      AUTH_BIND: !!(user.phone || user.wechat),
      PROFILE_COMPLETE: !!(user.avatarUrl && user.signature && user.school && user.mbti),
      VIP_ACTIVE: isVipActive(user),
      DAILY_CHECKIN: !!checkin,
      INVITE_FRIEND: inviteCount > 0,
    };
    return BOTTLE_TASK_DEFS.map((def) => {
      const done = !!condition[def.code];
      const claimed = claimedKeys.has(this.taskIdempotencyKey(def, user.id));
      return {
        code: def.code,
        name: def.name,
        description: def.description,
        rewardBeans: def.rewardBeans,
        period: def.period,
        done,
        claimed,
        claimable: done && !claimed,
      };
    });
  }

  async claimTask(uid: string, taskCode: string) {
    const def = BOTTLE_TASK_DEFS.find((t) => t.code === taskCode);
    if (!def) {
      throw new BizException(30004, '任务不存在', HttpStatus.BAD_REQUEST);
    }
    const user = await this.loadUser(uid);
    const tasks = await this.buildTasks(user);
    const task = tasks.find((t) => t.code === taskCode);
    if (!task) throw new BizException(30004, '任务不存在', HttpStatus.BAD_REQUEST);
    if (!task.done) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.TASK_NOT_COMPLETED, '任务条件尚未达成', HttpStatus.BAD_REQUEST);
    }
    if (task.claimed) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.TASK_ALREADY_CLAIMED, '奖励已领取', HttpStatus.CONFLICT);
    }
    const idempotencyKey = this.taskIdempotencyKey(def, uid);
    const result = await this.prisma.$transaction(async (tx) => {
      return creditBeansTx(tx, uid, def.rewardBeans, {
        source: BottleWalletSource.TASK_REWARD,
        idempotencyKey,
        refType: 'bottle_task',
        refId: def.code,
        remark: `任务奖励：${def.name}`,
      });
    });
    if (result.idempotent) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.TASK_ALREADY_CLAIMED, '奖励已领取', HttpStatus.CONFLICT);
    }
    return {
      taskCode: def.code,
      rewardBeans: def.rewardBeans,
      claimed: true,
      wallet: walletToVo(result.wallet),
    };
  }

  // 账号页聚合数据：余额 / 套餐 / 充值历史首页 / 任务列表 / 客服 / 协议文案 / 会员状态
  async getAccount(uid: string) {
    const user = await this.loadUser(uid);
    const wallet = await this.prisma.$transaction((tx) => loadWalletTx(tx, uid));
    const [packages, history, tasks] = await Promise.all([
      this.getPackages(),
      this.getRechargeHistory(uid, undefined, 10),
      this.buildTasks(user),
    ]);
    return {
      wallet: walletToVo(wallet),
      isVip: isVipActive(user),
      vipLevel: user.vipLevel,
      vipExpireAt: user.vipExpireAt ? user.vipExpireAt.toISOString() : null,
      packages: packages.list,
      rechargeHistory: history,
      tasks,
      customerService: BOTTLE_WALLET_CUSTOMER_SERVICE,
      agreement: BOTTLE_WALLET_AGREEMENT,
    };
  }
}
