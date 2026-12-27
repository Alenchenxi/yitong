import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import {
  BoardStatus,
  CommunityMemberRole,
  ContentVisibilityScope,
  Prisma,
  PublicationScope,
  PostStatus,
  TradeStatus,
} from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import { SubscriptionNotifyService } from '../search/subscription-notify.service';
import { PointsService } from '../points/points.service';
import { CommunityService } from '../community/community.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import type { CommentSort } from './dto/comments-query.dto';
import { CreatePostDto, EditPostDto, PeizhenInfoDto, PostVoteDto } from './dto/create-post.dto';
import { FeedQueryDto } from './dto/feed-query.dto';
import { UpdateTradeStatusDto } from './dto/trade-status.dto';
import {
  PEIZHEN_BOARD_ID,
  isValidVisitDate,
  isValidVisitTime,
  toPeizhenInfoVo,
  type PeizhenInfoVo,
} from './peizhen';
import { TRADE_GROUP_ID } from './trade';
import type {
  ActivityTopicVo,
  CommentVo,
  FeedResult,
  HateResult,
  LikeResult,
  LocateResult,
  PageResult,
  PostLikersResult,
  PostRewardersResult,
  PostVo,
  PostVoteVo,
  RecentLikerVo,
  RecentRewarderVo,
  ShareCountResult,
  SharePostResult,
  TopicVo,
} from './types';

// 帖子查询的关联加载：作者信息 + 评论数 + 当前用户是否已赞 + 版块名（P0-30 帖子卡标签）+ 是否带投票（P0-31 帖子卡小标识）
function postInclude(uid: string) {
  return {
    author: { select: { id: true, nickname: true, avatarUrl: true } },
    _count: { select: { comments: true } },
    postLikes: { where: { userId: uid }, select: { id: true }, take: 1 },
    postHates: { where: { userId: uid }, select: { id: true }, take: 1 },
    board: { select: { id: true, name: true, groupId: true } }, // P22 W2 加 groupId 判闲置交易分区
    vote: { select: { id: true } }, // P0-31 仅取存在性（hasVote）；完整投票数据详情接口另查
  } as const;
}
type PostWithAuthor = Prisma.PostGetPayload<{
  include: ReturnType<typeof postInclude>;
}> & { visibility: 'PUBLIC' | 'PRIVATE' | 'DRAFT' };

// P0-10 评论 include：author + replyToUser（被回复用户昵称，用于"回复@user"展示）
const commentAuthorSelect = { id: true, nickname: true, avatarUrl: true } as const;
const replyToUserSelect = { select: { nickname: true } } as const;
// P1-01 回复预览条数：顶级评论列表每条只带前 3 条回复，更多走 /replies 分页
const REPLY_PREVIEW_SIZE = 3;
// P1-01 顶级评论 include：author + replyToUser + 回复预览（前 3 条，时间升序）+ 回复总数 + 当前用户是否赞
const topLevelCommentInclude = (uid: string) =>
  ({
    author: { select: commentAuthorSelect },
    replyToUser: replyToUserSelect,
    replies: {
      orderBy: { createdAt: 'asc' },
      take: REPLY_PREVIEW_SIZE,
      include: {
        author: { select: commentAuthorSelect },
        replyToUser: replyToUserSelect,
        likes: { where: { userId: uid }, select: { id: true }, take: 1 },
      },
    },
    likes: { where: { userId: uid }, select: { id: true }, take: 1 },
    _count: { select: { replies: true } },
  }) as const;

// 首页发现流缓存：5 分钟 TTL，减少高并发下重复查询
interface CacheEntry {
  data: FeedResult;
  expiresAt: number;
}
const feedCache = new Map<string, CacheEntry>();
const FEED_CACHE_TTL_MS = 5 * 60 * 1000;

function invalidateFeedCache() {
  feedCache.clear();
}

function feedCacheKey(uid: string, limit: number, sort: string, communityId?: string): string {
  return `${uid}:${limit}:${sort}:${communityId ?? 'all'}`;
}

// 游标 = base64url JSON { t: createdAtIso, id }，用于 (createdAt DESC, id DESC) 的稳定分页
// 批次2：可选附加 lc(l likeCount)/vc(viewCount) 供帖子搜索排序游标使用，旧游标无这两个字段保持兼容
function encodeCursor(createdAt: Date, id: string, extra?: { lc?: number; vc?: number }): string {
  const payload: Record<string, unknown> = { t: createdAt.toISOString(), id };
  if (extra?.lc !== undefined) payload.lc = extra.lc;
  if (extra?.vc !== undefined) payload.vc = extra.vc;
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor(
  cursor: string,
): { createdAt: Date; id: string; likeCount?: number; viewCount?: number } | null {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const sep = raw.indexOf('|');
    if (sep > 0) {
      const createdAt = new Date(raw.slice(0, sep));
      const id = raw.slice(sep + 1);
      if (Number.isNaN(createdAt.getTime()) || !id) return null;
      return { createdAt, id };
    }
    const parsed = JSON.parse(raw) as { t?: string; id?: string; lc?: unknown; vc?: unknown };
    if (!parsed.t || !parsed.id) return null;
    const createdAt = new Date(parsed.t);
    if (Number.isNaN(createdAt.getTime())) return null;
    const likeCount = typeof parsed.lc === 'number' && Number.isFinite(parsed.lc) ? parsed.lc : undefined;
    const viewCount = typeof parsed.vc === 'number' && Number.isFinite(parsed.vc) ? parsed.vc : undefined;
    return { createdAt, id: parsed.id, likeCount, viewCount };
  } catch {
    return null;
  }
}

