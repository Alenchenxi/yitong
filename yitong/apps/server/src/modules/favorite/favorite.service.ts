import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { Prisma, PostStatus, PostVisibility } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import type { FavoriteTargetType } from './dto/toggle-favorite.dto';

// 错误码 7xxxx 收藏段：70001 目标类型不支持 / 70002 目标不存在 / 70003 收藏不存在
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

  // 列表：可按 targetType 过滤；page/pageSize 分页
  async list(
    uid: string,
    opts: { targetType?: FavoriteTargetType; page: number; pageSize: number },
  ) {
    const where: Prisma.FavoriteWhereInput = { userId: uid };
    if (opts.targetType) {
      where.targetType = opts.targetType;
    } else {
      // P6 马住（post_track）独立于收藏；P17 版块关注（board_follow）复用 Favorite 但同样不混入「全部收藏」列表
      where.targetType = { notIn: ['post_track', 'board_follow'] };
    }
    const [items, total] = await this.prisma.$transaction([
      this.prisma.favorite.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
      }),
      this.prisma.favorite.count({ where }),
    ]);
    const postIds = items
      .filter((item) => item.targetType === 'post' || item.targetType === 'post_track')
      .map((item) => item.targetId);
    const anonymousPosts = postIds.length > 0
      ? await this.prisma.post.findMany({
          where: { id: { in: postIds }, isAnonymous: true },
          select: { id: true },
        })
      : [];
    const anonymousPostIds = new Set(anonymousPosts.map((post) => post.id));
    return {
      list: items.map((item) => ({
        ...item,
        targetAnonymous:
          item.targetType === 'anon_post'
          || ((item.targetType === 'post' || item.targetType === 'post_track') && anonymousPostIds.has(item.targetId)),
      })),
      total,
      page: opts.page,
      pageSize: opts.pageSize,
    };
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
