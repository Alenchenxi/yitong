import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { BottleChatUnlockStatus, BottleWalletSource, MatchStatus, type BottleChatUnlock } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ChatService } from '../chat/chat.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import {
  BOTTLE_FULL_ERROR_CODES,
  BOTTLE_PERPETUATE_COST_BEANS,
  BOTTLE_UNLOCK_COOLDOWN_MS,
  BOTTLE_UNLOCK_DURATION_MS,
} from './drift-bottle.constants';
import { spendBeansTx, walletToVo } from './bottle-wallet.util';

// P24-03 掉马 / 解冻（匿名态对键：仅 anonId 参与，输出仅在解锁生效后返回对端真实资料卡，不含 uid/openid）
@Injectable()
export class BottleUnlockService {
  private readonly logger = new Logger(BottleUnlockService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: ChatService,
    private readonly notification: NotificationService,
  ) {}

  private pairKey(a: string, b: string): string {
    return [a, b].sort().join(':');
  }

  private async assertChatRelation(anonId: string, peerAnonId: string): Promise<void> {
    if (!peerAnonId || peerAnonId === anonId) {
      throw new BizException(30004, '会话对象无效', HttpStatus.BAD_REQUEST);
    }
    const pick = await this.prisma.driftBottlePick.findFirst({
      where: {
        action: 'KEPT',
        OR: [
          { pickerAnonId: anonId, bottle: { anonId: peerAnonId } },
          { pickerAnonId: peerAnonId, bottle: { anonId } },
        ],
      },
      select: { id: true },
    });
    if (pick) return;
    const match = await this.prisma.chatMatch.findFirst({
      where: {
        status: MatchStatus.ACTIVE,
        OR: [
          { anonIdA: anonId, anonIdB: peerAnonId },
          { anonIdA: peerAnonId, anonIdB: anonId },
        ],
      },
      select: { id: true },
    });
    if (!match) {
      throw new BizException(30003, '会话未建立，无法进行该操作', HttpStatus.FORBIDDEN);
    }
  }

  private isUnlocked(lock: BottleChatUnlock | null, now = new Date()): boolean {
    if (!lock || lock.status !== BottleChatUnlockStatus.APPROVED) return false;
    if (lock.expireAt && lock.expireAt.getTime() <= now.getTime()) return false;
    return true;
  }

  private async statusVo(anonId: string, peerAnonId: string, lock: BottleChatUnlock | null) {
    const now = new Date();
    const unlocked = this.isUnlocked(lock, now);
    const pending = lock?.status === BottleChatUnlockStatus.PENDING;
    const cooldownUntil = lock?.lastRequestAt
      ? new Date(lock.lastRequestAt.getTime() + BOTTLE_UNLOCK_COOLDOWN_MS)
      : null;
    const canRequest = !unlocked && !pending && (!cooldownUntil || cooldownUntil.getTime() <= now.getTime());
    const peer = unlocked ? await this.chat.getUnlockedPeerRealProfile(anonId, peerAnonId) : null;
    let state: 'NONE' | 'PENDING' | 'APPROVED' | 'EXPIRED' | 'REJECTED' = 'NONE';
    if (unlocked) state = 'APPROVED';
    else if (lock) state = lock.status === BottleChatUnlockStatus.APPROVED ? 'EXPIRED' : lock.status;
    return {
      state,
      unlocked,
      unlockedAt: unlocked && lock?.unlockedAt ? lock.unlockedAt.toISOString() : null,
      expireAt: unlocked && lock?.expireAt ? lock.expireAt.toISOString() : null,
      pending,
      pendingByMe: pending && lock?.requesterAnonId === anonId,
      pendingFromPeer: pending && !!lock && lock.requesterAnonId !== anonId,
      canRequest,
      cooldownUntil: canRequest ? null : cooldownUntil ? cooldownUntil.toISOString() : null,
      costBeans: BOTTLE_PERPETUATE_COST_BEANS,
      unlockDurationHours: Math.floor(BOTTLE_UNLOCK_DURATION_MS / 3_600_000),
      peer,
    };
  }

