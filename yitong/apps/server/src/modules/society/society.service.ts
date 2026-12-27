import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  ActivityScope,
  ActivityStatus,
  CommunityMemberRole,
  PostStatus,
  PostVisibility,
  Prisma,
  type Activity,
  type Society,
  type SocietyMemberRole,
} from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { CommunityService } from '../community/community.service';
import { ModerationService } from '../moderation/moderation.service';
import { PointsService, type AdmireStats } from '../points/points.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import type {
  ActivityFeedQueryDto,
  CreateSocietyDto,
  ListSocietyPostsDto,
  ListSocietiesDto,
  ManagedSocietiesQueryDto,
  SocietyLeaderboardDto,
  SocietyLoginDto,
  SocietyLoginListDto,
  SocietyRandomDto,
  SocietyStreamQueryDto,
  TrackSocietyDto,
  UpdateSocietyDto,
} from './dto';
import type {
  ManagedSocietyVo,
  SocietyActivityVo,
  SocietyLeaderboardItemVo,
  SocietyLoginResultVo,
  SocietyPostVo,
  SocietyStreamResultVo,
  SocietyTagVo,
  SocietyVo,
} from './types';

// P11 社团模块错误码段（71001-71005；已检索全库确认未占用）
const ERR = {
  NOT_FOUND: [71001, '社团不存在或已停用'] as const,
  NO_PERMISSION: [71002, '无权限执行该社团操作'] as const,
  LOGIN_DENIED: [71003, '无权限登录该社团后台'] as const,
  MANAGE_REQUIRED: [71004, '仅平台管理员或圈子管理员可管理社团'] as const,
  LOGIN_CODE_USED: [71005, '社团登录码已被占用'] as const,
  POST_NOT_VISIBLE: [71006, '帖子不存在或不可见'] as const,
  LOGIN_RATE_LIMITED: [71007, '登录尝试过于频繁，请 10 分钟后再试', HttpStatus.FORBIDDEN] as const,
};

// 社团后台登录防爆破：同一 uid+社团（或同一 uid 查询登录码）10 分钟内最多 5 次失败
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_MS = 10 * 60 * 1000;

const ACTIVITY_DISPLAY_STATUSES: ActivityStatus[] = [
  ActivityStatus.PUBLISHED,
  ActivityStatus.UPCOMING,
  ActivityStatus.ONGOING,
  ActivityStatus.ENDED,
];

type SocietyRow = Society & {
  members: Array<{ level: number; role: SocietyMemberRole }>;
  _count: { posts: number };
};

// P24-05 社团帖子/流水共用 select（匿名帖 isAnonymous 用于去匿名化判定）
const SOCIETY_POST_INCLUDE = {
  post: {
    select: {
      id: true,
      content: true,
      images: true,
      createdAt: true,
      likeCount: true,
      hateCount: true,
      isAnonymous: true,
      author: { select: { id: true, nickname: true, avatarUrl: true } },
      board: { select: { name: true } },
      _count: { select: { comments: { where: { deletedAt: null } } } },
    },
  },
} satisfies Prisma.SocietyPostInclude;

