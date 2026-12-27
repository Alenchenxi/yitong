import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  Community,
  CommunityMemberRole,
  CommunityStatus,
  ContentVisibilityScope,
  PostStatus,
  PostVisibility,
  PublicationScope,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { BizException } from '../../common/exceptions/biz.exception';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import type {
  BannerVo,
  CommunityMineAllResult,
  CommunityMineResult,
  CommunityInviteResult,
  CommunityStatusVo,
  CommunityVo,
  CreateCommunityResult,
  TodayHotItem,
} from './community.types';
import type { CreateCommunityDto } from './dto/community.dto';

/** P2-26 AppConfig key for community audit switch */
const CFG_COMMUNITY_NEED_REVIEW = 'community.need_review';
const ERR_RESUBMIT_FORBIDDEN = 10003; // 复用「无权限」码
const ERR_RESUBMIT_BAD_STATE = 40004; // 复用「状态非法流转」码

// 默认圈子（迁移 seed 固定 id cm_default；存量内容 + 新用户惰性加入都落到它）
export const DEFAULT_COMMUNITY_ID = 'cm_default';

// 错误码 8xxxx 圈子段（80010+；80001-80003 为拉新段保留）
const ERR_COMMUNITY_NOT_FOUND = 80010;
const ERR_COMMUNITY_DISABLED = 80011;
const ERR_ALREADY_MEMBER = 80012;
const ERR_NOT_MEMBER = 80013;
const ERR_NOT_JOINED = 80014; // 未加入任何圈子（写路径引导加入）
const ERR_COMMUNITY_FORBIDDEN = 80015;

interface CommunityStats {
  memberCount: number;
  postCount: number;
}

