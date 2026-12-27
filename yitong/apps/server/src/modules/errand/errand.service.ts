import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import {
  ErrandState,
  ErrandType,
  Prisma,
  type ErrandOrder,
} from '@prisma/client';
import { randomInt } from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ChatGateway } from '../chat/chat.gateway';
import { ModerationService } from '../moderation/moderation.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { PaymentService } from '../payment/payment.service';
import { ErrandAddressService } from './errand-address.service';
import {
  ERRAND_ACTIVE_STATES,
  ERRAND_AUTHOR_CANCEL_STATES,
  ERRAND_AUTHOR_CLOSE_STATES,
  ERRAND_CARGO_TYPE_TEXT,
  ERRAND_ERR,
  ERRAND_MAX_BOUNTY,
  ERRAND_MIN_BOUNTY,
  ERRAND_RUNNER_CANCEL_STATES,
  ERRAND_RUNNER_CLOSE_STATES,
  ERRAND_STATE_CODE,
  ERRAND_STATE_TEXT,
  ERRAND_TYPE_TEXT,
} from './errand.constants';
import type {
  CreateErrandOrderDto,
  ListErrandHallQueryDto,
  ListMyErrandQueryDto,
  QuoteErrandPriceDto,
  QuoteErrandPriceQueryDto,
} from './errand.dto';
import {
  computeErrandPrice,
  fenToYuan,
  haversineMeters,
  yuanToFen,
  type ComputedPrice,
  type NormalizedCargo,
  type NormalizedRequirement,
} from './errand-pricing';
import { ErrandPricingService } from './errand-pricing.service';
import { ErrandRunnerService } from './errand-runner.service';
import { ErrandWalletService, formatMoney } from './errand-wallet.service';

export interface ErrandAddressSnapshot {
  username: string;
  gender: number;
  phone: string;
  addressName: string;
  address: string;
  detail: string;
  latitude: number | null;
  longitude: number | null;
}

export interface ErrandQuoteInput {
  type?: 'ERRAND' | 'HELP';
  cargo?: unknown;
  deliveryRequirement?: unknown;
  startAddressId?: string;
  endAddressId?: string;
  startLatitude?: number;
  startLongitude?: number;
  endLatitude?: number;
  endLongitude?: number;
  bounty?: number;
}

type UserProfile = { id: string; nickname: string; avatarUrl: string | null };

function countOf(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (v && typeof v === 'object') {
    const c = (v as { count?: unknown }).count;
    if (typeof c === 'number' && Number.isFinite(c)) return Math.trunc(c);
  }
  return 0;
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v.toString());
  return Number.isFinite(n) ? n : null;
}

// 物品信息归一化 + 必填校验（逆向：express 至少 1 件 / takeout 至少 1 份 / other 必填描述）
export function normalizeCargoOrThrow(raw: unknown): NormalizedCargo {
  if (!raw || typeof raw !== 'object') {
    throw new BizException(ERRAND_ERR.INVALID_INPUT, '请填写物品信息', HttpStatus.BAD_REQUEST);
  }
  const src = raw as Record<string, unknown>;
  const type = src.type;
  if (type !== 'express' && type !== 'takeout' && type !== 'other') {
    throw new BizException(ERRAND_ERR.INVALID_INPUT, '物品类型不正确', HttpStatus.BAD_REQUEST);
  }
  const expressRaw = (src.express ?? {}) as Record<string, unknown>;
  const takeoutRaw = (src.takeout ?? {}) as Record<string, unknown>;
  const otherRaw = (src.other ?? {}) as Record<string, unknown>;
  const express = {
    small: countOf(expressRaw.small),
    medium: countOf(expressRaw.medium),
    large: countOf(expressRaw.large),
  };
  const takeout = countOf(takeoutRaw.count ?? src.takeout);
  const otherDesc = typeof otherRaw.desc === 'string' ? otherRaw.desc.trim() : '';
  const weightRaw = Number(src.weight ?? 0);
  if (!Number.isFinite(weightRaw) || weightRaw < 0 || weightRaw > 100) {
    throw new BizException(ERRAND_ERR.INVALID_INPUT, '物品重量需在 0~100kg 之间', HttpStatus.BAD_REQUEST);
  }
  if (type === 'express' && express.small + express.medium + express.large < 1) {
    throw new BizException(ERRAND_ERR.INVALID_INPUT, '请填写快递件数', HttpStatus.BAD_REQUEST);
  }
  if (type === 'takeout' && takeout < 1) {
    throw new BizException(ERRAND_ERR.INVALID_INPUT, '请填写外卖份数', HttpStatus.BAD_REQUEST);
  }
  if (type === 'other' && !otherDesc) {
    throw new BizException(ERRAND_ERR.INVALID_INPUT, '请填写物品详情', HttpStatus.BAD_REQUEST);
  }
  return {
    type,
    express,
    takeout,
    otherDesc,
    weight: Math.round(weightRaw * 100) / 100,
  };
}

export function normalizeRequirement(raw: unknown): NormalizedRequirement {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const genderNum = Number(src.gender ?? 0);
  const upstairsNum = Number(src.upstairs ?? 0);
  const elevatorNum = Number(src.elevator ?? 1);
  return {
    gender: [0, 1, 2].includes(genderNum) ? genderNum : 0,
    upstairs: upstairsNum === 1 ? 1 : 0,
    elevator: elevatorNum === 0 ? 0 : 1,
    floors: typeof src.floors === 'string' ? src.floors.trim().slice(0, 20) : '',
  };
}

function cargoSummary(cargo: NormalizedCargo): string {
  const parts: string[] = [ERRAND_CARGO_TYPE_TEXT[cargo.type] ?? ''];
  if (cargo.type === 'express') {
    const total = cargo.express.small + cargo.express.medium + cargo.express.large;
    parts.push(`${total}件`);
  } else if (cargo.type === 'takeout') {
    parts.push(`${cargo.takeout}份`);
  } else if (cargo.otherDesc) {
    parts.push(cargo.otherDesc);
  }
  if (cargo.weight > 0) parts.push(`${cargo.weight}kg`);
  return parts.filter(Boolean).join(' ');
}

