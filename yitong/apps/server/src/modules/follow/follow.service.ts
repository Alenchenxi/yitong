import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { PublicationScope, type Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import {
  computeAge,
  computeSincerity,
  isVipActive,
  maskNumberId,
  normalizeHobbies,
} from '../../common/profile/profile.util';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfessionService } from '../confession/confession.service';
import { ModerationService } from '../moderation/moderation.service';
import { NotificationService, NotificationType } from '../notification/notification.service';

// 错误码 70004 关注段；70010-70013 拉黑段（70001-70003 收藏段占用）
// 70004 不能关注自己 / 70010 不能拉黑自己 / 70011 已拉黑或已被拉黑无法关注 / 70013 拉黑对象不存在

// P21-06 最近访客三态：
// 1) 普通访客（可点，查看主页）2) 隐身访客（神秘访客，头像脱敏，不可点，不透传 userId）
// 3) 访客不可访问（防御态：visitor 缺失时模糊展示）
export interface VisitorListVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  lastVisitAt: string;
  visitCount: number;
  accessible: boolean;
  isIncognito: boolean;
  btnText: string;
}

export function buildVisitorItem(
  visitId: string,
  visitor: { id: string; nickname: string; avatarUrl: string | null; visitIncognito?: boolean | null } | null | undefined,
  lastVisitAt: Date,
  visitCount: number,
): VisitorListVo {
  if (!visitor?.id) {
    return {
      userId: '',
      nickname: '神秘访客',
      avatarUrl: null,
      lastVisitAt: lastVisitAt.toISOString(),
      visitCount,
      accessible: false,
      isIncognito: false,
      btnText: '暂不可访问',
    };
  }
  if (visitor.visitIncognito) {
    return {
      // 用访问记录 id 生成不可逆占位 key，不透传真实 userId
      userId: `incognito-${visitId}`,
      nickname: '神秘访客',
      avatarUrl: null,
      lastVisitAt: lastVisitAt.toISOString(),
      visitCount,
      accessible: false,
      isIncognito: true,
      btnText: '隐身访问',
    };
  }
  return {
    userId: visitor.id,
    nickname: visitor.nickname,
    avatarUrl: visitor.avatarUrl,
    lastVisitAt: lastVisitAt.toISOString(),
    visitCount,
    accessible: true,
    isIncognito: false,
    btnText: '查看主页',
  };
}

@Injectable()
export class FollowService {
  private readonly logger = new Logger(FollowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notification: NotificationService,
    private readonly confession: ConfessionService,
    @Optional() private readonly moderation?: ModerationService,
  ) {}

