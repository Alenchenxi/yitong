import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { CommunityStatus, JobPostStatus, JobVisibilityScope, PostStatus, PostVisibility, Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import type { FavoriteListTargetType, FavoriteTargetType } from './dto/toggle-favorite.dto';

// 错误码 7xxxx 收藏段：70001 目标类型不支持 / 70002 目标不存在 / 70003 收藏不存在
const SUMMARY_MAX_LEN = 60;

export interface FavoriteCardVo {
  id: string;
  userId: string;
  targetType: FavoriteListTargetType;
  targetId: string;
  targetAnonymous: boolean;
  createdAt: Date;
  title: string;
  summary: string;
  coverUrl: string | null;
  authorName: string;
  authorAvatarUrl: string | null;
  targetRoute: string;
}

interface CardFields {
  title: string;
  summary: string;
  coverUrl: string | null;
  authorName: string;
  authorAvatarUrl: string | null;
  targetRoute: string;
  targetAnonymous: boolean;
}

function snippet(text: string, max = SUMMARY_MAX_LEN): string {
  const plain = (text || '').replace(/\s+/g, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}

@Injectable()
export class FavoriteService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly publicationPolicy?: PublicationPolicyService,
  ) {}

  private get publication(): PublicationPolicyService {
    return this.publicationPolicy ?? new PublicationPolicyService(this.prisma);
  }

  // toggle：存在则删除（favorited=false），不存在则创建（favorited=true）
  // target 跨表存在性校验（post / anon_post / job_post），避免收藏悬空目标
  async toggle(uid: string, targetType: FavoriteTargetType, targetId: string) {
    await this.assertTargetExists(targetType, targetId);

    const existing = await this.prisma.favorite.findUnique({
      where: { userId_targetType_targetId: { userId: uid, targetType, targetId } },
    });
    if (existing) {
      try {
        await this.prisma.favorite.delete({ where: { id: existing.id } });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
      }
      const current = await this.prisma.favorite.findUnique({
        where: { userId_targetType_targetId: { userId: uid, targetType, targetId } },
        select: { id: true },
      });
      return { favorited: !!current, id: current?.id };
    }
    try {
      const f = await this.prisma.favorite.create({
        data: { userId: uid, targetType, targetId },
      });
      return { favorited: true, id: f.id };
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      const current = await this.prisma.favorite.findUnique({
        where: { userId_targetType_targetId: { userId: uid, targetType, targetId } },
        select: { id: true },
      });
      return { favorited: !!current, id: current?.id };
    }
  }

  // P31 我的收藏真实卡片：仅本人；按 targetType 过滤（缺省=全部，排除 post_track 独立追踪）；
  // 目标可见性下推查询，不可见/已删目标不返回；可按关键字筛选标题/摘要/作者；分页切片。
  async list(
    uid: string,
    opts: { targetType?: FavoriteListTargetType; keyword?: string; page: number; pageSize: number },
  ) {
    const where: Prisma.FavoriteWhereInput = { userId: uid };
    if (opts.targetType) {
      where.targetType = opts.targetType;
    } else {
      // P6 马住（post_track）独立于收藏；P17 版块关注（board_follow）并入收藏列表（含版块 tab）
      where.targetType = { notIn: ['post_track'] };
    }
    const rows = await this.prisma.favorite.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: { id: true, userId: true, targetType: true, targetId: true, createdAt: true },
    });
    if (rows.length === 0) {
      return { list: [] as FavoriteCardVo[], total: 0, page: opts.page, pageSize: opts.pageSize };
    }

    const cards = await this.enrichCards(rows);
    const kw = (opts.keyword ?? '').trim().toLowerCase();
    const filtered = kw
      ? cards.filter((c) =>
          [c.title, c.summary, c.authorName].some((field) => field.toLowerCase().includes(kw)),
        )
      : cards;
    const total = filtered.length;
    const pageRows = filtered.slice((opts.page - 1) * opts.pageSize, opts.page * opts.pageSize);
    return { list: pageRows, total, page: opts.page, pageSize: opts.pageSize };
  }

  // 批量补齐卡片数据（单次按类型批量查，无 N+1；匿名帖只回匿名昵称/不回真实 uid 与真实头像）
  private async enrichCards(
    rows: Array<{ id: string; userId: string; targetType: string; targetId: string; createdAt: Date }>,
  ): Promise<FavoriteCardVo[]> {
    const idsByType = new Map<string, string[]>();
    for (const row of rows) {
      const list = idsByType.get(row.targetType) ?? [];
      list.push(row.targetId);
      idsByType.set(row.targetType, list);
    }
    const cardMap = new Map<string, CardFields>();
    const cardKey = (type: string, id: string) => `${type}:${id}`;

    const postIds = [...new Set([
      ...(idsByType.get('post') ?? []),
      ...(idsByType.get('post_track') ?? []),
    ])];
    if (postIds.length > 0) {
      const posts = await this.prisma.post.findMany({
        where: {
          id: { in: postIds },
          status: PostStatus.APPROVED,
          visibility: PostVisibility.PUBLIC,
          deletedAt: null,
          AND: [this.publication.postVisibilityFilter('')],
        },
        select: {
          id: true,
          content: true,
          images: true,
          videoCover: true,
          isAnonymous: true,
          anonName: true,
          author: { select: { nickname: true, avatarUrl: true } },
          board: { select: { name: true } },
        },
      });
      for (const post of posts) {
        const anonymous = !!post.isAnonymous;
        const authorName = anonymous
          ? (post.anonName?.trim() || '匿名同学')
          : (post.author?.nickname?.trim() || '同学');
        const fields: CardFields = {
          title: snippet(post.content) || '[无正文]',
          summary: post.board?.name ? `版块 · ${post.board.name}` : '表白墙',
          coverUrl: post.images?.[0] ?? post.videoCover ?? null,
          authorName,
          authorAvatarUrl: anonymous ? null : (post.author?.avatarUrl ?? null),
          targetRoute: `/pages/post-detail/index?id=${encodeURIComponent(post.id)}`,
          targetAnonymous: anonymous,
        };
        cardMap.set(cardKey('post', post.id), fields);
        cardMap.set(cardKey('post_track', post.id), fields);
      }
    }

    const anonIds = [...new Set(idsByType.get('anon_post') ?? [])];
    if (anonIds.length > 0) {
      const anonPosts = await this.prisma.anonymousPost.findMany({
        where: {
          id: { in: anonIds },
          status: PostStatus.APPROVED,
          visibility: PostVisibility.PUBLIC,
          deletedAt: null,
          AND: [this.publication.anonymousPostVisibilityFilter('')],
        },
        select: { id: true, anonId: true, content: true, images: true, videoCover: true },
      });
      const anonIdsForKey = [...new Set(anonPosts.map((p) => p.anonId))];
      const profiles = anonIdsForKey.length > 0
        ? await this.prisma.anonymousProfile.findMany({
            where: { anonId: { in: anonIdsForKey } },
            select: { anonId: true, nickname: true },
          })
        : [];
      const nicknameByAnonId = new Map(profiles.map((p) => [p.anonId, p.nickname]));
      for (const post of anonPosts) {
        cardMap.set(cardKey('anon_post', post.id), {
          title: snippet(post.content) || '[无正文]',
          summary: '秘密校园',
          coverUrl: post.images?.[0] ?? post.videoCover ?? null,
          authorName: nicknameByAnonId.get(post.anonId)?.trim() || '匿名同学',
          authorAvatarUrl: null,
          targetRoute: `/pages/treehole/detail/index?id=${encodeURIComponent(post.id)}`,
          targetAnonymous: true,
        });
      }
    }

    const jobIds = [...new Set(idsByType.get('job_post') ?? [])];
    if (jobIds.length > 0) {
      const now = new Date();
      const jobs = await this.prisma.jobPost.findMany({
        where: {
          id: { in: jobIds },
          status: JobPostStatus.PUBLISHED,
          deletedAt: null,
          AND: [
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
          ],
        },
        select: {
          id: true,
          title: true,
          salary: true,
          location: true,
          merchant: { select: { shopName: true, logo: true } },
        },
      });
      for (const job of jobs) {
        const shopName = job.merchant?.shopName?.trim() || '招聘商家';
        cardMap.set(cardKey('job_post', job.id), {
          title: snippet(job.title, 40) || '兼职岗位',
          summary: [job.salary, job.location].filter(Boolean).join(' · ') || '兼职岗位',
          coverUrl: job.merchant?.logo ?? null,
          authorName: shopName,
          authorAvatarUrl: job.merchant?.logo ?? null,
          targetRoute: `/pages/job/detail/index?id=${encodeURIComponent(job.id)}`,
          targetAnonymous: false,
        });
      }
    }

    const boardIds = [...new Set(idsByType.get('board_follow') ?? [])];
    if (boardIds.length > 0) {
      const boards = await this.prisma.board.findMany({
        where: {
          id: { in: boardIds },
          status: 'ENABLED',
          group: { is: { status: 'ENABLED' } },
        },
        select: {
          id: true,
          name: true,
          intro: true,
          logo: true,
          group: { select: { name: true } },
        },
      });
      for (const board of boards) {
        const groupName = board.group?.name?.trim() || '';
        cardMap.set(cardKey('board_follow', board.id), {
          title: board.name,
          summary: snippet(board.intro ?? '') || (groupName ? `版块 · ${groupName}` : '版块'),
          coverUrl: board.logo ?? null,
          authorName: groupName ? `版块 · ${groupName}` : '关注版块',
          authorAvatarUrl: null,
          targetRoute: `/pages/board/board/index?boardId=${encodeURIComponent(board.id)}&boardName=${encodeURIComponent(board.name)}`,
          targetAnonymous: false,
        });
      }
    }

    const result: FavoriteCardVo[] = [];
    for (const row of rows) {
      const fields = cardMap.get(cardKey(row.targetType, row.targetId));
      if (!fields) continue;
      result.push({
        id: row.id,
        userId: row.userId,
        targetType: row.targetType as FavoriteListTargetType,
        targetId: row.targetId,
        targetAnonymous: fields.targetAnonymous,
        createdAt: row.createdAt,
        title: fields.title,
        summary: fields.summary,
        coverUrl: fields.coverUrl,
        authorName: fields.authorName,
        authorAvatarUrl: fields.authorAvatarUrl,
        targetRoute: fields.targetRoute,
      });
    }
    return result;
  }

  async check(uid: string, targetType: FavoriteTargetType, targetId: string) {
    const favorite = await this.prisma.favorite.findUnique({
      where: { userId_targetType_targetId: { userId: uid, targetType, targetId } },
      select: { id: true },
    });
    return { favorited: !!favorite, id: favorite?.id };
  }

  async delete(uid: string, id: string) {
    const f = await this.prisma.favorite.findUnique({ where: { id } });
    if (!f) throw new BizException(70003, '收藏不存在', HttpStatus.NOT_FOUND);
    if (f.userId !== uid) throw new BizException(10003, '无权操作', HttpStatus.FORBIDDEN);
    await this.prisma.favorite.delete({ where: { id } });
    return { deleted: true };
  }

  // 跨表存在性校验
  // P9 返工（P0 越权）：post / post_track 仅允许可见公开帖（未删 + 已审核 + PUBLIC + 圈子可见性口径），
  // 防止通过收藏/马住探测或收藏私密、待审、已删、不可见圈子的帖子；不可见统一抛 70002。
  private async assertTargetExists(targetType: FavoriteTargetType, targetId: string) {
    let exists: { id: string } | null = null;
    switch (targetType) {
      case 'post':
      case 'post_track': // P6 马住：目标同为表白墙帖
        exists = await this.prisma.post.findFirst({
          where: {
            id: targetId,
            status: PostStatus.APPROVED,
            visibility: PostVisibility.PUBLIC,
            deletedAt: null,
            AND: [this.publication.postVisibilityFilter('')],
          },
          select: { id: true },
        });
        break;
      case 'anon_post':
        exists = await this.prisma.anonymousPost.findUnique({ where: { id: targetId }, select: { id: true } });
        break;
      case 'job_post':
        exists = await this.prisma.jobPost.findUnique({ where: { id: targetId }, select: { id: true } });
        break;
    }
    if (!exists) throw new BizException(70002, '收藏目标不存在', HttpStatus.NOT_FOUND);
  }
}