@Injectable()
export class ErrandService {
  private readonly logger = new Logger(ErrandService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: ErrandPricingService,
    private readonly addresses: ErrandAddressService,
    private readonly wallet: ErrandWalletService,
    private readonly runners: ErrandRunnerService,
    private readonly moderation: ModerationService,
    private readonly notification: NotificationService,
    private readonly payment: PaymentService,
    @Optional() private readonly gateway?: ChatGateway,
  ) {}

  // ===== 计价 =====

  async quoteFromDto(userId: string, dto: QuoteErrandPriceDto): Promise<ComputedPrice> {
    return this.quote(userId, {
      type: dto.type,
      cargo: dto.cargo,
      deliveryRequirement: dto.deliveryRequirement,
      startAddressId: dto.startAddressId,
      endAddressId: dto.endAddressId,
      bounty: dto.bounty,
    });
  }

  async quoteFromQuery(userId: string, q: QuoteErrandPriceQueryDto): Promise<ComputedPrice> {
    const type = q.type ?? 'ERRAND';
    if (type === 'HELP') {
      return this.quote(userId, { type, bounty: q.bounty });
    }
    const cargo = q.cargoType
      ? {
          type: q.cargoType,
          express: { small: { count: q.expressSmall ?? 0 }, medium: { count: q.expressMedium ?? 0 }, large: { count: q.expressLarge ?? 0 } },
          takeout: { count: q.takeoutCount ?? 0 },
          other: { desc: q.otherDesc ?? '' },
          weight: q.weight ?? 0,
        }
      : undefined;
    return this.quote(userId, {
      type,
      cargo,
      deliveryRequirement: {
        gender: q.gender,
        upstairs: q.upstairs,
        elevator: q.elevator,
        floors: q.floors,
      },
      startAddressId: q.startAddressId,
      endAddressId: q.endAddressId,
      startLatitude: q.startLatitude,
      startLongitude: q.startLongitude,
      endLatitude: q.endLatitude,
      endLongitude: q.endLongitude,
      bounty: q.bounty,
    });
  }

  async quote(userId: string, input: ErrandQuoteInput, now: Date = new Date()): Promise<ComputedPrice> {
    const type: 'ERRAND' | 'HELP' = input.type === 'HELP' ? 'HELP' : 'ERRAND';
    const rules = await this.pricing.getRules();
    const bountyFen = this.validateBounty(type, input.bounty);

    if (type === 'HELP') {
      return computeErrandPrice(rules, { type, distanceMeters: 0, bountyFen, now });
    }

    const cargo = normalizeCargoOrThrow(input.cargo);
    const requirement = normalizeRequirement(input.deliveryRequirement);
    const distanceMeters = await this.resolveDistance(userId, input);
    return computeErrandPrice(rules, {
      type,
      cargo,
      requirement,
      distanceMeters,
      bountyFen,
      now,
    });
  }