// P5 搜索聚合游标：base64url JSON 对象（带排序标记 s），与旧 encodeCursor（分隔符/数组）区分
function encodeSearchCursor(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeSearchCursor(cursor: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// P1-03 @用户：解析 content 中的 @昵称（中文/英文/数字/下划线，1-20 字符）
const AT_RE = /@([一-龥A-Za-z0-9_]{1,20})/g;
// 匿名展示昵称：词库随机组合，每帖独立、不可跨帖关联（真实 uid 仅后台按 authorId 追溯）
const ANON_ADJ = ['浪漫的', '勇敢的', '温柔的', '神秘的', '倔强的', '安静的', '闪闪的', '路过的'];
const ANON_NOUN = ['同学', '小可爱', '过客', '星辰', '树', '风', '月亮', '旅人'];
function generateAnonName(): string {
  const adj = ANON_ADJ[Math.floor(Math.random() * ANON_ADJ.length)] ?? '神秘的';
  const noun = ANON_NOUN[Math.floor(Math.random() * ANON_NOUN.length)] ?? '过客';
  return `${adj}${noun}`;
}

// P0-31 投票常量：2~6 个选项、每项 ≤20 字、默认 7 天截止；点赞墙最近头像 8 个
const VOTE_MIN_OPTIONS = 2;
const VOTE_MAX_OPTIONS = 6;
const VOTE_OPTION_MAX_LEN = 20;
const VOTE_TITLE_MAX_LEN = 30;
const VOTE_DEFAULT_TTL_MS = 7 * 24 * 3600 * 1000;
const VOTE_MAX_TTL_MS = 30 * 24 * 3600 * 1000; // P3 对齐 DuoRelease：投票有效期最长 30 天
const VOTE_MAX_TTL_GRACE_MS = 5 * 60 * 1000; // 客户端计算与服务端到达的时间差宽限
const RECENT_LIKERS_SIZE = 8;
// P0-32 赞赏墙最近头像 8 个（与点赞墙同规格）
const RECENT_REWARDERS_SIZE = 8;
// P7 人品赞赏墙最近头像 8 个
const RECENT_ADMIRERS_SIZE = 8;
// P14 分享单页公开评论第一页条数（对齐逆向 timelineDetail 单页拉正文+评论，评论≥3 时前端展示授权墙）
const SHARE_COMMENT_PAGE_SIZE = 20;
// 阶段2 搜索交易筛选：种子分区「闲置交易」固定 id bg_xianzhi（子版块同 groupId；常量见 ./trade）

@Injectable()
export class ConfessionService {
  private readonly logger = new Logger(ConfessionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    private readonly notification: NotificationService,
    private readonly community: CommunityService,
    private readonly publicationPolicy: PublicationPolicyService,
    private readonly subscriptionNotify: SubscriptionNotifyService,
    @Optional() private readonly points?: PointsService,
  ) {}

  listCircles() {
    return this.prisma.circle.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, icon: true },
    });
  }

  invalidateFeedCache() {
    invalidateFeedCache();
  }

  // P3 返工：版块选择统一校验（创建/编辑复用）——
  // 必选（null/undefined 拒 40021「请选择版块」）；版块存在 + 启用 + 所属分区启用；
  // 选中父版块且存在启用子版块时必须选子版块（40021「请选择子版块」）
  private async assertBoardSelectable(boardId: string | null | undefined): Promise<{ id: string; groupId: string }> {
    if (!boardId) {
      throw new BizException(40021, '请选择版块', HttpStatus.BAD_REQUEST);
    }
    const board = await this.prisma.board.findFirst({
      where: { id: boardId, status: BoardStatus.ENABLED, group: { status: BoardStatus.ENABLED } },
      select: { id: true, parentId: true, groupId: true },
    });
    if (!board) throw new BizException(40021, '版块不存在或已停用', HttpStatus.BAD_REQUEST);
    if (!board.parentId) {
      const childCount = await this.prisma.board.count({
        where: { parentId: board.id, status: BoardStatus.ENABLED },
      });
      if (childCount > 0) throw new BizException(40021, '请选择子版块', HttpStatus.BAD_REQUEST);
    }
    return { id: board.id, groupId: board.groupId };
  }

  async createPost(
    uid: string,
    openid: string,
    circleId: string,
    dto: CreatePostDto,
  ): Promise<PostVo> {
    const circle = await this.prisma.circle.findUnique({ where: { id: circleId } });
    if (!circle) throw new BizException(20001, '圈子不存在');

    // P0-30/P3 版块归属：必选（DuoRelease 版块/子版块必选）；
    // 校验版块存在 + 启用 + 所属分区启用；选中版块若有启用子版块则必须选到子版块（不能停在父版块）
    const boardId = dto.boardId;
    const selectedBoard = await this.assertBoardSelectable(boardId);
    // P0-30 陪诊结构化信息：仅陪诊版块允许携带；归一化（trim/空串置 null/去重/真实日期时间校验），全空落 null
    const peizhenInfo = this.resolveCreatePeizhenInfo(boardId, dto.peizhenInfo);

    // P24-01：服务端草稿（DRAFT）与定时发布（publishAt）已下线，发帖草稿改由前端本地草稿承载；
    // 历史 DRAFT 数据仍可通过 GET /posts/mine/drafts 兼容读取并在编辑后转公开迁移
    if (dto.visibility === 'DRAFT') {
      throw new BizException(20003, '服务端草稿已下线，请使用本地草稿', HttpStatus.BAD_REQUEST);
    }
    if (dto.publishAt) {
      throw new BizException(20003, '定时发布功能已下线', HttpStatus.BAD_REQUEST);
    }
    // P1-11 私密投稿不进入公开审核流：跳过内容安全 + 直接 APPROVED；前台/feed 仅作者可见
    const visibility = dto.visibility ?? 'PUBLIC';
    const isDraftOrPrivate = visibility !== 'PUBLIC';
    // 圈子和发布身份均由服务端决定；封禁先于内容审核与写库拦截。
    const communityId = await this.community.getActiveCommunityId(uid);
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, communityId);
    const publisherScope = await this.publicationPolicy.resolveForUser(uid);

    // P11 社团帖子：optional societyId 须为当前圈子内的启用社团
    const societyId = dto.societyId?.trim() || null;
    if (societyId) {
      const society = await this.prisma.society.findUnique({
        where: { id: societyId },
        select: { id: true, communityId: true, status: true },
      });
      if (!society || society.status !== 'ACTIVE') {
        throw new BizException(20003, '社团不存在或已停用', HttpStatus.BAD_REQUEST);
      }
      if (society.communityId !== communityId) {
        throw new BizException(20003, '社团不属于当前圈子', HttpStatus.BAD_REQUEST);
      }
      // P25-W2 越权防护：仅平台管理员 / 本圈 OWNER|ADMIN / 该社团成员（ADMIN 或已关注 level>=0）可带 societyId 发帖
      if (!(await this.canPostToSociety(uid, societyId, communityId))) {
        throw new BizException(20003, '仅社团管理员或成员可向该社团发帖', HttpStatus.FORBIDDEN);
      }
    }

    // P23-06 异步图片审核（WX_MEDIA_CHECK_ASYNC=true 且凭证可用时启用）：
    // 先同步过文本，图片提交 mediaCheckAsync 后帖子落 PENDING（仅作者可见），回调通过后自动发布。
    // 开关关闭/无凭证 dev mock 时保持原同步 checkImage 行为完全一致。
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    let pendingMediaTasks: Array<{ traceId: string; mediaUrl: string }> | null = null;
    if (!isDraftOrPrivate) {
      await this.moderation.checkText(dto.content, openid);
      if (dto.videoUrl) {
        this.moderation.checkVideoStub(dto.videoUrl);
      }
      const imageUrls = [
        ...(dto.images ?? []),
        ...(dto.videoCover ? [dto.videoCover] : []),
      ].filter((url) => !!url);
      if (asyncImageCheck && imageUrls.length > 0) {
        const submitted: Array<{ traceId: string; mediaUrl: string }> = [];
        let allSubmitted = true;
        for (const url of imageUrls) {
          const r = await this.moderation.submitMediaCheck({ mediaUrl: url, openid });
          if (r?.traceId) submitted.push({ traceId: r.traceId, mediaUrl: url });
          else allSubmitted = false;
        }
        if (allSubmitted) pendingMediaTasks = submitted;
      } else {
        for (const url of dto.images ?? []) {
          await this.moderation.checkImage(url);
        }
        if (dto.videoCover) {
          await this.moderation.checkImage(dto.videoCover);
        }
      }
    }

    // P2-83 图片与视频互斥：服务端强校验（前端发布页同为互斥交互），有视频时忽略 images
    if (dto.videoUrl && (dto.images?.length ?? 0) > 0) {
      throw new BizException(20003, '图片与视频不能同时发布', HttpStatus.BAD_REQUEST);
    }

    // P0-31 投票：匿名帖不允许带投票（防刷票）；选项归一（trim/去空/去重/2~6 项/每项 ≤20 字）+ 截止时间校验；
    // 选项文案落库前走内容安全（先取 openid，与正文同链路）——草稿/私密帖同样检查：
    // 投票创建后不可编辑，草稿转公开时不会有第二次审核机会，此处 fail-closed
    let voteInput: { title: string | null; options: string[]; optionImages: string[]; type: 1 | 2; expireAt: Date } | null = null;
    if (dto.vote) {
      if (dto.isAnonymous) {
        throw new BizException(20008, '匿名帖不支持发起投票', HttpStatus.BAD_REQUEST);
      }
      voteInput = this.normalizeVoteInput(dto.vote);
      if (voteInput.title) {
        await this.moderation.checkText(voteInput.title, openid);
      }
      for (const opt of voteInput.options) {
        await this.moderation.checkText(opt, openid);
      }
      // P3 选项图内容安全（已上传 URL；空串跳过）
      // P25-04：开关开启时投票选项图改走先发后审（帖子落库后异步提交）
      for (const img of voteInput.optionImages) {
        if (img && !asyncImageCheck) await this.moderation.checkImage(img);
      }
    }

    const isAnonymous = !!dto.isAnonymous && !isDraftOrPrivate; // 匿名仅用于公开发布
    // P0 匿名帖不允许关联社团（防止社团主页/关联路径泄露匿名作者）
    if (societyId && isAnonymous) {
      throw new BizException(20003, '匿名帖不支持关联社团', HttpStatus.BAD_REQUEST);
    }

    // 圈子：发帖归属当前圈子（单真相源 = active community）+ 动态数 postCount++
    const post = await this.prisma.$transaction(async (tx) => {
      await this.publicationPolicy.assertOwnerCanManageInTransaction(tx, uid, publisherScope);
      await this.publicationPolicy.assertCommunityInteractionAllowedInTransaction(tx, uid, communityId);
      const created = await tx.post.create({
        data: {
          circleId,
          communityId,
          authorId: uid,
          content: dto.content,
          images: dto.images ?? [],
          tags: dto.tags ?? [],
          isAnonymous,
          anonName: isAnonymous ? generateAnonName() : null,
          videoUrl: dto.videoUrl ?? null,
          videoCover: dto.videoCover ?? null,
          status: pendingMediaTasks ? PostStatus.PENDING : PostStatus.APPROVED,
          publisherScope,
          // P2-92 表白墙帖全圈可见：归属圈子仅供审核/封禁追溯，可见范围不再区分发布者身份（同树洞）
          visibilityScope: ContentVisibilityScope.ALL_COMMUNITIES,
          visibility,
          publishAt: null, // P24-01 定时发布已下线
          allowComment: dto.allowComment !== false, // P3 开放评论（默认 true）
          boardId, // P0-30 版块归属（必选）
          // P22 W2 闲置交易：闲置分区帖子默认在售（非闲置分区恒 null）
          tradeStatus: selectedBoard.groupId === TRADE_GROUP_ID ? TradeStatus.ON_SALE : null,
          // P0-30 陪诊结构化信息（Json；全空落 undefined → DB null）
          ...(peizhenInfo ? { peizhenInfo: peizhenInfo as unknown as Prisma.InputJsonValue } : {}),
          // P0-31/P3 投票（一帖一投票；与帖子同事务创建）
          ...(voteInput
            ? {
                vote: {
                  create: {
                    title: voteInput.title,
                    options: voteInput.options,
                    optionImages: voteInput.optionImages,
                    type: voteInput.type,
                    expireAt: voteInput.expireAt,
                  },
                },
              }
            : {}),
        },
        include: postInclude(uid),
      });
      await tx.community.update({
        where: { id: communityId },
        data: { postCount: { increment: 1 } },
      });
      // P11 社团帖子：同事务建立社团-帖子关联
      if (societyId) {
        await tx.societyPost.create({ data: { societyId, postId: created.id } });
      }
      // P23-06 异步图片审核任务（审核表内部关联 bizType/bizId/openid；匿名帖仍不落 uid/名字）
      if (pendingMediaTasks && openid) {
        for (const t of pendingMediaTasks) {
          await this.moderation.trackMediaCheckTask?.(
            {
              traceId: t.traceId,
              mediaUrl: t.mediaUrl,
              openid,
              bizType: 'post',
              bizId: created.id,
              type: 'image',
            },
            tx,
          );
        }
      }
      return created;
    });
    invalidateFeedCache();
    // 搜索关键词订阅命中 / 发帖奖励：公开帖审核通过（同步通过或异步回调通过）后触发，不阻塞发帖
    if (!isDraftOrPrivate && !pendingMediaTasks) {
      this.subscriptionNotify.schedule({
        id: post.id,
        communityId,
        authorId: uid,
        content: post.content,
      });
      // P24-02 新帖/新闲置 WS 实时推送（关注者；仅公开非匿名已审核帖，内部兜底）
      this.notification?.schedulePostPublished?.({ postId: post.id, authorId: uid, communityId });
      if (this.points) {
        await this.points.awardPost(uid, post.id).catch((e) =>
          this.logger.warn(`points awardPost failed: ${e instanceof Error ? e.message : String(e)}`),
        );
      }
    }
    if (asyncImageCheck && voteInput) {
      const voteImages = voteInput.optionImages.filter((img): img is string => !!img);
      if (voteImages.length > 0) {
        void Promise.resolve(
          this.moderation.submitMediaChecksForBiz?.({
            bizType: 'post_edit',
            bizId: post.id,
            openid,
            mediaUrls: voteImages,
            type: 'image',
          }),
        ).catch(() => undefined);
      }
    }
    return this.toPostVo(post);
  }

  async feed(uid: string, query: FeedQueryDto): Promise<FeedResult> {
    const limit = query.limit ?? 20;
    const sort = query.sort ?? 'latest';
    // 读路径圈子兜底：缺省取当前圈子，未加入兜底默认圈（不抛 80014）
    const communityId = await this.community.resolveFeedCommunityId(uid, query.communityId);
    const cacheKey = feedCacheKey(uid, limit, sort, communityId);
    // 仅首页（无 cursor）发现流走 5 分钟内存缓存；按用户+sort+圈子 分桶，避免 liked 状态串用
    if (!query.cursor && limit <= 20) {
      const cached = feedCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return cached.data;
    }
    const result = sort === 'latest'
      ? await this.queryPosts(uid, query, undefined, communityId)
      : sort === 'follow'
        ? await this.queryFollowPosts(uid, query)
        : await this.queryHotPosts(uid, query, undefined, communityId, sort);
    if (!query.cursor && limit <= 20) {
      feedCache.set(cacheKey, { data: result, expiresAt: Date.now() + FEED_CACHE_TTL_MS });
    }
    return result;
  }

  async listCirclePosts(
    uid: string,
    circleId: string,
    query: FeedQueryDto,
  ): Promise<FeedResult> {
    const circle = await this.prisma.circle.findUnique({ where: { id: circleId } });
    if (!circle) throw new BizException(20001, '圈子不存在');
    const communityId = await this.community.resolveFeedCommunityId(uid, query.communityId);
    return this.queryPosts(uid, query, circleId, communityId);
  }

  // 我的表白墙：当前用户发的帖（CR-008 已删帖不再出现在列表，避免点进详情「帖子不存在」）
  async listMyPosts(uid: string): Promise<{ list: PostVo[] }> {
    const posts = await this.prisma.post.findMany({
      where: { authorId: uid, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: postInclude(uid),
    });
    return { list: posts.map((p) => this.toPostVo(p)) };
  }

  // P1-08 我点赞的帖（按点赞时间倒序分页，仅 APPROVED + 公开 且未软删）
  async listMyLikedPosts(uid: string, page: number, pageSize: number): Promise<PageResult<PostVo>> {
    const [likes, total] = await Promise.all([
      this.prisma.postLike.findMany({
        where: { userId: uid, post: { status: PostStatus.APPROVED, deletedAt: null, visibility: 'PUBLIC' } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { post: { include: postInclude(uid) } },
      }),
      this.prisma.postLike.count({ where: { userId: uid, post: { status: PostStatus.APPROVED, deletedAt: null, visibility: 'PUBLIC' } } }),
    ]);
    const list = likes.map((l) => this.toPostVo(l.post));
    return { list, total, page, pageSize };
  }

  // P1-11 我指定 visibility 的帖子（草稿/私密）
  async listMyByVisibility(uid: string, visibility: 'DRAFT' | 'PRIVATE', page: number, pageSize: number): Promise<PageResult<PostVo>> {
    const [posts, total] = await Promise.all([
      this.prisma.post.findMany({
        where: { authorId: uid, visibility, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: postInclude(uid),
      }),
      this.prisma.post.count({ where: { authorId: uid, visibility, deletedAt: null } }),
    ]);
    return {
      list: posts.map((p) => this.toPostVo(p)),
      total,
      page,
      pageSize,
    };
  }

  // P1-08 我评论过的帖（按最后评论时间倒序去重分页；只展示 APPROVED 帖）
  async listMyCommentedPosts(uid: string, page: number, pageSize: number): Promise<PageResult<PostVo>> {
    // 先聚合：查评论里我评论过的 postId + 该帖评论 max(createdAt)
    const grouped = await this.prisma.comment.groupBy({
      by: ['postId'],
      where: { authorId: uid },
      _max: { createdAt: true },
    });
    const postIds = grouped.map((g) => g.postId);
    if (postIds.length === 0) return { list: [], total: 0, page, pageSize };
    const lastByPost = new Map<string, Date>();
    for (const g of grouped) {
      const t = g._max.createdAt;
      if (t) lastByPost.set(g.postId, t);
    }
    // 按 last comment 时间倒序排 postIds
    postIds.sort((a, b) => {
      const ta = lastByPost.get(a)?.getTime() ?? 0;
      const tb = lastByPost.get(b)?.getTime() ?? 0;
      return tb - ta;
    });
    // 分页
    const slice = postIds.slice((page - 1) * pageSize, page * pageSize);
    if (slice.length === 0) return { list: [], total: postIds.length, page, pageSize };
    const posts = await this.prisma.post.findMany({
      where: { id: { in: slice }, status: PostStatus.APPROVED, deletedAt: null, visibility: 'PUBLIC' },
      include: postInclude(uid),
    });
    // 保持排序：按 last comment desc
    const byId = new Map(posts.map((p) => [p.id, p]));
    const list = slice.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => !!p).map((p) => this.toPostVo(p));
    return { list, total: postIds.length, page, pageSize };
  }

  async getPost(uid: string, id: string): Promise<PostVo> {
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const visibilityScope = this.publicationPolicy.postVisibilityFilter(communityId);
    // P1-11：作者可读自己的 DRAFT/PRIVATE；他人只看 PUBLIC 且 status=APPROVED
    const post = await this.prisma.post.findFirst({
      where: {
        id,
        deletedAt: null,
        OR: [
          { authorId: uid }, // 作者自己可见所有状态
          {
            status: PostStatus.APPROVED,
            visibility: 'PUBLIC',
            AND: [visibilityScope],
          },
        ],
      },
      include: postInclude(uid),
    });
    if (!post) throw new BizException(20003, '帖子不存在');
    // P0-31 详情附完整投票数据（选项/票数/百分比/我的选择/过期态）+ 点赞墙最近 8 个头像
    // P0-32 详情附赞赏墙最近 8 个赞赏者头像（计数 rewardCount/rewardAmount 在 toPostVo 透出）
    // P7 详情附人品赞赏人数/累计/当前用户已赞/最近 8 个赞赏者
    const admireDetailPromise = this.points
      ? this.points.getAdmireDetail('POST', id, uid, RECENT_ADMIRERS_SIZE).catch(() => null)
      : Promise.resolve(null);
    const [voteVo, recentLikers, recentRewarders, admireDetail] = await Promise.all([
      post.vote ? this.buildVoteVo(id, uid) : Promise.resolve(null),
      this.buildRecentLikers(id, uid),
      this.buildRecentRewarders(id, uid),
      admireDetailPromise,
    ]);
    // 圈子：浏览量埋点（ContentView 去重，fire-and-forget；今日上头 = 近24h 聚合）
    this.community.recordContentView('post', id, uid).catch(() => undefined);
    // 人品任务：浏览 5 条不同帖子 +5（同帖同日去重、跳过作者本人；fire-and-forget）
    if (this.points) {
      this.points.recordBrowse(uid, id, post.authorId).catch(() => undefined);
    }
    return {
      ...this.toPostVo(post),
      vote: voteVo,
      recentLikers,
      recentRewarders,
      // 匿名帖 authorId 对外置空；isAuthor 仅回给请求者本人，用于隐藏赞赏入口/展示作者操作
      isAuthor: post.authorId === uid,
      // P24-05 管理标记：平台管理员或帖子所属社团管理员（评论/帖子删除入口）
      canManage: await this.canManagePostContent(uid, id),
      ...(admireDetail
        ? {
            admireCount: admireDetail.count,
            admireTotal: admireDetail.total,
            admired: admireDetail.admired,
            recentAdmirers: admireDetail.recentAdmirers,
          }
        : {}),
    };
  }

  // P14 分享单页公开内容（scene 1154 免登录）：只读且只返回公开已审核未删帖（复用 visibility 规则）；
  // 不回传作者/点赞者/赞赏者/评论者真实用户 ID 与任何当前用户私有态，仅保留公开展示字段
  async getSharePost(id: string): Promise<SharePostResult> {
    const post = await this.prisma.post.findFirst({
      where: {
        id,
        deletedAt: null,
        status: PostStatus.APPROVED,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter('')],
      },
      include: postInclude(''),
    });
    if (!post) throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    const admireDetailPromise = this.points
      ? this.points.getAdmireDetail('POST', id, '', RECENT_ADMIRERS_SIZE).catch(() => null)
      : Promise.resolve(null);
    const [voteVo, commentsResp, recentLikers, recentRewarders, admireDetail] = await Promise.all([
      post.vote ? this.buildVoteVo(id, '') : Promise.resolve(null),
      this.listComments('', id, 1, SHARE_COMMENT_PAGE_SIZE, 'hot'),
      this.buildRecentLikers(id, ''),
      this.buildRecentRewarders(id, ''),
      admireDetailPromise,
    ]);
    const stripComment = (c: CommentVo): CommentVo => ({
      ...c,
      authorId: '',
      liked: false,
      admired: false,
      replies: c.replies.map((r) => ({ ...r, authorId: '', liked: false, admired: false })),
    });
    return {
      post: {
        ...this.toPostVo(post),
        authorId: '', // 公开单页不暴露作者真实 uid（匿名帖本已置空）
        liked: false,
        vote: voteVo,
        recentLikers: recentLikers.map((l) => ({ ...l, userId: '', isMe: false })),
        recentRewarders: recentRewarders.map((r) => ({ ...r, userId: '', isMe: false })),
        isAuthor: false,
        ...(admireDetail
          ? {
              admireCount: admireDetail.count,
              admireTotal: admireDetail.total,
              admired: false,
              recentAdmirers: admireDetail.recentAdmirers.map((a) => ({ ...a, userId: '', isMe: false })),
            }
          : { admireCount: 0, admireTotal: 0, admired: false, recentAdmirers: [] }),
      },
      comments: commentsResp.list.map(stripComment),
      total: commentsResp.total,
      page: 1,
      pageSize: SHARE_COMMENT_PAGE_SIZE,
    };
  }

  // P14 分享计数（转发好友/朋友圈）：仅公开已审核未删帖可计数；返回最新总数与本次增量
  async incrementShareCount(postId: string): Promise<ShareCountResult> {
    const updated = await this.prisma.post.updateMany({
      where: {
        id: postId,
        deletedAt: null,
        status: PostStatus.APPROVED,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter('')],
      },
      data: { shareCount: { increment: 1 } },
    });
    if (updated.count === 0) throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    const row = await this.prisma.post.findUnique({ where: { id: postId }, select: { shareCount: true } });
    return { shareCount: row?.shareCount ?? 1, shareTimesIncrement: 1 };
  }

  // 累计浏览数自增（fire-and-forget；updateMany 避免并发删帖 P2025）
  async incrementViewCount(postId: string): Promise<void> {
    await this.prisma.post.updateMany({
      where: { id: postId, deletedAt: null },
      data: { viewCount: { increment: 1 } },
    });
  }

  // P23-06 异步图片审核回调：全部图片 APPROVED -> 帖子 PENDING->APPROVED + 发布副作用（幂等只执行一次）
  async onMediaCheckApproved(postId: string): Promise<boolean> {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, deletedAt: null },
      select: { id: true, authorId: true, communityId: true, content: true, visibility: true },
    });
    if (!post) return false;
    const changed = await this.prisma.post.updateMany({
      where: { id: postId, status: PostStatus.PENDING, deletedAt: null },
      data: { status: PostStatus.APPROVED },
    });
    if (changed.count !== 1) return false;
    invalidateFeedCache();
    if (post.visibility === 'PUBLIC') {
      this.subscriptionNotify.schedule({
        id: post.id,
        communityId: post.communityId,
        authorId: post.authorId,
        content: post.content,
      });
      // P24-02 异步图片审核通过后补推新帖/新闲置 WS 帧
      this.notification?.schedulePostPublished?.({
        postId: post.id,
        authorId: post.authorId,
        communityId: post.communityId,
      });
      if (this.points) {
        await this.points.awardPost(post.authorId, post.id).catch((e) =>
          this.logger.warn(`points awardPost failed: ${e instanceof Error ? e.message : String(e)}`),
        );
      }
    }
    return true;
  }

  // P23-06 异步图片审核回调：任一图片 RISKY -> 帖子 PENDING->REJECTED + 留痕 + 通知作者（幂等）
  async onMediaCheckRejected(postId: string, reason = '图片审核未通过'): Promise<boolean> {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, deletedAt: null },
      select: { id: true, authorId: true, status: true },
    });
    if (!post) return false;
    const changed = await this.prisma.post.updateMany({
      where: { id: postId, status: PostStatus.PENDING, deletedAt: null },
      data: { status: PostStatus.REJECTED },
    });
    if (changed.count !== 1) return false;
    invalidateFeedCache();
    if (this.prisma.moderationRecord) {
      await this.prisma.moderationRecord
        .create({
          data: {
            targetType: 'post',
            targetId: postId,
            reason,
            status: 'REJECTED',
          },
        })
        .catch((e: unknown) =>
          this.logger.warn(`media check moderation record failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    void this.notification
      .create({
        userId: post.authorId,
        type: NotificationType.POST_TAKEDOWN,
        title: '表白墙 · 审核未通过',
        content: '你发布的帖子图片未通过内容审核，已不予展示，请修改后重新发布',
        targetType: 'post',
        targetId: postId,
      })
      .catch((e: unknown) =>
        this.logger.warn(`notify media check reject failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    return true;
  }

  // P1-10 帖子编辑（仅作者；过内容安全；status 保持 APPROVED；UPDATE editedAt）
  // P0-30/P3：boardId/peizhenInfo 可编辑——boardId 不传=保持、传值=校验后切换、传 null=拒绝（必选口径）；
  //        切到非陪诊版块时联动清空 peizhenInfo（防残留）
  async editPost(uid: string, postId: string, openid: string, dto: EditPostDto): Promise<PostVo> {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, deletedAt: null },
      select: {
        id: true,
        authorId: true,
        isAnonymous: true,
        anonName: true,
        publisherScope: true,
        communityId: true,
        status: true, // P23-06 异步图片审核中不允许编辑（避免旧任务回调耗尽新内容）
        visibility: true, // P1-11 判断草稿/私密→公开是否触发订阅命中
        boardId: true, // P0-30 编辑时判断「未传 boardId」的保持语义
        tradeStatus: true, // P22 W2 编辑切版块时联动维护交易状态
        board: { select: { groupId: true } }, // P22 W2 判断是否闲置交易分区
        vote: { select: { id: true } }, // P0-31 编辑投票判断（已有投票则拒绝修改）
      },
    });
    if (!post) throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    if (post.authorId !== uid) throw new BizException(10003, '只有作者可编辑', HttpStatus.FORBIDDEN);
    if (post.status === PostStatus.PENDING) {
      throw new BizException(20003, '帖子审核中，请稍后再编辑', HttpStatus.CONFLICT);
    }
    // P24-01：服务端草稿与定时发布已下线（历史 DRAFT 仍可编辑转公开/私密迁移）
    if (dto.visibility === 'DRAFT') {
      throw new BizException(20003, '服务端草稿已下线，请使用本地草稿', HttpStatus.BAD_REQUEST);
    }
    if (dto.publishAt) {
      throw new BizException(20003, '定时发布功能已下线', HttpStatus.BAD_REQUEST);
    }
    await this.publicationPolicy.assertOwnerCanManage(uid, post.publisherScope);
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, post.communityId);

    // P3 返工：版块必选口径与创建一致——undefined=保持现值；传值=校验（存在+启用+分区启用+子版块规则）后切换；
    // 显式传 null=清空不再允许（与创建必选一致，抛 40021「请选择版块」）
    let boardIdForUpdate: string | undefined;
    let boardGroupIdForUpdate: string | undefined;
    if (dto.boardId === null) {
      await this.assertBoardSelectable(null);
    } else if (dto.boardId !== undefined) {
      const selected = await this.assertBoardSelectable(dto.boardId);
      boardIdForUpdate = dto.boardId;
      boardGroupIdForUpdate = selected.groupId;
    }
    const finalBoardId = boardIdForUpdate !== undefined ? boardIdForUpdate : post.boardId;
    const finalGroupId = boardGroupIdForUpdate !== undefined ? boardGroupIdForUpdate : post.board?.groupId;
    // P22 W2 闲置交易：切到非闲置分区清空交易状态（防残留）；切入闲置分区且原状态为空时置在售
    let tradeStatusForUpdate: TradeStatus | null | undefined;
    if (finalGroupId !== TRADE_GROUP_ID) {
      tradeStatusForUpdate = null;
    } else if (post.tradeStatus == null) {
      tradeStatusForUpdate = TradeStatus.ON_SALE;
    }
    // P0-30 陪诊信息编辑：显式携带但最终版块非陪诊 → 与 createPost 同口径抛 20003；
    // 非陪诊（未携带）→ 恒清空（含切走陪诊的残留清理）；陪诊 → 传了就归一化覆盖、没传保持
    let peizhenForUpdate: Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined;
    if (dto.peizhenInfo && finalBoardId !== PEIZHEN_BOARD_ID) {
      throw new BizException(20003, '陪诊信息仅陪诊版块支持', HttpStatus.BAD_REQUEST);
    }
    if (finalBoardId !== PEIZHEN_BOARD_ID) {
      peizhenForUpdate = Prisma.JsonNull;
    } else if (dto.peizhenInfo) {
      const vo = this.normalizePeizhenInfo(dto.peizhenInfo);
      peizhenForUpdate = vo ? (vo as unknown as Prisma.InputJsonValue) : Prisma.JsonNull;
    }

    // P1-10 编辑仍走内容安全 + 图片/视频审核
    // P2-83 图片与视频互斥：服务端强校验（与 createPost 同口径），有视频时忽略 images
    if (dto.videoUrl && (dto.images?.length ?? 0) > 0) {
      throw new BizException(20003, '图片与视频不能同时发布', HttpStatus.BAD_REQUEST);
    }
    await this.moderation.checkText(dto.content, openid);
    // P25-04：开关开启时编辑图片改走先发后审（更新后异步提交）
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (!asyncImageCheck) {
      for (const url of dto.images ?? []) await this.moderation.checkImage(url);
      if (dto.videoCover) await this.moderation.checkImage(dto.videoCover);
    }
    if (dto.videoUrl) this.moderation.checkVideoStub(dto.videoUrl);

    // P0-31 投票编辑：已有投票且携带 vote → 400 拒（投票创建后不可改）；
    // 从未有过投票的帖允许新增（与创建同校验：匿名帖拒、选项归一、截止时间、选项文案走内容安全）
    let voteCreate: { title: string | null; options: string[]; optionImages: string[]; type: 1 | 2; expireAt: Date } | null = null;
    if (dto.vote) {
      if (post.vote) {
        throw new BizException(20007, '帖子已带投票，不能修改投票', HttpStatus.BAD_REQUEST);
      }
      if (dto.isAnonymous || post.isAnonymous) {
        throw new BizException(20008, '匿名帖不支持发起投票', HttpStatus.BAD_REQUEST);
      }
      voteCreate = this.normalizeVoteInput(dto.vote);
      if (voteCreate.title) {
        await this.moderation.checkText(voteCreate.title, openid);
      }
      for (const opt of voteCreate.options) {
        await this.moderation.checkText(opt, openid);
      }
      for (const img of voteCreate.optionImages) {
        if (img && !asyncImageCheck) await this.moderation.checkImage(img);
      }
    }

    const updated = await this.prisma.post.update({
      where: { id: postId },
      data: {
        content: dto.content,
        images: dto.images ?? [],
        tags: dto.tags ?? [],
        videoUrl: dto.videoUrl ?? null,
        videoCover: dto.videoCover ?? null,
        // P1-11：编辑可改 visibility（例：草稿保存后发布；私密改公开）
        ...(dto.visibility ? { visibility: dto.visibility } : {}),
        editedAt: new Date(),
        updatedAt: new Date(), // CR-008 编辑刷新更新时间（最新流排序键）
        boardId: boardIdForUpdate, // P0-30 undefined=保持
        peizhenInfo: peizhenForUpdate, // P0-30 undefined=保持
        tradeStatus: tradeStatusForUpdate, // P22 W2 undefined=保持
        // P3 开放评论：不传=保持原值；显式传布尔则覆盖
        ...(dto.allowComment !== undefined ? { allowComment: dto.allowComment } : {}),
        // P0-31/P3 仅允许给从未有过投票的帖新增投票（voteCreate 为 null 时不触碰既有投票）
        ...(voteCreate
          ? {
              vote: {
                create: {
                  title: voteCreate.title,
                  options: voteCreate.options,
                  optionImages: voteCreate.optionImages,
                  type: voteCreate.type,
                  expireAt: voteCreate.expireAt,
                },
              },
            }
          : {}),
      },
      include: postInclude(uid),
    });
    invalidateFeedCache();
    if (asyncImageCheck) {
      const editedImages = [
        ...(dto.images ?? []),
        ...(dto.videoCover ? [dto.videoCover] : []),
        ...(voteCreate?.optionImages.filter((img): img is string => !!img) ?? []),
      ].filter((url): url is string => !!url);
      if (editedImages.length > 0) {
        void Promise.resolve(
          this.moderation.submitMediaChecksForBiz?.({
            bizType: 'post_edit',
            bizId: postId,
            openid,
            mediaUrls: editedImages,
            type: 'image',
          }),
        ).catch(() => undefined);
      }
    }
    // 搜索关键词订阅命中：草稿/私密→公开编辑后异步触发（已有通知去重，不阻塞编辑）
    if (updated.visibility === 'PUBLIC' && post.visibility !== 'PUBLIC') {
      this.subscriptionNotify.schedule({
        id: updated.id,
        communityId: updated.communityId,
        authorId: updated.authorId,
        content: updated.content,
      });
      // P24-02 草稿/私密转公开后补推新帖/新闲置 WS 帧
      this.notification?.schedulePostPublished?.({
        postId: updated.id,
        authorId: updated.authorId,
        communityId: updated.communityId,
      });
      // 人品任务：草稿/私密转公开（审核通过）发帖奖励；失败不阻断编辑
      if (this.points) {
        await this.points.awardPost(uid, updated.id).catch((e) =>
          this.logger.warn(`points awardPost failed: ${e instanceof Error ? e.message : String(e)}`),
        );
      }
    }
    return this.toPostVo(updated);
  }

  // P25-W2 社团发帖权限：平台管理员 / 本圈 OWNER|ADMIN / 该社团成员（role=ADMIN 或已关注 level>=0）
  private async canPostToSociety(uid: string, societyId: string, communityId: string): Promise<boolean> {
    if (!uid) return false;
    if (await this.publicationPolicy.isPlatformUser(uid)) return true;
    const communityManager = await this.prisma.communityMember.findFirst({
      where: {
        communityId,
        userId: uid,
        role: { in: [CommunityMemberRole.OWNER, CommunityMemberRole.ADMIN] },
      },
      select: { id: true },
    });
    if (communityManager) return true;
    const member = await this.prisma.societyMember.findFirst({
      where: {
        societyId,
        userId: uid,
        OR: [{ role: 'ADMIN' }, { level: { gte: 0 } }],
      },
      select: { id: true },
    });
    return !!member;
  }

  // P24-05 帖子内容管理权限：平台管理员，或帖子所属社团的 ADMIN 成员（登录码/管理范围提权后写入）
  private async canManagePostContent(uid: string, postId: string): Promise<boolean> {
    if (!uid) return false;
    if (await this.publicationPolicy.isPlatformUser(uid)) return true;
    const link = await this.prisma.societyPost.findFirst({
      where: {
        postId,
        society: { status: 'ACTIVE', members: { some: { userId: uid, role: 'ADMIN' } } },
      },
      select: { id: true },
    });
    return !!link;
  }

  // P25 管理员删帖/删评审计：平台管理员写 AdminAuditLog（action=post.delete/comment.delete）；社团管理员写 ModerationRecord（留痕不阻断删除）
  private async auditAdminContentDelete(
    uid: string,
    targetType: 'post' | 'comment',
    targetId: string,
    postMeta?: { publisherScope?: PublicationScope | string | null; communityId?: string | null } | null,
  ): Promise<void> {
    try {
      const isPlatform = await this.publicationPolicy.isPlatformUser(uid);
      if (isPlatform) {
        let actorOpenid: string | null = null;
        let actorAdminId: string | null = null;
        try {
          const user = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
          actorOpenid = user?.openid ?? null;
          if (actorOpenid) {
            const admin = await this.prisma.adminUser.findUnique({
              where: { openid: actorOpenid },
              select: { id: true },
            });
            actorAdminId = admin?.id ?? null;
          }
        } catch {
          /* 审计补全失败不阻断删除 */
        }
        await this.prisma.adminAuditLog.create({
          data: {
            actorAdminId,
            actorOpenid,
            action: `${targetType}.delete`,
            targetType,
            targetId,
            details: { via: 'platform_admin' },
          },
        });
      } else {
        await this.prisma.moderationRecord.create({
          data: {
            targetType,
            targetId,
            targetPublisherScope: (postMeta?.publisherScope as PublicationScope | undefined) ?? null,
            targetCommunityId: postMeta?.communityId ?? null,
            reason: targetType === 'post' ? '社团管理员删除帖子' : '社团管理员删除评论',
            status: 'APPROVED',
            reviewerId: uid,
            result: '社团管理员删除',
            resolvedAt: new Date(),
          },
        });
      }
    } catch (e) {
      this.logger.warn(
        `audit admin ${targetType} delete failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  // P1-10 帖子软删（作者本人；P24-05 扩展：平台管理员或帖子所属社团管理员；deletedAt=now；listMyPosts 仍可见；getPost/listFeed/getCircle 不可见）
  async deletePost(uid: string, postId: string) {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, deletedAt: null },
      select: { id: true, authorId: true, communityId: true, publisherScope: true },
    });
    if (!post) throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    const isAuthor = post.authorId === uid;
    if (!isAuthor) {
      // P24-05：非作者仅平台管理员/帖子所属社团管理员可删（拉黑/越权 10003）
      if (!(await this.canManagePostContent(uid, postId))) {
        throw new BizException(10003, '只有作者可删除', HttpStatus.FORBIDDEN);
      }
      await this.auditAdminContentDelete(uid, 'post', postId, post);
    } else {
      await this.publicationPolicy.assertOwnerCanManage(uid, post.publisherScope);
      await this.publicationPolicy.assertCommunityInteractionAllowed(uid, post.communityId);
    }
    await this.prisma.post.update({ where: { id: postId }, data: { deletedAt: new Date() } });
    // 人品风控：作者删帖扣回该帖发帖奖励（POST+FIRST_POST）；失败不阻断删帖（管理员删帖不扣回作者奖励）
    if (isAuthor && this.points) {
      await this.points.revokePostReward(uid, postId).catch((e) =>
        this.logger.warn(`points revokePostReward failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }
    // 圈子动态数 postCount--（best-effort）
    if (post.communityId) {
      this.prisma.community
        .update({ where: { id: post.communityId }, data: { postCount: { decrement: 1 } } })
        .catch(() => undefined);
    }
    invalidateFeedCache();
    return { deleted: true };
  }

  // P22 W2 闲置交易：作者标记已售出 / 重新上架（仅闲置交易分区 bg_xianzhi 下的帖子；纯信息发布不接支付）
  async updateTradeStatus(
    uid: string,
    postId: string,
    dto: UpdateTradeStatusDto,
  ): Promise<{ id: string; tradeStatus: 'ON_SALE' | 'SOLD' }> {
    const status = dto?.status;
    if (status !== TradeStatus.ON_SALE && status !== TradeStatus.SOLD) {
      throw new BizException(20022, '交易状态无效', HttpStatus.BAD_REQUEST);
    }
    const post = await this.prisma.post.findFirst({
      where: { id: postId, deletedAt: null },
      select: {
        id: true,
        authorId: true,
        publisherScope: true,
        communityId: true,
        board: { select: { groupId: true } },
      },
    });
    if (!post) throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    if (post.authorId !== uid) throw new BizException(10003, '只有作者可操作', HttpStatus.FORBIDDEN);
    await this.publicationPolicy.assertOwnerCanManage(uid, post.publisherScope);
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, post.communityId);
    if (post.board?.groupId !== TRADE_GROUP_ID) {
      throw new BizException(20021, '仅闲置交易版块的帖子支持标记交易状态', HttpStatus.BAD_REQUEST);
    }
    await this.prisma.post.update({ where: { id: postId }, data: { tradeStatus: status } });
    invalidateFeedCache();
    return { id: postId, tradeStatus: status };
  }

  async toggleLike(uid: string, postId: string): Promise<LikeResult> {
    const communityId = await this.community.getActiveCommunityId(uid);
    const post = await this.prisma.post.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
      },
      select: { id: true, authorId: true, images: true, videoCover: true },
    });
    if (!post) throw new BizException(20003, '帖子不存在');
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, communityId);

    const existing = await this.prisma.postLike.findUnique({
      where: { postId_userId: { postId, userId: uid } },
    });
    if (existing) {
      try {
        await this.prisma.$transaction([
          this.prisma.postLike.delete({ where: { id: existing.id } }),
          this.prisma.post.update({
            where: { id: postId },
            data: { likeCount: { decrement: 1 } },
          }),
        ]);
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
      }
      const after = await this.prisma.post.findUnique({
        where: { id: postId },
        select: { likeCount: true },
      });
      const liked = await this.prisma.postLike.findUnique({
        where: { postId_userId: { postId, userId: uid } },
        select: { id: true },
      });
      invalidateFeedCache();
      return { liked: !!liked, likeCount: Math.max(0, after?.likeCount ?? 0) };
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // 赞/踩互斥：点赞时移除已有点踩，避免同时计数
        const hadHate = await tx.postHate.findUnique({
          where: { postId_userId: { postId, userId: uid } },
          select: { id: true },
        });
        if (hadHate) await tx.postHate.delete({ where: { id: hadHate.id } });
        await tx.postLike.create({ data: { postId, userId: uid } });
        await tx.post.update({
          where: { id: postId },
          data: {
            likeCount: { increment: 1 },
            ...(hadHate ? { hateCount: { decrement: 1 } } : {}),
          },
        });
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    const after = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { likeCount: true },
    });
    const liked = await this.prisma.postLike.findUnique({
      where: { postId_userId: { postId, userId: uid } },
      select: { id: true },
    });
    invalidateFeedCache();
    // P0-11 赞通知（不通知自己；取消赞不通知）
    if (liked && post.authorId !== uid) {
      void this.notification
        .createFromActor({
          actorUid: uid,
          targetUid: post.authorId,
          type: NotificationType.POST_LIKE,
          title: '表白墙 · 新点赞',
          content: (a) => `${a} 赞了你的帖子`,
          targetType: 'post',
          targetId: postId,
          thumbUrl: post.images?.[0] ?? post.videoCover ?? undefined,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify like failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    return { liked: !!liked, likeCount: after?.likeCount ?? 0 };
  }

  // P27 帖子踩/反对 toggle：与点赞同口径（需登录由路由守卫保证、可见性/软删/审核校验、幂等取消、计数）
  async toggleHate(uid: string, postId: string): Promise<HateResult> {
    const communityId = await this.community.getActiveCommunityId(uid);
    const post = await this.prisma.post.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
      },
      select: { id: true },
    });
    if (!post) throw new BizException(20003, '帖子不存在');
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, communityId);

    const existing = await this.prisma.postHate.findUnique({
      where: { postId_userId: { postId, userId: uid } },
      select: { id: true },
    });
    if (existing) {
      try {
        await this.prisma.$transaction([
          this.prisma.postHate.delete({ where: { id: existing.id } }),
          this.prisma.post.update({
            where: { id: postId },
            data: { hateCount: { decrement: 1 } },
          }),
        ]);
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
      }
      const after = await this.prisma.post.findUnique({
        where: { id: postId },
        select: { hateCount: true },
      });
      const hated = await this.prisma.postHate.findUnique({
        where: { postId_userId: { postId, userId: uid } },
        select: { id: true },
      });
      invalidateFeedCache();
      return { hated: !!hated, hateCount: Math.max(0, after?.hateCount ?? 0) };
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // 赞/踩互斥：点踩时移除已有点赞
        const hadLike = await tx.postLike.findUnique({
          where: { postId_userId: { postId, userId: uid } },
          select: { id: true },
        });
        if (hadLike) await tx.postLike.delete({ where: { id: hadLike.id } });
        await tx.postHate.create({ data: { postId, userId: uid } });
        await tx.post.update({
          where: { id: postId },
          data: {
            hateCount: { increment: 1 },
            ...(hadLike ? { likeCount: { decrement: 1 } } : {}),
          },
        });
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    const after = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { hateCount: true },
    });
    const hated = await this.prisma.postHate.findUnique({
      where: { postId_userId: { postId, userId: uid } },
      select: { id: true },
    });
    invalidateFeedCache();
    return { hated: !!hated, hateCount: Math.max(0, after?.hateCount ?? 0) };
  }

  async createComment(
    uid: string,
    openid: string,
    postId: string,
    dto: CreateCommentDto,
  ): Promise<CommentVo> {
    const communityId = await this.community.getActiveCommunityId(uid);
    const post = await this.prisma.post.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
      },
      select: { id: true, authorId: true, allowComment: true, images: true, videoCover: true },
    });
    if (!post) throw new BizException(20003, '帖子不存在');
    // P3 开放评论：作者关闭评论的帖子拒绝新评论（回复同受此约束）
    if (post.allowComment === false) {
      throw new BizException(20015, '该帖已关闭评论', HttpStatus.BAD_REQUEST);
    }
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, communityId);

    // P6 评论图片：允许纯图片评论（content 可为空），但内容/图片至少一项非空
    const image = dto.image?.trim() || null;
    if (!dto.content.trim() && !image) {
      throw new BizException(20004, '评论内容不能为空', HttpStatus.BAD_REQUEST);
    }
    if (dto.content.trim()) {
      await this.moderation.checkText(dto.content, openid);
    }
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (image && !asyncImageCheck) {
      await this.moderation.checkImage(image);
    }

    // P0-10 回复：parentId 必须指向同帖顶级评论；replyToId 指向被回复的具体评论/回复（取其 author 存 replyToUserId）
    // P6 软删评论不可再回复
    let parentId: string | null = null;
    let replyToUserId: string | null = null;
    if (dto.parentId) {
      const parent = await this.prisma.comment.findFirst({
        where: { id: dto.parentId, postId, deletedAt: null },
        select: { id: true, parentId: true, authorId: true },
      });
      if (!parent) throw new BizException(20005, '评论不存在');
      if (parent.parentId !== null) throw new BizException(20005, '只能回复顶级评论');
      parentId = parent.id;
      const replyToId = dto.replyToId ?? parent.id;
      const replyTarget = await this.prisma.comment.findFirst({
        where: { id: replyToId, postId, deletedAt: null },
        select: { authorId: true },
      });
      if (!replyTarget) throw new BizException(20005, '被回复的评论不存在');
      replyToUserId = replyTarget.authorId;
    }

    const comment = await this.prisma.comment.create({
      data: { postId, authorId: uid, content: dto.content, image, parentId, replyToUserId },
      include: {
        author: { select: commentAuthorSelect },
        replyToUser: replyToUserSelect,
      },
    });
    invalidateFeedCache();
    if (asyncImageCheck && image) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'post_comment',
          bizId: comment.id,
          openid,
          mediaUrls: [image],
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    // 人品任务：评论（≥5 字未删）每日最多 3 条每条 +5；失败不阻断评论
    if (this.points) {
      await this.points.awardComment(uid, comment.id, dto.content).catch((e) =>
        this.logger.warn(`points awardComment failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }
    // P0-11 表白墙来源化消息：回复通知被回复用户；顶级评论通知帖子作者（均不通知自己）
    // P1-01 extraId=commentId：通知点击跳转详情页后定位到具体评论/回复
    if (parentId && replyToUserId) {
      void this.notification
        .createFromActor({
          actorUid: uid,
          targetUid: replyToUserId,
          type: NotificationType.COMMENT_REPLY,
          title: '表白墙 · 新回复',
          content: (a) => `${a} 回复了你的评论`,
          targetType: 'post',
          targetId: postId,
          extraId: comment.id,
          thumbUrl: post.images?.[0] ?? post.videoCover ?? undefined,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify reply failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    } else if (!parentId) {
      void this.notification
        .createFromActor({
          actorUid: uid,
          targetUid: post.authorId,
          type: NotificationType.POST_COMMENT,
          title: '表白墙 · 新评论',
          content: (a) => `${a} 评论了你的帖子`,
          targetType: 'post',
          targetId: postId,
          extraId: comment.id,
          thumbUrl: post.images?.[0] ?? post.videoCover ?? undefined,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify comment failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    // P1-03 @用户通知：解析 @昵称（去重、不通知自己） → 异步发送
    void this.notifyMentions(uid, comment, post.images?.[0] ?? post.videoCover ?? undefined).catch((e: unknown) =>
      this.logger.warn(`notify mention failed: ${e instanceof Error ? e.message : String(e)}`),
    );

    return this.toCommentVo(comment);
  }

  // P1-03 解析评论 content 中 @昵称 -> 发送 mention 通知
  private async notifyMentions(actorUid: string, comment: {
    id: string;
    postId: string;
    content: string;
  }, thumbUrl?: string) {
    const set = new Set<string>();
    for (const m of comment.content.matchAll(AT_RE)) {
      const nick = m[1];
      if (nick) set.add(nick);
    }
    if (set.size === 0) return;
    const targets = await this.prisma.user.findMany({
      where: { nickname: { in: [...set] }, deletedAt: null },
      select: { id: true, nickname: true },
    });
    for (const u of targets) {
      if (u.id === actorUid) continue; // 不通知自己
      void this.notification
        .createFromActor({
          actorUid,
          targetUid: u.id,
          type: NotificationType.COMMENT_MENTION,
          title: '表白墙 · @了你',
          content: (a) => `${a} 在评论中提到了你`,
          targetType: 'post',
          targetId: comment.postId,
          extraId: comment.id,
          thumbUrl,
        })
        .catch(() => undefined);
    }
  }

  async listComments(
    uid: string,
    postId: string,
    page: number,
    pageSize: number,
    sort: CommentSort = 'hot',
  ): Promise<PageResult<CommentVo>> {
    // P6 评论排序三态：hot=置顶+热度（likeCount/回复数/时间 desc，保持原顺序）；time_asc=时间正序；time_desc=时间倒序
    // 置顶评论在三种排序下均排最前
    const orderBy: Prisma.CommentOrderByWithRelationInput[] =
      sort === 'time_asc'
        ? [{ pinned: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }]
        : sort === 'time_desc'
          ? [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
          : [
              { pinned: 'desc' },
              { likeCount: 'desc' },
              { replies: { _count: 'desc' } },
              { createdAt: 'desc' },
              { id: 'desc' }, // P6 返工：同热度同时间按 id 兜底，翻页稳定
            ];
    const [topLevel, total, pinned] = await Promise.all([
      this.prisma.comment.findMany({
        where: { postId, parentId: null },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: topLevelCommentInclude(uid),
      }),
      this.prisma.comment.count({ where: { postId, parentId: null } }),
      // P1-04：第一页额外附置顶评论（即使不在分页结果里也展示在置顶区）
      page === 1
        ? this.prisma.comment.findMany({
            where: { postId, parentId: null, pinned: true },
            orderBy: { likeCount: 'desc' },
            include: topLevelCommentInclude(uid),
          })
        : Promise.resolve([] as never[]),
    ]);
    // P7 人品赞赏：批量查本页评论/回复的赞赏人数/累计/已赞态（失败不阻断评论列表）
    const commentIds: string[] = [];
    for (const c of [...topLevel, ...pinned]) {
      commentIds.push(c.id);
      for (const r of c.replies) commentIds.push(r.id);
    }
    const admireStats = this.points
      ? await this.points.getAdmireStatsMap('COMMENT', commentIds, uid).catch(() => new Map())
      : new Map();
    const toView = (c: (typeof topLevel)[number]) =>
      this.toCommentVo(
        c,
        c.replies.map((r) => this.toCommentVo(r, [], 0, admireStats.get(r.id))),
        c._count.replies,
        admireStats.get(c.id),
      );
    const list = topLevel.map(toView);
    // P1-04：第一页将置顶评论合并到顶部（去重）
    const pinnedVos = pinned.map(toView);
    const seen = new Set(list.map((c) => c.id));
    const merged = [...pinnedVos.filter((c) => !seen.has(c.id) || true), ...list].filter((c, i, arr) => arr.findIndex((x) => x.id === c.id) === i);
    // pinned 永远置顶，普通评论保持原序
    merged.sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return 0;
    });
    return { list: merged, total: total + pinnedVos.filter((c) => !seen.has(c.id)).length, page, pageSize };
  }

  // P1-01 回复分页：顶级评论的完整回复列表（时间升序，page/pageSize）
  async listReplies(
    uid: string,
    postId: string,
    commentId: string,
    page: number,
    pageSize: number,
  ): Promise<PageResult<CommentVo>> {
    const parent = await this.prisma.comment.findFirst({
      where: { id: commentId, postId },
      select: { id: true, parentId: true },
    });
    if (!parent) throw new BizException(20005, '评论不存在');
    if (parent.parentId !== null) throw new BizException(20005, '只能查看顶级评论的回复');

    const [replies, total] = await Promise.all([
      this.prisma.comment.findMany({
        where: { postId, parentId: commentId },
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          author: { select: commentAuthorSelect },
          replyToUser: replyToUserSelect,
          likes: { where: { userId: uid }, select: { id: true }, take: 1 },
        },
      }),
      this.prisma.comment.count({ where: { postId, parentId: commentId } }),
    ]);
    const replyIds = replies.map((r) => r.id);
    const admireStats = this.points
      ? await this.points.getAdmireStatsMap('COMMENT', replyIds, uid).catch(() => new Map())
      : new Map();
    return {
      list: replies.map((r) => this.toCommentVo(r, [], 0, admireStats.get(r.id))),
      total,
      page,
      pageSize,
    };
  }

  // P1-01 跳转定位：目标评论（或回复）所属顶级评论 + 其在顶级评论分页（createdAt desc）中的页码
  async locateComment(postId: string, commentId: string, pageSize: number): Promise<LocateResult> {
    const target = await this.prisma.comment.findFirst({
      where: { id: commentId, postId },
      select: { id: true, parentId: true },
    });
    if (!target) throw new BizException(20005, '评论不存在');
    const threadRootId = target.parentId ?? target.id;
    const root = await this.prisma.comment.findUnique({
      where: { id: threadRootId },
      select: { createdAt: true },
    });
    if (!root) throw new BizException(20005, '评论不存在');
    // 顶级评论按 createdAt desc 分页：比 root 新的顶级评论数决定 root 所在页
    const newer = await this.prisma.comment.count({
      where: { postId, parentId: null, createdAt: { gt: root.createdAt } },
    });
    return { threadRootId, page: Math.floor(newer / pageSize) + 1, pageSize };
  }

  // 举报帖子 -> 创建 ModerationRecord（管理员在审核队列可见）
  async reportPost(uid: string, postId: string, reason?: string) {
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!post) throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    const finalReason = reason?.trim();
    // P13 返工 P1：举报原因（含「其他」自定义输入）落库前走内容安全，先取用户 openid
    if (finalReason) {
      const reporter = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
      await this.moderation.checkText(finalReason, reporter?.openid);
    }
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'post',
        targetId: postId,
        reason: finalReason || '用户举报',
        reporterId: uid,
        targetPublisherScope: post.publisherScope,
        targetCommunityId: post.communityId,
      },
    });
    return { reported: true };
  }

  private async queryPosts(
    uid: string,
    query: FeedQueryDto,
    circleId: string | undefined,
    communityId?: string,
  ): Promise<FeedResult> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const now = new Date();
    const visibilityScope = this.publicationPolicy.postVisibilityFilter(
      communityId ?? (await this.community.resolveFeedCommunityId(uid)),
    );

    // P2-05 feed 主体只查普通帖（pinned=false）；置顶帖仅在首页（无 cursor）额外查合并到头部，翻页不重复。
    // 内容推广：推广中（boostUntil>now）帖子也不进主体查询，首页在 pinned 后合并 boosted，翻页不重复。
    // 内容推广：普通流排除「推广中」（boostUntil>now）。
    // ⚠️ 不能写 boostUntil: { not: { gt: now } }——SQL 三值逻辑下 NOT(NULL > now)=unknown，
    // Prisma 会把 NULL 行一起过滤掉，导致全部未推广帖从 feed 消失；必须显式 OR 空值。
    const boostInactive: Prisma.PostWhereInput = {
      OR: [{ boostUntil: null }, { boostUntil: { lte: now } }],
    };
    const where: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: 'PUBLIC',
      pinned: false,
      AND: [visibilityScope, boostInactive],
    };
    if (circleId) where.circleId = circleId;
    if (cursor) {
      // 与游标条件 AND 嵌套（不能扁平化进同一 OR，否则推广中帖会因命中游标漏入）
      where.AND = [
        visibilityScope,
        boostInactive,
        {
          OR: [
            { updatedAt: { lt: cursor.createdAt } },
            { updatedAt: { equals: cursor.createdAt }, id: { lt: cursor.id } },
          ],
        },
      ];
    }

    const pinnedWhere: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: 'PUBLIC',
      pinned: true,
      ...(circleId ? { circleId } : {}),
      AND: [visibilityScope],
    };

    const boostedWhere: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: 'PUBLIC',
      pinned: false,
      boostUntil: { gt: now },
      ...(circleId ? { circleId } : {}),
      AND: [visibilityScope],
    };

    const [posts, pinnedPosts, boostedPosts] = await Promise.all([
      this.prisma.post.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], // CR-008 最新流按更新时间排序（编辑过的帖子浮上来）
        take: limit + 1,
        include: postInclude(uid),
      }),
      cursor
        ? Promise.resolve([])
        : this.prisma.post.findMany({
            where: pinnedWhere,
            orderBy: [{ createdAt: 'desc' }],
            take: 5,
            include: postInclude(uid),
          }),
      cursor
        ? Promise.resolve([])
        : this.prisma.post.findMany({
            where: boostedWhere,
            orderBy: [{ boostUntil: 'desc' }, { updatedAt: 'desc' }],
            take: 20,
            include: postInclude(uid),
          }),
    ]);

    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const last = slice[slice.length - 1];
    // 游标 JSON 字段名保持 createdAt（兼容旧结构），值装 updatedAt（排序键）
    const nextCursor = hasMore && last ? encodeCursor(last.updatedAt, last.id) : null;

    const list = cursor ? slice : [...pinnedPosts, ...boostedPosts, ...slice];
    return { list: list.map((p) => this.toPostVo(p)), nextCursor, hasMore };
  }

  // 热度排序（hot/recommend）：按点赞/评论数排序，首页 take limit，不分页
  private async queryHotPosts(
    uid: string,
    query: FeedQueryDto,
    circleId: string | undefined,
    communityId: string | undefined,
    sort: 'hot' | 'recommend',
  ): Promise<FeedResult> {
    const limit = query.limit ?? 20;
    const now = new Date();
    const visibilityScope = this.publicationPolicy.postVisibilityFilter(
      communityId ?? (await this.community.resolveFeedCommunityId(uid)),
    );
    const base: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: 'PUBLIC',
      ...(circleId ? { circleId } : {}),
      AND: [visibilityScope],
    };
    // 三档合并：置顶 -> 推广中 -> 普通（各档内部按热度排序），再 slice 到 limit
    const orderBy: Prisma.PostOrderByWithRelationInput[] =
      sort === 'hot'
        ? [{ likeCount: 'desc' }, { comments: { _count: 'desc' } }, { createdAt: 'desc' }]
        : [{ likeCount: 'desc' }, { createdAt: 'desc' }];
    const [pinned, boosted, normal] = await Promise.all([
      this.prisma.post.findMany({ where: { ...base, pinned: true }, orderBy, take: limit, include: postInclude(uid) }),
      this.prisma.post.findMany({
        where: { ...base, pinned: false, boostUntil: { gt: now } },
        orderBy,
        take: limit,
        include: postInclude(uid),
      }),
      this.prisma.post.findMany({
        where: { ...base, pinned: false, OR: [{ boostUntil: null }, { boostUntil: { lte: now } }] },
        orderBy,
        take: limit,
        include: postInclude(uid),
      }),
    ]);
    const list = [...pinned, ...boosted, ...normal].slice(0, limit);
    return { list: list.map((p) => this.toPostVo(p)), nextCursor: null, hasMore: false };
  }

  // P2-01 置顶最热帖子：全时段最热 top N（首页顶部横向滚动），置顶 -> 推广中 -> 普通 三档
  async listHotTop(uid: string, limit = 10): Promise<{ list: PostVo[] }> {
    const take = Math.min(50, Math.max(1, limit));
    const now = new Date();
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const base: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: 'PUBLIC',
      AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
    };
    const orderBy: Prisma.PostOrderByWithRelationInput[] = [{ likeCount: 'desc' }, { comments: { _count: 'desc' } }, { createdAt: 'desc' }];
    const [pinned, boosted, normal] = await Promise.all([
      this.prisma.post.findMany({ where: { ...base, pinned: true }, orderBy, take, include: postInclude(uid) }),
      this.prisma.post.findMany({
        where: { ...base, pinned: false, boostUntil: { gt: now } },
        orderBy,
        take,
        include: postInclude(uid),
      }),
      this.prisma.post.findMany({
        where: { ...base, pinned: false, OR: [{ boostUntil: null }, { boostUntil: { lte: now } }] },
        orderBy,
        take,
        include: postInclude(uid),
      }),
    ]);
    return { list: [...pinned, ...boosted, ...normal].slice(0, take).map((p) => this.toPostVo(p)) };
  }

  // P2-02 今日上头：近 24h 最热，page 分页（滚动加载），置顶 -> 推广中 -> 普通；推广仅首页前置
  async listTodayHit(uid: string, page = 1, pageSize = 20): Promise<PageResult<PostVo>> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const now = new Date();
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const baseWhere: Prisma.PostWhereInput = {
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: 'PUBLIC',
      createdAt: { gte: since },
      AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
    };
    const orderBy: Prisma.PostOrderByWithRelationInput[] = [{ likeCount: 'desc' }, { comments: { _count: 'desc' } }, { createdAt: 'desc' }];
    // 首页前置 pinned + boosted。⚠️ 前置会挤掉普通帖主体切片尾部，翻页 skip 必须减去
    // prepended 条位移，否则恰好有 1+ 条普通帖首页/次页都查不到（分页丢帖）。pinned 同样触发。
    const [pinned, boosted] = await Promise.all([
      this.prisma.post.findMany({ where: { ...baseWhere, pinned: true }, orderBy, take: pageSize, include: postInclude(uid) }),
      this.prisma.post.findMany({
        where: { ...baseWhere, pinned: false, boostUntil: { gt: now } },
        orderBy: [{ boostUntil: 'desc' }, ...orderBy],
        take: pageSize,
        include: postInclude(uid),
      }),
    ]);
    const prepended = Math.min(pageSize, pinned.length + boosted.length);
    const skip = Math.max(0, (page - 1) * pageSize - prepended);
    const [posts, total] = await Promise.all([
      this.prisma.post.findMany({
        where: { ...baseWhere, pinned: false, OR: [{ boostUntil: null }, { boostUntil: { lte: now } }] },
        orderBy,
        skip,
        take: pageSize,
        include: postInclude(uid),
      }),
      this.prisma.post.count({ where: baseWhere }),
    ]);
    // 首页：前置 + 普通帖主体（多余的普通帖被 slice 裁掉）；翻页：仅普通帖，不重复前置
    const list = page > 1 ? posts : [...pinned, ...boosted, ...posts].slice(0, pageSize);
    return { list: list.map((p) => this.toPostVo(p)), total, page, pageSize };
  }

  // P2-55 实名用户主页动态：匿名内容不可用于反查作者身份。
  async listPublicAuthorPosts(
    viewerUid: string,
    authorId: string,
    page = 1,
    pageSize = 20,
  ): Promise<PageResult<PostVo>> {
    const communityId = await this.community.resolveFeedCommunityId(viewerUid);
    const where: Prisma.PostWhereInput = {
      authorId,
      isAnonymous: false,
      status: PostStatus.APPROVED,
      visibility: 'PUBLIC',
      deletedAt: null,
      AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
    };
    const [posts, total] = await Promise.all([
      this.prisma.post.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: postInclude(viewerUid),
      }),
      this.prisma.post.count({ where }),
    ]);
    return {
      list: posts.map((post) => this.toPostVo(post)),
      total,
      page,
      pageSize,
    };
  }

  // 关注流：只看关注作者的最新帖
  private async queryFollowPosts(uid: string, query: FeedQueryDto): Promise<FeedResult> {
    const limit = query.limit ?? 20;
    const communityId = await this.community.resolveFeedCommunityId(uid, query.communityId);
    const follows = await this.prisma.follow.findMany({
      where: { followerId: uid },
      select: { followeeId: true },
    });
    const followeeIds = follows.map((f) => f.followeeId);
    if (followeeIds.length === 0) return { list: [], nextCursor: null, hasMore: false };
    const posts = await this.prisma.post.findMany({
      where: {
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        authorId: { in: followeeIds },
        AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], // CR-008 关注流同口径按更新时间
      take: limit,
      include: postInclude(uid),
    });
    return { list: posts.map((p) => this.toPostVo(p)), nextCursor: null, hasMore: false };
  }

  // ===== P0-30 陪诊结构化信息归一化 =====
  /** createPost 口径：仅陪诊版块允许携带；归一化后全空返回 null（落库 null，不存空对象） */
  private resolveCreatePeizhenInfo(
    boardId: string | null,
    input: PeizhenInfoDto | null | undefined,
  ): PeizhenInfoVo | null {
    if (!input) return null;
    if (boardId !== PEIZHEN_BOARD_ID) {
      throw new BizException(20003, '陪诊信息仅陪诊版块支持', HttpStatus.BAD_REQUEST);
    }
    return this.normalizePeizhenInfo(input);
  }

  /** 归一化：trim / 空串置 null / services 去重保序 / 日期时间真实校验；全空返回 null */
  private normalizePeizhenInfo(input: PeizhenInfoDto): PeizhenInfoVo | null {
    const hospital = input.hospital?.trim() || null;
    const visitDate = input.visitDate?.trim() || null;
    const visitTime = input.visitTime?.trim() || null;
    const department = input.department?.trim() || null;
    const reward = input.reward?.trim() || null;
    const services = [...new Set(input.services ?? [])];
    if (visitDate && !isValidVisitDate(visitDate)) {
      throw new BizException(20003, '就诊日期格式无效', HttpStatus.BAD_REQUEST);
    }
    if (visitTime && !isValidVisitTime(visitTime)) {
      throw new BizException(20003, '就诊时间格式无效', HttpStatus.BAD_REQUEST);
    }
    const empty =
      !hospital && !visitDate && !visitTime && !department && !reward && services.length === 0;
    if (empty) return null;
    return { hospital, visitDate, visitTime, department, services, reward };
  }

  private toPostVo(post: PostWithAuthor): PostVo {
    const isAnonymous = post.isAnonymous;
    return {
      id: post.id,
      circleId: post.circleId,
      platformPublished: post.publisherScope === PublicationScope.PLATFORM,
      authorId: isAnonymous ? '' : post.authorId,
      authorNickname: isAnonymous ? (post.anonName ?? '匿名用户') : post.author.nickname,
      authorAvatarUrl: isAnonymous ? null : post.author.avatarUrl,
      content: post.content,
      images: post.images,
      tags: post.tags,
      isAnonymous,
      videoUrl: post.videoUrl,
      videoCover: post.videoCover,
      likeCount: post.likeCount,
      hateCount: post.hateCount ?? 0,
      shareCount: post.shareCount, // P14 分享次数
      liked: post.postLikes.length > 0,
      hated: (post.postHates?.length ?? 0) > 0,
      commentCount: post._count.comments,
      viewCount: post.viewCount,
      visibility: post.visibility,
      status: post.status, // P23-06 审核状态（申请页展示审核中/未通过）
      pinned: post.pinned, // P2-05
      featured: post.featured, // P2-05
      boosted: post.boostUntil ? post.boostUntil.getTime() > Date.now() : false, // 内容推广
      boostUntil: post.boostUntil ? post.boostUntil.toISOString() : null,
      publishAt: post.publishAt ? post.publishAt.toISOString() : null, // P2-06
      allowComment: post.allowComment !== false, // P3 开放评论（存量默认 true）
      createdAt: post.createdAt.toISOString(),
      updatedAt: (post.updatedAt ?? post.createdAt).toISOString(), // CR-008 排序键透出
      editedAt: post.editedAt ? post.editedAt.toISOString() : null,
      boardId: post.boardId ?? null, // P0-30
      boardName: post.board?.name ?? null, // P0-30 帖子卡版块名标签（版块删除 SetNull 后为 null）
      peizhenInfo: toPeizhenInfoVo(post.peizhenInfo), // P0-30 陪诊信息小卡
      tradeStatus: post.tradeStatus ?? null, // P22 W2 闲置交易状态（存量/非闲置 null）
      isTrade: post.board?.groupId === TRADE_GROUP_ID, // P22 W2 版块归属闲置交易分区
      hasVote: !!post.vote, // P0-31 帖子卡投票小标识（列表接口仅透出存在性）
      vote: null, // P0-31 完整投票数据仅详情接口填充（getPost 覆盖）
      recentLikers: [], // P0-31 点赞墙最近头像仅详情接口填充（getPost 覆盖）
      rewardCount: post.rewardCount, // P0-32 赞赏人数（帖子行冗余计数）
      rewardAmount: post.rewardAmount.toString(), // P0-32 累计赞赏金额（元，字符串透出）
      recentRewarders: [], // P0-32 赞赏墙最近头像仅详情接口填充（getPost 覆盖）
      admireCount: 0, // P7 人品赞赏人数（详情接口覆盖）
      admireTotal: 0, // P7 累计获得人品赞赏（详情接口覆盖）
      admired: false, // P7 当前用户已赞赏该帖（详情接口覆盖）
      recentAdmirers: [], // P7 赞赏墙最近头像（仅详情接口覆盖）
    };
  }

  // ===== P0-31 点赞墙 / 投票 =====

  // 投票输入归一：标题 trim/空→null/≤30 字；选项 trim/去空/去重/数量 2~6/每项 ≤20 字；
  // P3：type 1 单选 / 2 多选；optionImages 与 options 下标对齐（可选，空串=无图）；截止时间不传=默认 7 天，最长 30 天
  private normalizeVoteInput(dto: PostVoteDto): {
    title: string | null;
    options: string[];
    optionImages: string[];
    type: 1 | 2;
    expireAt: Date;
  } {
    const titleRaw = (dto.title ?? '').trim();
    if (titleRaw.length > VOTE_TITLE_MAX_LEN) {
      throw new BizException(20006, `投票主题不超过 ${VOTE_TITLE_MAX_LEN} 字`, HttpStatus.BAD_REQUEST);
    }
    const title = titleRaw.length > 0 ? titleRaw : null;
    const rawOptions = (dto.options ?? []).map((o) => (o ?? '').trim());
    const options = rawOptions.filter((o) => o.length > 0);
    if (options.length < VOTE_MIN_OPTIONS || options.length > VOTE_MAX_OPTIONS) {
      throw new BizException(
        20006,
        `投票选项须为 ${VOTE_MIN_OPTIONS}~${VOTE_MAX_OPTIONS} 项`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const seen = new Set<string>();
    for (const o of options) {
      if (o.length > VOTE_OPTION_MAX_LEN) {
        throw new BizException(20006, `投票选项不超过 ${VOTE_OPTION_MAX_LEN} 字`, HttpStatus.BAD_REQUEST);
      }
      if (seen.has(o)) {
        throw new BizException(20006, '投票选项不能重复', HttpStatus.BAD_REQUEST);
      }
      seen.add(o);
    }
    let optionImages = options.map(() => '');
    if (dto.optionImages && dto.optionImages.length > 0) {
      if (
        dto.optionImages.length !== rawOptions.length ||
        rawOptions.some((o) => o.length === 0)
      ) {
        throw new BizException(20006, '投票选项图片与选项数量不匹配', HttpStatus.BAD_REQUEST);
      }
      optionImages = dto.optionImages.map((img) => (img ?? '').trim());
    }
    const type: 1 | 2 = dto.type === 2 ? 2 : 1;
    let expireAt = new Date(Date.now() + VOTE_DEFAULT_TTL_MS);
    if (dto.expireAt) {
      const t = new Date(dto.expireAt);
      if (Number.isNaN(t.getTime())) {
        throw new BizException(20009, '投票截止时间格式无效', HttpStatus.BAD_REQUEST);
      }
      if (t.getTime() <= Date.now()) {
        throw new BizException(20009, '投票截止时间须晚于当前时间', HttpStatus.BAD_REQUEST);
      }
      if (t.getTime() - Date.now() > VOTE_MAX_TTL_MS + VOTE_MAX_TTL_GRACE_MS) {
        throw new BizException(20009, '投票有效期最长为 30 天', HttpStatus.BAD_REQUEST);
      }
      expireAt = t;
    }
    return { title, options, optionImages, type, expireAt };
  }

  // 投票详情 VO：票数按 optionIndex 聚合（多选时百分比按参与人数算），百分比/过期态服务端算好（前端 WXML 零表达式）
  private async buildVoteVo(postId: string, uid: string): Promise<PostVoteVo | null> {
    const [vote, grouped, mineRows, voterGroups] = await Promise.all([
      this.prisma.postVote.findUnique({ where: { postId } }),
      this.prisma.postVoteRecord.groupBy({
        by: ['optionIndex'],
        where: { postId },
        _count: { _all: true },
      }),
      this.prisma.postVoteRecord.findMany({
        where: { postId, userId: uid },
        select: { optionIndex: true },
        orderBy: { optionIndex: 'asc' },
      }),
      // P3 返工：参与人数改 DB 侧 groupBy 去重（原 findMany distinct 在 Prisma 层内存去重）
      this.prisma.postVoteRecord.groupBy({
        by: ['userId'],
        where: { postId },
        _count: { _all: true },
      }),
    ]);
    if (!vote) return null;
    const countByIndex = new Map<number, number>();
    for (const g of grouped) {
      countByIndex.set(g.optionIndex, g._count._all);
    }
    // 参与人数按去重用户数（多选一次提交多条记录只算 1 人）
    const totalCount = voterGroups.length;
    const myIndexes = [...new Set(mineRows.map((r) => r.optionIndex))];
    const isMultiple = vote.type === 2;
    const expired = vote.expireAt ? vote.expireAt.getTime() <= Date.now() : false;
    return {
      title: vote.title ?? '', // 存量数据 title 为 null，VO 兜底空串
      type: isMultiple ? 2 : 1,
      multiple: isMultiple,
      options: vote.options.map((text, index) => {
        const count = countByIndex.get(index) ?? 0;
        const image = vote.optionImages?.[index] ?? '';
        return {
          index,
          text,
          image: image || null,
          count,
          percent: totalCount > 0 ? Math.round((count * 100) / totalCount) : 0,
        };
      }),
      totalCount,
      myOptionIndex: myIndexes[0] ?? null, // 兼容旧前端（单选/多选首选项）
      myOptionIndexes: myIndexes, // P3 多选选择下标列表
      status: expired ? 'ended' : 'active',
      expired,
      expireAt: vote.expireAt ? vote.expireAt.toISOString() : null,
      createdAt: vote.createdAt.toISOString(),
    };
  }

  // 点赞墙最近 N 个点赞者公开信息（id/昵称/头像；不含 phone/wechat 等私密字段）
  private async buildRecentLikers(postId: string, uid: string): Promise<RecentLikerVo[]> {
    const likers = await this.prisma.postLike.findMany({
      where: { postId },
      orderBy: [{ createdAt: 'desc' }],
      take: RECENT_LIKERS_SIZE,
      select: { user: { select: { id: true, nickname: true, avatarUrl: true } } },
    });
    return likers.map((l) => ({
      userId: l.user.id,
      nickname: l.user.nickname,
      avatarUrl: l.user.avatarUrl,
      isMe: l.user.id === uid, // 自己已点赞高亮标识
    }));
  }

  // 点赞用户列表（游标分页，点赞时间倒序）：实名帖点赞者公开资料口径与作者信息一致
  async listLikers(
    uid: string,
    postId: string,
    cursor: string | undefined,
    limit = 20,
  ): Promise<PostLikersResult> {
    const clampedLimit = Math.min(Math.max(limit, 1), 50);
    const communityId = await this.community.getActiveCommunityId(uid);
    const post = await this.prisma.post.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
      },
      select: { id: true, likeCount: true },
    });
    if (!post) throw new BizException(20003, '帖子不存在');

    const decoded = cursor ? decodeCursor(cursor) : null;
    const where: Prisma.PostLikeWhereInput = {
      postId,
      ...(decoded
        ? {
            OR: [
              { createdAt: { lt: decoded.createdAt } },
              { createdAt: { equals: decoded.createdAt }, id: { lt: decoded.id } },
            ],
          }
        : {}),
    };
    const likes = await this.prisma.postLike.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: clampedLimit + 1,
      select: {
        id: true,
        createdAt: true,
        user: { select: { id: true, nickname: true, avatarUrl: true } },
      },
    });
    const hasMore = likes.length > clampedLimit;
    const slice = hasMore ? likes.slice(0, clampedLimit) : likes;
    const last = slice[slice.length - 1];
    return {
      list: slice.map((l) => ({
        userId: l.user.id,
        nickname: l.user.nickname,
        avatarUrl: l.user.avatarUrl,
        isMe: l.user.id === uid,
      })),
      total: post.likeCount,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
      hasMore,
    };
  }

  // ===== P0-32 帖子赞赏 =====

  // 赞赏墙最近 N 个赞赏者公开信息（实名/匿名帖均返回公开头像昵称 + isMe；不含 phone/wechat）
  // 设计口径（已确认）：打赏对象是帖子、收款方是平台，赞赏者公开资料不构成作者去匿名化。
  private async buildRecentRewarders(postId: string, uid: string): Promise<RecentRewarderVo[]> {
    const rewards = await this.prisma.postReward.findMany({
      where: { postId },
      orderBy: [{ createdAt: 'desc' }],
      take: RECENT_REWARDERS_SIZE,
      select: { user: { select: { id: true, nickname: true, avatarUrl: true } } },
    });
    return rewards.map((r) => ({
      userId: r.user.id,
      nickname: r.user.nickname,
      avatarUrl: r.user.avatarUrl,
      isMe: r.user.id === uid,
    }));
  }

  // 赞赏用户列表（游标分页，赞赏时间倒序；形态与点赞墙 listLikers 一致）
  async listRewarders(
    uid: string,
    postId: string,
    cursor: string | undefined,
    limit = 20,
  ): Promise<PostRewardersResult> {
    const clampedLimit = Math.min(Math.max(limit, 1), 50);
    const communityId = await this.community.getActiveCommunityId(uid);
    const post = await this.prisma.post.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
      },
      select: { id: true, rewardCount: true },
    });
    if (!post) throw new BizException(20003, '帖子不存在');

    const decoded = cursor ? decodeCursor(cursor) : null;
    const where: Prisma.PostRewardWhereInput = {
      postId,
      ...(decoded
        ? {
            OR: [
              { createdAt: { lt: decoded.createdAt } },
              { createdAt: { equals: decoded.createdAt }, id: { lt: decoded.id } },
            ],
          }
        : {}),
    };
    const rewards = await this.prisma.postReward.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: clampedLimit + 1,
      select: {
        id: true,
        createdAt: true,
        user: { select: { id: true, nickname: true, avatarUrl: true } },
      },
    });
    const hasMore = rewards.length > clampedLimit;
    const slice = hasMore ? rewards.slice(0, clampedLimit) : rewards;
    const last = slice[slice.length - 1];
    return {
      list: slice.map((r) => ({
        userId: r.user.id,
        nickname: r.user.nickname,
        avatarUrl: r.user.avatarUrl,
        isMe: r.user.id === uid,
      })),
      total: post.rewardCount,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
      hasMore,
    };
  }

  // 投票（P3：单选传 optionIndex / 多选传 optionIndexes）：过期/重复/越界/单选多传拒；成功返回最新投票 VO
  async castVote(uid: string, postId: string, dto: { optionIndex?: number; optionIndexes?: number[] }): Promise<PostVoteVo> {
    const communityId = await this.community.getActiveCommunityId(uid);
    const post = await this.prisma.post.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
      },
      select: { id: true },
    });
    if (!post) throw new BizException(20003, '帖子不存在');
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, communityId);

    const vote = await this.prisma.postVote.findUnique({
      where: { postId },
      select: { options: true, expireAt: true, type: true },
    });
    if (!vote) throw new BizException(20010, '该帖子没有投票', HttpStatus.NOT_FOUND);
    if (vote.expireAt && vote.expireAt.getTime() <= Date.now()) {
      throw new BizException(20011, '投票已截止', HttpStatus.BAD_REQUEST);
    }
    const rawIndexes =
      dto.optionIndexes && dto.optionIndexes.length > 0
        ? dto.optionIndexes
        : dto.optionIndex !== undefined
          ? [dto.optionIndex]
          : [];
    const indexes = [...new Set(rawIndexes)].sort((a, b) => a - b);
    if (indexes.length === 0) {
      throw new BizException(20013, '投票选项无效', HttpStatus.BAD_REQUEST);
    }
    const isMultiple = vote.type === 2;
    if (!isMultiple && indexes.length !== 1) {
      throw new BizException(20013, '该投票为单选', HttpStatus.BAD_REQUEST);
    }
    for (const optionIndex of indexes) {
      if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= vote.options.length) {
        throw new BizException(20013, '投票选项无效', HttpStatus.BAD_REQUEST);
      }
    }
    const existed = await this.prisma.postVoteRecord.count({ where: { postId, userId: uid } });
    if (existed > 0) {
      throw new BizException(20012, '已投过票，不能重复投票', HttpStatus.BAD_REQUEST);
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        // P3 返工：count+createMany 非原子，且唯一键含 optionIndex（并发传不同选项不会命中 P2002）；
        // 事务内先锁 post_votes 行串行化同帖投票，再在锁内复查 + 写入，保证并发恰一成功
        await tx.$queryRaw`SELECT id FROM post_votes WHERE post_id = ${postId} FOR UPDATE`;
        const lockedExisted = await tx.postVoteRecord.count({ where: { postId, userId: uid } });
        if (lockedExisted > 0) {
          throw new BizException(20012, '已投过票，不能重复投票', HttpStatus.BAD_REQUEST);
        }
        await tx.postVoteRecord.createMany({
          data: indexes.map((optionIndex) => ({ postId, userId: uid, optionIndex })),
        });
        // 自愈兜底：createMany 成功后复查该用户记录数；> 本次写入条数说明并发交错写入，
        // 回滚该用户全部投票记录并抛 20012（事务抛错整体回滚，不留半票）
        const afterCount = await tx.postVoteRecord.count({ where: { postId, userId: uid } });
        if (afterCount > indexes.length) {
          await tx.postVoteRecord.deleteMany({ where: { postId, userId: uid } });
          throw new BizException(20012, '已投过票，不能重复投票', HttpStatus.BAD_REQUEST);
        }
      });
    } catch (e) {
      if (e instanceof BizException) throw e;
      // 唯一约束（postId+userId+optionIndex）命中 = 并发重复提交
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(20012, '已投过票，不能重复投票', HttpStatus.BAD_REQUEST);
      }
      throw e;
    }
    const vo = await this.buildVoteVo(postId, uid);
    if (!vo) throw new BizException(20010, '该帖子没有投票', HttpStatus.NOT_FOUND);
    // 人品任务：每日首次投票 +2；失败不阻断投票
    if (this.points) {
      await this.points.awardVote(uid, postId).catch((e) =>
        this.logger.warn(`points awardVote failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    }
    return vo;
  }

  private toCommentVo(
    comment: {
      id: string;
      postId: string;
      authorId: string;
      content: string;
      image?: string | null;
      deletedAt?: Date | null;
      parentId: string | null;
      likeCount: number;
      pinned: boolean;
      createdAt: Date;
      author: { nickname: string; avatarUrl: string | null };
      replyToUser: { nickname: string } | null;
      likes?: { id: string }[];
    },
    replies: CommentVo[] = [],
    replyCount = 0,
    admire?: { count: number; total: number; admired: boolean },
  ): CommentVo {
    const deleted = !!comment.deletedAt;
    return {
      id: comment.id,
      postId: comment.postId,
      authorId: comment.authorId,
      authorNickname: comment.author.nickname,
      authorAvatarUrl: comment.author.avatarUrl,
      content: deleted ? '该评论已删除' : comment.content,
      image: deleted ? null : (comment.image ?? null),
      deleted,
      parentId: comment.parentId,
      replyToNickname: comment.replyToUser?.nickname ?? null,
      replies,
      replyCount,
      likeCount: comment.likeCount,
      liked: !!comment.likes && comment.likes.length > 0,
      pinned: comment.pinned,
      admireCount: admire?.count ?? 0,
      admireTotal: admire?.total ?? 0,
      admired: admire?.admired ?? false,
      createdAt: comment.createdAt.toISOString(),
    };
  }

  // P6 作者置顶/取消置顶评论（仅帖子作者、仅顶级评论、同一帖仅保留一条置顶）
  async setCommentTop(uid: string, commentId: string, pinned: boolean): Promise<{ id: string; pinned: boolean }> {
    const comment = await this.prisma.comment.findFirst({
      where: { id: commentId, deletedAt: null },
      select: {
        id: true,
        postId: true,
        parentId: true,
        post: { select: { authorId: true, deletedAt: true } },
      },
    });
    if (!comment || comment.post.deletedAt) throw new BizException(20005, '评论不存在', HttpStatus.NOT_FOUND);
    if (comment.parentId !== null) {
      throw new BizException(20018, '只能置顶顶级评论', HttpStatus.BAD_REQUEST);
    }
    if (comment.post.authorId !== uid) {
      throw new BizException(10003, '只有帖子作者可置顶评论', HttpStatus.FORBIDDEN);
    }
    await this.prisma.$transaction(async (tx) => {
      if (pinned) {
        await tx.comment.updateMany({
          where: { postId: comment.postId, parentId: null, pinned: true, id: { not: commentId } },
          data: { pinned: false, pinSource: null },
        });
      }
      // P6 返工：作者手动置顶/取消置顶写 pinSource=manual/null，热评自动置顶刷新时不会覆盖
      await tx.comment.update({
        where: { id: commentId },
        data: { pinned, pinSource: pinned ? 'manual' : null },
      });
    });
    return { id: commentId, pinned };
  }

  // P6 删除评论（软删占位：保留线程与楼中楼，内容替换为「该评论已删除」）
  // P24-05 权限扩展：评论作者本人 OR 帖子所属社团管理员 OR 平台管理员
  async deleteComment(uid: string, commentId: string): Promise<{ deleted: boolean }> {
    const comment = await this.prisma.comment.findFirst({
      where: { id: commentId },
      select: {
        id: true,
        authorId: true,
        deletedAt: true,
        postId: true,
        post: { select: { publisherScope: true, communityId: true } },
      },
    });
    if (!comment) throw new BizException(20005, '评论不存在', HttpStatus.NOT_FOUND);
    if (comment.authorId !== uid && !(await this.canManagePostContent(uid, comment.postId))) {
      throw new BizException(10003, '只有评论作者可删除', HttpStatus.FORBIDDEN);
    }
    if (comment.deletedAt) return { deleted: true };
    await this.prisma.comment.update({
      where: { id: commentId },
      data: { deletedAt: new Date(), pinned: false, pinSource: null },
    });
    if (comment.authorId !== uid) {
      await this.auditAdminContentDelete(uid, 'comment', commentId, comment.post);
    }
    return { deleted: true };
  }

  // P6 举报评论 -> 创建 ModerationRecord（targetType=comment，管理员审核队列可见）
  // 返工：已删评论不可举报（20005）；不可举报自己的评论（20019）；同举报人同评论已有 PENDING 举报拒绝（20020）
  async reportComment(uid: string, commentId: string, reason?: string): Promise<{ reported: boolean }> {
    const comment = await this.prisma.comment.findFirst({
      where: { id: commentId, deletedAt: null },
      select: {
        id: true,
        authorId: true,
        post: { select: { publisherScope: true, communityId: true } },
      },
    });
    if (!comment) throw new BizException(20005, '评论不存在', HttpStatus.NOT_FOUND);
    if (comment.authorId === uid) {
      throw new BizException(20019, '不能举报自己的评论', HttpStatus.BAD_REQUEST);
    }
    const existingReport = await this.prisma.moderationRecord.findFirst({
      where: {
        targetType: 'comment',
        targetId: commentId,
        reporterId: uid,
        status: 'PENDING',
      },
      select: { id: true },
    });
    if (existingReport) {
      throw new BizException(20020, '已举报该评论，请等待处理', HttpStatus.CONFLICT);
    }
    const finalReason = reason?.trim();
    // P13 返工 P1：举报原因（含自定义输入）落库前走内容安全，先取用户 openid
    if (finalReason) {
      const reporter = await this.prisma.user.findUnique({ where: { id: uid }, select: { openid: true } });
      await this.moderation.checkText(finalReason, reporter?.openid);
    }
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'comment',
        targetId: commentId,
        reason: finalReason || '用户举报评论',
        reporterId: uid,
        targetPublisherScope: comment.post.publisherScope,
        targetCommunityId: comment.post.communityId,
      },
    });
    return { reported: true };
  }

  // P1-02 评论点赞 toggle（commentId 不存在或已软删抛 20005；并发 P2002/P2025 兜底）
  async toggleCommentLike(uid: string, commentId: string): Promise<{ liked: boolean; likeCount: number }> {
    const communityId = await this.community.getActiveCommunityId(uid);
    const comment = await this.prisma.comment.findFirst({
      where: {
        id: commentId,
        deletedAt: null, // P6 返工：已软删评论不可点赞（20005，不产生点赞/通知）
        post: {
          status: PostStatus.APPROVED,
          deletedAt: null,
          visibility: 'PUBLIC',
          AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
        },
      },
      select: { id: true, authorId: true, postId: true },
    });
    if (!comment) throw new BizException(20005, '评论不存在');
    await this.publicationPolicy.assertCommunityInteractionAllowed(uid, communityId);

    const existing = await this.prisma.commentLike.findUnique({
      where: { commentId_userId: { commentId, userId: uid } },
    });
    if (existing) {
      try {
        await this.prisma.$transaction([
          this.prisma.commentLike.delete({ where: { id: existing.id } }),
          this.prisma.comment.update({ where: { id: commentId }, data: { likeCount: { decrement: 1 } } }),
        ]);
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
      }
    } else {
      try {
        await this.prisma.$transaction([
          this.prisma.commentLike.create({ data: { commentId, userId: uid } }),
          this.prisma.comment.update({ where: { id: commentId }, data: { likeCount: { increment: 1 } } }),
        ]);
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
      // P1-02 评论点赞通知（不通知自己）
      if (comment.authorId !== uid) {
        void this.notification
          .createFromActor({
            actorUid: uid,
            targetUid: comment.authorId,
            type: NotificationType.COMMENT_LIKE,
            title: '表白墙 · 评论点赞',
            content: (a) => `${a} 赞了你的评论`,
            targetType: 'post',
            targetId: comment.postId,
            extraId: commentId,
          })
          .catch((e: unknown) =>
            this.logger.warn(`notify comment like failed: ${e instanceof Error ? e.message : String(e)}`),
          );
      }
    }
    const after = await this.prisma.comment.findUnique({ where: { id: commentId }, select: { likeCount: true } });
    const stillLiked = await this.prisma.commentLike.findUnique({
      where: { commentId_userId: { commentId, userId: uid } },
      select: { id: true },
    });
    invalidateFeedCache();
    return { liked: !!stillLiked, likeCount: Math.max(0, after?.likeCount ?? 0) };
  }

  // P1-04 热评置顶：定时（每小时）勾子，未软删顶级评论取热度 top 2 标 pinned=true，余回 false
  // P6 返工：① 所有查询/更新均过滤 deletedAt:null；② 存在作者手动置顶（pinSource=manual）的帖整体跳过；
  //           ③ 只重置/设置 pinSource 非 manual 的评论，手动置顶永不被热评任务覆盖或清除
  async refreshHotPins() {
    const manualGroups = await this.prisma.comment.findMany({
      where: { parentId: null, deletedAt: null, pinned: true, pinSource: 'manual' },
      select: { postId: true },
      distinct: ['postId'],
    });
    const manualPostIds = manualGroups.map((g) => g.postId);
    const notManual = {
      OR: [{ pinSource: null }, { pinSource: { not: 'manual' } }],
    };
    const groups = await this.prisma.comment.groupBy({
      by: ['postId'],
      where: {
        parentId: null,
        deletedAt: null,
        ...(manualPostIds.length > 0 ? { postId: { notIn: manualPostIds } } : {}),
      },
      _count: true,
    });
    for (const g of groups) {
      const top = await this.prisma.comment.findMany({
        where: { postId: g.postId, parentId: null, deletedAt: null },
        orderBy: [{ likeCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: 2,
        select: { id: true },
      });
      const ids = top.map((c) => c.id);
      await this.prisma.$transaction([
        this.prisma.comment.updateMany({
          where: { postId: g.postId, parentId: null, deletedAt: null, ...notManual },
          data: { pinned: false, pinSource: null },
        }),
        this.prisma.comment.updateMany({
          where: { id: { in: ids }, deletedAt: null, ...notManual },
          data: { pinned: true, pinSource: 'hot' },
        }),
      ]);
    }
  }

  // P1-05 搜索帖子内容（大小写不敏感包含）；content-search 按圈子过滤
  // 批次2：sort=latest（默认，纯时间倒序 createdAt desc, id desc，对齐原版「最新」）
  // | sort=hot（likeCount desc, viewCount desc, updatedAt desc, id desc，对齐原版「最热」）；
  // 游标：latest = {t: createdAt, id}；hot = {t: updatedAt, id, lc, vc}；不匹配当前排序的游标忽略回首页
  // 阶段2 过滤：mediaOnly（images 非空 或 videoUrl 非空）；tradeOnly（版块归属闲置交易分区 bg_xianzhi，含子版块，停用版块/分区不展示）
  // 两个过滤与 sort/cursor/limit 以 AND 组合，旧调用不传时行为不变
  async searchPosts(
    uid: string,
    q: string,
    limit: number,
    communityId?: string,
    sort: 'latest' | 'hot' = 'latest',
    cursor?: string,
    filters?: { mediaOnly?: boolean; tradeOnly?: boolean },
  ) {
    const kw = q.trim();
    if (!kw) return { list: [] as PostVo[], nextCursor: null as string | null };
    const resolvedCommunityId = await this.community.resolveFeedCommunityId(uid, communityId);
    const cur = cursor ? decodeCursor(cursor) : null;
    const andClauses: Prisma.PostWhereInput[] = [
      this.publicationPolicy.postVisibilityFilter(resolvedCommunityId),
    ];
    if (filters?.mediaOnly) {
      andClauses.push({
        OR: [
          { images: { isEmpty: false } },
          { AND: [{ videoUrl: { not: null } }, { videoUrl: { not: '' } }] },
        ],
      });
    }
    if (filters?.tradeOnly) {
      andClauses.push({
        board: {
          groupId: TRADE_GROUP_ID,
          status: BoardStatus.ENABLED,
          group: { status: BoardStatus.ENABLED },
        },
      });
    }
    if (cur) {
      if (sort === 'hot') {
        // hot：四元组 (likeCount, viewCount, updatedAt, id) 键集分页；缺 lc/vc 的旧的 latest 游标忽略回到首页
        if (cur.likeCount !== undefined && cur.viewCount !== undefined) {
          andClauses.push({
            OR: [
              { likeCount: { lt: cur.likeCount } },
              { likeCount: cur.likeCount, viewCount: { lt: cur.viewCount } },
              { likeCount: cur.likeCount, viewCount: cur.viewCount, updatedAt: { lt: cur.createdAt } },
              {
                likeCount: cur.likeCount,
                viewCount: cur.viewCount,
                updatedAt: cur.createdAt,
                id: { lt: cur.id },
              },
            ],
          });
        }
      } else if (cur.likeCount === undefined && cur.viewCount === undefined) {
        // latest：二元组 (createdAt, id) 键集分页；含 lc/vc 的 hot 游标不匹配，忽略回到首页
        andClauses.push({
          OR: [
            { createdAt: { lt: cur.createdAt } },
            { createdAt: cur.createdAt, id: { lt: cur.id } },
          ],
        });
      }
    }
    const orderBy: Prisma.PostOrderByWithRelationInput[] =
      sort === 'hot'
        ? [{ likeCount: 'desc' }, { viewCount: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }]
        : [{ createdAt: 'desc' }, { id: 'desc' }];
    const posts = await this.prisma.post.findMany({
      where: {
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        content: { contains: kw, mode: 'insensitive' },
        AND: andClauses,
      },
      orderBy,
      take: limit + 1,
      include: postInclude(uid),
    });
    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const last = slice[slice.length - 1];
    const nextCursor =
      hasMore && last
        ? sort === 'hot'
          ? encodeCursor(last.updatedAt, last.id, { lc: last.likeCount, vc: last.viewCount })
          : encodeCursor(last.createdAt, last.id)
        : null;
    void this.recordSearch(uid, kw).catch(() => {});
    return { list: slice.map((p) => this.toPostVo(p)), nextCursor };
  }

  // P5 校友圈对齐：搜索聚合（4 排序 time/hot/favor/comment_count + 本校/全网范围）
  // - range=local：仅当前圈子帖（含平台全圈发布帖）；range=all：不限归属圈子
  // - sort=time：createdAt desc,id desc；hot：likeCount/viewCount/updatedAt/id；favor：likeCount/createdAt/id；
  //   comment_count：评论数 desc（relation _count，游标使用 id 游标翻页）
  // - cursor 为 base64url JSON，携带 s（排序标记），排序切换后旧游标忽略回首页
  // - mediaOnly / tradeOnly 与旧 searchPosts 同口径（媒体 / 闲置交易分区 bg_xianzhi）
  async searchPostsForAggregate(
    uid: string,
    q: string,
    limit: number,
    opts: {
      range: 'local' | 'all';
      sort: 'time' | 'hot' | 'favor' | 'comment_count';
      cursor?: string;
      communityId?: string;
      mediaOnly?: boolean;
      tradeOnly?: boolean;
      /** 服务端本地为空回退全网时跳过重复搜索记录（避免一次搜索记两次热度） */
      skipRecordSearch?: boolean;
    },
  ): Promise<{ list: PostVo[]; nextCursor: string | null; hasMore: boolean }> {
    const kw = q.trim();
    if (!kw) return { list: [] as PostVo[], nextCursor: null, hasMore: false };
    const { range, sort } = opts;
    const resolvedCommunityId =
      range === 'local'
        ? await this.community.resolveFeedCommunityId(uid, opts.communityId)
        : undefined;
    const rawCursor = opts.cursor ? decodeSearchCursor(opts.cursor) : null;
    const matchedCursor = rawCursor && rawCursor.s === sort ? rawCursor : null;
    const cursorTimeRaw = matchedCursor && typeof matchedCursor.t === 'string' ? new Date(matchedCursor.t) : null;
    const cursorTime =
      cursorTimeRaw && !Number.isNaN(cursorTimeRaw.getTime()) ? cursorTimeRaw : null;
    const cursorId = matchedCursor && typeof matchedCursor.id === 'string' ? matchedCursor.id : null;
    const cursorLc =
      matchedCursor && typeof matchedCursor.lc === 'number' ? matchedCursor.lc : undefined;
    const cursorVc =
      matchedCursor && typeof matchedCursor.vc === 'number' ? matchedCursor.vc : undefined;

    const andClauses: Prisma.PostWhereInput[] = [
      this.publicationPolicy.postVisibilityFilter(resolvedCommunityId ?? ''),
    ];
    if (range === 'local' && resolvedCommunityId) {
      andClauses.push({
        OR: [
          { communityId: resolvedCommunityId },
          {
            publisherScope: PublicationScope.PLATFORM,
            visibilityScope: ContentVisibilityScope.ALL_COMMUNITIES,
          },
        ],
      });
    }
    if (opts.mediaOnly) {
      andClauses.push({
        OR: [
          { images: { isEmpty: false } },
          { AND: [{ videoUrl: { not: null } }, { videoUrl: { not: '' } }] },
        ],
      });
    }
    if (opts.tradeOnly) {
      andClauses.push({
        board: {
          groupId: TRADE_GROUP_ID,
          status: BoardStatus.ENABLED,
          group: { status: BoardStatus.ENABLED },
        },
      });
    }
    if (sort === 'time' && cursorTime && cursorId) {
      andClauses.push({
        OR: [{ createdAt: { lt: cursorTime } }, { createdAt: cursorTime, id: { lt: cursorId } }],
      });
    } else if (sort === 'hot' && cursorTime && cursorId && cursorLc !== undefined && cursorVc !== undefined) {
      andClauses.push({
        OR: [
          { likeCount: { lt: cursorLc } },
          { likeCount: cursorLc, viewCount: { lt: cursorVc } },
          { likeCount: cursorLc, viewCount: cursorVc, updatedAt: { lt: cursorTime } },
          { likeCount: cursorLc, viewCount: cursorVc, updatedAt: cursorTime, id: { lt: cursorId } },
        ],
      });
    } else if (sort === 'favor' && cursorTime && cursorId && cursorLc !== undefined) {
      andClauses.push({
        OR: [
          { likeCount: { lt: cursorLc } },
          { likeCount: cursorLc, createdAt: { lt: cursorTime } },
          { likeCount: cursorLc, createdAt: cursorTime, id: { lt: cursorId } },
        ],
      });
    }
    // comment_count 无冗余列：使用 Prisma id 游标（先确认游标帖仍存在，避免已删帖报错）
    let commentCursorId: string | undefined;
    if (sort === 'comment_count' && cursorId) {
      const cursorPost = await this.prisma.post.findUnique({
        where: { id: cursorId },
        select: { id: true },
      });
      if (cursorPost) commentCursorId = cursorPost.id;
    }

    const orderBy: Prisma.PostOrderByWithRelationInput[] =
      sort === 'hot'
        ? [{ likeCount: 'desc' }, { viewCount: 'desc' }, { updatedAt: 'desc' }, { id: 'desc' }]
        : sort === 'favor'
          ? [{ likeCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
          : sort === 'comment_count'
            ? [{ comments: { _count: 'desc' } }, { createdAt: 'desc' }, { id: 'desc' }]
            : [{ createdAt: 'desc' }, { id: 'desc' }];

    const posts = await this.prisma.post.findMany({
      where: {
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        content: { contains: kw, mode: 'insensitive' },
        AND: andClauses,
      },
      orderBy,
      take: limit + 1,
      ...(commentCursorId ? { cursor: { id: commentCursorId }, skip: 1 } : {}),
      include: postInclude(uid),
    });
    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const last = slice[slice.length - 1];
    let nextCursor: string | null = null;
    if (hasMore && last) {
      if (sort === 'hot') {
        nextCursor = encodeSearchCursor({
          s: 'hot',
          t: last.updatedAt.toISOString(),
          id: last.id,
          lc: last.likeCount,
          vc: last.viewCount,
        });
      } else if (sort === 'favor') {
        nextCursor = encodeSearchCursor({
          s: 'favor',
          t: last.createdAt.toISOString(),
          id: last.id,
          lc: last.likeCount,
        });
      } else if (sort === 'comment_count') {
        nextCursor = encodeSearchCursor({ s: 'comment_count', id: last.id });
      } else {
        nextCursor = encodeSearchCursor({ s: 'time', t: last.createdAt.toISOString(), id: last.id });
      }
    }
    if (!opts.skipRecordSearch) {
      void this.recordSearch(uid, kw).catch(() => {});
    }
    return { list: slice.map((p) => this.toPostVo(p)), nextCursor, hasMore };
  }

  // 供搜索聚合模块（兼职类型）记录搜索词与热搜热度
  async recordSearchKeyword(uid: string, keyword: string): Promise<void> {
    await this.recordSearch(uid, keyword);
  }

  // 搜索关键词订阅命中流：多关键词 OR 聚合（单关键词即数组长度 1）；
  // 口径与 searchPosts 一致：APPROVED + PUBLIC + 未删除 + 当前圈可见性；createdAt desc, id desc 游标分页。
  async searchPostsByKeywords(
    uid: string,
    keywords: string[],
    limit: number,
    cursor?: string,
  ): Promise<{ list: PostVo[]; nextCursor: string | null; hasMore: boolean }> {
    const kws = keywords.map((k) => k.trim()).filter(Boolean);
    if (kws.length === 0) return { list: [] as PostVo[], nextCursor: null, hasMore: false };
    const resolvedCommunityId = await this.community.resolveFeedCommunityId(uid);
    const cur = cursor ? decodeCursor(cursor) : null;
    const andClauses: Prisma.PostWhereInput[] = [
      this.publicationPolicy.postVisibilityFilter(resolvedCommunityId),
    ];
    if (cur) {
      andClauses.push({
        OR: [
          { createdAt: { lt: cur.createdAt } },
          { createdAt: cur.createdAt, id: { lt: cur.id } },
        ],
      });
    }
    const posts = await this.prisma.post.findMany({
      where: {
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        OR: kws.map((k) => ({ content: { contains: k, mode: 'insensitive' as const } })),
        AND: andClauses,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: postInclude(uid),
    });
    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.createdAt, last.id) : null;
    return { list: slice.map((p) => this.toPostVo(p)), nextCursor, hasMore };
  }

  // P1-06 搜索用户昵称
  async searchUsers(uid: string, q: string, limit: number) {
    const kw = q.trim();
    if (!kw) return { list: [] as { id: string; nickname: string; avatarUrl: string | null }[] };
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        nickname: { contains: kw, mode: 'insensitive' },
      },
      orderBy: [{ id: 'desc' }],
      take: limit,
      select: { id: true, nickname: true, avatarUrl: true },
    });
    void this.recordSearch(uid, kw).catch(() => {});
    return { list: users };
  }

  // P1-07 搜索话题/标签（对 posts.tags 数组做包含）
  async searchTags(uid: string, q: string, limit: number) {
    const kw = q.trim();
    if (!kw) return { list: [] as { tag: string; postCount: number }[] };
    const communityId = await this.community.resolveFeedCommunityId(uid);
    // tags 是 String[]；PG hasArrayContain? 用 contains
    const matched = await this.prisma.post.findMany({
      where: {
        status: PostStatus.APPROVED,
        deletedAt: null,
        visibility: 'PUBLIC',
        tags: { has: kw },
        AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
      },
      orderBy: [{ likeCount: 'desc' }, { createdAt: 'desc' }],
      take: limit * 4,
      select: { tags: true },
    });
    const counter = new Map<string, number>();
    for (const p of matched) {
      for (const t of p.tags) {
        if (t.toLowerCase().includes(kw.toLowerCase())) {
          counter.set(t, (counter.get(t) ?? 0) + 1);
        }
      }
    }
    const list = [...counter.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([tag, postCount]) => ({ tag, postCount }));
    void this.recordSearch(uid, kw).catch(() => {});
    return { list };
  }

  // P1-07 热搜词：取计数前 10；P21-04 透出 isBusiness（商业词前端显示小圆点）
  async hotKeywords() {
    const rows = await this.prisma.hotSearch.findMany({
      orderBy: [{ count: 'desc' }],
      take: 10,
      select: { keyword: true, count: true, isBusiness: true },
    });
    return {
      list: rows.map((r) => ({ keyword: r.keyword, count: r.count, isBusiness: r.isBusiness })),
    };
  }

  // P1-07 搜索记录 + 热度统计
  private async recordSearch(uid: string, keyword: string) {
    if (!uid) return;
    // 单用户最近 10 条：先插再裁剪
    await this.prisma.searchHistory.create({ data: { userId: uid, keyword } });
    const old = await this.prisma.searchHistory.findMany({
      where: { userId: uid },
      orderBy: { createdAt: 'desc' },
      skip: 10,
      select: { id: true },
    });
    if (old.length > 0) {
      await this.prisma.searchHistory.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    }
    // 热度统计：upsert + count++（无锁，并发可略超）
    await this.prisma.hotSearch.upsert({
      where: { keyword },
      create: { keyword, count: 1 },
      update: { count: { increment: 1 } },
    });
  }

  // ===== P2-03 活动专题（前台浏览）=====

  async listActivityTopics(): Promise<ActivityTopicVo[]> {
    const topics = await this.prisma.activityTopic.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
    return topics.map((t) => ({
      id: t.id,
      title: t.title,
      coverUrl: t.coverUrl,
      description: t.description,
      sortOrder: t.sortOrder,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  // 活动专题详情 + 关联帖子（按 sortOrder -> createdAt）
  async getActivityTopic(uid: string, id: string): Promise<{ topic: ActivityTopicVo; posts: PostVo[] }> {
    const topic = await this.prisma.activityTopic.findFirst({
      where: { id, status: 'PUBLISHED' },
    });
    if (!topic) throw new BizException(20001, '活动专题不存在', HttpStatus.NOT_FOUND);
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const links = await this.prisma.activityTopicPost.findMany({
      where: {
        topicId: id,
        post: {
          status: PostStatus.APPROVED,
          deletedAt: null,
          visibility: 'PUBLIC',
          AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      include: { post: { include: postInclude(uid) } },
      take: 50,
    });
    const posts = links
      .filter((l) => l.post && l.post.status === PostStatus.APPROVED && !l.post.deletedAt && l.post.visibility === 'PUBLIC')
      .map((l) => this.toPostVo(l.post));
    return {
      topic: {
        id: topic.id,
        title: topic.title,
        coverUrl: topic.coverUrl,
        description: topic.description,
        sortOrder: topic.sortOrder,
        createdAt: topic.createdAt.toISOString(),
      },
      posts,
    };
  }

  // ===== P2-04 校园话题（前台浏览）=====

  async listTopics(): Promise<TopicVo[]> {
    const topics = await this.prisma.topic.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      include: { _count: { select: { posts: true } } },
    });
    return topics.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      coverUrl: t.coverUrl,
      postCount: t._count.posts,
      sortOrder: t.sortOrder,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  // 话题详情 + 该话题帖子（分页）
  async getTopic(uid: string, id: string, page = 1, pageSize = 20): Promise<{ topic: TopicVo; posts: PageResult<PostVo> }> {
    const topic = await this.prisma.topic.findFirst({
      where: { id, status: 'PUBLISHED' },
      include: { _count: { select: { posts: true } } },
    });
    if (!topic) throw new BizException(20001, '话题不存在', HttpStatus.NOT_FOUND);
    const communityId = await this.community.resolveFeedCommunityId(uid);
    const where: Prisma.PostWhereInput = {
      topicId: id,
      status: PostStatus.APPROVED,
      deletedAt: null,
      visibility: 'PUBLIC',
      AND: [this.publicationPolicy.postVisibilityFilter(communityId)],
    };
    const [posts, total] = await Promise.all([
      this.prisma.post.findMany({
        where,
        orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: postInclude(uid),
      }),
      this.prisma.post.count({ where }),
    ]);
    return {
      topic: {
        id: topic.id,
        name: topic.name,
        description: topic.description,
        coverUrl: topic.coverUrl,
        postCount: topic._count.posts,
        sortOrder: topic.sortOrder,
        createdAt: topic.createdAt.toISOString(),
      },
      posts: { list: posts.map((p) => this.toPostVo(p)), total, page, pageSize },
    };
  }
}
