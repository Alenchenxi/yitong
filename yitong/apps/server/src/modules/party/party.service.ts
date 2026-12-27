import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import {
  PartyMemberRole,
  PartyMemberStatus,
  PartyState,
  PointSource,
  Prisma,
  PublicationScope,
} from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import {
  computeAge,
  computeSincerity,
  normalizeHobbies,
} from '../../common/profile/profile.util';
import { PrismaService } from '../../prisma/prisma.service';
import { ChatService } from '../chat/chat.service';
import { CommunityService } from '../community/community.service';
import { ModerationService } from '../moderation/moderation.service';
import { NotificationService } from '../notification/notification.service';
import { PointsService } from '../points/points.service';
import { POINTS_ERR } from '../points/points.constants';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import {
  PARTY_CONFIG_DEFAULTS,
  PARTY_CONFIG_KEYS,
  PARTY_CHATS_FORMS,
  PARTY_DEFAULT_CHAT_MODE,
  PARTY_DEFAULT_CHATS_FORM,
  PARTY_DEFAULT_FEMALE,
  PARTY_DEFAULT_FREE_TOTAL,
  PARTY_DEFAULT_MALE,
  PARTY_ERR,
  PARTY_MAX_REFRESH_TIMES,
  PARTY_MAX_SUPPLEMENTS,
  PARTY_MAX_TOTAL,
  PARTY_SUPPLEMENT_RATE_LIMIT,
  PARTY_MIN_TOTAL,
  PARTY_TAGS,
  findPartyTag,
  isFreeCostTag,
  partyGenderOf,
  type PartyChatsFormValue,
} from './party.constants';
import type {
  CreatePartyCommentDto,
  CreatePartyDto,
  CreatePartySupplementDto,
  JoinPartyDto,
  ListJoinedPartiesDto,
  ListPartiesDto,
  SendPartyChatDto,
  UpdatePartyDto,
  UpdatePartySupplementDto,
} from './dto';
import type {
  PartyBannerVo,
  PartyCardVo,
  PartyChatMessageVo,
  PartyCommentVo,
  PartyConfigVo,
  PartyDetailVo,
  PartyListResult,
  PartyMessagesResult,
  PartyProfileCardVo,
  PartySeatVo,
  PartySupplementVo,
  PartyTagVo,
} from './types';

// 通知类型（全部 party_ 前缀 → P9 互动消息「攒局消息」分组）
export const PARTY_NOTIFY = {
  JOIN: 'party_join',
  EXIT: 'party_exit',
  KICK: 'party_kick',
  COMMENT: 'party_comment',
  REPLY: 'party_reply',
  CHAT: 'party_chat',
  START: 'party_start',
  DISBAND: 'party_disband',
  SUPPLEMENT: 'party_supplement',
} as const;

const HOST_SELECT = {
  id: true,
  nickname: true,
  avatarUrl: true,
  gender: true,
  birthday: true,
  height: true,
  weight: true,
  hometown: true,
  mbti: true,
  hobbies: true,
  signature: true,
} satisfies Prisma.UserSelect;

const MEMBER_USER_SELECT = {
  id: true,
  nickname: true,
  avatarUrl: true,
  gender: true,
  birthday: true,
  height: true,
  weight: true,
  hometown: true,
  mbti: true,
  hobbies: true,
  signature: true,
} satisfies Prisma.UserSelect;

