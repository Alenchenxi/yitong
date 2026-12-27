import { HttpStatus, Injectable } from '@nestjs/common';
import { CommunityStatus, JobPostStatus, JobVisibilityScope, Prisma, PublicationScope } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { CommunityService } from '../community/community.service';
import { ConfessionService } from '../confession/confession.service';
import type { PostVo } from '../confession/types';
import { JobVisibilityPolicyService } from '../job-visibility/job-visibility.service';
import { ModerationService } from '../moderation/moderation.service';
import type {
  SearchResultQueryDto,
  SearchResultRange,
  SearchResultSort,
  SearchResultType,
} from './dto';

// 搜索关键词订阅：
// - 每用户上限 10 条关键词，keyword trim 后 1~30 字；重复关键词幂等返回已有条目
// - 硬删；仅本人可删
// - 命中流口径与 searchPosts 一致（APPROVED + PUBLIC + 未删除 + 当前圈）
// 错误码（2xxxx 表白墙/搜索段，已 grep 全库确认 20015~20017 未占用）：
//   20015 关键词无效（空/超长）
//   20016 订阅关键词数量已达上限（10）
//   20017 订阅不存在（或非本人）
const SUBSCRIPTION_MAX = 10;
const KEYWORD_MAX_LEN = 30;

export interface SearchSubscriptionVo {
  id: string;
  keyword: string;
  createdAt: string;
}

export interface SubscriptionTimelineResult {
  subscriptionId: string;
  list: PostVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

// P5 搜索聚合：兼职结果卡片（不返回联系方式等敏感字段，点进详情页走详情接口）
export interface SearchJobItemVo {
  id: string;
  title: string;
  description: string;
  salary: string;
  location: string;
  merchantShopName: string;
  updatedAt: string;
  // P5 回归修复：平台发布岗位徽标（与 job 列表/详情同口径）
  platformPublished: boolean;
}

// P11 社团搜索结果卡片（对齐逆向 components/search/SocietyCard）
export interface SearchSocietyItemVo {
  id: string;
  name: string;
  logo: string;
  slogan: string | null;
  category: string;
  popularity: number;
  followerCount: number;
  postCount: number;
}

export interface SearchResultVo {
  type: SearchResultType;
  sort: SearchResultSort;
  range: SearchResultRange;
  keyword: string;
  list: PostVo[] | SearchJobItemVo[] | SearchSocietyItemVo[];
  nextCursor: string | null;
  hasMore: boolean;
  // 尚未上线模块的类型（攒局 P10 / 文件 / 羊毛团）：返回空列表 + 文案提示
  pending?: boolean;
  hint?: string;
  /** P21-04 本校内容不足：range=local 首页无结果时服务端回退全网结果并置 true */
  localFallback?: boolean;
}

// 待上线/独立入口类型提示文案（用户侧搜索空态展示）
const PENDING_HINTS: Partial<Record<SearchResultType, string>> = {
  party: '攒局搜索请前往攒局页进行',
  file: '暂不支持文件搜索',
  ymt: '暂不支持羊毛团搜索',
};

// 帖子类搜索类型 → 过滤条件（闲置=交易分区；媒体=带图/视频）
const POST_FILTERS: Partial<
  Record<SearchResultType, { mediaOnly?: boolean; tradeOnly?: boolean }>
> = {
  timeline: {},
  trade: { tradeOnly: true },
  media: { mediaOnly: true },
};

function encodeJobCursor(updatedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ s: 'job', t: updatedAt.toISOString(), id }), 'utf8').toString(
    'base64url',
  );
}

