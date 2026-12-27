import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma, PostStatus, PostVisibility } from '@prisma/client';
import { WxSubscribeMessageService } from '../../common/wx/wx-subscribe-message.service';
import type { SubscribeNotificationPayload, SubscribeSendOutcome } from '../../common/wx/wx-subscribe-message.service';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ChatGateway } from '../chat/chat.gateway';
import { TRADE_GROUP_ID } from '../confession/trade';
import { ModerationService } from '../moderation/moderation.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';

export type NotificationCategory = 'apply' | 'system' | 'order' | 'interact';
export type InteractGroup = 'comment' | 'like' | 'party';

export interface NotificationVo {
  id: string;
  type: string;
  title: string;
  content: string;
  targetType: string | null;
  targetId: string | null;
  extraId: string | null; // P1-01 附属定位 id（评论通知的 commentId）
  targetAnonymous: boolean;
  read: boolean;
  createdAt: string;
  // P21-06 发送者与目标缩略图（匿名来源仅匿名昵称、头像恒为空；无数据为 null，前端用占位）
  avatarUrl: string | null;
  nickname: string | null;
  thumbUrl: string | null;
  senderAnonymous: boolean;
  // P9 互动消息分组（评论 / 赞·赞赏 / 攒局消息；非互动消息为 null）
  interactGroup: InteractGroup | null;
}

export interface TrackedPostVo {
  favoriteId: string;
  postId: string;
  content: string;
  image: string | null;
  targetAnonymous: boolean;
  commentCount: number; // 追踪后新增评论数
  hasNew: boolean;
  lastCommentAt: string | null;
  trackedAt: string;
}

// 通知类型常量
export const NotificationType = {
  JOB_APPLY: 'job_apply',
  JOB_ACCEPT: 'job_accept',
  JOB_COMPLETE: 'job_complete',
  JOB_REJECT: 'job_reject',
  JOB_REVIEW_FROM_MERCHANT: 'job_review_from_merchant', // P1-26 商家评价学生
  JOB_APPLY_REMINDER: 'job_apply_reminder', // M4-02 报名处理提醒（懒检查）
  POST_TAKEDOWN: 'post_takedown',
  // P25-04 异步媒体审核 RISKY 自动处置通知（非帖子类内容被隐藏/移除）
  MEDIA_TAKEDOWN: 'media_takedown',
  // P0-11 表白墙来源化消息
  POST_LIKE: 'post_like',
  POST_COMMENT: 'post_comment',
  COMMENT_REPLY: 'comment_reply',
  POST_FOLLOW: 'post_follow',
  // P0-32 帖子赞赏（支付成功履约后通知作者；自己帖不能赞赏，天然非自通知）
  POST_REWARD: 'post_reward',
  // P7/P9 评论人品赞赏（赞赏成功后通知评论作者）
  COMMENT_REWARD: 'comment_reward',
  // P1-02 评论点赞
  COMMENT_LIKE: 'comment_like',
  // P1-03 @用户
  COMMENT_MENTION: 'comment_mention',
  // P9/P10 攒局消息（事件随 P10 接入；所有 party_ 前缀 type 均归入互动消息-攒局消息）
  PARTY_MESSAGE: 'party_message',
  // P1-12 封禁 / 禁言
  USER_BANNED: 'user_banned',
  USER_MUTED: 'user_muted',
  // P1-28 举报处理结果
  REPORT_RESULT: 'report_result',
  // B 工单回复
  TICKET_REPLY: 'ticket_reply',
  // E4 支付成功（商家付费发布岗位完成）
  PAYMENT_PAID: 'payment_paid',
  // P2-26 圈子创建审核结果
  COMMUNITY_APPROVED: 'community_approved',
  COMMUNITY_REJECTED: 'community_rejected',
  // 活动模块（specs/features/活动模块.md §4.7）
  ACTIVITY_ENROLL_SUCCESS: 'activity_enroll_success',
  ACTIVITY_REVIEW_PASS: 'activity_review_pass',
  ACTIVITY_REVIEW_REJECT: 'activity_review_reject',
  ACTIVITY_WAITLISTED: 'activity_waitlisted',
  ACTIVITY_WAITLIST_PROMOTED: 'activity_waitlist_promoted',
  ACTIVITY_REREVIEW_REJECTED: 'activity_rereview_rejected',
  ACTIVITY_REVOKED: 'activity_revoked',
  ACTIVITY_INFO_CHANGED: 'activity_info_changed',
  ACTIVITY_CANCELLED: 'activity_cancelled',
  ACTIVITY_REMINDER: 'activity_reminder', // 自动 + 手动提醒（微信订阅消息模板 activityRemind）
  ACTIVITY_PENDING_REVIEW: 'activity_pending_review', // 新报名/复审提醒管理者
  ACTIVITY_PUBLISHED: 'activity_published', // P23-01 感兴趣的活动上线（发布）通知
  // 搜索关键词订阅命中新帖（订阅词对帖子正文包含匹配）
  SEARCH_SUBSCRIPTION: 'search_subscription',
  // P22-04 跑腿悬赏（订单状态流转 / 支付 / 退款 / 跑者审核）
  ERRAND_PAID: 'errand_paid',
  ERRAND_TAKEN: 'errand_taken',
  ERRAND_PICKED: 'errand_picked',
  ERRAND_DELIVERED: 'errand_delivered',
  ERRAND_COMPLETED: 'errand_completed',
  ERRAND_CANCELLED: 'errand_cancelled',
  ERRAND_CLOSE: 'errand_close',
  ERRAND_RUNNER_REVIEW: 'errand_runner_review',
  // P23-04 校园漂流瓶（匿名来源：仅匿名昵称快照，头像恒空）
  BOTTLE_RECEIVED: 'bottle_received',
  BOTTLE_MESSAGE: 'bottle_message',
  BOTTLE_MATCH: 'bottle_match',
  // P24-03 漂流瓶完整版：掉马解冻请求/同意（匿名来源）、秋波暗号收到
  BOTTLE_UNLOCK_REQUEST: 'bottle_unlock_request',
  BOTTLE_UNLOCK_APPROVED: 'bottle_unlock_approved',
  QIU_BO_RECEIVED: 'qiubo_received',
  // P24-06 会员体系：购买成功 / 即将到期 / 已到期
  MEMBER_PURCHASED: 'member_purchased',
  MEMBER_EXPIRING: 'member_expiring',
  MEMBER_EXPIRED: 'member_expired',
  // P25 会员连续包月/自动续费：续费成功 / 扣款失败（含重试/停止）/ 开启 / 关闭
  MEMBER_RENEWED: 'member_renewed',
  MEMBER_RENEW_FAILED: 'member_renew_failed',
  MEMBER_AUTO_RENEW_ON: 'member_auto_renew_on',
  MEMBER_AUTO_RENEW_OFF: 'member_auto_renew_off',
  // P27 学生证件认证审核结果
  CREDENTIAL_APPROVED: 'credential_approved',
  CREDENTIAL_REJECTED: 'credential_rejected',
} as const;