  private async notifyUser(
    targetAnonId: string,
    params: {
      type: string;
      title: string;
      content: (actor: string) => string;
      actorAnonId: string;
      actorNickname: string;
      targetType: string;
      targetId: string;
    },
  ): Promise<void> {
    try {
      const target = await this.prisma.anonymousProfile.findUnique({
        where: { anonId: targetAnonId },
        select: { userId: true },
      });
      if (!target) return;
      await this.notification.create({
        userId: target.userId,
        type: params.type,
        title: params.title,
        content: params.content(params.actorNickname),
        targetType: params.targetType,
        targetId: params.targetId,
        actorNickname: params.actorNickname,
        actorAnonymous: true,
      });
    } catch (e) {
      this.logger.warn(`bottle unlock notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async getStatus(anonId: string, peerAnonId: string) {
    await this.assertChatRelation(anonId, peerAnonId);
    const lock = await this.prisma.bottleChatUnlock.findUnique({
      where: { pairKey: this.pairKey(anonId, peerAnonId) },
    });
    return this.statusVo(anonId, peerAnonId, lock);
  }

  // 请求解锁（冷却 1 小时；已有待处理请求时拒绝重复发起）
  async requestUnlock(anonId: string, peerAnonId: string) {
    await this.assertChatRelation(anonId, peerAnonId);
    const pairKey = this.pairKey(anonId, peerAnonId);
    const lock = await this.prisma.bottleChatUnlock.findUnique({ where: { pairKey } });
    const now = new Date();
    if (this.isUnlocked(lock, now)) return this.statusVo(anonId, peerAnonId, lock);
    if (lock && lock.status === BottleChatUnlockStatus.PENDING) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.UNLOCK_PENDING, '已有待处理的解锁请求', HttpStatus.CONFLICT);
    }
    if (lock?.lastRequestAt) {
      const elapsed = now.getTime() - lock.lastRequestAt.getTime();
      if (elapsed < BOTTLE_UNLOCK_COOLDOWN_MS) {
        const waitMin = Math.ceil((BOTTLE_UNLOCK_COOLDOWN_MS - elapsed) / 60_000);
        throw new BizException(
          BOTTLE_FULL_ERROR_CODES.UNLOCK_COOLDOWN,
          `请求过于频繁，请 ${waitMin} 分钟后再试`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    const saved = await this.prisma.bottleChatUnlock.upsert({
      where: { pairKey },
      update: {
        requesterAnonId: anonId,
        status: BottleChatUnlockStatus.PENDING,
        lastRequestAt: now,
        unlockedAt: null,
        expireAt: null,
      },
      create: {
        pairKey,
        requesterAnonId: anonId,
        status: BottleChatUnlockStatus.PENDING,
        lastRequestAt: now,
      },
    });
    const me = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { nickname: true },
    });
    await this.notifyUser(peerAnonId, {
      type: NotificationType.BOTTLE_UNLOCK_REQUEST,
      title: '漂流瓶 · 身份解锁请求',
      content: (actor) => `「${actor}」请求与你解锁真实身份，去会话里处理吧`,
      actorAnonId: anonId,
      actorNickname: me?.nickname ?? '匿名用户',
      targetType: 'bottle-chat',
      targetId: anonId,
    });
    return this.statusVo(anonId, peerAnonId, saved);
  }

  // 同意/拒绝解锁请求（仅被请求方可处理；同意后解锁 24 小时，仅双方可查）
  async respondUnlock(anonId: string, peerAnonId: string, accept: boolean) {
    await this.assertChatRelation(anonId, peerAnonId);
    const pairKey = this.pairKey(anonId, peerAnonId);
    const lock = await this.prisma.bottleChatUnlock.findUnique({ where: { pairKey } });
    if (!lock || lock.status !== BottleChatUnlockStatus.PENDING) {
      throw new BizException(BOTTLE_FULL_ERROR_CODES.UNLOCK_NOT_ALLOWED, '没有待处理的解锁请求', HttpStatus.CONFLICT);
    }
    if (lock.requesterAnonId === anonId) {
      throw new BizException(30003, '不能处理自己发起的解锁请求', HttpStatus.FORBIDDEN);
    }
    const now = new Date();
    const saved = accept
      ? await this.prisma.bottleChatUnlock.update({
          where: { pairKey },
          data: {
            status: BottleChatUnlockStatus.APPROVED,
            unlockedAt: now,
            expireAt: new Date(now.getTime() + BOTTLE_UNLOCK_DURATION_MS),
          },
        })
      : await this.prisma.bottleChatUnlock.update({
          where: { pairKey },
          data: {
            status: BottleChatUnlockStatus.REJECTED,
            unlockedAt: null,
            expireAt: null,
          },
        });
    if (accept) {
      const me = await this.prisma.anonymousProfile.findUnique({
        where: { anonId },
        select: { nickname: true },
      });
      await this.notifyUser(lock.requesterAnonId, {
        type: NotificationType.BOTTLE_UNLOCK_APPROVED,
        title: '漂流瓶 · 身份已解锁',
        content: (actor) => `「${actor}」同意了你的身份解锁请求，解锁有效期 24 小时`,
        actorAnonId: anonId,
        actorNickname: me?.nickname ?? '匿名用户',
        targetType: 'bottle-chat',
        targetId: anonId,
      });
    }
    return this.statusVo(anonId, peerAnonId, saved);
  }

  // perpetuateChatRoom：扣豆直接永久解冻真实身份（幂等键防重复扣豆）
  async perpetuateChatRoom(anonId: string, peerAnonId: string, requestId?: string) {
    await this.assertChatRelation(anonId, peerAnonId);
    const pairKey = this.pairKey(anonId, peerAnonId);
    const existing = await this.prisma.bottleChatUnlock.findUnique({ where: { pairKey } });
    const now = new Date();
    if (this.isUnlocked(existing, now)) {
      return { ...(await this.statusVo(anonId, peerAnonId, existing)), charged: false };
    }
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { userId: true },
    });
    if (!profile) {
      throw new BizException(30001, '匿名身份已失效，请重新获取', HttpStatus.UNAUTHORIZED);
    }
    const key = `bottle_perpetuate:${pairKey}:${requestId?.trim() || randomUUID()}`;
    const result = await this.prisma.$transaction(async (tx) => {
      const spent = await spendBeansTx(tx, profile.userId, BOTTLE_PERPETUATE_COST_BEANS, {
        source: BottleWalletSource.PERPETUATE_UNLOCK,
        idempotencyKey: key,
        refType: 'bottle_unlock',
        refId: pairKey,
        remark: '付费永久解锁真实身份',
        now,
      });
      const saved = await tx.bottleChatUnlock.upsert({
        where: { pairKey },
        update: {
          requesterAnonId: anonId,
          status: BottleChatUnlockStatus.APPROVED,
          unlockedAt: now,
          expireAt: null,
          lastRequestAt: existing?.lastRequestAt ?? now,
        },
        create: {
          pairKey,
          requesterAnonId: anonId,
          status: BottleChatUnlockStatus.APPROVED,
          unlockedAt: now,
          expireAt: null,
          lastRequestAt: now,
        },
      });
      return { saved, spent };
    });
    return {
      ...(await this.statusVo(anonId, peerAnonId, result.saved)),
      charged: !result.spent.idempotent,
      wallet: walletToVo(result.spent.wallet),
    };
  }
}