function decodeJobCursor(cursor: string): { updatedAt: Date; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      t?: unknown;
      id?: unknown;
    };
    if (typeof parsed.t !== 'string' || typeof parsed.id !== 'string' || !parsed.id) return null;
    const updatedAt = new Date(parsed.t);
    if (Number.isNaN(updatedAt.getTime())) return null;
    return { updatedAt, id: parsed.id };
  } catch {
    return null;
  }
}

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    private readonly confession: ConfessionService,
    private readonly community: CommunityService,
    private readonly jobVisibility: JobVisibilityPolicyService,
  ) {}

  // P5 搜索聚合入口：8 类型（timeline/trade/party/media/job/society/file/ymt）
  // + 4 排序（time/hot/favor/comment_count）+ 范围（local 只看本校 / all 全网）
  async searchResult(uid: string, query: SearchResultQueryDto): Promise<SearchResultVo> {
    const keyword = (query.q ?? '').trim();
    const type = query.type ?? 'timeline';
    const range = query.range ?? 'local';
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const rawSort = query.sort ?? 'time';
    // 帖子类只接受 4 排序；其余（download_count/rate）按最新处理
    const sort: SearchResultSort =
      type === 'file' ? rawSort : rawSort === 'download_count' || rawSort === 'rate' ? 'time' : rawSort;
    const base: Pick<SearchResultVo, 'type' | 'sort' | 'range' | 'keyword'> = {
      type,
      sort,
      range,
      keyword,
    };
    if (!keyword) {
      return { ...base, list: [], nextCursor: null, hasMore: false };
    }
    const postFilters = POST_FILTERS[type];
    if (postFilters) {
      const postSort = sort === 'hot' || sort === 'favor' || sort === 'comment_count' ? sort : 'time';
      const result = await this.confession.searchPostsForAggregate(uid, keyword, limit, {
        range,
        sort: postSort,
        cursor: query.cursor,
        communityId: query.communityId,
        mediaOnly: postFilters.mediaOnly,
        tradeOnly: postFilters.tradeOnly,
      });
      if (range === 'local' && !query.cursor && result.list.length === 0) {
        const fallback = await this.confession.searchPostsForAggregate(uid, keyword, limit, {
          range: 'all',
          sort: postSort,
          cursor: undefined,
          communityId: query.communityId,
          mediaOnly: postFilters.mediaOnly,
          tradeOnly: postFilters.tradeOnly,
          skipRecordSearch: true,
        });
        if (fallback.list.length > 0) {
          return { ...base, ...fallback, localFallback: true };
        }
      }
      return { ...base, ...result };
    }
    if (type === 'job') {
      const result = await this.searchJobs(uid, keyword, limit, range, query.cursor);
      if (range === 'local' && !query.cursor && result.list.length === 0) {
        const fallback = await this.searchJobs(uid, keyword, limit, 'all', undefined, false);
        if (fallback.list.length > 0) {
          return { ...base, ...fallback, localFallback: true };
        }
      }
      return { ...base, ...result };
    }
    if (type === 'society') {
      const result = await this.searchSocieties(uid, keyword, limit, range, query.communityId);
      if (range === 'local' && result.list.length === 0) {
        const fallback = await this.searchSocieties(uid, keyword, limit, 'all', query.communityId);
        if (fallback.list.length > 0) {
          return { ...base, ...fallback, localFallback: true };
        }
      }
      return { ...base, ...result };
    }
    const hint = PENDING_HINTS[type] ?? '暂无相关内容';
    return { ...base, list: [], nextCursor: null, hasMore: false, pending: true, hint };
  }

  // P11 社团搜索：本地=当前圈启用社团；全网=全部启用社团；按人气倒序
  private async searchSocieties(
    uid: string,
    keyword: string,
    limit: number,
    range: SearchResultRange,
    communityId?: string,
  ): Promise<{ list: SearchSocietyItemVo[]; nextCursor: string | null; hasMore: boolean }> {
    const cid = range === 'local' ? await this.community.resolveFeedCommunityId(uid, communityId) : null;
    const rows = await this.prisma.society.findMany({
      where: {
        status: 'ACTIVE',
        ...(cid ? { communityId: cid } : {}),
        OR: [
          { name: { contains: keyword, mode: 'insensitive' } },
          { slogan: { contains: keyword, mode: 'insensitive' } },
          { intro: { contains: keyword, mode: 'insensitive' } },
          { category: { contains: keyword, mode: 'insensitive' } },
        ],
      },
      orderBy: [{ popularity: 'desc' }, { followerCount: 'desc' }],
      take: limit,
      select: {
        id: true,
        name: true,
        logo: true,
        slogan: true,
        category: true,
        popularity: true,
        followerCount: true,
        _count: { select: { posts: true } },
      },
    });
    return {
      list: rows.map((r) => ({
        id: r.id,
        name: r.name,
        logo: r.logo,
        slogan: r.slogan,
        category: r.category,
        popularity: r.popularity,
        followerCount: r.followerCount,
        postCount: r._count.posts,
      })),
      nextCursor: null,
      hasMore: false,
    };
  }

  // 兼职搜索：复用岗位可见性策略（过期过滤 + 圈子范围）；排序固定按更新时间倒序（对齐逆向 job 无筛选）
  private async searchJobs(
    uid: string,
    keyword: string,
    limit: number,
    range: SearchResultRange,
    cursor?: string,
    recordSearch = true,
  ): Promise<{ list: SearchJobItemVo[]; nextCursor: string | null; hasMore: boolean }> {
    const now = new Date();
    const andFilters: Prisma.JobPostWhereInput[] = [];
    if (range === 'local') {
      const communityId = await this.community.resolveFeedCommunityId(uid);
      andFilters.push(...this.jobVisibility.buildFilters(communityId, now));
    } else {
      // 全网：不限归属圈子，仅要求圈子有效 + 未过期
      andFilters.push(
        {
          OR: [
            { visibilityScope: JobVisibilityScope.ALL_COMMUNITIES },
            {
              visibilityScope: JobVisibilityScope.COMMUNITY,
              community: { is: { status: CommunityStatus.ACTIVE } },
            },
          ],
        },
        { OR: [{ expireAt: null }, { expireAt: { gt: now } }] },
      );
    }
    const jobCursor = cursor ? decodeJobCursor(cursor) : null;
    if (jobCursor) {
      andFilters.push({
        OR: [
          { updatedAt: { lt: jobCursor.updatedAt } },
          { updatedAt: jobCursor.updatedAt, id: { lt: jobCursor.id } },
        ],
      });
    }
    const posts = await this.prisma.jobPost.findMany({
      where: {
        status: JobPostStatus.PUBLISHED,
        deletedAt: null,
        OR: [
          { title: { contains: keyword, mode: 'insensitive' } },
          { description: { contains: keyword, mode: 'insensitive' } },
          { customCategory: { contains: keyword, mode: 'insensitive' } },
        ],
        AND: andFilters,
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { merchant: { select: { shopName: true } } },
    });
    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last ? encodeJobCursor(last.updatedAt, last.id) : null;
    if (recordSearch) {
      void this.confession.recordSearchKeyword(uid, keyword).catch(() => undefined);
    }
    return {
      list: slice.map((p) => ({
        id: p.id,
        title: p.title,
        description: p.description,
        salary: p.salary,
        location: p.location,
        merchantShopName: p.publisherName ?? p.merchant?.shopName ?? '',
        updatedAt: p.updatedAt.toISOString(),
        platformPublished: p.publisherScope === PublicationScope.PLATFORM,
      })),
      nextCursor,
      hasMore,
    };
  }

  async listSubscriptions(uid: string): Promise<{ list: SearchSubscriptionVo[] }> {
    const rows = await this.prisma.searchSubscription.findMany({
      where: { userId: uid },
      orderBy: { createdAt: 'desc' },
    });
    return { list: rows.map((r) => this.toVo(r)) };
  }

  async createSubscription(uid: string, rawKeyword: string): Promise<SearchSubscriptionVo> {
    const keyword = rawKeyword.trim();
    if (!keyword) {
      throw new BizException(20015, '关键词不能为空', HttpStatus.BAD_REQUEST);
    }
    if (keyword.length > KEYWORD_MAX_LEN) {
      throw new BizException(20015, `关键词不能超过 ${KEYWORD_MAX_LEN} 字`, HttpStatus.BAD_REQUEST);
    }
    // 内容安全：先取真实 openid 再传 moderation（v2 必传 openid，红线）
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { openid: true },
    });
    await this.moderation.checkText(keyword, user?.openid);

    const existing = await this.prisma.searchSubscription.findUnique({
      where: { userId_keyword: { userId: uid, keyword } },
    });
    if (existing) return this.toVo(existing); // 幂等：重复返回已有条目

    const count = await this.prisma.searchSubscription.count({ where: { userId: uid } });
    if (count >= SUBSCRIPTION_MAX) {
      throw new BizException(
        20016,
        `订阅关键词最多 ${SUBSCRIPTION_MAX} 个`,
        HttpStatus.BAD_REQUEST,
      );
    }
    try {
      const created = await this.prisma.searchSubscription.create({
        data: { userId: uid, keyword },
      });
      return this.toVo(created);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        // 并发重复创建：回查已有条目幂等返回
        const again = await this.prisma.searchSubscription.findUnique({
          where: { userId_keyword: { userId: uid, keyword } },
        });
        if (again) return this.toVo(again);
      }
      throw e;
    }
  }

  async deleteSubscription(uid: string, id: string): Promise<{ deleted: true }> {
    const sub = await this.prisma.searchSubscription.findFirst({
      where: { id, userId: uid },
      select: { id: true },
    });
    if (!sub) {
      throw new BizException(20017, '订阅不存在', HttpStatus.NOT_FOUND);
    }
    await this.prisma.searchSubscription.deleteMany({ where: { id, userId: uid } });
    return { deleted: true };
  }

  async timeline(
    uid: string,
    id: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<SubscriptionTimelineResult> {
    let keywords: string[];
    if (id === 'all') {
      const subs = await this.prisma.searchSubscription.findMany({
        where: { userId: uid },
        select: { keyword: true },
      });
      keywords = subs.map((s) => s.keyword);
    } else {
      const sub = await this.prisma.searchSubscription.findFirst({
        where: { id, userId: uid },
        select: { keyword: true },
      });
      if (!sub) {
        throw new BizException(20017, '订阅不存在', HttpStatus.NOT_FOUND);
      }
      keywords = [sub.keyword];
    }
    const result = await this.confession.searchPostsByKeywords(uid, keywords, limit, cursor);
    return {
      subscriptionId: id,
      list: result.list,
      nextCursor: result.nextCursor,
      hasMore: result.hasMore,
    };
  }

  private toVo(row: { id: string; keyword: string; createdAt: Date }): SearchSubscriptionVo {
    return { id: row.id, keyword: row.keyword, createdAt: row.createdAt.toISOString() };
  }
}