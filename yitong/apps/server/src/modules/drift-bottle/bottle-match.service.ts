import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  BottleMatchState,
  BottleWalletSource,
  MatchKind,
  MatchStatus,
  Prisma,
  type DriftBottleMatchRecord,
} from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { isVipActive } from '../../common/profile/profile.util';
import { PrismaService } from '../../prisma/prisma.service';
import { ImService, type ImCredential } from '../chat/im.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { buildAnonCard, type BottleCardVo } from './bottle-card.util';
import {
  BOTTLE_FULL_ERROR_CODES,
  BOTTLE_MATCH_COST_BEANS,
  BOTTLE_MATCH_EXAMS,
  BOTTLE_MATCH_EXPAND_COST_BEANS,
  BOTTLE_MATCH_EXPAND_COST_FLY_CARD,
  BOTTLE_MATCH_FREE_DAILY,
  BOTTLE_MATCH_RECORD_TTL_MS,
  BOTTLE_MATCH_SEARCH_TTL_MS,
  BOTTLE_MATCH_VIP_COST_BEANS,
  startOfShanghaiDay,
} from './drift-bottle.constants';
import type { BeforeMatchDto, InitMatchDto } from './bottle-match.dto';
import {
  loadWalletTx,
  spendBeansTx,
  spendFlyCardsTx,
  walletToVo,
  walletTotalBeans,
  type WalletState,
} from './bottle-wallet.util';

// P24-03 漂流瓶匹配状态机（匿名态：仅 anonId / peerAnonId；不落真实 uid，不返回真实身份）
@Injectable()
export class BottleMatchService {
  private readonly logger = new Logger(BottleMatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly im: ImService,
    private readonly notification: NotificationService,
  ) {}