@Injectable()
export class CommunityService {
  readonly defaultCommunityId = DEFAULT_COMMUNITY_ID;

  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    @Optional() private readonly publication?: PublicationPolicyService,
  ) {}

  private get publicationPolicy(): PublicationPolicyService {
    return this.publication ?? new PublicationPolicyService(this.prisma);
  }

  /**
   * 用户当前圈子 id（写路径单真相源）：
   * - 已有 activeCommunityId 且圈子 ACTIVE → 返回
   * - 否则抛 80014「请先加入圈子」（不再惰性自动加入 cm_default，否则加入页永不出现）
   * 发帖/发岗等写入口调用；读路径（feed/banners）用 resolveFeedCommunityId 兜底默认圈。
   */
  async getActiveCommunityId(uid: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { activeCommunityId: true },
    });
    const activeId = user?.activeCommunityId;
    if (activeId) {
      const active = await this.prisma.community.findUnique({
        where: { id: activeId },
        select: { status: true, deletedAt: true },
      });
      if (active && !active.deletedAt && active.status === CommunityStatus.ACTIVE) return activeId;
    }
    throw new BizException(ERR_NOT_JOINED, '请先加入圈子', HttpStatus.FORBIDDEN);
  }

  /**
   * 读路径圈子兜底（feed/banners/今日上头等）：
   * - 显式传入 communityId → 直接用
   * - 否则取用户当前圈子，ACTIVE 才用；未加入/失效 → 兜底默认圈子 cm_default（不抛错）
   * 写路径（发帖/发岗）仍走 getActiveCommunityId 严格抛 80014。
   */
  async resolveFeedCommunityId(uid: string, requested?: string | null): Promise<string> {
    if (requested) {
      const community = await this.prisma.community.findUnique({
        where: { id: requested },
        select: { status: true, deletedAt: true },
      });
      if (!community || community.deletedAt || community.status !== CommunityStatus.ACTIVE) {
        throw new BizException(80010, '圈子不存在或不可用', HttpStatus.NOT_FOUND);
      }
      return requested;
    }
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { activeCommunityId: true },
    });
    const activeId = user?.activeCommunityId;
    if (activeId) {
      const active = await this.prisma.community.findUnique({
        where: { id: activeId },
        select: { status: true, deletedAt: true },
      });
      if (active && !active.deletedAt && active.status === CommunityStatus.ACTIVE) return activeId;
    }
    return DEFAULT_COMMUNITY_ID;
  }

  /**
   * 记录浏览量：ContentView 去重（同 target+viewer+hourBucket 只记 1 次）。
   * fire-and-forget 调用（如 GET 详情埋点），失败静默（.catch 在上层）。
   * 红线：anon_post 的 viewerKey 必须传 anonId，绝不传真实 uid。
   */
  async recordContentView(targetType: 'post' | 'anon_post', targetId: string, viewerKey: string): Promise<void> {
    const hourBucket = Math.floor(Date.now() / 3_600_000);
    try {
      await this.prisma.contentView.create({
        data: { targetType, targetId, viewerKey, hourBucket },
        select: { id: true },
      });
    } catch {
      // P2002 去重：同 (target, viewer, hourBucket) 已存在则忽略
    }
  }

  /** 全部 ACTIVE 圈子 + 当前用户 isMember/myRole/managedByMe；可选按 category 过滤（广场左侧分类） */
  async listPublic(uid: string, category?: string): Promise<CommunityVo[]> {
    const [communities, memberships, consoleScope] = await Promise.all([
      this.prisma.community.findMany({
        where: {
          status: CommunityStatus.ACTIVE,
          deletedAt: null,
          ...(category ? { category } : {}),
        },
        orderBy: [{ memberCount: 'desc' }, { createdAt: 'asc' }],
      }),
      this.prisma.communityMember.findMany({
        where: { userId: uid },
        select: { communityId: true, role: true },
      }),
      // P2-70：管理端分配的圈子管理员授权范围（非平台类型；普通用户两查皆空，无额外成本路径）
      this.consoleCircleAdminScope(uid),
    ]);
    const memberMap = new Map(memberships.map((m) => [m.communityId, m.role]));
    const stats = await this.countCommunityStats(communities);
    return communities
      .map((c) => {
        const vo = this.toVo(c, memberMap.get(c.id) ?? null, stats.get(c.id));
        // P2-70 发岗免支付口径：圈内 OWNER/ADMIN 或 管理端圈子管理员授权（含全圈）→「我管理的圈子」
        const role = memberMap.get(c.id);
        if (
          role === CommunityMemberRole.OWNER
          || role === CommunityMemberRole.ADMIN
          || (consoleScope !== null && (consoleScope.all || consoleScope.ids.has(c.id)))
        ) {
          vo.managedByMe = true;
        }
        return vo;
      })
      .sort(
        (a, b) =>
          b.memberCount - a.memberCount ||
          a.createdAt.localeCompare(b.createdAt) ||
          a.id.localeCompare(b.id),
      );
  }

  /**
   * P2-70 管理端圈子管理员（admin_users 非平台类型 + adminType active/未删，与
   * publication-policy.isPlatformUser 同套绑定关系）的圈子授权范围：
   * all=「全部圈子」授权；ids=指定圈集合；该用户不是管理端管理员（或无 openid）返回 null。
   * 只读辅助，供发岗免支付（payment）与选圈标注（listPublic）对齐「自己的圈子」口径。
   */
  private async consoleCircleAdminScope(uid: string): Promise<{ all: boolean; ids: Set<string> } | null> {
    const user = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
    if (!user?.openid) return null;
    const admin = await this.prisma.adminUser.findFirst({
      where: { openid: user.openid, adminType: { active: true, deletedAt: null, isPlatform: false } },
      select: { id: true, allCommunities: true },
    });
    if (!admin) return null;
    const scopes = await this.prisma.adminCommunityScope.findMany({
      where: { adminUserId: admin.id },
      select: { communityId: true },
    });
    return { all: admin.allCommunities, ids: new Set(scopes.map((s) => s.communityId)) };
  }

  /** 圈子搜索：name 模糊匹配（ACTIVE，最多 20 条） */
  async search(uid: string, keyword: string): Promise<CommunityVo[]> {
    const kw = keyword.trim();
    if (!kw) return [];
    const [communities, memberships] = await Promise.all([
      this.prisma.community.findMany({
        where: {
          status: CommunityStatus.ACTIVE,
          deletedAt: null,
          name: { contains: kw, mode: 'insensitive' },
        },
        orderBy: [{ memberCount: 'desc' }, { createdAt: 'asc' }],
        take: 20,
      }),
      this.prisma.communityMember.findMany({
        where: { userId: uid },
        select: { communityId: true, role: true },
      }),
    ]);
    const memberMap = new Map(memberships.map((m) => [m.communityId, m.role]));
    return communities.map((c) => this.toVo(c, memberMap.get(c.id) ?? null));
  }

  /** 我加入的圈子 + 当前 activeId */
  async listMine(uid: string): Promise<CommunityMineResult> {
    const [user, memberships] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: uid }, select: { activeCommunityId: true } }),
      this.prisma.communityMember.findMany({
        where: { userId: uid, community: { deletedAt: null } },
        include: { community: true },
        orderBy: { joinedAt: 'desc' },
      }),
    ]);
    const stats = await this.countCommunityStats(memberships.map((membership) => membership.community));
    return {
      activeId: user?.activeCommunityId ?? null,
      list: memberships.map((m) => this.toVo(m.community, m.role, stats.get(m.communityId))),
    };
  }

  /** 当前圈子（未加入 / active 失效 → null，由广场引导到加入页） */
  async getActive(uid: string): Promise<CommunityVo | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { activeCommunityId: true },
    });
    const activeId = user?.activeCommunityId;
    if (!activeId) return null;
    const community = await this.prisma.community.findUnique({ where: { id: activeId } });
    if (!community || community.deletedAt || community.status !== CommunityStatus.ACTIVE) return null;
    const [member, memberCount, postCount] = await Promise.all([
      this.prisma.communityMember.findUnique({
        where: { communityId_userId: { communityId: activeId, userId: uid } },
        select: { role: true },
      }),
      this.prisma.communityMember.count({ where: { communityId: activeId } }),
      this.countVisibleDynamics(activeId),
    ]);
    return this.toVo(community, member?.role ?? null, {
      memberCount,
      postCount,
    });
  }

  /** 圈子详情（DISABLED 视为不存在） */
  async detail(uid: string, id: string): Promise<CommunityVo> {
    const community = await this.prisma.community.findUnique({ where: { id } });
    if (!community || community.deletedAt || community.status !== CommunityStatus.ACTIVE) {
      throw new BizException(ERR_COMMUNITY_NOT_FOUND, '圈子不存在', HttpStatus.NOT_FOUND);
    }
    const [member, memberCount, postCount] = await Promise.all([
      this.prisma.communityMember.findUnique({
        where: { communityId_userId: { communityId: id, userId: uid } },
        select: { role: true },
      }),
      this.prisma.communityMember.count({ where: { communityId: id } }),
      this.countVisibleDynamics(id),
    ]);
    return this.toVo(community, member?.role ?? null, {
      memberCount,
      postCount,
    });
  }

  /** 创建圈子：creator → OWNER + 成员 + 置 active
   *  P2-26: 受 AppConfig `community.need_review` 开关控制
   *  - 开关关（默认）→ status=ACTIVE，事务里切 activeCommunityId（旧行为，向后兼容）
   *  - 开关开 → status=PENDING，事务**不切** activeCommunityId（避免 getActiveCommunityId 因 status≠ACTIVE 抛 80014）
   *  返回值带 `pending` 标记，前端按此切 toast 文案
   */
  async create(uid: string, dto: CreateCommunityDto, openid?: string): Promise<CreateCommunityResult> {
    const name = dto.name.trim();
    await this.moderation.checkText(name, openid);
    if (dto.description) await this.moderation.checkText(dto.description, openid);
    // P25-04：开关开启时圈子图片改走先发后审（创建后异步提交），关闭时保持同步 checkImage
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    const communityImages = [dto.logo, dto.backgroundImage].filter(
      (url): url is string => Boolean(url),
    );
    if (!asyncImageCheck) {
      await Promise.all(communityImages.map((url) => this.moderation.checkImage(url)));
    }

    // P2-26 读审核开关（缺/为 false → 旧行为）
    const cfg = await this.prisma.appConfig.findUnique({ where: { key: CFG_COMMUNITY_NEED_REVIEW } });
    const needReview = cfg?.value === true
      && !(await this.publicationPolicy.isPlatformUser(uid));

    const result = await this.prisma.$transaction(async (tx) => {
      const community = await tx.community.create({
        data: {
          name,
          logo: dto.logo ?? null,
          backgroundImage: dto.backgroundImage ?? null,
          description: dto.description?.trim() || null,
          category: dto.category,
          region: dto.region.trim(),
          location: dto.location.trim(),
          ownerId: uid,
          memberCount: 1,
          status: needReview ? CommunityStatus.PENDING : CommunityStatus.ACTIVE,
        },
      });
      await tx.communityMember.create({
        data: { communityId: community.id, userId: uid, role: CommunityMemberRole.OWNER },
      });
      // 开关关 → 切 activeCommunityId（旧行为）；开关开 → 不切，等审核通过后再切
      if (!needReview) {
        await tx.user.update({ where: { id: uid }, data: { activeCommunityId: community.id } });
      }
      return { ...this.toVo(community, CommunityMemberRole.OWNER), pending: needReview };
    });
    if (asyncImageCheck && communityImages.length > 0) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'community',
          bizId: result.id,
          openid,
          mediaUrls: communityImages,
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    return result;
  }

  /**
   * P2-26 creator 视角「我的全部圈子」分桶
   * - joined: ACTIVE（含自有 + 已加入）
   * - pending: PENDING（待审核，仅 creator 自己可见）
   * - rejected: DISABLED 且 rejectReason 非空（被拒，需重新提交）
   * 不动旧的 listMine（我加入的圈子 + activeId，向后兼容）
   */
  async listMineAll(uid: string): Promise<CommunityMineAllResult> {
    const [user, communities] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: uid }, select: { activeCommunityId: true } }),
      this.prisma.community.findMany({
        where: { ownerId: uid, deletedAt: null },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const pending: CommunityVo[] = [];
    const rejected: CommunityVo[] = [];
    const joined: CommunityVo[] = [];
    const stats = await this.countCommunityStats(communities);
    for (const c of communities) {
      // creator 视角下，pending/rejected 都把自己视作 OWNER
      const vo = this.toVo(c, CommunityMemberRole.OWNER, stats.get(c.id));
      if (c.status === CommunityStatus.PENDING) pending.push(vo);
      else if (c.status === CommunityStatus.DISABLED && c.rejectReason) rejected.push(vo);
      else if (c.status === CommunityStatus.ACTIVE) joined.push(vo);
      // DISABLED 但 rejectReason 为空（被 disableCommunity 禁用）→ 不进 rejected 桶，从 creator 视角忽略
    }
    return {
      activeId: user?.activeCommunityId ?? null,
      joined,
      pending,
      rejected,
    };
  }

  /**
   * P2-26 重新提交：仅 creator 可把「被拒态 DISABLED + rejectReason 非空」的圈子重提回审核队列
   * - 验 ownerId（否则 10003）
   * - 验 status === DISABLED 且 rejectReason 非空（否则 40004）
   *   「带拒绝理由的禁用」才视为审核拒绝；管理员手动禁用（无拒绝理由）不可自行重提
   * - 重跑 moderation 内容审核（防历史脏词）
   * - status → PENDING + 清 reviewedBy/At/rejectReason
   * - 留 ModerationRecord（reason='重新提交'）
   * - 不切 activeCommunityId（同 create() PENDING 分支）
   */
  async resubmit(id: string, uid: string): Promise<CreateCommunityResult> {
    const c = await this.prisma.community.findUnique({ where: { id } });
    if (!c || c.deletedAt) throw new BizException(ERR_COMMUNITY_NOT_FOUND, '圈子不存在', HttpStatus.NOT_FOUND);
    if (c.ownerId !== uid) {
      throw new BizException(ERR_RESUBMIT_FORBIDDEN, '仅创建者可重提', HttpStatus.FORBIDDEN);
    }
    const rejected = c.status === CommunityStatus.DISABLED && !!c.rejectReason?.trim();
    if (!rejected) {
      throw new BizException(ERR_RESUBMIT_BAD_STATE, '仅被拒绝的圈子可重新提交', HttpStatus.BAD_REQUEST);
    }
    // 重跑内容审核（防历史脏词 + 防 admin 上次拒后才发违规内容仍残留）
    // msgSecCheck v2 必传 openid（缺失被微信 40003 拒绝 → 生产 fail-closed 90003）
    const owner = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
    await this.moderation.checkText(c.name, owner?.openid);
    if (c.description) await this.moderation.checkText(c.description, owner?.openid);
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    const communityImages = [c.logo, c.backgroundImage].filter(
      (url): url is string => Boolean(url),
    );
    if (!asyncImageCheck) {
      await Promise.all(communityImages.map((url) => this.moderation.checkImage(url)));
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.community.update({
        where: { id },
        data: {
          status: CommunityStatus.PENDING,
          reviewedBy: null,
          reviewedAt: null,
          rejectReason: null,
        },
      });
      await tx.moderationRecord.create({
        data: { targetType: 'community', targetId: id, reason: '重新提交', status: 'PENDING', reviewerId: null },
      });
      return { ...this.toVo(updated, CommunityMemberRole.OWNER), pending: true };
    });
    if (asyncImageCheck && communityImages.length > 0) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'community',
          bizId: id,
          openid: owner?.openid,
          mediaUrls: communityImages,
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    return result;
  }

  /** 加入圈子（同时置为当前圈子） */
  async join(uid: string, id: string): Promise<{ id: string }> {
    await this.addMemberAndActivate(uid, id, false);
    return { id };
  }

  /**
   * 好友分享邀请入圈：
   * - 圈子必须 ACTIVE；
   * - 未加入时创建成员并只增一次 memberCount；
   * - 已加入时不报错，直接切换 activeCommunityId；
   * - createMany(skipDuplicates) 保证重复点击或并发请求仍保持幂等。
   */
  async acceptInvite(uid: string, id: string): Promise<CommunityInviteResult> {
    return { id, joined: await this.addMemberAndActivate(uid, id, true) };
  }

  /** 普通加入与邀请加入共用同一原子事务；邀请允许已存在成员并只切换当前圈子。 */
  private async addMemberAndActivate(uid: string, id: string, allowExisting: boolean): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // 条件 no-op update 同时完成 ACTIVE 校验和行级写锁；与管理员禁用并发时不会使用事务外旧状态。
      const active = await tx.community.updateMany({
        where: { id, status: CommunityStatus.ACTIVE, deletedAt: null },
        data: { status: CommunityStatus.ACTIVE },
      });
      if (active.count === 0) {
        throw new BizException(ERR_COMMUNITY_DISABLED, '圈子不可加入', HttpStatus.BAD_REQUEST);
      }
      const inserted = await tx.communityMember.createMany({
        data: [{ communityId: id, userId: uid, role: CommunityMemberRole.MEMBER }],
        skipDuplicates: true,
      });
      if (inserted.count === 0 && !allowExisting) {
        throw new BizException(ERR_ALREADY_MEMBER, '已加入该圈子', HttpStatus.BAD_REQUEST);
      }
      if (inserted.count > 0) {
        await tx.community.update({ where: { id }, data: { memberCount: { increment: 1 } } });
      }
      await tx.user.update({ where: { id: uid }, data: { activeCommunityId: id } });
      return inserted.count > 0;
    });
  }

  /** 退出圈子（圈主不可退；若退出的是当前圈子则清空 active，下次惰性兜底默认） */
  async leave(uid: string, id: string): Promise<{ id: string }> {
    const member = await this.prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId: id, userId: uid } },
    });
    if (!member) throw new BizException(ERR_NOT_MEMBER, '未加入该圈子', HttpStatus.BAD_REQUEST);
    if (member.role === CommunityMemberRole.OWNER) {
      throw new BizException(10003, '圈主不能退出圈子', HttpStatus.FORBIDDEN);
    }
    await this.prisma.communityMember.delete({ where: { id: member.id } });
    await this.prisma.community.update({ where: { id }, data: { memberCount: { decrement: 1 } } });
    await this.prisma.user.updateMany({
      where: { id: uid, activeCommunityId: id },
      data: { activeCommunityId: null },
    });
    return { id };
  }

  /** 切换当前圈子（须已是成员 + ACTIVE） */
  async switchActive(uid: string, communityId: string): Promise<{ id: string }> {
    const community = await this.prisma.community.findUnique({ where: { id: communityId } });
    if (!community || community.deletedAt || community.status !== CommunityStatus.ACTIVE) {
      throw new BizException(ERR_COMMUNITY_NOT_FOUND, '圈子不存在', HttpStatus.NOT_FOUND);
    }
    const member = await this.prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId, userId: uid } },
      select: { id: true },
    });
    if (!member) throw new BizException(ERR_NOT_MEMBER, '未加入该圈子，无法切换', HttpStatus.BAD_REQUEST);
    await this.prisma.user.update({ where: { id: uid }, data: { activeCommunityId: communityId } });
    return { id: communityId };
  }

  async assertUserCanParticipate(uid: string, communityId: string): Promise<void> {
    const ban = await this.prisma.communityUserBan.findUnique({
      where: { communityId_userId: { communityId, userId: uid } },
      select: { active: true },
    });
    if (ban?.active) {
      throw new BizException(ERR_COMMUNITY_FORBIDDEN, '你已被该圈子封禁', HttpStatus.FORBIDDEN);
    }
  }

  /** 今日上头：近24h 表白墙/树洞浏览量 TopN（可见口径须与 postVisibilityFilter / anonymousPostVisibilityFilter 保持一致）。 */
  async getTodayHot(communityId: string, limit: number): Promise<TodayHotItem[]> {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const rows = await this.prisma.$queryRaw<{ target_type: string; target_id: string; cnt: number }[]>`
      WITH recent_views AS (
        SELECT cv.target_type, cv.target_id, cv.created_at
        FROM content_views cv
        WHERE cv.created_at >= ${since} AND cv.target_type IN ('post', 'anon_post')
      )
      SELECT rv.target_type, rv.target_id, COUNT(*)::integer AS cnt
      FROM recent_views rv
      WHERE (
          (rv.target_type = 'post' AND EXISTS (
            SELECT 1 FROM posts p JOIN communities c ON c.id = p.community_id
            WHERE p.id = rv.target_id
              AND p.status = 'APPROVED' AND p.visibility = 'PUBLIC' AND p.deleted_at IS NULL
              AND (
                (p.publisher_scope = 'PLATFORM' AND p.visibility_scope = 'ALL_COMMUNITIES')
                OR (p.publisher_scope = 'COMMUNITY' AND c.status = 'ACTIVE')
              )
          ))
          OR
          (rv.target_type = 'anon_post' AND EXISTS (
            SELECT 1 FROM anonymous_posts a JOIN communities c ON c.id = a.community_id
            WHERE a.id = rv.target_id AND a.status = 'APPROVED'
              AND (
                (a.publisher_scope = 'PLATFORM' AND a.visibility_scope = 'ALL_COMMUNITIES')
                OR (a.publisher_scope = 'COMMUNITY' AND c.status = 'ACTIVE')
              )
          ))
        )
      GROUP BY rv.target_type, rv.target_id
      ORDER BY cnt DESC, rv.target_id ASC
      LIMIT ${limit}
    `;
    return rows.map((r) => ({
      targetType: r.target_type as TodayHotItem['targetType'],
      targetId: r.target_id,
      viewCount: r.cnt,
    }));
  }

  /** 广告位：返回当前圈子可见的 Banner（ENABLED，sortOrder asc）。可见口径 = 全部圈子投放 / 指定圈子含当前圈 / 存量单圈数据兜底。 */
  async listBanners(communityId: string): Promise<BannerVo[]> {
    const rows = await this.prisma.banner.findMany({
      where: {
        status: 'ENABLED',
        OR: [
          { allCommunities: true },
          { targets: { some: { communityId } } },
          { targets: { none: {} }, communityId },
        ],
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    // P0-29 透出 targetType/appId（存量行 targetType 落默认 PAGE）
    return rows.map((b) => ({
      id: b.id,
      title: b.title,
      imageUrl: b.imageUrl,
      linkUrl: b.linkUrl,
      targetType: b.targetType,
      appId: b.appId,
    }));
  }

  /** 广场动态数按表白墙和树洞两源可见口径实时计算。 */
  private async countVisibleDynamics(communityId: string): Promise<number> {
    const [postCount, anonymousPostCount] = await Promise.all([
      this.prisma.post.count({
        where: {
          status: PostStatus.APPROVED,
          visibility: PostVisibility.PUBLIC,
          deletedAt: null,
          AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
        },
      }),
      this.prisma.anonymousPost.count({
        where: {
          status: PostStatus.APPROVED,
          visibility: PostVisibility.PUBLIC,
          deletedAt: null,
          AND: [this.publicationPolicy.anonymousPostVisibilityFilter(communityId)],
        },
      }),
    ]);
    return postCount + anonymousPostCount;
  }

  /** 列表页批量按真实关系与当前可见内容聚合，避免展示冗余字段的历史漂移。 */
  private async countCommunityStats(communities: Community[]): Promise<Map<string, CommunityStats>> {
    const communityIds = communities.map((community) => community.id);
    if (communityIds.length === 0) return new Map();

    const activeCommunityIds = communities
      .filter((community) => community.status === CommunityStatus.ACTIVE)
      .map((community) => community.id);
    const [memberRows, postRows, anonymousPostRows] = await Promise.all([
      this.prisma.communityMember.groupBy({
        by: ['communityId'],
        where: { communityId: { in: communityIds } },
        _count: { _all: true },
      }),
      this.prisma.post.groupBy({
        by: ['communityId', 'publisherScope', 'visibilityScope'],
        where: {
          status: PostStatus.APPROVED,
          visibility: PostVisibility.PUBLIC,
          deletedAt: null,
          OR: [
            {
              publisherScope: PublicationScope.COMMUNITY,
              communityId: { in: activeCommunityIds },
              community: { is: { status: CommunityStatus.ACTIVE } },
            },
            {
              publisherScope: PublicationScope.PLATFORM,
              visibilityScope: ContentVisibilityScope.ALL_COMMUNITIES,
            },
          ],
        },
        _count: { _all: true },
      }),
      this.prisma.anonymousPost.groupBy({
        by: ['communityId', 'publisherScope', 'visibilityScope'],
        where: {
          status: PostStatus.APPROVED,
          visibility: PostVisibility.PUBLIC,
          deletedAt: null,
          OR: [
            {
              publisherScope: PublicationScope.COMMUNITY,
              communityId: { in: activeCommunityIds },
              community: { is: { status: CommunityStatus.ACTIVE } },
            },
            {
              publisherScope: PublicationScope.PLATFORM,
              visibilityScope: ContentVisibilityScope.ALL_COMMUNITIES,
            },
          ],
        },
        _count: { _all: true },
      }),
    ]);

    // 表白墙与树洞均为全圈共享频道（存量均已回填）：平台帖和有效圈子帖计入每个有效圈子的动态数，
    // 不按 visibilityScope 过滤，与两个频道的可见过滤器同构。
    const globalPostCount = postRows
      .filter((row) => (
        row.publisherScope === PublicationScope.PLATFORM
        || activeCommunityIds.includes(row.communityId)
      ))
      .reduce((sum, row) => sum + row._count._all, 0);
    const globalAnonymousPostCount = anonymousPostRows
      .filter((row) => (
        row.publisherScope === PublicationScope.PLATFORM
        || activeCommunityIds.includes(row.communityId)
      ))
      .reduce((sum, row) => sum + row._count._all, 0);
    const globalContentCount = globalPostCount + globalAnonymousPostCount;

    const stats = new Map<string, CommunityStats>(
      communities.map((community) => [
        community.id,
        {
          memberCount: 0,
          postCount: community.status === CommunityStatus.ACTIVE ? globalContentCount : 0,
        },
      ]),
    );

    for (const row of memberRows) {
      const current = stats.get(row.communityId);
      if (current) current.memberCount = row._count._all;
    }

    return stats;
  }

  private toVo(c: Community, role: CommunityMemberRole | null, stats?: CommunityStats): CommunityVo {
    return {
      id: c.id,
      name: c.name,
      logo: c.logo,
      backgroundImage: c.backgroundImage,
      description: c.description,
      category: c.category,
      region: c.region,
      location: c.location,
      memberCount: stats?.memberCount ?? c.memberCount,
      postCount: stats?.postCount ?? c.postCount,
      status: c.status as CommunityStatusVo,
      rejectReason: c.rejectReason ?? null,
      isMember: role !== null,
      myRole: role,
      createdAt: c.createdAt.toISOString(),
    };
  }
}