// ===== P24-02 实时推送帧契约 =====
// 对外 WS 帧只带展示字段与跳转定位字段；绝不携带 actor uid / openid / 真实作者 id。
// 匿名来源（actorAnonymous）统一：actorAvatarUrl 恒为 null，actorNickname 仅匿名昵称快照。
export type RealtimePushType = 'comment' | 'like' | 'reward' | 'party' | 'party_chat' | 'new_post' | 'new_trade' | 'notify';

export const REALTIME_PUSH_TYPE_MAP: Readonly<Record<string, RealtimePushType>> = {
  [NotificationType.POST_COMMENT]: 'comment',
  [NotificationType.COMMENT_REPLY]: 'comment',
  [NotificationType.COMMENT_MENTION]: 'comment',
  [NotificationType.POST_LIKE]: 'like',
  [NotificationType.COMMENT_LIKE]: 'like',
  [NotificationType.POST_REWARD]: 'reward',
  [NotificationType.COMMENT_REWARD]: 'reward',
  // 攒局事件（party_chat 单独走定向 party_chat 帧，其余攒局事件聚合为 party 帧）
  party_join: 'party',
  party_exit: 'party',
  party_kick: 'party',
  party_comment: 'party',
  party_reply: 'party',
  party_start: 'party',
  party_disband: 'party',
  party_supplement: 'party',
  party_chat: 'party_chat',
  // 轻量站内通知类（无更细帧语义的账号/内容治理/关注事件）
  post_follow: 'notify',
  post_takedown: 'notify',
  media_takedown: 'notify',
  user_banned: 'notify',
  user_muted: 'notify',
  report_result: 'notify',
  ticket_reply: 'notify',
  community_approved: 'notify',
  community_rejected: 'notify',
  member_purchased: 'notify',
  member_expiring: 'notify',
  member_expired: 'notify',
  // P25-W2 漂流瓶完整版补充通用 notify 帧（无专用帧类型；bottle_received 等保持不映射，避免破坏 P24-02 契约）
  bottle_unlock_request: 'notify',
  bottle_unlock_approved: 'notify',
  qiubo_received: 'notify',
  member_renewed: 'notify',
  member_renew_failed: 'notify',
  member_auto_renew_on: 'notify',
  member_auto_renew_off: 'notify',
  credential_approved: 'notify',
  credential_rejected: 'notify',
};

