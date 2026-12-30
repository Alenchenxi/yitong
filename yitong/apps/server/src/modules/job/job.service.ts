import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import {
  AppStatus,
  CommunityStatus,
  JobApplyMode,
  JobCategory,
  JobDuration,
  JobPostStatus,
  JobVisibilityScope,
  MerchantStatus,
  PublicationScope,
  Prisma,
  Settlement,
  Merchant,
} from '@prisma/client';
import { timingSafeEqual } from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import { parseSalaryAmount } from '../../common/job/parse-salary-amount';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { CommunityService, DEFAULT_COMMUNITY_ID } from '../community/community.service';
import { JobVisibilityPolicyService } from '../job-visibility/job-visibility.service';
import { LocationService } from './location.service';
import { WORK_DATE_VALUES, WORK_PERIOD_VALUES } from './dto/job.dto';
import type { JobPostVo, JobViewHistoryItemVo, JobViewHistoryResult } from './types';
import { TutorJobPolicyService } from '../tutor-sync/tutor-job-policy.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import type {
  CreateJobPostDto,
  JobListQueryDto,
  JobRecommendQueryDto,
  CreateReviewDto,
  ApplyDto,
  UpsertResumeDto,
  UpdateJobPostDto,
  BatchImportJobPostsDto,
  BatchImportJobPostItem,
  JobViewsQueryDto,
} from './dto/job.dto';

// P2-73 批量导入岗位固定挂靠商家：温州森阳课后托管服务有限公司（线上主运营账号）
const BATCH_IMPORT_MERCHANT_ID = 'cmtquopy900lcci1ws3zjf73p';

const MERCHANT_CONTACT_SELECT = {
  userId: true,
  shopName: true,
  contactPhone: true,
  contactWechat: true,
  logo: true,
  companyType: true,
  companySize: true,
  industry: true,
  user: { select: { avatarUrl: true, nickname: true, tags: true } },
} as const;
type CommunityOwnerContact = {
  phone: string | null;
  wechat: string | null;
};

interface JobListCursorPayload {
  v: 1;
  createdAt: string;
  id: string;
}

interface NearestJobListCursorPayload {
  distance: number;
  id: string;
}

interface NearestJobRow {
  id: string;
  distance: number;
}

const NEAREST_JOB_LIST_CURSOR_PREFIX = 'nearest:v1:';
const EARTH_RADIUS_KM = 6_371;
const DISTANCE_ROUNDING_MARGIN_KM = 0.1;
const NEAREST_SEARCH_RADII_KM = [
  5,
  20,
  80,
  320,
  1_280,
  5_120,
  Math.ceil(Math.PI * EARTH_RADIUS_KM) + 1,
] as const;
export const JOB_LIST_CURSOR_EXPIRED_CODE = 40007;

function normalizeLongitude(longitude: number): number {
  return ((((longitude + 180) % 360) + 360) % 360) - 180;
}

function buildNearestBoundingConditions(lng: number, lat: number, radiusKm: number): Prisma.Sql[] {
  const angularRadius = radiusKm / EARTH_RADIUS_KM;
  if (angularRadius >= Math.PI) {
    return [
      Prisma.sql`"jp"."location_lat" BETWEEN -90 AND 90`,
      Prisma.sql`"jp"."location_lng" BETWEEN -180 AND 180`,
    ];
  }

  const latRadians = (lat * Math.PI) / 180;
  const minLatRadians = Math.max(-Math.PI / 2, latRadians - angularRadius);
  const maxLatRadians = Math.min(Math.PI / 2, latRadians + angularRadius);
  const conditions = [
    Prisma.sql`"jp"."location_lat" BETWEEN ${(minLatRadians * 180) / Math.PI} AND ${(maxLatRadians * 180) / Math.PI}`,
  ];
  if (minLatRadians <= -Math.PI / 2 || maxLatRadians >= Math.PI / 2) {
    return conditions;
  }

  const ratio = Math.sin(angularRadius) / Math.cos(latRadians);
  if (Math.abs(ratio) >= 1) return conditions;
  const longitudeDelta = (Math.asin(Math.abs(ratio)) * 180) / Math.PI;
  const minLng = normalizeLongitude(lng - longitudeDelta);
  const maxLng = normalizeLongitude(lng + longitudeDelta);
  if (minLng <= maxLng) {
    conditions.push(Prisma.sql`"jp"."location_lng" BETWEEN ${minLng} AND ${maxLng}`);
  } else {
    conditions.push(Prisma.sql`(
      "jp"."location_lng" BETWEEN ${minLng} AND 180
      OR "jp"."location_lng" BETWEEN -180 AND ${maxLng}
    )`);
  }
  return conditions;
}

function isJobListCursorPayload(value: unknown): value is JobListCursorPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    'v' in value &&
    value.v === 1 &&
    'createdAt' in value &&
    typeof value.createdAt === 'string' &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0
  );
}

