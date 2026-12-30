import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { BannerStatus, BannerTargetType, CommunityStatus, CredentialStatus, DriftBottleStatus, JobPostStatus, MediaCheckStatus, MerchantStatus, ModerationAuthority, ModerationStatus, PartyState, PayScene, PayStatus, PostStatus, Prisma, PublicationScope, Role } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfessionService } from '../confession/confession.service';
import { MediaCheckService } from '../moderation/media-check.service';
import { MEDIA_CHECK_BIZ_TYPE_LABELS } from '../moderation/media-check.constants';
import { MEDIA_CHECK_QUERY_BIZ_TYPES } from './dto/list-media-checks-query.dto';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { PointsService } from '../points/points.service';
import {
  buildJobSourceWhere,
  isExternalTutorJobIdentity,
  normalizeJobSourceFilter,
  TutorJobPolicyService,
  type JobSourceFilter,
} from '../tutor-sync/tutor-job-policy.service';
import { XpayPropSyncService } from '../payment/xpay-prop-sync.service';
import { JobService } from '../job/job.service';
import { TUTOR_SYNC_CONTACT } from '../tutor-sync/tutor-sync.types';
import {
  TUTOR_SYNC_DEFAULT_ENABLED,
  TUTOR_SYNC_DEFAULT_BATCH_SIZE,
  TUTOR_SYNC_ENABLED_KEY,
  TUTOR_SYNC_BATCH_SIZE_KEY,
  TUTOR_SYNC_MAX_BATCH_SIZE,
  TUTOR_SYNC_MIN_BATCH_SIZE,
  parseTutorSyncBatchSize,
} from '../tutor-sync/tutor-sync.settings';
import type { UpdateBoostPlanPriceDto } from './dto/update-boost-plan-price.dto';
import type { UpdateRewardPlanDto } from './dto/update-reward-plan.dto';
import type { UpdatePricingDto } from './dto/update-pricing.dto';
import type { UpdateBottlePackageDto } from './dto/update-bottle-package.dto';
import type { UpdateVipPlanDto } from './dto/update-vip-plan.dto';
import { MEMBER_ERROR_CODES } from '../member/member.constants';
import {
  ANONYMOUS_CONTENT_ENABLED_KEY,
  FESTIVAL_THEME_ENABLED_KEY,
  FESTIVAL_THEME_FORCED_KEY,
  JOB_MODULE_ENABLED_KEY,
  MERCHANT_REVIEW_ENABLED_KEY,
  MP_RELEASE_NOTES_KEY,
  MP_RELEASE_NOTES_MAX_LENGTH,
  SEARCH_SUBSCRIBE_TEMPLATE_KEY,
  SEARCH_SUBSCRIBE_TEMPLATE_MAX_LENGTH,
  SOCIAL_MODULE_ENABLED_KEY,
} from '../app-config/app-config.service';
import { isFestivalThemeKey } from '../app-config/festival-theme';
import {
  normalizeReportReasons,
  REPORT_REASONS_KEY,
  validateReportReasonsInput,
} from '../app-config/report-reasons';
import {
  MODERATION_ALLOWED_WORDS_KEY,
  MODERATION_BLOCKED_WORDS_KEY,
  serializeModerationWords,
  validateModerationWordsInput,
} from '../app-config/moderation-words';
import { AdminAccessService, type AdminAccessContext } from './admin-access.service';
import {
  PARTY_BANNER_TITLE_MAX_LEN,
  PARTY_BANNER_URL_MAX_LEN,
  PARTY_CONFIG_DEFAULTS,
  PARTY_CONFIG_KEYS,
} from '../party/party.constants';
import {
  ADMIN_PERMISSION_CATALOG,
  normalizeAdminPermissionCodes,
} from './admin-permissions';
import {
  defaultTrendPinnedConfig,
  normalizeTrendPinnedConfig,
  TREND_PINNED_KEY,
  validateTrendPinnedConfigInput,
  type TrendPinnedConfig,
} from './trend-pinned.config';
import type {
  CreateAdminTypeDto,
  UpdateAdminAssignmentDto,
  UpdateAdminTypeDto,
} from './dto/admin-type.dto';
import type { CreateAdminDto } from './dto/create-admin.dto';
import type { UpdateCommunityDto } from './dto/update-community.dto';
import type { ModerationScope } from './dto/moderation-context.dto';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly confession: ConfessionService,
    private readonly notification: NotificationService,
    private readonly tutorJobPolicy: TutorJobPolicyService,
    private readonly accessService: AdminAccessService,
    // PaymentModule 导入后注入；@Optional 兜底模块装配异常时管理端其余功能不受影响
    @Optional() private readonly xpayPropSync?: XpayPropSyncService,
    // 人品积分：帖子下架扣回发帖奖励（@Optional 兼容既有单测构造）
    @Optional() private readonly points?: PointsService,
    // 岗位详情复用用户端圈子负责人联系方式解析（@Optional 兼容既有单测构造）
    @Optional() private readonly jobService?: JobService,
    // P23-06 异步图片审核任务人工处理（@Optional 兼容既有单测构造）
    @Optional() private readonly mediaCheck?: MediaCheckService,
  ) {}

  // 商家审核队列。举报数据使用独立 report.manage 接口，避免跨权限泄露。
  async getQueue() {
    const merchants = await this.prisma.merchant.findMany({
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 50,
    });
    // R5 Merchant 模型无 user relation（仅 userId 标量），单独查 User 昵称再映射
    const userIds = [...new Set(merchants.map((m) => m.userId))];
    const users = userIds.length > 0
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nickname: true } })
      : [];
    const nickMap = new Map(users.map((u) => [u.id, u.nickname]));
    return {
      merchants: merchants.map((m) => ({
        id: m.id,
        shopName: m.shopName,
        licenseNo: m.licenseNo,
        contactPhone: m.contactPhone,
        status: m.status,
        userId: m.userId,
        userNickname: nickMap.get(m.userId) ?? '',
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  async getModerationContexts(access: AdminAccessContext) {
    const communities = await this.prisma.community.findMany({
      where: { ...this.accessService.communityWhere(access), deletedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    return {
      scopes: access.isPlatform
        ? [{ scope: 'PLATFORM' as const, label: '平台内容' }, { scope: 'COMMUNITY' as const, label: '圈子内容' }]
        : [{ scope: 'COMMUNITY' as const, label: '圈子内容' }],
      communities,
    };
  }

  private async resolveContentContext(
    access: AdminAccessContext,
    scope: ModerationScope | undefined,
    communityId?: string,
  ) {
    const resolvedScope = await this.accessService.assertModerationContext(access, scope, communityId);
    return {
      scope: resolvedScope,
      communityId: resolvedScope === 'COMMUNITY'
        ? (communityId ?? this.accessService.communityIdWhere(access))
        : undefined,
    };
  }

  // ===== C 帖子分页管理 =====
  async listPostsAdmin(
    page = 1,
    pageSize = 20,
    keyword: string | undefined,
    status: string | undefined,
    scope: ModerationScope | undefined,
    communityId: string | undefined,
    access: AdminAccessContext,
  ) {
    const context = await this.resolveContentContext(access, scope, communityId);
    const where: Prisma.PostWhereInput = { publisherScope: context.scope as PublicationScope, deletedAt: null }; // CR-007 已删帖不再进管理列表（留痕见 moderation_records）
    if (context.communityId) where.communityId = context.communityId;
    if (keyword?.trim()) where.content = { contains: keyword.trim(), mode: 'insensitive' };
    if (status === 'PENDING' || status === 'APPROVED' || status === 'REJECTED') where.status = status;
    const [list, total] = await Promise.all([
      this.prisma.post.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { author: { select: { nickname: true } }, circle: { select: { name: true } } },
      }),
      this.prisma.post.count({ where }),
    ]);
    const mediaCheckMap = await this.loadMediaCheckStatusMap('post', list.map((p) => p.id));
    return {
      list: list.map((p) => ({
        id: p.id,
        content: p.content,
        status: p.status,
        mediaCheckStatus: mediaCheckMap.get(p.id)?.status ?? null,
        communityId: p.communityId,
        publisherScope: p.publisherScope,
        moderationAuthority: p.moderationAuthority,
        moderationVersion: p.moderationVersion,
        authorNickname: p.author?.nickname ?? '',
        circleName: p.circle?.name ?? '',
        pinned: p.pinned,
        featured: p.featured,
        createdAt: p.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  async listAnonPostsAdmin(
    page: number,
    pageSize: number,
    scope: ModerationScope | undefined,
    communityId: string | undefined,
    access: AdminAccessContext,
  ) {
    const context = await this.resolveContentContext(access, scope, communityId);
    const where: Prisma.AnonymousPostWhereInput = { publisherScope: context.scope as PublicationScope, deletedAt: null }; // CR-007 已删帖不再进管理列表（留痕见 moderation_records）
    if (context.communityId) where.communityId = context.communityId;
    const [list, total] = await Promise.all([
      this.prisma.anonymousPost.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.anonymousPost.count({ where }),
    ]);
    const mediaCheckMap = await this.loadMediaCheckStatusMap('anon_post', list.map((p) => p.id));
    return {
      list: list.map((p) => ({
        id: p.id,
        content: p.content,
        anonId: p.anonId,
        status: p.status,
        mediaCheckStatus: mediaCheckMap.get(p.id)?.status ?? null,
        images: p.images,
        videoUrl: p.videoUrl, // P2-83 视频发布字段透出（管理端 UI 渲染后续接入）
        videoCover: p.videoCover,
        mood: p.mood,
        locationCity: p.locationCity, // CR-006 发布地透出（管理端审核可见）
        locationDistrict: p.locationDistrict,
        communityId: p.communityId,
        publisherScope: p.publisherScope,
        moderationAuthority: p.moderationAuthority,
        moderationVersion: p.moderationVersion,
        allowComment: p.allowComment !== false, // P24 开放评论（存量默认 true）
        createdAt: p.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // ===== 审核面板只读详情（按记录自身发布范围校验权限；不写浏览计数 / job_views / 审计日志）=====
  async getPostDetail(id: string, access: AdminAccessContext) {
    const post = await this.prisma.post.findUnique({
      where: { id },
      select: {
        id: true,
        content: true,
        images: true,
        tags: true,
        isAnonymous: true,
        anonName: true,
        videoUrl: true,
        videoCover: true,
        status: true,
        visibility: true,
        publisherScope: true,
        communityId: true,
        moderationAuthority: true,
        moderationVersion: true,
        pinned: true,
        featured: true,
        allowComment: true,
        likeCount: true,
        peizhenInfo: true,
        tradeStatus: true,
        createdAt: true,
        editedAt: true,
        deletedAt: true,
        circle: { select: { name: true } },
        board: { select: { name: true } },
        author: { select: { nickname: true } },
      },
    });
    if (!post || post.deletedAt) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId);
    return {
      id: post.id,
      content: post.content,
      images: post.images,
      tags: post.tags,
      isAnonymous: post.isAnonymous,
      anonName: post.isAnonymous ? (post.anonName ?? '匿名用户') : null,
      authorNickname: post.author?.nickname ?? '',
      videoUrl: post.videoUrl,
      videoCover: post.videoCover,
      circleName: post.circle?.name ?? '',
      boardName: post.board?.name ?? '',
      status: post.status,
      visibility: post.visibility,
      publisherScope: post.publisherScope,
      communityId: post.communityId,
      moderationAuthority: post.moderationAuthority,
      moderationVersion: post.moderationVersion,
      pinned: post.pinned,
      featured: post.featured,
      allowComment: post.allowComment,
      likeCount: post.likeCount,
      peizhenInfo: post.peizhenInfo ?? null,
      tradeStatus: post.tradeStatus ?? null,
      createdAt: post.createdAt.toISOString(),
      editedAt: post.editedAt?.toISOString() ?? null,
      mediaChecks: await this.loadMediaCheckTasks('post', post.id),
    };
  }

  // 树洞详情：显式 select，0 处真实 uid / openid / AnonymousProfile 追溯信息（匿名红线）
  async getAnonPostDetail(id: string, access: AdminAccessContext) {
    const post = await this.prisma.anonymousPost.findUnique({
      where: { id },
      select: {
        id: true,
        anonId: true,
        content: true,
        images: true,
        videoUrl: true,
        videoCover: true,
        mood: true,
        locationCity: true,
        locationDistrict: true,
        status: true,
        visibility: true,
        publisherScope: true,
        communityId: true,
        moderationAuthority: true,
        moderationVersion: true,
        allowComment: true,
        likeCount: true,
        createdAt: true,
        editedAt: true,
        deletedAt: true,
      },
    });
    if (!post || post.deletedAt) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId);
    // P24 匿名赞赏统计（仅聚合匿名记录，0 真实 uid；mock prisma 缺表时降级为 0）
    let rewardCount = 0;
    let rewardTotal = 0;
    if (this.prisma.anonPostReward) {
      const [groups, sum] = await Promise.all([
        this.prisma.anonPostReward.groupBy({ by: ['payerAnonId'], where: { postId: post.id } }),
        this.prisma.anonPostReward.aggregate({ where: { postId: post.id }, _sum: { amount: true } }),
      ]);
      rewardCount = groups.length;
      rewardTotal = sum._sum.amount ?? 0;
    }
    return {
      id: post.id,
      anonId: post.anonId,
      content: post.content,
      images: post.images,
      videoUrl: post.videoUrl,
      videoCover: post.videoCover,
      mood: post.mood,
      locationCity: post.locationCity,
      locationDistrict: post.locationDistrict,
      status: post.status,
      visibility: post.visibility,
      publisherScope: post.publisherScope,
      communityId: post.communityId,
      moderationAuthority: post.moderationAuthority,
      moderationVersion: post.moderationVersion,
      allowComment: post.allowComment !== false,
      likeCount: post.likeCount,
      rewardCount,
      rewardTotal,
      createdAt: post.createdAt.toISOString(),
      editedAt: post.editedAt?.toISOString() ?? null,
      mediaChecks: await this.loadMediaCheckTasks('anon_post', post.id),
    };
  }

  // ===== P23-06 异步图片审核任务（管理端只读列表 + 人工处理）=====

  // 列表页帖子附带最近一条 media check 状态（不暴露 openid/ownerOpenid；mock prisma 无表时降级为空）
  private async loadMediaCheckStatusMap(
    bizType: 'post' | 'anon_post',
    bizIds: string[],
  ): Promise<Map<string, { status: string; suggest: string | null }>> {
    const map = new Map<string, { status: string; suggest: string | null }>();
    if (bizIds.length === 0 || !this.prisma.mediaCheckTask) return map;
    const rows = await this.prisma.mediaCheckTask.findMany({
      where: { bizType, bizId: { in: bizIds } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { bizId: true, status: true, suggest: true },
    });
    for (const r of rows) {
      if (!map.has(r.bizId)) map.set(r.bizId, { status: r.status, suggest: r.suggest });
    }
    return map;
  }

  private async loadMediaCheckTasks(bizType: 'post' | 'anon_post', bizId: string) {
    if (!this.prisma.mediaCheckTask) return [];
    const rows = await this.prisma.mediaCheckTask.findMany({
      where: { bizType, bizId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((t) => ({
      id: t.id,
      traceId: t.traceId,
      type: t.type,
      url: t.url,
      mediaUrl: t.mediaUrl,
      status: t.status,
      suggest: t.suggest,
      errno: t.errno,
      retryCount: t.retryCount,
      expireAt: t.expireAt.toISOString(),
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    }));
  }

  // 审核任务列表：按管理员可治理范围过滤（平台管理员全量；圈子管理员仅本圈 COMMUNITY 内容关联任务）
  async listMediaChecks(
    query: { status?: string; bizType?: string; page?: number; pageSize?: number },
    access: AdminAccessContext,
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const where: Prisma.MediaCheckTaskWhereInput = {};
    if (query.status && (Object.values(MediaCheckStatus) as string[]).includes(query.status)) {
      where.status = query.status as MediaCheckStatus;
    }
    if (query.bizType && (MEDIA_CHECK_QUERY_BIZ_TYPES as readonly string[]).includes(query.bizType)) {
      where.bizType = query.bizType;
    }
    if (!access.isPlatform) {
      if (!access.allCommunities && access.communityIds.length === 0) {
        return { list: [], total: 0, page, pageSize };
      }
      const communityFilter = access.allCommunities ? {} : { communityId: { in: access.communityIds } };
      const [posts, anonPosts] = await Promise.all([
        this.prisma.post.findMany({
          where: { publisherScope: PublicationScope.COMMUNITY, ...communityFilter },
          select: { id: true },
          take: 2000,
        }),
        this.prisma.anonymousPost.findMany({
          where: { publisherScope: PublicationScope.COMMUNITY, ...communityFilter },
          select: { id: true },
          take: 2000,
        }),
      ]);
      const scoped: Prisma.MediaCheckTaskWhereInput[] = [];
      if (posts.length > 0) scoped.push({ bizType: 'post', bizId: { in: posts.map((p) => p.id) } });
      if (anonPosts.length > 0) {
        scoped.push({ bizType: 'anon_post', bizId: { in: anonPosts.map((p) => p.id) } });
      }
      if (scoped.length === 0) return { list: [], total: 0, page, pageSize };
      where.OR = scoped;
    }
    const [rows, total] = await Promise.all([
      this.prisma.mediaCheckTask.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.mediaCheckTask.count({ where }),
    ]);
    return {
      list: rows.map((t) => ({
        id: t.id,
        traceId: t.traceId,
        type: t.type,
        url: t.url,
        mediaUrl: t.mediaUrl,
        status: t.status,
        suggest: t.suggest,
        errno: t.errno,
        bizType: t.bizType,
        bizTypeLabel: MEDIA_CHECK_BIZ_TYPE_LABELS[t.bizType] ?? t.bizType,
        bizId: t.bizId,
        retryCount: t.retryCount,
        expireAt: t.expireAt.toISOString(),
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // 人工处理待审/失败/超时任务：approve -> APPROVED（全部通过自动发布）/ reject -> RISKY（驳回）
  async resolveMediaCheck(
    taskId: string,
    action: 'approve' | 'reject',
    reason: string | undefined,
    reviewerId: string,
    access: AdminAccessContext,
  ) {
    const task = await this.prisma.mediaCheckTask.findUnique({ where: { id: taskId } });
    if (!task) throw new BizException(40001, '审核任务不存在', HttpStatus.NOT_FOUND);
    await this.assertMediaCheckScope(task, access);
    if (!this.mediaCheck) {
      throw new BizException(90003, '审核服务不可用，请稍后重试', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const result = await this.mediaCheck.manualResolveTask(taskId, action, reason);
    await this.auditIfAccess(access, 'media_check.resolve', 'media_check_task', taskId, {
      action,
      reason: reason ?? null,
      reviewerId,
    });
    return result;
  }

  private async assertMediaCheckScope(
    task: { bizType: string; bizId: string },
    access: AdminAccessContext,
  ): Promise<void> {
    if (task.bizType === 'post') {
      const post = await this.prisma.post.findUnique({
        where: { id: task.bizId },
        select: { publisherScope: true, communityId: true },
      });
      if (!post) throw new BizException(40001, '关联帖子不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId);
      return;
    }
    if (task.bizType === 'anon_post') {
      const post = await this.prisma.anonymousPost.findUnique({
        where: { id: task.bizId },
        select: { publisherScope: true, communityId: true },
      });
      if (!post) throw new BizException(40001, '关联帖子不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId);
      return;
    }
    if (!access.isPlatform) {
      throw new BizException(10003, '仅平台管理员可处理该类型审核任务', HttpStatus.FORBIDDEN);
    }
  }

  // 岗位详情：联系方式按用户端同口径解析（外部家教固定 TUTOR_SYNC_CONTACT，其余快照回退商家资料）；不返回商家 id / 经纬度
  async getJobPostDetail(id: string, access: AdminAccessContext) {
    const job = await this.prisma.jobPost.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        description: true,
        requirements: true,
        contactPhoneSnapshot: true,
        contactWechatSnapshot: true,
        salary: true,
        location: true,
        locationCity: true,
        category: true,
        customCategory: true,
        settlement: true,
        workDates: true,
        workPeriods: true,
        headcount: true,
        urgent: true,
        featured: true,
        online: true,
        questions: true,
        duration: true,
        applyMode: true,
        publisherName: true,
        status: true,
        publisherScope: true,
        communityId: true,
        moderationAuthority: true,
        moderationVersion: true,
        publishedAt: true,
        expireAt: true,
        takenDownAt: true,
        createdAt: true,
        deletedAt: true,
        merchant: { select: { shopName: true, contactPhone: true, contactWechat: true } },
      },
    });
    if (!job || job.deletedAt) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    await this.accessService.assertModerationTarget(access, job.publisherScope, job.communityId);
    const isExternalTutor = isExternalTutorJobIdentity(job);
    const contactPhone = isExternalTutor
      ? TUTOR_SYNC_CONTACT
      : (job.contactPhoneSnapshot ?? job.merchant?.contactPhone ?? null);
    const contactWechat = isExternalTutor
      ? TUTOR_SYNC_CONTACT
      : (job.contactWechatSnapshot ?? job.merchant?.contactWechat ?? null);
    // 外部家教岗：用户端实际展示圈子负责人/管理员联系方式（复用 JobService 同口径解析）
    const ownerContact = isExternalTutor && this.jobService
      ? await this.jobService.resolveCommunityOwnerContact([job], job.communityId)
      : null;
    return {
      id: job.id,
      title: job.title,
      description: job.description,
      requirements: job.requirements,
      contactPhone,
      contactWechat,
      ...(isExternalTutor
        ? {
            userContactPhone: ownerContact?.phone ?? null,
            userContactWechat: ownerContact?.wechat ?? null,
          }
        : {}),
      salary: job.salary,
      location: job.location,
      locationCity: job.locationCity,
      category: job.category,
      customCategory: job.customCategory,
      settlement: job.settlement,
      workDates: job.workDates,
      workPeriods: job.workPeriods,
      headcount: job.headcount,
      urgent: job.urgent,
      featured: job.featured,
      online: job.online,
      questions: job.questions,
      duration: job.duration,
      applyMode: job.applyMode,
      publisherName: job.publisherName ?? null,
      source: isExternalTutor ? 'TUTOR' : 'LOCAL',
      merchantShopName: job.merchant?.shopName ?? '',
      status: job.status,
      publisherScope: job.publisherScope,
      communityId: job.communityId,
      moderationAuthority: job.moderationAuthority,
      moderationVersion: job.moderationVersion,
      publishedAt: job.publishedAt?.toISOString() ?? null,
      expireAt: job.expireAt?.toISOString() ?? null,
      takenDownAt: job.takenDownAt?.toISOString() ?? null,
      createdAt: job.createdAt.toISOString(),
    };
  }

  // 评论详情：查所属帖子发布范围做权限校验；不返回 authorId / replyToUserId / 用户 id
  async getCommentDetail(id: string, access: AdminAccessContext) {
    const comment = await this.prisma.comment.findUnique({
      where: { id },
      select: {
        id: true,
        content: true,
        image: true,
        postId: true,
        likeCount: true,
        pinned: true,
        pinSource: true,
        deletedAt: true,
        createdAt: true,
        post: {
          select: {
            content: true,
            status: true,
            publisherScope: true,
            communityId: true,
            deletedAt: true,
          },
        },
        author: { select: { nickname: true } },
        replyToUser: { select: { nickname: true } },
      },
    });
    if (!comment || comment.deletedAt || !comment.post || comment.post.deletedAt) {
      throw new BizException(40001, '评论不存在', HttpStatus.NOT_FOUND);
    }
    await this.accessService.assertModerationTarget(access, comment.post.publisherScope, comment.post.communityId);
    return {
      id: comment.id,
      content: comment.content,
      image: comment.image ?? null,
      postId: comment.postId,
      postTitle: comment.post.content,
      postStatus: comment.post.status,
      authorNickname: comment.author?.nickname ?? '',
      replyToNickname: comment.replyToUser?.nickname ?? null,
      likeCount: comment.likeCount,
      pinned: comment.pinned,
      pinSource: comment.pinSource ?? null,
      deletedAt: null as string | null, // 已删评论在上方统一抛 40001，此处恒为 null（保留字段供前端状态派生）
      createdAt: comment.createdAt.toISOString(),
    };
  }

  // 商家详情：按商家审核权限访问（控制器层 MERCHANT_REVIEW），不做圈子 scope 校验；不返回 userId/openid
  async getMerchantDetail(id: string) {
    const m = await this.prisma.merchant.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        shopName: true,
        licenseNo: true,
        contactPhone: true,
        contactWechat: true,
        status: true,
        createdAt: true,
      },
    });
    if (!m) throw new BizException(40001, '商家不存在', HttpStatus.NOT_FOUND);
    const user = await this.prisma.user.findUnique({
      where: { id: m.userId },
      select: { nickname: true },
    });
    return {
      id: m.id,
      shopName: m.shopName,
      licenseNo: m.licenseNo,
      contactPhone: m.contactPhone,
      contactWechat: m.contactWechat ?? null,
      status: m.status,
      createdAt: m.createdAt.toISOString(),
      userNickname: user?.nickname ?? '',
    };
  }

  // ===== F 评论管理（人工置顶，Comment.pinned 字段已有）=====

  // 评论分页（可按 postId/authorId 精确 + keyword 内容/authorNickname 用户昵称/postTitleKw 帖子内容模糊）
  // 精确筛选（postId/authorId）与模糊筛选（postTitleKw/authorNickname）互斥：传精确则忽略模糊
  async listCommentsAdmin(
    postId?: string,
    page = 1,
    pageSize = 20,
    keyword?: string,
    authorId?: string,
    authorNickname?: string,
    postTitleKw?: string,
    access?: AdminAccessContext,
  ) {
    const postWhere: Prisma.PostWhereInput = { deletedAt: null };
    if (access && !access.isPlatform) {
      postWhere.publisherScope = PublicationScope.COMMUNITY;
      postWhere.communityId = this.accessService.communityIdWhere(access);
    }
    const where: Prisma.CommentWhereInput = { deletedAt: null, post: postWhere };
    if (postId) {
      where.postId = postId;
    } else if (postTitleKw?.trim()) {
      const posts = await this.prisma.post.findMany({
        where: { content: { contains: postTitleKw.trim(), mode: 'insensitive' } },
        select: { id: true },
      });
      const ids = posts.map((p) => p.id);
      if (ids.length === 0) return { list: [], total: 0, page, pageSize };
      where.postId = { in: ids };
    }
    if (authorId) {
      where.authorId = authorId;
    } else if (authorNickname?.trim()) {
      const authors = await this.prisma.user.findMany({
        where: { nickname: { contains: authorNickname.trim(), mode: 'insensitive' } },
        select: { id: true },
      });
      const ids = authors.map((a) => a.id);
      if (ids.length === 0) return { list: [], total: 0, page, pageSize };
      where.authorId = { in: ids };
    }
    if (keyword?.trim()) where.content = { contains: keyword.trim(), mode: 'insensitive' };
    const [list, total] = await Promise.all([
      this.prisma.comment.findMany({
        where,
        orderBy: [{ pinned: 'desc' }, { likeCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { post: { select: { id: true, content: true } } },
      }),
      this.prisma.comment.count({ where }),
    ]);
    return {
      list: list.map((c) => ({
        id: c.id,
        content: c.content,
        postId: c.postId,
        postTitle: c.post?.content.slice(0, 20) ?? '',
        likeCount: c.likeCount,
        pinned: c.pinned,
        createdAt: c.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // 人工置顶/取消置顶评论 + 留痕
  async pinComment(id: string, reviewerId: string, pinned: boolean, access?: AdminAccessContext) {
    const c = await this.prisma.comment.findUnique({
      where: { id },
      include: { post: { select: { publisherScope: true, communityId: true } } },
    });
    if (!c) throw new BizException(40001, '评论不存在', HttpStatus.NOT_FOUND);
    if (access) await this.accessService.assertModerationTarget(access, c.post.publisherScope, c.post.communityId);
    await this.prisma.comment.update({ where: { id }, data: { pinned, pinSource: pinned ? 'manual' : null } });
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'comment',
        targetId: id,
        reason: pinned ? '管理员置顶评论' : '取消置顶评论',
        status: 'APPROVED',
        reviewerId,
      },
    });
    await this.auditIfAccess(access, 'comment.pin', 'comment', id, { pinned });
    return { id, pinned };
  }

  // ===== P1-28 举报处理队列 =====

  // 举报列表（含举报人昵称 + 目标摘要，分页 + 状态筛选）
  async listReports(
    status?: string,
    page = 1,
    pageSize = 20,
    access?: AdminAccessContext,
    scope?: ModerationScope,
    communityId?: string,
  ) {
    const where: Prisma.ModerationRecordWhereInput = { reporterId: { not: null } };
    if (access && (scope !== undefined || !access.isPlatform)) {
      const context = await this.resolveContentContext(access, scope, communityId);
      where.targetPublisherScope = context.scope as PublicationScope;
      if (context.communityId) where.targetCommunityId = context.communityId;
    }
    if (status === 'PENDING' || status === 'APPROVED' || status === 'REJECTED') {
      where.status = status;
    }
    const [list, total] = await Promise.all([
      this.prisma.moderationRecord.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.moderationRecord.count({ where }),
    ]);
    // 批量取举报人昵称
    const reporterIds = [...new Set(list.map((r) => r.reporterId).filter((x): x is string => !!x))];
    const reporters = reporterIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: reporterIds } }, select: { id: true, nickname: true } })
      : [];
    const reporterMap = new Map(reporters.map((u) => [u.id, u.nickname]));
    // P23-04 匿名举报人（树洞/漂流瓶 reporterId 为 anonId）：仅展示匿名昵称，不泄露真实身份
    const anonReporterIds = reporterIds.filter((id) => id.startsWith('anon_'));
    if (anonReporterIds.length > 0) {
      const anonProfiles = await this.prisma.anonymousProfile.findMany({
        where: { anonId: { in: anonReporterIds } },
        select: { anonId: true, nickname: true },
      });
      for (const p of anonProfiles) reporterMap.set(p.anonId, `匿名·${p.nickname}`);
    }
    // 目标摘要（按类型分别批量取）
    const summaries = await this.buildTargetSummaries(list);
    return {
      list: list.map((r) => ({
        id: r.id,
        targetType: r.targetType,
        targetId: r.targetId,
        targetSummary: summaries.get(`${r.targetType}:${r.targetId}`) ?? '',
        reason: r.reason,
        status: r.status,
        result: r.result,
        reporterId: r.reporterId,
        reporterNickname: r.reporterId ? (reporterMap.get(r.reporterId) ?? '') : '',
        reviewerId: r.reviewerId,
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // P2-95 举报详情：目标全文 + 完整举报信息（点击队列条目查看用）
  async getReportDetail(id: string, access?: AdminAccessContext) {
    const record = await this.prisma.moderationRecord.findUnique({ where: { id } });
    if (!record) throw new BizException(40001, '举报记录不存在', HttpStatus.NOT_FOUND);
    if (access) await this.assertReportTargetAccess(record.targetType, record.targetId, access, record);
    const { summary, content } = await this.buildReportTargetDetail(record.targetType, record.targetId);
    const reporter = record.reporterId
      ? record.reporterId.startsWith('anon_')
        ? await this.prisma.anonymousProfile.findUnique({
            where: { anonId: record.reporterId },
            select: { nickname: true },
          }).then((p) => (p ? { nickname: `匿名·${p.nickname}` } : null))
        : await this.prisma.user.findUnique({ where: { id: record.reporterId }, select: { nickname: true } })
      : null;
    return {
      id: record.id,
      targetType: record.targetType,
      targetId: record.targetId,
      targetSummary: summary,
      targetContent: content,
      reason: record.reason,
      status: record.status,
      result: record.result,
      reporterId: record.reporterId,
      reporterNickname: reporter?.nickname ?? '',
      reviewerId: record.reviewerId,
      resolvedAt: record.resolvedAt?.toISOString() ?? null,
      createdAt: record.createdAt.toISOString(),
    };
  }

  // 单个举报目标的摘要 + 全文（与列表摘要同口径）
  private async buildReportTargetDetail(
    targetType: string,
    targetId: string,
  ): Promise<{ summary: string; content: string }> {
    switch (targetType) {
      case 'job_post': {
        const p = await this.prisma.jobPost.findUnique({ where: { id: targetId }, select: { title: true, description: true } });
        return p ? { summary: `岗位「${p.title}」`, content: p.description } : { summary: '', content: '' };
      }
      case 'merchant': {
        const m = await this.prisma.merchant.findUnique({ where: { id: targetId }, select: { shopName: true } });
        return m ? { summary: `商家「${m.shopName}」`, content: m.shopName } : { summary: '', content: '' };
      }
      case 'application': {
        const a = await this.prisma.jobApplication.findUnique({
          where: { id: targetId },
          select: { jobPost: { select: { title: true } }, user: { select: { nickname: true } } },
        });
        return a
          ? { summary: `报名「${a.jobPost.title} · ${a.user.nickname}」`, content: `岗位「${a.jobPost.title}」 · 报名人：${a.user.nickname}` }
          : { summary: '', content: '' };
      }
      case 'post': {
        const p = await this.prisma.post.findUnique({ where: { id: targetId }, select: { content: true } });
        return p ? { summary: `表白墙帖「${p.content.slice(0, 20)}」`, content: p.content } : { summary: '', content: '' };
      }
      case 'comment': {
        const c = await this.prisma.comment.findUnique({ where: { id: targetId }, select: { content: true } });
        return c ? { summary: `表白墙评论「${c.content.slice(0, 20)}」`, content: c.content } : { summary: '', content: '' };
      }
      case 'anon-post': {
        const p = await this.prisma.anonymousPost.findUnique({ where: { id: targetId }, select: { content: true } });
        return p ? { summary: `秘密校园帖「${p.content.slice(0, 20)}」`, content: p.content } : { summary: '', content: '' };
      }
      // P24-10 秘密校园评论举报详情（匿名红线：仅展示内容与匿名作者标识/昵称，不返回真实 uid）
      case 'anon-comment': {
        const c = await this.prisma.anonComment.findUnique({
          where: { id: targetId },
          select: {
            content: true,
            anonId: true,
            deletedAt: true,
            post: { select: { content: true } },
          },
        });
        if (!c) return { summary: '', content: '' };
        const profile = await this.prisma.anonymousProfile.findUnique({
          where: { anonId: c.anonId },
          select: { nickname: true },
        });
        const author = profile ? `匿名·${profile.nickname}（${c.anonId}）` : c.anonId;
        return {
          summary: `秘密校园评论「${c.content.slice(0, 20)}」`,
          content: `评论内容：${c.content} · 匿名作者：${author} · 所属帖子：${c.post.content.slice(0, 60)}${c.deletedAt ? ' · 已删除' : ''}`,
        };
      }
      case 'anon-group': {
        const g = await this.prisma.anonGroup.findUnique({ where: { id: targetId }, select: { name: true, description: true } });
        return g ? { summary: `群聊「${g.name}」`, content: g.description || g.name } : { summary: '', content: '' };
      }
      case 'user': {
        const u = await this.prisma.user.findUnique({
          where: { id: targetId },
          select: { nickname: true, school: true },
        });
        return u
          ? { summary: `用户「${u.nickname}」`, content: `用户昵称：${u.nickname}${u.school ? ` · 学校：${u.school}` : ''}` }
          : { summary: '', content: '' };
      }
      case 'anon-chat': {
        const p = await this.prisma.anonymousProfile.findUnique({
          where: { anonId: targetId },
          select: { nickname: true, anonId: true },
        });
        return p
          ? { summary: `匿名私聊「${p.nickname}」`, content: `匿名用户：${p.nickname}（${p.anonId}）` }
          : { summary: '', content: '' };
      }
      // P23-04 漂流瓶举报详情（匿名红线：仅展示瓶子内容与匿名作者标识/匿名昵称，不返回真实 uid）
      case 'drift-bottle': {
        const b = await this.prisma.driftBottle.findUnique({
          where: { id: targetId },
          select: { content: true, imageUrl: true, anonId: true, channel: true, status: true },
        });
        if (!b) return { summary: '', content: '' };
        const profile = await this.prisma.anonymousProfile.findUnique({
          where: { anonId: b.anonId },
          select: { nickname: true },
        });
        const author = profile ? `匿名·${profile.nickname}（${b.anonId}）` : b.anonId;
        return {
          summary: `漂流瓶「${b.content.slice(0, 20)}」`,
          content: `漂流瓶内容：${b.content}${b.imageUrl ? ` · 图片：${b.imageUrl}` : ''} · 匿名作者：${author} · 频道：${b.channel}`,
        };
      }
      case 'party': {
        const p = await this.prisma.party.findUnique({ where: { id: targetId }, select: { content: true } });
        return p ? { summary: `攒局「${p.content.slice(0, 20)}」`, content: p.content } : { summary: '', content: '' };
      }
      // P27 通知举报：仅展示通知标题/类型/目标定位，不返回发送者真实身份等敏感字段
      case 'notification': {
        const n = await this.prisma.notification.findUnique({
          where: { id: targetId },
          select: { title: true, type: true, targetType: true, targetId: true, createdAt: true },
        });
        if (!n) return { summary: '', content: '' };
        return {
          summary: `通知「${n.title.slice(0, 20)}」`,
          content: `通知标题：${n.title} · 类型：${n.type} · 目标：${n.targetType ?? '无'}/${n.targetId ?? '无'} · 时间：${n.createdAt.toISOString()}`,
        };
      }
      // P28 秋波消息举报：仅展示消息内容/状态/时间（匿名暗号，不暴露真实身份）
      case 'qiubo-message': {
        const m = await this.prisma.qiuBoMessage.findUnique({
          where: { id: targetId },
          select: { content: true, status: true, createdAt: true },
        });
        if (!m) return { summary: '', content: '' };
        const brief = (m.content || '秋波暗号').slice(0, 20);
        return {
          summary: `秋波消息「${brief}」`,
          content: `内容：${m.content || '（无附言）'} · 状态：${m.status} · 时间：${m.createdAt.toISOString()}`,
        };
      }
      default:
        return { summary: '', content: '' };
    }
  }

  private async buildTargetSummaries(records: Array<{ targetType: string; targetId: string }>) {
    const map = new Map<string, string>();
    const byType = (t: string) => records.filter((r) => r.targetType === t).map((r) => r.targetId);
    const postIds = byType('job_post');
    if (postIds.length) {
      const posts = await this.prisma.jobPost.findMany({ where: { id: { in: postIds } }, select: { id: true, title: true } });
      for (const p of posts) map.set(`job_post:${p.id}`, `岗位「${p.title}」`);
    }
    const merchantIds = byType('merchant');
    if (merchantIds.length) {
      const merchants = await this.prisma.merchant.findMany({ where: { id: { in: merchantIds } }, select: { id: true, shopName: true } });
      for (const m of merchants) map.set(`merchant:${m.id}`, `商家「${m.shopName}」`);
    }
    const appIds = byType('application');
    if (appIds.length) {
      const apps = await this.prisma.jobApplication.findMany({
        where: { id: { in: appIds } },
        select: { id: true, jobPost: { select: { title: true } }, user: { select: { nickname: true } } },
      });
      for (const a of apps) map.set(`application:${a.id}`, `报名「${a.jobPost.title} · ${a.user.nickname}」`);
    }
    const confessionIds = byType('post');
    if (confessionIds.length) {
      const posts = await this.prisma.post.findMany({ where: { id: { in: confessionIds } }, select: { id: true, content: true } });
      for (const p of posts) map.set(`post:${p.id}`, `表白墙帖「${p.content.slice(0, 20)}」`);
    }
    const commentIds = byType('comment');
    if (commentIds.length) {
      const comments = await this.prisma.comment.findMany({ where: { id: { in: commentIds } }, select: { id: true, content: true } });
      for (const c of comments) map.set(`comment:${c.id}`, `表白墙评论「${c.content.slice(0, 20)}」`);
    }
    const anonPostIds = byType('anon-post');
    if (anonPostIds.length) {
      const posts = await this.prisma.anonymousPost.findMany({ where: { id: { in: anonPostIds } }, select: { id: true, content: true } });
      for (const p of posts) map.set(`anon-post:${p.id}`, `秘密校园帖「${p.content.slice(0, 20)}」`);
    }
    const anonCommentIds = byType('anon-comment');
    if (anonCommentIds.length) {
      const comments = await this.prisma.anonComment.findMany({ where: { id: { in: anonCommentIds } }, select: { id: true, content: true } });
      for (const c of comments) map.set(`anon-comment:${c.id}`, `秘密校园评论「${c.content.slice(0, 20)}」`);
    }
    const anonGroupIds = byType('anon-group');
    if (anonGroupIds.length) {
      const groups = await this.prisma.anonGroup.findMany({ where: { id: { in: anonGroupIds } }, select: { id: true, name: true } });
      for (const g of groups) map.set(`anon-group:${g.id}`, `群聊「${g.name}」`);
    }
    const userIds = byType('user');
    if (userIds.length) {
      const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nickname: true } });
      for (const u of users) map.set(`user:${u.id}`, `用户「${u.nickname}」`);
    }
    const anonChatIds = byType('anon-chat');
    if (anonChatIds.length) {
      const profiles = await this.prisma.anonymousProfile.findMany({
        where: { anonId: { in: anonChatIds } },
        select: { anonId: true, nickname: true },
      });
      for (const p of profiles) map.set(`anon-chat:${p.anonId}`, `匿名私聊「${p.nickname}」`);
    }
    const partyIds = byType('party');
    if (partyIds.length) {
      const parties = await this.prisma.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, content: true } });
      for (const p of parties) map.set(`party:${p.id}`, `攒局「${p.content.slice(0, 20)}」`);
    }
    const bottleIds = byType('drift-bottle');
    if (bottleIds.length) {
      const bottles = await this.prisma.driftBottle.findMany({ where: { id: { in: bottleIds } }, select: { id: true, content: true } });
      for (const b of bottles) map.set(`drift-bottle:${b.id}`, `漂流瓶「${b.content.slice(0, 20)}」`);
    }
    const notificationIds = byType('notification');
    if (notificationIds.length) {
      const notifications = await this.prisma.notification.findMany({
        where: { id: { in: notificationIds } },
        select: { id: true, title: true, type: true },
      });
      for (const n of notifications) {
        map.set(`notification:${n.id}`, `通知「${n.title.slice(0, 20)}」(${n.type})`);
      }
    }
    const qiuboIds = byType('qiubo-message');
    if (qiuboIds.length) {
      const messages = await this.prisma.qiuBoMessage.findMany({
        where: { id: { in: qiuboIds } },
        select: { id: true, content: true },
      });
      for (const m of messages) {
        map.set(`qiubo-message:${m.id}`, `秋波消息「${(m.content || '秋波暗号').slice(0, 20)}」`);
      }
    }
    return map;
  }

  // 处理举报：approve=成立（可选下架目标），reject=驳回；通知举报人
  async resolveReport(
    id: string,
    reviewerId: string,
    dto: { action: 'approve' | 'reject'; result?: string; takedown?: boolean },
    access?: AdminAccessContext,
  ) {
    const record = await this.prisma.moderationRecord.findUnique({ where: { id } });
    if (!record) throw new BizException(40001, '举报记录不存在', HttpStatus.NOT_FOUND);
    if (access) await this.assertReportTargetAccess(record.targetType, record.targetId, access, record);
    if (record.status !== 'PENDING') {
      throw new BizException(40004, `举报已处理（${record.status}），不能重复处理`, HttpStatus.CONFLICT);
    }
    const approved = dto.action === 'approve';
    const resolvedStatus = approved ? ModerationStatus.APPROVED : ModerationStatus.REJECTED;
    const resolutionData = {
      status: resolvedStatus,
      result: dto.result ?? (approved ? '举报成立' : '举报未通过核实'),
      reviewerId,
      resolvedAt: new Date(),
    };
    let didTakedown = false;
    let jobMerchantUserId: string | null = null;
    let contentAuthorUserId: string | null = null;
    let commentAuthorUserId: string | null = null;
    let commentPostId: string | null = null;
    let bottleAuthorAnonId: string | null = null;
    let anonCommentAuthor: { anonId: string; postId: string } | null = null;

    if (approved && record.targetType === 'job_post' && dto.takedown === true) {
      let authority: ModerationAuthority | undefined;
      const target = await this.prisma.jobPost.findUnique({
        where: { id: record.targetId },
        select: { publisherScope: true, communityId: true, moderationAuthority: true },
      });
      if (!target) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
      if (access) {
        authority = await this.accessService.assertModerationTarget(access, target.publisherScope, target.communityId);
        this.assertNoAuthorityDowngrade(target.moderationAuthority, authority);
      }
      const outcome = await this.prisma.$transaction(async (tx) => {
        const blockedAt = new Date();
        const shouldTakedown = await this.tutorJobPolicy.takeDownJobPostWithGuard(
          tx,
          record.targetId,
          blockedAt,
          { requireTutorBinding: false, publishedOnly: true },
        );
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: 'PENDING' },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
        if (!shouldTakedown) return { didTakedown: false, merchantUserId: null };
        if (authority) {
          await tx.jobPost.update({
            where: { id: record.targetId },
            data: { moderationAuthority: authority, moderationVersion: { increment: 1 } },
          });
        }
        const post = await tx.jobPost.findUnique({
          where: { id: record.targetId },
          select: { merchant: { select: { userId: true } } },
        });
        return { didTakedown: true, merchantUserId: post?.merchant?.userId ?? null };
      });
      didTakedown = outcome.didTakedown;
      jobMerchantUserId = outcome.merchantUserId;
    } else if (approved && record.targetType === 'post' && dto.takedown === true) {
      const target = await this.prisma.post.findUnique({ where: { id: record.targetId } });
      if (!target) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
      const authority = access
        ? await this.accessService.assertModerationTarget(access, target.publisherScope, target.communityId)
        : ModerationAuthority.PLATFORM;
      this.assertNoAuthorityDowngrade(target.moderationAuthority, authority);
      if (target.status === PostStatus.REJECTED) {
        throw new BizException(40004, '内容已下架，请刷新后重试', HttpStatus.CONFLICT);
      }
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.post.updateMany({
          where: { id: target.id, status: target.status, moderationVersion: target.moderationVersion },
          data: {
            status: PostStatus.REJECTED,
            moderationAuthority: authority,
            moderationVersion: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          throw new BizException(40004, '内容已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        await tx.moderationRecord.create({
          data: {
            targetType: 'post',
            targetId: target.id,
            reason: dto.result ?? '管理员下架',
            status: ModerationStatus.REJECTED,
            reviewerId,
          },
        });
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: ModerationStatus.PENDING },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
      });
      didTakedown = true;
      contentAuthorUserId = target.authorId;
      this.confession.invalidateFeedCache();
      // 人品风控：举报成立下架帖子扣回该帖发帖奖励（best-effort，失败不阻断举报处理）
      if (this.points) {
        await this.points.revokePostReward(target.authorId, target.id).catch((e: unknown) =>
          this.logger.warn(`points revokePostReward failed: ${e instanceof Error ? e.message : String(e)}`),
        );
      }
    } else if (approved && record.targetType === 'anon-post' && dto.takedown === true) {
      const target = await this.prisma.anonymousPost.findUnique({ where: { id: record.targetId } });
      if (!target) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
      const authority = access
        ? await this.accessService.assertModerationTarget(access, target.publisherScope, target.communityId)
        : ModerationAuthority.PLATFORM;
      this.assertNoAuthorityDowngrade(target.moderationAuthority, authority);
      if (target.status === PostStatus.REJECTED) {
        throw new BizException(40004, '内容已下架，请刷新后重试', HttpStatus.CONFLICT);
      }
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.anonymousPost.updateMany({
          where: { id: target.id, status: target.status, moderationVersion: target.moderationVersion },
          data: {
            status: PostStatus.REJECTED,
            moderationAuthority: authority,
            moderationVersion: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          throw new BizException(40004, '内容已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        await tx.moderationRecord.create({
          data: {
            targetType: 'anon-post',
            targetId: target.id,
            reason: dto.result ?? '管理员下架',
            status: ModerationStatus.REJECTED,
            reviewerId,
          },
        });
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: ModerationStatus.PENDING },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
      });
      didTakedown = true;
    } else if (approved && record.targetType === 'anon-comment' && dto.takedown === true) {
      // P24-10 秘密校园评论举报成立下架：软删占位（不物理删，保留楼层）；匿名红线：仅 anonId，不落真实 uid
      const target = await this.prisma.anonComment.findUnique({
        where: { id: record.targetId },
        select: {
          id: true,
          anonId: true,
          postId: true,
          deletedAt: true,
          post: { select: { publisherScope: true, communityId: true } },
        },
      });
      if (!target) throw new BizException(40001, '评论不存在', HttpStatus.NOT_FOUND);
      if (access) {
        await this.accessService.assertModerationTarget(
          access,
          target.post.publisherScope,
          target.post.communityId,
        );
      }
      if (target.deletedAt) throw new BizException(40004, '评论已删除，请刷新后重试', HttpStatus.CONFLICT);
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.anonComment.updateMany({
          where: { id: target.id, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        if (changed.count !== 1) {
          throw new BizException(40004, '评论已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        await tx.moderationRecord.create({
          data: {
            targetType: 'anon-comment',
            targetId: target.id,
            reason: dto.result ?? '管理员下架',
            status: ModerationStatus.REJECTED,
            reviewerId,
          },
        });
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: ModerationStatus.PENDING },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
      });
      didTakedown = true;
      anonCommentAuthor = { anonId: target.anonId, postId: target.postId };
    } else if (approved && record.targetType === 'comment' && dto.takedown === true) {
      // P6 返工：评论举报成立下架 -> 软删占位 + 取消置顶（事务内幂等；并发已处理/已删抛 40004）
      const target = await this.prisma.comment.findUnique({
        where: { id: record.targetId },
        select: { id: true, authorId: true, postId: true, deletedAt: true },
      });
      if (!target) throw new BizException(40001, '评论不存在', HttpStatus.NOT_FOUND);
      if (target.deletedAt) throw new BizException(40004, '评论已删除，请刷新后重试', HttpStatus.CONFLICT);
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.comment.updateMany({
          where: { id: target.id, deletedAt: null },
          data: { deletedAt: new Date(), pinned: false, pinSource: null },
        });
        if (changed.count !== 1) {
          throw new BizException(40004, '评论已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: ModerationStatus.PENDING },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
      });
      didTakedown = true;
      commentAuthorUserId = target.authorId;
      commentPostId = target.postId;
    } else if (approved && record.targetType === 'party' && dto.takedown === true) {
      // P10 攒局举报成立下架：解散该局（OPEN/START → DISBANDED），保留举报记录与通知
      const target = await this.prisma.party.findUnique({
        where: { id: record.targetId },
        select: { id: true, hostId: true, communityId: true, state: true },
      });
      if (!target) throw new BizException(40001, '攒局不存在', HttpStatus.NOT_FOUND);
      if (target.state === PartyState.DISBANDED) {
        throw new BizException(40004, '攒局已解散，请刷新后重试', HttpStatus.CONFLICT);
      }
      if (access) {
        await this.accessService.assertModerationTarget(
          access,
          target.communityId ? PublicationScope.COMMUNITY : PublicationScope.PLATFORM,
          target.communityId ?? '',
        );
      }
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.party.updateMany({
          where: { id: target.id, state: { not: PartyState.DISBANDED } },
          data: { state: PartyState.DISBANDED, disbandedAt: new Date() },
        });
        if (changed.count !== 1) {
          throw new BizException(40004, '攒局已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: ModerationStatus.PENDING },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
      });
      didTakedown = true;
    } else if (approved && record.targetType === 'drift-bottle' && dto.takedown === true) {
      // P23-04 漂流瓶举报成立下架：status → TAKEDOWN（匿名红线：仅 anonId，不落真实 uid）
      const target = await this.prisma.driftBottle.findUnique({
        where: { id: record.targetId },
        select: { id: true, anonId: true, status: true },
      });
      if (!target) throw new BizException(40001, '漂流瓶不存在', HttpStatus.NOT_FOUND);
      if (target.status === DriftBottleStatus.TAKEDOWN) {
        throw new BizException(40004, '漂流瓶已下架，请刷新后重试', HttpStatus.CONFLICT);
      }
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.driftBottle.updateMany({
          where: { id: target.id, status: target.status },
          data: { status: DriftBottleStatus.TAKEDOWN },
        });
        if (changed.count !== 1) {
          throw new BizException(40004, '漂流瓶已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        await tx.moderationRecord.create({
          data: {
            targetType: 'drift-bottle',
            targetId: target.id,
            reason: dto.result ?? '管理员下架',
            status: ModerationStatus.REJECTED,
            reviewerId,
          },
        });
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: ModerationStatus.PENDING },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
      });
      didTakedown = true;
      bottleAuthorAnonId = target.anonId;
    } else if (approved && record.targetType === 'qiubo-message' && dto.takedown === true) {
      // P28 秋波消息举报成立下架：撤回消息（WITHDRAWN），不再展示给接收方
      const target = await this.prisma.qiuBoMessage.findUnique({
        where: { id: record.targetId },
        select: { id: true, status: true },
      });
      if (!target) throw new BizException(40001, '秋波消息不存在', HttpStatus.NOT_FOUND);
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.qiuBoMessage.updateMany({
          where: { id: target.id, status: { not: 'WITHDRAWN' } },
          data: { status: 'WITHDRAWN' },
        });
        if (changed.count !== 1) {
          throw new BizException(40004, '秋波消息已撤回，请刷新后重试', HttpStatus.CONFLICT);
        }
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: ModerationStatus.PENDING },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
      });
      didTakedown = true;
    } else if (approved && record.targetType === 'notification' && dto.takedown === true) {
      // P27 通知举报成立下架：软删通知（deletedAt），不再出现在列表/未读计数
      const target = await this.prisma.notification.findUnique({
        where: { id: record.targetId },
        select: { id: true, deletedAt: true },
      });
      if (!target) throw new BizException(40001, '通知不存在', HttpStatus.NOT_FOUND);
      if (target.deletedAt) throw new BizException(40004, '通知已删除，请刷新后重试', HttpStatus.CONFLICT);
      await this.prisma.$transaction(async (tx) => {
        const changed = await tx.notification.updateMany({
          where: { id: target.id, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        if (changed.count !== 1) {
          throw new BizException(40004, '通知已变更，请刷新后重试', HttpStatus.CONFLICT);
        }
        const resolution = await tx.moderationRecord.updateMany({
          where: { id, status: ModerationStatus.PENDING },
          data: resolutionData,
        });
        if (resolution.count !== 1) {
          throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
        }
      });
      didTakedown = true;
    } else {
      const resolution = await this.prisma.moderationRecord.updateMany({
        where: { id, status: ModerationStatus.PENDING },
        data: resolutionData,
      });
      if (resolution.count !== 1) {
        throw new BizException(40004, '举报已被其他管理员处理', HttpStatus.CONFLICT);
      }
    }

    if (contentAuthorUserId && contentAuthorUserId !== reviewerId) {
      void this.notification
        .create({
          userId: contentAuthorUserId,
          type: NotificationType.POST_TAKEDOWN,
          title: '表白墙 · 内容下架',
          content: dto.result ? `你的帖子已被管理员下架：${dto.result}` : '你的帖子已被管理员下架',
          targetType: 'post',
          targetId: record.targetId,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify takedown failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }

    if (jobMerchantUserId) {
      void this.notification
        .create({
          userId: jobMerchantUserId,
          type: NotificationType.POST_TAKEDOWN,
          title: '兼职 · 岗位下架',
          content: dto.result ? `你的岗位因举报被平台下架：${dto.result}` : '你的岗位因举报被平台下架',
          targetType: 'job_post',
          targetId: record.targetId,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify job takedown failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    // P6 返工：评论举报成立下架通知（复用 POST_TAKEDOWN 通道，文案区分评论，targetId=所属帖子便于跳转定位）
    if (commentAuthorUserId && commentAuthorUserId !== reviewerId) {
      void this.notification
        .create({
          userId: commentAuthorUserId,
          type: NotificationType.POST_TAKEDOWN,
          title: '表白墙 · 评论下架',
          content: dto.result ? `你的评论已被管理员删除：${dto.result}` : '你的评论已被管理员删除',
          targetType: 'post',
          targetId: commentPostId ?? undefined,
          extraId: record.targetId,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify comment takedown failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    // P23-04 漂流瓶下架通知作者（anonId → AnonymousProfile.userId 仅服务端解析，匿名红线不落库）
    if (bottleAuthorAnonId) {
      void (async () => {
        try {
          const profile = await this.prisma.anonymousProfile.findUnique({
            where: { anonId: bottleAuthorAnonId },
            select: { userId: true },
          });
          if (profile && profile.userId !== reviewerId) {
            await this.notification.create({
              userId: profile.userId,
              type: NotificationType.POST_TAKEDOWN,
              title: '漂流瓶 · 内容下架',
              content: dto.result ? `你的漂流瓶已被管理员下架：${dto.result}` : '你的漂流瓶已被管理员下架',
              targetType: 'drift-bottle',
              targetId: record.targetId,
            });
          }
        } catch (e) {
          this.logger.warn(`notify bottle takedown failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      })();
    }
    // P24-10 秘密校园评论下架通知作者（anonId → AnonymousProfile.userId 仅服务端解析，匿名红线不落库）
    if (anonCommentAuthor) {
      const authorAnonId = anonCommentAuthor.anonId;
      const postId = anonCommentAuthor.postId;
      void (async () => {
        try {
          const profile = await this.prisma.anonymousProfile.findUnique({
            where: { anonId: authorAnonId },
            select: { userId: true },
          });
          if (profile && profile.userId !== reviewerId) {
            await this.notification.create({
              userId: profile.userId,
              type: NotificationType.POST_TAKEDOWN,
              title: '秘密校园 · 评论下架',
              content: dto.result ? `你的评论已被管理员删除：${dto.result}` : '你的评论已被管理员删除',
              targetType: 'anon-post',
              targetId: postId,
              extraId: record.targetId,
            });
          }
        } catch (e) {
          this.logger.warn(`notify anon comment takedown failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      })();
    }
    // 通知举报人处理结果
    if (record.reporterId) {
      if (record.reporterId.startsWith('anon_')) {
        // 匿名举报人（树洞/漂流瓶）：reporterId 为 anonId，经 AnonymousProfile 映射真实 userId 后投递通知
        void (async () => {
          try {
            const profile = await this.prisma.anonymousProfile.findUnique({
              where: { anonId: record.reporterId! },
              select: { userId: true },
            });
            if (!profile) return;
            await this.notification.create({
              userId: profile.userId,
              type: NotificationType.REPORT_RESULT,
              title: approved ? '举报 · 已受理' : '举报 · 未通过',
              content: approved
                ? `你的举报已核实处理${didTakedown ? '，相关内容已下架' : ''}${dto.result ? `：${dto.result}` : ''}`
                : `你的举报经核实不成立${dto.result ? `：${dto.result}` : ''}`,
              targetType: record.targetType,
              targetId: record.targetId,
            });
          } catch (e) {
            this.logger.warn(`notify report result failed: ${e instanceof Error ? e.message : String(e)}`);
          }
        })();
      } else {
        void this.notification
          .create({
            userId: record.reporterId,
            type: NotificationType.REPORT_RESULT,
            title: approved ? '举报 · 已受理' : '举报 · 未通过',
            content: approved
              ? `你的举报已核实处理${didTakedown ? '，相关内容已下架' : ''}${dto.result ? `：${dto.result}` : ''}`
              : `你的举报经核实不成立${dto.result ? `：${dto.result}` : ''}`,
            targetType: record.targetType,
            targetId: record.targetId,
          })
          .catch((e: unknown) =>
            this.logger.warn(`notify report result failed: ${e instanceof Error ? e.message : String(e)}`),
          );
      }
    }
    await this.auditIfAccess(access, 'report.resolve', 'moderation_record', id, {
      targetType: record.targetType,
      targetId: record.targetId,
      action: dto.action,
      takedown: didTakedown,
    });
    return { id, status: resolvedStatus };
  }

  private async assertReportTargetAccess(
    targetType: string,
    targetId: string,
    access: AdminAccessContext,
    stored?: { targetPublisherScope?: PublicationScope | null; targetCommunityId?: string | null },
  ) {
    if (access.isPlatform) return;
    // 优先按举报记录落库时的目标发布者 scope 判定（party 等非帖子目标无独立 publisherScope 字段）
    if (stored?.targetPublisherScope) {
      await this.accessService.assertModerationTarget(
        access,
        stored.targetPublisherScope,
        stored.targetCommunityId ?? '',
      );
      return;
    }
    if (targetType === 'post') {
      const target = await this.prisma.post.findUnique({ where: { id: targetId }, select: { publisherScope: true, communityId: true } });
      if (!target) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(access, target.publisherScope, target.communityId);
      return;
    }
    if (targetType === 'comment') {
      const target = await this.prisma.comment.findUnique({
        where: { id: targetId },
        select: { post: { select: { publisherScope: true, communityId: true } } },
      });
      if (!target) throw new BizException(40001, '评论不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(access, target.post.publisherScope, target.post.communityId);
      return;
    }
    if (targetType === 'anon-post') {
      const target = await this.prisma.anonymousPost.findUnique({ where: { id: targetId }, select: { publisherScope: true, communityId: true } });
      if (!target) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(access, target.publisherScope, target.communityId);
      return;
    }
    if (targetType === 'anon-comment') {
      const target = await this.prisma.anonComment.findUnique({
        where: { id: targetId },
        select: { post: { select: { publisherScope: true, communityId: true } } },
      });
      if (!target) throw new BizException(40001, '评论不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(access, target.post.publisherScope, target.post.communityId);
      return;
    }
    if (targetType === 'job_post') {
      const target = await this.prisma.jobPost.findUnique({ where: { id: targetId }, select: { publisherScope: true, communityId: true } });
      if (!target) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(access, target.publisherScope, target.communityId);
      return;
    }
    if (targetType === 'application') {
      const target = await this.prisma.jobApplication.findUnique({
        where: { id: targetId },
        select: { jobPost: { select: { publisherScope: true, communityId: true } } },
      });
      if (!target) throw new BizException(40001, '报名记录不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(
        access,
        target.jobPost.publisherScope,
        target.jobPost.communityId,
      );
      return;
    }
    if (targetType === 'party') {
      const target = await this.prisma.party.findUnique({ where: { id: targetId }, select: { communityId: true } });
      if (!target) throw new BizException(40001, '攒局不存在', HttpStatus.NOT_FOUND);
      await this.accessService.assertModerationTarget(
        access,
        target.communityId ? PublicationScope.COMMUNITY : PublicationScope.PLATFORM,
        target.communityId ?? '',
      );
      return;
    }
    if (targetType === 'notification') {
      // 通知举报为平台级（无圈子归属），仅平台管理员可处理
      this.accessService.assertPlatform(access);
      return;
    }
    throw new BizException(10003, '该举报仅平台管理员可处理', HttpStatus.FORBIDDEN);
  }


  // ===== P27 学生证件认证审核 =====

  private toCredentialVo(row: {
    id: string;
    userId: string;
    realName: string;
    studentNo: string;
    school: string | null;
    imageUrl: string;
    status: CredentialStatus;
    reason: string | null;
    reviewedBy: string | null;
    reviewedAt: Date | null;
    createdAt: Date;
    user?: { nickname?: string | null; avatarUrl?: string | null; studentVerified?: boolean } | null;
  }) {
    return {
      id: row.id,
      userId: row.userId,
      userNickname: row.user?.nickname ?? '',
      userAvatarUrl: row.user?.avatarUrl ?? null,
      studentVerified: row.user?.studentVerified ?? false,
      realName: row.realName,
      studentNo: row.studentNo,
      school: row.school,
      imageUrl: row.imageUrl,
      status: row.status,
      reason: row.reason,
      reviewedBy: row.reviewedBy,
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listCredentials(status: string | undefined, page: number, pageSize: number, access: AdminAccessContext) {
    // 学生证件含实名/学号/证件照等敏感信息：仅平台管理员可查看与审核（不向圈子管理员开放）
    this.accessService.assertPlatform(access);
    const where: Prisma.StudentCredentialWhereInput = {};
    if (status === 'PENDING' || status === 'APPROVED' || status === 'REJECTED') {
      where.status = status as CredentialStatus;
    }
    const [rows, total] = await Promise.all([
      this.prisma.studentCredential.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          user: { select: { nickname: true, avatarUrl: true, studentVerified: true } },
        },
      }),
      this.prisma.studentCredential.count({ where }),
    ]);
    return {
      list: rows.map((row) => this.toCredentialVo(row)),
      total,
      page,
      pageSize,
    };
  }

  async approveCredential(id: string, reviewerId: string, access: AdminAccessContext) {
    this.accessService.assertPlatform(access);
    const row = await this.prisma.studentCredential.findUnique({ where: { id } });
    if (!row) throw new BizException(40001, '认证申请不存在', HttpStatus.NOT_FOUND);
    if (row.status !== CredentialStatus.PENDING) {
      throw new BizException(40004, '该认证申请已处理，请刷新后重试', HttpStatus.CONFLICT);
    }
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.studentCredential.updateMany({
        where: { id, status: CredentialStatus.PENDING },
        data: {
          status: CredentialStatus.APPROVED,
          reason: null,
          reviewedBy: reviewerId,
          reviewedAt: new Date(),
        },
      });
      if (changed.count !== 1) {
        throw new BizException(40004, '该认证申请已被其他管理员处理', HttpStatus.CONFLICT);
      }
      await tx.user.update({
        where: { id: row.userId },
        data: { studentVerified: true },
      });
    });
    await this.auditIfAccess(access, 'credential.approve', 'student_credential', id, {
      userId: row.userId,
    });
    void this.notification
      .create({
        userId: row.userId,
        type: NotificationType.CREDENTIAL_APPROVED,
        title: '证件认证 · 已通过',
        content: '你的学生证件认证已通过',
        targetType: 'credential',
        targetId: id,
      })
      .catch((e: unknown) =>
        this.logger.warn(`notify credential approved failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    return {
      id,
      userId: row.userId,
      status: CredentialStatus.APPROVED,
      studentVerified: true,
    };
  }

  async rejectCredential(
    id: string,
    reviewerId: string,
    reason: string | undefined,
    access: AdminAccessContext,
  ) {
    this.accessService.assertPlatform(access);
    const row = await this.prisma.studentCredential.findUnique({ where: { id } });
    if (!row) throw new BizException(40001, '认证申请不存在', HttpStatus.NOT_FOUND);
    if (row.status !== CredentialStatus.PENDING) {
      throw new BizException(40004, '该认证申请已处理，请刷新后重试', HttpStatus.CONFLICT);
    }
    const finalReason = reason?.trim() || '证件信息未通过审核';
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.studentCredential.updateMany({
        where: { id, status: CredentialStatus.PENDING },
        data: {
          status: CredentialStatus.REJECTED,
          reason: finalReason,
          reviewedBy: reviewerId,
          reviewedAt: new Date(),
        },
      });
      if (changed.count !== 1) {
        throw new BizException(40004, '该认证申请已被其他管理员处理', HttpStatus.CONFLICT);
      }
    });
    await this.auditIfAccess(access, 'credential.reject', 'student_credential', id, {
      userId: row.userId,
      reason: finalReason,
    });
    void this.notification
      .create({
        userId: row.userId,
        type: NotificationType.CREDENTIAL_REJECTED,
        title: '证件认证 · 未通过',
        content: `你的学生证件认证未通过：${finalReason}`,
        targetType: 'credential',
        targetId: id,
      })
      .catch((e: unknown) =>
        this.logger.warn(`notify credential rejected failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    return {
      id,
      userId: row.userId,
      status: CredentialStatus.REJECTED,
      reason: finalReason,
    };
  }

  // 商家审核通过：置 APPROVED + 加 MERCHANT 角色 + 留痕 ModerationRecord
  async approveMerchant(id: string, reviewerId: string, reason?: string, access?: AdminAccessContext) {
    const m = await this.prisma.merchant.findUnique({ where: { id } });
    if (!m) throw new BizException(60002, '商家不存在', HttpStatus.NOT_FOUND);
    await this.prisma.merchant.update({ where: { id }, data: { status: MerchantStatus.APPROVED } });
    await this.prisma.userRole.upsert({
      where: { userId_role: { userId: m.userId, role: Role.MERCHANT } },
      update: {},
      create: { userId: m.userId, role: Role.MERCHANT },
    });
    await this.prisma.moderationRecord.create({
      data: { targetType: 'merchant', targetId: id, reason: reason ?? '审核通过', status: 'APPROVED', reviewerId },
    });
    await this.auditIfAccess(access, 'merchant.approve', 'merchant', id, { reason: reason ?? null });
    return { id, status: MerchantStatus.APPROVED };
  }

  // 商家审核拒绝：置 REJECTED + 移除 MERCHANT 角色 + 留痕
  async rejectMerchant(id: string, reviewerId: string, reason?: string, access?: AdminAccessContext) {
    const m = await this.prisma.merchant.findUnique({ where: { id } });
    if (!m) throw new BizException(60002, '商家不存在', HttpStatus.NOT_FOUND);
    await this.prisma.merchant.update({ where: { id }, data: { status: MerchantStatus.REJECTED } });
    await this.prisma.userRole.deleteMany({
      where: { userId: m.userId, role: Role.MERCHANT },
    });
    await this.prisma.moderationRecord.create({
      data: { targetType: 'merchant', targetId: id, reason: reason ?? '审核拒绝', status: 'REJECTED', reviewerId },
    });
    await this.auditIfAccess(access, 'merchant.reject', 'merchant', id, { reason: reason ?? null });
    return { id, status: MerchantStatus.REJECTED };
  }

  // 帖子下架（表白墙）+ 留痕
  async takedownPost(id: string, reviewerId: string, reason?: string, access?: AdminAccessContext) {
    const post = await this.prisma.post.findUnique({ where: { id } });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    const authority = access
      ? await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId)
      : ModerationAuthority.PLATFORM;
    this.assertNoAuthorityDowngrade(post.moderationAuthority, authority);
    if (post.status === PostStatus.REJECTED) {
      throw new BizException(40004, '内容已下架，请刷新后重试', HttpStatus.CONFLICT);
    }
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.post.updateMany({
        where: { id, status: post.status, moderationVersion: post.moderationVersion },
        data: { status: PostStatus.REJECTED, moderationAuthority: authority, moderationVersion: { increment: 1 } },
      });
      if (result.count !== 1) throw new BizException(40004, '内容已变更，请刷新后重试', HttpStatus.CONFLICT);
      await tx.moderationRecord.create({
        data: { targetType: 'post', targetId: id, reason: reason ?? '管理员下架', status: 'REJECTED', reviewerId },
      });
    });
    this.confession.invalidateFeedCache();
    // 人品风控：管理员下架帖子扣回该帖发帖奖励（失败不阻断下架）
    if (this.points) {
      await this.points.revokePostReward(post.authorId, id).catch((e: unknown) =>
        this.logger.warn(`points revokePostReward failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }
    if (post.authorId !== reviewerId) {
      void this.notification
        .create({
          userId: post.authorId,
          type: NotificationType.POST_TAKEDOWN,
          title: '表白墙 · 内容下架',
          content: reason ? `你的帖子已被管理员下架：${reason}` : '你的帖子已被管理员下架',
          targetType: 'post',
          targetId: id,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify takedown failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    await this.auditIfAccess(access, 'post.takedown', 'post', id, { reason: reason ?? null });
    return { id, status: PostStatus.REJECTED };
  }

  // 匿名帖下架（树洞）+ 留痕
  async takedownAnonPost(id: string, reviewerId: string, reason?: string, access?: AdminAccessContext) {
    const post = await this.prisma.anonymousPost.findUnique({ where: { id } });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    const authority = access
      ? await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId)
      : ModerationAuthority.PLATFORM;
    this.assertNoAuthorityDowngrade(post.moderationAuthority, authority);
    if (post.status === PostStatus.REJECTED) {
      throw new BizException(40004, '内容已下架，请刷新后重试', HttpStatus.CONFLICT);
    }
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.anonymousPost.updateMany({
        where: { id, status: post.status, moderationVersion: post.moderationVersion },
        data: { status: PostStatus.REJECTED, moderationAuthority: authority, moderationVersion: { increment: 1 } },
      });
      if (result.count !== 1) throw new BizException(40004, '内容已变更，请刷新后重试', HttpStatus.CONFLICT);
      await tx.moderationRecord.create({
        data: { targetType: 'anon-post', targetId: id, reason: reason ?? '管理员下架', status: 'REJECTED', reviewerId },
      });
    });
    await this.auditIfAccess(access, 'anon_post.takedown', 'anon_post', id, { reason: reason ?? null });
    return { id, status: PostStatus.REJECTED };
  }

  // R4 岗位下架（兼职）+ 留痕 + 通知商家。管理员主动处置闭环（不依赖举报）。
  async takedownJobPost(id: string, reviewerId: string, reason?: string, access?: AdminAccessContext) {
    const post = await this.prisma.jobPost.findUnique({
      where: { id },
      include: { merchant: { select: { userId: true } } },
    });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    const authority = access
      ? await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId)
      : ModerationAuthority.PLATFORM;
    this.assertNoAuthorityDowngrade(post.moderationAuthority, authority);
    if (post.status !== JobPostStatus.PUBLISHED) {
      throw new BizException(40004, '仅已发布岗位可由管理员下架', HttpStatus.CONFLICT);
    }
    const blockedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const changed = await this.tutorJobPolicy.takeDownJobPostWithGuard(
        tx,
        id,
        blockedAt,
        { requireTutorBinding: false, publishedOnly: true },
      );
      if (!changed) throw new BizException(40004, '岗位已变更，请刷新后重试', HttpStatus.CONFLICT);
      const result = await tx.jobPost.updateMany({
        where: { id, status: JobPostStatus.TAKEN_DOWN, moderationVersion: post.moderationVersion },
        data: { moderationAuthority: authority, moderationVersion: { increment: 1 } },
      });
      if (result.count !== 1) throw new BizException(40004, '岗位已变更，请刷新后重试', HttpStatus.CONFLICT);
      await tx.moderationRecord.create({
        data: { targetType: 'job_post', targetId: id, reason: reason ?? '管理员下架', status: 'REJECTED', reviewerId },
      });
    });
    if (post.merchant) {
      void this.notification
        .create({
          userId: post.merchant.userId,
          type: NotificationType.POST_TAKEDOWN,
          title: '兼职 · 岗位下架',
          content: reason ? `你的岗位因违规被平台下架：${reason}` : '你的岗位因违规被平台下架',
          targetType: 'job_post',
          targetId: id,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify job takedown failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    await this.auditIfAccess(access, 'job_post.takedown', 'job_post', id, { reason: reason ?? null });
    return { id, status: JobPostStatus.TAKEN_DOWN };
  }

  async restorePost(id: string, expectedVersion: number, reviewerId: string, access: AdminAccessContext) {
    const post = await this.prisma.post.findUnique({ where: { id } });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId);
    this.assertRestoreAuthority(post.moderationAuthority, access);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.post.updateMany({
        where: {
          id,
          status: PostStatus.REJECTED,
          moderationAuthority: post.moderationAuthority,
          moderationVersion: expectedVersion,
        },
        data: { status: PostStatus.APPROVED, moderationAuthority: null, moderationVersion: { increment: 1 } },
      });
      if (result.count !== 1) throw new BizException(40004, '内容已变更，请刷新后重试', HttpStatus.CONFLICT);
      await tx.moderationRecord.create({
        data: { targetType: 'post', targetId: id, reason: '管理员恢复内容', status: 'APPROVED', reviewerId },
      });
    });
    this.confession.invalidateFeedCache();
    await this.auditIfAccess(access, 'post.restore', 'post', id);
    return { id, status: PostStatus.APPROVED, moderationVersion: expectedVersion + 1 };
  }

  async restoreAnonPost(id: string, expectedVersion: number, reviewerId: string, access: AdminAccessContext) {
    const post = await this.prisma.anonymousPost.findUnique({ where: { id } });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId);
    this.assertRestoreAuthority(post.moderationAuthority, access);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.anonymousPost.updateMany({
        where: {
          id,
          status: PostStatus.REJECTED,
          moderationAuthority: post.moderationAuthority,
          moderationVersion: expectedVersion,
        },
        data: { status: PostStatus.APPROVED, moderationAuthority: null, moderationVersion: { increment: 1 } },
      });
      if (result.count !== 1) throw new BizException(40004, '内容已变更，请刷新后重试', HttpStatus.CONFLICT);
      await tx.moderationRecord.create({
        data: { targetType: 'anon-post', targetId: id, reason: '管理员恢复内容', status: 'APPROVED', reviewerId },
      });
    });
    await this.auditIfAccess(access, 'anon_post.restore', 'anon_post', id);
    return { id, status: PostStatus.APPROVED, moderationVersion: expectedVersion + 1 };
  }

  async restoreJobPost(id: string, expectedVersion: number, reviewerId: string, access: AdminAccessContext) {
    const post = await this.prisma.jobPost.findUnique({ where: { id } });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    await this.accessService.assertModerationTarget(access, post.publisherScope, post.communityId);
    this.assertRestoreAuthority(post.moderationAuthority, access);
    await this.prisma.$transaction(async (tx) => {
      const [lockedPost] = await tx.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT "id"
         FROM "job_posts"
         WHERE "id" = $1
         FOR UPDATE`,
        id,
      );
      if (!lockedPost) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
      const [latestPublishOrder] = await tx.$queryRawUnsafe<Array<{ id: string; status: PayStatus }>>(
        `SELECT "id", "status"
         FROM "payment_orders"
         WHERE "job_post_id" = $1 AND "scene" = 'JOB_PUBLISH'
         ORDER BY "created_at" DESC, "id" DESC
         LIMIT 1
         FOR UPDATE`,
        id,
      );
      if (latestPublishOrder?.status !== PayStatus.PAID) {
        throw new BizException(40004, '岗位没有有效发布订单，请由商家重新发布并支付', HttpStatus.CONFLICT);
      }
      const result = await tx.jobPost.updateMany({
        where: {
          id,
          status: JobPostStatus.TAKEN_DOWN,
          moderationAuthority: post.moderationAuthority,
          moderationVersion: expectedVersion,
        },
        data: {
          status: JobPostStatus.PUBLISHED,
          takenDownAt: null,
          moderationAuthority: null,
          moderationVersion: { increment: 1 },
        },
      });
      if (result.count !== 1) throw new BizException(40004, '内容已变更，请刷新后重试', HttpStatus.CONFLICT);
      await tx.moderationRecord.create({
        data: { targetType: 'job_post', targetId: id, reason: '管理员恢复岗位', status: 'APPROVED', reviewerId },
      });
    });
    await this.auditIfAccess(access, 'job_post.restore', 'job_post', id);
    return { id, status: JobPostStatus.PUBLISHED, moderationVersion: expectedVersion + 1 };
  }

  private async auditIfAccess(
    access: AdminAccessContext | undefined,
    action: string,
    targetType: string,
    targetId?: string,
    details?: Prisma.InputJsonValue,
  ): Promise<void> {
    if (!access) return;
    await this.accessService.audit(access, action, targetType, targetId, details);
  }

  private assertNoAuthorityDowngrade(
    existing: ModerationAuthority | null,
    requested: ModerationAuthority,
  ): void {
    if (existing === ModerationAuthority.PLATFORM && requested === ModerationAuthority.COMMUNITY) {
      throw new BizException(10003, '平台处置不可被圈子管理员覆盖', HttpStatus.FORBIDDEN);
    }
  }

  private assertRestoreAuthority(
    authority: ModerationAuthority | null,
    access: AdminAccessContext,
  ): asserts authority is ModerationAuthority {
    if (!authority) {
      throw new BizException(40004, '该状态不是管理员下架，请按原发布流程处理', HttpStatus.CONFLICT);
    }
    if (authority === ModerationAuthority.PLATFORM && !access.isPlatform) {
      throw new BizException(10003, '平台下架内容仅平台管理员可恢复', HttpStatus.FORBIDDEN);
    }
  }

  // P2-05 帖子置顶/取消置顶 + 留痕
  async pinPost(id: string, reviewerId: string, pinned: boolean, reason?: string, access?: AdminAccessContext) {
    const p = await this.prisma.post.findUnique({ where: { id } });
    if (!p) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (access) await this.accessService.assertModerationTarget(access, p.publisherScope, p.communityId);
    await this.prisma.post.update({ where: { id }, data: { pinned } });
    this.confession.invalidateFeedCache();
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'post',
        targetId: id,
        reason: reason ?? (pinned ? '管理员置顶' : '取消置顶'),
        status: 'APPROVED',
        reviewerId,
      },
    });
    await this.auditIfAccess(access, 'post.pin', 'post', id, { pinned, reason: reason ?? null });
    return { id, pinned };
  }

  // P2-05 帖子加精/取消加精 + 留痕
  async featurePost(id: string, reviewerId: string, featured: boolean, reason?: string, access?: AdminAccessContext) {
    const p = await this.prisma.post.findUnique({ where: { id } });
    if (!p) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (access) await this.accessService.assertModerationTarget(access, p.publisherScope, p.communityId);
    await this.prisma.post.update({ where: { id }, data: { featured } });
    this.confession.invalidateFeedCache();
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'post',
        targetId: id,
        reason: reason ?? (featured ? '管理员加精' : '取消加精'),
        status: 'APPROVED',
        reviewerId,
      },
    });
    await this.auditIfAccess(access, 'post.feature', 'post', id, { featured, reason: reason ?? null });
    return { id, featured };
  }

  // P2-15 兼职精品 toggle（admin）
  async featureJob(id: string, reviewerId: string, featured: boolean, access?: AdminAccessContext) {
    const p = await this.prisma.jobPost.findUnique({ where: { id } });
    if (!p) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    if (access) await this.accessService.assertModerationTarget(access, p.publisherScope, p.communityId);
    // 仅已发布岗位可设/取消精品：未发布/已下架/已过期不在精品池（featured 列表查 status=PUBLISHED），设了也不展示
    if (p.status !== JobPostStatus.PUBLISHED) {
      throw new BizException(50002, '仅已发布岗位可设精品', HttpStatus.CONFLICT);
    }
    await this.prisma.jobPost.update({
      where: { id },
      data: { featured, featuredAt: featured ? new Date() : null },
    });
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'job_post',
        targetId: id,
        reason: featured ? '设为精品岗位' : '取消精品',
        status: 'APPROVED',
        reviewerId,
      },
    });
    await this.auditIfAccess(access, 'job_post.feature', 'job_post', id, { featured });
    return { id, featured };
  }

  // ===== P2-20 工单管理（admin）=====
  async listTickets(status?: string) {
    const where: Prisma.SupportTicketWhereInput = {};
    if (status === 'OPEN' || status === 'IN_PROGRESS' || status === 'CLOSED') where.status = status;
    const list = await this.prisma.supportTicket.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const userIds = [...new Set(list.map((t) => t.userId))];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nickname: true } })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u.nickname]));
    return list.map((t) => ({
      id: t.id,
      userId: t.userId,
      userNickname: userMap.get(t.userId) ?? '',
      role: t.role,
      title: t.title,
      content: t.content,
      status: t.status,
      reply: t.reply,
      repliedAt: t.repliedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  async replyTicket(id: string, reviewerId: string, reply: string, close: boolean, access?: AdminAccessContext) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (!t) throw new BizException(20003, '工单不存在', HttpStatus.NOT_FOUND);
    const r = reply?.trim();
    if (!r) throw new BizException(20003, '回复内容不能为空', HttpStatus.BAD_REQUEST);
    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        reply: r,
        repliedBy: reviewerId,
        repliedAt: new Date(),
        status: close ? 'CLOSED' : 'IN_PROGRESS',
      },
    });
    // B 工单回复通知用户（对比封禁/下架都有通知，工单回复原先静默）
    void this.notification
      .create({
        userId: t.userId,
        type: NotificationType.TICKET_REPLY,
        title: close ? '工单 · 已回复并关闭' : '工单 · 已回复',
        content: r,
        targetType: 'support_ticket',
        targetId: id,
      })
      .catch((e: unknown) =>
        this.logger.warn(`notify ticket reply failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    await this.auditIfAccess(access, 'ticket.reply', 'support_ticket', id, { close });
    return updated;
  }

  // D 工单 reopen：CLOSED 重开为 IN_PROGRESS 并清回复（重新回复）
  async reopenTicket(id: string, reviewerId: string, access?: AdminAccessContext) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (!t) throw new BizException(20003, '工单不存在', HttpStatus.NOT_FOUND);
    if (t.status !== 'CLOSED') throw new BizException(40004, '只能重开已关闭工单', HttpStatus.CONFLICT);
    void reviewerId;
    await this.prisma.supportTicket.update({
      where: { id },
      data: { status: 'IN_PROGRESS', reply: null, repliedBy: null, repliedAt: null },
    });
    await this.auditIfAccess(access, 'ticket.reopen', 'support_ticket', id);
    return { id, status: 'IN_PROGRESS' as const };
  }

  // ===== 兼职岗位列表 =====
  async listJobPostsAdmin(
    page: number,
    pageSize: number,
    scope: ModerationScope | undefined,
    communityId: string | undefined,
    access: AdminAccessContext,
    jobSource?: JobSourceFilter,
  ) {
    const context = await this.resolveContentContext(access, scope, communityId);
    const source = normalizeJobSourceFilter(jobSource);
    // 家教同步岗恒为 PLATFORM 发布，圈子治理范围下按家教筛选必然为空
    if (context.scope === 'COMMUNITY' && source === 'TUTOR') {
      return { list: [], total: 0, page, pageSize };
    }
    const where: Prisma.JobPostWhereInput = { publisherScope: context.scope as PublicationScope, deletedAt: null };
    if (context.communityId) where.communityId = context.communityId;
    if (source) where.AND = [buildJobSourceWhere(source)];
    const [posts, total] = await Promise.all([
      this.prisma.jobPost.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { merchant: { select: { shopName: true } } },
      }),
      this.prisma.jobPost.count({ where }),
    ]);
    return {
      list: posts.map((p) => ({
        id: p.id,
        title: p.title,
        status: p.status,
        communityId: p.communityId,
        publisherScope: p.publisherScope,
        moderationAuthority: p.moderationAuthority,
        moderationVersion: p.moderationVersion,
        urgent: p.urgent,
        featured: p.featured,
        applyMode: p.applyMode,
        publisherName: p.publisherName ?? null,
        source: isExternalTutorJobIdentity(p) ? 'TUTOR' : 'LOCAL',
        merchantShopName: p.merchant?.shopName ?? '',
        createdAt: p.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // ===== 用户列表 =====
  async listUsers(
    keyword: string | undefined,
    limit: number,
    scope: ModerationScope | undefined,
    communityId: string | undefined,
    access: AdminAccessContext,
  ) {
    const resolvedScope = await this.accessService.assertModerationContext(access, scope, communityId, true);
    const where: Prisma.UserWhereInput = {};
    if (resolvedScope === 'COMMUNITY') {
      if (communityId) {
        where.communityMembers = { some: { communityId } };
      } else if (!access.allCommunities) {
        where.communityMembers = { some: { communityId: { in: access.communityIds } } };
      }
    }
    if (keyword?.trim()) {
      where.OR = [
        { nickname: { contains: keyword.trim(), mode: 'insensitive' } },
        { id: keyword.trim() },
      ];
    }
    const users = await this.prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(100, Math.max(1, limit)),
      select: { id: true, nickname: true, avatarUrl: true, banAuthority: true, deletedAt: true, mutedUntil: true, createdAt: true },
    });
    const communityBans = resolvedScope === 'COMMUNITY' && users.length
      ? await this.prisma.communityUserBan.findMany({
          where: {
            userId: { in: users.map((user) => user.id) },
            active: true,
            ...(communityId ? { communityId } : (!access.allCommunities ? { communityId: { in: access.communityIds } } : {})),
          },
          select: { userId: true, authority: true },
        })
      : [];
    const banByUser = new Map(communityBans.map((ban) => [ban.userId, ban.authority]));
    return users.map((user) => ({
      id: user.id,
      nickname: user.nickname,
      avatarUrl: user.avatarUrl,
      scope: resolvedScope,
      communityId: resolvedScope === 'COMMUNITY' ? (communityId ?? null) : null,
      banned: resolvedScope === 'PLATFORM' ? !!user.deletedAt : banByUser.has(user.id),
      banAuthority: resolvedScope === 'PLATFORM' ? user.banAuthority : (banByUser.get(user.id) ?? null),
      platformBanned: !!user.deletedAt,
      platformBanAuthority: user.banAuthority,
      communityBanned: banByUser.has(user.id),
      communityBanAuthority: banByUser.get(user.id) ?? null,
      mutedUntil: user.mutedUntil?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
    }));
  }

  // 批量审核商家
  async batchMerchants(
    ids: string[],
    action: 'approve' | 'reject',
    reviewerId: string,
    reason?: string,
    access?: AdminAccessContext,
  ) {
    let processed = 0;
    for (const id of ids) {
      try {
        if (action === 'approve') {
          await this.approveMerchant(id, reviewerId, reason, access);
        } else {
          await this.rejectMerchant(id, reviewerId, reason, access);
        }
        processed += 1;
      } catch {
        // 跳过不存在的
      }
    }
    return { processed, total: ids.length };
  }

  // 单价配置（含 XPAY 道具同步状态透出，便于后台观察改价后的道具发布进度）
  async getPricing() {
    const list = await this.prisma.pricingConfig.findMany({ orderBy: { duration: 'asc' } });
    return list.map((p) => ({
      duration: p.duration,
      price: p.price.toString(),
      updatedAt: p.updatedAt.toISOString(),
      xpayProductId: p.xpayProductId,
      xpayPropStatus: p.xpayPropStatus,
      xpaySyncError: p.xpaySyncError,
    }));
  }

  async updatePricing(dto: UpdatePricingDto, access?: AdminAccessContext) {
    if (dto.price <= 0) throw new BizException(60004, '单价必须大于 0');
    const saved = await this.prisma.pricingConfig.upsert({
      where: { duration: dto.duration },
      update: { price: dto.price },
      create: { duration: dto.duration, price: dto.price },
    });
    // 改价即触发 XPAY 道具自动同步（上传+发布编码价格的新道具）；任务冲突/失败由同步服务记录，不阻塞改价响应
    if (this.xpayPropSync) {
      try {
        await this.xpayPropSync.beginSync(saved);
      } catch {
        // 同步服务内部已落 FAILED/留 SYNCING，这里不向管理端抛错
      }
    }
    await this.auditIfAccess(access, 'pricing.update', 'pricing_config', dto.duration, {
      price: dto.price,
    });
    return { duration: dto.duration, price: dto.price.toString() };
  }

  // 内容推广档位（列表 + 改价）
  async getBoostPlans() {
    const list = await this.prisma.boostPlan.findMany({ orderBy: { durationHours: 'asc' } });
    return list.map((p) => ({
      code: p.code,
      name: p.name,
      durationHours: p.durationHours,
      price: p.price.toString(),
      enabled: p.enabled,
      // XPAY 道具同步状态（API 排查用，无 UI）
      xpayProductId: p.xpayProductId,
      xpayPropStatus: p.xpayPropStatus,
      xpaySyncError: p.xpaySyncError,
    }));
  }

  async updateBoostPlanPrice(code: string, dto: UpdateBoostPlanPriceDto, access?: AdminAccessContext) {
    const plan = await this.prisma.boostPlan.findUnique({ where: { code } });
    if (!plan) throw new BizException(50006, '推广档位不存在', HttpStatus.NOT_FOUND);
    // 拒绝非正数：<=0 无法生成可支付道具，与 updatePricing 对齐
    if (dto.price <= 0) throw new BizException(60004, '推广价必须大于 0');
    const saved = await this.prisma.boostPlan.update({ where: { code }, data: { price: dto.price } });
    // 改价 => 新道具 ID（bt_xxx_p{分}），立即启动上传+发布同步（失败不阻塞改价响应，与 updatePricing 对齐）
    if (this.xpayPropSync) {
      try {
        await this.xpayPropSync.beginSyncBoostPlan(saved);
      } catch {
        // 同步服务内部已落 FAILED/留 SYNCING，这里不向管理端抛错
      }
    }
    await this.auditIfAccess(access, 'boost_plan.update', 'boost_plan', code, { price: dto.price });
    return { code, price: dto.price.toString() };
  }

  // ===== P28 虚拟支付档位：漂流瓶充值套餐 / 会员档位（改价触发 XPAY 道具自动同步） =====

  // 价格校验：>0 且 0.01 元步进（价格编码进道具 ID，分必须为整数）
  private assertYuanPrice(price: number, label: string): void {
    if (!Number.isFinite(price) || price <= 0) {
      throw new BizException(60004, `${label}必须大于 0`, HttpStatus.BAD_REQUEST);
    }
    if (Math.abs(Math.round(price * 100) - price * 100) > 1e-6) {
      throw new BizException(60004, `${label}最多支持两位小数（0.01 元步进）`, HttpStatus.BAD_REQUEST);
    }
  }

  private bottlePackageVo(p: {
    code: string;
    name: string;
    kind: unknown;
    price: { toString(): string };
    beans: number;
    tempBeans: number;
    flyCards: number;
    vipDays: number;
    bonusBeans: number;
    sortOrder: number;
    enabled: boolean;
    xpayProductId: string | null;
    xpayPropStatus: string | null;
    xpaySyncStep: string | null;
    xpaySyncError: string | null;
    xpayPublishedAt: Date | null;
    updatedAt?: Date;
  }) {
    return {
      code: p.code,
      name: p.name,
      kind: p.kind,
      price: p.price.toString(),
      beans: p.beans,
      tempBeans: p.tempBeans,
      flyCards: p.flyCards,
      vipDays: p.vipDays,
      bonusBeans: p.bonusBeans,
      sortOrder: p.sortOrder,
      enabled: p.enabled,
      xpayProductId: p.xpayProductId,
      xpayPropStatus: p.xpayPropStatus,
      xpaySyncStep: p.xpaySyncStep,
      xpaySyncError: p.xpaySyncError,
      xpayPublishedAt: p.xpayPublishedAt ? p.xpayPublishedAt.toISOString() : null,
      updatedAt: p.updatedAt ? p.updatedAt.toISOString() : null,
    };
  }

  private vipPlanVo(p: {
    code: string;
    name: string;
    days: number;
    price: { toString(): string };
    bonusBeans: number;
    tag: string | null;
    description: string | null;
    autoRenew: boolean;
    sortOrder: number;
    enabled: boolean;
    xpayProductId: string | null;
    xpayPropStatus: string | null;
    xpaySyncStep: string | null;
    xpaySyncError: string | null;
    xpayPublishedAt: Date | null;
    updatedAt?: Date;
  }) {
    return {
      code: p.code,
      name: p.name,
      days: p.days,
      price: p.price.toString(),
      bonusBeans: p.bonusBeans,
      tag: p.tag,
      description: p.description,
      autoRenew: p.autoRenew,
      sortOrder: p.sortOrder,
      enabled: p.enabled,
      xpayProductId: p.xpayProductId,
      xpayPropStatus: p.xpayPropStatus,
      xpaySyncStep: p.xpaySyncStep,
      xpaySyncError: p.xpaySyncError,
      xpayPublishedAt: p.xpayPublishedAt ? p.xpayPublishedAt.toISOString() : null,
      updatedAt: p.updatedAt ? p.updatedAt.toISOString() : null,
    };
  }

  async getBottlePackages() {
    const list = await this.prisma.bottleRechargePackage.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return list.map((p) => this.bottlePackageVo(p));
  }

  async updateBottlePackage(code: string, dto: UpdateBottlePackageDto, access?: AdminAccessContext) {
    const existing = await this.prisma.bottleRechargePackage.findUnique({ where: { code } });
    if (!existing) throw new BizException(50014, '充值套餐不存在或已下架', HttpStatus.NOT_FOUND);
    this.assertYuanPrice(dto.price, '充值套餐价格');
    const name = dto.name !== undefined ? dto.name.trim() : undefined;
    if (name !== undefined && !name) {
      throw new BizException(60004, '套餐名称不能为空', HttpStatus.BAD_REQUEST);
    }
    const saved = await this.prisma.bottleRechargePackage.update({
      where: { code },
      data: {
        price: dto.price,
        ...(name !== undefined ? { name } : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.beans !== undefined ? { beans: dto.beans } : {}),
        ...(dto.tempBeans !== undefined ? { tempBeans: dto.tempBeans } : {}),
        ...(dto.flyCards !== undefined ? { flyCards: dto.flyCards } : {}),
        ...(dto.vipDays !== undefined ? { vipDays: dto.vipDays } : {}),
        ...(dto.bonusBeans !== undefined ? { bonusBeans: dto.bonusBeans } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
    const priceChanged =
      Math.round(Number(existing.price.toString()) * 100) !== Math.round(dto.price * 100);
    // 价格变更或尚未同步成功时触发道具上传+发布；不阻塞管理端响应，失败由同步服务落状态
    if (
      this.xpayPropSync &&
      (priceChanged
        || saved.xpayPropStatus === null
        || saved.xpayPropStatus === 'FAILED'
        || !saved.xpayProductId)
    ) {
      void this.xpayPropSync.beginSyncBottlePackage(saved).catch(() => {});
    }
    await this.auditIfAccess(access, 'bottle_package.update', 'bottle_package', code, {
      price: dto.price,
      ...(name !== undefined ? { name } : {}),
      ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      ...(dto.beans !== undefined ? { beans: dto.beans } : {}),
      ...(dto.tempBeans !== undefined ? { tempBeans: dto.tempBeans } : {}),
      ...(dto.flyCards !== undefined ? { flyCards: dto.flyCards } : {}),
      ...(dto.vipDays !== undefined ? { vipDays: dto.vipDays } : {}),
      ...(dto.bonusBeans !== undefined ? { bonusBeans: dto.bonusBeans } : {}),
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
    });
    return this.bottlePackageVo(saved);
  }

  async getVipPlans() {
    const list = await this.prisma.vipPlan.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return list.map((p) => this.vipPlanVo(p));
  }

  async updateVipPlan(code: string, dto: UpdateVipPlanDto, access?: AdminAccessContext) {
    const existing = await this.prisma.vipPlan.findUnique({ where: { code } });
    if (!existing) {
      throw new BizException(MEMBER_ERROR_CODES.PLAN_NOT_FOUND, '会员档位不存在或已下架', HttpStatus.NOT_FOUND);
    }
    this.assertYuanPrice(dto.price, '会员档位价格');
    const name = dto.name !== undefined ? dto.name.trim() : undefined;
    if (name !== undefined && !name) {
      throw new BizException(60004, '会员档位名称不能为空', HttpStatus.BAD_REQUEST);
    }
    const saved = await this.prisma.vipPlan.update({
      where: { code },
      data: {
        price: dto.price,
        ...(name !== undefined ? { name } : {}),
        ...(dto.days !== undefined ? { days: dto.days } : {}),
        ...(dto.bonusBeans !== undefined ? { bonusBeans: dto.bonusBeans } : {}),
        ...(dto.tag !== undefined ? { tag: dto.tag.trim() || null } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
        ...(dto.autoRenew !== undefined ? { autoRenew: dto.autoRenew } : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
    const priceChanged =
      Math.round(Number(existing.price.toString()) * 100) !== Math.round(dto.price * 100);
    // 价格变更或尚未同步成功时触发道具上传+发布；不阻塞管理端响应，失败由同步服务落状态
    if (
      this.xpayPropSync &&
      (priceChanged
        || saved.xpayPropStatus === null
        || saved.xpayPropStatus === 'FAILED'
        || !saved.xpayProductId)
    ) {
      void this.xpayPropSync.beginSyncVipPlan(saved).catch(() => {});
    }
    await this.auditIfAccess(access, 'vip_plan.update', 'vip_plan', code, {
      price: dto.price,
      ...(name !== undefined ? { name } : {}),
      ...(dto.days !== undefined ? { days: dto.days } : {}),
      ...(dto.bonusBeans !== undefined ? { bonusBeans: dto.bonusBeans } : {}),
      ...(dto.tag !== undefined ? { tag: dto.tag.trim() || null } : {}),
      ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
      ...(dto.autoRenew !== undefined ? { autoRenew: dto.autoRenew } : {}),
      ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
    });
    return this.vipPlanVo(saved);
  }

  // ===== P0-32 帖子赞赏档位（列表 + 改价 + 启停）=====
  // V3 实付非虚拟道具：改价/启停即时生效、只影响新订单，无 xpay 同步链路。
  async getRewardPlans() {
    const list = await this.prisma.rewardPlan.findMany({ orderBy: { price: 'asc' } });
    return list.map((p) => ({
      code: p.code,
      name: p.name,
      price: p.price.toString(),
      enabled: p.enabled,
    }));
  }

  async updateRewardPlan(code: string, dto: UpdateRewardPlanDto, access?: AdminAccessContext) {
    const plan = await this.prisma.rewardPlan.findUnique({ where: { code } });
    if (!plan) throw new BizException(50009, '赞赏档位不存在', HttpStatus.NOT_FOUND);
    if (dto.price === undefined && dto.enabled === undefined) {
      throw new BizException(60004, '至少修改价格或启停状态', HttpStatus.BAD_REQUEST);
    }
    // 拒绝非正数价格（与 updateBoostPlanPrice 对齐）
    if (dto.price !== undefined && dto.price <= 0) throw new BizException(60004, '赞赏价必须大于 0');
    const saved = await this.prisma.rewardPlan.update({
      where: { code },
      data: {
        ...(dto.price !== undefined ? { price: dto.price } : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      },
    });
    await this.auditIfAccess(access, 'reward_plan.update', 'reward_plan', code, {
      ...(dto.price !== undefined ? { price: dto.price } : {}),
      ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
    });
    return { code: saved.code, price: saved.price.toString(), enabled: saved.enabled };
  }

  async banUser(
    id: string,
    scope: ModerationScope | undefined,
    communityId: string | undefined,
    reason: string | undefined,
    reviewerId: string,
    access: AdminAccessContext,
  ) {
    const resolvedScope = await this.accessService.assertModerationContext(
      access,
      scope,
      communityId,
      (scope ?? 'COMMUNITY') === 'COMMUNITY',
    );
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true, openid: true } });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    const targetAdmin = await this.prisma.adminUser.findUnique({
      where: { openid: user.openid },
      include: { adminType: { select: { isPlatform: true } } },
    });
    if (resolvedScope === 'COMMUNITY' && !access.isPlatform && targetAdmin?.adminType.isPlatform) {
      throw new BizException(10003, '圈子管理员不能封禁平台管理员', HttpStatus.FORBIDDEN);
    }
    if (resolvedScope === 'PLATFORM') {
      await this.prisma.user.update({
        where: { id },
        data: { deletedAt: new Date(), banAuthority: ModerationAuthority.PLATFORM },
      });
      void this.notification
        .create({
          userId: id,
          type: NotificationType.USER_BANNED,
          title: '账号 · 已封禁',
          content: reason?.trim() ? `你的账号因违反社区规范被封禁：${reason.trim()}` : '你的账号因违反社区规范被封禁；如需申诉请联系客服',
          targetType: 'user',
          targetId: id,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify ban failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    } else {
      const requestedAuthority = access.isPlatform
        ? ModerationAuthority.PLATFORM
        : ModerationAuthority.COMMUNITY;
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRawUnsafe<Array<{ id: string }>>(
          `SELECT "id"
           FROM "users"
           WHERE "id" = $1
           FOR UPDATE`,
          id,
        );
        const existing = await tx.communityUserBan.findUnique({
          where: { communityId_userId: { communityId: communityId!, userId: id } },
        });
        if (!existing) {
          await tx.communityUserBan.create({
            data: {
              communityId: communityId!,
              userId: id,
              authority: requestedAuthority,
              reason: reason?.trim() || null,
              bannedBy: reviewerId,
            },
          });
          return;
        }
        const result = await tx.communityUserBan.updateMany({
          where: {
            id: existing.id,
            ...(requestedAuthority === ModerationAuthority.COMMUNITY
              ? { OR: [{ active: false }, { authority: ModerationAuthority.COMMUNITY }] }
              : {}),
          },
          data: {
            active: true,
            authority: requestedAuthority,
            reason: reason?.trim() || null,
            bannedBy: reviewerId,
            bannedAt: new Date(),
            liftedBy: null,
            liftedAt: null,
          },
        });
        if (result.count !== 1) {
          throw new BizException(10003, '平台封禁不可被圈子管理员覆盖', HttpStatus.FORBIDDEN);
        }
      });
    }
    await this.auditIfAccess(access, 'user.ban', 'user', id, {
      scope: resolvedScope,
      communityId: resolvedScope === 'COMMUNITY' ? (communityId ?? null) : null,
      reason: reason?.trim() || null,
    });
    return { id, scope: resolvedScope, communityId: resolvedScope === 'COMMUNITY' ? communityId : null, banned: true };
  }

  async unbanUser(
    id: string,
    scope: ModerationScope | undefined,
    communityId: string | undefined,
    reviewerId: string,
    access: AdminAccessContext,
  ) {
    const resolvedScope = await this.accessService.assertModerationContext(
      access,
      scope,
      communityId,
      (scope ?? 'COMMUNITY') === 'COMMUNITY',
    );
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    if (resolvedScope === 'PLATFORM') {
      await this.prisma.user.update({ where: { id }, data: { deletedAt: null, banAuthority: null } });
    } else {
      const ban = await this.prisma.communityUserBan.findUnique({
        where: { communityId_userId: { communityId: communityId!, userId: id } },
      });
      if (ban?.authority === ModerationAuthority.PLATFORM && !access.isPlatform) {
        throw new BizException(10003, '圈子管理员不能解除平台封禁', HttpStatus.FORBIDDEN);
      }
      if (ban?.active) {
        const result = await this.prisma.communityUserBan.updateMany({
          where: {
            id: ban.id,
            active: true,
            ...(!access.isPlatform ? { authority: ModerationAuthority.COMMUNITY } : {}),
          },
          data: { active: false, liftedBy: reviewerId, liftedAt: new Date() },
        });
        if (result.count !== 1) {
          throw new BizException(
            access.isPlatform ? 40004 : 10003,
            access.isPlatform ? '封禁状态已变更，请刷新后重试' : '圈子管理员不能解除平台封禁',
            access.isPlatform ? HttpStatus.CONFLICT : HttpStatus.FORBIDDEN,
          );
        }
      }
    }
    await this.auditIfAccess(access, 'user.unban', 'user', id, {
      scope: resolvedScope,
      communityId: resolvedScope === 'COMMUNITY' ? (communityId ?? null) : null,
    });
    return { id, scope: resolvedScope, communityId: resolvedScope === 'COMMUNITY' ? communityId : null, banned: false };
  }

  // P1-12 禁言（参数 days；0 或 undefined = 解除；1-365 天）
  async muteUser(id: string, days?: number, access?: AdminAccessContext) {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new BizException(10001, '用户不存在', HttpStatus.NOT_FOUND);
    let mutedUntil: Date | null = null;
    if (days !== undefined && days !== 0) {
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        throw new BizException(10003, '禁言天数无效（1-365）', HttpStatus.BAD_REQUEST);
      }
      mutedUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    }
    await this.prisma.user.update({ where: { id }, data: { mutedUntil } });
    void this.notification
      .create({
        userId: id,
        type: NotificationType.USER_MUTED,
        title: '账号 · 已禁言',
        content: mutedUntil
          ? `你将被禁言至 ${mutedUntil.toISOString().slice(0, 10)}`
          : '禁言已解除',
        targetType: 'user',
        targetId: id,
      })
      .catch((e: unknown) =>
        this.logger.warn(`notify mute failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    await this.auditIfAccess(access, days ? 'user.mute' : 'user.unmute', 'user', id, {
      days: days ?? 0,
      mutedUntil: mutedUntil?.toISOString() ?? null,
    });
    return { id, mutedUntil };
  }

  // ===== P1-13 树洞标签库管理 =====
  async listAnonTags(category?: string) {
    return this.prisma.anonTag.findMany({
      where: category ? { category } : undefined,
      orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createAnonTag(
    dto: { name: string; category: string; sortOrder?: number; active?: boolean },
    access?: AdminAccessContext,
  ) {
    const validCats = ['personality', 'interest', 'mood'];
    if (!validCats.includes(dto.category)) {
      throw new BizException(30004, '标签分类不合法（personality/interest/mood）');
    }
    const name = dto.name?.trim() ?? '';
    if (!name || name.length > 12) {
      throw new BizException(30004, '标签名长度需在 1-12 字符之间');
    }
    try {
      const created = await this.prisma.anonTag.create({
        data: {
          name,
          category: dto.category,
          sortOrder: dto.sortOrder ?? 0,
          active: dto.active ?? true,
        },
      });
      await this.auditIfAccess(access, 'anon_tag.create', 'anon_tag', created.id, {
        name,
        category: dto.category,
      });
      return created;
    } catch (e: unknown) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(30005, '标签已存在');
      }
      throw e;
    }
  }

  async updateAnonTag(
    id: string,
    dto: { name?: string; sortOrder?: number; active?: boolean },
    access?: AdminAccessContext,
  ) {
    const existing = await this.prisma.anonTag.findUnique({ where: { id } });
    if (!existing) throw new BizException(30006, '标签不存在', HttpStatus.NOT_FOUND);
    let name = dto.name;
    if (name !== undefined) {
      name = name.trim();
      if (!name || name.length > 12) {
        throw new BizException(30004, '标签名长度需在 1-12 字符之间');
      }
    }
    try {
      const updated = await this.prisma.anonTag.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });
      await this.auditIfAccess(access, 'anon_tag.update', 'anon_tag', id, {
        fields: Object.keys(dto),
      });
      return updated;
    } catch (e: unknown) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(30005, '标签名冲突');
      }
      throw e;
    }
  }

  async deleteAnonTag(id: string, access?: AdminAccessContext) {
    const existing = await this.prisma.anonTag.findUnique({ where: { id } });
    if (!existing) throw new BizException(30006, '标签不存在', HttpStatus.NOT_FOUND);
    // 软删：置 active=false（复用 active 字段，零 schema 改动）
    // 树洞前端 listTags 只返 active=true，停用后自动从用户画像消失；
    // AnonymousProfile 中的历史标签字符串保留但不再被认为是有效标签，新发内容不能再选
    await this.prisma.anonTag.update({ where: { id }, data: { active: false } });
    await this.auditIfAccess(access, 'anon_tag.delete', 'anon_tag', id);
    return { id, deleted: true };
  }

  // ===== P21-04 热搜词商业标记管理（前端热搜胶囊小圆点） =====
  async listHotSearches(keyword?: string) {
    const kw = keyword?.trim();
    const rows = await this.prisma.hotSearch.findMany({
      where: kw ? { keyword: { contains: kw, mode: 'insensitive' } } : undefined,
      orderBy: [{ count: 'desc' }, { updatedAt: 'desc' }],
      take: 100,
    });
    return rows.map((r) => ({
      id: r.id,
      keyword: r.keyword,
      count: r.count,
      isBusiness: r.isBusiness,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async updateHotSearchBusiness(
    id: string,
    isBusiness: boolean,
    access?: AdminAccessContext,
  ) {
    const existing = await this.prisma.hotSearch.findUnique({ where: { id } });
    if (!existing) throw new BizException(40001, '热搜词不存在', HttpStatus.NOT_FOUND);
    const updated = await this.prisma.hotSearch.update({
      where: { id },
      data: { isBusiness },
    });
    await this.auditIfAccess(access, 'hot_search.update_business', 'hot_search', id, { isBusiness });
    return {
      id: updated.id,
      keyword: updated.keyword,
      count: updated.count,
      isBusiness: updated.isBusiness,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  // ===== P2-03 活动专题管理 =====
  async listActivityTopicsAll() {
    return this.prisma.activityTopic.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
  }
  async createActivityTopic(
    dto: { title: string; coverUrl?: string; description?: string; status?: string; sortOrder?: number },
    access?: AdminAccessContext,
  ) {
    const created = await this.prisma.activityTopic.create({
      data: {
        title: dto.title,
        coverUrl: dto.coverUrl ?? null,
        description: dto.description ?? null,
        status: dto.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.auditIfAccess(access, 'activity_topic.create', 'activity_topic', created.id, {
      title: created.title,
    });
    return created;
  }
  async updateActivityTopic(
    id: string,
    dto: Partial<{ title: string; coverUrl: string | null; description: string | null; status: string; sortOrder: number }>,
    access?: AdminAccessContext,
  ) {
    const existing = await this.prisma.activityTopic.findUnique({ where: { id } });
    if (!existing) throw new BizException(20001, '活动专题不存在', HttpStatus.NOT_FOUND);
    const data: Prisma.ActivityTopicUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.coverUrl !== undefined) data.coverUrl = dto.coverUrl;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.status !== undefined) data.status = dto.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT';
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    const updated = await this.prisma.activityTopic.update({ where: { id }, data });
    await this.auditIfAccess(access, 'activity_topic.update', 'activity_topic', id, {
      fields: Object.keys(dto),
    });
    return updated;
  }
  async deleteActivityTopic(id: string, access?: AdminAccessContext) {
    const existing = await this.prisma.activityTopic.findUnique({ where: { id } });
    if (!existing) throw new BizException(20001, '活动专题不存在', HttpStatus.NOT_FOUND);
    await this.prisma.activityTopic.delete({ where: { id } }); // 级联删关联
    await this.auditIfAccess(access, 'activity_topic.delete', 'activity_topic', id);
    return { id, deleted: true };
  }
  // 活动专题加帖
  async addTopicPost(id: string, postId: string, sortOrder = 0, access?: AdminAccessContext) {
    const topic = await this.prisma.activityTopic.findUnique({ where: { id } });
    if (!topic) throw new BizException(20001, '活动专题不存在', HttpStatus.NOT_FOUND);
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    try {
      const created = await this.prisma.activityTopicPost.create({
        data: { topicId: id, postId, sortOrder },
      });
      await this.auditIfAccess(access, 'activity_topic.add_post', 'activity_topic', id, { postId });
      return created;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(20002, '该帖子已在专题中', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }
  async removeTopicPost(id: string, postId: string, access?: AdminAccessContext) {
    await this.prisma.activityTopicPost.deleteMany({ where: { topicId: id, postId } });
    await this.auditIfAccess(access, 'activity_topic.remove_post', 'activity_topic', id, { postId });
    return { topicId: id, postId, removed: true };
  }

  // P25 管理端关联帖子列表（不依赖前台只读：包含草稿/私密/各审核状态；分页 + 关键词搜索内容/帖子 ID）
  private static readonly ADMIN_LINKED_POST_SELECT = {
    id: true,
    content: true,
    status: true,
    visibility: true,
    pinned: true,
    featured: true,
    deletedAt: true,
    createdAt: true,
    author: { select: { nickname: true } },
    community: { select: { name: true } },
  } satisfies Prisma.PostSelect;

  private toAdminLinkedPostVo(
    p: Prisma.PostGetPayload<{ select: typeof AdminService.ADMIN_LINKED_POST_SELECT }>,
    sortOrder?: number,
  ) {
    return {
      id: p.id,
      content: p.content,
      authorNickname: p.author?.nickname ?? '',
      communityName: p.community?.name ?? '',
      status: p.status,
      visibility: p.visibility,
      pinned: p.pinned,
      featured: p.featured,
      deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
      ...(sortOrder !== undefined ? { sortOrder } : {}),
    };
  }

  private linkedPostKeywordWhere(keyword?: string): Prisma.PostWhereInput | null {
    const kw = keyword?.trim();
    if (!kw) return null;
    return {
      OR: [
        { content: { contains: kw, mode: 'insensitive' } },
        { id: kw },
      ],
    };
  }

  async listActivityTopicPostsAdmin(
    id: string,
    query: { page?: number; pageSize?: number; keyword?: string } = {},
  ) {
    const topic = await this.prisma.activityTopic.findUnique({ where: { id } });
    if (!topic) throw new BizException(20001, '活动专题不存在', HttpStatus.NOT_FOUND);
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const postWhere = this.linkedPostKeywordWhere(query.keyword);
    const where: Prisma.ActivityTopicPostWhereInput = {
      topicId: id,
      ...(postWhere ? { post: postWhere } : {}),
    };
    const [links, total] = await Promise.all([
      this.prisma.activityTopicPost.findMany({
        where,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { post: { select: AdminService.ADMIN_LINKED_POST_SELECT } },
      }),
      this.prisma.activityTopicPost.count({ where }),
    ]);
    return {
      topic: {
        id: topic.id,
        title: topic.title,
        coverUrl: topic.coverUrl,
        description: topic.description,
        status: topic.status,
        sortOrder: topic.sortOrder,
        createdAt: topic.createdAt.toISOString(),
        updatedAt: topic.updatedAt.toISOString(),
      },
      posts: {
        list: links
          .filter((l) => l.post)
          .map((l) => this.toAdminLinkedPostVo(l.post, l.sortOrder)),
        total,
        page,
        pageSize,
      },
    };
  }

  async listTopicPostsAdmin(
    id: string,
    query: { page?: number; pageSize?: number; keyword?: string } = {},
  ) {
    const topic = await this.prisma.topic.findUnique({ where: { id } });
    if (!topic) throw new BizException(20001, '话题不存在', HttpStatus.NOT_FOUND);
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const postWhere = this.linkedPostKeywordWhere(query.keyword);
    const where: Prisma.PostWhereInput = {
      topicId: id,
      ...(postWhere ?? {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.post.findMany({
        where,
        orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: AdminService.ADMIN_LINKED_POST_SELECT,
      }),
      this.prisma.post.count({ where }),
    ]);
    return {
      topic: {
        id: topic.id,
        name: topic.name,
        description: topic.description,
        coverUrl: topic.coverUrl,
        status: topic.status,
        sortOrder: topic.sortOrder,
        postCount: total,
        createdAt: topic.createdAt.toISOString(),
      },
      posts: {
        list: rows.map((p) => this.toAdminLinkedPostVo(p)),
        total,
        page,
        pageSize,
      },
    };
  }

  // ===== P2-04 话题管理 =====
  async listTopicsAll() {
    return this.prisma.topic.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
  }
  async createTopic(
    dto: { name: string; description?: string; coverUrl?: string; status?: string; sortOrder?: number },
    access?: AdminAccessContext,
  ) {
    try {
      const created = await this.prisma.topic.create({
        data: {
          name: dto.name,
          description: dto.description ?? null,
          coverUrl: dto.coverUrl ?? null,
          status: dto.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
          sortOrder: dto.sortOrder ?? 0,
        },
      });
      await this.auditIfAccess(access, 'topic.create', 'topic', created.id, { name: created.name });
      return created;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(20002, '话题名已存在', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }
  async updateTopic(
    id: string,
    dto: Partial<{ name: string; description: string | null; coverUrl: string | null; status: string; sortOrder: number }>,
    access?: AdminAccessContext,
  ) {
    const existing = await this.prisma.topic.findUnique({ where: { id } });
    if (!existing) throw new BizException(20001, '话题不存在', HttpStatus.NOT_FOUND);
    const data: Prisma.TopicUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.coverUrl !== undefined) data.coverUrl = dto.coverUrl;
    if (dto.status !== undefined) data.status = dto.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT';
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    try {
      const updated = await this.prisma.topic.update({ where: { id }, data });
      await this.auditIfAccess(access, 'topic.update', 'topic', id, { fields: Object.keys(dto) });
      return updated;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(20002, '话题名已存在', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }
  async deleteTopic(id: string, access?: AdminAccessContext) {
    const existing = await this.prisma.topic.findUnique({ where: { id } });
    if (!existing) throw new BizException(20001, '话题不存在', HttpStatus.NOT_FOUND);
    await this.prisma.topic.delete({ where: { id } }); // posts.topicId ON DELETE SET NULL
    await this.auditIfAccess(access, 'topic.delete', 'topic', id);
    return { id, deleted: true };
  }
  // 帖子归入话题（批量/单个）
  async setPostTopic(postId: string, topicId: string | null, access?: AdminAccessContext) {
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (topicId) {
      const topic = await this.prisma.topic.findUnique({ where: { id: topicId } });
      if (!topic) throw new BizException(20001, '话题不存在', HttpStatus.NOT_FOUND);
    }
    await this.prisma.post.update({ where: { id: postId }, data: { topicId } });
    this.confession.invalidateFeedCache();
    await this.auditIfAccess(access, 'topic.set_post', 'post', postId, { topicId });
    return { postId, topicId };
  }

  // ===== P2-30 管理员自助管理（AdminUser CRUD）=====
  // 自检：当前 admin 的 openid === 被删 AdminUser.openid 即"删自己" → 40004
  // 删除时同步删 UserRole.ADMIN，避免"AdminUser 没了但 UserRole.ADMIN 还在"的不一致

  // 列管理员（关联查 User 拿头像昵称；keyword 对展示昵称/username/openid 统一模糊筛选；
  // isSelf 给前端 disable「删除自己」按钮用）
  async listAdmins(keyword?: string, currentOpenid?: string) {
    const kw = keyword?.trim();
    const admins = await this.prisma.adminUser.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        adminType: {
          select: {
            id: true,
            name: true,
            code: true,
            active: true,
            isPlatform: true,
          },
        },
        communityScopes: {
          include: { community: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    // 风险3 相关：admin openid 可能为 null（未绑微信的占位 admin），反查时统一 filter
    const openids = admins.map((a) => a.openid).filter((v): v is string => !!v);
    const users = openids.length
      ? await this.prisma.user.findMany({
          where: { openid: { in: openids } },
          select: { id: true, nickname: true, avatarUrl: true, openid: true },
        })
      : [];
    const userByOpenid = new Map(users.map((u) => [u.openid, u]));
    const rows = admins.map((a) => {
      const u = a.openid ? userByOpenid.get(a.openid) : undefined;
      return {
        id: a.id,
        username: a.username,
        openid: a.openid,
        createdAt: a.createdAt.toISOString(),
        adminType: a.adminType,
        allCommunities: a.adminType.isPlatform || a.allCommunities,
        communities: a.communityScopes.map((scope) => scope.community),
        linkedUser: u ? { id: u.id, nickname: u.nickname, avatarUrl: u.avatarUrl } : null,
        // 前端"自己"判断用：openid 字符串比对。后端权威，前端不再需单独查
        isSelf: !!currentOpenid && !!a.openid && a.openid === currentOpenid,
      };
    });
    if (!kw) return rows;

    const normalizedKw = kw.toLocaleLowerCase();
    return rows.filter((a) =>
      a.username.toLocaleLowerCase().includes(normalizedKw)
      || (a.openid ?? '').toLocaleLowerCase().includes(normalizedKw)
      || (a.linkedUser?.nickname ?? '').toLocaleLowerCase().includes(normalizedKw),
    );
  }

  // 添加管理员：类型和圈子范围均显式指定，禁止旧客户端默认创建平台管理员。
  async createAdmin(dto: CreateAdminDto, access: AdminAccessContext) {
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!user) throw new BizException(40001, '用户不存在', HttpStatus.NOT_FOUND);
    if (!user.openid) throw new BizException(40002, '该用户未绑定微信，无法设为管理员', HttpStatus.BAD_REQUEST);
    const existing = await this.prisma.adminUser.findUnique({ where: { openid: user.openid } });
    if (existing) {
      throw new BizException(40013, '该用户已是管理员，请使用编辑功能调整权限', HttpStatus.CONFLICT);
    }
    const assignment = await this.validateAdminAssignment(
      dto.adminTypeId,
      dto.allCommunities,
      dto.communityIds,
    );
    const admin = await this.prisma.$transaction(async (tx) => {
        const row = await tx.adminUser.create({
          data: {
            openid: user.openid,
            username: `admin_${user.id}`,
            adminTypeId: assignment.adminType.id,
            allCommunities: assignment.allCommunities,
          },
        });
        if (!assignment.allCommunities && assignment.communityIds.length) {
          await tx.adminCommunityScope.createMany({
            data: assignment.communityIds.map((communityId) => ({
              adminUserId: row.id,
              communityId,
            })),
          });
        }
        await tx.userRole.upsert({
          where: { userId_role: { userId: user.id, role: Role.ADMIN } },
          create: { userId: user.id, role: Role.ADMIN },
          update: {},
        });
        return row;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
      .catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const targets = Array.isArray(error.meta?.target)
            ? error.meta.target.map(String)
            : [];
          if (targets.includes('openid')) {
            throw new BizException(40013, '该用户已是管理员，请使用编辑功能调整权限', HttpStatus.CONFLICT);
          }
          throw new BizException(40014, '管理员账号标识冲突，请重试', HttpStatus.CONFLICT);
        }
        throw error;
      });
    await this.accessService.audit(access, 'admin.create', 'admin_user', admin.id, {
      adminTypeId: assignment.adminType.id,
      allCommunities: assignment.allCommunities,
      communityIds: assignment.communityIds,
    });
    this.logger.log(`createAdmin: user=${user.id} openid=${user.openid}`);
    return {
      id: admin.id,
      username: admin.username,
      openid: admin.openid,
      createdAt: admin.createdAt.toISOString(),
      adminType: assignment.adminType,
      allCommunities: assignment.allCommunities,
      communities: assignment.communities,
      linkedUser: { id: user.id, nickname: user.nickname, avatarUrl: user.avatarUrl },
    };
  }

  async updateAdmin(id: string, dto: UpdateAdminAssignmentDto, access: AdminAccessContext) {
    const existing = await this.prisma.adminUser.findUnique({
      where: { id },
      include: { adminType: { select: { isPlatform: true } } },
    });
    if (!existing) throw new BizException(40003, '管理员不存在', HttpStatus.NOT_FOUND);
    const assignment = await this.validateAdminAssignment(
      dto.adminTypeId,
      dto.allCommunities,
      dto.communityIds,
    );
    if (existing.adminType.isPlatform && !assignment.adminType.isPlatform && id === access.adminId) {
      throw new BizException(40004, '不能降低自己的平台管理员权限', HttpStatus.FORBIDDEN);
    }
    await this.prisma.$transaction(async (tx) => {
      if (existing.adminType.isPlatform && !assignment.adminType.isPlatform) {
        const platformCount = await tx.adminUser.count({
          where: { adminType: { isPlatform: true, active: true, deletedAt: null } },
        });
        if (platformCount <= 1) {
          throw new BizException(40005, '至少保留 1 个平台管理员', HttpStatus.FORBIDDEN);
        }
      }
      await tx.adminUser.update({
        where: { id },
        data: {
          adminTypeId: assignment.adminType.id,
          allCommunities: assignment.allCommunities,
        },
      });
      await tx.adminCommunityScope.deleteMany({ where: { adminUserId: id } });
      if (!assignment.allCommunities && assignment.communityIds.length) {
        await tx.adminCommunityScope.createMany({
          data: assignment.communityIds.map((communityId) => ({
            adminUserId: id,
            communityId,
          })),
        });
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await this.accessService.audit(access, 'admin.update', 'admin_user', id, {
      adminTypeId: assignment.adminType.id,
      allCommunities: assignment.allCommunities,
      communityIds: assignment.communityIds,
    });
    return { id, updated: true };
  }

  // 删除管理员：currentOpenid 用 JWT payload.openid（user.id 不在 AdminUser 上）
  async deleteAdmin(id: string, currentOpenid: string, access: AdminAccessContext) {
    const admin = await this.prisma.adminUser.findUnique({
      where: { id },
      include: { adminType: { select: { isPlatform: true } } },
    });
    if (!admin) throw new BizException(40003, '管理员不存在', HttpStatus.NOT_FOUND);
    // 风险1：openid 字符串比对，避免多查一次 User
    if (admin.openid && admin.openid === currentOpenid) {
      throw new BizException(40004, '不能删除自己', HttpStatus.FORBIDDEN);
    }
    await this.prisma.$transaction(async (tx) => {
      if (admin.adminType.isPlatform) {
        const platformCount = await tx.adminUser.count({
          where: { adminType: { isPlatform: true, active: true, deletedAt: null } },
        });
        if (platformCount <= 1) {
          throw new BizException(40005, '至少保留 1 个平台管理员', HttpStatus.FORBIDDEN);
        }
      }
      await tx.adminUser.delete({ where: { id } });
      if (admin.openid) {
        const u = await tx.user.findUnique({ where: { openid: admin.openid }, select: { id: true } });
        if (u) await tx.userRole.deleteMany({ where: { userId: u.id, role: Role.ADMIN } });
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await this.accessService.audit(access, 'admin.delete', 'admin_user', id);
    this.logger.log(`deleteAdmin: id=${id} by openid=${currentOpenid}`);
    return { id, deleted: true };
  }

  private async validateAdminAssignment(
    adminTypeId: string,
    allCommunities: boolean,
    communityIds: string[],
  ) {
    const adminType = await this.prisma.adminType.findFirst({
      where: { id: adminTypeId, active: true, deletedAt: null },
      select: { id: true, name: true, code: true, active: true, isPlatform: true },
    });
    if (!adminType) {
      throw new BizException(40007, '管理员类型不存在或已停用', HttpStatus.BAD_REQUEST);
    }
    const normalizedIds = [...new Set(communityIds.filter(Boolean))];
    const effectiveAll = adminType.isPlatform || allCommunities;
    const communities = effectiveAll || !normalizedIds.length
      ? []
      : await this.prisma.community.findMany({
          where: { id: { in: normalizedIds }, deletedAt: null },
          select: { id: true, name: true },
        });
    if (!effectiveAll && !normalizedIds.length) {
      throw new BizException(40008, '请至少选择一个可管理圈子', HttpStatus.BAD_REQUEST);
    }
    if (!effectiveAll && communities.length !== normalizedIds.length) {
      throw new BizException(40008, '包含不存在的圈子', HttpStatus.BAD_REQUEST);
    }
    return {
      adminType,
      allCommunities: effectiveAll,
      communityIds: effectiveAll ? [] : normalizedIds,
      communities,
    };
  }

  listPermissions() {
    return ADMIN_PERMISSION_CATALOG.filter((item) =>
      item.code !== 'admin.manage' && item.code !== 'admin_type.manage');
  }

  async listAdminTypes() {
    const list = await this.prisma.adminType.findMany({
      where: { deletedAt: null },
      orderBy: [{ systemProtected: 'desc' }, { createdAt: 'asc' }],
      include: {
        permissions: {
          include: { permission: { select: { code: true } } },
        },
        _count: { select: { admins: true } },
      },
    });
    return list.map((item) => ({
      id: item.id,
      name: item.name,
      code: item.code,
      description: item.description,
      active: item.active,
      isPlatform: item.isPlatform,
      systemProtected: item.systemProtected,
      permissionCodes: item.isPlatform
        ? ADMIN_PERMISSION_CATALOG.map((permission) => permission.code)
        : item.permissions.map((permission) => permission.permission.code),
      adminCount: item._count.admins,
      createdAt: item.createdAt.toISOString(),
    }));
  }

  async createAdminType(dto: CreateAdminTypeDto, access: AdminAccessContext) {
    const duplicate = await this.prisma.adminType.findFirst({
      where: {
        deletedAt: null,
        OR: [{ name: dto.name.trim() }, { code: dto.code.trim() }],
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new BizException(40014, '管理员类型名称或编码已存在', HttpStatus.CONFLICT);
    }
    const permissionCodes = normalizeAdminPermissionCodes(dto.permissionCodes);
    const permissionIds = await this.resolvePermissionIds(permissionCodes);
    const created = await this.prisma.adminType.create({
      data: {
        name: dto.name.trim(),
        code: dto.code.trim(),
        description: dto.description?.trim() || null,
        permissions: {
          create: permissionIds.map((permissionId) => ({ permissionId })),
        },
      },
    });
    await this.accessService.audit(access, 'admin_type.create', 'admin_type', created.id, {
      permissionCodes,
    });
    return created;
  }

  async updateAdminType(id: string, dto: UpdateAdminTypeDto, access: AdminAccessContext) {
    const existing = await this.prisma.adminType.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new BizException(40009, '管理员类型不存在', HttpStatus.NOT_FOUND);
    if (existing.isPlatform && (dto.active === false || dto.permissionCodes !== undefined)) {
      throw new BizException(40010, '平台管理员类型不能停用或修改权限', HttpStatus.FORBIDDEN);
    }
    if (dto.active === false && existing.systemProtected) {
      throw new BizException(40010, '系统预设管理员类型不能停用', HttpStatus.FORBIDDEN);
    }
    if (dto.name !== undefined) {
      const duplicate = await this.prisma.adminType.findFirst({
        where: {
          id: { not: id },
          deletedAt: null,
          name: dto.name.trim(),
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new BizException(40014, '管理员类型名称已存在', HttpStatus.CONFLICT);
      }
    }
    const permissionCodes = dto.permissionCodes === undefined
      ? null
      : normalizeAdminPermissionCodes(dto.permissionCodes);
    const permissionIds = permissionCodes === null
      ? null
      : await this.resolvePermissionIds(permissionCodes);
    await this.prisma.$transaction(async (tx) => {
      await tx.adminType.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });
      if (permissionIds) {
        await tx.adminTypePermission.deleteMany({ where: { adminTypeId: id } });
        if (permissionIds.length) {
          await tx.adminTypePermission.createMany({
            data: permissionIds.map((permissionId) => ({ adminTypeId: id, permissionId })),
          });
        }
      }
    });
    await this.accessService.audit(access, 'admin_type.update', 'admin_type', id, {
      ...dto,
      ...(permissionCodes === null ? {} : { permissionCodes }),
    });
    return { id, updated: true };
  }

  async deleteAdminType(id: string, access: AdminAccessContext) {
    const existing = await this.prisma.adminType.findFirst({
      where: { id, deletedAt: null },
      include: { _count: { select: { admins: true } } },
    });
    if (!existing) throw new BizException(40009, '管理员类型不存在', HttpStatus.NOT_FOUND);
    if (existing.systemProtected || existing.isPlatform) {
      throw new BizException(40010, '系统预设管理员类型不能删除', HttpStatus.FORBIDDEN);
    }
    if (existing._count.admins > 0) {
      throw new BizException(40011, '该类型仍有关联管理员，不能删除', HttpStatus.CONFLICT);
    }
    await this.prisma.adminType.delete({ where: { id } });
    await this.accessService.audit(access, 'admin_type.delete', 'admin_type', id);
    return { id, deleted: true };
  }

  private async resolvePermissionIds(permissionCodes: string[]) {
    const normalizedCodes = normalizeAdminPermissionCodes(permissionCodes);
    if (normalizedCodes.includes('admin.manage') || normalizedCodes.includes('admin_type.manage')) {
      throw new BizException(40012, '管理员账号与类型管理仅属于平台管理员', HttpStatus.BAD_REQUEST);
    }
    const permissions = await this.prisma.adminPermission.findMany({
      where: { code: { in: normalizedCodes } },
      select: { id: true, code: true },
    });
    if (permissions.length !== normalizedCodes.length) {
      throw new BizException(40012, '包含不存在的权限项', HttpStatus.BAD_REQUEST);
    }
    return permissions.map((permission) => permission.id);
  }

  async listAuditLogs(
    access: AdminAccessContext,
    options:
      | number
      | {
          limit?: number;
          cursor?: string;
          action?: string;
          targetType?: string;
          actorAdminId?: string;
          keyword?: string;
        } = {},
  ) {
    const opts = typeof options === 'number' ? { limit: options } : options;
    const limit = Math.min(100, Math.max(1, Number(opts.limit) || 50));
    const and: Prisma.AdminAuditLogWhereInput[] = [];
    if (!access.isPlatform) {
      and.push({ actorAdminId: access.adminId });
    } else if (opts.actorAdminId?.trim()) {
      and.push({ actorAdminId: opts.actorAdminId.trim() });
    }
    if (opts.action?.trim()) and.push({ action: opts.action.trim() });
    if (opts.targetType?.trim()) and.push({ targetType: opts.targetType.trim() });
    const keyword = opts.keyword?.trim();
    if (keyword) {
      and.push({
        OR: [
          { action: { contains: keyword, mode: 'insensitive' } },
          { targetType: { contains: keyword, mode: 'insensitive' } },
          { targetId: { contains: keyword, mode: 'insensitive' } },
          { actorOpenid: { contains: keyword, mode: 'insensitive' } },
          { actor: { is: { username: { contains: keyword, mode: 'insensitive' } } } },
        ],
      });
    }
    const where: Prisma.AdminAuditLogWhereInput = and.length ? { AND: and } : {};
    const cursor = opts.cursor?.trim();
    const rows = await this.prisma.adminAuditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: { actor: { select: { username: true } } },
    });
    const hasMore = rows.length > limit;
    const list = hasMore ? rows.slice(0, limit) : rows;
    const last = list[list.length - 1];
    return {
      list,
      nextCursor: hasMore && last ? last.id : null,
      hasMore,
    };
  }

  // 搜索候选 User（用于添加弹窗）：keyword 必填（DTO MinLength(1) + service 双保险）
  // 强制最小长度避免无关键词返回全量 50 条；排除已是 admin + 排除封禁
  async searchCandidateUsers(keyword?: string) {
    const kw = keyword?.trim();
    if (!kw) {
      throw new BizException(40006, '请输入关键词搜索候选用户', HttpStatus.BAD_REQUEST);
    }
    // 风险3：admin.openid 可能为 null，in: [null] 在 PG 等价于 IS NULL，会污染结果；显式 filter
    const existingOpenids = (await this.prisma.adminUser.findMany({ select: { openid: true } }))
      .map((a) => a.openid)
      .filter((v): v is string => !!v);
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        nickname: { contains: kw, mode: 'insensitive' },
        ...(existingOpenids.length ? { NOT: { openid: { in: existingOpenids } } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, nickname: true, avatarUrl: true },
    });
    return users;
  }

  // ===== Banner 广告位管理 =====
  // P0-29 跳转类型归一：缺省 PAGE（兼容存量）；非法值 40025。
  // appId 归一（P0-29 返工定稿）：最终类型为 PAGE / H5 时一律 null（appId 对这两类无意义，
  // 残留是脏数据，无论传不传都清空）；MINI_PROGRAM 时 appId 取「本次传入的值，没传则用现值」，
  // 两者都没有 → 40025。
  private normalizeBannerTargetType(raw: unknown): BannerTargetType {
    if (raw === undefined || raw === null || raw === '') return BannerTargetType.PAGE;
    if (raw === 'PAGE' || raw === 'MINI_PROGRAM' || raw === 'H5') return raw;
    throw new BizException(40025, 'Banner 跳转类型非法', HttpStatus.BAD_REQUEST);
  }
  private normalizeBannerAppId(targetType: BannerTargetType, raw: unknown): string | null {
    // PAGE / H5：appId 无意义，落库一律 null（防旧小程序 appId 残留成脏数据）
    if (targetType !== BannerTargetType.MINI_PROGRAM) return null;
    const appId = typeof raw === 'string' ? raw.trim() : '';
    if (!appId) throw new BizException(40025, '小程序跳转必须填写 appId', HttpStatus.BAD_REQUEST);
    return appId;
  }
  // 投放范围归一：communityIds 优先，兼容旧 communityId 单圈字段；去重去空
  private normalizeBannerTargetIds(dto: { communityId?: string; communityIds?: string[] }): string[] {
    const raw = dto.communityIds ?? (dto.communityId ? [dto.communityId] : []);
    return [...new Set(raw.filter((id): id is string => typeof id === 'string' && id.trim() !== ''))];
  }
  // 指定圈子必须全部存在且未删除，且逐个校验管理员圈子范围
  private async assertBannerTargets(access: AdminAccessContext, ids: string[]): Promise<void> {
    for (const id of ids) await this.accessService.assertCommunity(access, id);
    const rows = await this.prisma.community.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true } });
    if (rows.length !== ids.length) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
  }
  async listBanners(communityId: string | undefined, keyword: string | undefined, access: AdminAccessContext) {
    if (communityId) await this.accessService.assertCommunity(access, communityId);
    const scopedCommunityId = this.accessService.communityIdWhere(access);
    return this.prisma.banner.findMany({
      where: {
        // 全圈广告不依赖兜底圈存活；单圈/指定圈广告仍要求归属圈未删除
        OR: [{ allCommunities: true }, { community: { deletedAt: null } }],
        AND: [
          ...(communityId ? [{ communityId }] : scopedCommunityId ? [{ communityId: scopedCommunityId }] : []),
          ...(keyword ? [{ title: { contains: keyword, mode: 'insensitive' as const } }] : []),
        ],
      },
      orderBy: [{ communityId: 'asc' }, { sortOrder: 'asc' }],
      include: {
        community: { select: { name: true } },
        targets: { include: { community: { select: { name: true } } }, orderBy: { createdAt: 'asc' } },
      },
    });
  }
  async createBanner(dto: {
    title: string;
    imageUrl: string;
    linkUrl?: string | null;
    targetType?: string;
    appId?: string | null;
    communityId?: string;
    communityIds?: string[];
    allCommunities?: boolean;
    sortOrder?: number;
  }, access: AdminAccessContext) {
    const allCommunities = dto.allCommunities === true;
    // P0-29 跳转类型与 appId 归一（PAGE/H5 落库 appId 一律 null；MINI_PROGRAM 必须带 appId）
    const targetType = this.normalizeBannerTargetType(dto.targetType);
    const appId = this.normalizeBannerAppId(targetType, dto.appId);
    let targetIds: string[] = [];
    if (allCommunities) {
      // 全圈投放是平台级能力，仅平台管理员可用
      this.accessService.assertPlatform(access);
    } else {
      targetIds = this.normalizeBannerTargetIds(dto);
      if (targetIds.length === 0) {
        throw new BizException(40013, '广告位必须选择所属圈子', HttpStatus.BAD_REQUEST);
      }
      await this.assertBannerTargets(access, targetIds);
    }
    // communityId 兜底归属圈：指定圈子时取第一个目标圈；全圈时取最早创建的圈子
    let communityId = targetIds[0];
    if (!communityId) {
      const firstCommunity = await this.prisma.community.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      if (!firstCommunity) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
      communityId = firstCommunity.id;
    }
    const created = await this.prisma.banner.create({
      data: {
        title: dto.title,
        imageUrl: dto.imageUrl,
        linkUrl: dto.linkUrl ?? null,
        targetType,
        appId,
        communityId,
        allCommunities,
        sortOrder: dto.sortOrder ?? 0,
        status: BannerStatus.ENABLED,
        ...(targetIds.length > 0 ? { targets: { create: targetIds.map((id) => ({ communityId: id })) } } : {}),
      },
      include: { targets: true },
    });
    await this.accessService.audit(access, 'banner.create', 'banner', created.id, {
      communityId: created.communityId,
      allCommunities,
      communityIds: targetIds,
      targetType,
      appId,
    });
    return created;
  }
  async updateBanner(
    id: string,
    dto: Partial<{
      title: string;
      imageUrl: string;
      linkUrl: string | null;
      targetType: string;
      appId: string | null;
      communityId: string;
      communityIds: string[];
      allCommunities: boolean;
      sortOrder: number;
      status: string;
    }>,
    access: AdminAccessContext,
  ) {
    const existing = await this.prisma.banner.findUnique({ where: { id } });
    if (!existing) throw new BizException(20001, 'Banner 不存在', HttpStatus.NOT_FOUND);
    if (existing.allCommunities) {
      // 全圈广告仅平台管理员可管理
      this.accessService.assertPlatform(access);
    } else {
      await this.accessService.assertCommunity(access, existing.communityId);
      const currentCommunity = await this.prisma.community.findFirst({ where: { id: existing.communityId, deletedAt: null }, select: { id: true } });
      if (!currentCommunity) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    }
    const data: Prisma.BannerUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.imageUrl !== undefined) data.imageUrl = dto.imageUrl;
    if (dto.linkUrl !== undefined) data.linkUrl = dto.linkUrl;
    // P0-29 跳转类型 / appId：显式传入才更新。归一语义（返工定稿）：
    // 切到 PAGE / H5 → appId 落库一律 null（清掉旧小程序 appId）；切到 / 维持 MINI_PROGRAM →
    // appId 取「本次传入的值，没传则用现值」，两者都没有 → 40025。
    let targetType: BannerTargetType | null = null;
    if (dto.targetType !== undefined || dto.appId !== undefined) {
      targetType = this.normalizeBannerTargetType(dto.targetType ?? existing.targetType);
      data.targetType = targetType;
      const appIdSource = dto.appId !== undefined ? dto.appId : existing.appId;
      data.appId = this.normalizeBannerAppId(targetType, appIdSource);
    }
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.status !== undefined) data.status = dto.status === 'DISABLED' ? BannerStatus.DISABLED : BannerStatus.ENABLED;
    // 投放范围变更：仅平台管理员；全圈 / 指定圈子列表二选一
    let retarget: { all: boolean; ids: string[] } | null = null;
    if (dto.allCommunities !== undefined || dto.communityIds !== undefined || dto.communityId !== undefined) {
      this.accessService.assertPlatform(access);
      const ids = this.normalizeBannerTargetIds(dto);
      // 未显式给 allCommunities 时：给了非空圈子列表即改为指定投放，否则维持原模式
      const wantAll = dto.allCommunities !== undefined ? dto.allCommunities === true : ids.length === 0 && existing.allCommunities;
      if (wantAll) {
        retarget = { all: true, ids: [] };
      } else {
        if (ids.length === 0) {
          throw new BizException(40013, '广告位必须选择所属圈子', HttpStatus.BAD_REQUEST);
        }
        await this.assertBannerTargets(access, ids);
        retarget = { all: false, ids };
      }
    }
    const retargeted = retarget;
    const updated = retargeted
      ? await this.prisma.$transaction(async (tx) => {
          await tx.bannerCommunity.deleteMany({ where: { bannerId: id } });
          return tx.banner.update({
            where: { id },
            data: retargeted.all
              ? { ...data, allCommunities: true }
              : {
                  ...data,
                  allCommunities: false,
                  community: { connect: { id: retargeted.ids[0]! } },
                  targets: { create: retargeted.ids.map((cid) => ({ communityId: cid })) },
                },
          });
        })
      : await this.prisma.banner.update({ where: { id }, data });
    await this.accessService.audit(access, 'banner.update', 'banner', id, {
      communityId: updated.communityId,
      allCommunities: updated.allCommunities,
      ...(retarget ? { communityIds: retarget.ids } : {}),
    });
    return updated;
  }
  async deleteBanner(id: string, access: AdminAccessContext) {
    const existing = await this.prisma.banner.findUnique({ where: { id } });
    if (!existing) throw new BizException(20001, 'Banner 不存在', HttpStatus.NOT_FOUND);
    if (existing.allCommunities) {
      // 全圈广告仅平台管理员可管理
      this.accessService.assertPlatform(access);
    } else {
      await this.accessService.assertCommunity(access, existing.communityId);
      const community = await this.prisma.community.findFirst({ where: { id: existing.communityId, deletedAt: null }, select: { id: true } });
      if (!community) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    }
    await this.prisma.banner.delete({ where: { id } });
    await this.accessService.audit(access, 'banner.delete', 'banner', id, {
      communityId: existing.communityId,
      allCommunities: existing.allCommunities,
    });
    return { id, deleted: true };
  }
  async toggleBanner(id: string, enabled: boolean, access: AdminAccessContext) {
    const existing = await this.prisma.banner.findUnique({ where: { id } });
    if (!existing) throw new BizException(20001, 'Banner 不存在', HttpStatus.NOT_FOUND);
    if (existing.allCommunities) {
      // 全圈广告仅平台管理员可管理
      this.accessService.assertPlatform(access);
    } else {
      await this.accessService.assertCommunity(access, existing.communityId);
      const community = await this.prisma.community.findFirst({ where: { id: existing.communityId, deletedAt: null }, select: { id: true } });
      if (!community) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    }
    const updated = await this.prisma.banner.update({
      where: { id },
      data: { status: enabled ? BannerStatus.ENABLED : BannerStatus.DISABLED },
    });
    await this.accessService.audit(access, 'banner.toggle', 'banner', id, {
      enabled,
      communityId: existing.communityId,
      allCommunities: existing.allCommunities,
    });
    return updated;
  }

  // ===== 圈子（Community）管理 =====
  async listCommunities(status: string | undefined, keyword: string | undefined, access: AdminAccessContext) {
    // P2-26 扩 status 过滤支持 PENDING
    const statusEnum =
      status === 'PENDING'
        ? CommunityStatus.PENDING
        : status === 'DISABLED'
        ? CommunityStatus.DISABLED
        : status === 'ACTIVE'
        ? CommunityStatus.ACTIVE
        : null;
    return this.prisma.community.findMany({
      where: {
        ...this.accessService.communityWhere(access),
        deletedAt: null,
        ...(statusEnum ? { status: statusEnum } : {}),
        ...(keyword ? { name: { contains: keyword, mode: 'insensitive' } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }
  async updateCommunity(id: string, dto: UpdateCommunityDto, access: AdminAccessContext) {
    await this.accessService.assertCommunity(access, id);
    const existing = await this.prisma.community.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    const updated = await this.prisma.community.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.logo !== undefined ? { logo: dto.logo.trim() || null } : {}),
        ...(dto.backgroundImage !== undefined ? { backgroundImage: dto.backgroundImage.trim() || null } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
      },
    });
    await this.accessService.audit(access, 'community.update', 'community', id);
    return updated;
  }

  async disableCommunity(id: string, access: AdminAccessContext) {
    await this.accessService.assertCommunity(access, id);
    const existing = await this.prisma.community.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    const updated = await this.prisma.community.update({
      where: { id },
      data: { status: CommunityStatus.DISABLED, rejectReason: null },
    });
    this.confession.invalidateFeedCache(); // 圈子禁用 → 清表白墙 feed 缓存（communityId 作用域内容即时隐藏）
    await this.accessService.audit(access, 'community.disable', 'community', id);
    return updated;
  }
  async enableCommunity(id: string, access: AdminAccessContext) {
    await this.accessService.assertCommunity(access, id);
    const existing = await this.prisma.community.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    const result = await this.prisma.community.updateMany({
      where: { id, status: CommunityStatus.DISABLED, deletedAt: null },
      data: { status: CommunityStatus.ACTIVE, rejectReason: null },
    });
    if (result.count !== 1) {
      throw new BizException(40004, '圈子状态已变化，请刷新后重试', HttpStatus.CONFLICT);
    }
    const updated = await this.prisma.community.findUnique({ where: { id } });
    this.confession.invalidateFeedCache();
    await this.accessService.audit(access, 'community.enable', 'community', id);
    return updated;
  }
  async deleteCommunity(id: string, access: AdminAccessContext) {
    await this.accessService.assertCommunity(access, id);
    const existing = await this.prisma.community.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    }
    if (id === 'cm_default') {
      throw new BizException(10003, '默认圈子不可删除', HttpStatus.FORBIDDEN);
    }
    if (existing.status !== CommunityStatus.DISABLED) {
      throw new BizException(40004, '仅已禁用圈子可删除', HttpStatus.CONFLICT);
    }
    const deletedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.community.updateMany({
        where: { id, status: CommunityStatus.DISABLED, deletedAt: null },
        data: { deletedAt },
      });
      if (result.count !== 1) {
        throw new BizException(40004, '圈子状态已变化，请刷新后重试', HttpStatus.CONFLICT);
      }
      await tx.adminAuditLog.create({
        data: {
          actorAdminId: access.adminId,
          actorOpenid: access.openid,
          action: 'community.delete',
          targetType: 'community',
          targetId: id,
        },
      });
    });
    this.confession.invalidateFeedCache();
    return { id, deleted: true, deletedAt };
  }

  // ===== P2-26 圈子审核 approve / reject =====
  async approveCommunity(id: string, reviewerId: string, access: AdminAccessContext) {
    await this.accessService.assertCommunity(access, id);
    const c = await this.prisma.community.findUnique({ where: { id } });
    if (!c || c.deletedAt) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    if (c.status !== CommunityStatus.PENDING) {
      throw new BizException(40004, '仅待审核圈子可通过', HttpStatus.BAD_REQUEST);
    }
    const updated = await this.prisma.community.update({
      where: { id },
      data: {
        status: CommunityStatus.ACTIVE,
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
        rejectReason: null,
      },
    });
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'community',
        targetId: id,
        reason: '审核通过',
        status: 'APPROVED',
        reviewerId,
      },
    });
    await this.accessService.audit(access, 'community.approve', 'community', id);
    // 通知 creator（不通知自己）
    if (c.ownerId && c.ownerId !== reviewerId) {
      void this.notification
        .create({
          userId: c.ownerId,
          type: NotificationType.COMMUNITY_APPROVED,
          title: '圈子 · 审核通过',
          content: `你的圈子「${c.name}」已通过审核，现在可以使用了`,
          targetType: 'community',
          targetId: id,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify community approved failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    return updated;
  }

  async rejectCommunity(id: string, reviewerId: string, reason: string, access: AdminAccessContext) {
    await this.accessService.assertCommunity(access, id);
    const c = await this.prisma.community.findUnique({ where: { id } });
    if (!c || c.deletedAt) throw new BizException(80010, '圈子不存在', HttpStatus.NOT_FOUND);
    if (c.status !== CommunityStatus.PENDING) {
      throw new BizException(40004, '仅待审核圈子可拒绝', HttpStatus.BAD_REQUEST);
    }
    const updated = await this.prisma.community.update({
      where: { id },
      data: {
        status: CommunityStatus.DISABLED,
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
        rejectReason: reason,
      },
    });
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'community',
        targetId: id,
        reason,
        status: 'REJECTED',
        reviewerId,
      },
    });
    await this.accessService.audit(access, 'community.reject', 'community', id, { reason });
    // 通知 creator（不通知自己）
    if (c.ownerId && c.ownerId !== reviewerId) {
      void this.notification
        .create({
          userId: c.ownerId,
          type: NotificationType.COMMUNITY_REJECTED,
          title: '圈子 · 审核未通过',
          content: `你的圈子「${c.name}」未通过审核：${reason}`,
          targetType: 'community',
          targetId: id,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify community rejected failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    return updated;
  }

  // ===== P2-26 全局配置 KV（白名单 AppConfig）=====
  private static readonly APP_CONFIG_KEYS = [
    'community.need_review',
    ANONYMOUS_CONTENT_ENABLED_KEY,
    JOB_MODULE_ENABLED_KEY,
    SOCIAL_MODULE_ENABLED_KEY,
    MERCHANT_REVIEW_ENABLED_KEY,
    TUTOR_SYNC_ENABLED_KEY,
    TUTOR_SYNC_BATCH_SIZE_KEY,
    MP_RELEASE_NOTES_KEY,
    SEARCH_SUBSCRIBE_TEMPLATE_KEY,
    MODERATION_BLOCKED_WORDS_KEY,
    MODERATION_ALLOWED_WORDS_KEY,
    FESTIVAL_THEME_ENABLED_KEY,
    FESTIVAL_THEME_FORCED_KEY,
    PARTY_CONFIG_KEYS.PUBLISH_COST,
    PARTY_CONFIG_KEYS.EXTRA_COST,
    PARTY_CONFIG_KEYS.REFRESH_COST,
    PARTY_CONFIG_KEYS.EARLY_LEAVE_COST,
    PARTY_CONFIG_KEYS.LEAVE_FREE_HOURS,
    PARTY_CONFIG_KEYS.BANNER_URL,
    PARTY_CONFIG_KEYS.BANNER_TITLE,
    TREND_PINNED_KEY,
  ] as const;

  private static readonly PARTY_NUMERIC_DEFAULTS: Record<string, { value: number; min: number; max: number; label: string }> = {
    [PARTY_CONFIG_KEYS.PUBLISH_COST]: { value: PARTY_CONFIG_DEFAULTS.publishCost, min: 0, max: 100000, label: '攒局发布扣分' },
    [PARTY_CONFIG_KEYS.EXTRA_COST]: { value: PARTY_CONFIG_DEFAULTS.extraCost, min: 0, max: 100000, label: '攒局修改人数加价' },
    [PARTY_CONFIG_KEYS.REFRESH_COST]: { value: PARTY_CONFIG_DEFAULTS.refreshCost, min: 0, max: 100000, label: '攒局擦亮扣分' },
    [PARTY_CONFIG_KEYS.EARLY_LEAVE_COST]: { value: PARTY_CONFIG_DEFAULTS.earlyLeaveCost, min: 0, max: 100000, label: '攒局24h内退局扣分' },
    [PARTY_CONFIG_KEYS.LEAVE_FREE_HOURS]: { value: PARTY_CONFIG_DEFAULTS.leaveFreeHours, min: 1, max: 168, label: '攒局退局免责时长（小时）' },
  };

  async getSettings(access: AdminAccessContext) {
    this.accessService.assertPlatform(access);
    const rows = await this.prisma.appConfig.findMany({ orderBy: { key: 'asc' } });
    const rowByKey = new Map(rows.map((r) => [r.key, r]));
    return AdminService.APP_CONFIG_KEYS.map((key) => {
      const row = rowByKey.get(key);
      const partyNumeric = AdminService.PARTY_NUMERIC_DEFAULTS[key];
      const defaultValue = partyNumeric
        ? partyNumeric.value
        : key === TREND_PINNED_KEY
          ? defaultTrendPinnedConfig()
        : key === TUTOR_SYNC_BATCH_SIZE_KEY
          ? TUTOR_SYNC_DEFAULT_BATCH_SIZE
          : key === TUTOR_SYNC_ENABLED_KEY
            ? TUTOR_SYNC_DEFAULT_ENABLED
            : key === MP_RELEASE_NOTES_KEY
              ? ''
              : key === SEARCH_SUBSCRIBE_TEMPLATE_KEY
                ? ''
                : key === MODERATION_BLOCKED_WORDS_KEY
                  ? ''
                  : key === MODERATION_ALLOWED_WORDS_KEY
                    ? ''
                    : key === PARTY_CONFIG_KEYS.BANNER_URL
                  ? PARTY_CONFIG_DEFAULTS.bannerUrl
                  : key === PARTY_CONFIG_KEYS.BANNER_TITLE
                    ? PARTY_CONFIG_DEFAULTS.bannerTitle
                    : key === MERCHANT_REVIEW_ENABLED_KEY
                      ? true
                      : key === FESTIVAL_THEME_ENABLED_KEY
                        ? true
                        : key === FESTIVAL_THEME_FORCED_KEY
                          ? ''
                          : false;
      const value = partyNumeric
        ? (typeof row?.value === 'number' && Number.isInteger(row.value) && row.value >= partyNumeric.min
            ? row.value
            : defaultValue)
        : key === TREND_PINNED_KEY
          ? normalizeTrendPinnedConfig(row?.value)
        : key === TUTOR_SYNC_BATCH_SIZE_KEY
          ? (parseTutorSyncBatchSize(row?.value) ?? defaultValue)
          : key === MP_RELEASE_NOTES_KEY
            ? (typeof row?.value === 'string' ? row.value : '')
            : key === SEARCH_SUBSCRIBE_TEMPLATE_KEY
              ? (typeof row?.value === 'string' ? row.value : '')
              : key === MODERATION_BLOCKED_WORDS_KEY
                ? (typeof row?.value === 'string' ? row.value : '')
                : key === MODERATION_ALLOWED_WORDS_KEY
                  ? (typeof row?.value === 'string' ? row.value : '')
                  : key === PARTY_CONFIG_KEYS.BANNER_URL
                ? (typeof row?.value === 'string' ? row.value : '')
                : key === PARTY_CONFIG_KEYS.BANNER_TITLE
                  ? (typeof row?.value === 'string' ? row.value : '')
                  : key === MERCHANT_REVIEW_ENABLED_KEY
                    ? row?.value !== false
                    : key === FESTIVAL_THEME_ENABLED_KEY
                      ? row?.value !== false
                      : key === FESTIVAL_THEME_FORCED_KEY
                        ? (typeof row?.value === 'string' && isFestivalThemeKey(row.value.trim())
                            ? row.value.trim()
                            : '')
                        : row?.value === true;
      return {
        key,
        value,
        updatedAt: row?.updatedAt.toISOString() ?? '',
        updatedBy: row?.updatedBy ?? null,
      };
    });
  }

  // ===== P13 举报原因配置（AppConfig report.reasons，后台可增删；仅平台管理员 + 审计） =====
  async getReportReasons(access: AdminAccessContext) {
    this.accessService.assertPlatform(access);
    const row = await this.prisma.appConfig.findUnique({
      where: { key: REPORT_REASONS_KEY },
      select: { value: true },
    });
    return { reasons: normalizeReportReasons(row?.value) };
  }

  async updateReportReasons(reasons: unknown, updatedBy: string, access: AdminAccessContext) {
    this.accessService.assertPlatform(access);
    const normalized = validateReportReasonsInput(reasons);
    await this.prisma.appConfig.upsert({
      where: { key: REPORT_REASONS_KEY },
      update: { value: normalized, updatedBy },
      create: { key: REPORT_REASONS_KEY, value: normalized, updatedBy },
    });
    await this.accessService.audit(access, 'report_reasons.update', 'app_config', REPORT_REASONS_KEY, {
      reasons: normalized,
    });
    return { reasons: normalized };
  }

  async updateSetting(key: string, value: unknown, updatedBy: string, access: AdminAccessContext) {
    this.accessService.assertPlatform(access);
    if (!(AdminService.APP_CONFIG_KEYS as readonly string[]).includes(key)) {
      throw new BizException(40004, `不支持的配置项: ${key}`, HttpStatus.BAD_REQUEST);
    }
    let normalizedValue: boolean | number | string | TrendPinnedConfig;
    if (key === TREND_PINNED_KEY) {
      // P25 趋势榜单运营置顶：JSON { topics, activities, communities } 字符串 ID 数组（校验结构/上限）
      normalizedValue = validateTrendPinnedConfigInput(value);
    } else if (key === MP_RELEASE_NOTES_KEY) {
      // P2-79 版本更新说明：字符串（trim 后非空且 ≤300 字；空串=清空说明，用户端弹窗回退通用文案）
      if (typeof value !== 'string') {
        throw new BizException(40003, '版本更新说明必须为字符串', HttpStatus.BAD_REQUEST);
      }
      const trimmed = value.trim();
      if (trimmed.length > MP_RELEASE_NOTES_MAX_LENGTH) {
        throw new BizException(
          40003,
          `版本更新说明最多 ${MP_RELEASE_NOTES_MAX_LENGTH} 字`,
          HttpStatus.BAD_REQUEST,
        );
      }
      normalizedValue = trimmed;
    } else if (key === SEARCH_SUBSCRIBE_TEMPLATE_KEY) {
      // P5 关键词订阅模板 ID：字符串 trim 后非空且不超长（空串/超长拒绝，避免误下发无效模板）
      if (typeof value !== 'string') {
        throw new BizException(40003, '订阅消息模板 ID 必须为字符串', HttpStatus.BAD_REQUEST);
      }
      const trimmed = value.trim();
      if (!trimmed) {
        throw new BizException(40003, '订阅消息模板 ID 不能为空', HttpStatus.BAD_REQUEST);
      }
      if (trimmed.length > SEARCH_SUBSCRIBE_TEMPLATE_MAX_LENGTH) {
        throw new BizException(
          40003,
          `订阅消息模板 ID 最多 ${SEARCH_SUBSCRIBE_TEMPLATE_MAX_LENGTH} 字`,
          HttpStatus.BAD_REQUEST,
        );
      }
      normalizedValue = trimmed;
    } else if (key === MODERATION_BLOCKED_WORDS_KEY || key === MODERATION_ALLOWED_WORDS_KEY) {
      // P21-05 内容安全词库：换行/逗号分隔字符串，去重归一化后按换行保存；空串=清空词库
      const label = key === MODERATION_BLOCKED_WORDS_KEY ? '屏蔽词' : '白名单词';
      if (typeof value !== 'string') {
        throw new BizException(40003, `${label}必须为字符串`, HttpStatus.BAD_REQUEST);
      }
      normalizedValue = serializeModerationWords(validateModerationWordsInput(value, label));
    } else if (key === FESTIVAL_THEME_ENABLED_KEY) {
      // 节日主题总开关：布尔值（缺省 true，仅显式 false 关闭）
      if (typeof value !== 'boolean') {
        throw new BizException(40003, '节日主题开关必须为布尔值', HttpStatus.BAD_REQUEST);
      }
      normalizedValue = value;
    } else if (key === FESTIVAL_THEME_FORCED_KEY) {
      // 强制指定节日：空串=跟随日期自动；非空必须为白名单节日 key（trim 后校验）
      if (typeof value !== 'string') {
        throw new BizException(40003, '节日主题指定值无效', HttpStatus.BAD_REQUEST);
      }
      const trimmed = value.trim();
      if (trimmed !== '' && !isFestivalThemeKey(trimmed)) {
        throw new BizException(40003, '节日主题指定值无效', HttpStatus.BAD_REQUEST);
      }
      normalizedValue = trimmed;
    } else if (key === PARTY_CONFIG_KEYS.BANNER_URL || key === PARTY_CONFIG_KEYS.BANNER_TITLE) {
      // P10 攒局 Banner 配置：字符串（URL ≤500 / 标题 ≤40，允许空串回落默认）
      if (typeof value !== 'string') {
        throw new BizException(40003, '攒局 Banner 配置必须为字符串', HttpStatus.BAD_REQUEST);
      }
      const trimmed = value.trim();
      const maxLen = key === PARTY_CONFIG_KEYS.BANNER_URL ? PARTY_BANNER_URL_MAX_LEN : PARTY_BANNER_TITLE_MAX_LEN;
      if (trimmed.length > maxLen) {
        throw new BizException(40003, `攒局 Banner 配置最多 ${maxLen} 字`, HttpStatus.BAD_REQUEST);
      }
      normalizedValue = trimmed;
    } else if (AdminService.PARTY_NUMERIC_DEFAULTS[key]) {
      // P10 攒局人品消耗配置（发布/加价/擦亮/24h内退局/免责小时数）
      const cfg = AdminService.PARTY_NUMERIC_DEFAULTS[key]!;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < cfg.min || value > cfg.max) {
        throw new BizException(
          40003,
          `${cfg.label}必须为 ${cfg.min}-${cfg.max} 的整数`,
          HttpStatus.BAD_REQUEST,
        );
      }
      normalizedValue = value;
    } else if (
      key === 'community.need_review'
      || key === ANONYMOUS_CONTENT_ENABLED_KEY
      || key === JOB_MODULE_ENABLED_KEY
      || key === SOCIAL_MODULE_ENABLED_KEY
      || key === MERCHANT_REVIEW_ENABLED_KEY
      || key === TUTOR_SYNC_ENABLED_KEY
    ) {
      if (typeof value !== 'boolean') {
        const label = key === TUTOR_SYNC_ENABLED_KEY
          ? '家教自动同步'
          : key === ANONYMOUS_CONTENT_ENABLED_KEY
            ? '匿名内容展示'
            : key === JOB_MODULE_ENABLED_KEY
              ? '兼职板块'
              : key === SOCIAL_MODULE_ENABLED_KEY
                ? '交友模块'
                : key === MERCHANT_REVIEW_ENABLED_KEY
                  ? '商家入驻审核'
                  : '建圈审核';
        throw new BizException(40003, `${label}配置必须为布尔值`, HttpStatus.BAD_REQUEST);
      }
      normalizedValue = value;
    } else {
      const batchSize = parseTutorSyncBatchSize(value);
      if (batchSize === null) {
        throw new BizException(
          40003,
          `每批同步数量必须为 ${TUTOR_SYNC_MIN_BATCH_SIZE}-${TUTOR_SYNC_MAX_BATCH_SIZE} 的整数`,
          HttpStatus.BAD_REQUEST,
        );
      }
      normalizedValue = batchSize;
    }
    const saved = await this.prisma.appConfig.upsert({
      where: { key },
      update: { value: normalizedValue, updatedBy },
      create: { key, value: normalizedValue, updatedBy },
    });
    await this.accessService.audit(access, 'setting.update', 'app_config', key, {
      value: normalizedValue,
    });
    return saved;
  }
}