  private async assertProfile(anonId: string) {
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { anonId: true, userId: true, nickname: true, avatar: true },
    });
    if (!profile) {
      throw new BizException(30001, '匿名身份已失效，请重新获取', HttpStatus.UNAUTHORIZED);
    }
    return profile;
  }

  private async getUser(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        vipLevel: true,
        vipExpireAt: true,
        school: true,
        activeCommunityId: true,
        gender: true,
        deletedAt: true,
      },
    });
  }

  private async loadWallet(userId: string): Promise<WalletState> {
    return this.prisma.$transaction((tx) => loadWalletTx(tx, userId));
  }

  private recordVo(record: DriftBottleMatchRecord, freeChance?: number) {
    return {
      recordId: record.id,
      state: record.state,
      gender: record.gender,
      targetGroupId: record.targetGroupId,
      expanded: record.expanded,
      usedFree: record.usedFree,
      costBeans: record.costBeans,
      peerAnonId: record.peerAnonId,
      expiresAt: record.expiresAt ? record.expiresAt.toISOString() : null,
      createdAt: record.createdAt.toISOString(),
      ...(freeChance !== undefined ? { freeChance } : {}),
    };
  }

  async getConfig(anonId: string, dto?: BeforeMatchDto) {
    const profile = await this.assertProfile(anonId);
    const user = await this.getUser(profile.userId);
    const wallet = await this.loadWallet(profile.userId);
    const dayStart = startOfShanghaiDay();
    const freeUsedToday = await this.prisma.driftBottleMatchRecord.count({
      where: { anonId, usedFree: true, createdAt: { gte: dayStart } },
    });
    const isVip = isVipActive(user ?? {});
    return {
      exams: BOTTLE_MATCH_EXAMS,
      questionDurationSec: 5,
      dailyFree: BOTTLE_MATCH_FREE_DAILY,
      freeChance: Math.max(0, BOTTLE_MATCH_FREE_DAILY - freeUsedToday),
      heidouCost: isVip ? BOTTLE_MATCH_VIP_COST_BEANS : BOTTLE_MATCH_COST_BEANS,
      isVip,
      beanBalance: walletTotalBeans(wallet),
      flyCards: wallet.flyCard,
      expandCost: {
        flyCard: BOTTLE_MATCH_EXPAND_COST_FLY_CARD,
        beans: BOTTLE_MATCH_EXPAND_COST_BEANS,
      },
      searchTtlSec: Math.floor(BOTTLE_MATCH_SEARCH_TTL_MS / 1000),
      filters: {
        gender: dto?.gender ?? null,
        targetGroupId: dto?.targetGroupId ?? null,
      },
    };
  }

  // beforeMatch：进入匹配页前的配置/免费次数/扣豆预览
  async beforeMatch(anonId: string, dto?: BeforeMatchDto) {
    return this.getConfig(anonId, dto);
  }

  async initMatch(anonId: string, dto: InitMatchDto) {
    const profile = await this.assertProfile(anonId);
    const user = await this.getUser(profile.userId);
    if (!user || user.deletedAt) {
      throw new BizException(10005, '账号不存在或已被封禁', HttpStatus.FORBIDDEN);
    }
    const answers = dto.answers ?? {};
    const answered = Object.values(answers).filter((v) => typeof v === 'string' && v.trim().length > 0);
    if (answered.length === 0) {
      throw new BizException(30004, '请先完成快问快答', HttpStatus.BAD_REQUEST);
    }
    const requestId = dto.requestId?.trim() || null;
    if (requestId) {
      const existing = await this.prisma.driftBottleMatchRecord.findUnique({
        where: { anonId_requestId: { anonId, requestId } },
      });
      if (existing) return this.recordVo(existing);
    }
    const isVip = isVipActive(user);
    const cost = isVip ? BOTTLE_MATCH_VIP_COST_BEANS : BOTTLE_MATCH_COST_BEANS;
    const dayStart = startOfShanghaiDay();
    const now = new Date();
    const chargeKey = `match_init:${anonId}:${requestId ?? randomUUID()}`;

    const result = await this.prisma.$transaction(async (tx) => {
      const freeUsed = await tx.driftBottleMatchRecord.count({
        where: { anonId, usedFree: true, createdAt: { gte: dayStart } },
      });
      const usedFree = freeUsed < BOTTLE_MATCH_FREE_DAILY;
      let costBeans = 0;
      let wallet: WalletState | null = null;
      if (!usedFree) {
        const spent = await spendBeansTx(tx, profile.userId, cost, {
          source: BottleWalletSource.MATCH_COST,
          idempotencyKey: chargeKey,
          refType: 'bottle_match',
          refId: anonId,
          remark: '漂流瓶匹配消耗',
          now,
        });
        wallet = spent.wallet;
        costBeans = cost;
      }
      const record = await tx.driftBottleMatchRecord.create({
        data: {
          anonId,
          gender: dto.gender ?? null,
          targetGroupId: dto.targetGroupId?.trim() || null,
          answers: answers as Prisma.InputJsonValue,
          state: BottleMatchState.INIT,
          usedFree,
          costBeans,
          requestId,
          expiresAt: new Date(now.getTime() + BOTTLE_MATCH_RECORD_TTL_MS),
        },
      });
      return { record, wallet, freeUsed };
    });
    const freeChanceAfter = Math.max(
      0,
      BOTTLE_MATCH_FREE_DAILY - result.freeUsed - (result.record.usedFree ? 1 : 0),
    );
    const vo = this.recordVo(result.record, freeChanceAfter);
    return {
      ...vo,
      beanBalance: result.wallet ? walletTotalBeans(result.wallet) : undefined,
    };
  }

  private async findMatchRecord(anonId: string, recordId: string): Promise<DriftBottleMatchRecord> {
    const record = await this.prisma.driftBottleMatchRecord.findUnique({ where: { id: recordId } });
    if (!record || record.anonId !== anonId) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.MATCH_RECORD_INVALID, '匹配记录不存在或已失效', HttpStatus.NOT_FOUND);
    }
    return record;
  }

  private async tryMatch(record: DriftBottleMatchRecord): Promise<DriftBottleMatchRecord> {
    const profile = await this.assertProfile(record.anonId);
    const me = await this.getUser(profile.userId);
    const blocks = await this.prisma.anonBlock.findMany({
      where: {
        OR: [{ blockerAnonId: record.anonId }, { blockedAnonId: record.anonId }],
      },
      select: { blockerAnonId: true, blockedAnonId: true },
    });
    const excluded = new Set<string>([record.anonId]);
    for (const b of blocks) {
      excluded.add(b.blockerAnonId === record.anonId ? b.blockedAnonId : b.blockerAnonId);
    }
    const where: Prisma.BottleMatchPoolWhereInput = {
      isInPool: true,
      anonId: { notIn: [...excluded] },
    };
    if (record.gender) where.gender = record.gender;
    if (!record.expanded) {
      const school = record.targetGroupId?.trim() || me?.school?.trim();
      if (school) where.school = school;
    }
    const candidates = await this.prisma.bottleMatchPool.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    if (candidates.length === 0) return record;
    const profiles = await this.prisma.anonymousProfile.findMany({
      where: { anonId: { in: candidates.map((c) => c.anonId) } },
      select: { anonId: true },
    });
    const activeSet = new Set(profiles.map((p) => p.anonId));
    const valid = candidates.filter((c) => activeSet.has(c.anonId));
    if (valid.length === 0) return record;
    const chosen = valid[Math.floor(Math.random() * valid.length)] ?? valid[0];
    if (!chosen) return record;

    const directKey = [record.anonId, chosen.anonId].sort().join(':');
    await this.prisma.chatMatch.upsert({
      where: { directKey },
      update: { status: MatchStatus.ACTIVE },
      create: {
        anonIdA: record.anonId,
        anonIdB: chosen.anonId,
        kind: MatchKind.DIRECT,
        directKey,
        status: MatchStatus.ACTIVE,
        matchedTags: [],
        expireAt: null,
      },
    });
    const updated = await this.prisma.driftBottleMatchRecord.update({
      where: { id: record.id },
      data: {
        state: BottleMatchState.MATCHED,
        peerAnonId: chosen.anonId,
        expiresAt: null,
      },
    });
    await this.notifyMatched(record.anonId, chosen.anonId);
    return updated;
  }

  private async notifyMatched(myAnonId: string, peerAnonId: string): Promise<void> {
    try {
      const [me, peer] = await Promise.all([
        this.prisma.anonymousProfile.findUnique({ where: { anonId: myAnonId }, select: { userId: true, nickname: true } }),
        this.prisma.anonymousProfile.findUnique({ where: { anonId: peerAnonId }, select: { userId: true } }),
      ]);
      if (!me || !peer || peer.userId === me.userId) return;
      await this.notification.create({
        userId: peer.userId,
        type: NotificationType.BOTTLE_MATCH,
        title: '漂流瓶 · 新的匹配',
        content: `「${me.nickname}」在匹配池与你成功匹配，去聊聊吧`,
        targetType: 'drift-bottle',
        targetId: myAnonId,
        actorNickname: me.nickname,
        actorAnonymous: true,
      });
    } catch (e) {
      this.logger.warn(`bottle match notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async stateVo(record: DriftBottleMatchRecord) {
    let peer: BottleCardVo | null = null;
    if (record.peerAnonId) {
      peer = await buildAnonCard(this.prisma, record.peerAnonId);
    }
    return {
      ...this.recordVo(record),
      peer,
    };
  }

  async startMatch(anonId: string, recordId: string) {
    let record = await this.findMatchRecord(anonId, recordId);
    if (record.state === BottleMatchState.MATCHED) return this.stateVo(record);
    if (record.state === BottleMatchState.ABORTED || record.state === BottleMatchState.EXPIRED) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.MATCH_STATE_INVALID, '匹配已结束，请重新发起', HttpStatus.CONFLICT);
    }
    record = await this.prisma.driftBottleMatchRecord.update({
      where: { id: record.id },
      data: {
        state: BottleMatchState.SEARCHING,
        expiresAt: new Date(Date.now() + BOTTLE_MATCH_SEARCH_TTL_MS),
      },
    });
    const matched = await this.tryMatch(record);
    return this.stateVo(matched);
  }

  async getMatchState(anonId: string, recordId: string) {
    let record = await this.findMatchRecord(anonId, recordId);
    if (
      record.state === BottleMatchState.SEARCHING
      && record.expiresAt
      && record.expiresAt.getTime() <= Date.now()
    ) {
      const retried = await this.tryMatch(record);
      if (retried.state === BottleMatchState.MATCHED) {
        record = retried;
      } else {
        record = await this.prisma.driftBottleMatchRecord.update({
          where: { id: record.id },
          data: { state: BottleMatchState.EXPIRED, expiresAt: null },
        });
      }
    }
    return this.stateVo(record);
  }

  async abortMatch(anonId: string, recordId: string) {
    const record = await this.findMatchRecord(anonId, recordId);
    if (record.state === BottleMatchState.MATCHED) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.MATCH_STATE_INVALID, '已匹配成功，无法取消', HttpStatus.CONFLICT);
    }
    if (record.state === BottleMatchState.ABORTED || record.state === BottleMatchState.EXPIRED) {
      return this.stateVo(record);
    }
    const updated = await this.prisma.driftBottleMatchRecord.update({
      where: { id: record.id },
      data: { state: BottleMatchState.ABORTED, expiresAt: null },
    });
    return this.stateVo(updated);
  }

  // 扩大匹配范围：优先消耗飞行卡 1 张，否则消耗校园豆；成功后重置为 SEARCHING 并跨校重新匹配
  async expandMatchScope(anonId: string, recordId: string, _requestId?: string) {
    const record = await this.findMatchRecord(anonId, recordId);
    if (record.expanded) {
      throw new BizException(30004, '已扩大匹配范围', HttpStatus.BAD_REQUEST);
    }
    if (
      record.state !== BottleMatchState.INIT
      && record.state !== BottleMatchState.SEARCHING
      && record.state !== BottleMatchState.FAILED
      && record.state !== BottleMatchState.EXPIRED // P25-W2 超时后允许扩大范围重试
    ) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.MATCH_STATE_INVALID, '当前匹配状态无法扩大范围', HttpStatus.CONFLICT);
    }
    const profile = await this.assertProfile(anonId);
    const expanded = await this.prisma.$transaction(async (tx) => {
      const wallet = await loadWalletTx(tx, profile.userId);
      let usedAsset: 'FLY_CARD' | 'BEAN' = 'FLY_CARD';
      if (wallet.flyCard >= BOTTLE_MATCH_EXPAND_COST_FLY_CARD) {
        await spendFlyCardsTx(tx, profile.userId, BOTTLE_MATCH_EXPAND_COST_FLY_CARD, {
          source: BottleWalletSource.MATCH_EXPAND,
          idempotencyKey: `match_expand:${record.id}:fly`,
          refType: 'bottle_match',
          refId: record.id,
          remark: '扩大匹配范围（飞行卡）',
        });
      } else {
        usedAsset = 'BEAN';
        await spendBeansTx(tx, profile.userId, BOTTLE_MATCH_EXPAND_COST_BEANS, {
          source: BottleWalletSource.MATCH_EXPAND,
          idempotencyKey: `match_expand:${record.id}:bean`,
          refType: 'bottle_match',
          refId: record.id,
          remark: '扩大匹配范围（校园豆）',
        });
      }
      const updated = await tx.driftBottleMatchRecord.update({
        where: { id: record.id },
        data: {
          expanded: true,
          targetGroupId: null,
          state: BottleMatchState.SEARCHING,
          expiresAt: new Date(Date.now() + BOTTLE_MATCH_SEARCH_TTL_MS),
        },
      });
      const after = await loadWalletTx(tx, profile.userId);
      return { updated, usedAsset, wallet: after };
    });
    const matched = await this.tryMatch(expanded.updated);
    return {
      ...(await this.stateVo(matched)),
      usedAsset: expanded.usedAsset,
      wallet: walletToVo(expanded.wallet),
    };
  }

  async creatChat(anonId: string, recordId: string) {
    const record = await this.findMatchRecord(anonId, recordId);
    if (record.state !== BottleMatchState.MATCHED || !record.peerAnonId) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.MATCH_STATE_INVALID, '尚未匹配成功，无法创建会话', HttpStatus.CONFLICT);
    }
    const blocked = await this.prisma.anonBlock.findFirst({
      where: {
        OR: [
          { blockerAnonId: anonId, blockedAnonId: record.peerAnonId },
          { blockerAnonId: record.peerAnonId, blockedAnonId: anonId },
        ],
      },
      select: { id: true },
    });
    if (blocked) {
      throw new BizException(30005, '你已屏蔽对方或被对方屏蔽', HttpStatus.FORBIDDEN);
    }
    const directKey = [anonId, record.peerAnonId].sort().join(':');
    await this.prisma.chatMatch.upsert({
      where: { directKey },
      update: { status: MatchStatus.ACTIVE },
      create: {
        anonIdA: anonId,
        anonIdB: record.peerAnonId,
        kind: MatchKind.DIRECT,
        directKey,
        status: MatchStatus.ACTIVE,
        matchedTags: [],
        expireAt: null,
      },
    });
    const [imCredential, card]: [ImCredential, BottleCardVo | null] = await Promise.all([
      this.im.getImCredential(anonId),
      buildAnonCard(this.prisma, record.peerAnonId),
    ]);
    return {
      recordId: record.id,
      peerAnonId: record.peerAnonId,
      imCredential,
      card,
    };
  }
}