  private validateBounty(type: 'ERRAND' | 'HELP', bounty: number | undefined): number {
    if (bounty === undefined || bounty === null) {
      if (type === 'HELP') {
        throw new BizException(
          ERRAND_ERR.INVALID_INPUT,
          `代办小事悬赏金需在 ${ERRAND_MIN_BOUNTY}~${ERRAND_MAX_BOUNTY} 元之间`,
          HttpStatus.BAD_REQUEST,
        );
      }
      return 0;
    }
    if (typeof bounty !== 'number' || !Number.isFinite(bounty)) {
      throw new BizException(ERRAND_ERR.INVALID_INPUT, '悬赏金格式不正确', HttpStatus.BAD_REQUEST);
    }
    const fen = yuanToFen(bounty);
    if (fen < ERRAND_MIN_BOUNTY * 100 || fen > ERRAND_MAX_BOUNTY * 100) {
      throw new BizException(
        ERRAND_ERR.INVALID_INPUT,
        `悬赏金需在 ${ERRAND_MIN_BOUNTY}~${ERRAND_MAX_BOUNTY} 元之间`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return fen;
  }

  private async resolveDistance(userId: string, input: ErrandQuoteInput): Promise<number> {
    let start: { lat: number | null; lng: number | null } | null = null;
    let end: { lat: number | null; lng: number | null } | null = null;
    if (input.startAddressId) {
      const row = await this.addresses.findOwned(userId, input.startAddressId);
      start = { lat: toNum(row.latitude), lng: toNum(row.longitude) };
    } else if (typeof input.startLatitude === 'number' && typeof input.startLongitude === 'number') {
      start = { lat: input.startLatitude, lng: input.startLongitude };
    }
    if (input.endAddressId) {
      const row = await this.addresses.findOwned(userId, input.endAddressId);
      end = { lat: toNum(row.latitude), lng: toNum(row.longitude) };
    } else if (typeof input.endLatitude === 'number' && typeof input.endLongitude === 'number') {
      end = { lat: input.endLatitude, lng: input.endLongitude };
    }
    if (!start || !end) return 0;
    return haversineMeters(start.lat, start.lng, end.lat, end.lng);
  }

  // ===== 发布 / 支付 =====

  async createOrder(userId: string, dto: CreateErrandOrderDto) {
    this.payment.assertErrandPaymentAvailable();
    const type: 'ERRAND' | 'HELP' = dto.type === 'HELP' ? 'HELP' : 'ERRAND';
    const remark = dto.remark?.trim() ?? '';
    const privateInfo = this.normalizePrivateInfo(dto.privateInfo);

    if (type === 'HELP' && !remark) {
      throw new BizException(ERRAND_ERR.INVALID_INPUT, '请填写任务信息', HttpStatus.BAD_REQUEST);
    }

    let cargo: NormalizedCargo | null = null;
    let requirement: NormalizedRequirement;
    let startSnapshot: ErrandAddressSnapshot | null = null;
    let endSnapshot: ErrandAddressSnapshot | null = null;
    let distanceMeters = 0;

    if (type === 'ERRAND') {
      cargo = normalizeCargoOrThrow(dto.cargo);
      requirement = normalizeRequirement(dto.deliveryRequirement);
      if (!dto.startAddressId || !dto.endAddressId) {
        throw new BizException(ERRAND_ERR.ADDRESS_NOT_FOUND, '请选择取货和送达地址', HttpStatus.BAD_REQUEST);
      }
      const startRow = await this.addresses.findOwned(userId, dto.startAddressId);
      const endRow = await this.addresses.findOwned(userId, dto.endAddressId);
      startSnapshot = this.toAddressSnapshot(startRow);
      endSnapshot = this.toAddressSnapshot(endRow);
      distanceMeters = haversineMeters(
        startSnapshot.latitude,
        startSnapshot.longitude,
        endSnapshot.latitude,
        endSnapshot.longitude,
      );
    } else {
      requirement = normalizeRequirement(dto.deliveryRequirement);
    }

    // 内容安全：所有用户输入文本/图片必须过审；文本 msgSecCheck v2 必传真实 openid（AGENTS §8）
    // P25-04：开关开启时图片改走先发后审（订单创建后异步提交），关闭时保持同步 checkImage
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    const openid = await this.getUserOpenid(userId);
    const texts = [
      remark,
      privateInfo?.content ?? '',
      cargo?.type === 'other' ? cargo.otherDesc : '',
    ].filter((t) => !!t);
    for (const text of texts) {
      await this.moderation.checkText(text, openid);
    }
    const orderImages = (privateInfo?.images ?? []).filter((url): url is string => !!url);
    if (!asyncImageCheck) {
      for (const image of orderImages) {
        await this.moderation.checkImage(image);
      }
    }

    const rules = await this.pricing.getRules();
    const bountyFen = this.validateBounty(type, dto.bounty);
    const computed = computeErrandPrice(rules, {
      type,
      cargo,
      requirement,
      distanceMeters,
      bountyFen,
      now: new Date(),
    });
    if (computed.totalFen <= 0) {
      throw new BizException(ERRAND_ERR.PRICING_INVALID, '订单金额计算异常', HttpStatus.INTERNAL_SERVER_ERROR);
    }
    const amountDec = new Prisma.Decimal(computed.totalFen).div(100);
    const runnerIncomeDec = new Prisma.Decimal(computed.runnerIncomeFen).div(100);
    const bountyDec = new Prisma.Decimal(bountyFen).div(100);

    // 隐私收敛：跑腿单 remark 为私有备注不拼 summary；代办小事(HELP)的 remark 即公开任务描述需展示
    const summaryParts = [
      ERRAND_TYPE_TEXT[type],
      cargo ? cargoSummary(cargo) : '',
      startSnapshot?.addressName ?? '',
      endSnapshot?.addressName ?? '',
      type === 'HELP' ? remark : '',
    ].filter(Boolean);
    const summary = summaryParts.join(' ').slice(0, 500);
    const expiredHour = dto.expiredHour ?? 1;

    const order = await this.createOrderRowWithRetry({
      type: type === 'HELP' ? ErrandType.HELP : ErrandType.ERRAND,
      state: ErrandState.PENDING_PAY,
      authorId: userId,
      cargo: cargo ? (cargo as unknown as Prisma.InputJsonValue) : undefined,
      startPoint: startSnapshot ? (startSnapshot as unknown as Prisma.InputJsonValue) : undefined,
      endPoint: endSnapshot ? (endSnapshot as unknown as Prisma.InputJsonValue) : undefined,
      deliveryRequirement: requirement as unknown as Prisma.InputJsonValue,
      bounty: bountyDec,
      pricing: computed as unknown as Prisma.InputJsonValue,
      amount: amountDec,
      runnerIncome: runnerIncomeDec,
      remark: remark || null,
      privateInfo: privateInfo ? (privateInfo as unknown as Prisma.InputJsonValue) : undefined,
      summary,
      expiredHour,
    });
    if (asyncImageCheck && orderImages.length > 0) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'errand_order',
          bizId: order.id,
          openid,
          mediaUrls: orderImages,
          type: 'image',
        }),
      ).catch(() => undefined);
    }

    const payment = await this.payment.createErrandPaymentOrder({
      userId,
      errandOrderId: order.id,
      amount: amountDec,
    });
    await this.prisma.errandOrder.update({
      where: { id: order.id },
      data: { paymentOrderId: payment.paymentOrderId },
    });
    const fresh = await this.prisma.errandOrder.findUniqueOrThrow({ where: { id: order.id } });
    const detail = await this.buildDetailVo(fresh, userId);
    return { order: detail, payment };
  }

  async payOrder(userId: string, orderId: string) {
    const order = await this.prisma.errandOrder.findUnique({ where: { id: orderId } });
    if (!order || order.takenDownAt) {
      throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    }
    if (order.authorId !== userId) {
      throw new BizException(ERRAND_ERR.FORBIDDEN, '无权操作该订单', HttpStatus.FORBIDDEN);
    }
    if (order.state === ErrandState.CANCELLED) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单已取消，无法支付', HttpStatus.CONFLICT);
    }
    if (order.state !== ErrandState.PENDING_PAY) {
      const detail = await this.buildDetailVo(order, userId);
      return {
        order: detail,
        payment: { paymentOrderId: order.paymentOrderId, mockPaid: false, wxPayParams: null, alreadyPaid: true },
      };
    }
    const payment = await this.payment.payErrandOrder(userId, order.id);
    const fresh = await this.prisma.errandOrder.findUniqueOrThrow({ where: { id: order.id } });
    const detail = await this.buildDetailVo(fresh, userId);
    return { order: detail, payment };
  }

  // ===== 查询：大厅 / 我的 / 详情 / 数量 =====

  async hall(userId: string, query: ListErrandHallQueryDto) {
    await this.safeLazyExpire();
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const now = new Date();
    const where: Prisma.ErrandOrderWhereInput = {
      state: ErrandState.WAITING_TAKE,
      takenDownAt: null,
      authorId: { not: userId },
      AND: [
        { OR: [{ expireAt: null }, { expireAt: { gt: now } }] },
      ],
    };
    if (query.type) {
      where.type = query.type === 'HELP' ? ErrandType.HELP : ErrandType.ERRAND;
    }
    if (query.keyword?.trim()) {
      const kw = query.keyword.trim();
      // 隐私收敛：跑腿单 remark 不搜；代办小事(HELP) remark 为公开任务描述可搜
      where.OR = [
        { summary: { contains: kw, mode: 'insensitive' } },
        { orderNo: { contains: kw, mode: 'insensitive' } },
        ...(query.type === 'HELP' ? [{ remark: { contains: kw, mode: 'insensitive' as const } }] : []),
      ];
    }
    const rows = await this.prisma.errandOrder.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const profiles = await this.fetchProfiles(this.collectUserIds(page));
    return {
      list: page.map((row) => this.buildCardVo(row, userId, profiles)),
      nextCursor: hasMore ? page[page.length - 1]!.id : null,
      hasMore,
    };
  }

  async listMine(userId: string, query: ListMyErrandQueryDto) {
    await this.safeLazyExpire();
    const identity = query.identity ?? 'author';
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const where: Prisma.ErrandOrderWhereInput = identity === 'taker'
      ? { runnerId: userId }
      : { authorId: userId };
    if (query.state) where.state = query.state as ErrandState;
    const rows = await this.prisma.errandOrder.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const profiles = await this.fetchProfiles(this.collectUserIds(page));
    return {
      list: page.map((row) => this.buildCardVo(row, userId, profiles)),
      nextCursor: hasMore ? page[page.length - 1]!.id : null,
      hasMore,
    };
  }

  async activeCount(userId: string) {
    const [authorRows, takenRows] = await Promise.all([
      this.prisma.errandOrder.groupBy({
        by: ['state'],
        where: { authorId: userId, state: { in: ERRAND_ACTIVE_STATES } },
        _count: { _all: true },
      }),
      this.prisma.errandOrder.groupBy({
        by: ['state'],
        where: { runnerId: userId, state: { in: ERRAND_ACTIVE_STATES } },
        _count: { _all: true },
      }),
    ]);
    const toMap = (rows: Array<{ state: ErrandState; _count: { _all: number } }>) => {
      const byState: Record<string, number> = {};
      let total = 0;
      for (const row of rows) {
        byState[row.state] = row._count._all;
        total += row._count._all;
      }
      return { total, byState };
    };
    const authorActive = toMap(authorRows as Array<{ state: ErrandState; _count: { _all: number } }>);
    const takenActive = toMap(takenRows as Array<{ state: ErrandState; _count: { _all: number } }>);
    return {
      authorActive,
      takenActive,
      totalActive: authorActive.total + takenActive.total,
    };
  }

  async getDetail(userId: string, orderId: string) {
    await this.safeLazyExpire();
    const order = await this.prisma.errandOrder.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    }
    const isAuthor = order.authorId === userId;
    const isRunner = order.runnerId === userId;
    // 待支付订单仅发单人可见；被下架订单仅订单相关人员可见（防未支付/违规单信息外泄）
    if ((order.state === ErrandState.PENDING_PAY && !isAuthor) || (order.takenDownAt && !isAuthor && !isRunner)) {
      throw new BizException(ERRAND_ERR.HIDDEN, '订单不存在或已下架', HttpStatus.NOT_FOUND);
    }
    return this.buildDetailVo(order, userId, { isAuthor, isRunner });
  }

  async getContact(userId: string, orderId: string) {
    const order = await this.prisma.errandOrder.findUnique({ where: { id: orderId } });
    if (!order || order.takenDownAt) {
      throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    }
    const isAuthor = order.authorId === userId;
    const isRunner = order.runnerId === userId;
    if (!isAuthor && !isRunner) {
      throw new BizException(ERRAND_ERR.FORBIDDEN, '仅订单相关人员可查看联系方式', HttpStatus.FORBIDDEN);
    }
    if (!order.runnerId) {
      throw new BizException(ERRAND_ERR.CONTACT_UNAVAILABLE, '接单成功后才可查看对方联系方式', HttpStatus.FORBIDDEN);
    }
    if (isAuthor) {
      const runner = await this.prisma.errandRunner.findUnique({
        where: { userId: order.runnerId },
        select: { realName: true, phone: true },
      });
      const user = await this.prisma.user.findUnique({
        where: { id: order.runnerId },
        select: { nickname: true, phone: true },
      });
      return {
        role: 'runner',
        name: runner?.realName ?? user?.nickname ?? '接单员',
        phone: runner?.phone ?? user?.phone ?? null,
      };
    }
    const start = (order.startPoint ?? null) as Partial<ErrandAddressSnapshot> | null;
    const end = (order.endPoint ?? null) as Partial<ErrandAddressSnapshot> | null;
    const author = await this.prisma.user.findUnique({
      where: { id: order.authorId },
      select: { nickname: true, phone: true },
    });
    const contactAddr = start?.phone ? start : end;
    return {
      role: 'author',
      name: contactAddr?.username || author?.nickname || '发单人',
      phone: contactAddr?.phone ?? author?.phone ?? null,
    };
  }

  // ===== 状态流转 =====

  async takeOrder(userId: string, orderId: string) {
    await this.runners.requireActiveRunner(userId);
    const order = await this.prisma.errandOrder.findUnique({ where: { id: orderId } });
    if (!order || order.takenDownAt) {
      throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    }
    if (order.authorId === userId) {
      throw new BizException(ERRAND_ERR.CANNOT_TAKE_OWN, '不能接自己发布的订单', HttpStatus.BAD_REQUEST);
    }
    if (order.state !== ErrandState.WAITING_TAKE) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单当前状态不可接单', HttpStatus.CONFLICT);
    }
    const now = new Date();
    if (order.expireAt && order.expireAt.getTime() <= now.getTime()) {
      void this.expireOverdueOrders().catch(() => undefined);
      throw new BizException(ERRAND_ERR.EXPIRED, '订单已超时，无法接单', HttpStatus.CONFLICT);
    }
    // 性别要求（逆向：delivery_requirement.gender 1男/2女）
    if (order.type === ErrandType.ERRAND) {
      const req = normalizeRequirement(order.deliveryRequirement);
      const required = req.gender === 1 ? 'male' : req.gender === 2 ? 'female' : null;
      if (required) {
        const user = await this.prisma.user.findUnique({
          where: { id: userId },
          select: { gender: true },
        });
        if (!user?.gender) {
          throw new BizException(ERRAND_ERR.GENDER_MISMATCH, '该单有性别要求，请先完善性别信息', HttpStatus.BAD_REQUEST);
        }
        if (user.gender !== required) {
          throw new BizException(
            ERRAND_ERR.GENDER_MISMATCH,
            `该单仅限${required === 'male' ? '男' : '女'}生接单`,
            HttpStatus.BAD_REQUEST,
          );
        }
      }
    }
    const claimed = await this.prisma.errandOrder.updateMany({
      where: {
        id: orderId,
        state: ErrandState.WAITING_TAKE,
        runnerId: null,
        takenDownAt: null,
        OR: [{ expireAt: null }, { expireAt: { gt: now } }],
      },
      data: { state: ErrandState.WAITING_PICKUP, runnerId: userId, takenAt: now },
    });
    if (claimed.count !== 1) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单已被其他接单员抢走或状态已变更', HttpStatus.CONFLICT);
    }
    await this.notifyActor({
      actorUid: userId,
      targetUid: order.authorId,
      type: NotificationType.ERRAND_TAKEN,
      title: '跑腿 · 有新接单',
      content: (a) => `${a} 已接下你的跑腿单，等待取货`,
      orderId,
    });
    this.pushOrder(order.authorId, orderId, ErrandState.WAITING_PICKUP, order.orderNo);
    return this.reloadDetail(orderId, userId);
  }

  async pickUp(userId: string, orderId: string, image: string) {
    const order = await this.requireRunnerOrder(userId, orderId);
    if (order.state !== ErrandState.WAITING_PICKUP) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单当前状态不可确认取货', HttpStatus.CONFLICT);
    }
    // 取货凭证图片内容安全审核（P25-04 开关开启先发后审）
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (!asyncImageCheck) await this.moderation.checkImage(image);
    const openid = asyncImageCheck ? await this.getUserOpenid(userId) : undefined;
    const claimed = await this.prisma.errandOrder.updateMany({
      where: { id: orderId, runnerId: userId, state: ErrandState.WAITING_PICKUP },
      data: { state: ErrandState.DELIVERING, pickUpImage: image, pickUpTime: new Date() },
    });
    if (claimed.count !== 1) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
    }
    if (asyncImageCheck && image) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'errand_order',
          bizId: orderId,
          openid,
          mediaUrls: [image],
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    await this.notify({
      userId: order.authorId,
      type: NotificationType.ERRAND_PICKED,
      title: '跑腿 · 已取货',
      content: '接单员已确认取货，正在配送中',
      orderId,
    });
    this.pushOrder(order.authorId, orderId, ErrandState.DELIVERING, order.orderNo);
    return this.reloadDetail(orderId, userId);
  }

  async deliver(userId: string, orderId: string, image: string) {
    const order = await this.requireRunnerOrder(userId, orderId);
    if (order.state !== ErrandState.DELIVERING) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单当前状态不可确认送达', HttpStatus.CONFLICT);
    }
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (!asyncImageCheck) await this.moderation.checkImage(image);
    const openid = asyncImageCheck ? await this.getUserOpenid(userId) : undefined;
    const claimed = await this.prisma.errandOrder.updateMany({
      where: { id: orderId, runnerId: userId, state: ErrandState.DELIVERING },
      data: { state: ErrandState.WAITING_CONFIRM, deliveryImage: image, deliveryTime: new Date() },
    });
    if (claimed.count !== 1) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
    }
    if (asyncImageCheck && image) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'errand_order',
          bizId: orderId,
          openid,
          mediaUrls: [image],
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    await this.notify({
      userId: order.authorId,
      type: NotificationType.ERRAND_DELIVERED,
      title: '跑腿 · 已送达',
      content: '接单员已送达，请确认收货',
      orderId,
    });
    this.pushOrder(order.authorId, orderId, ErrandState.WAITING_CONFIRM, order.orderNo);
    return this.reloadDetail(orderId, userId);
  }

  async confirmOrder(userId: string, orderId: string) {
    await this.safeLazyExpire();
    const order = await this.prisma.errandOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    if (order.authorId !== userId) {
      throw new BizException(ERRAND_ERR.FORBIDDEN, '仅发单人可确认完成', HttpStatus.FORBIDDEN);
    }
    if (order.state !== ErrandState.WAITING_CONFIRM) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单当前状态不可确认收货', HttpStatus.CONFLICT);
    }
    if (!order.runnerId) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单缺少接单员，无法结算', HttpStatus.CONFLICT);
    }
    const now = new Date();
    const runnerId = order.runnerId;
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.errandOrder.updateMany({
        where: { id: orderId, authorId: userId, state: ErrandState.WAITING_CONFIRM },
        data: {
          state: ErrandState.COMPLETED,
          finishTime: now,
          settled: true,
          settledAt: now,
        },
      });
      if (claimed.count !== 1) {
        throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
      }
      await this.wallet.settleIncomeInTx(tx, {
        runnerId,
        orderId,
        amount: order.runnerIncome,
      });
    });
    const income = formatMoney(order.runnerIncome);
    await this.notify({
      userId: runnerId,
      type: NotificationType.ERRAND_COMPLETED,
      title: '跑腿 · 订单已完成',
      content: `发单人已确认收货，¥${income} 已结算到钱包`,
      orderId,
    });
    this.pushOrder(runnerId, orderId, ErrandState.COMPLETED, order.orderNo);
    return this.reloadDetail(orderId, userId);
  }

  async cancelOrder(userId: string, orderId: string, reasonInput?: string) {
    const order = await this.prisma.errandOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    const isAuthor = order.authorId === userId;
    const isRunner = order.runnerId === userId;
    if (!isAuthor && !isRunner) {
      throw new BizException(ERRAND_ERR.FORBIDDEN, '无权操作该订单', HttpStatus.FORBIDDEN);
    }
    const allowed = isAuthor ? ERRAND_AUTHOR_CANCEL_STATES : ERRAND_RUNNER_CANCEL_STATES;
    if (!allowed.includes(order.state)) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单当前状态不可取消', HttpStatus.CONFLICT);
    }
    const reason = reasonInput?.trim() || (isAuthor ? '发单人取消订单' : '接单员取消订单');
    const claimed = await this.prisma.errandOrder.updateMany({
      where: {
        id: orderId,
        state: order.state,
        ...(isAuthor ? { authorId: userId } : { runnerId: userId }),
      },
      data: {
        state: ErrandState.CANCELLED,
        cancelTime: new Date(),
        cancelReason: reason,
        closedBy: userId,
      },
    });
    if (claimed.count !== 1) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
    }
    let refund: { status: string; refundStatus: string | null } | null = null;
    try {
      refund = await this.payment.refundErrandOrder(order.id, `跑腿订单取消：${reason}`);
    } catch (e) {
      this.logger.error(
        `errand refund failed for order=${order.id}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const counterpart = isAuthor ? order.runnerId : order.authorId;
    const refundSettled = refund?.refundStatus === 'SUCCESS' || refund?.status === 'REFUNDED' || refund?.status === 'CLOSED';
    const paidBeforeCancel = order.state !== ErrandState.PENDING_PAY;
    const refundText = !paidBeforeCancel ? '' : refundSettled ? '，已支付金额原路退回' : '，退款处理中，请留意到账通知';
    if (counterpart) {
      await this.notify({
        userId: counterpart,
        type: NotificationType.ERRAND_CANCELLED,
        title: '跑腿 · 订单已取消',
        content: `订单已取消（${reason}）${refundText}`,
        orderId,
      });
      this.pushOrder(counterpart, orderId, ErrandState.CANCELLED, order.orderNo);
    }
    const detail = await this.reloadDetail(orderId, userId);
    return {
      ...detail,
      refundStatus: refund?.status ?? 'NONE',
      refundDetailStatus: refund?.refundStatus ?? null,
    };
  }

  async requestClose(userId: string, orderId: string, reason: string, image?: string) {
    const order = await this.prisma.errandOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    const isAuthor = order.authorId === userId;
    const isRunner = order.runnerId === userId;
    if (!isAuthor && !isRunner) {
      throw new BizException(ERRAND_ERR.FORBIDDEN, '无权操作该订单', HttpStatus.FORBIDDEN);
    }
    const allowed = isAuthor ? ERRAND_AUTHOR_CLOSE_STATES : ERRAND_RUNNER_CLOSE_STATES;
    if (!allowed.includes(order.state)) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单当前状态不可申请关闭', HttpStatus.CONFLICT);
    }
    const trimmed = reason.trim();
    if (!trimmed) {
      throw new BizException(ERRAND_ERR.INVALID_INPUT, '请填写申请关闭订单原因', HttpStatus.BAD_REQUEST);
    }
    const openid = await this.getUserOpenid(userId);
    await this.moderation.checkText(trimmed, openid);
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (image && !asyncImageCheck) await this.moderation.checkImage(image);
    const claimed = await this.prisma.errandOrder.updateMany({
      where: {
        id: orderId,
        state: order.state,
        ...(isAuthor ? { authorId: userId } : { runnerId: userId }),
      },
      data: {
        state: ErrandState.CLOSE_AUDIT,
        closePrevState: order.state,
        closeReason: trimmed,
        closeImage: image ?? null,
        closedBy: userId,
      },
    });
    if (claimed.count !== 1) {
      throw new BizException(ERRAND_ERR.STATE_CONFLICT, '订单状态已变更，请刷新后重试', HttpStatus.CONFLICT);
    }
    if (asyncImageCheck && image) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'errand_order',
          bizId: orderId,
          openid,
          mediaUrls: [image],
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    const counterpart = isAuthor ? order.runnerId : order.authorId;
    if (counterpart) {
      await this.notify({
        userId: counterpart,
        type: NotificationType.ERRAND_CLOSE,
        title: '跑腿 · 关闭订单申请',
        content: `对方申请关闭订单：${trimmed}，等待平台审核`,
        orderId,
      });
      this.pushOrder(counterpart, orderId, ErrandState.CLOSE_AUDIT, order.orderNo);
    }
    return this.reloadDetail(orderId, userId);
  }

  // 超时未接单自动取消并退款（定时任务 + 惰性触发；幂等：state 声明式领取）
  async expireOverdueOrders(limit = 20): Promise<number> {
    const now = new Date();
    const overdue = await this.prisma.errandOrder.findMany({
      where: { state: ErrandState.WAITING_TAKE, expireAt: { lte: now } },
      orderBy: { expireAt: 'asc' },
      take: limit,
      select: { id: true, authorId: true, orderNo: true },
    });
    let handled = 0;
    for (const row of overdue) {
      try {
        const claimed = await this.prisma.errandOrder.updateMany({
          where: { id: row.id, state: ErrandState.WAITING_TAKE, expireAt: { lte: now } },
          data: {
            state: ErrandState.CANCELLED,
            cancelTime: new Date(),
            cancelReason: '超时未接单，系统自动取消',
            closedBy: 'system',
          },
        });
        if (claimed.count !== 1) continue;
        handled += 1;
        let refundSettled = false;
        try {
          const refundResult = await this.payment.refundErrandOrder(row.id, '超时未接单自动退款');
          refundSettled = refundResult.refundStatus === 'SUCCESS' || refundResult.status === 'REFUNDED' || refundResult.status === 'CLOSED';
        } catch (e) {
          this.logger.error(
            `errand auto-refund failed for order=${row.id}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
        await this.notify({
          userId: row.authorId,
          type: NotificationType.ERRAND_CANCELLED,
          title: '跑腿 · 订单已取消',
          content: refundSettled ? '你的跑腿单超时未接单，已自动取消，支付金额原路退回' : '你的跑腿单超时未接单，已自动取消，退款处理中，请留意到账通知',
          orderId: row.id,
        });
        this.pushOrder(row.authorId, row.id, ErrandState.CANCELLED, row.orderNo);
      } catch (e) {
        this.logger.warn(
          `errand expire order=${row.id} failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    return handled;
  }

  private async safeLazyExpire(): Promise<void> {
    try {
      await this.expireOverdueOrders(5);
    } catch (e) {
      this.logger.warn(`errand lazy expire skipped: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ===== VO 组装 / 脱敏 =====

  async buildDetailVo(
    order: ErrandOrder,
    viewerId: string,
    flags?: { isAuthor: boolean; isRunner: boolean },
  ) {
    const isAuthor = flags?.isAuthor ?? order.authorId === viewerId;
    const isRunner = flags?.isRunner ?? order.runnerId === viewerId;
    const isRelated = isAuthor || isRunner;
    const ids = [order.authorId, order.runnerId].filter((id): id is string => !!id);
    const profiles = await this.fetchProfiles(ids);
    const state = order.state;
    return {
      id: order.id,
      orderNo: order.orderNo,
      type: order.type,
      typeText: ERRAND_TYPE_TEXT[order.type],
      state,
      stateText: ERRAND_STATE_TEXT[state],
      stateCode: ERRAND_STATE_CODE[state],
      isAuthor,
      isRunner,
      isRelated,
      author: profiles.get(order.authorId) ?? { id: order.authorId, nickname: '', avatarUrl: null },
      runner: order.runnerId ? (profiles.get(order.runnerId) ?? { id: order.runnerId, nickname: '', avatarUrl: null }) : null,
      cargo: order.type === ErrandType.ERRAND ? (order.cargo ?? null) : null,
      deliveryRequirement: order.deliveryRequirement ?? null,
      startPoint: this.serializeAddress(order.startPoint, isRelated),
      endPoint: this.serializeAddress(order.endPoint, isRelated),
      // 隐私收敛：跑腿单 remark 仅发单人与接单员可见；代办小事(HELP) remark 为公开任务描述
      remark: isRelated || order.type === ErrandType.HELP ? order.remark : null,
      privateInfo: isRelated ? (order.privateInfo ?? null) : null,
      pricing: order.pricing ?? null,
      amount: formatMoney(order.amount),
      bounty: formatMoney(order.bounty),
      runnerIncome: isRelated ? formatMoney(order.runnerIncome) : null,
      summary: order.summary,
      expiredHour: order.expiredHour,
      expireAt: order.expireAt?.toISOString() ?? null,
      paidAt: order.paidAt?.toISOString() ?? null,
      takenAt: order.takenAt?.toISOString() ?? null,
      pickUpImage: isRelated ? order.pickUpImage : null,
      pickUpTime: isRelated ? (order.pickUpTime?.toISOString() ?? null) : null,
      deliveryImage: isRelated ? order.deliveryImage : null,
      deliveryTime: isRelated ? (order.deliveryTime?.toISOString() ?? null) : null,
      finishTime: order.finishTime?.toISOString() ?? null,
      cancelTime: order.cancelTime?.toISOString() ?? null,
      cancelReason: isRelated ? order.cancelReason : null,
      closeReason: isRelated ? order.closeReason : null,
      closeImage: isRelated ? order.closeImage : null,
      closeReviewNote: isRelated ? order.closeReviewNote : null,
      settled: order.settled,
      paymentOrderId: isAuthor ? order.paymentOrderId : null,
      takenDownAt: order.takenDownAt?.toISOString() ?? null,
      takenDownReason: isRelated ? order.takenDownReason : null,
      contactAvailable:
        isRelated
        && !!order.runnerId
        && state !== ErrandState.PENDING_PAY
        && !order.takenDownAt,
      canPay: isAuthor && state === ErrandState.PENDING_PAY && !order.takenDownAt,
      canCancel:
        !order.takenDownAt
        && ((isAuthor && ERRAND_AUTHOR_CANCEL_STATES.includes(state))
          || (isRunner && ERRAND_RUNNER_CANCEL_STATES.includes(state))),
      canTake: !isAuthor && !order.runnerId && state === ErrandState.WAITING_TAKE && !order.takenDownAt,
      canPickUp: isRunner && state === ErrandState.WAITING_PICKUP,
      canDeliver: isRunner && state === ErrandState.DELIVERING,
      canConfirm: isAuthor && state === ErrandState.WAITING_CONFIRM,
      canClose:
        !order.takenDownAt
        && ((isAuthor && ERRAND_AUTHOR_CLOSE_STATES.includes(state))
          || (isRunner && ERRAND_RUNNER_CLOSE_STATES.includes(state))),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };
  }

  // 列表卡片统一脱敏：手机号/详细地址/联系人仅在详情页按关系返回，列表恒不返回
  buildCardVo(order: ErrandOrder, viewerId: string, profiles: Map<string, UserProfile>) {
    const isAuthor = order.authorId === viewerId;
    const isRunner = order.runnerId === viewerId;
    return {
      id: order.id,
      orderNo: order.orderNo,
      type: order.type,
      typeText: ERRAND_TYPE_TEXT[order.type],
      state: order.state,
      stateText: ERRAND_STATE_TEXT[order.state],
      stateCode: ERRAND_STATE_CODE[order.state],
      isAuthor,
      isRunner,
      summary: order.summary,
      cargo: order.type === ErrandType.ERRAND ? (order.cargo ?? null) : null,
      deliveryRequirement: order.deliveryRequirement ?? null,
      startPoint: this.serializeAddress(order.startPoint, false),
      endPoint: this.serializeAddress(order.endPoint, false),
      amount: formatMoney(order.amount),
      bounty: formatMoney(order.bounty),
      author: profiles.get(order.authorId) ?? { id: order.authorId, nickname: '', avatarUrl: null },
      runner: order.runnerId ? (profiles.get(order.runnerId) ?? null) : null,
      expireAt: order.expireAt?.toISOString() ?? null,
      createdAt: order.createdAt.toISOString(),
      takenDownAt: order.takenDownAt?.toISOString() ?? null,
    };
  }

  private serializeAddress(raw: unknown, full: boolean) {
    if (!raw || typeof raw !== 'object') return null;
    const a = raw as Partial<ErrandAddressSnapshot>;
    if (!full) {
      return {
        username: '',
        gender: 0,
        phone: '',
        addressName: a.addressName ?? '',
        address: '',
        detail: '',
        latitude: null,
        longitude: null,
      };
    }
    return {
      username: a.username ?? '',
      gender: typeof a.gender === 'number' ? a.gender : 0,
      phone: a.phone ?? '',
      addressName: a.addressName ?? '',
      address: a.address ?? '',
      detail: a.detail ?? '',
      latitude: typeof a.latitude === 'number' ? a.latitude : null,
      longitude: typeof a.longitude === 'number' ? a.longitude : null,
    };
  }

  // ===== 私有辅助 =====

  private toAddressSnapshot(row: {
    username: string;
    gender: number;
    phone: string;
    addressName: string;
    address: string;
    detail: string;
    latitude: unknown;
    longitude: unknown;
  }): ErrandAddressSnapshot {
    return {
      username: row.username,
      gender: row.gender,
      phone: row.phone,
      addressName: row.addressName,
      address: row.address,
      detail: row.detail,
      latitude: toNum(row.latitude),
      longitude: toNum(row.longitude),
    };
  }

  private normalizePrivateInfo(raw: { content?: string; images?: string[] } | undefined) {
    if (!raw) return null;
    const content = raw.content?.trim() ?? '';
    const images = Array.isArray(raw.images) ? raw.images.filter(Boolean) : [];
    if (!content && images.length === 0) return null;
    return { content, images };
  }

  private async createOrderRowWithRetry(
    data: Omit<Prisma.ErrandOrderUncheckedCreateInput, 'orderNo'>,
  ): Promise<ErrandOrder> {
    let lastError: unknown;
    for (let i = 0; i < 3; i += 1) {
      try {
        return await this.prisma.errandOrder.create({
          data: { ...data, orderNo: this.generateOrderNo() },
        });
      } catch (e) {
        lastError = e;
        const isUnique = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
        if (!isUnique) throw e;
      }
    }
    throw lastError;
  }

  private generateOrderNo(): string {
    const shanghai = new Date(Date.now() + 8 * 3_600_000);
    const stamp = shanghai.toISOString().replace(/\D/g, '').slice(0, 14);
    const rand = String(randomInt(0, 10_000)).padStart(4, '0');
    return `PT${stamp}${rand}`;
  }

  private async getUserOpenid(userId: string): Promise<string | undefined> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { openid: true },
    });
    return user?.openid ?? undefined;
  }

  private collectUserIds(rows: ErrandOrder[]): string[] {
    const ids = new Set<string>();
    for (const row of rows) {
      ids.add(row.authorId);
      if (row.runnerId) ids.add(row.runnerId);
    }
    return [...ids];
  }

  private async fetchProfiles(ids: string[]): Promise<Map<string, UserProfile>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, nickname: true, avatarUrl: true },
    });
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async requireRunnerOrder(userId: string, orderId: string): Promise<ErrandOrder> {
    const order = await this.prisma.errandOrder.findUnique({ where: { id: orderId } });
    if (!order) throw new BizException(ERRAND_ERR.ORDER_NOT_FOUND, '订单不存在', HttpStatus.NOT_FOUND);
    if (order.authorId === userId) {
      throw new BizException(ERRAND_ERR.FORBIDDEN, '发单人不能执行接单员操作', HttpStatus.FORBIDDEN);
    }
    if (order.runnerId !== userId) {
      throw new BizException(ERRAND_ERR.FORBIDDEN, '仅接单员可执行该操作', HttpStatus.FORBIDDEN);
    }
    return order;
  }

  private async reloadDetail(orderId: string, viewerId: string) {
    const fresh = await this.prisma.errandOrder.findUniqueOrThrow({ where: { id: orderId } });
    return this.buildDetailVo(fresh, viewerId);
  }

  private async notify(params: {
    userId: string;
    type: string;
    title: string;
    content: string;
    orderId: string;
  }): Promise<void> {
    try {
      await this.notification.create({
        userId: params.userId,
        type: params.type,
        title: params.title,
        content: params.content,
        targetType: 'errand_order',
        targetId: params.orderId,
      });
    } catch (e) {
      this.logger.warn(`notify errand failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async notifyActor(params: {
    actorUid: string;
    targetUid: string;
    type: string;
    title: string;
    content: (actor: string) => string;
    orderId: string;
  }): Promise<void> {
    try {
      await this.notification.createFromActor({
        actorUid: params.actorUid,
        targetUid: params.targetUid,
        type: params.type,
        title: params.title,
        content: params.content,
        targetType: 'errand_order',
        targetId: params.orderId,
      });
    } catch (e) {
      this.logger.warn(`notify errand actor failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private pushOrder(userId: string, orderId: string, state: ErrandState, orderNo: string): void {
    try {
      this.gateway?.sendToUser(userId, {
        type: 'errand_order',
        orderId,
        orderNo,
        state,
        stateText: ERRAND_STATE_TEXT[state],
      });
    } catch {
      /* 实时推送失败不影响主流程，离线靠通知/接口刷新 */
    }
  }
}