  // toggle 关注：已关注则取关，未关注则关注
  async toggle(followerId: string, followeeId: string) {
    if (followerId === followeeId) {
      throw new BizException(70004, '不能关注自己', HttpStatus.BAD_REQUEST);
    }
    const target = await this.prisma.user.findUnique({
      where: { id: followeeId },
      select: { id: true, deletedAt: true },
    });
    if (!target || target.deletedAt) {
      throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    }
    const existing = await this.prisma.follow.findUnique({
      where: { followerId_followeeId: { followerId, followeeId } },
    });
    if (existing) {
      await this.prisma.follow.delete({ where: { id: existing.id } });
      return { following: false };
    }
    // P12 拉黑隔离：任一方拉黑另一方时禁止关注
    const blocked = await this.prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: followerId, blockedId: followeeId },
          { blockerId: followeeId, blockedId: followerId },
        ],
      },
      select: { id: true },
    });
    if (blocked) {
      throw new BizException(70011, '已拉黑或已被拉黑，无法关注', HttpStatus.FORBIDDEN);
    }
    await this.prisma.follow.create({ data: { followerId, followeeId } });
    // P0-11 关注通知（注明来源表白墙；followerId !== followeeId 已校验，取关不通知）
    void this.notification
      .createFromActor({
        actorUid: followerId,
        targetUid: followeeId,
        type: NotificationType.POST_FOLLOW,
        title: '表白墙 · 新粉丝',
        content: (a) => `${a} 关注了你`,
        targetType: 'user',
        targetId: followerId,
      })
      .catch((e: unknown) =>
        this.logger.warn(`notify follow failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    return { following: true };
  }

  // 查当前用户是否关注了目标
  async isFollowing(followerId: string, followeeId: string) {
    const f = await this.prisma.follow.findUnique({
      where: { followerId_followeeId: { followerId, followeeId } },
      select: { id: true },
    });
    return { following: !!f };
  }

  // P2-55 / P12 表白墙实名用户主页（homepage 对齐）：
  // 公开资料、人气值、成就徽章、VIP、最近访客、资料卡（性别/年龄/MBTI/家乡等）、拉黑隔离 + 当前圈公开动态。
  async getProfile(viewerId: string, targetId: string, page: number, pageSize: number) {
    const user = await this.prisma.user.findFirst({
      where: { id: targetId, deletedAt: null },
      // P0-26 他人主页展示介绍/相册/标签 + P12 资料卡；phone/wechat 等隐私字段不选取、不返回
      select: {
        id: true,
        nickname: true,
        avatarUrl: true,
        gender: true,
        birthday: true,
        introduction: true,
        photos: true,
        tags: true,
        school: true,
        signature: true,
        mbti: true,
        height: true,
        weight: true,
        hometown: true,
        hobbies: true,
        numberId: true,
        showInfo: true,
        showVipBadge: true,
        numberIdDisplay: true,
        vipLevel: true,
        vipExpireAt: true,
        activeCommunity: { select: { name: true } },
      },
    });
    if (!user) {
      throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    }
    const isSelf = viewerId === targetId;
    const [blockedByMeRow, blockedMeRow] = isSelf
      ? [null, null]
      : await Promise.all([
          this.prisma.userBlock.findUnique({
            where: { blockerId_blockedId: { blockerId: viewerId, blockedId: targetId } },
            select: { id: true },
          }),
          this.prisma.userBlock.findUnique({
            where: { blockerId_blockedId: { blockerId: targetId, blockedId: viewerId } },
            select: { id: true },
          }),
        ]);
    const blockedByMe = !!blockedByMeRow;
    const blockedMe = !!blockedMeRow;
    const blocked = blockedByMe || blockedMe;

    const [following, followerCount, followingCount, posts] = await Promise.all([
      isSelf || blocked
        ? Promise.resolve(null)
        : this.prisma.follow.findUnique({
            where: {
              followerId_followeeId: {
                followerId: viewerId,
                followeeId: targetId,
              },
            },
            select: { id: true },
          }),
      this.prisma.follow.count({
        where: { followeeId: targetId, follower: { deletedAt: null } },
      }),
      this.prisma.follow.count({
        where: { followerId: targetId, followee: { deletedAt: null } },
      }),
      blocked
        ? Promise.resolve({ list: [], total: 0, page, pageSize })
        : this.confession.listPublicAuthorPosts(viewerId, targetId, page, pageSize),
    ]);

    // 最近访客：过滤双向拉黑与已注销访客；首次进入主页（page=1）记录一次访问
    // 隐私：仅本人可见访客 userId/nickname；他人视角只返回头像与计数
    let recentVisitors: Array<{
      userId?: string;
      nickname?: string;
      avatarUrl: string | null;
    }> = [];
    let recentVisitorCount = 0;
    if (!blocked) {
      if (!isSelf && page === 1) {
        try {
          await this.prisma.userVisit.upsert({
            where: { visitorId_targetId: { visitorId: viewerId, targetId } },
            create: { visitorId: viewerId, targetId, visitCount: 1, lastVisitAt: new Date() },
            update: { visitCount: { increment: 1 }, lastVisitAt: new Date() },
          });
        } catch (e: unknown) {
          this.logger.warn(`record visit failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const blockedPairs = await this.prisma.userBlock.findMany({
        where: { OR: [{ blockerId: targetId }, { blockedId: targetId }] },
        select: { blockerId: true, blockedId: true },
      });
      const excluded = new Set<string>();
      for (const pair of blockedPairs) {
        excluded.add(pair.blockerId === targetId ? pair.blockedId : pair.blockerId);
      }
      const visitorWhere: Prisma.UserVisitWhereInput = {
        targetId,
        visitor: { deletedAt: null },
        ...(excluded.size > 0 ? { visitorId: { notIn: [...excluded] } } : {}),
      };
      const [visitRows, visitCount] = await Promise.all([
        this.prisma.userVisit.findMany({
          where: visitorWhere,
          orderBy: { lastVisitAt: 'desc' },
          take: 5,
          include: { visitor: { select: { id: true, nickname: true, avatarUrl: true, visitIncognito: true } } },
        }),
        this.prisma.userVisit.count({ where: visitorWhere }),
      ]);
      // P21-06 隐身访问：本人与他人都只看到「神秘访客」/空头像，不暴露真实 userId/昵称/头像
      recentVisitors = visitRows.map((v) => {
        if (v.visitor.visitIncognito) {
          return { nickname: '神秘访客', avatarUrl: null };
        }
        return isSelf
          ? {
              userId: v.visitor.id,
              nickname: v.visitor.nickname,
              avatarUrl: v.visitor.avatarUrl,
            }
          : { avatarUrl: v.visitor.avatarUrl };
      });
      recentVisitorCount = visitCount;
    }

    // 人气值复用 P1 人品账户余额（人品体系供赞赏/攒局/主页人气共用）
    const pointAccount = blocked
      ? null
      : await this.prisma.pointAccount.findUnique({
          where: { userId: targetId },
          select: { balance: true },
        });
    const popularity = blocked ? 0 : pointAccount?.balance ?? 0;

    const hobbies = blocked ? [] : normalizeHobbies(user.hobbies);
    const signature = blocked ? null : user.signature;
    const sincerity = blocked
      ? 0
      : computeSincerity({
          birthday: user.birthday,
          hometown: user.hometown,
          height: user.height,
          weight: user.weight,
          mbti: user.mbti,
          hobbies,
          signature,
        });
    // showVipBadge=false 时非本人视角不暴露 VIP 身份（isVip=false / vipLevel=0），本人保留真实值
    const vipActive = !blocked && isVipActive(user);
    const isVip = vipActive && (isSelf || user.showVipBadge);
    const showPersonalInfo = !blocked && (isSelf || user.showInfo);
    const vipBadgeVisible = isVip && (isSelf || user.showVipBadge);
    const numberIdVisible = !blocked && (isSelf || user.numberIdDisplay);
    const numberId = numberIdVisible
      ? String(user.numberId)
      : maskNumberId(user.numberId);

    const postCount = blocked ? 0 : posts.total;
    const achievements: Array<{ key: string; name: string; emoji: string }> = [];
    if (!blocked) {
      achievements.push({ key: 'newcomer', name: '初来乍到', emoji: '🌱' });
      if (postCount >= 5) achievements.push({ key: 'poster', name: '发帖达人', emoji: '📝' });
      if (popularity >= 200) achievements.push({ key: 'popular', name: '人气之星', emoji: '🔥' });
      if (followerCount >= 10) achievements.push({ key: 'charming', name: '魅力之星', emoji: '💛' });
      if (sincerity >= 100) achievements.push({ key: 'sincere', name: '诚意满满', emoji: '✨' });
    }

    return {
      userId: user.id,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      // P0-26 他人主页公开资料（photos Json 归一化为 string[]）
      introduction: blocked ? null : user.introduction,
      photos: blocked
        ? []
        : Array.isArray(user.photos)
          ? user.photos.filter((p): p is string => typeof p === 'string')
          : [],
      tags: blocked ? [] : user.tags,
      // P12 资料主页字段
      school: blocked ? '' : user.school?.trim() || user.activeCommunity?.name || '',
      signature,
      hobbies,
      sincerity,
      gender: showPersonalInfo ? user.gender : null,
      age: showPersonalInfo ? computeAge(user.birthday) : null,
      mbti: showPersonalInfo ? user.mbti : null,
      height: showPersonalInfo ? user.height : null,
      weight: showPersonalInfo ? user.weight : null,
      hometown: showPersonalInfo ? user.hometown : null,
      numberId,
      numberIdVisible,
      popularity,
      vipLevel: isVip ? user.vipLevel : 0,
      isVip,
      vipBadgeVisible,
      showInfo: user.showInfo,
      achievements,
      recentVisitors,
      recentVisitorCount,
      blocked,
      blockedByMe,
      blockedMe,
      isSelf,
      following: !!following,
      followerCount,
      followingCount,
      postCount,
      posts,
    };
  }

  // ===== P12 最近访客 =====

  // 我的最近访客列表（仅本人；过滤双向拉黑与已注销访客）
  async listMyVisitors(uid: string, page: number, pageSize: number) {
    const blockedPairs = await this.prisma.userBlock.findMany({
      where: { OR: [{ blockerId: uid }, { blockedId: uid }] },
      select: { blockerId: true, blockedId: true },
    });
    const excluded = new Set<string>();
    for (const pair of blockedPairs) {
      excluded.add(pair.blockerId === uid ? pair.blockedId : pair.blockerId);
    }
    const where: Prisma.UserVisitWhereInput = {
      targetId: uid,
      visitor: { deletedAt: null },
      ...(excluded.size > 0 ? { visitorId: { notIn: [...excluded] } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.userVisit.findMany({
        where,
        orderBy: { lastVisitAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          visitor: { select: { id: true, nickname: true, avatarUrl: true, visitIncognito: true } },
        },
      }),
      this.prisma.userVisit.count({ where }),
    ]);
    return {
      list: rows.map((v) =>
        buildVisitorItem(
          v.id,
          v.visitor,
          v.lastVisitAt,
          v.visitCount,
        ),
      ),
      total,
      page,
      pageSize,
    };
  }

  // ===== P21-06 隐身访问开关（登录用户，服务端持久化）=====

  async getVisitIncognito(uid: string): Promise<{ visitIncognito: boolean }> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { visitIncognito: true },
    });
    return { visitIncognito: !!user?.visitIncognito };
  }

  async setVisitIncognito(uid: string, enabled: boolean): Promise<{ visitIncognito: boolean }> {
    const user = await this.prisma.user.update({
      where: { id: uid },
      data: { visitIncognito: enabled },
      select: { visitIncognito: true },
    });
    return { visitIncognito: !!user.visitIncognito };
  }

  // ===== P12 拉黑 =====

  async block(blockerId: string, blockedId: string) {
    if (blockerId === blockedId) {
      throw new BizException(70010, '不能拉黑自己', HttpStatus.BAD_REQUEST);
    }
    const target = await this.prisma.user.findFirst({
      where: { id: blockedId, deletedAt: null },
      select: { id: true },
    });
    if (!target) {
      throw new BizException(70013, '拉黑对象不存在', HttpStatus.NOT_FOUND);
    }
    await this.prisma.userBlock.upsert({
      where: { blockerId_blockedId: { blockerId, blockedId } },
      create: { blockerId, blockedId },
      update: {},
    });
    // 拉黑即解除双向关注关系（隔离生效）
    await this.prisma.follow.deleteMany({
      where: {
        OR: [
          { followerId: blockerId, followeeId: blockedId },
          { followerId: blockedId, followeeId: blockerId },
        ],
      },
    });
    return { blocked: true };
  }

  async unblock(blockerId: string, blockedId: string) {
    if (!blockedId) {
      throw new BizException(70013, '拉黑对象不存在', HttpStatus.BAD_REQUEST);
    }
    await this.prisma.userBlock.deleteMany({ where: { blockerId, blockedId } });
    return { blocked: false };
  }

  // P13 举报用户（写 ModerationRecord，targetType=user，管理员审核队列可见；平台级处置）
  async reportUser(reporterId: string, targetId: string, reason?: string) {
    if (reporterId === targetId) {
      throw new BizException(40003, '不能举报自己', HttpStatus.BAD_REQUEST);
    }
    const target = await this.prisma.user.findFirst({
      where: { id: targetId, deletedAt: null },
      select: { id: true },
    });
    if (!target) throw new BizException(70013, '举报对象不存在', HttpStatus.NOT_FOUND);
    const finalReason = reason?.trim();
    // P13 返工 P1：举报原因（含自定义输入）落库前走内容安全，先取举报人 openid
    if (finalReason && this.moderation) {
      const reporter = await this.prisma.user.findUnique({ where: { id: reporterId }, select: { openid: true } });
      await this.moderation.checkText(finalReason, reporter?.openid);
    }
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'user',
        targetId,
        reason: finalReason || '用户举报用户',
        reporterId,
        targetPublisherScope: PublicationScope.PLATFORM,
      },
    });
    return { reported: true };
  }

  // 我的拉黑列表
  async listBlocks(uid: string, page: number, pageSize: number) {
    const [rows, total] = await Promise.all([
      this.prisma.userBlock.findMany({
        where: { blockerId: uid },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { blocked: { select: { id: true, nickname: true, avatarUrl: true } } },
      }),
      this.prisma.userBlock.count({ where: { blockerId: uid } }),
    ]);
    return {
      list: rows.map((b) => ({
        userId: b.blocked.id,
        nickname: b.blocked.nickname,
        avatarUrl: b.blocked.avatarUrl,
        blockedAt: b.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // P1-09 关注列表：我（followerId）关注的人
  async listFollowing(uid: string, page: number, pageSize: number) {
    const [items, total] = await Promise.all([
      this.prisma.follow.findMany({
        where: { followerId: uid, followee: { deletedAt: null } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { followee: { select: { id: true, nickname: true, avatarUrl: true } } },
      }),
      this.prisma.follow.count({ where: { followerId: uid, followee: { deletedAt: null } } }),
    ]);
    return {
      list: items.map((f) => ({
        userId: f.followee.id,
        nickname: f.followee.nickname,
        avatarUrl: f.followee.avatarUrl,
        followedAt: f.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // P1-09 粉丝列表：关注了我的人
  async listFollowers(uid: string, page: number, pageSize: number) {
    const [items, total] = await Promise.all([
      this.prisma.follow.findMany({
        where: { followeeId: uid, follower: { deletedAt: null } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { follower: { select: { id: true, nickname: true, avatarUrl: true } } },
      }),
      this.prisma.follow.count({ where: { followeeId: uid, follower: { deletedAt: null } } }),
    ]);
    return {
      list: items.map((f) => ({
        userId: f.follower.id,
        nickname: f.follower.nickname,
        avatarUrl: f.follower.avatarUrl,
        followedAt: f.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }
}