function encodeJobListCursor(post: { createdAt: Date; id: string; updatedAt?: Date }): string {
  const payload: JobListCursorPayload = {
    v: 1,
    // CR-008 游标 JSON 字段名保持 createdAt（兼容旧结构），值装 updatedAt（排序键）
    createdAt: (post.updatedAt ?? post.createdAt).toISOString(),
    id: post.id,
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeJobListCursor(cursor: string): { createdAt: Date; id: string } | null {
  try {
    const payload: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (isJobListCursorPayload(payload)) {
      const createdAt = new Date(payload.createdAt);
      if (!Number.isNaN(createdAt.getTime())) return { createdAt, id: payload.id };
    }
  } catch {
    return null;
  }
  return null;
}

function encodeNearestJobListCursor(post: { _distance: number; id: string }): string {
  const payload: NearestJobListCursorPayload = {
    distance: post._distance,
    id: post.id,
  };
  return (
    NEAREST_JOB_LIST_CURSOR_PREFIX +
    Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  );
}

function decodeNearestJobListCursor(cursor: string): NearestJobListCursorPayload | null {
  if (!cursor.startsWith(NEAREST_JOB_LIST_CURSOR_PREFIX)) return null;
  try {
    const encoded = cursor.slice(NEAREST_JOB_LIST_CURSOR_PREFIX.length);
    const payload: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (
      typeof payload === 'object' &&
      payload !== null &&
      'distance' in payload &&
      typeof payload.distance === 'number' &&
      Number.isFinite(payload.distance) &&
      payload.distance >= 0 &&
      'id' in payload &&
      typeof payload.id === 'string' &&
      payload.id.length > 0
    ) {
      return { distance: payload.distance, id: payload.id };
    }
  } catch {
    return null;
  }
  return null;
}

function throwJobListCursorExpired(): never {
  throw new BizException(
    JOB_LIST_CURSOR_EXPIRED_CODE,
    '列表游标已失效，请刷新重试',
    HttpStatus.GONE,
  );
}

// 看板时间范围 -> since 阈值（day=24h, week=7d, month=30d, all=不限）
function rangeToSince(range: 'day' | 'week' | 'month' | 'all'): Date | null {
  if (range === 'all') return null;
  const ms = range === 'day' ? 86_400_000 : range === 'week' ? 7 * 86_400_000 : 30 * 86_400_000;
  return new Date(Date.now() - ms);
}

// 错误码 4xxxx 兼职段（API 规范 §3）：40001 岗位不存在 / 40002 重复报名 / 40003 已下架 / 40004 状态非法流转 / 40005 不能评价
@Injectable()
export class JobService {
  private readonly logger = new Logger(JobService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    private readonly notification: NotificationService,
    private readonly location: LocationService,
    private readonly community: CommunityService,
    private readonly jobVisibility: JobVisibilityPolicyService,
    private readonly tutorJobPolicy: TutorJobPolicyService,
    @Optional() private readonly publication?: PublicationPolicyService,
  ) {}

  private get publicationPolicy(): PublicationPolicyService {
    return this.publication ?? new PublicationPolicyService(this.prisma);
  }
  // 平台管理员发布的岗位（P2-52 平台内容，非同步家教）：与同步家教一样
  // 按“圈子管理员优先”口径展示联系方式，仅回退链不同（回退发岗时快照）。
  private isPlatformManagedPost(p: {
    publisherScope?: PublicationScope;
    applyMode?: JobApplyMode;
    publisherName?: string | null;
  }): boolean {
    return (
      p.publisherScope === PublicationScope.PLATFORM &&
      !this.tutorJobPolicy.isExternalTutorPost(p)
    );
  }

  async resolveCommunityOwnerContact(
    posts: Array<{
      applyMode?: JobApplyMode;
      publisherName?: string | null;
      publisherScope?: PublicationScope;
    }>,
    communityId: string | null,
  ): Promise<CommunityOwnerContact | null> {
    if (
      !communityId ||
      !posts.some(
        (post) =>
          this.tutorJobPolicy.isExternalTutorPost(post) || this.isPlatformManagedPost(post),
      )
    ) {
      return null;
    }
    const targetCommunityId = communityId;
    const community = await this.prisma.community.findFirst({
      where: { id: targetCommunityId, status: CommunityStatus.ACTIVE, deletedAt: null },
      select: { ownerId: true },
    });
    if (!community) return null;

    // 圈子联系方式优先绑定该圈子的有效圈子管理员。管理员授权既可能是
    // 显式绑定当前圈子，也可能是“全部圈子”范围；平台管理员不参与此选择。
    // 按创建时间和 id 稳定取第一位，避免多个管理员时联系方式随机变化。
    const scopedAdmin = await this.prisma.adminUser.findFirst({
      where: {
        openid: { not: null },
        adminType: { active: true, deletedAt: null, isPlatform: false },
        OR: [
          { allCommunities: true },
          { communityScopes: { some: { communityId: targetCommunityId } } },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { openid: true },
    });
    if (scopedAdmin?.openid) {
      const adminContact = await this.prisma.user.findUnique({
        where: { openid: scopedAdmin.openid },
        select: { phone: true, wechat: true },
      });
      if (adminContact && (adminContact.phone?.trim() || adminContact.wechat?.trim())) {
        return {
          phone: adminContact.phone?.trim() || null,
          wechat: adminContact.wechat?.trim() || null,
        };
      }
    }

    if (!community.ownerId) return { phone: null, wechat: null };
    const owner = await this.prisma.user.findUnique({
      where: { id: community.ownerId },
      select: { phone: true, wechat: true },
    });
    return {
      phone: owner?.phone?.trim() || null,
      wechat: owner?.wechat?.trim() || null,
    };
  }
  // 商家发岗：需 Merchant APPROVED。创建 PENDING 草稿；发布由 feat/payment 负责（付费后置 PUBLISHED + expireAt）
  // P2-79 去百度地图:工作地点经微信地图选点获得,location + 经纬度必填(0/0 合法),缺一抛 40003
  async createPost(merchantUid: string, dto: CreateJobPostDto, openid?: string) {
    const merchant = await this.prisma.merchant.findUnique({ where: { userId: merchantUid } });
    if (!merchant || merchant.status !== MerchantStatus.APPROVED) {
      throw new BizException(60003, '商家资质未审核通过，不能发岗', HttpStatus.FORBIDDEN);
    }
    // 强制必填:location 文本 + 经纬度(坐标入参 GCJ-02,服务端本地公式转 BD-09 后落库)
    if (
      !dto.location?.trim() ||
      dto.locationLng === undefined ||
      dto.locationLat === undefined
    ) {
      throw new BizException(40003, '工作地点必须通过地图选点获得，请传入地址与经纬度', HttpStatus.BAD_REQUEST);
    }
    const customCategory = dto.customCategory?.trim() || null;
    if (dto.isCustomCategory) {
      if (dto.category !== JobCategory.LONG_TERM) {
        throw new BizException(40003, '自定义岗位类型仅可用于自定义岗位', HttpStatus.BAD_REQUEST);
      }
      if (!customCategory) {
        throw new BizException(40003, '请输入岗位类型', HttpStatus.BAD_REQUEST);
      }
    } else if (customCategory) {
      throw new BizException(40003, '预设岗位类型不可提交自定义岗位类型', HttpStatus.BAD_REQUEST);
    }
    await Promise.all([
      this.moderation.checkText(dto.title, openid),
      this.moderation.checkText(dto.description, openid),
      ...(dto.requirements?.trim() ? [this.moderation.checkText(dto.requirements, openid)] : []),
      this.moderation.checkText(dto.salary, openid),
      this.moderation.checkText(dto.location, openid),
      ...(customCategory ? [this.moderation.checkText(customCategory, openid)] : []),
    ]);

    const days = dto.duration === JobDuration.D90 ? 90 : 30;
    const expireAt = new Date(Date.now() + days * 86_400_000);
    // 圈子：发岗归属圈子（商家显式选圈 -> 校验 ACTIVE；缺省商家当前圈子 -> 默认）
    // region 用于城市解析失败时的回落（圈子所在地区）
    let communityId: string;
    let communityRegion: string | null = null;
    if (dto.communityId) {
      const c = await this.prisma.community.findUnique({
        where: { id: dto.communityId },
        select: { status: true, region: true },
      });
      if (!c || c.status !== 'ACTIVE')
        throw new BizException(40006, '圈子不存在或不可用', HttpStatus.BAD_REQUEST);
      communityId = dto.communityId;
      communityRegion = c.region;
    } else {
      communityId = await this.community.getActiveCommunityId(merchantUid);
      const c = await this.prisma.community.findUnique({
        where: { id: communityId },
        select: { region: true },
      });
      communityRegion = c?.region ?? null;
    }
    await this.community.assertUserCanParticipate(merchantUid, communityId);
    const publisherScope = await this.publicationPolicy.resolveForUser(merchantUid);
    const expectedHeadcount = dto.headcount ?? 1;
    // P2-79 去百度地图:入参坐标 GCJ-02(微信选点),本地公式转 BD-09(存储系,与存量岗位一致);
    // 幂等比较与落库统一用转换值(round6 对齐 Decimal(10,6),重放一致)
    const bd = this.location.gcj02ToBd09(dto.locationLng, dto.locationLat);
    // 城市服务端解析:地址文本 → 官方城市名;失败回落圈子 region,再失败 null(老数据 3 字段可空口径不变)
    const city =
      this.location.parseCityFromAddress(dto.location) ??
      this.location.parseCityFromAddress(communityRegion) ??
      null;
    // 取消支付后重新提交同一岗位：仅复用已经生成过待支付订单的完全一致草稿。
    // 没有支付记录的同名岗位仍允许正常创建，避免误合并商家主动发布的重复岗位。
    const paymentOrderStore = (
      this.prisma as unknown as {
        paymentOrder?: {
          findMany?: (args: unknown) => Promise<Array<{ jobPostId: string | null }>>;
        };
      }
    ).paymentOrder;
    const paymentOrderFindMany = paymentOrderStore?.findMany;
    const jobPostFindMany = (
      this.prisma.jobPost as unknown as {
        findMany?: (args: unknown) => Promise<Array<Record<string, unknown>>>;
      }
    ).findMany;
    if (paymentOrderFindMany && jobPostFindMany) {
      const pendingOrders = await paymentOrderFindMany.call(paymentOrderStore, {
        where: {
          scene: 'JOB_PUBLISH',
          merchantId: merchant.id,
          status: 'PENDING',
          jobPostId: { not: null },
        },
        orderBy: { createdAt: 'desc' },
        select: { jobPostId: true },
      });
      const candidateIds = pendingOrders
        .map((order) => order.jobPostId)
        .filter((id): id is string => !!id);
      if (candidateIds.length > 0) {
        const candidates = await jobPostFindMany.call(this.prisma.jobPost, {
          where: {
            id: { in: candidateIds },
            merchantId: merchant.id,
            status: JobPostStatus.PENDING,
            deletedAt: null,
          },
        });
        const sameArray = (a: unknown, b: unknown) =>
          JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
        const expectedRequirements = dto.requirements?.trim() || null;
        const expectedCustomCategory = customCategory;
        const expectedQuestions = dto.questions ?? [];
        const existing = candidates.find(
          (candidate) =>
            String(candidate.title ?? '').trim() === dto.title.trim() &&
            String(candidate.description ?? '').trim() === dto.description.trim() &&
            (candidate.requirements ?? null) === expectedRequirements &&
            String(candidate.salary ?? '').trim() === dto.salary.trim() &&
            String(candidate.location ?? '').trim() === dto.location.trim() &&
            Number(candidate.locationLng ?? NaN) === bd.lng &&
            Number(candidate.locationLat ?? NaN) === bd.lat &&
            (candidate.locationCity ?? null) === city &&
            candidate.category === dto.category &&
            (candidate.customCategory ?? null) === expectedCustomCategory &&
            candidate.settlement === dto.settlement &&
            sameArray(candidate.workDates, this.filterWhitelist(dto.workDates, WORK_DATE_VALUES)) &&
            sameArray(
              candidate.workPeriods,
              this.filterWhitelist(dto.workPeriods, WORK_PERIOD_VALUES),
            ) &&
            Number(candidate.headcount ?? 1) === expectedHeadcount &&
            Boolean(candidate.urgent) === Boolean(dto.urgent ?? false) &&
            Boolean(candidate.online) === Boolean(dto.online ?? false) &&
            sameArray(candidate.questions, expectedQuestions) &&
            candidate.duration === dto.duration &&
            candidate.communityId === communityId &&
            candidate.publisherScope === publisherScope,
        );
        if (existing?.id) return this.toPostVo(await this.refreshPost(String(existing.id)), true);
      }
    }
    const post = await this.prisma.jobPost.create({
      data: {
        merchantId: merchant.id,
        communityId,
        title: dto.title,
        description: dto.description,
        requirements: dto.requirements ?? null,
        // P2-75 联系方式快照覆盖接线：DTO 一直支持发岗时覆盖商家资料，此前未使用导致表单收集被丢弃
        contactPhoneSnapshot: dto.contactPhone ?? merchant.contactPhone,
        contactWechatSnapshot: dto.contactWechat ?? merchant.contactWechat,
        salary: dto.salary,
        salaryAmount: parseSalaryAmount(dto.salary),
        location: dto.location,
        locationLng: bd.lng,
        locationLat: bd.lat,
        locationCity: city,
        category: dto.category,
        customCategory,
        settlement: dto.settlement,
        workDates: this.filterWhitelist(dto.workDates, WORK_DATE_VALUES),
        workPeriods: this.filterWhitelist(dto.workPeriods, WORK_PERIOD_VALUES),
        headcount: dto.headcount ?? 1,
        urgent: dto.urgent ?? false,
        online: dto.online ?? false,
        questions: dto.questions ?? [],
        duration: dto.duration,
        expireAt,
        publisherScope,
        // P2-75 发岗仅选归属圈子，发布后全圈同步：可见范围统一 ALL_COMMUNITIES；
        // 治理仍按 publisherScope 分流（圈子管理员管 COMMUNITY 岗，平台管理员管 PLATFORM 岗）
        visibilityScope: JobVisibilityScope.ALL_COMMUNITIES,
        status: JobPostStatus.PENDING,
      },
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });

    // 发布由 feat/payment 负责（付费后置 PUBLISHED + expireAt）；此处保持 PENDING 草稿
    return this.toPostVo(await this.refreshPost(post.id), true);
  }

  // ===== P2-73 批量导入岗位（全圈直发）=====
  // 哑管道口径：调用方负责坐标解析与数据质量，服务端只做 token 校验、基本格式/
  // 枚举校验（全局 ValidationPipe）与内容安全 checkText，其余字段原样落库并补
  // 固定值：挂靠 BATCH_IMPORT_MERCHANT_ID、D90（expireAt=+90天）、PLATFORM +
  // ALL_COMMUNITIES（全圈同步）、直接 PUBLISHED（不走支付）。
  // token：Authorization: Bearer 与 JOB_BATCH_IMPORT_TOKEN 全等比对（恒时比较）；
  // 环境变量未配置 = 接口整体禁用（fail-closed）。
  assertBatchImportToken(authHeader: string | undefined): void {
    const expected = process.env.JOB_BATCH_IMPORT_TOKEN?.trim() ?? '';
    if (!expected) {
      throw new BizException(10003, '批量导入接口未配置 token，已禁用', HttpStatus.FORBIDDEN);
    }
    const prefix = 'Bearer ';
    const provided = authHeader?.startsWith(prefix)
      ? authHeader.slice(prefix.length).trim()
      : '';
    const providedBuf = Buffer.from(provided, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      throw new BizException(10003, '批量导入 token 无效', HttpStatus.FORBIDDEN);
    }
  }

  async batchImport(dto: BatchImportJobPostsDto): Promise<{
    total: number;
    succeeded: number;
    failed: number;
    results: Array<{ index: number; ok: boolean; postId?: string; code?: number; message?: string }>;
  }> {
    const merchant = await this.prisma.merchant.findUnique({
      where: { id: BATCH_IMPORT_MERCHANT_ID },
    });
    if (!merchant || merchant.status !== MerchantStatus.APPROVED) {
      throw new BizException(
        60003,
        '批量导入默认商家不存在或未过审，禁止导入',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    // 同批次共用同一过期时间（90 天），与单条发岗口径一致
    const expireAt = new Date(Date.now() + 90 * 86_400_000);
    const results: Array<{
      index: number;
      ok: boolean;
      postId?: string;
      code?: number;
      message?: string;
    }> = [];
    for (const [index, item] of dto.posts.entries()) {
      try {
        const created = await this.batchImportOne(item, merchant, expireAt);
        results.push({ index, ok: true, postId: created.id });
      } catch (err) {
        if (err instanceof BizException) {
          results.push({ index, ok: false, code: err.bizCode, message: err.message });
        } else {
          this.logger.error(
            `批量导入第 ${index} 条内部错误: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
          );
          results.push({ index, ok: false, code: 90001, message: '内部错误' });
        }
      }
    }
    const succeeded = results.filter((r) => r.ok).length;
    return {
      total: dto.posts.length,
      succeeded,
      failed: dto.posts.length - succeeded,
      results,
    };
  }

  // 单条导入：逐条隔离失败（BizException 由 batchImport 捕获记入 results，不中断整批）
  private async batchImportOne(
    item: BatchImportJobPostItem,
    merchant: Merchant,
    expireAt: Date,
  ): Promise<{ id: string }> {
    const customCategory = item.customCategory?.trim() || null;
    if (customCategory && item.category !== JobCategory.LONG_TERM) {
      throw new BizException(40003, '自定义岗位类型仅可用于自定义岗位', HttpStatus.BAD_REQUEST);
    }
    // msgSecCheck v2 必传 openid（缺失被微信 40003 拒绝 → 生产 fail-closed 90003）
    const merchantUser = await this.prisma.user.findUnique({
      where: { id: merchant.userId },
      select: { openid: true },
    });
    await Promise.all([
      this.moderation.checkText(item.title, merchantUser?.openid),
      this.moderation.checkText(item.description, merchantUser?.openid),
      ...(item.requirements?.trim()
        ? [this.moderation.checkText(item.requirements, merchantUser?.openid)]
        : []),
      this.moderation.checkText(item.salary, merchantUser?.openid),
      this.moderation.checkText(item.location, merchantUser?.openid),
      ...(customCategory ? [this.moderation.checkText(customCategory, merchantUser?.openid)] : []),
    ]);
    const communityId = item.communityId?.trim() || DEFAULT_COMMUNITY_ID;
    const community = await this.prisma.community.findUnique({
      where: { id: communityId },
      select: { status: true },
    });
    if (!community || community.status !== CommunityStatus.ACTIVE) {
      throw new BizException(40006, '圈子不存在或不可用', HttpStatus.BAD_REQUEST);
    }
    // P2-79:坐标入参 GCJ-02(与 createPost 同契约),传齐成对才转换落库(全或无,防半更新)
    const itemBd =
      item.locationLng !== undefined && item.locationLat !== undefined
        ? this.location.gcj02ToBd09(item.locationLng, item.locationLat)
        : null;
    // 城市优先服务端从地址解析,解析不出回落调用方显式传入的 locationCity
    return this.prisma.jobPost.create({
      data: {
        merchantId: merchant.id,
        communityId,
        title: item.title,
        description: item.description,
        requirements: item.requirements ?? null,
        contactPhoneSnapshot: item.contactPhone?.trim() || merchant.contactPhone,
        contactWechatSnapshot: item.contactWechat?.trim() || merchant.contactWechat,
        salary: item.salary,
        salaryAmount: parseSalaryAmount(item.salary),
        location: item.location,
        locationLng: itemBd?.lng ?? null,
        locationLat: itemBd?.lat ?? null,
        locationCity: this.location.parseCityFromAddress(item.location) ?? item.locationCity ?? null,
        category: item.category,
        customCategory,
        settlement: item.settlement,
        workDates: this.filterWhitelist(item.workDates, WORK_DATE_VALUES),
        workPeriods: this.filterWhitelist(item.workPeriods, WORK_PERIOD_VALUES),
        headcount: item.headcount ?? 1,
        urgent: item.urgent ?? false,
        online: item.online ?? false,
        questions: item.questions ?? [],
        duration: JobDuration.D90,
        expireAt,
        publisherScope: PublicationScope.PLATFORM,
        visibilityScope: JobVisibilityScope.ALL_COMMUNITIES,
        status: JobPostStatus.PUBLISHED,
        publishedAt: new Date(), // P2-74 直发即首次发布
      },
      select: { id: true },
    });
  }

  // M3-04 编辑岗位：商家可编辑未下架且属于自己的岗位（PENDING / PUBLISHED 可编辑，TAKEN_DOWN / EXPIRED 不可编辑）；
  // PUBLISHED 编辑后回退为 PENDING（原有效期内可免付费重发，见 publishPost）；duration 不可改（影响支付与 expireAt）；
  // category（含自定义岗位类型）创建后不可改（防编辑+免付费重发变相换岗推广）；title 2026-11-27 用户决策放开可改（内容安全审核照走）。
  async updatePost(merchantUid: string, postId: string, dto: UpdateJobPostDto, openid?: string) {
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      include: { merchant: { select: { userId: true } } },
    });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    if (post.deletedAt) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND); // M3-07 软删过滤
    if (post.merchant.userId !== merchantUid) {
      throw new BizException(10003, '无权操作该岗位', HttpStatus.FORBIDDEN);
    }
    await this.publicationPolicy.assertOwnerCanManage(merchantUid, post.publisherScope);
    await this.community.assertUserCanParticipate(merchantUid, post.communityId);
    if (post.status === JobPostStatus.TAKEN_DOWN || post.status === JobPostStatus.EXPIRED) {
      throw new BizException(40003, '已下架或已过期岗位不可编辑', HttpStatus.CONFLICT);
    }

    // 分类创建后不可改（P2-77 残留规则）：传同值放行（旧版前端回填后原样提交不受影响），传不同值明确拒绝
    const currentCustom = post.customCategory?.trim() || null;
    const dtoCustom = dto.customCategory?.trim() || null;
    if (
      (dto.category !== undefined && dto.category !== post.category) ||
      (dto.customCategory !== undefined && dtoCustom !== currentCustom) ||
      (dto.isCustomCategory !== undefined && dto.isCustomCategory !== !!currentCustom)
    ) {
      throw new BizException(40003, '岗位分类创建后不可修改', HttpStatus.BAD_REQUEST);
    }

    const customCategory = dto.customCategory?.trim() || null;
    const effectiveCategory = dto.category ?? post.category;
    if (dto.isCustomCategory) {
      if (effectiveCategory !== JobCategory.LONG_TERM) {
        throw new BizException(40003, '自定义岗位类型仅可用于自定义岗位', HttpStatus.BAD_REQUEST);
      }
      if (!customCategory) {
        throw new BizException(40003, '请输入岗位类型', HttpStatus.BAD_REQUEST);
      }
    } else if (customCategory) {
      throw new BizException(40003, '预设岗位类型不可提交自定义岗位类型', HttpStatus.BAD_REQUEST);
    }

    // 内容安全审核（仅校验有改动的文本字段）
    const texts = [
      dto.title,
      dto.description,
      dto.requirements,
      dto.salary,
      dto.location,
      customCategory,
    ]
      .filter((t): t is string => !!t?.trim())
      .map((t) => t.trim());
    await Promise.all(texts.map((t) => this.moderation.checkText(t, openid)));

    // 组装更新数据（只写入 dto 提供的字段）
    const data: Prisma.JobPostUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.requirements !== undefined) data.requirements = dto.requirements || null;
    if (dto.salary !== undefined) {
      data.salary = dto.salary;
      data.salaryAmount = parseSalaryAmount(dto.salary);
    }
    if (dto.location !== undefined) data.location = dto.location;
    // P2-79 去百度地图:编辑模式坐标可选(全或无);传则必须成对 + location 文本非空
    // 城市从新地址重新解析,解析不出保留旧值(不置空,存量城市筛选不丢)
    const hasLocExt = dto.locationLng !== undefined || dto.locationLat !== undefined;
    if (hasLocExt) {
      const effectiveLocation = dto.location ?? post.location;
      if (
        dto.locationLng === undefined ||
        dto.locationLat === undefined ||
        !effectiveLocation.trim()
      ) {
        throw new BizException(40003, '编辑位置信息必须传齐地址与经纬度', HttpStatus.BAD_REQUEST);
      }
      const bd = this.location.gcj02ToBd09(dto.locationLng, dto.locationLat);
      data.locationLng = bd.lng;
      data.locationLat = bd.lat;
      data.locationCity =
        this.location.parseCityFromAddress(effectiveLocation) ?? post.locationCity ?? null;
    }
    if (dto.category !== undefined) {
      data.category = dto.category;
      if (dto.category !== JobCategory.LONG_TERM && dto.customCategory === undefined) {
        data.customCategory = null;
      }
    }
    if (dto.isCustomCategory === false) {
      data.customCategory = null;
    } else if (dto.customCategory !== undefined) {
      data.customCategory = customCategory;
    }
    if (dto.settlement !== undefined) data.settlement = dto.settlement;
    if (dto.workDates !== undefined)
      data.workDates = this.filterWhitelist(dto.workDates, WORK_DATE_VALUES);
    if (dto.workPeriods !== undefined)
      data.workPeriods = this.filterWhitelist(dto.workPeriods, WORK_PERIOD_VALUES);
    if (dto.headcount !== undefined) data.headcount = dto.headcount;
    if (dto.urgent !== undefined) data.urgent = dto.urgent;
    if (dto.online !== undefined) data.online = dto.online;
    if (dto.questions !== undefined) data.questions = dto.questions;

    // PUBLISHED 编辑后回退 PENDING（需重新付费发布）
    const wasPublished = post.status === JobPostStatus.PUBLISHED;
    if (wasPublished) {
      data.status = JobPostStatus.PENDING;
    }

    const updated = await this.prisma.jobPost.update({
      where: { id: postId },
      data: { ...data, updatedAt: new Date() }, // CR-008 编辑刷新更新时间（岗位列表排序键）
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });
    const vo = this.toPostVo(updated, true);
    vo.editedFromStatus = post.status;
    vo.needsRepublish = wasPublished;
    return vo;
  }

  // P2-74 编辑后免付费重新发布：PENDING + 已发布过（publishedAt 非空）+ 原有效期未过 → 直接置 PUBLISHED，不产生支付订单。
  // 时效锚定：不改动 expireAt（保持创建/首次发布时锚定的岗位时限，编辑重发不得顺延）；原有效期已过仍需走付费发布开新窗口。
  async publishPost(uid: string, postId: string) {
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    if (post.deletedAt) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND); // M3-07 软删过滤
    if (post.merchant.userId !== uid) {
      throw new BizException(10003, '无权操作该岗位', HttpStatus.FORBIDDEN);
    }
    await this.publicationPolicy.assertOwnerCanManage(uid, post.publisherScope);
    await this.community.assertUserCanParticipate(uid, post.communityId);
    if (post.status !== JobPostStatus.PENDING) {
      throw new BizException(40004, '仅待发布岗位可执行发布', HttpStatus.CONFLICT);
    }
    if (post.moderationAuthority) {
      throw new BizException(40004, '管理员下架的岗位不可由商家重新发布', HttpStatus.CONFLICT);
    }
    if (!post.publishedAt) {
      throw new BizException(50002, '岗位尚未发布过，需付费发布', HttpStatus.CONFLICT);
    }
    if (post.expireAt && post.expireAt.getTime() <= Date.now()) {
      throw new BizException(40004, '岗位有效期已过，需重新付费发布', HttpStatus.CONFLICT);
    }
    // 联系快照随发布刷新（与支付兑现 fulfillOrder 口径一致）；条件更新防并发/防重
    const updated = await this.prisma.jobPost.updateMany({
      where: {
        id: postId,
        status: JobPostStatus.PENDING,
        deletedAt: null,
        moderationAuthority: null,
      },
      data: {
        status: JobPostStatus.PUBLISHED,
        contactPhoneSnapshot: post.merchant.contactPhone,
        contactWechatSnapshot: post.merchant.contactWechat,
      },
    });
    if (updated.count !== 1) {
      throw new BizException(40004, '岗位状态已变更，请刷新后重试', HttpStatus.CONFLICT);
    }
    return this.toPostVo(await this.refreshPost(postId), true);
  }

  // M3-05 主动下架岗位：仅 PUBLISHED 可下架（PENDING 是草稿无需下架；TAKEN_DOWN/EXPIRED 幂等报错）；保留下架时间。
  async takeDownPost(merchantUid: string, postId: string) {
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      include: { merchant: { select: { userId: true } } },
    });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    if (post.deletedAt) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND); // M3-07 软删过滤
    if (post.merchant.userId !== merchantUid) {
      throw new BizException(10003, '无权操作该岗位', HttpStatus.FORBIDDEN);
    }
    await this.publicationPolicy.assertOwnerCanManage(merchantUid, post.publisherScope);
    await this.community.assertUserCanParticipate(merchantUid, post.communityId);
    if (post.status !== JobPostStatus.PUBLISHED) {
      throw new BizException(
        40004,
        `状态非法流转：${post.status} -> TAKEN_DOWN`,
        HttpStatus.CONFLICT,
      );
    }
    const now = new Date();
    const updated = await this.prisma.jobPost.update({
      where: { id: postId },
      data: { status: JobPostStatus.TAKEN_DOWN, takenDownAt: now },
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });
    return this.toPostVo(updated, true);
  }

  // M3-07 商家硬删草稿：仅 PENDING 状态可删（其它走下架）；软删字段 deletedAt=now；list/get 全链路过滤 deletedAt:null。
  async deletePost(merchantUid: string, postId: string) {
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      include: { merchant: { select: { userId: true } } },
    });
    if (!post || post.deletedAt) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    if (post.merchant.userId !== merchantUid) {
      throw new BizException(10003, '无权操作该岗位', HttpStatus.FORBIDDEN);
    }
    await this.publicationPolicy.assertOwnerCanManage(merchantUid, post.publisherScope);
    await this.community.assertUserCanParticipate(merchantUid, post.communityId);
    if (post.status !== JobPostStatus.PENDING) {
      throw new BizException(
        40004,
        `状态非法流转：${post.status} -> DELETED（非 PENDING 草稿请走下架）`,
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.jobPost.update({
      where: { id: postId },
      data: { deletedAt: new Date() },
    });
    return { deleted: true };
  }

  // M3-07 单岗位数据（曝光/报名/转化率 + 时间范围）：商家仅可查自己岗位；
  // exposureCount 复用 JobView.count（schema 无独立曝光字段，文案与数据偏差已在计划登记）；
  // 不过滤 deletedAt（保留历史数据）：所有权校验用 inline 实现，跳过 assertOwnsPost 的 deletedAt 检查。
  async getPostStats(
    merchantUid: string,
    postId: string,
    range: 'day' | 'week' | 'month' | 'all' | string = 'all',
  ) {
    // 非法 range 回退 all（与 plan §Step 3 一致：range=day|week|month|all，非法值回退 all）
    const safeRange: 'day' | 'week' | 'month' | 'all' =
      range === 'day' || range === 'week' || range === 'month' || range === 'all' ? range : 'all';
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      include: { merchant: { select: { userId: true } } },
    });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    if (post.merchant.userId !== merchantUid) {
      throw new BizException(10003, '无权操作该岗位', HttpStatus.FORBIDDEN);
    }
    // 注意：post.deletedAt 不做 40001 拦截（保留历史 stats）
    const since = rangeToSince(safeRange);
    const baseWhere = since
      ? { jobPostId: postId, createdAt: { gte: since } }
      : { jobPostId: postId };
    const [exposureCount, total, accepted, completed] = await Promise.all([
      this.prisma.jobImpression.count({ where: baseWhere }),
      this.prisma.jobApplication.count({ where: baseWhere }),
      this.prisma.jobApplication.count({ where: { ...baseWhere, status: AppStatus.ACCEPTED } }),
      this.prisma.jobApplication.count({ where: { ...baseWhere, status: AppStatus.DONE } }),
    ]);
    return {
      exposureCount,
      applicationCount: total,
      conversionRate: total > 0 ? Math.round(((accepted + completed) / total) * 100) : 0,
      range: safeRange,
    };
  }

  // M3-08 曝光上报：前端 onShow 批量上报当前可见岗位 ID，按 (postId, userId, hourBucket) 去重
  async recordImpressions(uid: string | null, dto: { postIds: string[] }) {
    // 匿名用户不记录曝光（NULL 不去重）
    if (!uid) return { recorded: 0 };
    try {
      const postIds = [...new Set(dto.postIds)].slice(0, 50);
      if (!postIds.length) return { recorded: 0 };
      // 过滤商家自己的岗位（防止商家刷自己曝光）
      const ownPosts = await this.prisma.jobPost.findMany({
        where: { id: { in: postIds }, merchant: { userId: uid } },
        select: { id: true },
      });
      const ownSet = new Set(ownPosts.map((p) => p.id));
      const validIds = postIds.filter((id) => !ownSet.has(id));
      if (!validIds.length) return { recorded: 0 };
      const hourBucket = Math.floor(Date.now() / 3_600_000);
      const result = await this.prisma.jobImpression.createMany({
        data: validIds.map((postId) => ({ jobPostId: postId, userId: uid!, hourBucket })),
        skipDuplicates: true,
      });
      return { recorded: result.count };
    } catch {
      // 容错：曝光是分析数据，不应阻塞 list 渲染
      return { recorded: 0 };
    }
  }

  // M3-08 重新发布：PUBLISHED / TAKEN_DOWN / EXPIRED → PENDING（强制重付）
  async republishPost(uid: string, postId: string) {
    // assertOwnsPost 含 deletedAt 过滤 + 权限校验
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      include: { merchant: { select: { userId: true } } },
    });
    if (!post || post.deletedAt) {
      throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    }
    if (post.merchant.userId !== uid) {
      throw new BizException(10003, '无权操作该岗位', HttpStatus.FORBIDDEN);
    }
    await this.publicationPolicy.assertOwnerCanManage(uid, post.publisherScope);
    await this.community.assertUserCanParticipate(uid, post.communityId);
    if (post.moderationAuthority) {
      throw new BizException(40004, '管理员下架的岗位不可由商家重新发布', HttpStatus.CONFLICT);
    }
    if (!['PUBLISHED', 'TAKEN_DOWN', 'EXPIRED'].includes(post.status)) {
      throw new BizException(
        40004,
        '状态非法流转：仅已发布/已下架/已过期可重新发布',
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.jobPost.update({
      where: { id: postId },
      data: { status: 'PENDING' },
    });
    return { id: postId, status: 'PENDING' as const, duration: post.duration };
  }

  // 岗位列表：mine=1 商家自己的（含草稿）；否则 PUBLISHED 且未过期
  async listPosts(uid: string, q: JobListQueryDto) {
    const limit = Math.min(50, q.limit ?? 20);
    const discoveryNow = new Date();
    let visibleCommunityId: string | null = null;
    const where: Prisma.JobPostWhereInput = { deletedAt: null }; // M3-07 全链路过滤软删
    const andFilters: Prisma.JobPostWhereInput[] = [];
    if (q.mine === 1) {
      const merchant = await this.prisma.merchant.findUnique({ where: { userId: uid } });
      if (!merchant) throw new BizException(60002, '未入驻商家', HttpStatus.NOT_FOUND);
      if (merchant.status !== MerchantStatus.APPROVED)
        throw new BizException(60003, '商家资质未审核通过', HttpStatus.FORBIDDEN);
      where.merchantId = merchant.id;
      // M3-03 商家岗位状态筛选（仅 mine 模式生效；公开列表硬约束 PUBLISHED+未过期）
      if (q.status) where.status = q.status as JobPostStatus;
    } else {
      where.status = JobPostStatus.PUBLISHED;
      // P27 按商家查询在招岗位（公开口径，受可见性/有效期过滤；返回 total）
      if (q.merchantId) where.merchantId = q.merchantId;
    }
    // P0-17 急招过滤（急招 tab）
    if (q.urgent === 1) where.urgent = true;
    // P0-18 筛选：关键词 / 分类 / 结算 / 地点 / 薪资范围 / 可线上
    const kw = q.keyword?.trim();
    if (kw) {
      andFilters.push({
        OR: [
          { title: { contains: kw, mode: 'insensitive' } },
          { description: { contains: kw, mode: 'insensitive' } },
          { customCategory: { contains: kw, mode: 'insensitive' } },
        ],
      });
    }
    if (q.category) where.category = q.category as JobCategory;
    this.applyDiscoveryFilters(where, q);
    if (q.online === 1) where.online = true;
    if (q.salaryMin !== undefined || q.salaryMax !== undefined) {
      const f: { gte?: number; lte?: number } = {};
      if (q.salaryMin !== undefined) f.gte = q.salaryMin;
      if (q.salaryMax !== undefined) f.lte = q.salaryMax;
      where.salaryAmount = f;
    }
    // 圈子：按圈子过滤岗位；公开列表缺省 = 用户当前圈子，未加入兜底默认圈（读路径不抛 80014）；mine 列表不强过滤
    if (q.mine === 1) {
      if (q.communityId) where.communityId = q.communityId;
    } else {
      const communityId = await this.community.resolveFeedCommunityId(uid, q.communityId);
      visibleCommunityId = communityId;
      andFilters.push(...this.jobVisibility.buildFilters(communityId, discoveryNow));
    }
    if (q.cursor && q.sort !== 'nearest') {
      const cursor = decodeJobListCursor(q.cursor);
      if (!cursor) throwJobListCursorExpired();
      andFilters.push({
        OR: [
          // CR-008 游标比对列同步改 updatedAt（与 orderBy/encode 一致，否则编辑过的岗位跨页重复）
          { updatedAt: { lt: cursor.createdAt } },
          { updatedAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      });
    }
    if (andFilters.length > 0) where.AND = andFilters;

    // P27 按商家查询：返回该商家在招岗位总数（与当前筛选/分页无关，受圈子可见性约束）
    let merchantTotal: number | undefined;
    if (q.merchantId && q.mine !== 1) {
      merchantTotal = await this.prisma.jobPost.count({
        where: {
          merchantId: q.merchantId,
          deletedAt: null,
          status: JobPostStatus.PUBLISHED,
          AND: this.jobVisibility.buildFilters(visibleCommunityId ?? '', discoveryNow),
        },
      });
    }

    // "最近"tab：Haversine 距离排序（仅公开列表，非 mine 模式）
    if (
      q.sort === 'nearest' &&
      q.mine !== 1 &&
      q.userLng !== undefined &&
      q.userLat !== undefined
    ) {
      if (!visibleCommunityId) {
        throw new BizException(40003, '最近岗位仅支持公开列表', HttpStatus.BAD_REQUEST);
      }
      return this.listPostsNearest(q, where, limit, visibleCommunityId, discoveryNow, merchantTotal);
    }

    const posts = await this.prisma.jobPost.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], // CR-008 岗位列表按更新时间（商家编辑过的岗位浮上来）
      take: limit + 1,
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });
    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const cursorPost = slice.at(-1);
    const nextCursor = hasMore && cursorPost ? encodeJobListCursor(cursorPost) : null;

    // M3-06 mine 模式：每岗附带待处理报名数（独立 groupBy，避免 N+1）
    let pendingMap = new Map<string, number>();
    if (q.mine === 1 && slice.length > 0) {
      const groups = await this.prisma.jobApplication.groupBy({
        by: ['jobPostId'],
        where: { jobPostId: { in: slice.map((p) => p.id) }, status: AppStatus.PENDING },
        _count: { _all: true },
      });
      pendingMap = new Map(groups.map((g) => [g.jobPostId, g._count._all]));
    }

    const tutorContact = await this.resolveCommunityOwnerContact(slice, visibleCommunityId);

    return {
      list: slice.map((p) => ({
        ...this.toPostVo(p, false, tutorContact),
        pendingApplicationCount: q.mine === 1 ? (pendingMap.get(p.id) ?? 0) : undefined,
      })),
      nextCursor,
      hasMore,
      ...(merchantTotal !== undefined ? { total: merchantTotal } : {}),
    };
  }

  // "最近"tab：Haversine 距离排序（GCJ-02 用户坐标 → BD-09 转换 → 与岗位 BD-09 坐标算距离）
  private async listPostsNearest(
    q: JobListQueryDto,
    baseWhere: Prisma.JobPostWhereInput,
    limit: number,
    communityId: string,
    now: Date,
    merchantTotal?: number,
  ) {
    const cursor = q.cursor ? decodeNearestJobListCursor(q.cursor) : null;
    if (q.cursor && !cursor) throwJobListCursorExpired();
    const { userLng, userLat } = q;
    if (userLng === undefined || userLat === undefined) {
      throw new BizException(40003, '最近岗位需要当前位置', HttpStatus.BAD_REQUEST);
    }

    // 坐标转换
    // P2-79:GCJ-02 → BD-09 本地公式(同步,无 API);Haversine/游标/渐进半径逻辑零改动
    const bd = this.location.gcj02ToBd09(userLng, userLat);
    // 仅查有坐标的岗位（无坐标不纳入最近排序）
    const where: Prisma.JobPostWhereInput = {
      ...baseWhere,
      locationLng: { not: null },
      locationLat: { not: null },
    };
    const baseConditions: Prisma.Sql[] = [
      Prisma.sql`"jp"."status" = 'PUBLISHED'::"JobPostStatus"`,
      Prisma.sql`"jp"."deleted_at" IS NULL`,
      Prisma.sql`"jp"."location_lng" IS NOT NULL`,
      Prisma.sql`"jp"."location_lat" IS NOT NULL`,
      Prisma.sql`("jp"."expire_at" IS NULL OR "jp"."expire_at" > ${now})`,
      Prisma.sql`(
        "jp"."visibility_scope" = CAST(
          ${JobVisibilityScope.ALL_COMMUNITIES} AS "JobVisibilityScope"
        )
        OR (
          "jp"."community_id" = ${communityId}
          AND EXISTS (
            SELECT 1
            FROM "communities" AS "c"
            WHERE "c"."id" = "jp"."community_id"
              AND "c"."status" = CAST(
                ${CommunityStatus.ACTIVE} AS "CommunityStatus"
              )
          )
        )
      )`,
    ];
    const keyword = q.keyword?.trim();
    if (keyword) {
      const pattern = `%${keyword}%`;
      baseConditions.push(Prisma.sql`(
        "jp"."title" ILIKE ${pattern}
        OR "jp"."description" ILIKE ${pattern}
        OR "jp"."custom_category" ILIKE ${pattern}
      )`);
    }
    if (q.category) {
      baseConditions.push(Prisma.sql`"jp"."category" = CAST(${q.category} AS "JobCategory")`);
    }
    if (q.settlement) {
      baseConditions.push(Prisma.sql`"jp"."settlement" = CAST(${q.settlement} AS "Settlement")`);
    }
    if (q.location?.trim()) {
      baseConditions.push(Prisma.sql`"jp"."location" ILIKE ${`%${q.location.trim()}%`}`);
    }
    if (q.city?.trim()) {
      const city = this.location.normalizeAdministrativeName(q.city);
      baseConditions.push(Prisma.sql`"jp"."location_city" ILIKE ${`%${city}%`}`);
    }
    if (q.salaryMin !== undefined) {
      baseConditions.push(Prisma.sql`"jp"."salary_amount" >= ${q.salaryMin}`);
    }
    if (q.salaryMax !== undefined) {
      baseConditions.push(Prisma.sql`"jp"."salary_amount" <= ${q.salaryMax}`);
    }
    if (q.urgent === 1) {
      baseConditions.push(Prisma.sql`"jp"."urgent" = TRUE`);
    }
    if (q.online === 1) {
      baseConditions.push(Prisma.sql`"jp"."online" = TRUE`);
    }
    if (q.merchantId) {
      baseConditions.push(Prisma.sql`"jp"."merchant_id" = ${q.merchantId}`);
    }

    const distance = Prisma.sql`
      ROUND((
        6371 * 2 * ASIN(
          SQRT(
            LEAST(
              1.0,
              POWER(
                SIN(RADIANS(("jp"."location_lat"::double precision - ${bd.lat}) / 2)),
                2
              )
              + COS(RADIANS(${bd.lat}))
                * COS(RADIANS("jp"."location_lat"::double precision))
                * POWER(
                  SIN(RADIANS(("jp"."location_lng"::double precision - ${bd.lng}) / 2)),
                  2
                )
            )
          )
        )
      )::numeric, 1)::double precision
    `;
    const cursorFilter = cursor
      ? Prisma.sql`WHERE (
          "distance" > ${cursor.distance}
          OR ("distance" = ${cursor.distance} AND "id" > ${cursor.id})
        )`
      : Prisma.empty;
    const minimumRadius = (cursor?.distance ?? 0) + DISTANCE_ROUNDING_MARGIN_KM;
    const matchingRadiusIndex = NEAREST_SEARCH_RADII_KM.findIndex(
      (radius) => radius > minimumRadius,
    );
    const startIndex =
      matchingRadiusIndex >= 0 ? matchingRadiusIndex : NEAREST_SEARCH_RADII_KM.length - 1;
    let rankedRows: NearestJobRow[] = [];
    for (let index = startIndex; index < NEAREST_SEARCH_RADII_KM.length; index += 1) {
      const radius = NEAREST_SEARCH_RADII_KM[index];
      if (radius === undefined) break;
      const conditions = [
        ...baseConditions,
        ...buildNearestBoundingConditions(bd.lng, bd.lat, radius),
      ];
      rankedRows = await this.prisma.$queryRaw<NearestJobRow[]>(Prisma.sql`
        WITH "ranked_jobs" AS (
          SELECT "jp"."id" AS "id", ${distance} AS "distance"
          FROM "job_posts" AS "jp"
          WHERE ${Prisma.join(conditions, ' AND ')}
        )
        SELECT "id", "distance"
        FROM "ranked_jobs"
        ${cursorFilter}
        ORDER BY "distance" ASC, "id" ASC
        LIMIT ${limit + 1}
      `);
      const boundary = rankedRows[limit];
      const safelyFilled =
        boundary !== undefined && Number(boundary.distance) <= radius - DISTANCE_ROUNDING_MARGIN_KM;
      if (safelyFilled || index === NEAREST_SEARCH_RADII_KM.length - 1) break;
    }
    const available = rankedRows.map((row) => ({
      id: row.id,
      _distance: Number(row.distance),
    }));
    const hasMore = available.length > limit;
    const slice = available.slice(0, limit);
    const cursorPost = slice.at(-1);
    const nextCursor = hasMore && cursorPost ? encodeNearestJobListCursor(cursorPost) : null;
    const pageIds = slice.map((post) => post.id);
    const posts =
      pageIds.length > 0
        ? await this.prisma.jobPost.findMany({
            where: { ...where, id: { in: pageIds } },
            include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
          })
        : [];
    const postById = new Map(posts.map((post) => [post.id, post]));
    const tutorContact = await this.resolveCommunityOwnerContact(posts, communityId);
    const list: Array<JobPostVo & { distance: number }> = [];
    for (const candidate of slice) {
      const post = postById.get(candidate.id);
      if (!post) continue;
      list.push({
        ...this.toPostVo(post, false, tutorContact),
        distance: candidate._distance,
      });
    }

    return {
      list,
      nextCursor,
      hasMore,
      ...(merchantTotal !== undefined ? { total: merchantTotal } : {}),
    };
  }

  async getPost(id: string, actorId = '') {
    const post = await this.prisma.jobPost.findUnique({
      where: { id },
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });
    if (!post || post.deletedAt) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND); // M3-07 软删过滤
    const isOwner = !!actorId && post.merchant.userId === actorId;
    const isExternalTutorPost = this.tutorJobPolicy.isExternalTutorPost(post);
    const isUnavailable =
      post.status !== JobPostStatus.PUBLISHED ||
      (post.expireAt !== null && post.expireAt <= new Date());
    if (isExternalTutorPost && isUnavailable && !isOwner) {
      throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    }
    let visibleCommunityId: string | null = null;
    if (!isOwner) {
      const communityId = await this.community.resolveFeedCommunityId(actorId);
      visibleCommunityId = communityId;
      const visiblePost = await this.prisma.jobPost.findFirst({
        where: {
          id,
          deletedAt: null,
          AND: this.jobVisibility.buildFilters(communityId),
        },
        select: { id: true },
      });
      if (!visiblePost) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    }
    const application =
      actorId && !isOwner
        ? await this.prisma.jobApplication.findUnique({
            where: { jobPostId_userId: { jobPostId: id, userId: actorId } },
            select: { id: true, status: true, conversation: { select: { id: true } } },
          })
        : null;
    const tutorContact = await this.resolveCommunityOwnerContact([post], visibleCommunityId);
    return {
      ...this.toPostVo(post, isOwner || !!application, tutorContact),
      myApplication: application
        ? {
            id: application.id,
            status: application.status,
            conversationId: application.conversation?.id ?? null,
          }
        : null,
    };
  }

  // P2-16 记录浏览事件（用于商家看板统计）
  async recordView(uid: string, postId: string) {
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      select: { id: true, publisherScope: true, communityId: true },
    });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    await this.prisma.jobView.create({ data: { jobPostId: postId, userId: uid } });
    return { recorded: true };
  }

  /**
   * P24-10 兼职浏览历史（GET /job-posts/views）：
   * 当前登录求职者最近浏览岗位，复用 JobView 表（无 schema 变更）：
   * - 按 jobPostId 去重，保留最近一次浏览时间，按浏览时间倒序分页（page/pageSize）；
   * - 仅返回当前仍可见的岗位（PUBLISHED + 未软删 + 未过期 + 当前圈子可见性口径），已下架/过期岗位不返回；
   * - 脱敏：仅输出岗位卡字段（标题/薪资/地点/商家名等），不返回联系方式/报名问题等敏感信息。
   */
  async listJobViewHistory(uid: string, q: JobViewsQueryDto = {}): Promise<JobViewHistoryResult> {
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, q.pageSize ?? 20));
    const groups = await this.prisma.jobView.groupBy({
      by: ['jobPostId'],
      where: { userId: uid },
      _max: { createdAt: true },
    });
    if (groups.length === 0) return { list: [], total: 0, page, pageSize };

    const now = new Date();
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const ids = groups.map((g) => g.jobPostId);
    const posts = await this.prisma.jobPost.findMany({
      where: {
        id: { in: ids },
        deletedAt: null,
        status: JobPostStatus.PUBLISHED,
        AND: this.jobVisibility.buildFilters(communityId, now),
      },
      select: {
        id: true,
        title: true,
        salary: true,
        location: true,
        category: true,
        customCategory: true,
        urgent: true,
        online: true,
        expireAt: true,
        duration: true,
        publisherName: true,
        merchant: { select: { shopName: true } },
      },
    });
    const postMap = new Map(posts.map((p) => [p.id, p]));
    const items = groups
      .map((g) => ({
        jobPostId: g.jobPostId,
        viewedAt: g._max.createdAt ?? new Date(0),
        post: postMap.get(g.jobPostId),
      }))
      .filter((item): item is typeof item & { post: NonNullable<typeof item.post> } => !!item.post)
      .sort(
        (a, b) =>
          b.viewedAt.getTime() - a.viewedAt.getTime() || a.jobPostId.localeCompare(b.jobPostId),
      );
    const total = items.length;
    const slice = items.slice((page - 1) * pageSize, page * pageSize);
    const list: JobViewHistoryItemVo[] = slice.map(({ jobPostId, viewedAt, post }) => ({
      jobId: jobPostId,
      viewedAt: viewedAt.toISOString(),
      title: post.title,
      salary: post.salary,
      merchantShopName: post.publisherName ?? post.merchant?.shopName ?? '',
      location: post.location,
      category: post.category,
      customCategory: post.customCategory ?? null,
      urgent: post.urgent,
      online: post.online,
      expireAt: post.expireAt ? post.expireAt.toISOString() : null,
      validityText:
        post.expireAt === null ? '长期有效' : post.duration === JobDuration.D90 ? '90天' : '30天',
    }));
    return { list, total, page, pageSize };
  }

  // P2-15 精品岗位列表（status=PUBLISHED + featured=true，按 featuredAt 倒序）
  async listFeatured(uid: string, limit = 20) {
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const posts = await this.prisma.jobPost.findMany({
      where: {
        status: 'PUBLISHED',
        featured: true,
        deletedAt: null,
        AND: this.jobVisibility.buildFilters(communityId),
      }, // M3-07 软删过滤
      orderBy: [{ featuredAt: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(50, Math.max(1, limit)),
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });
    const tutorContact = await this.resolveCommunityOwnerContact(posts, communityId);
    return posts.map((p) => this.toPostVo(p, false, tutorContact));
  }

  // P2-16 商家招聘数据看板：浏览 / 报名 / 录用 / 完成 / 转化率 + 时间范围筛选
  async getMerchantDashboard(merchantUid: string, range: 'day' | 'week' | 'month' | 'all' = 'all') {
    const merchant = await this.prisma.merchant.findUnique({ where: { userId: merchantUid } });
    if (!merchant) throw new BizException(60002, '未入驻商家', HttpStatus.NOT_FOUND);
    if (merchant.status !== MerchantStatus.APPROVED)
      throw new BizException(60003, '商家资质未审核通过', HttpStatus.FORBIDDEN);
    const since = rangeToSince(range);
    const baseWhere = since
      ? { jobPost: { merchantId: merchant.id }, createdAt: { gte: since } }
      : { jobPost: { merchantId: merchant.id } };
    const [viewCount, total, pending, accepted, completed, rejected, cancelled] = await Promise.all(
      [
        this.prisma.jobView.count({ where: baseWhere }),
        this.prisma.jobApplication.count({ where: baseWhere }),
        this.prisma.jobApplication.count({ where: { ...baseWhere, status: 'PENDING' } }),
        this.prisma.jobApplication.count({ where: { ...baseWhere, status: 'ACCEPTED' } }),
        this.prisma.jobApplication.count({ where: { ...baseWhere, status: 'DONE' } }),
        this.prisma.jobApplication.count({ where: { ...baseWhere, status: 'REJECTED' } }),
        this.prisma.jobApplication.count({ where: { ...baseWhere, status: 'CANCELLED' } }),
      ],
    );
    return {
      viewCount,
      applicationCount: total,
      pendingCount: pending,
      acceptedCount: accepted,
      completedCount: completed,
      rejectedCount: rejected,
      cancelledCount: cancelled,
      conversionRate: total > 0 ? Math.round(((accepted + completed) / total) * 100) : 0,
      range,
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

  // P0-19 举报岗位 -> 创建 ModerationRecord（targetType=job_post，管理员审核队列可见）；P1-27 记录举报人
  async report(uid: string, postId: string, reason?: string) {
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      select: { id: true, publisherScope: true, communityId: true },
    });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    const finalReason = await this.checkReportReason(uid, reason);
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'job_post',
        targetId: postId,
        reason: finalReason || '用户举报',
        reporterId: uid,
        targetPublisherScope: post.publisherScope,
        targetCommunityId: post.communityId,
      },
    });
    return { reported: true };
  }

  // P1-27 举报商家（targetType=merchant）
  async reportMerchant(uid: string, merchantId: string, reason?: string) {
    const merchant = await this.prisma.merchant.findUnique({
      where: { id: merchantId },
      select: { id: true },
    });
    if (!merchant) throw new BizException(60002, '商家不存在', HttpStatus.NOT_FOUND);
    const finalReason = await this.checkReportReason(uid, reason);
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'merchant',
        targetId: merchantId,
        reason: finalReason || '用户举报商家',
        reporterId: uid,
        targetPublisherScope: PublicationScope.PLATFORM,
      },
    });
    return { reported: true };
  }

  // P1-27 报名投诉（targetType=application；仅报名当事人：学生本人或岗位所属商家）
  async reportApplication(uid: string, appId: string, reason?: string) {
    const app = await this.prisma.jobApplication.findUnique({
      where: { id: appId },
      include: {
        jobPost: {
          select: {
            merchantId: true,
            publisherScope: true,
            communityId: true,
            merchant: { select: { userId: true } },
          },
        },
      },
    });
    if (!app) throw new BizException(40001, '报名记录不存在', HttpStatus.NOT_FOUND);
    const isStudent = app.userId === uid;
    const isMerchant = app.jobPost.merchant?.userId === uid;
    if (!isStudent && !isMerchant) {
      throw new BizException(10003, '仅报名当事人可投诉', HttpStatus.FORBIDDEN);
    }
    const finalReason = await this.checkReportReason(uid, reason);
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'application',
        targetId: appId,
        reason: finalReason || '报名投诉',
        reporterId: uid,
        targetPublisherScope: app.jobPost.publisherScope,
        targetCommunityId: app.jobPost.communityId,
      },
    });
    return { reported: true };
  }

  // 用户报名：防重（@@unique），岗位须 PUBLISHED 且未过期；P0-21 可附简历 + 回答问题
  async apply(uid: string, postId: string, dto: ApplyDto = {}) {
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      include: { merchant: { select: { userId: true } } },
    });
    if (!post) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    if (post.status !== JobPostStatus.PUBLISHED) throw new BizException(40003, '岗位已下架');
    if (post.applyMode === JobApplyMode.CONTACT_ONLY) {
      throw new BizException(40003, '该岗位仅支持联系发布方报名', HttpStatus.BAD_REQUEST);
    }
    if (post.expireAt && post.expireAt.getTime() < Date.now())
      throw new BizException(40003, '岗位已过期');
    const communityId = await this.community.getActiveCommunityId(uid);
    await this.community.assertUserCanParticipate(uid, communityId);
    const visiblePost = await this.prisma.jobPost.findFirst({
      where: {
        id: postId,
        deletedAt: null,
        AND: this.jobVisibility.buildFilters(communityId),
      },
      select: { id: true },
    });
    if (!visiblePost) {
      throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    }

    // P0-21 报名问题校验：有问题则必答且数量一致
    const questions = post.questions ?? [];
    let answersJson: { question: string; answer: string }[] | null = null;
    if (questions.length > 0) {
      const answers = dto.answers ?? [];
      if (answers.length !== questions.length || answers.some((a) => !a || !a.trim())) {
        throw new BizException(40006, '请完整回答报名问题', HttpStatus.BAD_REQUEST);
      }
      answersJson = questions.map((q, i) => ({ question: q, answer: answers[i]!.trim() }));
    }

    // P0-21 简历校验：如提供 resumeId 须为本人简历
    let resumeId: string | null = null;
    let resumeSnapshot: Prisma.InputJsonValue | undefined;
    if (dto.resumeId) {
      const resume = await this.prisma.resume.findUnique({ where: { id: dto.resumeId } });
      if (!resume || resume.userId !== uid) {
        throw new BizException(40006, '简历无效', HttpStatus.BAD_REQUEST);
      }
      resumeId = resume.id;
      resumeSnapshot = {
        name: resume.name,
        phone: resume.phone,
        selfIntro: resume.selfIntro,
        skills: resume.skills,
        availabilities: resume.availabilities,
        experience: resume.experience,
        updatedAt: resume.updatedAt.toISOString(),
      };
    }

    try {
      const app = await this.prisma.jobApplication.create({
        data: {
          jobPostId: postId,
          userId: uid,
          status: AppStatus.PENDING,
          resumeId,
          resumeSnapshot,
          answers: answersJson ?? undefined,
          phoneAuth: dto.phoneAuth === true,
        },
        include: { jobPost: { select: { title: true } } },
      });
      // 通知商家有新报名
      if (post.merchant) {
        await this.notification.create({
          userId: post.merchant.userId,
          type: NotificationType.JOB_APPLY,
          title: '新报名',
          content: '有新用户报名了你的岗位',
          targetType: 'job_post',
          targetId: postId,
          job: { title: post.title },
        });
      }
      return this.toAppVo(app);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(40002, '已报名过该岗位', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  // 商家查某岗位报名（需岗位属于该商家）；P0-21 附带简历快照
  async listApplications(uid: string, postId: string) {
    await this.assertOwnsPost(uid, postId);
    const apps = await this.prisma.jobApplication.findMany({
      where: { jobPostId: postId },
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { nickname: true } }, jobPost: { select: { title: true } } },
    });
    const resumeIds = [...new Set(apps.map((a) => a.resumeId).filter((id): id is string => !!id))];
    const resumes =
      resumeIds.length > 0
        ? await this.prisma.resume.findMany({
            where: { id: { in: resumeIds } },
            select: { id: true, name: true, phone: true, selfIntro: true, skills: true },
          })
        : [];
    const resumeMap = new Map(resumes.map((r) => [r.id, r]));
    return apps.map((a) =>
      this.toAppVo(a, a.resumeId ? (resumeMap.get(a.resumeId) ?? null) : null),
    );
  }

  // 用户自己的报名
  async listMyApplications(uid: string) {
    const apps = await this.prisma.jobApplication.findMany({
      where: { userId: uid },
      orderBy: { createdAt: 'desc' },
      include: { jobPost: { select: { title: true, merchant: { select: { shopName: true } } } } },
    });
    return apps.map((a) => this.toAppVo(a));
  }

  // P1-23 用户取消未处理报名：仅 app.userId，仅 PENDING，PENDING -> CANCELLED；通知商家
  async cancel(uid: string, appId: string) {
    const app = await this.prisma.jobApplication.findUnique({
      where: { id: appId },
      include: {
        jobPost: {
          select: {
            id: true,
            title: true,
            merchantId: true,
            merchant: { select: { userId: true } },
          },
        },
      },
    });
    if (!app) throw new BizException(40001, '报名记录不存在', HttpStatus.NOT_FOUND);
    if (app.userId !== uid) {
      throw new BizException(10003, '无权操作此报名', HttpStatus.FORBIDDEN);
    }
    if (app.status !== AppStatus.PENDING) {
      throw new BizException(
        40004,
        `状态非法流转：${app.status} -> CANCELLED`,
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.jobApplication.update({
      where: { id: appId },
      data: { status: AppStatus.CANCELLED },
    });
    if (app.jobPost.merchant) {
      await this.notification.create({
        userId: app.jobPost.merchant.userId,
        type: NotificationType.JOB_APPLY, // 复用申请模板，content 区分
        title: '报名已取消',
        content: `用户已取消对岗位「${app.jobPost.title}」的报名`,
        targetType: 'job_post',
        targetId: app.jobPost.id,
        job: { title: app.jobPost.title },
      });
    }
    const refreshed = await this.prisma.jobApplication.findUnique({
      where: { id: appId },
      include: { user: { select: { nickname: true } }, jobPost: { select: { title: true } } },
    });
    return this.toAppVo(refreshed!);
  }

  // 状态流转：accept(PENDING->ACCEPTED，商家) / reject(PENDING->REJECTED，商家) / complete(ACCEPTED->DONE，商家或学生)
  async transition(uid: string, appId: string, action: 'accept' | 'complete' | 'reject') {
    const app = await this.prisma.jobApplication.findUnique({
      where: { id: appId },
      include: { jobPost: { select: { id: true, merchantId: true, title: true } } },
    });
    if (!app) throw new BizException(40001, '报名记录不存在', HttpStatus.NOT_FOUND);

    if (action === 'accept' || action === 'reject') {
      // 录用/拒绝：仅商家
      await this.assertOwnsPost(uid, app.jobPost.id);
      if (app.status !== AppStatus.PENDING) {
        const next = action === 'accept' ? 'ACCEPTED' : 'REJECTED';
        throw new BizException(
          40004,
          `状态非法流转：${app.status} -> ${next}`,
          HttpStatus.CONFLICT,
        );
      }
      if (action === 'accept') {
        await this.prisma.jobApplication.update({
          where: { id: appId },
          data: { status: AppStatus.ACCEPTED },
        });
        await this.notification.create({
          userId: app.userId,
          type: NotificationType.JOB_ACCEPT,
          title: '报名已录用',
          content: `商家已录用你对岗位「${app.jobPost.title}」的报名`,
          targetType: 'application',
          targetId: appId,
          job: { title: app.jobPost.title },
        });
      } else {
        // P1-24 未录用通知：站内通知 + 订阅消息模板路由已通
        await this.prisma.jobApplication.update({
          where: { id: appId },
          data: { status: AppStatus.REJECTED },
        });
        await this.notification.create({
          userId: app.userId,
          type: NotificationType.JOB_REJECT,
          title: '报名未录用',
          content: `商家未录用你对岗位「${app.jobPost.title}」的报名`,
          targetType: 'application',
          targetId: appId,
          job: { title: app.jobPost.title },
        });
      }
    } else {
      // complete：商家（拥有岗位）或学生（app.userId）
      const isOwner = await this.ownsPost(uid, app.jobPost.id);
      if (!isOwner && app.userId !== uid) {
        throw new BizException(10003, '无权操作', HttpStatus.FORBIDDEN);
      }
      if (app.status !== AppStatus.ACCEPTED) {
        throw new BizException(40004, `状态非法流转：${app.status} -> DONE`, HttpStatus.CONFLICT);
      }
      await this.prisma.jobApplication.update({
        where: { id: appId },
        data: { status: AppStatus.DONE },
      });
      await this.notification.create({
        userId: app.userId,
        type: NotificationType.JOB_COMPLETE,
        title: '岗位已完成',
        content: '商家已标记完成，可以去评价',
        targetType: 'application',
        targetId: appId,
        job: { title: app.jobPost.title },
      });
    }
    const refreshed = await this.prisma.jobApplication.findUnique({
      where: { id: appId },
      include: { user: { select: { nickname: true } }, jobPost: { select: { title: true } } },
    });
    return this.toAppVo(refreshed!);
  }

  // P0-23 批量录用/拒绝（商家须拥有岗位；逐条复用 transition 校验，失败跳过并记录）
  async batchTransition(uid: string, postId: string, ids: string[], action: 'accept' | 'reject') {
    await this.assertOwnsPost(uid, postId);
    const results: Array<{ id: string; ok: boolean; status?: string; error?: string }> = [];
    for (const id of ids) {
      try {
        const r = await this.transition(uid, id, action);
        results.push({ id, ok: true, status: r.status });
      } catch (e) {
        results.push({ id, ok: false, error: (e as Error).message });
      }
    }
    return { processed: results };
  }

  // 评价：direction=stu_to_merchant 走原学生评商家路径（P1-25）；direction=merchant_to_stu 为商家评学生（P1-26）
  async review(
    uid: string,
    appId: string,
    dto: CreateReviewDto,
    openid?: string,
    direction = 'stu_to_merchant',
  ) {
    const isMerchantReview = direction === 'merchant_to_stu';
    const app = await this.prisma.jobApplication.findUnique({
      where: { id: appId },
      include: { jobPost: { select: { id: true, merchantId: true, title: true } } },
    });
    if (!app) throw new BizException(40001, '报名记录不存在', HttpStatus.NOT_FOUND);
    if (isMerchantReview) {
      await this.assertOwnsPost(uid, app.jobPost.id);
    } else if (app.userId !== uid) {
      throw new BizException(10003, '无权评价', HttpStatus.FORBIDDEN);
    }
    if (app.status !== AppStatus.DONE) {
      throw new BizException(40005, '岗位未完成，不能评价', HttpStatus.CONFLICT);
    }
    await this.moderation.checkText(dto.content, openid);
    try {
      const r = await this.prisma.jobReview.create({
        data: {
          applicationId: appId,
          rating: dto.rating,
          content: dto.content,
          reviewerId: isMerchantReview ? uid : app.userId,
          direction,
        },
      });
      // 商家评完学生通知学生
      if (isMerchantReview) {
        await this.notification.create({
          userId: app.userId,
          type: NotificationType.JOB_REVIEW_FROM_MERCHANT,
          title: '商家已评价',
          content: `商家对你此次兼职「${app.jobPost.title}」给出了 ${dto.rating} 星评价`,
          targetType: 'application',
          targetId: appId,
        });
      }
      return this.toReviewVo(r, isMerchantReview ? uid : app.userId);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(40005, '已评价过', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  // 商家评学生：仅商家拥有岗位 + DONE + 未评过（应用 applicationId 唯一约束）
  async reviewByMerchant(uid: string, appId: string, dto: CreateReviewDto, openid?: string) {
    return this.review(uid, appId, dto, openid, 'merchant_to_stu');
  }

  async listReviews(postId: string) {
    const reviews = await this.prisma.jobReview.findMany({
      where: { application: { jobPostId: postId } },
      orderBy: { createdAt: 'desc' },
      include: {
        application: { select: { userId: true, user: { select: { nickname: true } } } },
      },
    });
    return reviews.map((r) => this.toReviewVo(r, r.application.userId));
  }

  private applyDiscoveryFilters(
    where: Prisma.JobPostWhereInput,
    filter: Pick<JobListQueryDto, 'settlement' | 'location' | 'city'>,
  ) {
    if (filter.settlement) where.settlement = filter.settlement as Settlement;
    if (filter.location?.trim()) {
      where.location = { contains: filter.location.trim(), mode: 'insensitive' };
    }
    if (filter.city?.trim()) {
      where.locationCity = {
        contains: this.location.normalizeAdministrativeName(filter.city),
        mode: 'insensitive',
      };
    }
  }

  // 推荐：基于用户最近报名的 location + 多样性打分；无历史退回按时间倒序 top 20
  async recommend(uid: string, q: JobRecommendQueryDto) {
    const RECENT_LIMIT = 5;
    const RESULT_LIMIT = 20;

    // 1) 取用户最近 5 个报名（含岗位 location）
    const recentApps = await this.prisma.jobApplication.findMany({
      where: { userId: uid },
      orderBy: { createdAt: 'desc' },
      take: RECENT_LIMIT,
      include: { jobPost: { select: { location: true, merchantId: true } } },
    });

    // 2) 候选池：仅当前圈或全圈可见、PUBLISHED 且未过期，筛选后按时间倒序，限 100 条
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const where: Prisma.JobPostWhereInput = {
      status: JobPostStatus.PUBLISHED,
      deletedAt: null, // M3-07 软删过滤
      AND: this.jobVisibility.buildFilters(communityId),
    };
    this.applyDiscoveryFilters(where, q);
    const candidates = await this.prisma.jobPost.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });

    const tutorContact = await this.resolveCommunityOwnerContact(candidates, communityId);

    // 3) 无报名历史 → 退回按时间倒序 top RESULT_LIMIT
    if (recentApps.length === 0) {
      return candidates.slice(0, RESULT_LIMIT).map((p) => this.toPostVo(p, false, tutorContact));
    }

    // 4) 打分
    const recentLocations = new Set(
      recentApps.map((a) => a.jobPost?.location).filter((l): l is string => !!l),
    );
    const recentCities = new Set(
      recentApps
        .map((a) => a.jobPost?.location?.split(/[\s,，]/)[0])
        .filter((c): c is string => !!c && c.length > 0),
    );
    const recentMerchants = new Set(
      recentApps.map((a) => a.jobPost?.merchantId).filter((m): m is string => !!m),
    );

    const scored = candidates.map((p) => {
      let score = 0;
      if (recentLocations.has(p.location)) score += 5;
      const city = p.location.split(/[\s,，]/)[0];
      if (city && recentCities.has(city)) score += 3;
      if (!recentMerchants.has(p.merchantId)) score += 1;
      return { post: p, score };
    });

    // 5) 按 score desc + createdAt desc 排序，取 top RESULT_LIMIT
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.post.createdAt.getTime() - a.post.createdAt.getTime();
    });
    return scored.slice(0, RESULT_LIMIT).map((s) => this.toPostVo(s.post, false, tutorContact));
  }

  // P2-79 去百度地图:区域筛选 facets —— 有岗城市聚合(归一合并存量「北京/北京市」混存)+ 可选城市全量区县列表。
  // 与列表同口径(resolveFeedCommunityId + jobVisibility),不透传 communityId,保证面板城市在列表能筛出岗。
  async getLocationFacets(
    uid: string,
    city?: string,
  ): Promise<{
    cities: Array<{ city: string; count: number }>;
    city?: string;
    districts?: string[];
  }> {
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const groups = await this.prisma.jobPost.groupBy({
      by: ['locationCity'],
      where: {
        status: JobPostStatus.PUBLISHED,
        deletedAt: null, // M3-07 软删过滤
        locationCity: { not: null },
        AND: this.jobVisibility.buildFilters(communityId),
      },
      _count: { _all: true },
    });
    // 归一合并:同城市不同写法归并为一个 chip;展示名取更长的原始值(「北京市」优先于「北京」,确定性)
    const merged = new Map<string, { city: string; count: number }>();
    for (const g of groups) {
      const raw = g.locationCity;
      if (!raw) continue;
      const key = this.location.normalizeAdministrativeName(raw);
      const hit = merged.get(key);
      if (hit) {
        hit.count += g._count._all;
        if (raw.length > hit.city.length) hit.city = raw;
      } else {
        merged.set(key, { city: raw, count: g._count._all });
      }
    }
    // 排序:count desc,同数中文序(localeCompare 拼音)
    const cities = Array.from(merged.values()).sort((a, b) =>
      a.count !== b.count ? b.count - a.count : a.city.localeCompare(b.city, 'zh-Hans-CN'),
    );
    const result: { cities: Array<{ city: string; count: number }>; city?: string; districts?: string[] } = {
      cities,
    };
    if (city?.trim()) {
      result.city = city.trim();
      // 本地数据包全量区县(无岗区县也可作筛选项)
      result.districts = this.location.listDistricts(city.trim());
    }
    return result;
  }

  private async assertOwnsPost(uid: string, postId: string) {
    if (!(await this.ownsPost(uid, postId))) {
      throw new BizException(10003, '无权操作该岗位', HttpStatus.FORBIDDEN);
    }
  }

  private async ownsPost(uid: string, postId: string): Promise<boolean> {
    const post = await this.prisma.jobPost.findUnique({
      where: { id: postId },
      include: { merchant: { select: { userId: true } } },
    });
    if (!post || post.deletedAt) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND); // M3-07 软删过滤
    return post.merchant.userId === uid;
  }

  private async refreshPost(id: string) {
    const p = await this.prisma.jobPost.findUnique({
      where: { id },
      include: { merchant: { select: MERCHANT_CONTACT_SELECT } },
    });
    if (!p) throw new BizException(40001, '岗位不存在', HttpStatus.NOT_FOUND);
    return p;
  }

  toPostVo(
    p: {
      id: string;
      merchantId: string;
      title: string;
      description: string;
      requirements: string | null;
      contactPhoneSnapshot?: string | null;
      contactWechatSnapshot?: string | null;
      salary: string;
      salaryAmount: number | null;
      location: string;
      locationLng?: { toString(): string } | null;
      locationLat?: { toString(): string } | null;
      locationCity?: string | null;
      category: JobCategory | null;
      customCategory?: string | null;
      settlement: Settlement | null;
      workDates: string[];
      workPeriods: string[];
      headcount: number;
      urgent: boolean;
      featured?: boolean;
      online: boolean;
      questions: string[];
      duration: JobDuration;
      expireAt: Date | null;
      visibilityScope?: JobVisibilityScope;
      publisherScope?: PublicationScope;
      applyMode?: JobApplyMode;
      publisherName?: string | null;
      status: JobPostStatus;
      takenDownAt?: Date | null;
      publishedAt?: Date | null; // P2-74 首次发布时间（null=从未发布过）
      deletedAt?: Date | null; // M3-07 软删字段
      createdAt: Date;
      updatedAt?: Date; // CR-008（存量调用方可能未带字段，可选入参）
      merchant?: {
        userId?: string;
        shopName: string;
        contactPhone?: string;
        contactWechat?: string | null;
        logo?: string | null;
        companyType?: string | null;
        companySize?: string | null;
        industry?: string | null;
        user?: { avatarUrl: string | null; nickname: string; tags?: string[] } | null;
      };
    },
    exposeContact = false,
    communityOwnerContact: CommunityOwnerContact | null = null,
  ): JobPostVo {
    const isExternalTutorPost = this.tutorJobPolicy.isExternalTutorPost(p);
    // 同步家教：仅用圈子管理员/圈主联系方式（P2-60，不回退同步源快照）。
    // 平台管理员发布的岗位：允许展示时同样优先圈子管理员/圈主联系方式
    // （圈子侧作为整体，电话/微信不混源）；圈子侧整体未填写时回退发岗时
    // 平台管理员（发布账号）联系方式快照，最后保留存量商家资料兜底。
    const circleContact =
      this.isPlatformManagedPost(p) &&
      !!(communityOwnerContact && (communityOwnerContact.phone || communityOwnerContact.wechat))
        ? communityOwnerContact
        : null;
    const contactPhone = isExternalTutorPost
      ? (communityOwnerContact?.phone ?? null)
      : exposeContact || p.applyMode === JobApplyMode.CONTACT_ONLY
        ? circleContact
          ? (circleContact.phone ?? null)
          : (p.contactPhoneSnapshot ?? p.merchant?.contactPhone ?? null)
        : null;
    const contactWechat = isExternalTutorPost
      ? (communityOwnerContact?.wechat ?? null)
      : exposeContact || p.applyMode === JobApplyMode.CONTACT_ONLY
        ? circleContact
          ? (circleContact.wechat ?? null)
          : (p.contactWechatSnapshot ?? p.merchant?.contactWechat ?? null)
        : null;

    return {
      id: p.id,
      merchantId: p.merchantId,
      merchantShopName: p.publisherName ?? p.merchant?.shopName ?? '',
      merchantLogoUrl: p.merchant?.logo ?? null,
      companyType: p.merchant?.companyType ?? null,
      companySize: p.merchant?.companySize ?? null,
      industry: p.merchant?.industry ?? null,
      publisherName: p.publisherName ?? null,
      publisherAvatarUrl: p.merchant?.user?.avatarUrl ?? null,
      publisherTags: p.merchant?.user?.tags ?? [],
      title: p.title,
      description: p.description,
      requirements: p.requirements,
      contactPhone,
      contactWechat,
      contactInstruction: this.tutorJobPolicy.contactInstruction(
        p,
        communityOwnerContact ?? undefined,
      ),
      salary: p.salary,
      salaryAmount: p.salaryAmount,
      location: p.location,
      // P2-79 去百度地图:坐标 BD-09(存储系);locationPoiId 已全链路删除
      locationLng: p.locationLng ? Number(p.locationLng.toString()) : null,
      locationLat: p.locationLat ? Number(p.locationLat.toString()) : null,
      locationCity: p.locationCity ?? null,
      category: p.category,
      customCategory: p.customCategory ?? null,
      settlement: p.settlement,
      workDates: p.workDates,
      workPeriods: p.workPeriods,
      headcount: p.headcount,
      urgent: p.urgent,
      featured: p.featured ?? false,
      online: p.online,
      questions: p.questions,
      duration: p.duration,
      expireAt: p.expireAt ? p.expireAt.toISOString() : null,
      validityText:
        p.expireAt === null ? '长期有效' : p.duration === JobDuration.D90 ? '90天' : '30天',
      visibilityScope: p.visibilityScope ?? JobVisibilityScope.COMMUNITY,
      applyMode: p.applyMode ?? JobApplyMode.IN_APP,
      isExternalSource: isExternalTutorPost,
      platformPublished: p.publisherScope === PublicationScope.PLATFORM,
      status: p.status,
      takenDownAt: p.takenDownAt ? p.takenDownAt.toISOString() : null,
      // P2-74 免付费重发判定：PENDING + 已发布过 + 原有效期未过（expireAt=null 长期有效视为未过）
      publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
      canFreeRepublish:
        p.status === JobPostStatus.PENDING &&
        !!p.publishedAt &&
        (p.expireAt === null || p.expireAt.getTime() > Date.now()),
      deletedAt: p.deletedAt ? p.deletedAt.toISOString() : null, // M3-07 审计字段
      createdAt: p.createdAt.toISOString(),
      updatedAt: (p.updatedAt ?? p.createdAt).toISOString(), // CR-008 排序键透出
      // M3-04 编辑返回扩展（仅 updatePost 设置）
      editedFromStatus: undefined as string | undefined,
      needsRepublish: undefined as boolean | undefined,
    };
  }

  // P0-17 工作日期/时段白名单过滤（结构化，丢弃非预设值）
  private filterWhitelist(input: string[] | undefined, allowed: readonly string[]): string[] {
    if (!input || input.length === 0) return [];
    const set = new Set<string>(allowed);
    return Array.from(new Set(input.filter((v) => set.has(v))));
  }

  private toAppVo(
    a: {
      id: string;
      jobPostId: string;
      userId: string;
      resumeId: string | null;
      resumeSnapshot?: unknown;
      answers: unknown;
      phoneAuth?: boolean;
      status: AppStatus;
      createdAt: Date;
      user?: { nickname: string };
      jobPost?: { title: string };
    },
    resume: {
      name: string;
      phone: string;
      selfIntro: string | null;
      skills: string[];
    } | null = null,
  ) {
    return {
      id: a.id,
      jobPostId: a.jobPostId,
      jobPostTitle: a.jobPost?.title ?? '',
      userId: a.userId,
      userNickname: a.user?.nickname ?? '',
      resumeId: a.resumeId,
      answers: a.answers,
      // P0-21 简历快照（商家查看报名时展示）
      resume:
        this.resumeSummaryFromSnapshot(a.resumeSnapshot) ??
        (resume
          ? {
              name: resume.name,
              phone: resume.phone,
              selfIntro: resume.selfIntro,
              skills: resume.skills,
            }
          : null),
      status: a.status,
      phoneAuth: a.phoneAuth === true,
      createdAt: a.createdAt.toISOString(),
    };
  }

  private resumeSummaryFromSnapshot(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const v = value as Record<string, unknown>;
    if (typeof v.name !== 'string' || typeof v.phone !== 'string') return null;
    return {
      name: v.name,
      phone: v.phone,
      selfIntro: typeof v.selfIntro === 'string' ? v.selfIntro : null,
      skills: Array.isArray(v.skills)
        ? v.skills.filter((item): item is string => typeof item === 'string')
        : [],
    };
  }

  // P0-21 我的简历（一人一份）；P1-21 附完整度 + 缺失字段
  async getMyResume(uid: string) {
    const r = await this.prisma.resume.findUnique({ where: { userId: uid } });
    return r ? this.toResumeVo(r) : null;
  }

  async upsertResume(uid: string, dto: UpsertResumeDto) {
    const data = {
      name: dto.name,
      phone: dto.phone,
      wechat: dto.wechat?.trim() || null,
      selfIntro: dto.selfIntro ?? null,
      skills: dto.skills ?? [],
      availabilities: dto.availabilities ?? [],
      experience: dto.experience ?? null,
    };
    const r = await this.prisma.resume.upsert({
      where: { userId: uid },
      update: data,
      create: { userId: uid, ...data },
    });
    return this.toResumeVo(r);
  }

  // P1-22 简历投递记录：该用户所有报名（投递）含岗位标题 + 商家名 + 状态 + 是否附简历
  async listResumeApplications(uid: string) {
    const apps = await this.prisma.jobApplication.findMany({
      where: { userId: uid },
      orderBy: { createdAt: 'desc' },
      include: {
        jobPost: { select: { id: true, title: true, merchant: { select: { shopName: true } } } },
      },
    });
    return apps.map((a) => ({
      id: a.id,
      jobPostId: a.jobPost.id,
      jobPostTitle: a.jobPost.title,
      merchantShopName: a.jobPost.merchant?.shopName ?? '',
      status: a.status,
      hasResume: !!a.resumeId,
      createdAt: a.createdAt.toISOString(),
    }));
  }

  private toResumeVo(r: {
    id: string;
    name: string;
    phone: string;
    wechat: string | null;
    selfIntro: string | null;
    skills: string[];
    availabilities: string[];
    experience: string | null;
    updatedAt: Date;
  }) {
    // P1-21 完整度：6 个核心字段，每个约 16.7%，filled/6*100 取整
    const fields: Array<{ key: keyof typeof r; label: string; filled: boolean }> = [
      { key: 'name', label: '姓名', filled: !!r.name?.trim() },
      { key: 'phone', label: '联系方式', filled: !!r.phone?.trim() },
      { key: 'selfIntro', label: '自我介绍', filled: !!r.selfIntro?.trim() },
      { key: 'skills', label: '技能', filled: r.skills.length > 0 },
      { key: 'availabilities', label: '空闲时间', filled: r.availabilities.length > 0 },
      { key: 'experience', label: '工作经历', filled: !!r.experience?.trim() },
    ];
    const filledCount = fields.filter((f) => f.filled).length;
    const completeness = Math.round((filledCount / fields.length) * 100);
    const missingFields = fields.filter((f) => !f.filled).map((f) => f.label);
    return {
      id: r.id,
      name: r.name,
      phone: r.phone,
      wechat: r.wechat,
      selfIntro: r.selfIntro,
      skills: r.skills,
      availabilities: r.availabilities,
      experience: r.experience,
      completeness,
      missingFields,
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private toReviewVo(
    r: {
      id: string;
      applicationId: string;
      rating: number;
      content: string;
      createdAt: Date;
      direction?: string;
    },
    reviewerId: string,
  ) {
    return {
      id: r.id,
      applicationId: r.applicationId,
      reviewerId,
      direction: r.direction ?? 'stu_to_merchant',
      rating: r.rating,
      content: r.content,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