@Injectable()
export class SocietyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly community: CommunityService,
    private readonly publicationPolicy: PublicationPolicyService,
    private readonly moderation: ModerationService,
    @Optional() private readonly points?: PointsService,
  ) {}

  // 登录失败计数（内存态：uid + 社团 / uid + 登录码查询；成功登录或到期后清除）
  private readonly loginAttempts = new Map<string, { failures: number; lockedUntil: number }>();

  private assertLoginAllowed(key: string): void {
    const rec = this.loginAttempts.get(key);
    if (!rec) return;
    if (rec.lockedUntil > Date.now()) {
      throw new BizException(...ERR.LOGIN_RATE_LIMITED);
    }
    if (rec.lockedUntil !== 0 && rec.lockedUntil <= Date.now()) {
      this.loginAttempts.delete(key);
    }
  }

  private recordLoginFailure(key: string): void {
    const now = Date.now();
    const rec = this.loginAttempts.get(key);
    // 调用前已由 assertLoginAllowed 清掉过期锁，已知未锁定时累加即可
    const failures = (rec ? rec.failures : 0) + 1;
    this.loginAttempts.set(key, {
      failures,
      lockedUntil: failures >= LOGIN_MAX_FAILURES ? now + LOGIN_LOCK_MS : 0,
    });
  }

  private clearLoginFailures(key: string): void {
    this.loginAttempts.delete(key);
  }

  /** 社团文本内容安全（msgSecCheck v2 必传真实 openid，先取 user.openid 再调用） */
  private async checkTextFields(uid: string, fields: Array<string | undefined | null>): Promise<void> {
    const text = fields.map((f) => (f ?? '').trim()).filter(Boolean).join('\n');
    if (!text) return;
    const user = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
    await this.moderation.checkText(text, user?.openid);
  }

  // ===== 权限与映射 =====

  /** 当前用户可管理的圈子集合（平台管理员 = 全部） */
  private async managementScope(uid: string): Promise<{ platform: boolean; managed: Set<string> }> {
    const platform = await this.publicationPolicy.isPlatformUser(uid);
    const memberships = await this.prisma.communityMember.findMany({
      where: { userId: uid, role: { in: [CommunityMemberRole.OWNER, CommunityMemberRole.ADMIN] } },
      select: { communityId: true },
    });
    return { platform, managed: new Set(memberships.map((m) => m.communityId)) };
  }

  private async assertCanManageCommunity(uid: string, communityId: string): Promise<void> {
    const scope = await this.managementScope(uid);
    if (scope.platform || scope.managed.has(communityId)) return;
    throw new BizException(...ERR.MANAGE_REQUIRED, HttpStatus.FORBIDDEN);
  }

  // P24-05：社团后台登录后写入 SocietyMember.role=ADMIN，视为该社团管理员（可管理主页内容）
  private async societyAdminIds(uid: string): Promise<Set<string>> {
    const rows = await this.prisma.societyMember.findMany({
      where: { userId: uid, role: 'ADMIN' },
      select: { societyId: true },
    });
    return new Set(rows.map((r) => r.societyId));
  }

  /** 当前用户是否该社团的 ADMIN 成员（登录码/管理范围提权后写入） */
  private async isSocietyAdmin(uid: string, societyId: string): Promise<boolean> {
    const row = await this.prisma.societyMember.findUnique({
      where: { societyId_userId: { societyId, userId: uid } },
      select: { role: true },
    });
    return row?.role === 'ADMIN';
  }

  private societyInclude(uid: string) {
    return {
      members: { where: { userId: uid }, select: { level: true, role: true } },
      _count: {
        select: {
          posts: {
            where: {
              post: {
                deletedAt: null,
                status: PostStatus.APPROVED,
                visibility: PostVisibility.PUBLIC,
              },
            },
          },
        },
      },
    } satisfies Prisma.SocietyInclude;
  }

  private toSocietyVo(row: SocietyRow, canManage: boolean): SocietyVo {
    const member = row.members[0];
    return {
      id: row.id,
      communityId: row.communityId,
      name: row.name,
      abbr: row.abbr,
      logo: row.logo,
      coverImage: row.coverImage,
      slogan: row.slogan,
      intro: row.intro,
      category: row.category,
      popularity: row.popularity,
      followerCount: row.followerCount,
      postCount: row._count.posts,
      level: member ? member.level : -1,
      canManage,
      loginCode: canManage ? row.loginCode : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async getActiveSociety(id: string): Promise<Society> {
    const society = await this.prisma.society.findUnique({ where: { id } });
    if (!society || society.status !== 'ACTIVE') {
      throw new BizException(...ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    }
    return society;
  }

  private trimOrNull(value: string | undefined | null): string | null {
    if (value === undefined || value === null) return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }

  // ===== 列表 / 搜索 / 标签 =====

  async list(uid: string, query: ListSocietiesDto): Promise<{ list: SocietyVo[] }> {
    const communityId = await this.community.resolveFeedCommunityId(uid, query.communityId);
    const keyword = (query.keyword ?? '').trim();
    const onlyTracked = query.onlyTracked === '1' || query.onlyTracked === 'true';
    const where: Prisma.SocietyWhereInput = {
      communityId,
      status: 'ACTIVE',
    };
    if (query.category && query.category !== 'all') where.category = query.category;
    if (onlyTracked) where.members = { some: { userId: uid } };
    if (keyword) {
      where.OR = [
        { name: { contains: keyword, mode: 'insensitive' } },
        { slogan: { contains: keyword, mode: 'insensitive' } },
        { intro: { contains: keyword, mode: 'insensitive' } },
      ];
    }
    const [rows, scope, adminIds] = await Promise.all([
      this.prisma.society.findMany({
        where,
        include: this.societyInclude(uid),
        orderBy: [{ popularity: 'desc' }, { followerCount: 'desc' }, { createdAt: 'asc' }],
        take: Math.min(query.limit ?? 100, 200),
      }),
      this.managementScope(uid),
      this.societyAdminIds(uid),
    ]);
    return {
      list: rows.map((row) => this.toSocietyVo(row, scope.platform || scope.managed.has(row.communityId) || adminIds.has(row.id))),
    };
  }

  async tracked(uid: string, communityId?: string): Promise<{ list: SocietyVo[] }> {
    const cid = await this.community.resolveFeedCommunityId(uid, communityId);
    const rows = await this.prisma.society.findMany({
      where: {
        communityId: cid,
        status: 'ACTIVE',
        members: { some: { userId: uid, level: { gte: 0 } } },
      },
      include: this.societyInclude(uid),
      orderBy: [{ followerCount: 'desc' }, { createdAt: 'asc' }],
      take: 50,
    });
    return { list: rows.map((row) => this.toSocietyVo(row, false)) };
  }

  async tags(uid: string, communityId?: string): Promise<{ list: SocietyTagVo[] }> {
    const cid = await this.community.resolveFeedCommunityId(uid, communityId);
    const rows = await this.prisma.society.findMany({
      where: { communityId: cid, status: 'ACTIVE' },
      distinct: ['category'],
      select: { category: true },
      orderBy: { category: 'asc' },
    });
    return {
      list: [{ id: 'all', name: '全部' }, ...rows.map((r) => ({ id: r.category, name: r.category }))],
    };
  }

  async leaderboard(uid: string, query: SocietyLeaderboardDto): Promise<{ list: SocietyLeaderboardItemVo[] }> {
    const cid = await this.community.resolveFeedCommunityId(uid, query.communityId);
    const type = query.type ?? 'hot';
    const rows = await this.prisma.society.findMany({
      where: { communityId: cid, status: 'ACTIVE' },
      orderBy: type === 'track'
        ? [{ followerCount: 'desc' }, { id: 'asc' }]
        : [{ popularity: 'desc' }, { id: 'asc' }],
      take: query.limit ?? 9,
      select: { id: true, name: true, logo: true, popularity: true, followerCount: true },
    });
    return {
      list: rows.map((r) => ({
        id: r.id,
        name: r.name,
        logo: r.logo,
        score: type === 'track' ? r.followerCount : r.popularity,
        popularity: r.popularity,
        followerCount: r.followerCount,
      })),
    };
  }

  async random(uid: string, query: SocietyRandomDto): Promise<{ list: SocietyVo[] }> {
    const cid = await this.community.resolveFeedCommunityId(uid, query.communityId);
    const ids = await this.prisma.society.findMany({
      where: { communityId: cid, status: 'ACTIVE' },
      select: { id: true },
    });
    const pool = ids.map((i) => i.id);
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const a = pool[i];
      const b = pool[j];
      if (a !== undefined && b !== undefined) {
        pool[i] = b;
        pool[j] = a;
      }
    }
    const picked = pool.slice(0, query.limit ?? 3);
    if (picked.length === 0) return { list: [] };
    const rows = await this.prisma.society.findMany({
      where: { id: { in: picked } },
      include: this.societyInclude(uid),
    });
    const map = new Map(rows.map((r) => [r.id, r]));
    const [scope, adminIds] = await Promise.all([this.managementScope(uid), this.societyAdminIds(uid)]);
    return {
      list: picked
        .map((id) => map.get(id))
        .filter((r): r is SocietyRow => !!r)
        .map((row) => this.toSocietyVo(row, scope.platform || scope.managed.has(row.communityId) || adminIds.has(row.id))),
    };
  }

  // ===== 主页详情 / CRUD =====

  async detail(uid: string, id: string): Promise<SocietyVo> {
    const row = await this.prisma.society.findUnique({
      where: { id },
      include: this.societyInclude(uid),
    });
    if (!row) throw new BizException(...ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    const scope = await this.managementScope(uid);
    const communityManage = scope.platform || scope.managed.has(row.communityId);
    const canManage = communityManage || (await this.isSocietyAdmin(uid, row.id));
    // 停用社团仅平台/圈子管理员可见；社团后台管理员不再可见（与停用语义一致）
    if (row.status !== 'ACTIVE' && !communityManage) {
      throw new BizException(...ERR.NOT_FOUND, HttpStatus.NOT_FOUND);
    }
    return this.toSocietyVo(row, canManage);
  }

  private async assertUniqueLoginCode(loginCode: string | null, excludeId?: string): Promise<void> {
    if (!loginCode) return;
    const exists = await this.prisma.society.findUnique({ where: { loginCode }, select: { id: true } });
    if (exists && exists.id !== excludeId) {
      throw new BizException(...ERR.LOGIN_CODE_USED, HttpStatus.BAD_REQUEST);
    }
  }

  async create(uid: string, dto: CreateSocietyDto): Promise<SocietyVo> {
    const communityId = await this.community.resolveFeedCommunityId(uid, dto.communityId);
    await this.assertCanManageCommunity(uid, communityId);
    await this.checkTextFields(uid, [dto.name, dto.abbr, dto.slogan, dto.intro, dto.category]);
    const loginCode = this.trimOrNull(dto.loginCode);
    await this.assertUniqueLoginCode(loginCode);
    const created = await this.prisma.society.create({
      data: {
        communityId,
        name: dto.name.trim(),
        abbr: this.trimOrNull(dto.abbr) ?? dto.name.trim().slice(0, 4),
        logo: dto.logo.trim(),
        coverImage: this.trimOrNull(dto.coverImage),
        slogan: this.trimOrNull(dto.slogan),
        intro: this.trimOrNull(dto.intro),
        category: this.trimOrNull(dto.category) ?? '综合',
        popularity: dto.popularity ?? 0,
        loginCode,
      },
    });
    return this.detail(uid, created.id);
  }

  async update(uid: string, id: string, dto: UpdateSocietyDto): Promise<SocietyVo> {
    const society = await this.getActiveSociety(id);
    await this.assertCanManageCommunity(uid, society.communityId);
    await this.checkTextFields(uid, [dto.name, dto.abbr, dto.slogan, dto.intro, dto.category]);
    const data: Prisma.SocietyUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.abbr !== undefined) data.abbr = this.trimOrNull(dto.abbr);
    if (dto.logo !== undefined) data.logo = dto.logo.trim();
    if (dto.coverImage !== undefined) data.coverImage = this.trimOrNull(dto.coverImage);
    if (dto.slogan !== undefined) data.slogan = this.trimOrNull(dto.slogan);
    if (dto.intro !== undefined) data.intro = this.trimOrNull(dto.intro);
    if (dto.category !== undefined) data.category = this.trimOrNull(dto.category) ?? '综合';
    if (dto.popularity !== undefined) data.popularity = dto.popularity;
    if (dto.loginCode !== undefined) {
      const code = this.trimOrNull(dto.loginCode);
      await this.assertUniqueLoginCode(code, id);
      data.loginCode = code;
    }
    await this.prisma.society.update({ where: { id }, data });
    return this.detail(uid, id);
  }

  async remove(uid: string, id: string): Promise<{ disabled: boolean }> {
    const society = await this.getActiveSociety(id);
    await this.assertCanManageCommunity(uid, society.communityId);
    await this.prisma.society.update({ where: { id }, data: { status: 'DISABLED' } });
    return { disabled: true };
  }

  // ===== 关注 =====

  async track(uid: string, id: string, dto: TrackSocietyDto): Promise<{ level: number; followerCount: number; tracked: boolean }> {
    const society = await this.getActiveSociety(id);
    const existing = await this.prisma.societyMember.findUnique({
      where: { societyId_userId: { societyId: id, userId: uid } },
    });
    const prevFollowed = !!existing && existing.level >= 0;
    const op = dto.op ?? (prevFollowed ? 'untrack' : 'track');

    if (op === 'untrack') {
      if (!existing || !prevFollowed) {
        return { level: existing ? existing.level : -1, followerCount: society.followerCount, tracked: false };
      }
      const updated = await this.prisma.$transaction(async (tx) => {
        if (existing.role === 'ADMIN') {
          await tx.societyMember.update({ where: { id: existing.id }, data: { level: -1 } });
        } else {
          await tx.societyMember.delete({ where: { id: existing.id } });
        }
        return tx.society.update({
          where: { id },
          data: { followerCount: { decrement: 1 } },
          select: { followerCount: true },
        });
      });
      return { level: -1, followerCount: Math.max(0, updated.followerCount), tracked: false };
    }

    const level = dto.level ?? (prevFollowed && existing ? existing.level : 1);
    if (existing) {
      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.societyMember.update({ where: { id: existing.id }, data: { level } });
        if (prevFollowed) return tx.society.findUniqueOrThrow({ where: { id }, select: { followerCount: true } });
        return tx.society.update({
          where: { id },
          data: { followerCount: { increment: 1 } },
          select: { followerCount: true },
        });
      });
      return { level, followerCount: updated.followerCount, tracked: true };
    }
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.societyMember.create({ data: { societyId: id, userId: uid, level } });
      return tx.society.update({
        where: { id },
        data: { followerCount: { increment: 1 } },
        select: { followerCount: true },
      });
    });
    return { level, followerCount: created.followerCount, tracked: true };
  }

  // ===== 社团后台登录 =====

  async loginList(uid: string, query: SocietyLoginListDto): Promise<{ list: SocietyVo[] }> {
    const code = this.trimOrNull(query.code);
    const attemptKey = code ? `list:${uid}` : '';
    if (attemptKey) this.assertLoginAllowed(attemptKey);
    const scope = await this.managementScope(uid);
    if (code) {
      const rows = await this.prisma.society.findMany({
        where: { loginCode: code, status: 'ACTIVE' },
        include: this.societyInclude(uid),
      });
      if (rows.length === 0) {
        this.recordLoginFailure(attemptKey);
        return { list: [] };
      }
      this.clearLoginFailures(attemptKey);
      return {
        list: rows.map((row) => this.toSocietyVo(row, scope.platform || scope.managed.has(row.communityId))),
      };
    }
    const cid = await this.community.resolveFeedCommunityId(uid, query.communityId);
    const adminRows = await this.prisma.societyMember.findMany({
      where: { userId: uid, role: 'ADMIN', society: { status: 'ACTIVE' } },
      select: { societyId: true },
    });
    const adminIds = new Set(adminRows.map((r) => r.societyId));
    const where: Prisma.SocietyWhereInput = {
      status: 'ACTIVE',
      ...(scope.platform ? { communityId: cid } : { OR: [{ id: { in: [...adminIds] } }, { members: { some: { userId: uid, role: 'ADMIN' } } }] }),
    };
    const rows = await this.prisma.society.findMany({
      where,
      include: this.societyInclude(uid),
      orderBy: [{ name: 'asc' }],
    });
    return {
      list: rows.map((row) =>
        this.toSocietyVo(row, scope.platform || scope.managed.has(row.communityId) || adminIds.has(row.id)),
      ),
    };
  }

  // P24-05 adminLife：我管理的社团（平台管理员全部 / 圈子管理员所管圈 / 社团后台 ADMIN 成员），含成员数与帖子数
  async managed(uid: string, query: ManagedSocietiesQueryDto): Promise<{ list: ManagedSocietyVo[] }> {
    const scope = await this.managementScope(uid);
    const adminIds = await this.societyAdminIds(uid);
    let where: Prisma.SocietyWhereInput;
    if (scope.platform) {
      const cid = query.communityId
        ? await this.community.resolveFeedCommunityId(uid, query.communityId)
        : undefined;
      where = { status: 'ACTIVE', ...(cid ? { communityId: cid } : {}) };
    } else {
      const ids = new Set<string>(adminIds);
      if (scope.managed.size > 0) {
        const rows = await this.prisma.society.findMany({
          where: { status: 'ACTIVE', communityId: { in: [...scope.managed] } },
          select: { id: true },
        });
        for (const r of rows) ids.add(r.id);
      }
      where = { status: 'ACTIVE', id: { in: [...ids] } };
    }
    const rows = await this.prisma.society.findMany({
      where,
      include: {
        members: { where: { userId: uid }, select: { level: true, role: true } },
        _count: {
          select: {
            posts: {
              where: {
                post: {
                  deletedAt: null,
                  status: PostStatus.APPROVED,
                  visibility: PostVisibility.PUBLIC,
                },
              },
            },
            members: { where: { level: { gte: 0 } } },
          },
        },
      },
      orderBy: [{ name: 'asc' }],
    });
    return {
      list: rows.map((row) => ({
        ...this.toSocietyVo(row as SocietyRow, true),
        memberCount: row._count.members,
      })),
    };
  }

  async login(uid: string, id: string, dto: SocietyLoginDto): Promise<SocietyLoginResultVo> {
    const attemptKey = `login:${uid}:${id}`;
    this.assertLoginAllowed(attemptKey);
    const society = await this.getActiveSociety(id);
    const existing = await this.prisma.societyMember.findUnique({
      where: { societyId_userId: { societyId: id, userId: uid } },
    });
    // 平台管理员 / 本圈管理员：直接提权为社团 ADMIN（无需登录码）
    const scope = await this.managementScope(uid);
    const isManager = scope.platform || scope.managed.has(society.communityId);
    if (isManager) {
      this.clearLoginFailures(attemptKey);
      await this.ensureSocietyAdmin(uid, id, existing);
      return { society: await this.detail(uid, id), role: 'ADMIN' };
    }
    // 非管理范围：一律校验登录码（即便历史成员行为 ADMIN 也不可免码，防越权）
    const code = this.trimOrNull(dto.code);
    if (!code || !society.loginCode || society.loginCode !== code) {
      this.recordLoginFailure(attemptKey);
      throw new BizException(...ERR.LOGIN_DENIED, HttpStatus.FORBIDDEN);
    }
    this.clearLoginFailures(attemptKey);
    await this.ensureSocietyAdmin(uid, id, existing);
    return { society: await this.detail(uid, id), role: 'ADMIN' };
  }

  /** 登录成功后将用户写入/升级为该社团 ADMIN 成员（新成员计入关注数） */
  private async ensureSocietyAdmin(
    uid: string,
    id: string,
    existing: { id: string; level: number; role: string } | null,
  ): Promise<void> {
    if (existing?.role === 'ADMIN' && existing.level >= 0) return;
    await this.prisma.$transaction(async (tx) => {
      if (existing) {
        await tx.societyMember.update({
          where: { id: existing.id },
          data: { role: 'ADMIN', level: existing.level >= 0 ? existing.level : 1 },
        });
        if (existing.level < 0) {
          await tx.society.update({ where: { id }, data: { followerCount: { increment: 1 } } });
        }
      } else {
        await tx.societyMember.create({ data: { societyId: id, userId: uid, role: 'ADMIN', level: 1 } });
        await tx.society.update({ where: { id }, data: { followerCount: { increment: 1 } } });
      }
    });
  }

  // ===== 社团帖子（帖子/相册流） =====

  async listPosts(uid: string, id: string, query: ListSocietyPostsDto): Promise<{
    list: SocietyPostVo[];
    total: number;
    page: number;
    pageSize: number;
    hasMore: boolean;
  }> {
    const society = await this.getActiveSociety(id);
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 20, 50);
    const type = query.type ?? 'timeline';
    const sort = query.sort ?? 'hot';
    const postWhere: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: PostVisibility.PUBLIC,
      AND: [this.publicationPolicy.postVisibilityFilter(society.communityId)],
      ...(type === 'photo' ? { images: { isEmpty: false } } : {}),
    };
    const where: Prisma.SocietyPostWhereInput = { societyId: id, post: postWhere };
    const [rows, total] = await Promise.all([
      this.prisma.societyPost.findMany({
        where,
        orderBy: sort === 'hot'
          ? [{ post: { likeCount: 'desc' } }, { post: { createdAt: 'desc' } }]
          : [{ post: { createdAt: 'desc' } }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: SOCIETY_POST_INCLUDE,
      }),
      this.prisma.societyPost.count({ where }),
    ]);
    const extra = await this.loadPostExtra(uid, rows.map((row) => row.post.id));
    return {
      list: rows.map((row) => this.mapSocietyPost(row, uid, extra.likedSet, extra.hatedSet, extra.admireMap)),
      total,
      page,
      pageSize,
      hasMore: page * pageSize < total,
    };
  }

  // P24-05 社团流水（blockStream）：复用帖子可见性/排序，游标分页（offset 字符串，零迁移）
  async stream(uid: string, id: string, query: SocietyStreamQueryDto): Promise<SocietyStreamResultVo> {
    const society = await this.getActiveSociety(id);
    const sort = query.sort ?? 'hot';
    const limit = Math.min(query.limit ?? 10, 30);
    const offset = Math.max(0, Number.parseInt(query.cursor ?? '', 10) || 0);
    const postWhere: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: PostVisibility.PUBLIC,
      AND: [this.publicationPolicy.postVisibilityFilter(society.communityId)],
    };
    const rows = await this.prisma.societyPost.findMany({
      where: { societyId: id, post: postWhere },
      orderBy: sort === 'hot'
        ? [{ post: { likeCount: 'desc' } }, { post: { createdAt: 'desc' } }, { postId: 'asc' }]
        : [{ post: { createdAt: 'desc' } }, { postId: 'asc' }],
      skip: offset,
      take: limit + 1,
      include: SOCIETY_POST_INCLUDE,
    });
    const pageRows = rows.slice(0, limit);
    const extra = await this.loadPostExtra(uid, pageRows.map((row) => row.post.id));
    const hasMore = rows.length > limit;
    return {
      list: pageRows.map((row) => this.mapSocietyPost(row, uid, extra.likedSet, extra.hatedSet, extra.admireMap)),
      nextCursor: hasMore ? String(offset + limit) : null,
      hasMore,
    };
  }

  // P26-W3/P27：批量加载当前用户点赞/踩态 + 人品赞赏统计（复用帖子点赞 / PostHate / PointsService）
  private async loadPostExtra(
    uid: string,
    postIds: string[],
  ): Promise<{
    likedSet: Set<string>;
    hatedSet: Set<string>;
    admireMap: Map<string, AdmireStats>;
  }> {
    const ids = [...new Set(postIds.filter((id) => !!id))];
    if (ids.length === 0) {
      return {
        likedSet: new Set<string>(),
        hatedSet: new Set<string>(),
        admireMap: new Map<string, AdmireStats>(),
      };
    }
    if (!uid) {
      return {
        likedSet: new Set<string>(),
        hatedSet: new Set<string>(),
        admireMap: new Map<string, AdmireStats>(),
      };
    }
    const [likes, hates, admireMap] = await Promise.all([
      this.prisma.postLike.findMany({
        where: { userId: uid, postId: { in: ids } },
        select: { postId: true },
      }),
      this.prisma.postHate?.findMany({
        where: { userId: uid, postId: { in: ids } },
        select: { postId: true },
      }) ?? Promise.resolve([] as Array<{ postId: string }>),
      this.points
        ? this.points.getAdmireStatsMap('POST', ids, uid)
        : Promise.resolve(new Map<string, AdmireStats>()),
    ]);
    return {
      likedSet: new Set(likes.map((row) => row.postId)),
      hatedSet: new Set(hates.map((row) => row.postId)),
      admireMap,
    };
  }

  private mapSocietyPost(
    row: Prisma.SocietyPostGetPayload<{ include: typeof SOCIETY_POST_INCLUDE }>,
    uid: string,
    likedSet: Set<string>,
    hatedSet: Set<string>,
    admireMap: Map<string, AdmireStats>,
  ): SocietyPostVo {
    // P0 匿名帖去匿名化：匿名帖绝不返回作者 id/昵称/头像（与表白墙/树洞掩码口径一致）
    const anonymous = !!row.post.isAnonymous;
    const admire = admireMap.get(row.post.id);
    return {
      id: row.post.id,
      content: row.post.content,
      images: row.post.images,
      createdAt: row.post.createdAt.toISOString(),
      likeCount: row.post.likeCount,
      hateCount: row.post.hateCount ?? 0,
      commentCount: row.post._count.comments,
      liked: likedSet.has(row.post.id),
      hated: hatedSet.has(row.post.id),
      admireCount: admire?.count ?? 0,
      admireTotal: admire?.total ?? 0,
      admired: admire?.admired ?? false,
      isAuthor: row.post.author.id === uid,
      authorId: anonymous ? null : row.post.author.id,
      authorNickname: anonymous ? null : row.post.author.nickname,
      authorAvatarUrl: anonymous ? null : row.post.author.avatarUrl,
      boardName: row.post.board?.name ?? null,
    };
  }

  async attachPost(uid: string, id: string, postId: string): Promise<{ attached: boolean }> {
    const society = await this.getActiveSociety(id);
    const post = await this.prisma.post.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: PostVisibility.PUBLIC,
        isAnonymous: false, // P0 匿名帖禁止挂社团
        AND: [this.publicationPolicy.postVisibilityFilter(society.communityId)],
      },
      select: { id: true, authorId: true },
    });
    if (!post) throw new BizException(...ERR.POST_NOT_VISIBLE, HttpStatus.NOT_FOUND);
    const scope = await this.managementScope(uid);
    const canManage = scope.platform || scope.managed.has(society.communityId);
    if (!canManage && post.authorId !== uid) {
      throw new BizException(...ERR.NO_PERMISSION, HttpStatus.FORBIDDEN);
    }
    await this.prisma.societyPost.upsert({
      where: { societyId_postId: { societyId: id, postId } },
      create: { societyId: id, postId },
      update: {},
    });
    return { attached: true };
  }

  // ===== 社团活动 =====

  private activityVisibility(communityId: string): Prisma.ActivityWhereInput {
    return {
      OR: [
        { scope: ActivityScope.PLATFORM },
        { scope: ActivityScope.COMMUNITY, communityId },
      ],
    };
  }

  private async mapActivities(activities: Activity[], societyNames: Map<string, string>): Promise<SocietyActivityVo[]> {
    const ids = activities.map((a) => a.id);
    const counts = ids.length
      ? await this.prisma.activityEnrollment.groupBy({
        by: ['activityId'],
        where: { activityId: { in: ids }, status: 'APPROVED' },
        _count: { _all: true },
      })
      : [];
    const countMap = new Map(counts.map((c) => [c.activityId, c._count._all]));
    return activities.map((a) => ({
      id: a.id,
      societyId: a.societyId,
      societyName: a.societyId ? societyNames.get(a.societyId) ?? null : null,
      title: a.title,
      coverImage: a.coverImage,
      summary: a.description.replace(/\s+/g, ' ').slice(0, 60),
      format: a.format as SocietyActivityVo['format'],
      startTime: a.startTime?.toISOString() ?? null,
      endTime: a.endTime?.toISOString() ?? null,
      status: a.status,
      approvedCount: countMap.get(a.id) ?? 0,
    }));
  }

  async listActivities(id: string): Promise<{ list: SocietyActivityVo[] }> {
    const society = await this.getActiveSociety(id);
    const activities = await this.prisma.activity.findMany({
      where: {
        societyId: id,
        status: { in: ACTIVITY_DISPLAY_STATUSES },
        ...this.activityVisibility(society.communityId),
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: 50,
    });
    return { list: await this.mapActivities(activities, new Map([[society.id, society.name]])) };
  }

  async activityFeed(uid: string, query: ActivityFeedQueryDto): Promise<{ list: SocietyActivityVo[] }> {
    const communityId = await this.community.resolveFeedCommunityId(uid, query.communityId);
    const activities = await this.prisma.activity.findMany({
      where: {
        ...(query.societyId ? { societyId: query.societyId } : { societyId: { not: null } }),
        society: { status: 'ACTIVE' },
        status: { in: ACTIVITY_DISPLAY_STATUSES },
        ...this.activityVisibility(communityId),
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: 50,
    });
    const societyIds = [...new Set(activities.map((a) => a.societyId).filter((s): s is string => !!s))];
    const societies = societyIds.length
      ? await this.prisma.society.findMany({ where: { id: { in: societyIds } }, select: { id: true, name: true } })
      : [];
    const nameMap = new Map(societies.map((s) => [s.id, s.name]));
    return { list: await this.mapActivities(activities, nameMap) };
  }
}