const PARTY_INCLUDE = {
  host: { select: HOST_SELECT },
  members: {
    include: { user: { select: MEMBER_USER_SELECT } },
    orderBy: { seatNo: 'asc' },
  },
  supplements: {
    include: { author: { select: { id: true, nickname: true, avatarUrl: true } } },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.PartyInclude;

type PartyWithRelations = Prisma.PartyGetPayload<{ include: typeof PARTY_INCLUDE }>;
type UserProfileLite = PartyWithRelations['host'];

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
// 距上次更新 ≤ 1 天按相对时间，更早显示月日
function formatTimeText(date: Date, now = new Date()): string {
  const diff = now.getTime() - date.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 24 * 3600_000) return `${Math.floor(diff / 3600_000)}小时前`;
  const shifted = new Date(date.getTime() + SHANGHAI_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  const sameYear = date.getFullYear() === now.getFullYear();
  const md = `${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
  return sameYear ? md : `${shifted.getUTCFullYear()}-${md}`;
}

function formatDateTimeText(date: Date): string {
  return formatTimeText(date);
}

function avatarTextOf(nickname: string | null | undefined): string {
  const trimmed = (nickname ?? '').trim();
  return trimmed ? trimmed.slice(0, 1) : '聚';
}

function genderSymbol(gender: string | null | undefined): string {
  if (gender === 'male') return '♂';
  if (gender === 'female') return '♀';
  return '·';
}

function seatTextOf(seatNo: number): string {
  if (seatNo === 0) return '局长';
  const n = seatNo + 1;
  return n >= 10 ? String(n) : `0${n}`;
}

@Injectable()
export class PartyService {
  private readonly logger = new Logger(PartyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly community: CommunityService,
    private readonly moderation: ModerationService,
    private readonly chat: ChatService,
    private readonly points: PointsService,
    private readonly notification: NotificationService,
    // 举报归属 scope：按局长（host）的发布者身份解析（平台管理员 PLATFORM / 普通用户 COMMUNITY）
    @Optional() private readonly publication?: PublicationPolicyService,
  ) {}

  // ===== 配置 =====

  async getConfig(): Promise<PartyConfigVo & { bannerUrl: string; bannerTitle: string }> {
    const rows = await this.prisma.appConfig.findMany({
      where: { key: { in: Object.values(PARTY_CONFIG_KEYS) } },
      select: { key: true, value: true },
    });
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const num = (key: string, fallback: number, min = 0): number => {
      const v = map.get(key);
      if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
      const n = Math.floor(v);
      return n >= min ? n : fallback;
    };
    const str = (key: string, fallback: string): string => {
      const v = map.get(key);
      return typeof v === 'string' ? v : fallback;
    };
    return {
      publishCost: num(PARTY_CONFIG_KEYS.PUBLISH_COST, PARTY_CONFIG_DEFAULTS.publishCost),
      extraCost: num(PARTY_CONFIG_KEYS.EXTRA_COST, PARTY_CONFIG_DEFAULTS.extraCost),
      refreshCost: num(PARTY_CONFIG_KEYS.REFRESH_COST, PARTY_CONFIG_DEFAULTS.refreshCost),
      earlyLeaveCost: num(PARTY_CONFIG_KEYS.EARLY_LEAVE_COST, PARTY_CONFIG_DEFAULTS.earlyLeaveCost),
      leaveFreeHours: num(PARTY_CONFIG_KEYS.LEAVE_FREE_HOURS, PARTY_CONFIG_DEFAULTS.leaveFreeHours, 1),
      bannerUrl: str(PARTY_CONFIG_KEYS.BANNER_URL, PARTY_CONFIG_DEFAULTS.bannerUrl),
      bannerTitle: str(PARTY_CONFIG_KEYS.BANNER_TITLE, PARTY_CONFIG_DEFAULTS.bannerTitle),
    };
  }

  async getMeta(uid?: string, communityId?: string): Promise<{ tags: PartyTagVo[]; config: PartyConfigVo }> {
    const cfg = await this.getConfig();
    let counts = new Map<number, number>();
    try {
      const cid = uid ? await this.community.resolveFeedCommunityId(uid, communityId) : undefined;
      const grouped = await this.prisma.party.groupBy({
        by: ['tagId'],
        where: { state: PartyState.OPEN, ...(cid ? { communityId: cid } : {}) },
        _count: { _all: true },
      });
      counts = new Map(grouped.map((g) => [g.tagId, g._count._all]));
    } catch {
      // 统计失败不影响标签展示（计数回落 0）
    }
    return {
      tags: PARTY_TAGS.map((t) => ({ ...t, count: counts.get(t.id) ?? 0 })),
      config: {
        publishCost: cfg.publishCost,
        extraCost: cfg.extraCost,
        refreshCost: cfg.refreshCost,
        earlyLeaveCost: cfg.earlyLeaveCost,
        leaveFreeHours: cfg.leaveFreeHours,
      },
    };
  }

  async getBanner(): Promise<PartyBannerVo> {
    const cfg = await this.getConfig();
    return {
      title: cfg.bannerTitle || PARTY_CONFIG_DEFAULTS.bannerTitle,
      imageUrl: cfg.bannerUrl,
      detailUrl: cfg.bannerUrl,
    };
  }

  async getStats(uid: string, communityId?: string): Promise<{ gatheredCount: number; partyCount: number }> {
    const cid = await this.community.resolveFeedCommunityId(uid, communityId);
    const [agg, partyCount] = await Promise.all([
      this.prisma.party.aggregate({
        where: { communityId: cid, state: { not: PartyState.DISBANDED } },
        _sum: { memberCount: true },
      }),
      this.prisma.party.count({ where: { communityId: cid, state: { not: PartyState.DISBANDED } } }),
    ]);
    return { gatheredCount: agg._sum.memberCount ?? 0, partyCount };
  }

  // ===== 列表 / 搜索 / 我加入的 =====

  async list(uid: string, dto: ListPartiesDto): Promise<PartyListResult<PartyCardVo>> {
    const cid = await this.community.resolveFeedCommunityId(uid, dto.communityId);
    const page = dto.page ?? 1;
    const pageSize = dto.pageSize ?? 20;
    const keyword = (dto.keyword ?? '').trim();
    const freeOnly = dto.free === '1' || dto.free === 'true';
    const where: Prisma.PartyWhereInput = {
      communityId: cid,
      state: PartyState.OPEN,
    };
    if (dto.tagId && dto.tagId > 0) where.tagId = dto.tagId;
    if (keyword) {
      where.OR = [
        { content: { contains: keyword, mode: 'insensitive' } },
        { host: { nickname: { contains: keyword, mode: 'insensitive' } } },
      ];
    }
    const rows = await this.prisma.party.findMany({
      where,
      include: PARTY_INCLUDE,
      orderBy: [{ refreshedAt: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    let cards = rows.map((p) => this.toCard(p, uid));
    if (freeOnly) cards = cards.filter((c) => c.missingTotal > 0);
    if (dto.gender === 1 || dto.gender === 2) {
      cards = cards.filter((c) =>
        c.genderFree
          ? c.missingTotal > 0
          : dto.gender === 1
            ? c.missingMale > 0 || c.isIn
            : c.missingFemale > 0 || c.isIn,
      );
    }
    const total = cards.length;
    const start = (page - 1) * pageSize;
    return {
      list: cards.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      hasMore: start + pageSize < total,
    };
  }

  async listJoined(uid: string, dto: ListJoinedPartiesDto): Promise<PartyListResult<PartyCardVo>> {
    const cid = await this.community.resolveFeedCommunityId(uid, dto.communityId);
    const page = dto.page ?? 1;
    const pageSize = dto.pageSize ?? 20;
    const where: Prisma.PartyWhereInput = {
      communityId: cid,
      state: { in: [PartyState.OPEN, PartyState.START] },
      members: { some: { userId: uid, status: PartyMemberStatus.ACTIVE } },
    };
    if (dto.tagId && dto.tagId > 0) where.tagId = dto.tagId;
    const rows = await this.prisma.party.findMany({
      where,
      include: PARTY_INCLUDE,
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    const cards = rows.map((p) => this.toCard(p, uid));
    const total = cards.length;
    const start = (page - 1) * pageSize;
    return {
      list: cards.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      hasMore: start + pageSize < total,
    };
  }

  // ===== P24-07b 用户级攒局消息提示方式（DOT 红点 / NUM 数字 / NONE 不显示）=====

  async getChatForm(uid: string): Promise<{ chatForm: PartyChatsFormValue }> {
    return { chatForm: await this.getChatFormValue(uid) };
  }

  async updateChatForm(uid: string, chatForm: PartyChatsFormValue): Promise<{ chatForm: PartyChatsFormValue }> {
    // 白名单兜底（DTO 已校验 IsIn，服务层再防直接调用写入非法值）
    if (!PARTY_CHATS_FORMS.includes(chatForm)) throw new BizException(...PARTY_ERR.CHAT_FORM_INVALID);
    const updated = await this.prisma.user.update({
      where: { id: uid },
      data: { partyChatsForm: chatForm },
      select: { partyChatsForm: true },
    });
    return { chatForm: updated.partyChatsForm };
  }

  private async getChatFormValue(uid: string): Promise<PartyChatsFormValue> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { partyChatsForm: true },
    });
    return user?.partyChatsForm ?? PARTY_DEFAULT_CHATS_FORM;
  }

  // ===== 详情 =====

  async detail(uid: string, id: string): Promise<PartyDetailVo> {
    const party = await this.prisma.party.findUnique({ where: { id }, include: PARTY_INCLUDE });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    const chatForm = await this.getChatFormValue(uid);
    return this.toDetail(party, uid, chatForm);
  }

  private async getPartyOrThrow(id: string): Promise<PartyWithRelations> {
    const party = await this.prisma.party.findUnique({ where: { id }, include: PARTY_INCLUDE });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    return party;
  }

  // ===== 发布 / 修改 =====

  async create(uid: string, dto: CreatePartyDto): Promise<{ id: string; cost: number; balance: number | null }> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, openid: true, nickname: true, gender: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    const hostGender = partyGenderOf(user.gender);
    if (!hostGender) throw new BizException(...PARTY_ERR.PROFILE_INCOMPLETE);

    const tag = findPartyTag(dto.tagId);
    if (!tag) throw new BizException(72016, '活动主题不存在', HttpStatus.BAD_REQUEST);

    const content = dto.content.trim();
    if (!content) throw new BizException(...PARTY_ERR.CONTENT_EMPTY);
    const images = (dto.images ?? []).map((url) => url.trim()).filter(Boolean);
    const locationName = dto.locationName?.trim() || null;
    const addressDetail = dto.addressDetail?.trim() || null;

    // 内容安全（红线）：先取 openid 再 checkText/checkImage（含位置字段）
    // P25-04：开关开启时图片改走先发后审（创建后异步提交），关闭时保持同步 checkImage
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    await this.moderation.checkText(content, user.openid);
    if (locationName) await this.moderation.checkText(locationName, user.openid);
    if (addressDetail) await this.moderation.checkText(addressDetail, user.openid);
    if (!asyncImageCheck) {
      for (const url of images) await this.moderation.checkImage(url);
    }

    const genderFree = !!dto.genderFree;
    const { male, female, total } = this.normalizeCounts({
      genderFree,
      male: dto.male,
      female: dto.female,
      total: dto.total,
      hostGender,
    });

    const cfg = await this.getConfig();
    const extra = this.calcExtraCost(tag.name, genderFree, total, male, female, null);
    const cost = cfg.publishCost + (extra ? cfg.extraCost : 0);
    if (cost > 0) {
      const summary = await this.points.getSummary(uid);
      if (summary.balance < cost) throw new BizException(...POINTS_ERR.INSUFFICIENT);
    }

    const communityId = await this.community.getActiveCommunityId(uid);
    const created = await this.prisma.$transaction(async (tx) => {
      const party = await tx.party.create({
        data: {
          communityId,
          hostId: uid,
          tagId: tag.id,
          tagName: tag.name,
          content,
          images,
          locationName,
          addressDetail,
          latitude: dto.latitude ?? null,
          longitude: dto.longitude ?? null,
          genderFree,
          chatMode: dto.chatMode ?? PARTY_DEFAULT_CHAT_MODE,
          total,
          male,
          female,
          memberCount: 1,
          maleCount: hostGender === 'male' ? 1 : 0,
          femaleCount: hostGender === 'female' ? 1 : 0,
          publishCost: cost,
          hasExtraCost: extra,
        },
      });
      await tx.partyMember.create({
        data: {
          partyId: party.id,
          userId: uid,
          seatNo: 0,
          role: PartyMemberRole.HOST,
          status: PartyMemberStatus.ACTIVE,
        },
      });
      return party;
    });

    let balance: number | null = null;
    if (cost > 0) {
      try {
        const debit = await this.points.debit(uid, {
          amount: cost,
          source: PointSource.PARTY,
          idempotencyKey: `party:create:${created.id}`,
          bizType: 'party_create',
          bizId: created.id,
          remark: '发布攒局消耗校园豆',
        });
        balance = debit.balance;
      } catch (e) {
        // 扣分失败（并发余额不足等）：回滚刚创建的攒局，避免免费局残留
        await this.prisma.party.delete({ where: { id: created.id } }).catch(() => undefined);
        throw e;
      }
    }
    if (asyncImageCheck && images.length > 0) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'party',
          bizId: created.id,
          openid: user.openid,
          mediaUrls: images,
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    return { id: created.id, cost, balance };
  }

  async update(
    uid: string,
    id: string,
    dto: UpdatePartyDto,
  ): Promise<{ id: string; cost: number; balance: number | null }> {
    const party = await this.getPartyOrThrow(id);
    if (party.hostId !== uid) throw new BizException(...PARTY_ERR.NO_PERMISSION);
    if (party.state !== PartyState.OPEN) throw new BizException(...PARTY_ERR.STATE_INVALID);

    const nextContent = dto.content !== undefined ? dto.content.trim() : party.content;
    if (!nextContent) throw new BizException(...PARTY_ERR.CONTENT_EMPTY);
    const nextImages = dto.images !== undefined
      ? dto.images.map((u) => u.trim()).filter(Boolean)
      : party.images;
    const nextLocationName = dto.locationName !== undefined
      ? (dto.locationName.trim() || null)
      : party.locationName;
    const nextAddressDetail = dto.addressDetail !== undefined
      ? (dto.addressDetail.trim() || null)
      : party.addressDetail;

    // 内容安全：文本（含位置字段）始终校验，图片仅在本次提交时校验（先取 openid）
    // P25-04：开关开启时本次提交的图片改走先发后审（更新后异步提交）
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    const user = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
    await this.moderation.checkText(nextContent, user?.openid);
    if (nextLocationName) await this.moderation.checkText(nextLocationName, user?.openid);
    if (nextAddressDetail) await this.moderation.checkText(nextAddressDetail, user?.openid);
    if (dto.images !== undefined && !asyncImageCheck) {
      for (const url of nextImages) await this.moderation.checkImage(url);
    }

    const hostGender = partyGenderOf(party.host.gender) ?? 'male';
    const nextGenderFree = dto.genderFree ?? party.genderFree;
    const { male, female, total } = this.normalizeCounts({
      genderFree: nextGenderFree,
      male: dto.male ?? party.male,
      female: dto.female ?? party.female,
      total: dto.total ?? party.total,
      hostGender,
    });

    // 人数不得少于已在局内成员
    const active = party.members.filter((m) => m.status === PartyMemberStatus.ACTIVE);
    if (nextGenderFree) {
      if (total < active.length) throw new BizException(...PARTY_ERR.COUNT_INVALID);
    } else {
      let activeMale = 0;
      let activeFemale = 0;
      for (const m of active) {
        const g = partyGenderOf(m.user.gender) ?? (m.seatNo === 0 ? hostGender : 'male');
        if (g === 'male') activeMale += 1;
        else activeFemale += 1;
      }
      if (male < activeMale || female < activeFemale) {
        throw new BizException(...PARTY_ERR.COUNT_INVALID);
      }
    }

    const cfg = await this.getConfig();
    const extra = party.hasExtraCost
      ? false
      : this.calcExtraCost(party.tagName, nextGenderFree, total, male, female, {
          genderFree: party.genderFree,
          total: party.total,
          male: party.male,
          female: party.female,
        });
    let balance: number | null = null;
    if (extra && cfg.extraCost > 0) {
      const debit = await this.points.debit(uid, {
        amount: cfg.extraCost,
        source: PointSource.PARTY,
        idempotencyKey: `party:extra:${party.id}`,
        bizType: 'party_update',
        bizId: party.id,
        remark: '修改攒局人数消耗校园豆',
      });
      balance = debit.balance;
    }

    try {
      await this.prisma.party.update({
        where: { id },
        data: {
          content: nextContent,
          images: nextImages,
          locationName: nextLocationName,
          addressDetail: nextAddressDetail,
          latitude: dto.latitude !== undefined ? dto.latitude : party.latitude,
          longitude: dto.longitude !== undefined ? dto.longitude : party.longitude,
          genderFree: nextGenderFree,
          chatMode: dto.chatMode ?? party.chatMode,
          total,
          male,
          female,
          ...(extra ? { hasExtraCost: true } : {}),
        },
      });
    } catch (e) {
      if (extra && cfg.extraCost > 0) {
        await this.points.award(uid, {
          source: PointSource.PARTY,
          amount: cfg.extraCost,
          idempotencyKey: `party:extra_refund:${party.id}`,
          bizType: 'party_update_refund',
          bizId: party.id,
          remark: '修改攒局失败退回校园豆',
          dailyCap: false,
        }).catch(() => undefined);
      }
      throw e;
    }
    if (asyncImageCheck && dto.images !== undefined && nextImages.length > 0) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'party',
          bizId: id,
          openid: user?.openid,
          mediaUrls: nextImages,
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    return { id, cost: extra ? cfg.extraCost : 0, balance };

  }

  // ===== 入局 / 退局 / 踢人 / 开始 / 解散 / 擦亮 =====

  async join(
    uid: string,
    id: string,
    dto: JoinPartyDto,
  ): Promise<PartyDetailVo> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, nickname: true, avatarUrl: true, gender: true, partyChatsForm: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    const userGender = partyGenderOf(user.gender);
    if (!userGender) throw new BizException(...PARTY_ERR.PROFILE_INCOMPLETE);

    await this.prisma.$transaction(async (tx) => {
      // 锁局行，串行化同局并发入局/选座
      await tx.$queryRaw`SELECT "id" FROM "parties" WHERE "id" = ${id} FOR UPDATE`;
      const party = await tx.party.findUnique({
        where: { id },
        include: {
          host: { select: { gender: true } },
          members: { where: { status: PartyMemberStatus.ACTIVE }, select: { userId: true, seatNo: true } },
        },
      });
      if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
      if (party.state !== PartyState.OPEN) throw new BizException(...PARTY_ERR.STATE_INVALID);
      if (party.members.some((m) => m.userId === uid)) throw new BizException(...PARTY_ERR.ALREADY_IN);
      const existing = await tx.partyMember.findUnique({
        where: { partyId_userId: { partyId: id, userId: uid } },
        select: { id: true, status: true },
      });
      if (existing?.status === PartyMemberStatus.KICKED) {
        // 被局长踢出的成员不可通过加入复活（仅主动退局 LEFT 允许重新入局）
        throw new BizException(...PARTY_ERR.KICKED);
      }
      if (existing?.status === PartyMemberStatus.ACTIVE) {
        throw new BizException(...PARTY_ERR.ALREADY_IN);
      }
      const missingTotal = party.total - party.memberCount;
      if (missingTotal <= 0) throw new BizException(...PARTY_ERR.FULL);

      const seatGenders = computeSeatGenders(party, party.host.gender);
      const occupied = new Set(party.members.map((m) => m.seatNo));
      let seatNo = -1;
      if (dto.seatNo !== undefined && dto.seatNo !== null) {
        if (dto.seatNo < 0 || dto.seatNo >= party.total) throw new BizException(...PARTY_ERR.SEAT_INVALID);
        if (occupied.has(dto.seatNo) || dto.seatNo === 0) throw new BizException(...PARTY_ERR.SEAT_OCCUPIED);
        const seatGender = seatGenders[dto.seatNo];
        if (!party.genderFree && seatGender && seatGender !== 'any' && seatGender !== userGender) {
          throw new BizException(...PARTY_ERR.SEAT_INVALID);
        }
        seatNo = dto.seatNo;
      } else {
        for (let i = 1; i < party.total; i += 1) {
          if (occupied.has(i)) continue;
          const g = seatGenders[i];
          if (party.genderFree || !g || g === 'any' || g === userGender) {
            seatNo = i;
            break;
          }
        }
        if (seatNo < 0) throw new BizException(...PARTY_ERR.SEAT_INVALID);
      }

      const now = new Date();
      if (existing) {
        await tx.partyMember.update({
          where: { id: existing.id },
          data: { seatNo, role: PartyMemberRole.MEMBER, status: PartyMemberStatus.ACTIVE, joinedAt: now, leftAt: null },
        });
      } else {
        await tx.partyMember.create({
          data: {
            partyId: id,
            userId: uid,
            seatNo,
            role: PartyMemberRole.MEMBER,
            status: PartyMemberStatus.ACTIVE,
            joinedAt: now,
          },
        });
      }
      await tx.party.update({
        where: { id },
        data: {
          memberCount: { increment: 1 },
          ...(userGender === 'male' ? { maleCount: { increment: 1 } } : { femaleCount: { increment: 1 } }),
        },
      });
    });

    const party = await this.getPartyOrThrow(id);
    await this.notifyOne(party.hostId, {
      type: PARTY_NOTIFY.JOIN,
      title: '有人加入你的攒局',
      content: `${user.nickname} 加入了你的攒局`,
      partyId: id,
      actorNickname: user.nickname,
      actorAvatarUrl: user.avatarUrl ?? null,
      thumbUrl: party.images?.[0] ?? null,
    });
    return this.toDetail(party, uid, user.partyChatsForm ?? PARTY_DEFAULT_CHATS_FORM);
  }

  async exit(uid: string, id: string): Promise<{ exited: boolean; penalty: number; balance: number | null }> {
    const party = await this.getPartyOrThrow(id);
    if (party.hostId === uid) throw new BizException(...PARTY_ERR.HOST_CANNOT_LEAVE);
    if (party.state === PartyState.DISBANDED) throw new BizException(...PARTY_ERR.STATE_INVALID);
    const member = party.members.find((m) => m.userId === uid && m.status === PartyMemberStatus.ACTIVE);
    if (!member) throw new BizException(...PARTY_ERR.NOT_MEMBER);
    const memberGender = partyGenderOf(member.user.gender) ?? 'male';

    const cfg = await this.getConfig();
    const freeMs = cfg.leaveFreeHours * 3600_000;
    const withinFreeWindow = Date.now() - member.joinedAt.getTime() <= freeMs;
    const leftAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      // 并发退局防线：仅 ACTIVE → LEFT 的首次更新生效；未命中即说明已被并发退局/踢出，禁止重复扣减计数
      const changed = await tx.partyMember.updateMany({
        where: { id: member.id, status: PartyMemberStatus.ACTIVE },
        data: { status: PartyMemberStatus.LEFT, leftAt },
      });
      if (changed.count !== 1) throw new BizException(...PARTY_ERR.NOT_MEMBER);
      await tx.party.update({
        where: { id },
        data: {
          memberCount: { decrement: 1 },
          ...(memberGender === 'male' ? { maleCount: { decrement: 1 } } : { femaleCount: { decrement: 1 } }),
        },
      });
    });

    let penalty = 0;
    let balance: number | null = null;
    if (withinFreeWindow && cfg.earlyLeaveCost > 0) {
      // 不透支：余额不足时最多扣到 0；退局本身不因余额不足被阻断
      const summary = await this.points.getSummary(uid);
      const maxPenalty = Math.min(summary.balance, cfg.earlyLeaveCost);
      if (maxPenalty > 0) {
        try {
          // 固定幂等键（不含时间戳）：并发/重放同一用户同一局的退局扣分最多成功一笔
          const res = await this.points.debit(uid, {
            amount: maxPenalty,
            source: PointSource.PARTY,
            idempotencyKey: `party:leave:${id}:${uid}`,
            bizType: 'party_leave',
            bizId: id,
            remark: `${cfg.leaveFreeHours}小时内退局扣校园豆`,
          });
          balance = res.balance;
          penalty = res.deducted ? res.amount : 0;
        } catch (e) {
          this.logger.warn(`party exit penalty failed: ${e instanceof Error ? e.message : String(e)}`);
          penalty = 0;
        }
      }
    }

    const nickname = member.user.nickname;
    await this.notifyOne(party.hostId, {
      type: PARTY_NOTIFY.EXIT,
      title: '有人退出你的攒局',
      content: penalty > 0
        ? `${nickname} 退出了攒局（${cfg.leaveFreeHours}小时内退局扣除 ${penalty} 校园豆）`
        : `${nickname} 退出了攒局`,
      partyId: id,
      actorNickname: nickname,
      actorAvatarUrl: member.user.avatarUrl ?? null,
      thumbUrl: party.images?.[0] ?? null,
    });
    return { exited: true, penalty, balance };
  }

  async expel(uid: string, id: string, seatNo: number): Promise<{ expelled: boolean }> {
    let kickedUserId = '';
    let partyContent = '';
    await this.prisma.$transaction(async (tx) => {
      // 事务内重查局与成员，并用 updateMany(where ACTIVE) 做并发防线：
      // 双踢 / 退局与踢人并发时仅首次更新生效，另一请求 count===0 抛 72015（不重复减计数/通知）
      const party = await tx.party.findUnique({
        where: { id },
        select: { id: true, hostId: true, state: true, content: true },
      });
      if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
      if (party.hostId !== uid) throw new BizException(...PARTY_ERR.NO_PERMISSION);
      if (party.state !== PartyState.OPEN) throw new BizException(...PARTY_ERR.STATE_INVALID);
      const member = await tx.partyMember.findFirst({
        where: {
          partyId: id,
          seatNo,
          status: PartyMemberStatus.ACTIVE,
          userId: { not: party.hostId },
        },
        include: { user: { select: { id: true, nickname: true, gender: true } } },
      });
      if (!member) throw new BizException(...PARTY_ERR.EXPEL_INVALID);
      const memberGender = partyGenderOf(member.user.gender) ?? 'male';
      const changed = await tx.partyMember.updateMany({
        where: { id: member.id, status: PartyMemberStatus.ACTIVE },
        data: { status: PartyMemberStatus.KICKED, leftAt: new Date() },
      });
      if (changed.count !== 1) throw new BizException(...PARTY_ERR.EXPEL_INVALID);
      await tx.party.update({
        where: { id },
        data: {
          memberCount: { decrement: 1 },
          ...(memberGender === 'male' ? { maleCount: { decrement: 1 } } : { femaleCount: { decrement: 1 } }),
        },
      });
      kickedUserId = member.userId;
      partyContent = party.content;
    });
    await this.notifyOne(kickedUserId, {
      type: PARTY_NOTIFY.KICK,
      title: '你已被移出攒局',
      content: `局长将你移出了「${partyContent.slice(0, 20)}」`,
      partyId: id,
    });
    return { expelled: true };
  }

  async start(uid: string, id: string): Promise<{ started: boolean }> {
    const party = await this.getPartyOrThrow(id);
    if (party.hostId !== uid) throw new BizException(...PARTY_ERR.NO_PERMISSION);
    if (party.state !== PartyState.OPEN) throw new BizException(...PARTY_ERR.STATE_INVALID);
    await this.prisma.party.update({
      where: { id },
      data: { state: PartyState.START, startedAt: new Date() },
    });
    await this.notifyMembers(party, uid, {
      type: PARTY_NOTIFY.START,
      title: '攒局已开始',
      content: `你加入的攒局「${party.content.slice(0, 20)}」已开始`,
      partyId: id,
      actorNickname: party.host?.nickname ?? null,
      actorAvatarUrl: party.host?.avatarUrl ?? null,
      thumbUrl: party.images?.[0] ?? null,
    });
    return { started: true };
  }

  async disband(uid: string, id: string): Promise<{ disbanded: boolean }> {
    const party = await this.getPartyOrThrow(id);
    if (party.hostId !== uid) throw new BizException(...PARTY_ERR.NO_PERMISSION);
    if (party.state === PartyState.DISBANDED) throw new BizException(...PARTY_ERR.STATE_INVALID);
    await this.prisma.party.update({
      where: { id },
      data: { state: PartyState.DISBANDED, disbandedAt: new Date() },
    });
    await this.notifyMembers(party, uid, {
      type: PARTY_NOTIFY.DISBAND,
      title: '攒局已解散',
      content: `攒局「${party.content.slice(0, 20)}」已被局长解散`,
      partyId: id,
      actorNickname: party.host?.nickname ?? null,
      actorAvatarUrl: party.host?.avatarUrl ?? null,
      thumbUrl: party.images?.[0] ?? null,
    });
    return { disbanded: true };
  }

  async refresh(
    uid: string,
    id: string,
  ): Promise<{ refreshCount: number; refreshedAt: string; cost: number; balance: number | null }> {
    const cfg = await this.getConfig();
    const now = new Date();
    let refreshCount = 0;
    let attemptedCount = 0;
    let balance: number | null = null;
    let charged = false;
    try {
      // 查询次数 + 校验 + 扣分 + 累加全部收进同一事务，并对局行 FOR UPDATE 串行化：
      // 并发擦亮最多成功 3 次，第 4 次读到 refreshCount=3 直接 72010 且不扣分
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "parties" WHERE "id" = ${id} FOR UPDATE`;
        const party = await tx.party.findUnique({
          where: { id },
          select: { id: true, hostId: true, state: true, refreshCount: true },
        });
        if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
        if (party.hostId !== uid) throw new BizException(...PARTY_ERR.NO_PERMISSION);
        if (party.state !== PartyState.OPEN) throw new BizException(...PARTY_ERR.STATE_INVALID);
        if (party.refreshCount >= PARTY_MAX_REFRESH_TIMES) throw new BizException(...PARTY_ERR.REFRESH_LIMIT);
        const nextCount = party.refreshCount + 1;
        attemptedCount = nextCount;
        if (cfg.refreshCost > 0) {
          const res = await this.points.debit(uid, {
            amount: cfg.refreshCost,
            source: PointSource.PARTY,
            idempotencyKey: `party:refresh:${id}:${nextCount}`,
            bizType: 'party_refresh',
            bizId: id,
            remark: '擦亮攒局消耗校园豆',
          });
          balance = res.balance;
          charged = res.deducted;
        }
        const updated = await tx.party.updateMany({
          where: { id, state: PartyState.OPEN, refreshCount: party.refreshCount },
          data: { refreshCount: { increment: 1 }, refreshedAt: now },
        });
        if (updated.count !== 1) throw new BizException(...PARTY_ERR.REFRESH_LIMIT);
        refreshCount = nextCount;
      });
    } catch (e) {
      if (charged && cfg.refreshCost > 0) {
        await this.points.award(uid, {
          source: PointSource.PARTY,
          amount: cfg.refreshCost,
          idempotencyKey: `party:refresh_refund:${id}:${attemptedCount || 1}`,
          bizType: 'party_refresh_refund',
          bizId: id,
          remark: '擦亮攒局失败退回校园豆',
          dailyCap: false,
        }).catch(() => undefined);
      }
      throw e;
    }
    return {
      refreshCount,
      refreshedAt: now.toISOString(),
      cost: cfg.refreshCost,
      balance,
    };
  }

  // P13 返工 P1：举报原因（含自定义输入）落库前走内容安全，先取举报人 openid
  private async checkReportReason(uid: string, reason?: string): Promise<string | undefined> {
    const finalReason = reason?.trim();
    if (!finalReason) return undefined;
    const reporter = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
    await this.moderation.checkText(finalReason, reporter?.openid);
    return finalReason;
  }

  async report(uid: string, id: string, reason?: string): Promise<{ reported: boolean }> {
    const party = await this.prisma.party.findUnique({
      where: { id },
      select: { id: true, hostId: true, communityId: true },
    });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    const finalReason = await this.checkReportReason(uid, reason);
    let publisherScope: PublicationScope;
    try {
      publisherScope = this.publication
        ? await this.publication.resolveForUser(party.hostId)
        : (party.communityId ? PublicationScope.COMMUNITY : PublicationScope.PLATFORM);
    } catch {
      publisherScope = party.communityId ? PublicationScope.COMMUNITY : PublicationScope.PLATFORM;
    }
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'party',
        targetId: id,
        targetPublisherScope: publisherScope,
        targetCommunityId: party.communityId ?? null,
        reason: finalReason || '用户举报',
        reporterId: uid,
      },
    });
    return { reported: true };
  }

  // ===== 公开讨论（评论 + 二级回复） =====

  async listComments(uid: string, id: string): Promise<PartyCommentVo[]> {
    const party = await this.prisma.party.findUnique({
      where: { id },
      select: { id: true, hostId: true },
    });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    const rows = await this.prisma.partyComment.findMany({
      where: { partyId: id },
      include: { user: { select: { id: true, nickname: true, avatarUrl: true, gender: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const voById = new Map<string, PartyCommentVo>();
    const roots: PartyCommentVo[] = [];
    for (const row of rows) {
      const vo = this.toCommentVo(row, party.hostId, uid);
      if (!vo.rootId) {
        vo.replies = [];
        roots.push(vo);
        voById.set(vo.id, vo);
      }
    }
    for (const row of rows) {
      if (!row.rootId) continue;
      const vo = this.toCommentVo(row, party.hostId, uid);
      vo.replies = [];
      const parent = voById.get(row.rootId);
      if (parent) parent.replies.push(vo);
      else {
        // 父评论已不存在时降级为根评论展示，避免内容消失
        roots.push(vo);
        voById.set(vo.id, vo);
      }
    }
    return roots;
  }

  async createComment(uid: string, id: string, dto: CreatePartyCommentDto): Promise<PartyCommentVo> {
    const party = await this.prisma.party.findUnique({
      where: { id },
      select: { id: true, hostId: true, content: true, images: true },
    });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { openid: true, nickname: true, avatarUrl: true, gender: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    const content = (dto.content ?? '').trim();
    const image = dto.image?.trim() || null;
    if (!content && !image) throw new BizException(...PARTY_ERR.CONTENT_EMPTY);

    let rootId: string | null = null;
    let replyUserId: string | null = null;
    let replyNickname: string | null = null;
    let replyContent: string | null = null;
    if (dto.rootId) {
      const target = await this.prisma.partyComment.findFirst({
        where: { id: dto.rootId, partyId: id },
        include: { user: { select: { id: true, nickname: true } } },
      });
      if (!target) throw new BizException(...PARTY_ERR.COMMENT_NOT_FOUND, HttpStatus.NOT_FOUND);
      rootId = target.rootId ?? target.id;
      if (dto.replyUserId && dto.replyUserId !== target.userId) {
        // 回复二级评论：root 取根评论，被回复人取具体二级评论作者
        const replyUser = await this.prisma.user.findUnique({
          where: { id: dto.replyUserId },
          select: { id: true, nickname: true },
        });
        replyUserId = replyUser?.id ?? null;
        replyNickname = replyUser?.nickname ?? dto.replyNickname ?? null;
        replyContent = dto.replyContent ? dto.replyContent.slice(0, 100) : null;
      } else {
        replyUserId = target.userId;
        replyNickname = target.user.nickname;
        replyContent = target.content ? target.content.slice(0, 100) : null;
      }
    } else if (dto.replyUserId) {
      const target = await this.prisma.user.findUnique({
        where: { id: dto.replyUserId },
        select: { id: true, nickname: true },
      });
      rootId = dto.rootId ?? null;
      replyUserId = target?.id ?? null;
      replyNickname = target?.nickname ?? dto.replyNickname ?? null;
      replyContent = dto.replyContent ? dto.replyContent.slice(0, 100) : null;
    }

    // 内容安全（红线）：正文/图片/回复引用快照落库前均先取 openid 再 checkText/checkImage
    // P25-04：开关开启时评论图片改走先发后审（评论落库后异步提交）
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (content) await this.moderation.checkText(content, user.openid);
    if (image && !asyncImageCheck) await this.moderation.checkImage(image);
    if (replyContent) await this.moderation.checkText(replyContent, user.openid);

    const row = await this.prisma.partyComment.create({
      data: {
        partyId: id,
        userId: uid,
        content,
        image,
        rootId,
        replyUserId,
        replyNickname,
        replyContent,
      },
      include: { user: { select: { id: true, nickname: true, avatarUrl: true, gender: true } } },
    });
    const vo = this.toCommentVo(row, party.hostId, uid);
    vo.replies = [];
    if (asyncImageCheck && image) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'party_comment',
          bizId: row.id,
          openid: user.openid,
          mediaUrls: [image],
          type: 'image',
        }),
      ).catch(() => undefined);
    }

    if (uid !== party.hostId) {
      await this.notifyOne(party.hostId, {
        type: PARTY_NOTIFY.COMMENT,
        title: '攒局有新评论',
        content: `${user.nickname}：${content || '[图片]'}`,
        partyId: id,
        extraId: row.id,
        actorNickname: user.nickname,
        actorAvatarUrl: user.avatarUrl ?? null,
        thumbUrl: party.images?.[0] ?? null,
      });
    }
    if (replyUserId && replyUserId !== uid && replyUserId !== party.hostId) {
      await this.notifyOne(replyUserId, {
        type: PARTY_NOTIFY.REPLY,
        title: '攒局里有人回复你',
        content: `${user.nickname} 回复了你：${content || '[图片]'}`,
        partyId: id,
        extraId: row.id,
        actorNickname: user.nickname,
        actorAvatarUrl: user.avatarUrl ?? null,
        thumbUrl: party.images?.[0] ?? null,
      });
    }
    return vo;
  }

  async deleteComment(uid: string, id: string, commentId: string): Promise<{ deleted: boolean }> {
    const row = await this.prisma.partyComment.findFirst({
      where: { id: commentId, partyId: id },
      select: { id: true, userId: true, deletedAt: true },
    });
    if (!row || row.deletedAt) throw new BizException(...PARTY_ERR.COMMENT_NOT_FOUND, HttpStatus.NOT_FOUND);
    if (row.userId !== uid) throw new BizException(...PARTY_ERR.NO_PERMISSION);
    await this.prisma.partyComment.update({
      where: { id: commentId },
      data: { deletedAt: new Date(), content: '', image: null },
    });
    return { deleted: true };
  }

  // ===== P27 多条「补充」内容 =====

  private async isPlatformAdminUser(uid: string): Promise<boolean> {
    if (!this.publication?.isPlatformUser) return false;
    try {
      return await this.publication.isPlatformUser(uid);
    } catch {
      return false;
    }
  }

  private toSupplementVo(row: {
    id: string;
    partyId: string;
    authorId: string;
    content: string;
    createdAt: Date;
    author: { id: string; nickname: string; avatarUrl: string | null };
  }): PartySupplementVo {
    return {
      id: row.id,
      partyId: row.partyId,
      authorId: row.authorId,
      authorNickname: row.author.nickname,
      authorAvatarUrl: row.author.avatarUrl,
      content: row.content,
      createdAt: row.createdAt.toISOString(),
      timeText: formatTimeText(row.createdAt),
    };
  }

  private async assertSupplementPermission(
    uid: string,
    party: { hostId: string },
    authorId?: string,
    allowAuthor = false,
  ): Promise<void> {
    if (party.hostId === uid) return;
    if (allowAuthor && authorId === uid) return;
    if (await this.isPlatformAdminUser(uid)) return;
    throw new BizException(...PARTY_ERR.NO_PERMISSION);
  }

  async listSupplements(_uid: string, id: string): Promise<PartySupplementVo[]> {
    // P30 可见性/权限校验：与详情同口径（存在性；补充列表对已解散攒局不可读）
    const party = await this.prisma.party.findUnique({
      where: { id },
      select: { id: true, state: true },
    });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (party.state === PartyState.DISBANDED) {
      throw new BizException(...PARTY_ERR.STATE_INVALID);
    }
    const rows = await this.prisma.partySupplement.findMany({
      where: { partyId: id },
      include: { author: { select: { id: true, nickname: true, avatarUrl: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => this.toSupplementVo(row));
  }

  async createSupplement(uid: string, id: string, dto: CreatePartySupplementDto): Promise<PartySupplementVo> {
    const party = await this.prisma.party.findUnique({
      where: { id },
      select: { id: true, hostId: true, state: true, images: true },
    });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (party.state === PartyState.DISBANDED) throw new BizException(...PARTY_ERR.STATE_INVALID);
    await this.assertSupplementPermission(uid, party);
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, openid: true, nickname: true, avatarUrl: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    const content = dto.content.trim();
    if (!content) throw new BizException(...PARTY_ERR.CONTENT_EMPTY);
    // 频率/总量限制（Throttle 之外服务端再兜底）
    const since = new Date(Date.now() - 60_000);
    const [recentCount, totalCount] = await Promise.all([
      this.prisma.partySupplement.count({
        where: { authorId: uid, createdAt: { gte: since } },
      }),
      this.prisma.partySupplement.count({ where: { partyId: id } }),
    ]);
    if (recentCount >= PARTY_SUPPLEMENT_RATE_LIMIT) {
      throw new BizException(...PARTY_ERR.SUPPLEMENT_TOO_FREQUENT);
    }
    if (totalCount >= PARTY_MAX_SUPPLEMENTS) {
      throw new BizException(...PARTY_ERR.SUPPLEMENT_LIMIT);
    }
    // 内容安全红线：先取 openid 再 checkText
    await this.moderation.checkText(content, user.openid);
    const created = await this.prisma.partySupplement.create({
      data: { partyId: id, authorId: uid, content },
      include: { author: { select: { id: true, nickname: true, avatarUrl: true } } },
    });
    try {
      const full = await this.prisma.party.findUnique({ where: { id }, include: PARTY_INCLUDE });
      if (full) {
        await this.notifyMembers(full, uid, {
          type: PARTY_NOTIFY.SUPPLEMENT,
          title: '攒局有新补充',
          content: `${user.nickname}：${content.slice(0, 50)}`,
          partyId: id,
          extraId: created.id,
          actorNickname: user.nickname,
          actorAvatarUrl: user.avatarUrl ?? null,
          thumbUrl: party.images?.[0] ?? null,
        });
      }
    } catch (e) {
      this.logger.warn(`party supplement notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    return this.toSupplementVo(created);
  }

  async updateSupplement(
    uid: string,
    id: string,
    supplementId: string,
    dto: UpdatePartySupplementDto,
  ): Promise<PartySupplementVo> {
    const row = await this.prisma.partySupplement.findFirst({
      where: { id: supplementId, partyId: id },
      include: { author: { select: { id: true, nickname: true, avatarUrl: true } } },
    });
    if (!row) throw new BizException(...PARTY_ERR.SUPPLEMENT_NOT_FOUND, HttpStatus.NOT_FOUND);
    const party = await this.prisma.party.findUnique({
      where: { id },
      select: { id: true, hostId: true, state: true },
    });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (party.state === PartyState.DISBANDED) throw new BizException(...PARTY_ERR.STATE_INVALID);
    await this.assertSupplementPermission(uid, party, row.authorId, true);
    const content = dto.content.trim();
    if (!content) throw new BizException(...PARTY_ERR.CONTENT_EMPTY);
    const user = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
    await this.moderation.checkText(content, user?.openid);
    const updated = await this.prisma.partySupplement.update({
      where: { id: supplementId },
      data: { content },
      include: { author: { select: { id: true, nickname: true, avatarUrl: true } } },
    });
    return this.toSupplementVo(updated);
  }

  async deleteSupplement(uid: string, id: string, supplementId: string): Promise<{ deleted: boolean }> {
    const row = await this.prisma.partySupplement.findFirst({
      where: { id: supplementId, partyId: id },
      select: { id: true, authorId: true },
    });
    if (!row) throw new BizException(...PARTY_ERR.SUPPLEMENT_NOT_FOUND, HttpStatus.NOT_FOUND);
    const party = await this.prisma.party.findUnique({
      where: { id },
      select: { id: true, hostId: true },
    });
    if (!party) throw new BizException(...PARTY_ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    await this.assertSupplementPermission(uid, party, row.authorId, true);
    await this.prisma.partySupplement.delete({ where: { id: supplementId } });
    return { deleted: true };
  }

  // ===== 局内私聊（复用 ChatMessage groupId = party-<id> + ChatGateway group 房间） =====

  async listChat(
    uid: string,
    id: string,
    cursor?: string,
  ): Promise<{ list: PartyChatMessageVo[]; nextCursor: string | null; hasMore: boolean }> {
    const party = await this.getPartyOrThrow(id);
    this.assertActiveMember(party, uid);
    const result = await this.chat.listGroupMessages(partyChatGroupId(id), cursor, 50);
    const fromIds = [...new Set(result.list.map((m) => m.fromId).filter((f) => f !== 'system'))];
    const users = fromIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: fromIds } },
          select: { id: true, nickname: true, avatarUrl: true },
        })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u]));
    const seatMap = new Map(
      party.members
        .filter((m) => m.status === PartyMemberStatus.ACTIVE)
        .map((m) => [m.userId, m.seatNo]),
    );
    const list = result.list.map((m) => {
      const u = userMap.get(m.fromId);
      const seatNo = seatMap.get(m.fromId);
      const isMine = m.fromId === uid;
      const msgType = m.type === 'image' ? 'image' : m.type === 'system' ? 'system' : 'text';
      const createdDate = new Date(m.createdAt);
      return {
        id: m.id,
        fromId: m.fromId,
        content: m.content,
        type: msgType as PartyChatMessageVo['type'],
        createdAt: createdDate.toISOString(),
        timeText: formatDateTimeText(createdDate),
        nickname: m.fromId === 'system' ? '系统' : (u?.nickname ?? '已退局成员'),
        avatarUrl: u?.avatarUrl ?? null,
        avatarText: avatarTextOf(u?.nickname),
        seatText: m.fromId === 'system'
          ? ''
          : seatNo !== undefined
            ? seatTextOf(seatNo)
            : '已退',
        isMine,
        isHost: m.fromId === party.hostId,
      };
    });
    return { list, nextCursor: result.nextCursor, hasMore: result.hasMore };
  }

  async sendChat(uid: string, id: string, dto: SendPartyChatDto): Promise<PartyChatMessageVo> {
    const party = await this.getPartyOrThrow(id);
    this.assertActiveMember(party, uid);
    if (party.state === PartyState.DISBANDED) throw new BizException(...PARTY_ERR.STATE_INVALID);
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, openid: true, nickname: true, avatarUrl: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    const type = dto.type === 'image' ? 'image' : 'text';
    const content = dto.content.trim();
    if (!content) throw new BizException(...PARTY_ERR.CONTENT_EMPTY);

    const msg = await this.chat.sendGroupMessage(uid, partyChatGroupId(id), content, type, user.openid);
    const myMember = party.members.find((m) => m.userId === uid);
    const createdAt = new Date(msg.createdAt);
    const vo: PartyChatMessageVo = {
      id: msg.id,
      fromId: msg.fromId,
      content: msg.content,
      type,
      createdAt: createdAt.toISOString(),
      timeText: formatDateTimeText(createdAt),
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      avatarText: avatarTextOf(user.nickname),
      seatText: seatTextOf(myMember?.seatNo ?? 1),
      isMine: true,
      isHost: uid === party.hostId,
    };

    const preview = type === 'image' ? '[图片]' : content.slice(0, 60);
    const targets = party.members
      .filter((m) => m.status === PartyMemberStatus.ACTIVE && m.userId !== uid)
      .map((m) => m.userId);
    await Promise.all(
      targets.map((targetUid) =>
        this.notifyOne(targetUid, {
          type: PARTY_NOTIFY.CHAT,
          title: '局内私聊新消息',
          content: `${user.nickname}：${preview}`,
          partyId: id,
          extraId: msg.id,
          actorNickname: user.nickname,
          actorAvatarUrl: user.avatarUrl ?? null,
          thumbUrl: party.images?.[0] ?? null,
        }),
      ),
    );
    return vo;
  }

  // ===== 攒局消息（P9 互动消息预留的 party_ 前缀）=====

  async listMessages(uid: string): Promise<PartyMessagesResult> {
    // P24-07b 用户级提示方式优先；旧 Party.chatMode 保留兼容但不再作为消息展示口径
    const chatForm = await this.getChatFormValue(uid);
    const rows = await this.prisma.notification.findMany({
      where: { userId: uid, type: { startsWith: 'party_' } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const groups = new Map<string, {
      partyId: string;
      unreadCount: number;
      totalCount: number;
      lastAt: Date;
      lastTitle: string;
      lastContent: string;
    }>();
    for (const row of rows) {
      const partyId = row.targetId ?? '';
      if (!partyId) continue;
      const existing = groups.get(partyId);
      if (!existing) {
        groups.set(partyId, {
          partyId,
          unreadCount: row.read ? 0 : 1,
          totalCount: 1,
          lastAt: row.createdAt,
          lastTitle: row.title,
          lastContent: row.content,
        });
      } else {
        existing.totalCount += 1;
        if (!row.read) existing.unreadCount += 1;
      }
    }
    const list = [...groups.values()].map((g) => ({
      partyId: g.partyId,
      chatMode: chatForm,
      unreadCount: g.unreadCount,
      totalCount: g.totalCount,
      lastAt: g.lastAt.toISOString(),
      timeText: formatDateTimeText(g.lastAt),
      lastTitle: g.lastTitle,
      lastContent: g.lastContent,
      targetText: `${g.lastTitle}：${g.lastContent}`,
      thumbUrl: null as string | null,
    }));
    const partyIds = list.map((g) => g.partyId);
    if (partyIds.length > 0) {
      const parties = await this.prisma.party.findMany({
        where: { id: { in: partyIds } },
        select: { id: true, images: true },
      });
      const thumbMap = new Map(parties.map((p) => [p.id, p.images?.[0] ?? null]));
      for (const item of list) item.thumbUrl = thumbMap.get(item.partyId) ?? null;
    }
    return { chatForm, list };
  }

  async readAllMessages(uid: string): Promise<{ updated: number }> {
    const res = await this.prisma.notification.updateMany({
      where: { userId: uid, type: { startsWith: 'party_' }, read: false },
      data: { read: true },
    });
    return { updated: res.count };
  }

  async readPartyMessages(uid: string, partyId: string): Promise<{ updated: number }> {
    const res = await this.prisma.notification.updateMany({
      where: { userId: uid, type: { startsWith: 'party_' }, targetId: partyId, read: false },
      data: { read: true },
    });
    return { updated: res.count };
  }

  // ===== 内部映射 / 工具 =====

  private toCard(party: PartyWithRelations, uid: string): PartyCardVo {
    const tag = findPartyTag(party.tagId);
    const host = party.host;
    const missingMale = party.genderFree ? 0 : Math.max(0, party.male - party.maleCount);
    const missingFemale = party.genderFree ? 0 : Math.max(0, party.female - party.femaleCount);
    const missingTotal = Math.max(0, party.total - party.memberCount);
    const activeMember = party.members.some((m) => m.userId === uid && m.status === PartyMemberStatus.ACTIVE);
    const timeBase = party.refreshedAt ?? party.updatedAt;
    return {
      id: party.id,
      content: party.content,
      tagId: party.tagId,
      tagName: party.tagName,
      tagColor: tag?.color ?? '#F9C801',
      badge: tag?.badge ?? party.tagName.slice(0, 1),
      hostId: party.hostId,
      hostNickname: host.nickname,
      hostAvatarUrl: host.avatarUrl,
      hostAvatarText: avatarTextOf(host.nickname),
      hostGender: host.gender ?? '',
      hostGenderSymbol: genderSymbol(host.gender),
      genderFree: party.genderFree,
      chatMode: party.chatMode,
      total: party.total,
      male: party.male,
      female: party.female,
      memberCount: party.memberCount,
      maleCount: party.maleCount,
      femaleCount: party.femaleCount,
      missingTotal,
      missingMale,
      missingFemale,
      gathered: party.memberCount,
      progress: buildProgress(party),
      state: party.state,
      timeText: formatTimeText(timeBase),
      updatedAt: party.updatedAt.toISOString(),
      isHost: party.hostId === uid,
      isIn: activeMember,
    };
  }

  private toDetail(party: PartyWithRelations, uid: string, chatForm: PartyChatsFormValue = PARTY_DEFAULT_CHATS_FORM): PartyDetailVo {
    const tag = findPartyTag(party.tagId);
    const active = party.members.filter((m) => m.status === PartyMemberStatus.ACTIVE);
    const isHost = party.hostId === uid;
    const myMember = active.find((m) => m.userId === uid);
    const isIn = !!myMember;
    const missingMale = party.genderFree ? 0 : Math.max(0, party.male - party.maleCount);
    const missingFemale = party.genderFree ? 0 : Math.max(0, party.female - party.femaleCount);
    const missingTotal = Math.max(0, party.total - party.memberCount);
    const seatGenders = computeSeatGenders(party, party.host.gender);
    const memberBySeat = new Map(active.map((m) => [m.seatNo, m]));
    const members: PartySeatVo[] = [];
    for (let seatNo = 0; seatNo < party.total; seatNo += 1) {
      const m = memberBySeat.get(seatNo);
      if (m) {
        const visible = isIn || seatNo === 0;
        members.push({
          seatNo,
          seatText: seatTextOf(seatNo),
          hasSeat: true,
          isHost: seatNo === 0,
          isMe: m.userId === uid,
          gender: (partyGenderOf(m.user.gender) ?? 'any'),
          userId: visible ? m.userId : null,
          nickname: visible ? m.user.nickname : null,
          avatarUrl: visible ? m.user.avatarUrl : null,
          avatarText: visible ? avatarTextOf(m.user.nickname) : '聚',
          card: visible ? this.toProfileCard(m.user) : null,
        });
      } else {
        members.push({
          seatNo,
          seatText: seatTextOf(seatNo),
          hasSeat: false,
          isHost: false,
          isMe: false,
          gender: seatGenders[seatNo] ?? 'any',
          userId: null,
          nickname: null,
          avatarUrl: null,
          avatarText: '＋',
          card: null,
        });
      }
    }
    const flags = {
      canJoin: party.state === PartyState.OPEN && !isIn && missingTotal > 0,
      canExit: party.state !== PartyState.DISBANDED && isIn && !isHost,
      canStart: party.state === PartyState.OPEN && isHost,
      canRefresh: party.state === PartyState.OPEN && isHost && party.refreshCount < PARTY_MAX_REFRESH_TIMES,
      canEdit: party.state === PartyState.OPEN && isHost,
      canDisband: party.state !== PartyState.DISBANDED && isHost,
      canExpel: party.state === PartyState.OPEN && isHost,
      canChat: isIn,
      canReport: !isHost,
    };
    return {
      id: party.id,
      communityId: party.communityId,
      hostId: party.hostId,
      tagId: party.tagId,
      tagName: party.tagName,
      tagColor: tag?.color ?? '#F9C801',
      badge: tag?.badge ?? party.tagName.slice(0, 1),
      content: party.content,
      images: party.images,
      supplements: (party.supplements ?? []).map((row) => this.toSupplementVo(row)),
      locationName: party.locationName,
      addressDetail: party.addressDetail,
      latitude: party.latitude,
      longitude: party.longitude,
      genderFree: party.genderFree,
      chatMode: party.chatMode,
      chatForm,
      total: party.total,
      male: party.male,
      female: party.female,
      memberCount: party.memberCount,
      maleCount: party.maleCount,
      femaleCount: party.femaleCount,
      missingTotal,
      missingMale,
      missingFemale,
      state: party.state,
      publishCost: party.publishCost,
      hasExtraCost: party.hasExtraCost,
      refreshCount: party.refreshCount,
      refreshedAt: party.refreshedAt?.toISOString() ?? null,
      startedAt: party.startedAt?.toISOString() ?? null,
      disbandedAt: party.disbandedAt?.toISOString() ?? null,
      createdAt: party.createdAt.toISOString(),
      updatedAt: party.updatedAt.toISOString(),
      timeText: formatTimeText(party.refreshedAt ?? party.updatedAt),
      hostCard: this.toProfileCard(party.host),
      members,
      isHost,
      isIn,
      mySeatNo: myMember?.seatNo ?? null,
      flags,
    };
  }

  private toProfileCard(user: UserProfileLite): PartyProfileCardVo {
    return {
      userId: user.id,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      gender: user.gender ?? '',
      age: computeAge(user.birthday),
      height: user.height,
      weight: user.weight,
      hometown: user.hometown,
      mbti: user.mbti,
      signature: user.signature,
      degree: computeSincerity({
        birthday: user.birthday,
        hometown: user.hometown,
        height: user.height,
        weight: user.weight,
        mbti: user.mbti,
        hobbies: normalizeHobbies(user.hobbies),
        signature: user.signature,
      }),
    };
  }

  private toCommentVo(
    row: {
      id: string;
      partyId: string;
      userId: string;
      content: string;
      image: string | null;
      rootId: string | null;
      replyNickname: string | null;
      replyContent: string | null;
      deletedAt: Date | null;
      createdAt: Date;
      user: { id: string; nickname: string; avatarUrl: string | null; gender: string | null };
    },
    hostId: string,
    uid: string,
  ): PartyCommentVo {
    const deleted = !!row.deletedAt;
    return {
      id: row.id,
      partyId: row.partyId,
      userId: row.userId,
      nickname: row.user.nickname,
      avatarUrl: row.user.avatarUrl,
      avatarText: avatarTextOf(row.user.nickname),
      gender: row.user.gender ?? '',
      isHost: row.userId === hostId,
      isMine: row.userId === uid,
      content: deleted ? '' : row.content,
      image: deleted ? null : row.image,
      rootId: row.rootId,
      replyNickname: row.replyNickname,
      replyContent: deleted ? null : row.replyContent,
      deleted,
      createdAt: row.createdAt.toISOString(),
      timeText: formatTimeText(row.createdAt),
      replies: [],
    };
  }

  private assertActiveMember(party: PartyWithRelations, uid: string): void {
    if (party.hostId === uid) return;
    const ok = party.members.some(
      (m) => m.userId === uid && m.status === PartyMemberStatus.ACTIVE,
    );
    if (!ok) throw new BizException(...PARTY_ERR.NOT_MEMBER, HttpStatus.FORBIDDEN);
  }

  private normalizeCounts(input: {
    genderFree: boolean;
    male?: number;
    female?: number;
    total?: number;
    hostGender: 'male' | 'female';
  }): { male: number; female: number; total: number } {
    if (input.genderFree) {
      const total = input.total ?? PARTY_DEFAULT_FREE_TOTAL;
      if (!Number.isInteger(total) || total < PARTY_MIN_TOTAL || total > PARTY_MAX_TOTAL) {
        throw new BizException(...PARTY_ERR.COUNT_INVALID);
      }
      return { male: 0, female: 0, total };
    }
    const male = input.male ?? PARTY_DEFAULT_MALE;
    const female = input.female ?? PARTY_DEFAULT_FEMALE;
    if (
      !Number.isInteger(male) || !Number.isInteger(female)
      || male < 0 || female < 0
      || male > PARTY_MAX_TOTAL || female > PARTY_MAX_TOTAL
    ) {
      throw new BizException(...PARTY_ERR.COUNT_INVALID);
    }
    const total = male + female;
    if (total < PARTY_MIN_TOTAL || total > PARTY_MAX_TOTAL) {
      throw new BizException(...PARTY_ERR.COUNT_INVALID);
    }
    if (input.hostGender === 'male' && male < 1) throw new BizException(...PARTY_ERR.COUNT_INVALID);
    if (input.hostGender === 'female' && female < 1) throw new BizException(...PARTY_ERR.COUNT_INVALID);
    return { male, female, total };
  }

  // 逆向 judgeExtraPartyScore：默认人数（男2女2 / 不限4）或免费标签不加价；修改后与基线不同才加价
  private calcExtraCost(
    tagName: string,
    genderFree: boolean,
    total: number,
    male: number,
    female: number,
    baseline: { genderFree: boolean; total: number; male: number; female: number } | null,
  ): boolean {
    if (isFreeCostTag(tagName)) return false;
    if (!baseline) {
      if (genderFree) return total !== PARTY_DEFAULT_FREE_TOTAL;
      return male !== PARTY_DEFAULT_MALE || female !== PARTY_DEFAULT_FEMALE;
    }
    if (genderFree !== baseline.genderFree) return true;
    if (genderFree) return total !== baseline.total;
    return male !== baseline.male || female !== baseline.female;
  }

  private async notifyOne(
    userId: string,
    params: {
      type: string;
      title: string;
      content: string;
      partyId: string;
      extraId?: string;
      actorNickname?: string | null;
      actorAvatarUrl?: string | null;
      thumbUrl?: string | null;
    },
  ): Promise<void> {
    try {
      await this.notification.create({
        userId,
        type: params.type,
        title: params.title,
        content: params.content,
        targetType: 'party',
        targetId: params.partyId,
        extraId: params.extraId,
        actorNickname: params.actorNickname ?? null,
        actorAvatarUrl: params.actorAvatarUrl ?? null,
        thumbUrl: params.thumbUrl ?? null,
      });
    } catch (e) {
      this.logger.warn(`party notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async notifyMembers(
    party: PartyWithRelations,
    excludeUid: string,
    params: {
      type: string;
      title: string;
      content: string;
      partyId: string;
      extraId?: string;
      actorNickname?: string | null;
      actorAvatarUrl?: string | null;
      thumbUrl?: string | null;
    },
  ): Promise<void> {
    const targets = party.members
      .filter((m) => m.status === PartyMemberStatus.ACTIVE && m.userId !== excludeUid)
      .map((m) => m.userId);
    await Promise.all(targets.map((target) => this.notifyOne(target, params)));
  }
}

export function partyChatGroupId(partyId: string): string {
  return `party-${partyId}`;
}

function buildProgress(party: {
  genderFree: boolean;
  total: number;
  male: number;
  female: number;
  memberCount: number;
  maleCount: number;
  femaleCount: number;
}): number[] {
  const out: number[] = [];
  if (party.genderFree) {
    const filled = Math.min(party.memberCount, party.total);
    for (let i = 0; i < filled; i += 1) out.push(4);
    for (let i = filled; i < party.total; i += 1) out.push(5);
    return out;
  }
  const filledMale = Math.min(party.maleCount, party.male);
  for (let i = 0; i < filledMale; i += 1) out.push(0);
  for (let i = 0; i < Math.max(0, party.male - filledMale); i += 1) out.push(2);
  const filledFemale = Math.min(party.femaleCount, party.female);
  for (let i = 0; i < filledFemale; i += 1) out.push(1);
  for (let i = 0; i < Math.max(0, party.female - filledFemale); i += 1) out.push(3);
  return out;
}

function computeSeatGenders(
  party: { genderFree: boolean; total: number; male: number; female: number },
  hostGenderRaw: string | null,
): Array<'male' | 'female' | 'any'> {
  if (party.genderFree) return Array.from({ length: party.total }, () => 'any' as const);
  const hostGender = partyGenderOf(hostGenderRaw) ?? 'male';
  let remainMale = Math.max(0, party.male - (hostGender === 'male' ? 1 : 0));
  let remainFemale = Math.max(0, party.female - (hostGender === 'female' ? 1 : 0));
  const seats: Array<'male' | 'female' | 'any'> = [hostGender];
  for (let i = 1; i < party.total; i += 1) {
    if (remainMale > 0) {
      seats.push('male');
      remainMale -= 1;
    } else if (remainFemale > 0) {
      seats.push('female');
      remainFemale -= 1;
    } else {
      seats.push('any');
    }
  }
  return seats;
}
