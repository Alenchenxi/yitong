import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PayScene } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { isVipActive } from '../../common/profile/profile.util';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { PaymentService } from '../payment/payment.service';
import {
  AVATAR_FRAME_CATALOG,
  BUBBLE_DECO_CATALOG,
  CHAT_SKIN_CATALOG,
  MEMBER_BENEFITS,
  MEMBER_ERROR_CODES,
  VIP_TITLE_CATALOG,
  findAvatarFrame,
  findBubbleDeco,
  findChatSkin,
  findVipTitle,
  normalizeCosmeticsRaw,
  resolveEffectiveCosmetics,
} from './member.constants';
import { MemberAutoRenewService } from './member-auto-renew.service';
import type {
  CreateMemberVipOrderDto,
  DisableMemberAutoRenewDto,
  EnableMemberAutoRenewDto,
  SaveCosmeticsDto,
} from './member.dto';

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRING_DAYS = 7; // 到期提示阈值：剩余 ≤7 天提示续费
const REMIND_BEFORE_DAYS = 3; // 到期前 3 天发站内通知

function formatShanghaiDate(ts: number): string {
  return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

@Injectable()
export class MemberService {
  private readonly logger = new Logger(MemberService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payment: PaymentService,
    private readonly notification: NotificationService,
    @Optional() private readonly autoRenew?: MemberAutoRenewService,
  ) {}

  private requireAutoRenew(): MemberAutoRenewService {
    if (!this.autoRenew) {
      throw new BizException(90003, '自动续费服务未初始化', HttpStatus.SERVICE_UNAVAILABLE);
    }
    return this.autoRenew;
  }

  // P25 获取会员自动续费状态/合同/续费记录
  async getAutoRenew(uid: string) {
    return this.requireAutoRenew().getStatus(uid);
  }

  // P25 开启自动续费（委托代扣签约；非会员/过期立即扣首期）
  async enableAutoRenew(uid: string, dto: EnableMemberAutoRenewDto) {
    return this.requireAutoRenew().enable(uid, dto.planCode);
  }

  // P25 关闭自动续费（关闭后不再续费，当前会员到期自然回落）
  async disableAutoRenew(uid: string, dto: DisableMemberAutoRenewDto) {
    return this.requireAutoRenew().disable(uid, dto.reason);
  }

  // 会员档位 + 权益说明（GET /member/plans，只读目录）
  async getPlans() {
    const rows = await this.prisma.vipPlan.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
    });
    return {
      list: rows.map((p) => ({
        code: p.code,
        name: p.name,
        days: p.days,
        price: p.price.toString(),
        bonusBeans: p.bonusBeans,
        tag: p.tag,
        description: p.description,
        autoRenew: p.autoRenew,
      })),
      benefits: MEMBER_BENEFITS,
    };
  }

  // 会员状态 / 到期日 / 续费到期提示 / 当前装扮选择
  async getStatus(uid: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, nickname: true, avatarUrl: true, vipLevel: true, vipExpireAt: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    const now = new Date();
    const isVip = isVipActive(user);
    const expireMs = user.vipExpireAt ? user.vipExpireAt.getTime() : null;
    const daysRemaining = expireMs && expireMs > now.getTime() ? Math.ceil((expireMs - now.getTime()) / DAY_MS) : 0;
    const expiringSoon = isVip && daysRemaining <= EXPIRING_DAYS;
    const expired = expireMs !== null && expireMs <= now.getTime() && (user.vipLevel ?? 0) > 0;
    const expireText = expireMs ? formatShanghaiDate(expireMs) : '';
    let renewTip = '开通会员，解锁聊天气泡皮肤、专属挂件与匹配池折扣';
    if (isVip && expiringSoon) {
      renewTip = `会员将于 ${expireText} 到期，及时续费不断享`;
    } else if (isVip) {
      renewTip = `会员有效期至 ${expireText}，续费自动顺延`;
    } else if (expired) {
      renewTip = '会员已过期，续费可恢复全部会员权益';
    }
    const cosmetic = await this.prisma.userVipCosmetic.findUnique({ where: { userId: uid } });
    return {
      userId: user.id,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      isVip,
      vipLevel: user.vipLevel,
      vipExpireAt: expireMs ? new Date(expireMs).toISOString() : null,
      vipExpireDate: expireText || null,
      daysRemaining,
      expiringSoon,
      expired,
      renewTip,
      benefits: MEMBER_BENEFITS,
      cosmetics: this.buildCosmeticsVo(cosmetic, isVip),
    };
  }

  // 创建会员订单（委托 PaymentService：XPAY 虚拟支付 / dev mock / prod 缺凭证 90003）
  async createOrder(uid: string, dto: CreateMemberVipOrderDto) {
    return this.payment.createMemberVipOrder(uid, dto);
  }

  // 我的会员购买记录（PaymentOrder scene=MEMBER_VIP）
  async listOrders(uid: string, page = 1, pageSize = 20) {
    const safePage = Math.min(10_000, Math.max(1, page));
    const safeSize = Math.min(50, Math.max(1, pageSize));
    const where = { scene: PayScene.MEMBER_VIP, userId: uid };
    const [rows, total] = await Promise.all([
      this.prisma.paymentOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeSize,
        take: safeSize,
      }),
      this.prisma.paymentOrder.count({ where }),
    ]);
    return {
      list: rows.map((o) => ({
        orderId: o.id,
        planCode: o.vipPlanCode,
        amount: o.amount.toString(),
        status: o.status,
        paidAt: o.paidAt?.toISOString() ?? null,
        refundedAt: o.refundedAt?.toISOString() ?? null,
        createdAt: o.createdAt.toISOString(),
      })),
      total,
      page: safePage,
      pageSize: safeSize,
      hasMore: safePage * safeSize < total,
    };
  }

  // 聊天皮肤/挂件目录 + 用户已选 + 实际生效（非会员回落免费默认项）
  async getCosmetics(uid: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { vipLevel: true, vipExpireAt: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    const isVip = isVipActive(user);
    const row = await this.prisma.userVipCosmetic.findUnique({ where: { userId: uid } });
    return {
      isVip,
      ...this.buildCosmeticsVo(row, isVip),
    };
  }

  // 保存聊天皮肤/装饰选择：目标存在性 + 会员门槛校验（非会员选会员专属 56002）
  async saveCosmetics(uid: string, dto: SaveCosmeticsDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { vipLevel: true, vipExpireAt: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    const isVip = isVipActive(user);
    const existing = await this.prisma.userVipCosmetic.findUnique({ where: { userId: uid } });
    const current = normalizeCosmeticsRaw(existing ?? {});

    if (dto.skinId !== undefined) {
      const def = findChatSkin(dto.skinId);
      if (!def) throw new BizException(MEMBER_ERROR_CODES.COSMETIC_INVALID, '皮肤不存在', HttpStatus.BAD_REQUEST);
      if (def.vipOnly && !isVip) {
        throw new BizException(MEMBER_ERROR_CODES.VIP_ONLY_COSMETIC, '该皮肤为会员专属，开通会员后可使用', HttpStatus.FORBIDDEN);
      }
      current.skinId = def.id;
    }
    if (dto.avatarFrame !== undefined) {
      const def = findAvatarFrame(dto.avatarFrame);
      if (!def) throw new BizException(MEMBER_ERROR_CODES.COSMETIC_INVALID, '头像框不存在', HttpStatus.BAD_REQUEST);
      if (def.vipOnly && !isVip) {
        throw new BizException(MEMBER_ERROR_CODES.VIP_ONLY_COSMETIC, '该头像框为会员专属，开通会员后可使用', HttpStatus.FORBIDDEN);
      }
      current.avatarFrame = def.id;
    }
    if (dto.bubbleDeco !== undefined) {
      const def = findBubbleDeco(dto.bubbleDeco);
      if (!def) throw new BizException(MEMBER_ERROR_CODES.COSMETIC_INVALID, '气泡装饰不存在', HttpStatus.BAD_REQUEST);
      if (def.vipOnly && !isVip) {
        throw new BizException(MEMBER_ERROR_CODES.VIP_ONLY_COSMETIC, '该气泡装饰为会员专属，开通会员后可使用', HttpStatus.FORBIDDEN);
      }
      current.bubbleDeco = def.id;
    }
    if (dto.title !== undefined) {
      const def = findVipTitle(dto.title);
      if (!def) throw new BizException(MEMBER_ERROR_CODES.COSMETIC_INVALID, '称号不存在', HttpStatus.BAD_REQUEST);
      if (def.vipOnly && !isVip) {
        throw new BizException(MEMBER_ERROR_CODES.VIP_ONLY_COSMETIC, '该称号为会员专属，开通会员后可使用', HttpStatus.FORBIDDEN);
      }
      current.title = def.id;
    }

    const saved = await this.prisma.userVipCosmetic.upsert({
      where: { userId: uid },
      update: {
        skinId: current.skinId,
        avatarFrame: current.avatarFrame,
        bubbleDeco: current.bubbleDeco,
        title: current.title,
      },
      create: {
        userId: uid,
        skinId: current.skinId,
        avatarFrame: current.avatarFrame,
        bubbleDeco: current.bubbleDeco,
        title: current.title,
      },
    });
    return { isVip, ...this.buildCosmeticsVo(saved, isVip) };
  }

  private buildCosmeticsVo(
    row: { skinId?: string | null; avatarFrame?: string | null; bubbleDeco?: string | null; title?: string | null } | null,
    isVip: boolean,
  ) {
    const raw = normalizeCosmeticsRaw(row ?? {});
    return {
      raw,
      effective: resolveEffectiveCosmetics(row ?? {}, isVip),
      catalog: {
        skins: CHAT_SKIN_CATALOG,
        avatarFrames: AVATAR_FRAME_CATALOG,
        bubbleDecos: BUBBLE_DECO_CATALOG,
        titles: VIP_TITLE_CATALOG,
      },
    };
  }

  // 每日 9 点：会员到期前 3 天提醒 + 到期当天提醒（站内通知幂等，不重复发）
  @Cron('0 9 * * *', { timeZone: 'Asia/Shanghai' })
  async handleVipExpiryReminders(): Promise<void> {
    try {
      const r = await this.sendVipExpiryReminders();
      if (r.expiringNotified > 0 || r.expiredNotified > 0) {
        this.logger.log(`vip expiry reminders: expiring=${r.expiringNotified} expired=${r.expiredNotified}`);
      }
    } catch (e: unknown) {
      this.logger.warn(`vip expiry reminder failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async sendVipExpiryReminders(now: Date = new Date()): Promise<{ expiringNotified: number; expiredNotified: number }> {
    const soon = new Date(now.getTime() + REMIND_BEFORE_DAYS * DAY_MS);
    const expiring = await this.prisma.user.findMany({
      where: {
        vipLevel: { gt: 0 },
        vipExpireAt: { gt: now, lte: soon },
        deletedAt: null,
      },
      select: { id: true, vipExpireAt: true },
    });
    let expiringNotified = 0;
    for (const u of expiring) {
      if (!u.vipExpireAt) continue;
      const expireMs = u.vipExpireAt.getTime();
      const r = await this.notification.createOnce({
        userId: u.id,
        type: NotificationType.MEMBER_EXPIRING,
        title: '会员 · 即将到期',
        content: `你的会员将于 ${formatShanghaiDate(expireMs)} 到期，续费可继续享受会员权益`,
        targetType: 'member_vip',
        targetId: String(expireMs),
        dedupKey: `vip_expiring:${expireMs}`,
      });
      if (r.created) expiringNotified += 1;
    }

    const dayAgo = new Date(now.getTime() - DAY_MS);
    const expired = await this.prisma.user.findMany({
      where: {
        vipLevel: { gt: 0 },
        vipExpireAt: { gt: dayAgo, lte: now },
        deletedAt: null,
      },
      select: { id: true, vipExpireAt: true },
    });
    let expiredNotified = 0;
    for (const u of expired) {
      if (!u.vipExpireAt) continue;
      const expireMs = u.vipExpireAt.getTime();
      const r = await this.notification.createOnce({
        userId: u.id,
        type: NotificationType.MEMBER_EXPIRED,
        title: '会员 · 已到期',
        content: `你的会员已于 ${formatShanghaiDate(expireMs)} 到期，续费可恢复会员权益`,
        targetType: 'member_vip',
        targetId: String(expireMs),
        dedupKey: `vip_expired:${expireMs}`,
      });
      if (r.created) expiredNotified += 1;
    }
    return { expiringNotified, expiredNotified };
  }
}