export interface RealtimePushFrame {
  type: RealtimePushType;
  notificationId: string;
  title: string;
  content: string;
  targetType: string | null;
  targetId: string | null;
  extraId: string | null;
  interactGroup: InteractGroup | null;
  senderAnonymous: boolean;
  actorNickname: string | null;
  actorAvatarUrl: string | null;
  thumbUrl: string | null;
  postId?: string | null;
  commentId?: string | null;
  partyId?: string | null;
  messageId?: string | null;
  event?: string;
  ts: number;
}

export interface RealtimeNotificationSource {
  id: string;
  type: string;
  title: string;
  content: string;
  targetType: string | null;
  targetId: string | null;
  extraId: string | null;
  actorNickname: string | null;
  actorAvatarUrl: string | null;
  actorAnonymous: boolean;
  thumbUrl: string | null;
}

export interface PostPublishedPushFrame {
  type: 'new_post' | 'new_trade';
  postId: string;
  title: string;
  content: string;
  authorNickname: string | null;
  authorAvatarUrl: string | null;
  thumbUrl: string | null;
  ts: number;
}

function interactGroupOfType(type: string): InteractGroup | null {
  if (type.startsWith('party_')) return 'party';
  if (['post_comment', 'comment_reply', 'comment_mention'].includes(type)) return 'comment';
  if (['post_like', 'comment_like', 'post_reward', 'comment_reward'].includes(type)) return 'like';
  return null;
}

// 纯映射函数：只取白名单字段构造帧，返回 null 表示该类型不走通用推送
// （search_subscription / activity_* 已有各自专用 WS 帧，errand_order 由 errand.service 直推，避免重复帧）
export function buildRealtimePushFrame(n: RealtimeNotificationSource): RealtimePushFrame | null {
  const frameType = REALTIME_PUSH_TYPE_MAP[n.type];
  if (!frameType) return null;
  const senderAnonymous = !!n.actorAnonymous;
  const postTarget = n.targetType === 'post' ? n.targetId : null;
  const partyTarget = n.targetType === 'party' ? n.targetId : null;
  const frame: RealtimePushFrame = {
    type: frameType,
    notificationId: n.id,
    title: n.title,
    content: n.content,
    targetType: n.targetType,
    targetId: n.targetId,
    extraId: n.extraId,
    interactGroup: interactGroupOfType(n.type),
    senderAnonymous,
    actorNickname: n.actorNickname ?? null,
    actorAvatarUrl: senderAnonymous ? null : (n.actorAvatarUrl ?? null),
    thumbUrl: n.thumbUrl ?? null,
    ts: Date.now(),
  };
  if (frameType === 'comment' || frameType === 'like' || frameType === 'reward') {
    frame.postId = postTarget;
    frame.commentId = n.extraId ?? null;
  } else if (frameType === 'party') {
    frame.partyId = partyTarget;
    frame.event = n.type;
  } else if (frameType === 'party_chat') {
    frame.partyId = partyTarget;
    frame.messageId = n.extraId ?? null;
  }
  return frame;
}

