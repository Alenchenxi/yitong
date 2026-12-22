import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfessionService } from '../confession/confession.service';
import type { PostVo } from '../confession/types';
import { ModerationService } from '../moderation/moderation.service';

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

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    private readonly confession: ConfessionService,
  ) {}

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