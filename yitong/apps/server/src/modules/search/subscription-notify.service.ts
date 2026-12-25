import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ChatGateway } from '../chat/chat.gateway';
import { NotificationService, NotificationType } from '../notification/notification.service';

// 搜索关键词订阅命中提醒公共 service（表白墙 / 树洞复用）：
// 异步（setImmediate）反向查同圈子用户订阅表，逐条命中落通知 + 推 WS；不阻塞发布主流程，失败仅告警。
// 匿名红线：树洞匿名帖通知只写「树洞有新帖」+ 关键词摘要，不含任何作者信息。
export interface SubscriptionNotifyPost {
  id: string;
  communityId: string;
  content: string;
  // 真实作者 id（表白墙必传，跳过作者本人）；树洞匿名帖无真实 uid 可不传
  authorId?: string;
  anonymous?: boolean;
}

@Injectable()
export class SubscriptionNotifyService {
  private readonly logger = new Logger(SubscriptionNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notification: NotificationService,
    private readonly gateway: ChatGateway,
  ) {}

  schedule(post: SubscriptionNotifyPost): void {
    setImmediate(() => {
      void this.notify(post).catch((e: unknown) => {
        this.logger.warn(
          `subscription notify failed for post ${post.id}: ${e instanceof Error ? e.message : String(e)}`,
        );
      });
    });
  }

  async notify(post: SubscriptionNotifyPost): Promise<void> {
    // 同 community：按用户当前圈子 activeCommunityId 匹配；有 authorId 时跳过作者本人
    const subs = await this.prisma.searchSubscription.findMany({
      where: {
        ...(post.authorId ? { userId: { not: post.authorId } } : {}),
        user: { activeCommunityId: post.communityId, deletedAt: null },
      },
      select: { id: true, userId: true, keyword: true },
    });
    if (subs.length === 0) return;
    const contentLower = post.content.toLowerCase();
    const snippet = post.content.length > 30 ? `${post.content.slice(0, 30)}…` : post.content;
    const targetType = post.anonymous ? 'anon-post' : 'post';
    for (const sub of subs) {
      const kw = sub.keyword.trim();
      if (!kw || !contentLower.includes(kw.toLowerCase())) continue;
      try {
        // 去重：同一 (subscription, postId) 只通知一次（extraId 记录 subscriptionId）
        const existed = await this.prisma.notification.findFirst({
          where: {
            userId: sub.userId,
            type: NotificationType.SEARCH_SUBSCRIPTION,
            targetType,
            targetId: post.id,
            extraId: sub.id,
          },
          select: { id: true },
        });
        if (existed) continue;
        await this.notification.create({
          userId: sub.userId,
          type: NotificationType.SEARCH_SUBSCRIPTION,
          // 树洞匿名帖：只提示有新帖 + 关键词摘要，不含任何作者信息（匿名红线）
          title: post.anonymous ? '秘密校园有新帖' : '订阅关键词有新帖',
          content: post.anonymous
            ? `你订阅的关键词「${sub.keyword}」在秘密校园有新帖：${snippet}`
            : `你订阅的关键词「${sub.keyword}」有新帖：${snippet}`,
          targetType,
          targetId: post.id,
          extraId: sub.id,
          search: { keyword: sub.keyword, snippet },
        });
        this.gateway.sendToUser(sub.userId, {
          type: 'subscription_word',
          content: { snsId: post.id, postId: post.id, keyword: sub.keyword },
        });
      } catch (e) {
        this.logger.warn(
          `subscription notify skipped (sub ${sub.id}, post ${post.id}): ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }
}