export interface CreateNotificationParams {
  userId: string;
  type: string;
  title: string;
  content: string;
  targetType?: string;
  targetId?: string;
  extraId?: string;
  // P21-06 发送者/目标缩略图快照（匿名来源只传匿名昵称，头像/真实 uid 一律不写）
  actorNickname?: string | null;
  actorAvatarUrl?: string | null;
  actorAnonymous?: boolean;
  thumbUrl?: string | null;
  // 仅订阅消息使用（模板字段），不落库
  activity?: SubscribeNotificationPayload['activity'];
  job?: SubscribeNotificationPayload['job'];
  search?: SubscribeNotificationPayload['search'];
}

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wxSubscribe: WxSubscribeMessageService,
    @Optional() private readonly publicationPolicy?: PublicationPolicyService,
    @Optional() private readonly gateway?: ChatGateway,
    @Optional() private readonly moderation?: ModerationService,
  ) {}

  private get publication(): PublicationPolicyService {
    return this.publicationPolicy ?? new PublicationPolicyService(this.prisma);
  }

  // P24-02 通知落库后尽力推送 WS 帧（用户在线时）；任何推送失败只告警，绝不影响站内通知主流程
  private pushRealtime(notification: RealtimeNotificationSource & { userId: string }): void {
    if (!this.gateway) return;
    try {
      const frame = buildRealtimePushFrame(notification);
      if (!frame) return;
      this.gateway.sendToUser(notification.userId, frame);
    } catch (e) {
      this.logger.warn(`realtime ws push skipped: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * P24-02 新帖 / 新闲置实时推送（异步，不阻塞发帖主流程）：仅推给作者关注者，且严格限定
   * 已审核公开、非匿名、未删除的帖子；接收者须与作者同圈、未删号、无拉黑关系；帧内不含作者真实 uid。
   */
  schedulePostPublished(params: { postId: string; authorId: string; communityId: string }): void {
    setImmediate(() => {
      void this.pushPostPublished(params).catch((e: unknown) => {
        this.logger.warn(
          `post publish ws push failed (${params.postId}): ${e instanceof Error ? e.message : String(e)}`,
        );
      });
    });
  }

  async pushPostPublished(params: { postId: string; authorId: string; communityId: string }): Promise<void> {
    if (!this.gateway) return;
    const post = await this.prisma.post.findFirst({
      where: {
        id: params.postId,
        deletedAt: null,
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        isAnonymous: false,
      },
      select: {
        id: true,
        authorId: true,
        communityId: true,
        content: true,
        images: true,
        videoCover: true,
        board: { select: { groupId: true } },
      },
    });
    if (!post) return;
    const followers = await this.prisma.follow.findMany({
      where: {
        followeeId: post.authorId,
        followerId: { not: post.authorId },
        follower: { deletedAt: null, activeCommunityId: post.communityId },
      },
      select: { followerId: true },
      take: 500,
    });
    if (followers.length === 0) return;
    // 拉黑隔离：任一方拉黑对方时不推送
    const blocks = await this.prisma.userBlock.findMany({
      where: {
        OR: [{ blockerId: post.authorId }, { blockedId: post.authorId }],
      },
      select: { blockerId: true, blockedId: true },
    });
    const blockedPeers = new Set<string>();
    for (const b of blocks) {
      blockedPeers.add(b.blockerId === post.authorId ? b.blockedId : b.blockerId);
    }
    const targets = followers
      .map((f) => f.followerId)
      .filter((id) => !blockedPeers.has(id));
    if (targets.length === 0) return;
    const author = await this.prisma.user.findUnique({
      where: { id: post.authorId },
      select: { nickname: true, avatarUrl: true },
    });
    const isTrade = post.board?.groupId === TRADE_GROUP_ID;
    const plain = post.content.replace(/\s+/g, ' ').trim();
    const snippet = plain.length > 30 ? `${plain.slice(0, 30)}…` : plain;
    const nickname = author?.nickname ?? '你关注的同学';
    const frame: PostPublishedPushFrame = {
      type: isTrade ? 'new_trade' : 'new_post',
      postId: post.id,
      title: isTrade ? '闲置上新' : '关注的人发布了新帖',
      content: `${nickname}：${snippet || '[新帖]'}`,
      authorNickname: author?.nickname ?? null,
      authorAvatarUrl: author?.avatarUrl ?? null,
      thumbUrl: post.images?.[0] ?? post.videoCover ?? null,
      ts: Date.now(),
    };
    for (const target of targets) {
      try {
        this.gateway.sendToUser(target, frame);
      } catch (e) {
        this.logger.warn(`post publish ws push skipped: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  private buildCreateData(params: {
    userId: string;
    type: string;
    title: string;
    content: string;
    targetType?: string;
    targetId?: string;
    extraId?: string;
    actorNickname?: string | null;
    actorAvatarUrl?: string | null;
    actorAnonymous?: boolean;
    thumbUrl?: string | null;
  }): Prisma.NotificationUncheckedCreateInput {
    const anonymous = !!params.actorAnonymous;
    const nickname = params.actorNickname?.trim() || null;
    return {
      userId: params.userId,
      type: params.type,
      title: params.title,
      content: params.content,
      targetType: params.targetType ?? null,
      targetId: params.targetId ?? null,
      extraId: params.extraId ?? null,
      actorAnonymous: anonymous,
      // 匿名来源绝不落真实头像/真实昵称
      actorNickname: nickname,
      actorAvatarUrl: anonymous ? null : (params.actorAvatarUrl ?? null),
      thumbUrl: params.thumbUrl ?? null,
    };
  }

  // 内部调用：创建通知（供其他 service 注入使用）
  async create(params: CreateNotificationParams) {
    const notification = await this.prisma.notification.create({
      data: this.buildCreateData(params),
    });
    this.pushRealtime(notification);
    void this.trySendSubscribeMessage(
      notification,
      params.activity,
      params.job,
      params.search,
    ).catch((e: unknown) => {
      this.logger.warn(`subscribe message skipped: ${e instanceof Error ? e.message : String(e)}`);
    });
    return notification;
  }

  /**
   * P23-01 幂等创建通知：传 dedupKey 时以 (userId, type, targetType, targetId, extraId=dedupKey) 查重，
   * 已存在返回 created=false 且不再落库/发订阅消息；未传则退化为普通 create。
   */
  async createOnce(
    params: CreateNotificationParams & { dedupKey?: string },
  ): Promise<{ created: boolean; notification: { id: string } }> {
    const { dedupKey, ...rest } = params;
    if (dedupKey) {
      const existed = await this.prisma.notification.findFirst({
        where: {
          userId: params.userId,
          type: params.type,
          targetType: params.targetType ?? null,
          targetId: params.targetId ?? null,
          extraId: dedupKey,
        },
        select: { id: true },
      });
      if (existed) return { created: false, notification: existed };
    }
    const notification = await this.create({
      ...rest,
      extraId: dedupKey ?? rest.extraId,
    });
    return { created: true, notification };
  }

  /** 创建通知并**等待**订阅消息发送结果：活动提醒需要真实结果落 activity_reminders.result（2026-11-24 用户口径） */
  async createAndAwaitSubscribe(params: Parameters<NotificationService['create']>[0]): Promise<{
    notification: Awaited<ReturnType<NotificationService['create']>>;
    subscribe: SubscribeSendOutcome;
  }> {
    const notification = await this.prisma.notification.create({
      data: this.buildCreateData(params),
    });
    this.pushRealtime(notification);
    const subscribe = await this.trySendSubscribeMessage(
      notification,
      params.activity,
      params.job,
      params.search,
    ).catch((e: unknown) => ({
      sent: false,
      errcode: null,
      errmsg: e instanceof Error ? e.message : String(e),
    }));
    return { notification, subscribe };
  }

  // P0-11 表白墙来源化消息：带 actor 的通知（自动取 actor 昵称/头像、跳过自通知）。
  // content 为函数，避免 actor 昵称为空时拼接出 "undefined"。
  // P21-06：actor 信息随通知落库快照；匿名来源（actorAnonymous=true）只写匿名昵称、头像恒空、不查真实用户。
  async createFromActor(params: {
    actorUid: string;
    targetUid: string;
    type: string;
    title: string;
    content: (actor: string) => string;
    targetType: string;
    targetId: string;
    extraId?: string;
    actorAnonymous?: boolean;
    actorNickname?: string;
    thumbUrl?: string;
  }): Promise<void> {
    if (params.targetUid === params.actorUid) return; // 不通知自己
    const actorAnonymous = !!params.actorAnonymous;
    let displayNickname: string;
    let actorAvatarUrl: string | null = null;
    if (actorAnonymous) {
      displayNickname = params.actorNickname?.trim() || '匿名同学';
    } else {
      const actor = await this.prisma.user.findUnique({
        where: { id: params.actorUid },
        select: { nickname: true, avatarUrl: true },
      });
      displayNickname = params.actorNickname?.trim() || actor?.nickname || '有人';
      actorAvatarUrl = actor?.avatarUrl ?? null;
    }
    await this.create({
      userId: params.targetUid,
      type: params.type,
      title: params.title,
      content: params.content(displayNickname),
      targetType: params.targetType,
      targetId: params.targetId,
      extraId: params.extraId,
      actorNickname: displayNickname,
      actorAvatarUrl,
      actorAnonymous,
      thumbUrl: params.thumbUrl,
    });
  }

  async getSubscribeTemplates() {
    return this.wxSubscribe.getEffectiveTemplates();
  }

  // P9 互动消息分组：评论 / 赞·赞赏 / 攒局消息（party_ 前缀，事件随 P10 接入）
  static readonly PARTY_TYPE_PREFIX = 'party_';
  static readonly INTERACT_GROUP_TYPES: Record<'comment' | 'like', readonly string[]> = {
    comment: ['post_comment', 'comment_reply', 'comment_mention'],
    like: ['post_like', 'comment_like', 'post_reward', 'comment_reward'],
  };

  static interactGroupOf(type: string): InteractGroup | null {
    if (type.startsWith(NotificationService.PARTY_TYPE_PREFIX)) return 'party';
    if ((NotificationService.INTERACT_GROUP_TYPES.comment as readonly string[]).includes(type)) return 'comment';
    if ((NotificationService.INTERACT_GROUP_TYPES.like as readonly string[]).includes(type)) return 'like';
    return null;
  }

  // M4-01 商家消息分类：按 type 映射到 category（不改 schema，查询时 in 过滤）
  // P9：互动类（评论/点赞/赞赏/攒局）从 system 拆出为独立 interact 分类，四卡互斥不重复计入未读
  private static CATEGORY_TYPE_MAP: Record<NotificationCategory, string[]> = {
    apply: [
      'job_apply',
      'job_accept',
      'job_complete',
      'job_reject',
      'job_review_from_merchant',
      'job_apply_reminder', // M4-02 报名处理提醒
      // P23-01 活动报名/审核/候补/资格类通知（「报名」分类）
      'activity_enroll_success',
      'activity_review_pass',
      'activity_review_reject',
      'activity_waitlisted',
      'activity_waitlist_promoted',
      'activity_rereview_rejected',
      'activity_revoked',
      'activity_pending_review',
    ],
    system: [
      'post_follow',
      'post_takedown',
      'media_takedown',
      'user_banned',
      'user_muted',
      'report_result',
      'ticket_reply',
      'community_approved', // P2-26 圈子审核通过
      'community_rejected', // P2-26 圈子审核拒绝
      'search_subscription', // 搜索关键词订阅命中新帖
      // P23-01 活动变更/取消/提醒/上线类通知（「系统」分类）
      'activity_info_changed',
      'activity_cancelled',
      'activity_reminder',
      'activity_published',
      'bottle_received', // P23-04 漂流瓶被收下
      'bottle_message', // P23-04 新瓶聊消息
      'bottle_match', // P23-04 匹配池被选择
      'bottle_unlock_request', // P24-03 掉马解冻请求
      'bottle_unlock_approved', // P24-03 掉马解冻同意
      'qiubo_received', // P24-03 收到秋波暗号
      'credential_approved', // P27 学生证件认证通过
      'credential_rejected', // P27 学生证件认证驳回
    ],
    // order 类：E4 支付成功通知 + P22-04 跑腿订单状态通知
    order: [
      'payment_paid',
      'errand_paid',
      'errand_taken',
      'errand_picked',
      'errand_delivered',
      'errand_completed',
      'errand_cancelled',
      'errand_close',
      'errand_runner_review',
      // P24-06 会员购买/到期提醒（订单分类）
      'member_purchased',
      'member_expiring',
      'member_expired',
      // P25 会员自动续费（订单分类）
      'member_renewed',
      'member_renew_failed',
      'member_auto_renew_on',
      'member_auto_renew_off',
    ],
    interact: [
      ...NotificationService.INTERACT_GROUP_TYPES.comment,
      ...NotificationService.INTERACT_GROUP_TYPES.like,
    ],
  };

  static readonly CATEGORIES = ['apply', 'system', 'order', 'interact'] as const;

  // 分类 -> Prisma where 片段（interact 额外匹配 party_ 前缀）
  private static categoryWhere(category: NotificationCategory): Prisma.NotificationWhereInput {
    if (category === 'interact') {
      return {
        OR: [
          { type: { in: NotificationService.CATEGORY_TYPE_MAP.interact } },
          { type: { startsWith: NotificationService.PARTY_TYPE_PREFIX } },
        ],
      };
    }
    const types = NotificationService.CATEGORY_TYPE_MAP[category];
    if (types && types.length > 0) {
      return { type: { in: types } };
    }
    // order 类暂无 type，返回空
    return { type: { in: ['__none__'] } };
  }

  // 列表（分页 + 未读数，M4-01 支持 category 筛选；P9 支持 interact）
  async list(
    userId: string,
    unreadOnly: boolean,
    page: number,
    pageSize: number,
    category?: NotificationCategory,
  ) {
    const where: Prisma.NotificationWhereInput = { userId, deletedAt: null };
    if (unreadOnly) where.read = false;
    if (category) {
      Object.assign(where, NotificationService.categoryWhere(category));
    }

    const [list, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, read: false, deletedAt: null } }),
    ]);
    const postTargetIds = list
      .filter((notification) => notification.targetType === 'post' && notification.targetId)
      .map((notification) => notification.targetId as string);
    const anonymousPosts = postTargetIds.length > 0
      ? await this.prisma.post.findMany({
          where: { id: { in: postTargetIds }, isAnonymous: true },
          select: { id: true },
        })
      : [];
    const anonymousPostIds = new Set(anonymousPosts.map((post) => post.id));
    const thumbMap = await this.deriveThumbMap(list);

    return {
      list: list.map((n) => this.toVo(n, anonymousPostIds, thumbMap)),
      total,
      unreadCount,
      page,
      pageSize,
    };
  }

  // P21-06 目标缩略图派生（零额外查询：仅在通知未快照 thumbUrl 时按 targetType 批量取首图）
  private async deriveThumbMap(
    list: Array<{ targetType: string | null; targetId: string | null; thumbUrl: string | null }>,
  ): Promise<Map<string, string>> {
    const postIds = new Set<string>();
    const anonPostIds = new Set<string>();
    const activityIds = new Set<string>();
    const partyIds = new Set<string>();
    for (const n of list) {
      if (n.thumbUrl || !n.targetId) continue;
      if (n.targetType === 'post') postIds.add(n.targetId);
      else if (n.targetType === 'anon_post' || n.targetType === 'anon-post') anonPostIds.add(n.targetId);
      else if (n.targetType === 'activity') activityIds.add(n.targetId);
      else if (n.targetType === 'party' || n.targetType === 'party_message') partyIds.add(n.targetId);
    }
    const map = new Map<string, string>();
    const tasks: Array<Promise<void>> = [];
    if (postIds.size > 0) {
      tasks.push(
        this.prisma.post
          .findMany({
            where: { id: { in: [...postIds] } },
            select: { id: true, images: true, videoCover: true },
          })
          .then((rows) => {
            for (const row of rows) {
              const thumb = row.images?.[0] ?? row.videoCover ?? null;
              if (thumb) map.set(row.id, thumb);
            }
          }),
      );
    }
    if (anonPostIds.size > 0) {
      tasks.push(
        this.prisma.anonymousPost
          .findMany({
            where: { id: { in: [...anonPostIds] } },
            select: { id: true, images: true, videoCover: true },
          })
          .then((rows) => {
            for (const row of rows) {
              const thumb = row.images?.[0] ?? row.videoCover ?? null;
              if (thumb) map.set(row.id, thumb);
            }
          }),
      );
    }
    if (activityIds.size > 0) {
      tasks.push(
        this.prisma.activity
          .findMany({
            where: { id: { in: [...activityIds] } },
            select: { id: true, coverImage: true },
          })
          .then((rows) => {
            for (const row of rows) {
              if (row.coverImage) map.set(row.id, row.coverImage);
            }
          }),
      );
    }
    if (partyIds.size > 0) {
      tasks.push(
        this.prisma.party
          .findMany({
            where: { id: { in: [...partyIds] } },
            select: { id: true, images: true },
          })
          .then((rows) => {
            for (const row of rows) {
              const thumb = row.images?.[0] ?? null;
              if (thumb) map.set(row.id, thumb);
            }
          }),
      );
    }
    await Promise.all(tasks);
    return map;
  }

  // M4-01 各分类未读数（供前端 tab 角标；P9 新增 interact）
  async unreadCountByCategory(userId: string) {
    const entries = await Promise.all(
      NotificationService.CATEGORIES.map(async (cat) => {
        const where: Prisma.NotificationWhereInput = {
          userId,
          read: false,
          deletedAt: null,
          ...NotificationService.categoryWhere(cat),
        };
        const count = await this.prisma.notification.count({ where });
        return [cat, count] as const;
      }),
    );
    return Object.fromEntries(entries) as Record<NotificationCategory, number>;
  }

  // P9 帖子动态列表：用户「马住」的帖子 + 追踪后新增评论数（复用 Favorite targetType=post_track，不新增表）
  // 返工（P0 越权）：仅返回可见公开帖（未删 + 已审核 + PUBLIC + 圈子可见性口径），total 为可见帖口径；
  // 返工（P1-2）：评论数改单次 findMany 后按每条追踪时间分桶计数，避免逐条 comment.count 的 N+1。
  async listTrackedPosts(userId: string, page: number, pageSize: number) {
    const allFavorites = await this.prisma.favorite.findMany({
      where: { userId, targetType: 'post_track' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, targetId: true, createdAt: true },
    });
    if (allFavorites.length === 0) return { list: [], total: 0, page, pageSize };
    const allPostIds = [...new Set(allFavorites.map((f) => f.targetId))];
    const posts = await this.prisma.post.findMany({
      where: {
        id: { in: allPostIds },
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
        AND: [this.publication.postVisibilityFilter('')],
      },
      select: { id: true, content: true, images: true, isAnonymous: true },
    });
    const postMap = new Map(posts.map((p) => [p.id, p]));
    const visibleFavorites = allFavorites.filter((f) => postMap.has(f.targetId));
    const total = visibleFavorites.length;
    const pageFavorites = visibleFavorites.slice((page - 1) * pageSize, page * pageSize);
    if (pageFavorites.length === 0) return { list: [], total, page, pageSize };

    const minTrackAt = new Date(Math.min(...pageFavorites.map((f) => f.createdAt.getTime())));
    const comments = await this.prisma.comment.findMany({
      where: {
        postId: { in: pageFavorites.map((f) => f.targetId) },
        deletedAt: null,
        createdAt: { gt: minTrackAt },
      },
      select: { postId: true, createdAt: true },
    });
    const favByPost = new Map(pageFavorites.map((f) => [f.targetId, f]));
    const buckets = new Map<string, { count: number; last: Date | null }>();
    for (const c of comments) {
      const fav = favByPost.get(c.postId);
      if (!fav || c.createdAt <= fav.createdAt) continue;
      const bucket = buckets.get(c.postId) ?? { count: 0, last: null };
      bucket.count += 1;
      if (!bucket.last || c.createdAt > bucket.last) bucket.last = c.createdAt;
      buckets.set(c.postId, bucket);
    }
    const list: TrackedPostVo[] = [];
    for (const f of pageFavorites) {
      const post = postMap.get(f.targetId);
      if (!post) continue;
      const bucket = buckets.get(f.targetId);
      const count = bucket?.count ?? 0;
      const last = bucket?.last ?? null;
      list.push({
        favoriteId: f.id,
        postId: post.id,
        content: post.content,
        image: post.images[0] ?? null,
        targetAnonymous: post.isAnonymous,
        commentCount: count,
        hasNew: count > 0,
        lastCommentAt: last ? last.toISOString() : null,
        trackedAt: f.createdAt.toISOString(),
      });
    }
    return { list, total, page, pageSize };
  }

  async markRead(id: string, userId: string) {
    const n = await this.prisma.notification.findFirst({ where: { id, userId, deletedAt: null } });
    if (!n) return null;
    if (!n.read) {
      await this.prisma.notification.update({ where: { id }, data: { read: true } });
    }
    return { id, read: true };
  }

  async markAllRead(userId: string, category?: NotificationCategory) {
    const where: Prisma.NotificationWhereInput = { userId, read: false, deletedAt: null };
    if (category) Object.assign(where, NotificationService.categoryWhere(category));
    const result = await this.prisma.notification.updateMany({
      where,
      data: { read: true },
    });
    return { updated: result.count };
  }

  // P26-W3 通知长按删除：仅删除本人通知（不存在/非本人统一 40001）
  async removeNotification(userId: string, id: string): Promise<{ deleted: boolean }> {
    const target = await this.prisma.notification.findFirst({
      where: { id, userId, deletedAt: null },
      select: { id: true },
    });
    if (!target) throw new BizException(40001, '通知不存在', HttpStatus.NOT_FOUND);
    await this.prisma.notification.delete({ where: { id: target.id } });
    return { deleted: true };
  }

  // P26-W3 通知长按举报：本人通知才可举报；原因落 ModerationRecord 供后台审核
  async reportNotification(userId: string, id: string, reason?: string): Promise<{ reported: boolean }> {
    const target = await this.prisma.notification.findFirst({
      where: { id, userId, deletedAt: null },
      select: { id: true },
    });
    if (!target) throw new BizException(40001, '通知不存在', HttpStatus.NOT_FOUND);
    const finalReason = reason?.trim() || '用户举报';
    if (this.moderation && reason?.trim()) {
      const reporter = await this.prisma.user.findUnique({ where: { id: userId }, select: { openid: true } });
      await this.moderation.checkText(finalReason, reporter?.openid);
    }
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'notification',
        targetId: target.id,
        reason: finalReason,
        reporterId: userId,
      },
    });
    return { reported: true };
  }

  private toVo(n: {
    id: string;
    type: string;
    title: string;
    content: string;
    targetType: string | null;
    targetId: string | null;
    extraId: string | null;
    actorNickname: string | null;
    actorAvatarUrl: string | null;
    actorAnonymous: boolean;
    thumbUrl: string | null;
    read: boolean;
    createdAt: Date;
  }, anonymousPostIds: ReadonlySet<string>, thumbMap: ReadonlyMap<string, string> = new Map()): NotificationVo {
    const senderAnonymous = !!n.actorAnonymous;
    return {
      id: n.id,
      type: n.type,
      title: n.title,
      content: n.content,
      targetType: n.targetType,
      targetId: n.targetId,
      extraId: n.extraId,
      targetAnonymous:
        n.targetType === 'anon_post'
        || n.targetType === 'anon-post'
        || (n.targetType === 'post' && !!n.targetId && anonymousPostIds.has(n.targetId)),
      read: n.read,
      createdAt: n.createdAt.toISOString(),
      // 匿名来源：头像恒为空，仅匿名昵称（历史行可能为 null，前端占位）
      avatarUrl: senderAnonymous ? null : n.actorAvatarUrl,
      nickname: n.actorNickname,
      thumbUrl: n.thumbUrl ?? (n.targetId ? (thumbMap.get(n.targetId) ?? null) : null),
      senderAnonymous,
      interactGroup: NotificationService.interactGroupOf(n.type),
    };
  }

  private async trySendSubscribeMessage(
    n: {
      userId: string;
      type: string;
      title: string;
      content: string;
      targetType: string | null;
      targetId: string | null;
      createdAt: Date;
    },
    activity?: SubscribeNotificationPayload['activity'],
    job?: SubscribeNotificationPayload['job'],
    search?: SubscribeNotificationPayload['search'],
  ): Promise<SubscribeSendOutcome> {
    const user = await this.prisma.user.findUnique({
      where: { id: n.userId },
      select: { openid: true },
    });
    if (!user?.openid) return { sent: false, errcode: null, errmsg: 'no_openid' };
    return this.wxSubscribe.sendForNotification({
      openid: user.openid,
      type: n.type,
      title: n.title,
      content: n.content,
      targetType: n.targetType,
      targetId: n.targetId,
      createdAt: n.createdAt,
      activity,
      job,
      search,
    });
  }
}
