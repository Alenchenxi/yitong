import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  DriftBottlePickAction,
  DriftBottleStatus,
  MatchKind,
  MatchStatus,
  Prisma,
  PublicationScope,
} from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { ChatService, type MessageListResult, type MessageVo } from '../chat/chat.service';
import { ImService, type ImCredential } from '../chat/im.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import type { CreateBottleDto, MatchQueryDto, PickBottleDto } from './drift-bottle.dto';
import {
  BOTTLE_DAILY_PICK_LIMIT,
  BOTTLE_DAILY_THROW_LIMIT,
  BOTTLE_ERROR_CODES,
  BOTTLE_FULL_ERROR_CODES,
  BOTTLE_MATCH_CANDIDATE_LIMIT,
  BOTTLE_MAX_CONTENT_LENGTH,
  BOTTLE_PICK_CANDIDATE_LIMIT,
  BOTTLE_REPORT_TARGET_TYPE,
  isBottleChannel,
  normalizeMbti,
  startOfShanghaiDay,
  type BottleChannel,
} from './drift-bottle.constants';

// 漂流瓶视图对象（匿名红线：严禁包含 uid / userId / openid / 真实昵称 / numberId 等真实身份字段）
export interface BottleVo {
  id: string;
  channel: number;
  content: string;
  imageUrl: string | null;
  status: string;
  createdAt: string;
}

// 匿名片卡：匿名昵称/头像 + 资料卡字段（性别/学校/MBTI/标签，由服务端经 AnonymousProfile 映射派生，不回传真实 uid）
export interface BottleCardVo {
  anonId: string;
  nickname: string;
  avatar: string | null;
  gender: string | null;
  school: string | null;
  mbti: string | null;
  tags: string[];
  personalityTags: string[];
  interestTags: string[];
  moodState: string | null;
}

interface AnonProfileLite {
  anonId: string;
  userId: string;
  nickname: string;
  avatar: string | null;
  personalityTags: string[];
  interestTags: string[];
  moodState: string | null;
}

interface BottleRow {
  id: string;
  anonId: string;
  channel: number;
  content: string;
  imageUrl: string | null;
  status: DriftBottleStatus;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface BottlePickRow {
  id: string;
  bottleId: string;
  pickerAnonId: string;
  action: DriftBottlePickAction;
  createdAt: Date;
  updatedAt: Date;
}

const PROFILE_SELECT = {
  anonId: true,
  userId: true,
  nickname: true,
  avatar: true,
  personalityTags: true,
  interestTags: true,
  moodState: true,
} as const;

// P23-04 校园漂流瓶 + 匹配池（MVP）
// 匿名红线：drift_bottles / drift_bottle_picks / bottle_match_pools 全部只落 anonId，0 真实 uid；
// 真实身份仅服务端经 AnonymousProfile.userId 映射用于内容安全 openid 与通知投递，绝不出现在响应/VO。
// 瓶聊复用 ChatService + ChatGateway（ChatMatch DIRECT / ChatSession / ChatMessage，标识符均为 anonId）。
@Injectable()
export class DriftBottleService {
  private readonly logger = new Logger(DriftBottleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    private readonly chat: ChatService,
    private readonly im: ImService,
    private readonly notification: NotificationService,
  ) {}

  // ===== 通用 =====

  private async assertProfile(anonId: string): Promise<AnonProfileLite> {
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: PROFILE_SELECT,
    });
    if (!profile) {
      throw new BizException(30001, '匿名身份已失效，请重新获取', HttpStatus.UNAUTHORIZED);
    }
    return profile;
  }

  // 内容安全 msgSecCheck v2 必传真实 openid：仅服务端经 AnonymousProfile.userId 解析，不落瓶表/响应
  private async resolveOpenidByUserId(userId: string): Promise<string | undefined> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { openid: true },
    });
    return user?.openid;
  }

  private async isBlockedEither(a: string, b: string): Promise<boolean> {
    if (!a || !b || a === b) return false;
    const row = await this.prisma.anonBlock.findFirst({
      where: {
        OR: [
          { blockerAnonId: a, blockedAnonId: b },
          { blockerAnonId: b, blockedAnonId: a },
        ],
      },
      select: { id: true },
    });
    return !!row;
  }

  // 捞瓶隔离集合：双向 AnonBlock + 实名 UserBlock（映射回 anonId）+ 我举报过的瓶子作者
  private async getExcludedPeerSet(anonId: string, userId: string): Promise<Set<string>> {
    const excluded = new Set<string>([anonId]);
    const [anonBlocks, reports, userBlocks] = await Promise.all([
      this.prisma.anonBlock.findMany({
        where: { OR: [{ blockerAnonId: anonId }, { blockedAnonId: anonId }] },
        select: { blockerAnonId: true, blockedAnonId: true },
      }),
      this.prisma.moderationRecord.findMany({
        where: { reporterId: anonId, targetType: BOTTLE_REPORT_TARGET_TYPE },
        select: { targetId: true },
      }),
      this.prisma.userBlock.findMany({
        where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
        select: { blockerId: true, blockedId: true },
      }),
    ]);
    for (const row of anonBlocks) {
      excluded.add(row.blockerAnonId === anonId ? row.blockedAnonId : row.blockerAnonId);
    }
    for (const row of userBlocks) {
      const peerUserId = row.blockerId === userId ? row.blockedId : row.blockerId;
      const peerProfile = await this.prisma.anonymousProfile.findUnique({
        where: { userId: peerUserId },
        select: { anonId: true },
      });
      if (peerProfile) excluded.add(peerProfile.anonId);
    }
    const reportedBottleIds = reports.map((r) => r.targetId);
    if (reportedBottleIds.length > 0) {
      const reportedBottles = await this.prisma.driftBottle.findMany({
        where: { id: { in: reportedBottleIds } },
        select: { anonId: true },
      });
      for (const b of reportedBottles) excluded.add(b.anonId);
    }
    return excluded;
  }

  private toBottleVo(bottle: {
    id: string;
    channel: number;
    content: string;
    imageUrl: string | null;
    status: string;
    createdAt: Date;
  }): BottleVo {
    return {
      id: bottle.id,
      channel: bottle.channel,
      content: bottle.content,
      imageUrl: bottle.imageUrl,
      status: bottle.status,
      createdAt: bottle.createdAt.toISOString(),
    };
  }

  // 匿名片卡聚合：匿名昵称/头像 + 资料卡性别/学校/MBTI/标签；绝不返回真实 uid/openid/真实昵称
  async buildCard(anonId: string): Promise<BottleCardVo | null> {
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: PROFILE_SELECT,
    });
    if (!profile) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: profile.userId },
      select: { gender: true, school: true, mbti: true, tags: true },
    });
    const tags = Array.from(
      new Set([...(user?.tags ?? []), ...profile.interestTags, ...profile.personalityTags]),
    )
      .filter(Boolean)
      .slice(0, 12);
    return {
      anonId: profile.anonId,
      nickname: profile.nickname,
      avatar: profile.avatar,
      gender: user?.gender ?? null,
      school: user?.school ?? null,
      mbti: user?.mbti ?? null,
      tags,
      personalityTags: profile.personalityTags,
      interestTags: profile.interestTags,
      moodState: profile.moodState,
    };
  }

  // ===== 扔瓶子 =====

  async createBottle(anonId: string, dto: CreateBottleDto): Promise<BottleVo> {
    const profile = await this.assertProfile(anonId);
    const content = dto.content.trim();
    if (!content) throw new BizException(30004, '请输入瓶子内容', HttpStatus.BAD_REQUEST);
    if (content.length > BOTTLE_MAX_CONTENT_LENGTH) {
      throw new BizException(30004, `瓶子内容最多 ${BOTTLE_MAX_CONTENT_LENGTH} 字`, HttpStatus.BAD_REQUEST);
    }
    if (!isBottleChannel(dto.channel)) {
      throw new BizException(30004, '漂流频道无效', HttpStatus.BAD_REQUEST);
    }
    const imageUrl = dto.imageUrl?.trim() || null;
    if (imageUrl && !/^https?:\/\//i.test(imageUrl)) {
      throw new BizException(30004, '图片地址无效', HttpStatus.BAD_REQUEST);
    }
    const dayStart = startOfShanghaiDay();
    const todayCount = await this.prisma.driftBottle.count({
      where: { anonId, createdAt: { gte: dayStart } },
    });
    if (todayCount >= BOTTLE_DAILY_THROW_LIMIT) {
      throw new BizException(
        BOTTLE_ERROR_CODES.DAILY_LIMIT,
        '今日扔瓶次数已用完，明天再来吧',
        HttpStatus.BAD_REQUEST,
      );
    }
    // 内容安全：文字必过 checkText（传真实 openid），单图必过 checkImage；命中违规抛 90002
    // P25-04：开关开启时瓶子图改走先发后审（落库后异步提交，openid 仅写内部审核表，匿名红线不变）
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    const openid = await this.resolveOpenidByUserId(profile.userId);
    await this.moderation.checkText(content, openid);
    if (imageUrl && !asyncImageCheck) {
      await this.moderation.checkImage(imageUrl);
    }
    const bottle = await this.prisma.driftBottle.create({
      data: {
        anonId,
        channel: dto.channel,
        content,
        imageUrl,
      },
    });
    if (asyncImageCheck && imageUrl) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'drift_bottle',
          bizId: bottle.id,
          openid,
          mediaUrls: [imageUrl],
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    return this.toBottleVo(bottle);
  }

  // ===== 捞瓶子 =====

  async pickBottle(anonId: string, dto: PickBottleDto) {
    const profile = await this.assertProfile(anonId);
    const channel = dto.channel;
    if (channel !== undefined && !isBottleChannel(channel)) {
      throw new BizException(30004, '漂流频道无效', HttpStatus.BAD_REQUEST);
    }
    // P26 捞瓶前置门槛（对齐逆向）：至少先扔过一个瓶子，才能开启捞瓶权限
    const thrownCount = await this.prisma.driftBottle.count({ where: { anonId } });
    if (thrownCount === 0) {
      throw new BizException(
        BOTTLE_FULL_ERROR_CODES.PICK_NEED_THROW,
        '至少先扔一个瓶子，才能开启捞瓶权限',
        HttpStatus.FORBIDDEN,
      );
    }
    const dayStart = startOfShanghaiDay();
    const todayPicks = await this.prisma.driftBottlePick.count({
      where: { pickerAnonId: anonId, createdAt: { gte: dayStart } },
    });
    if (todayPicks >= BOTTLE_DAILY_PICK_LIMIT) {
      throw new BizException(
        BOTTLE_ERROR_CODES.DAILY_LIMIT,
        '今日捞瓶次数已用完，明天再来吧',
        HttpStatus.BAD_REQUEST,
      );
    }
    const excluded = await this.getExcludedPeerSet(anonId, profile.userId);
    const picked = await this.prisma.driftBottlePick.findMany({
      where: { pickerAnonId: anonId },
      select: { bottleId: true },
    });
    const where: Prisma.DriftBottleWhereInput = {
      status: DriftBottleStatus.ACTIVE,
      deletedAt: null,
      anonId: { notIn: [...excluded] },
    };
    if (channel !== undefined) where.channel = channel;
    if (picked.length > 0) where.id = { notIn: picked.map((p) => p.bottleId) };
    let candidates = await this.prisma.driftBottle.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: BOTTLE_PICK_CANDIDATE_LIMIT,
    });
    if ((channel === 2 || channel === 3) && candidates.length > 0) {
      const me = await this.prisma.user.findUnique({
        where: { id: profile.userId },
        select: { school: true, activeCommunityId: true },
      });
      candidates = await this.filterByChannelScope(candidates, channel, me);
    }
    if (candidates.length === 0) {
      throw new BizException(30002, '没有打捞到瓶子', HttpStatus.NOT_FOUND);
    }
    const randomIndex = Math.floor(Math.random() * candidates.length);
    const chosen = candidates[randomIndex] ?? candidates[0];
    if (!chosen) {
      throw new BizException(30002, '没有打捞到瓶子', HttpStatus.NOT_FOUND);
    }
    try {
      await this.prisma.driftBottlePick.create({
        data: { bottleId: chosen.id, pickerAnonId: anonId, action: DriftBottlePickAction.PICKED },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(30002, '没有打捞到瓶子，请再试一次', HttpStatus.NOT_FOUND);
      }
      throw e;
    }
    const author = await this.buildCard(chosen.anonId);
    return {
      picked: true,
      bottle: this.toBottleVo(chosen),
      author,
      pickedAt: new Date().toISOString(),
    };
  }

  // 频道范围：2 河=同圈（activeCommunityId 相同）；3 湖=同校（User.school 相同非空）；1 海=不限
  private async filterByChannelScope(
    candidates: BottleRow[],
    channel: BottleChannel,
    me: { school: string | null; activeCommunityId: string | null } | null,
  ): Promise<BottleRow[]> {
    if (!me) return [];
    const meSchool = me.school?.trim() ?? '';
    const meCommunity = me.activeCommunityId ?? '';
    if (channel === 3 && !meSchool) return [];
    if (channel === 2 && !meCommunity) return [];
    const authorIds = Array.from(new Set(candidates.map((c) => c.anonId)));
    const profiles = await this.prisma.anonymousProfile.findMany({
      where: { anonId: { in: authorIds } },
      select: { anonId: true, userId: true },
    });
    const userIds = Array.from(new Set(profiles.map((p) => p.userId)));
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, school: true, activeCommunityId: true },
    });
    const userMap = new Map(users.map((u) => [u.id, u]));
    const profileMap = new Map(profiles.map((p) => [p.anonId, p]));
    return candidates.filter((c) => {
      const profile = profileMap.get(c.anonId);
      if (!profile) return false;
      const user = userMap.get(profile.userId);
      if (!user) return false;
      if (channel === 3) return (user.school?.trim() ?? '') === meSchool;
      return (user.activeCommunityId ?? '') === meCommunity;
    });
  }

  // ===== 瓶纸详情 / 我的瓶子 =====

  async getBottle(anonId: string, bottleId: string) {
    const bottle = await this.prisma.driftBottle.findUnique({ where: { id: bottleId } });
    if (!bottle || bottle.status === DriftBottleStatus.DELETED || bottle.deletedAt) {
      throw new BizException(BOTTLE_ERROR_CODES.NOT_FOUND, '漂流瓶不存在或已失效', HttpStatus.NOT_FOUND);
    }
    const isOwner = bottle.anonId === anonId;
    const pick = await this.prisma.driftBottlePick.findUnique({
      where: { bottleId_pickerAnonId: { bottleId, pickerAnonId: anonId } },
    });
    // 非主人必须有过捞瓶记录（防枚举）；被下架的瓶子只有主人可见
    if (!isOwner && !pick) {
      throw new BizException(BOTTLE_ERROR_CODES.NOT_FOUND, '漂流瓶不存在或已失效', HttpStatus.NOT_FOUND);
    }
    if (!isOwner && bottle.status !== DriftBottleStatus.ACTIVE) {
      throw new BizException(BOTTLE_ERROR_CODES.NOT_FOUND, '漂流瓶不存在或已失效', HttpStatus.NOT_FOUND);
    }
    const author = await this.buildCard(bottle.anonId);
    const keptCount = isOwner
      ? await this.prisma.driftBottlePick.count({
          where: { bottleId, action: DriftBottlePickAction.KEPT },
        })
      : 0;
    return {
      ...this.toBottleVo(bottle),
      author,
      isOwner,
      pick: pick ? { id: pick.id, action: pick.action } : null,
      keptCount,
    };
  }

  async listMine(anonId: string) {
    const bottles = await this.prisma.driftBottle.findMany({
      where: { anonId, status: { not: DriftBottleStatus.DELETED } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const ids = bottles.map((b) => b.id);
    const keptMap = new Map<string, number>();
    if (ids.length > 0) {
      const keptPicks = await this.prisma.driftBottlePick.findMany({
        where: { bottleId: { in: ids }, action: DriftBottlePickAction.KEPT },
        select: { bottleId: true },
      });
      for (const p of keptPicks) {
        keptMap.set(p.bottleId, (keptMap.get(p.bottleId) ?? 0) + 1);
      }
    }
    return {
      list: bottles.map((b) => ({
        ...this.toBottleVo(b),
        keptCount: keptMap.get(b.id) ?? 0,
      })),
      total: bottles.length,
      limits: {
        dailyThrowLimit: BOTTLE_DAILY_THROW_LIMIT,
        dailyPickLimit: BOTTLE_DAILY_PICK_LIMIT,
      },
    };
  }

  async deleteBottle(anonId: string, bottleId: string) {
    const bottle = await this.prisma.driftBottle.findUnique({ where: { id: bottleId } });
    if (!bottle || bottle.anonId !== anonId || bottle.status === DriftBottleStatus.DELETED) {
      throw new BizException(BOTTLE_ERROR_CODES.NOT_FOUND, '漂流瓶不存在或已失效', HttpStatus.NOT_FOUND);
    }
    await this.prisma.driftBottle.update({
      where: { id: bottle.id },
      data: { status: DriftBottleStatus.DELETED, deletedAt: new Date() },
    });
    return { deleted: true };
  }

  // ===== 捞后动作：扔回 / 收下 / 举报 =====

  async returnBottle(anonId: string, bottleId: string) {
    const pick = await this.prisma.driftBottlePick.findUnique({
      where: { bottleId_pickerAnonId: { bottleId, pickerAnonId: anonId } },
    });
    if (!pick) {
      throw new BizException(BOTTLE_ERROR_CODES.NOT_FOUND, '请先捞起这个瓶子', HttpStatus.NOT_FOUND);
    }
    if (pick.action === DriftBottlePickAction.KEPT) {
      throw new BizException(30004, '已收下的瓶子不能扔回', HttpStatus.BAD_REQUEST);
    }
    if (pick.action === DriftBottlePickAction.PICKED) {
      await this.prisma.driftBottlePick.update({
        where: { id: pick.id },
        data: { action: DriftBottlePickAction.RETURNED },
      });
    }
    return { action: DriftBottlePickAction.RETURNED };
  }

  async keepBottle(anonId: string, bottleId: string) {
    const profile = await this.assertProfile(anonId);
    const bottle = await this.prisma.driftBottle.findUnique({ where: { id: bottleId } });
    if (
      !bottle
      || bottle.status !== DriftBottleStatus.ACTIVE
      || bottle.deletedAt
    ) {
      throw new BizException(BOTTLE_ERROR_CODES.NOT_FOUND, '漂流瓶不存在或已失效', HttpStatus.NOT_FOUND);
    }
    if (bottle.anonId === anonId) {
      throw new BizException(30004, '不能收下自己的瓶子', HttpStatus.BAD_REQUEST);
    }
    if (await this.isBlockedEither(anonId, bottle.anonId)) {
      throw new BizException(30005, '你已屏蔽对方或被对方屏蔽', HttpStatus.FORBIDDEN);
    }
    const pick = await this.prisma.driftBottlePick.findUnique({
      where: { bottleId_pickerAnonId: { bottleId, pickerAnonId: anonId } },
    });
    if (!pick) {
      throw new BizException(BOTTLE_ERROR_CODES.NOT_FOUND, '请先捞起这个瓶子', HttpStatus.NOT_FOUND);
    }
    if (
      pick.action === DriftBottlePickAction.RETURNED
      || pick.action === DriftBottlePickAction.REPORTED
    ) {
      throw new BizException(30004, '已处理过的瓶子不能收下', HttpStatus.BAD_REQUEST);
    }
    const alreadyKept = pick.action === DriftBottlePickAction.KEPT;
    if (!alreadyKept) {
      await this.prisma.driftBottlePick.update({
        where: { id: pick.id },
        data: { action: DriftBottlePickAction.KEPT },
      });
    }
    // 收下即解锁双方 1v1 匿名会话（DIRECT ChatMatch，directKey 与树洞直聊同口径）
    await this.ensureDirectMatch(anonId, bottle.anonId);
    if (!alreadyKept) {
      await this.notifyBottleOwner(bottle.anonId, profile, bottle.id);
    }
    const imCredential = await this.im.getImCredential(anonId);
    return {
      peerAnonId: bottle.anonId,
      bottleId: bottle.id,
      imCredential,
    };
  }

  async reportBottle(anonId: string, bottleId: string, reason?: string) {
    const profile = await this.assertProfile(anonId);
    const bottle = await this.prisma.driftBottle.findUnique({
      where: { id: bottleId },
      select: { id: true, anonId: true, status: true, deletedAt: true },
    });
    if (!bottle || bottle.status === DriftBottleStatus.DELETED || bottle.deletedAt) {
      throw new BizException(BOTTLE_ERROR_CODES.NOT_FOUND, '漂流瓶不存在或已失效', HttpStatus.NOT_FOUND);
    }
    if (bottle.anonId === anonId) {
      throw new BizException(30004, '不能举报自己的瓶子', HttpStatus.BAD_REQUEST);
    }
    if (reason) {
      const openid = await this.resolveOpenidByUserId(profile.userId);
      await this.moderation.checkText(reason, openid);
    }
    // 匿名红线：举报人只落 anonId；targetType=drift-bottle 供管理端举报队列审核/下架
    await this.prisma.moderationRecord.create({
      data: {
        targetType: BOTTLE_REPORT_TARGET_TYPE,
        targetId: bottle.id,
        reason: reason ?? '用户举报漂流瓶',
        reporterId: anonId,
        targetPublisherScope: PublicationScope.PLATFORM,
      },
    });
    await this.prisma.driftBottlePick.updateMany({
      where: { bottleId: bottle.id, pickerAnonId: anonId, action: DriftBottlePickAction.PICKED },
      data: { action: DriftBottlePickAction.REPORTED },
    });
    return { reported: true };
  }

  private async notifyBottleOwner(
    ownerAnonId: string,
    picker: AnonProfileLite,
    bottleId: string,
  ): Promise<void> {
    try {
      const owner = await this.prisma.anonymousProfile.findUnique({
        where: { anonId: ownerAnonId },
        select: { userId: true },
      });
      if (!owner || owner.userId === picker.userId) return;
      await this.notification.create({
        userId: owner.userId,
        type: NotificationType.BOTTLE_RECEIVED,
        title: '漂流瓶 · 有人收下了你的瓶子',
        content: `「${picker.nickname}」收下了你的漂流瓶，去聊聊吧`,
        targetType: 'drift-bottle',
        targetId: bottleId,
        actorNickname: picker.nickname,
        actorAnonymous: true,
      });
    } catch (e) {
      this.logger.warn(`bottle owner notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ===== 我的瓶子会话列表（KEPT 记录 + 复用 ChatSession 未读/最后消息）=====

  async listConversations(anonId: string) {
    const picks = await this.prisma.driftBottlePick.findMany({
      where: {
        action: DriftBottlePickAction.KEPT,
        OR: [{ pickerAnonId: anonId }, { bottle: { anonId } }],
      },
      include: {
        bottle: {
          select: { id: true, anonId: true, content: true, imageUrl: true, status: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    const seen = new Set<string>();
    const rows: Array<{
      peerAnonId: string;
      bottleId: string;
      bottleContent: string;
      bottleImage: string | null;
      bottleStatus: string;
      updatedAt: Date;
    }> = [];
    for (const p of picks) {
      if (!p.bottle) continue;
      const peerAnonId = p.bottle.anonId === anonId ? p.pickerAnonId : p.bottle.anonId;
      if (!peerAnonId || peerAnonId === anonId || seen.has(peerAnonId)) continue;
      seen.add(peerAnonId);
      rows.push({
        peerAnonId,
        bottleId: p.bottle.id,
        bottleContent: p.bottle.content,
        bottleImage: p.bottle.imageUrl,
        bottleStatus: p.bottle.status,
        updatedAt: p.updatedAt,
      });
    }
    if (rows.length === 0) {
      return { list: [], unreadTotal: 0 };
    }
    const peerIds = rows.map((r) => r.peerAnonId);
    const [profiles, sessions, blocks] = await Promise.all([
      this.prisma.anonymousProfile.findMany({
        where: { anonId: { in: peerIds } },
        select: { anonId: true, nickname: true, avatar: true, userId: true },
      }),
      this.prisma.chatSession.findMany({
        where: { ownerId: anonId, peerId: { in: peerIds } },
      }),
      this.prisma.anonBlock.findMany({
        where: { OR: [{ blockerAnonId: anonId }, { blockedAnonId: anonId }] },
        select: { blockerAnonId: true, blockedAnonId: true },
      }),
    ]);
    const profileMap = new Map(profiles.map((p) => [p.anonId, p]));
    const userIds = Array.from(new Set(profiles.map((p) => p.userId).filter(Boolean)));
    const userGenderMap = new Map<string, string | null>();
    if (userIds.length > 0) {
      const users = await this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, gender: true },
      });
      for (const u of users) userGenderMap.set(u.id, u.gender ?? null);
    }
    const sessionMap = new Map(sessions.map((s) => [s.peerId, s]));
    const blockedSet = new Set<string>();
    for (const b of blocks) {
      blockedSet.add(b.blockerAnonId === anonId ? b.blockedAnonId : b.blockerAnonId);
    }
    let unreadTotal = 0;
    const list = rows
      .filter((r) => !blockedSet.has(r.peerAnonId))
      .map((r) => {
        const profile = profileMap.get(r.peerAnonId);
        const session = sessionMap.get(r.peerAnonId);
        const unreadCount = session?.unreadCount ?? 0;
        unreadTotal += unreadCount;
        return {
          peerAnonId: r.peerAnonId,
          peerNickname: profile?.nickname ?? '匿名用户',
          peerAvatar: profile?.avatar ?? null,
          peerGender: profile?.userId ? userGenderMap.get(profile.userId) ?? null : null,
          bottleId: r.bottleId,
          bottleContent: r.bottleContent,
          bottleImage: r.bottleImage,
          bottleStatus: r.bottleStatus,
          lastMessage: session?.lastMessage ?? '',
          lastAt: (session?.lastAt ?? r.updatedAt).toISOString(),
          unreadCount,
        };
      });
    return { list, unreadTotal };
  }

  // ===== 瓶聊（复用 ChatService：审核/未读/撤回/WS 均由 chat 负责）=====

  private async hasChatRelation(a: string, b: string): Promise<boolean> {
    const pick = await this.prisma.driftBottlePick.findFirst({
      where: {
        action: DriftBottlePickAction.KEPT,
        OR: [
          { pickerAnonId: a, bottle: { anonId: b } },
          { pickerAnonId: b, bottle: { anonId: a } },
        ],
      },
      select: { id: true },
    });
    if (pick) return true;
    const match = await this.prisma.chatMatch.findFirst({
      where: {
        status: MatchStatus.ACTIVE,
        OR: [
          { anonIdA: a, anonIdB: b },
          { anonIdA: b, anonIdB: a },
        ],
      },
      select: { id: true },
    });
    return !!match;
  }

  async sendBottleMessage(
    anonId: string,
    peerAnonId: string,
    content: string,
    type?: string,
  ): Promise<MessageVo> {
    await this.assertProfile(anonId);
    if (!peerAnonId || peerAnonId === anonId) {
      throw new BizException(30004, '消息对象无效', HttpStatus.BAD_REQUEST);
    }
    if (!content || !content.trim()) {
      throw new BizException(30004, '消息内容无效', HttpStatus.BAD_REQUEST);
    }
    if (await this.isBlockedEither(anonId, peerAnonId)) {
      throw new BizException(30005, '你已屏蔽对方或被对方屏蔽', HttpStatus.FORBIDDEN);
    }
    if (!(await this.hasChatRelation(anonId, peerAnonId))) {
      throw new BizException(30003, '瓶子会话未解锁，不能发送消息', HttpStatus.FORBIDDEN);
    }
    const prior = await this.prisma.chatMessage.count({
      where: {
        groupId: null,
        OR: [
          { fromId: anonId, toId: peerAnonId },
          { fromId: peerAnonId, toId: anonId },
        ],
      },
    });
    const msgType = type === 'image' ? 'image' : 'text';
    // 文字 checkText / 图片 checkImage 由 ChatService 内联完成（含 openid 解析，命中抛 90002）
    const msg = await this.chat.sendMessage(anonId, peerAnonId, content, msgType);
    if (prior === 0) {
      await this.notifyNewChat(anonId, peerAnonId);
    }
    return msg;
  }

  private async notifyNewChat(anonId: string, peerAnonId: string): Promise<void> {
    try {
      const [me, peer] = await Promise.all([
        this.prisma.anonymousProfile.findUnique({
          where: { anonId },
          select: { userId: true, nickname: true },
        }),
        this.prisma.anonymousProfile.findUnique({
          where: { anonId: peerAnonId },
          select: { userId: true },
        }),
      ]);
      if (!me || !peer || peer.userId === me.userId) return;
      await this.notification.create({
        userId: peer.userId,
        type: NotificationType.BOTTLE_MESSAGE,
        title: '漂流瓶 · 新消息',
        content: `「${me.nickname}」给你发来一条瓶聊消息`,
        targetType: 'bottle-chat',
        targetId: anonId,
        actorNickname: me.nickname,
        actorAnonymous: true,
      });
    } catch (e) {
      this.logger.warn(`bottle chat notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async listBottleMessages(
    anonId: string,
    peerAnonId: string,
    cursor?: string,
    limit = 50,
  ): Promise<MessageListResult> {
    if (!peerAnonId) {
      throw new BizException(30004, '消息对象无效', HttpStatus.BAD_REQUEST);
    }
    if (!(await this.hasChatRelation(anonId, peerAnonId))) {
      throw new BizException(30003, '瓶子会话未解锁，不能查看消息', HttpStatus.FORBIDDEN);
    }
    return this.chat.listMessages(anonId, peerAnonId, cursor, limit);
  }

  async readBottleChat(anonId: string, peerAnonId: string): Promise<{ readAt: string }> {
    if (!peerAnonId) {
      throw new BizException(30004, '消息对象无效', HttpStatus.BAD_REQUEST);
    }
    if (!(await this.hasChatRelation(anonId, peerAnonId))) {
      throw new BizException(30003, '瓶子会话未解锁，不能查看消息', HttpStatus.FORBIDDEN);
    }
    return this.chat.markRead(anonId, peerAnonId);
  }

  async getImCredential(anonId: string): Promise<ImCredential> {
    await this.assertProfile(anonId);
    return this.im.getImCredential(anonId);
  }

  // ===== 匿名片卡 / 匹配池 =====

  async getMyCard(anonId: string) {
    const profile = await this.assertProfile(anonId);
    const card = await this.buildCard(anonId);
    const pool = await this.prisma.bottleMatchPool.findUnique({
      where: { anonId },
      select: { isInPool: true },
    });
    const dayStart = startOfShanghaiDay();
    const [todayThrows, todayPicks, totalThrows] = await Promise.all([
      this.prisma.driftBottle.count({ where: { anonId, createdAt: { gte: dayStart } } }),
      this.prisma.driftBottlePick.count({ where: { pickerAnonId: anonId, createdAt: { gte: dayStart } } }),
      this.prisma.driftBottle.count({ where: { anonId } }),
    ]);
    return {
      card: card ?? {
        anonId: profile.anonId,
        nickname: profile.nickname,
        avatar: profile.avatar,
        gender: null,
        school: null,
        mbti: null,
        tags: [...profile.interestTags, ...profile.personalityTags],
        personalityTags: profile.personalityTags,
        interestTags: profile.interestTags,
        moodState: profile.moodState,
      },
      isInPool: !!pool?.isInPool,
      hasThrown: totalThrows > 0,
      limits: {
        dailyThrowLimit: BOTTLE_DAILY_THROW_LIMIT,
        dailyPickLimit: BOTTLE_DAILY_PICK_LIMIT,
        throwRemaining: Math.max(0, BOTTLE_DAILY_THROW_LIMIT - todayThrows),
        pickRemaining: Math.max(0, BOTTLE_DAILY_PICK_LIMIT - todayPicks),
      },
    };
  }

  async getCard(selfAnonId: string, targetAnonId: string): Promise<BottleCardVo> {
    if (!targetAnonId) {
      throw new BizException(30004, '匿名用户无效', HttpStatus.BAD_REQUEST);
    }
    if (selfAnonId !== targetAnonId && (await this.isBlockedEither(selfAnonId, targetAnonId))) {
      throw new BizException(30005, '内容不可见', HttpStatus.FORBIDDEN);
    }
    const card = await this.buildCard(targetAnonId);
    if (!card) {
      throw new BizException(30012, '匿名用户不存在', HttpStatus.NOT_FOUND);
    }
    return card;
  }

  async setMatchPool(anonId: string, isInPool: boolean) {
    const card = await this.buildCard(anonId);
    if (!card) {
      throw new BizException(30001, '匿名身份已失效，请重新获取', HttpStatus.UNAUTHORIZED);
    }
    const pool = await this.prisma.bottleMatchPool.upsert({
      where: { anonId },
      update: {
        isInPool,
        gender: card.gender,
        school: card.school,
        mbti: card.mbti,
        tags: card.tags,
      },
      create: {
        anonId,
        isInPool,
        gender: card.gender,
        school: card.school,
        mbti: card.mbti,
        tags: card.tags,
      },
    });
    return { isInPool: pool.isInPool, card };
  }

  // 同步匹配：从开启「在池」的匿名用户中按资料卡筛选随机返回一张匹配卡（不建会话，开聊走 openMatchChat）
  async matchPool(anonId: string, dto: MatchQueryDto) {
    const profile = await this.assertProfile(anonId);
    const myPool = await this.prisma.bottleMatchPool.findUnique({ where: { anonId } });
    if (!myPool || !myPool.isInPool) {
      throw new BizException(30004, '请先开启匹配池', HttpStatus.BAD_REQUEST);
    }
    const myCard = await this.buildCard(anonId);
    const excluded = await this.getExcludedPeerSet(anonId, profile.userId);
    const where: Prisma.BottleMatchPoolWhereInput = {
      isInPool: true,
      anonId: { notIn: [...excluded] },
    };
    if (dto.gender) where.gender = dto.gender;
    const school = dto.school?.trim();
    if (school) where.school = school;
    const mbti = normalizeMbti(dto.mbti);
    if (mbti) where.mbti = mbti;
    const tag = dto.tag?.trim();
    if (tag) where.tags = { has: tag };
    const candidates = await this.prisma.bottleMatchPool.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: BOTTLE_MATCH_CANDIDATE_LIMIT,
    });
    if (candidates.length === 0) {
      throw new BizException(30002, '暂时没有合适的匹配对象', HttpStatus.NOT_FOUND);
    }
    const candidateIds = candidates.map((c) => c.anonId);
    const profiles = await this.prisma.anonymousProfile.findMany({
      where: { anonId: { in: candidateIds } },
      select: { anonId: true },
    });
    const activeSet = new Set(profiles.map((p) => p.anonId));
    const valid = candidates.filter((c) => activeSet.has(c.anonId));
    if (valid.length === 0) {
      throw new BizException(30002, '暂时没有合适的匹配对象', HttpStatus.NOT_FOUND);
    }
    const chosen = valid[Math.floor(Math.random() * valid.length)] ?? valid[0];
    if (!chosen) {
      throw new BizException(30002, '暂时没有合适的匹配对象', HttpStatus.NOT_FOUND);
    }
    const card = await this.buildCard(chosen.anonId);
    if (!card) {
      throw new BizException(30002, '暂时没有合适的匹配对象', HttpStatus.NOT_FOUND);
    }
    const mine = new Set(myCard?.tags ?? []);
    const matchedTags = card.tags.filter((t) => mine.has(t));
    return {
      matched: true,
      card,
      matchedTags,
      matchScore: this.computeMatchScore(myCard?.tags ?? [], card.tags),
    };
  }

  async openMatchChat(anonId: string, targetAnonId: string) {
    const myProfile = await this.assertProfile(anonId);
    if (!targetAnonId || targetAnonId === anonId) {
      throw new BizException(30004, '匹配对象无效', HttpStatus.BAD_REQUEST);
    }
    if (await this.isBlockedEither(anonId, targetAnonId)) {
      throw new BizException(30005, '你已屏蔽对方或被对方屏蔽', HttpStatus.FORBIDDEN);
    }
    const targetPool = await this.prisma.bottleMatchPool.findUnique({
      where: { anonId: targetAnonId },
      select: { isInPool: true },
    });
    if (!targetPool?.isInPool) {
      throw new BizException(30002, '对方不在匹配池中', HttpStatus.NOT_FOUND);
    }
    const targetProfile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId: targetAnonId },
      select: { userId: true },
    });
    if (!targetProfile) {
      throw new BizException(30012, '匿名用户不存在', HttpStatus.NOT_FOUND);
    }
    await this.ensureDirectMatch(anonId, targetAnonId);
    try {
      if (targetProfile.userId !== myProfile.userId) {
        await this.notification.create({
          userId: targetProfile.userId,
          type: NotificationType.BOTTLE_MATCH,
          title: '漂流瓶 · 新的匹配',
          content: `「${myProfile.nickname}」在匹配池选择了你，去聊聊吧`,
          targetType: 'drift-bottle',
          targetId: targetAnonId,
          actorNickname: myProfile.nickname,
          actorAnonymous: true,
        });
      }
    } catch (e) {
      this.logger.warn(`bottle match notify failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    const [imCredential, card] = await Promise.all([
      this.im.getImCredential(anonId),
      this.buildCard(targetAnonId),
    ]);
    return { peerAnonId: targetAnonId, imCredential, card };
  }

  private async ensureDirectMatch(a: string, b: string): Promise<void> {
    const directKey = [a, b].sort().join(':');
    await this.prisma.chatMatch.upsert({
      where: { directKey },
      update: { status: MatchStatus.ACTIVE },
      create: {
        anonIdA: a,
        anonIdB: b,
        kind: MatchKind.DIRECT,
        directKey,
        status: MatchStatus.ACTIVE,
        matchedTags: [],
        expireAt: null,
      },
    });
  }

  private computeMatchScore(tagsA: string[], tagsB: string[]): number {
    const setA = new Set(tagsA);
    const setB = new Set(tagsB);
    const matched = [...setA].filter((t) => setB.has(t));
    const unionSize = new Set([...tagsA, ...tagsB]).size;
    return unionSize === 0 ? 0 : Math.round((matched.length / unionSize) * 100);
  }
}
