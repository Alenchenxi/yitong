import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ContentVisibilityScope,
  MatchKind,
  MatchStatus,
  PointSource,
  PostStatus,
  PostVisibility,
  Prisma,
  PublicationScope,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { ImService } from '../chat/im.service';
import { ChatService } from '../chat/chat.service';
import { CommunityService, DEFAULT_COMMUNITY_ID } from '../community/community.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import { LocationService } from '../job/location.service';
import { SubscriptionNotifyService } from '../search/subscription-notify.service';
import { NotificationService, NotificationType } from '../notification/notification.service';
import type { CreateAnonPostDto } from './dto/create-anon-post.dto';
import type { CreateAnonCommentDto } from './dto/create-anon-comment.dto';
import type { UpdateAnonProfileDto } from './dto/update-anon-profile.dto';
import type {
  AnonCommentAdmireInfoVo,
  AnonCommentAdmireResultVo,
  AnonCommentAdmirerVo,
  AnonCommentVo,
  AnonPostAdmireInfoVo,
  AnonPostAdmireResultVo,
  AnonPostAdmirerVo,
} from './types';
import type { PointsService } from '../points/points.service';
import {
  ADMIRE_AMOUNT_MAX,
  ADMIRE_AMOUNT_MIN,
  ADMIRE_BIZ_TYPE,
  ADMIRE_INSUFFICIENT_MESSAGE,
} from '../points/points.constants';
import {
  QUESTIONNAIRE_BANK,
  QUIZ_RESULT_CONFIG,
  type QuestionnaireType,
} from './questionnaire-bank';

// 错误码 3xxxx 树洞段（API §3）：30001 匿名态失效 / 30002 匹配无可用对象 / 30005 图片与视频互斥（P2-83）
// P1-17 限时聊天有效期（毫秒）：默认 24 小时
const MATCH_TTL_MS = parseInt(process.env.TREEHOLE_MATCH_TTL_MS || `${24 * 60 * 60 * 1000}`, 10);
// P24 匿名帖赞赏名单读路径上限：最多 50 人；倒序多取 3 倍扫描量以容忍同一人多次赞赏
const ANON_ADMIRE_LIST_LIMIT = 50;
const ANON_ADMIRE_SCAN_FACTOR = 3;
const NICK_A = ['星河', '南门', '月光', '晚风', '深海', '森林', '云端', '陌路', '拾光', '孤岛'];
const NICK_B = ['边的猫', '第二棵树', '漫游者', '低语者', '失眠人', '观察者', '拾星人', '夜行人'];
function encodeAnonPostCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ t: createdAt.toISOString(), id }), 'utf8').toString('base64url');
}

function decodeAnonPostCursor(cursor: string): { createdAt: Date; id: string | null } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { t?: string; id?: string };
    if (parsed.t && parsed.id) {
      const createdAt = new Date(parsed.t);
      if (!Number.isNaN(createdAt.getTime())) return { createdAt, id: parsed.id };
    }
  } catch {
    // Backward compatibility for the legacy ISO timestamp cursor below.
  }
  const createdAt = new Date(cursor);
  return Number.isNaN(createdAt.getTime()) ? null : { createdAt, id: null };
}

// P0-12 匿名身份资料 VO（不含 userId/anonId，避免向前台泄露可追溯字段）
export interface AnonProfileVo {
  nickname: string;
  avatar: string | null;
  personalityTags: string[];
  interestTags: string[];
  moodState: string | null;
}

@Injectable()
export class TreeholeService {
  private readonly logger = new Logger(TreeholeService.name);
  // 内存匹配队列（MVP 单实例；生产用 Redis list）
  private readonly matchQueue: string[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly moderation: ModerationService,
    private readonly im: ImService,
    private readonly chat: ChatService,
    private readonly community: CommunityService,
    private readonly publicationPolicy: PublicationPolicyService,
    private readonly location: LocationService,
    private readonly subscriptionNotify: SubscriptionNotifyService,
    // P23-06 异步图片审核驳回通知作者（@Optional 兼容既有单测构造）
    @Optional() private readonly notification?: NotificationService,
    // P24 树洞匿名帖校园豆赞赏（PointsService 全局模块；@Optional 兼容既有单测构造）
    @Optional() private readonly points?: PointsService,
  ) {}

  // 换匿名 token：find/create AnonymousProfile（userId->anonId，后台可追溯），签 anonToken（含 anonId，不含 uid）
  async getAnonymousToken(uid: string) {
    const profile = await this.getOrCreateProfile(uid);
    const anonToken = await this.jwt.signAsync(
      { anonId: profile.anonId, type: 'anon' },
      { expiresIn: '7d' },
    );
    return { anonId: profile.anonId, anonToken, nickname: profile.nickname };
  }

  // P1-14 获取问卷题库（公开，无需鉴权）
  getQuestionnaire(type: string) {
    const t = type as QuestionnaireType;
    const bank = QUESTIONNAIRE_BANK[t];
    if (!bank) throw new BizException(30007, '问卷类型不存在');
    return bank;
  }

  // P1-14 提交问卷：算标签 -> 更新 profile 画像 + 存答题记录（anonId，0 uid）
  async submitQuestionnaire(
    uid: string,
    type: string,
    answers: { questionId: string; optionId: string }[],
  ) {
    const t = type as QuestionnaireType;
    const bank = QUESTIONNAIRE_BANK[t];
    if (!bank) throw new BizException(30007, '问卷类型不存在');
    if (!Array.isArray(answers) || answers.length === 0) {
      throw new BizException(30008, '答案不能为空');
    }

    // 累计标签权重
    const counter = new Map<string, number>();
    for (const a of answers) {
      const q = bank.questions.find((x) => x.id === a.questionId);
      if (!q) throw new BizException(30009, `题目不存在：${a.questionId}`);
      const opt = q.options.find((x) => x.id === a.optionId);
      if (!opt) throw new BizException(30009, `选项不存在：${a.optionId}`);
      for (const tag of opt.tags) {
        counter.set(tag, (counter.get(tag) ?? 0) + 1);
      }
    }

    // 按权重排序取 top N
    const cfg = QUIZ_RESULT_CONFIG[t];
    const sorted = [...counter.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const resultTags = sorted.slice(0, cfg.topN).map(([name]) => name);

    // 更新 profile 对应字段
    const profile = await this.getOrCreateProfile(uid);
    const updateData: Record<string, unknown> = {};
    if (cfg.field === 'moodState') {
      updateData.moodState = resultTags[0] ?? null;
    } else {
      // personality/interest：合并已有标签 + 新标签，去重，限 8 个
      const existing = (profile as unknown as Record<string, string[]>)[cfg.field] ?? [];
      const merged = [...new Set([...resultTags, ...existing])].slice(0, 8);
      updateData[cfg.field] = merged;
    }
    const updated = await this.prisma.anonymousProfile.update({
      where: { id: profile.id },
      data: updateData,
    });

    // 存答题记录（anonId，0 uid）
    await this.prisma.questionnaireAnswer.create({
      data: {
        anonId: profile.anonId,
        type: t,
        answers: answers,
        resultTags,
      },
    });

    return {
      type: t,
      resultTags,
      profile: this.toProfileVo(updated),
    };
  }

  // P0-12 匿名身份资料：find/create profile（用 access token/uid）
  private async getOrCreateProfile(uid: string) {
    let profile = await this.prisma.anonymousProfile.findUnique({ where: { userId: uid } });
    if (!profile) {
      profile = await this.prisma.anonymousProfile.create({
        data: {
          userId: uid,
          anonId: this.generateAnonId(),
          nickname: this.randomNickname(),
        },
      });
    } else if (this.isLegacyUnsafeAnonId(uid, profile.anonId)) {
      profile = await this.rotateUnsafeAnonId(profile.id, profile.anonId);
    }
    return profile;
  }

  async getProfile(uid: string): Promise<AnonProfileVo> {
    const profile = await this.getOrCreateProfile(uid);
    return this.toProfileVo(profile);
  }

  async updateProfile(uid: string, dto: UpdateAnonProfileDto): Promise<AnonProfileVo> {
    const profile = await this.getOrCreateProfile(uid);
    // P1-13：个性/兴趣/心情标签从 AnonTag 库校验（库为空时放行，兼容未 seed）
    if (dto.personalityTags !== undefined) {
      await this.assertTagsInLibrary('personality', dto.personalityTags);
    }
    if (dto.interestTags !== undefined) {
      await this.assertTagsInLibrary('interest', dto.interestTags);
    }
    if (dto.moodState !== undefined && dto.moodState) {
      await this.assertTagsInLibrary('mood', [dto.moodState]);
    }
    const updated = await this.prisma.anonymousProfile.update({
      where: { id: profile.id },
      data: {
        ...(dto.nickname !== undefined ? { nickname: dto.nickname } : {}),
        ...(dto.avatar !== undefined ? { avatar: dto.avatar } : {}),
        ...(dto.personalityTags !== undefined ? { personalityTags: dto.personalityTags } : {}),
        ...(dto.interestTags !== undefined ? { interestTags: dto.interestTags } : {}),
        ...(dto.moodState !== undefined ? { moodState: dto.moodState } : {}),
      },
    });
    return this.toProfileVo(updated);
  }

  // P1-13 标签库：返回按 category 分组的 active 标签（公开，前端 chips 选择用）
  async listTags() {
    const tags = await this.prisma.anonTag.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, category: true, name: true, sortOrder: true },
    });
    const grouped: Record<string, { id: string; name: string; sortOrder: number }[]> = {
      personality: [],
      interest: [],
      mood: [],
    };
    for (const t of tags) {
      const g = grouped[t.category];
      if (g) g.push({ id: t.id, name: t.name, sortOrder: t.sortOrder });
    }
    return grouped;
  }

  // P1-13 校验传入标签名都在库中且 active；库为空时放行（兼容未 seed / 老数据）
  private async assertTagsInLibrary(category: string, names: string[]) {
    if (names.length === 0) return;
    const active = await this.prisma.anonTag.findMany({
      where: { category, active: true, name: { in: names } },
      select: { name: true },
    });
    const activeNames = new Set(active.map((t) => t.name));
    // 库里该 category 没有任何标签 -> 放行（兼容未 seed）
    if (active.length === 0) {
      const anyInCat = await this.prisma.anonTag.count({ where: { category } });
      if (anyInCat === 0) return;
    }
    const invalid = names.filter((n) => !activeNames.has(n));
    if (invalid.length > 0) {
      throw new BizException(30003, `标签不在可选范围：${invalid.join('、')}`);
    }
  }

  private toProfileVo(p: {
    nickname: string;
    avatar: string | null;
    personalityTags: string[];
    interestTags: string[];
    moodState: string | null;
  }): AnonProfileVo {
    return {
      nickname: p.nickname,
      avatar: p.avatar,
      personalityTags: p.personalityTags,
      interestTags: p.interestTags,
      moodState: p.moodState,
    };
  }

  // 内容安全：msgSecCheck v2 必传 openid（缺失被微信以 40003 invalid openid 拒绝 → 生产 fail-closed 90003）。
  // 匿名链路经 AnonymousProfile.userId → User.openid 解析，仅服务端审核调用使用，不落树洞表/响应（匿名红线）。
  private async resolveAnonOpenid(anonId: string): Promise<string | undefined> {
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { userId: true },
    });
    if (!profile) return undefined;
    const user = await this.prisma.user.findUnique({
      where: { id: profile.userId },
      select: { openid: true },
    });
    return user?.openid;
  }

  async createPost(anonId: string, dto: CreateAnonPostDto) {
    // 真实用户映射只在服务端策略层使用，树洞响应始终只暴露 anonId。
    const communityId = await this.resolveInteractionCommunity(anonId);
    await this.publicationPolicy.assertAnonCommunityInteractionAllowed(
      anonId,
      communityId,
    );
    const publisherScope = await this.publicationPolicy.resolveForAnon(anonId);
    const ownerProfile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { userId: true },
    });
    if (!ownerProfile) {
      throw new BizException(30001, '匿名身份已失效', HttpStatus.UNAUTHORIZED);
    }
    const ownerOpenid = await this.resolveAnonOpenid(anonId);

    // P2-83 图片与视频互斥：服务端强校验（前端发布页同为互斥交互），有视频时忽略 images
    if (dto.videoUrl && (dto.images?.length ?? 0) > 0) {
      throw new BizException(30005, '图片与视频不能同时发布', HttpStatus.BAD_REQUEST);
    }
    const images = dto.videoUrl ? [] : dto.images ?? [];

    // CR-007 私密帖不进公开流：跳内容安全审核（对齐表白墙 createPost PRIVATE 豁免），仅作者可见
    const visibility = dto.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';
    // P23-06 异步图片审核：开启时图片提交 mediaCheckAsync，帖子落 PENDING（仅作者列表可见），
    // 回调全部通过后自动发布；匿名红线：openid 仅写入内部审核表 media_check_tasks，不写 AnonymousPost。
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    let pendingMediaTasks: Array<{ traceId: string; mediaUrl: string }> | null = null;
    if (visibility === 'PUBLIC') {
      await this.moderation.checkText(dto.content, ownerOpenid);
      if (dto.videoUrl) {
        this.moderation.checkVideoStub(dto.videoUrl);
      }
      const imageUrls = [...images, ...(dto.videoCover ? [dto.videoCover] : [])].filter((url) => !!url);
      if (asyncImageCheck && imageUrls.length > 0) {
        const submitted: Array<{ traceId: string; mediaUrl: string }> = [];
        let allSubmitted = true;
        for (const url of imageUrls) {
          const r = await this.moderation.submitMediaCheck({ mediaUrl: url, openid: ownerOpenid });
          if (r?.traceId) submitted.push({ traceId: r.traceId, mediaUrl: url });
          else allSubmitted = false;
        }
        if (allSubmitted && ownerOpenid) pendingMediaTasks = submitted;
      } else {
        for (const url of images) {
          await this.moderation.checkImage(url);
        }
        if (dto.videoCover) {
          await this.moderation.checkImage(dto.videoCover);
        }
      }
    }
    // P1-13：发帖 mood 从标签库校验
    if (dto.mood) {
      await this.assertTagsInLibrary('mood', [dto.mood]);
    }
    // CR-006 发布地：地址文本解析市/区（纯函数，解析失败均为 null 不阻断发帖）
    const locationCity = dto.locationAddress
      ? this.location.parseCityFromAddress(dto.locationAddress)
      : null;
    const locationDistrict = dto.locationAddress
      ? this.location.parseDistrictFromAddress(locationCity, dto.locationAddress)
      : null;
    const post = await this.prisma.$transaction(async (tx) => {
      await this.publicationPolicy.assertOwnerCanManageInTransaction(
        tx,
        ownerProfile.userId,
        publisherScope,
      );
      await this.publicationPolicy.assertCommunityInteractionAllowedInTransaction(
        tx,
        ownerProfile.userId,
        communityId,
      );
      const created = await tx.anonymousPost.create({
        data: {
          communityId,
          anonId,
          content: dto.content,
          images,
          videoUrl: dto.videoUrl ?? null,
          videoCover: dto.videoCover ?? null,
          mood: dto.mood ?? null,
          // CR-006 发布地：地址文本解析市/区（纯展示文本，不存坐标——匿名红线）；解析失败置 null 不阻断发帖
          locationCity: locationCity,
          locationDistrict: locationDistrict,
          status: pendingMediaTasks ? PostStatus.PENDING : PostStatus.APPROVED,
          visibility,
          // P24 开放评论：默认 true；false = 关闭评论（服务端拦截新评论）
          allowComment: dto.allowComment !== false,
          publisherScope,
          // 树洞内容在所有圈子共用一条记录，避免复制后点赞、评论和审核状态漂移。
          visibilityScope: ContentVisibilityScope.ALL_COMMUNITIES,
        },
        include: { _count: { select: { comments: true } } },
      });
      // 异步图片审核任务仅写内部审核表（openid 不进入 AnonymousPost）
      if (pendingMediaTasks && ownerOpenid) {
        for (const t of pendingMediaTasks) {
          await this.moderation.trackMediaCheckTask?.(
            {
              traceId: t.traceId,
              mediaUrl: t.mediaUrl,
              openid: ownerOpenid,
              bizType: 'anon_post',
              bizId: created.id,
              type: 'image',
            },
            tx,
          );
        }
      }
      return created;
    });
    // 搜索关键词订阅命中：仅公开匿名帖发布（或异步审核通过）后异步触发（私密/审核中跳过）；匿名红线：不传作者信息
    if (visibility === 'PUBLIC' && !pendingMediaTasks) {
      this.subscriptionNotify.schedule({
        id: post.id,
        communityId: post.communityId,
        content: post.content,
        anonymous: true,
      });
    }
    return this.toVo(post);
  }

  // P23-06 异步图片审核回调：全部图片 APPROVED -> 树洞帖 PENDING->APPROVED + 订阅通知（幂等）
  async onMediaCheckApproved(postId: string): Promise<boolean> {
    const post = await this.prisma.anonymousPost.findFirst({
      where: { id: postId, deletedAt: null },
      select: { id: true, communityId: true, content: true, visibility: true },
    });
    if (!post) return false;
    const changed = await this.prisma.anonymousPost.updateMany({
      where: { id: postId, status: PostStatus.PENDING, deletedAt: null },
      data: { status: PostStatus.APPROVED },
    });
    if (changed.count !== 1) return false;
    if (post.visibility === 'PUBLIC') {
      this.subscriptionNotify.schedule({
        id: post.id,
        communityId: post.communityId,
        content: post.content,
        anonymous: true,
      });
    }
    return true;
  }

  // P23-06 异步图片审核回调：任一图片 RISKY -> 树洞帖 PENDING->REJECTED + 留痕 + 通知作者（内部映射，不泄露身份）
  async onMediaCheckRejected(postId: string, reason = '图片审核未通过'): Promise<boolean> {
    const post = await this.prisma.anonymousPost.findFirst({
      where: { id: postId, deletedAt: null },
      select: { id: true, anonId: true, status: true },
    });
    if (!post) return false;
    const changed = await this.prisma.anonymousPost.updateMany({
      where: { id: postId, status: PostStatus.PENDING, deletedAt: null },
      data: { status: PostStatus.REJECTED },
    });
    if (changed.count !== 1) return false;
    if (this.prisma.moderationRecord) {
      await this.prisma.moderationRecord
        .create({
          data: { targetType: 'anon-post', targetId: postId, reason, status: 'REJECTED' },
        })
        .catch((e: unknown) =>
          this.logger.warn(`media check moderation record failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    // 通知作者：经 AnonymousProfile 内部映射 userId（仅服务端通知使用，不进 AnonymousPost / 响应）
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId: post.anonId },
      select: { userId: true },
    });
    if (profile && this.notification) {
      void this.notification
        .create({
          userId: profile.userId,
          type: NotificationType.POST_TAKEDOWN,
          title: '秘密校园 · 审核未通过',
          content: '你发布的树洞内容图片未通过内容审核，已不予展示，请修改后重新发布',
          targetType: 'anon-post',
          targetId: postId,
        })
        .catch((e: unknown) =>
          this.logger.warn(`notify media check reject failed: ${e instanceof Error ? e.message : String(e)}`),
        );
    }
    return true;
  }

  // CR-007 编辑树洞帖（仅作者；anonId 比对 + 平台帖仅平台管理员；编辑重走全部内容审核）
  async editPost(anonId: string, postId: string, dto: CreateAnonPostDto) {
    const post = await this.prisma.anonymousPost.findFirst({
      where: { id: postId, deletedAt: null },
      select: { id: true, anonId: true, publisherScope: true, communityId: true, status: true },
    });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (post.anonId !== anonId) throw new BizException(10003, '只有作者可编辑', HttpStatus.FORBIDDEN);
    if (post.status === PostStatus.PENDING) {
      throw new BizException(40001, '帖子审核中，请稍后再编辑', HttpStatus.CONFLICT);
    }
    const ownerProfile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { userId: true },
    });
    if (!ownerProfile) throw new BizException(30001, '匿名身份已失效', HttpStatus.UNAUTHORIZED);
    await this.publicationPolicy.assertOwnerCanManage(ownerProfile.userId, post.publisherScope);
    await this.publicationPolicy.assertAnonCommunityInteractionAllowed(anonId, post.communityId);

    // P2-83 图片与视频互斥（与 createPost 同口径），有视频时忽略 images
    if (dto.videoUrl && (dto.images?.length ?? 0) > 0) {
      throw new BizException(30005, '图片与视频不能同时发布', HttpStatus.BAD_REQUEST);
    }
    const images = dto.videoUrl ? [] : dto.images ?? [];
    // 编辑重走内容安全（含私密帖，对齐表白墙 editPost）
    const editorOpenid = await this.resolveAnonOpenid(anonId);
    await this.moderation.checkText(dto.content, editorOpenid);
    // P25-04：开关开启时编辑图片改走先发后审（更新后异步提交；openid 仅进内部审核表）
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (!asyncImageCheck) {
      for (const url of images) {
        await this.moderation.checkImage(url);
      }
      if (dto.videoCover) {
        await this.moderation.checkImage(dto.videoCover);
      }
    }
    if (dto.videoUrl) {
      this.moderation.checkVideoStub(dto.videoUrl);
    }
    if (dto.mood) {
      await this.assertTagsInLibrary('mood', [dto.mood]);
    }
    // CR-006 发布地：未传保持原值；传值重解析（纯文本不存坐标——匿名红线）
    let locationCity: string | null | undefined;
    let locationDistrict: string | null | undefined;
    if (dto.locationAddress !== undefined) {
      locationCity = dto.locationAddress ? this.location.parseCityFromAddress(dto.locationAddress) : null;
      locationDistrict = dto.locationAddress
        ? this.location.parseDistrictFromAddress(locationCity, dto.locationAddress)
        : null;
    }
    const updated = await this.prisma.anonymousPost.update({
      where: { id: postId },
      data: {
        content: dto.content,
        images,
        videoUrl: dto.videoUrl ?? null,
        videoCover: dto.videoCover ?? null,
        mood: dto.mood ?? null,
        ...(locationCity !== undefined ? { locationCity } : {}),
        ...(locationDistrict !== undefined ? { locationDistrict } : {}),
        // 编辑可改可见性（私密改公开 / 公开改私密）
        ...(dto.visibility ? { visibility: dto.visibility } : {}),
        // P24 开放评论：未传保持原值；传值更新
        ...(dto.allowComment !== undefined ? { allowComment: dto.allowComment } : {}),
        editedAt: new Date(),
        updatedAt: new Date(), // CR-008 编辑刷新更新时间（最新流排序键）
      },
      include: { _count: { select: { comments: true } } },
    });
    if (asyncImageCheck) {
      const editedImages = [...images, ...(dto.videoCover ? [dto.videoCover] : [])].filter(
        (url): url is string => !!url,
      );
      if (editedImages.length > 0) {
        void Promise.resolve(
          this.moderation.submitMediaChecksForBiz?.({
            bizType: 'anon_post_edit',
            bizId: postId,
            openid: editorOpenid,
            mediaUrls: editedImages,
            type: 'image',
          }),
        ).catch(() => undefined);
      }
    }
    return this.toVo(updated);
  }

  // CR-007 作者删除树洞帖（软删；平台删除走 admin 接口，语义=全圈子不可见）
  async deletePost(anonId: string, postId: string) {
    const post = await this.prisma.anonymousPost.findFirst({
      where: { id: postId, deletedAt: null },
      select: { id: true, anonId: true, publisherScope: true, communityId: true },
    });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (post.anonId !== anonId) throw new BizException(10003, '只有作者可删除', HttpStatus.FORBIDDEN);
    const ownerProfile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { userId: true },
    });
    if (!ownerProfile) throw new BizException(30001, '匿名身份已失效', HttpStatus.UNAUTHORIZED);
    await this.publicationPolicy.assertOwnerCanManage(ownerProfile.userId, post.publisherScope);
    await this.publicationPolicy.assertAnonCommunityInteractionAllowed(anonId, post.communityId);
    await this.prisma.anonymousPost.update({
      where: { id: postId },
      data: { deletedAt: new Date() },
    });
    return { deleted: true };
  }

  async listPosts(
    anonId: string,
    opts: { cursor?: string; limit?: number; sort?: 'latest' | 'recommend'; mood?: string; communityId?: string; keyword?: string } = {},
  ) {
    const limit = opts.limit ?? 20;
    // CR-007：公开流仅 PUBLIC 且未删除（私密帖仅作者在详情/我的树洞可见）
    const baseWhere: Prisma.AnonymousPostWhereInput = { status: PostStatus.APPROVED, visibility: 'PUBLIC', deletedAt: null };
    if (opts.mood) baseWhere.mood = opts.mood;
    if (opts.keyword?.trim()) baseWhere.content = { contains: opts.keyword.trim(), mode: 'insensitive' };
    // 读路径圈子兜底：缺省解析用户当前圈子，未加入兜底默认圈（不抛 80014）
    const communityId = await this.resolveListCommunity(anonId, opts.communityId);
    baseWhere.AND = [
      this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
    ];
    // P0-16 广场隔离：排除与当前用户互相屏蔽的对端帖子
    const blockedPeers = await this.getBlockedPeerSet(anonId);
    if (blockedPeers.size > 0) baseWhere.anonId = { notIn: [...blockedPeers] };

    const include = {
      likes: { where: { anonId }, select: { id: true }, take: 1 },
      _count: { select: { comments: true } },
    };
    const now = new Date();

    // P0-13 推荐：热度（点赞）+ 新鲜度，take limit 不分页；推广中（boostUntil>now）前置
    if (opts.sort === 'recommend') {
      const [boosted, normal] = await Promise.all([
        this.prisma.anonymousPost.findMany({
          where: { ...baseWhere, boostUntil: { gt: now } },
          orderBy: [{ likeCount: 'desc' }, { createdAt: 'desc' }],
          take: limit,
          include,
        }),
        this.prisma.anonymousPost.findMany({
          where: { ...baseWhere, OR: [{ boostUntil: null }, { boostUntil: { lte: now } }] },
          orderBy: [{ likeCount: 'desc' }, { createdAt: 'desc' }],
          take: limit,
          include,
        }),
      ]);
      const list = [...boosted, ...normal].slice(0, limit);
      return { list: list.map((p) => this.toVo(p)), nextCursor: null, hasMore: false };
    }

    // 最新：CR-008 按 (updatedAt DESC, id DESC) 复合游标（编辑过的帖子浮上来）；游标 JSON 字段名保持 t（装 updatedAt 值）。
    const cursor = opts.cursor ? decodeAnonPostCursor(opts.cursor) : null;
    const cursorFilter: Prisma.AnonymousPostWhereInput | null = cursor
      ? {
          OR: [
            { updatedAt: { lt: cursor.createdAt } },
            ...(cursor.id ? [{ updatedAt: cursor.createdAt, id: { lt: cursor.id } }] : []),
          ],
        }
      : null;
    const where: Prisma.AnonymousPostWhereInput = {
      AND: [
        baseWhere,
        { OR: [{ boostUntil: null }, { boostUntil: { lte: now } }] },
        ...(cursorFilter ? [cursorFilter] : []),
      ],
    };
    const [posts, boostedPosts] = await Promise.all([
      this.prisma.anonymousPost.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include,
      }),
      opts.cursor
        ? Promise.resolve([])
        : this.prisma.anonymousPost.findMany({
            where: { ...baseWhere, boostUntil: { gt: now } },
            orderBy: { updatedAt: 'desc' },
            take: limit,
            include,
          }),
    ]);
    const hasMore = posts.length > limit;
    const slice = hasMore ? posts.slice(0, limit) : posts;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last ? encodeAnonPostCursor(last.updatedAt, last.id) : null;
    const list = opts.cursor ? slice : [...boostedPosts, ...slice];
    return { list: list.map((p) => this.toVo(p)), nextCursor, hasMore };
  }

  /** 列表圈子缺省解析：anonId -> userId -> 当前圈子，未加入/无画像兜底默认圈（读路径不抛 80014） */
  private async resolveListCommunity(anonId: string, requested?: string): Promise<string> {
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { userId: true },
    });
    if (!profile) return DEFAULT_COMMUNITY_ID;
    return this.community.resolveFeedCommunityId(profile.userId, requested);
  }

  /** 写路径圈子解析：匿名身份只在服务端映射真实用户，不进入任何响应。 */
  private async resolveInteractionCommunity(anonId: string): Promise<string> {
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { userId: true },
    });
    if (!profile) {
      throw new BizException(30001, '匿名身份已失效', HttpStatus.UNAUTHORIZED);
    }
    return this.community.getActiveCommunityId(profile.userId);
  }

  // 我的匿名帖：按 userId -> anonId 查（用 access token，非 anon）
  async listMyAnonPosts(uid: string) {
    const profile = await this.prisma.anonymousProfile.findUnique({ where: { userId: uid } });
    if (!profile) return { list: [] };
    const posts = await this.prisma.anonymousPost.findMany({
      where: { anonId: profile.anonId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { _count: { select: { comments: true } } },
    });
    return { list: posts.map((p) => this.toVo(p)) };
  }

  async getPost(anonId: string, id: string) {
    const communityId = await this.resolveListCommunity(anonId);
    const post = await this.prisma.anonymousPost.findFirst({
      where: {
        id,
        status: PostStatus.APPROVED,
        deletedAt: null,
        AND: [
          this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
          // CR-007 私密帖仅作者可见（anonId 比对，不触碰真实 uid）
          { OR: [{ visibility: 'PUBLIC' }, { anonId }] },
        ],
      },
      include: {
        likes: { where: { anonId }, select: { id: true }, take: 1 },
        _count: { select: { comments: true } },
      },
    });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    // P0-16 广场隔离：互相屏蔽则详情不可见
    if (await this.isBlockedEither(anonId, post.anonId)) {
      throw new BizException(30005, '内容不可见', HttpStatus.FORBIDDEN);
    }
    // 圈子：浏览量埋点（ContentView 去重；红线：viewer 用 anonId，绝不存真实 uid）
    this.community.recordContentView('anon_post', id, anonId).catch(() => undefined);
    return this.toVo(post);
  }

  // P1-34 匿名作者主页：仅返回匿名画像与当前圈子动态数，严禁透出 userId。
  async getAuthor(anonId: string, targetAnonId: string) {
    const [profile, communityId] = await Promise.all([
      this.getVisibleAnonProfile(anonId, targetAnonId),
      this.resolveListCommunity(anonId),
    ]);
    const [postCount, following, followerCount, followingCount] = await Promise.all([
      this.prisma.anonymousPost.count({
        where: {
          anonId: targetAnonId,
          status: PostStatus.APPROVED,
          visibility: 'PUBLIC',
          deletedAt: null,
          AND: [
            this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
          ],
        },
      }),
      anonId === targetAnonId
        ? Promise.resolve(null)
        : this.prisma.anonFollow.findUnique({
            where: {
              followerAnonId_followeeAnonId: {
                followerAnonId: anonId,
                followeeAnonId: targetAnonId,
              },
            },
            select: { id: true },
          }),
      this.prisma.anonFollow.count({ where: { followeeAnonId: targetAnonId } }),
      this.prisma.anonFollow.count({ where: { followerAnonId: targetAnonId } }),
    ]);
    return {
      anonId: targetAnonId,
      nickname: profile.nickname,
      avatar: profile.avatar,
      personalityTags: profile.personalityTags,
      interestTags: profile.interestTags,
      moodState: profile.moodState,
      postCount,
      isSelf: anonId === targetAnonId,
      following: !!following,
      followerCount,
      followingCount,
    };
  }

  // P2-55 匿名关注只使用 anonId，关注前复用屏蔽与资料可见性校验。
  async toggleAnonFollow(anonId: string, targetAnonId: string) {
    if (!targetAnonId || anonId === targetAnonId) {
      throw new BizException(30004, '不能关注自己', HttpStatus.BAD_REQUEST);
    }
    await this.getVisibleAnonProfile(anonId, targetAnonId);
    const existing = await this.prisma.anonFollow.findUnique({
      where: {
        followerAnonId_followeeAnonId: {
          followerAnonId: anonId,
          followeeAnonId: targetAnonId,
        },
      },
      select: { id: true },
    });
    if (existing) {
      await this.prisma.anonFollow.delete({ where: { id: existing.id } });
    } else {
      await this.prisma.anonFollow.create({
        data: { followerAnonId: anonId, followeeAnonId: targetAnonId },
      });
    }
    return {
      following: !existing,
      followerCount: await this.prisma.anonFollow.count({
        where: { followeeAnonId: targetAnonId },
      }),
    };
  }

  // P2-56 我的树洞关注：仅返回匿名公开资料，并排除任一方向已屏蔽的关系。
  async listAnonFollowing(anonId: string, page: number, pageSize: number) {
    const blocks = await this.prisma.anonBlock.findMany({
      where: {
        OR: [
          { blockerAnonId: anonId },
          { blockedAnonId: anonId },
        ],
      },
      select: { blockerAnonId: true, blockedAnonId: true },
    });
    const blockedAnonIds = Array.from(new Set(blocks.map((block) => (
      block.blockerAnonId === anonId ? block.blockedAnonId : block.blockerAnonId
    ))));
    const where: Prisma.AnonFollowWhereInput = {
      followerAnonId: anonId,
      ...(blockedAnonIds.length > 0
        ? { followeeAnonId: { notIn: blockedAnonIds } }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.anonFollow.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          followeeAnonId: true,
          createdAt: true,
          followee: {
            select: {
              nickname: true,
              avatar: true,
            },
          },
        },
      }),
      this.prisma.anonFollow.count({ where }),
    ]);
    return {
      list: items.map((item) => ({
        anonId: item.followeeAnonId,
        nickname: item.followee.nickname,
        avatar: item.followee.avatar,
        followedAt: item.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  // P1-34 匿名作者动态：只展示当前圈子内已审核通过的帖子。
  async listAuthorPosts(anonId: string, targetAnonId: string, cursor?: string, limit = 20) {
    await this.getVisibleAnonProfile(anonId, targetAnonId);
    const communityId = await this.resolveListCommunity(anonId);
    const decodedCursor = cursor ? decodeAnonPostCursor(cursor) : null;
    const where: Prisma.AnonymousPostWhereInput = {
      anonId: targetAnonId,
      status: PostStatus.APPROVED,
      visibility: 'PUBLIC',
      deletedAt: null,
      AND: [
        this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
        ...(decodedCursor
          ? [{
              OR: [
                { updatedAt: { lt: decodedCursor.createdAt } },
                ...(decodedCursor.id
                  ? [{ updatedAt: decodedCursor.createdAt, id: { lt: decodedCursor.id } }]
                  : []),
              ],
            }]
          : []),
      ],
    };
    const posts = await this.prisma.anonymousPost.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], // CR-008 作者动态按更新时间
      take: limit + 1,
      include: {
        likes: { where: { anonId }, select: { id: true }, take: 1 },
        _count: { select: { comments: true } },
      },
    });
    const hasMore = posts.length > limit;
    const list = hasMore ? posts.slice(0, limit) : posts;
    const last = list[list.length - 1];
    return {
      list: list.map((post) => this.toVo(post)),
      nextCursor: hasMore && last ? encodeAnonPostCursor(last.updatedAt, last.id) : null,
      hasMore,
    };
  }

  // P1-34 从作者主页发起直聊（P0-27 二次返工：入口收敛到握手协议，行为变更）。
  // 原实现直接 upsert DIRECT 匹配（可立即互发），会绕过握手/冷却——现统一走 chat.initiateDirectChat：
  // - 已有 ACTIVE 匹配（此前握手成功/随机匹配）→ status='chat' 照旧复用，可直接进入会话
  // - 无匹配：
  //   · intent='apply'（默认，作者页「私聊」按钮）→ 落 APPLY 申请，status='pending'（对方回复即同意；
  //     重复申请幂等不重投，duplicated=true）
  //   · intent='view'（会话列表打开会话/查看历史）→ 只查 ACTIVE 匹配，不投 APPLY、不改握手状态
  // - 对端此前也向我申请过（仅 apply）→ status='passed' 互相同意，可直接进入会话
  // - 双向屏蔽 30005 按握手协议抛错（前端展示服务端文案）
  async directChat(anonId: string, targetAnonId: string, intent: 'view' | 'apply' = 'apply') {
    if (!targetAnonId) {
      throw new BizException(30004, '匿名用户无效', HttpStatus.BAD_REQUEST);
    }
    if (anonId === targetAnonId) {
      throw new BizException(30004, '不能和自己聊天', HttpStatus.BAD_REQUEST);
    }
    await this.getVisibleAnonProfile(anonId, targetAnonId);
    const init = await this.chat.initiateDirectChat(anonId, targetAnonId, intent);
    const [imCredential, peerTags] = await Promise.all([
      this.im.getImCredential(anonId),
      this.getDisplayTags(targetAnonId),
    ]);
    return {
      // P0-27：'chat'=可直聊（matchId 必有）；'pending'=已申请待对端回复（matchId null，不跳转）；
      // 'passed'=本次触发互同意（matchId 必有，可直聊）；'none'=view 意图且无 ACTIVE 匹配（仅打开历史）
      status: init.status,
      duplicated: init.duplicated,
      matchId: init.matchId,
      peerAnonId: targetAnonId,
      imCredential,
      waiting: false,
      matchKind: MatchKind.DIRECT,
      matchScore: 0,
      matchedTags: [],
      peerTags,
      expireAt: null,
    };
  }

  // 1v1 随机匹配：内存队列撮合 -> ChatMatch + IM 凭证（anonId 作 loginUserId）
  async match(anonId: string) {
    this.removeFromMatchQueue(anonId);
    const active = await this.findActiveMatch(anonId);
    if (active) {
      // P1-17 过期匹配自动关闭，继续走队列
      if (await this.expireIfStale(anonId, active)) {
        // 过期已 CLOSE，落入下方队列逻辑
      } else {
        const peerAnonId = active.anonIdA === anonId ? active.anonIdB : active.anonIdA;
        // P0-16 匹配隔离：屏蔽后残留的活跃匹配不返回，关闭并继续走队列
        if (await this.isBlockedEither(anonId, peerAnonId)) {
          await this.prisma.chatMatch.update({ where: { id: active.id }, data: { status: MatchStatus.CLOSED } });
        } else {
          const imCredential = await this.im.getImCredential(anonId);
          // P1-15 返回已有匹配度 + 命中标签 + peer 展示标签；P1-17 带 expireAt
          const peerTags = await this.getDisplayTags(peerAnonId);
          return {
            matchId: active.id,
            peerAnonId,
            imCredential,
            waiting: false,
            matchKind: MatchKind.RANDOM,
            matchScore: active.matchScore ?? 0,
            matchedTags: active.matchedTags,
            peerTags,
            expireAt: active.expireAt ? active.expireAt.toISOString() : null,
          };
        }
      }
    }
    // P1-15 规则匹配：遍历队列所有候选，按标签重合度选最优
    const myTags = await this.getDisplayTags(anonId);
    let bestPeer: string | null = null;
    let bestScore = -1;
    let bestMatched: string[] = [];
    const skipped: string[] = [];
    while (this.matchQueue.length > 0) {
      const peer = this.matchQueue.shift()!;
      if (peer === anonId) continue;
      this.removeFromMatchQueue(peer);
      const peerActive = await this.findActiveMatch(peer);
      if (peerActive) continue;
      // P0-16 匹配隔离：互相屏蔽不撮合
      if (await this.isBlockedEither(anonId, peer)) continue;
      // P1-15 算重合度
      const peerTags = await this.getDisplayTags(peer);
      const { score, matched } = this.computeMatchScore(myTags, peerTags);
      if (score > bestScore) {
        // 之前的最优如果存在，放回队列尾部供后续匹配
        if (bestPeer !== null) this.matchQueue.push(bestPeer);
        bestPeer = peer;
        bestScore = score;
        bestMatched = matched;
      } else {
        // 不是最优，放回队列尾部
        this.matchQueue.push(peer);
      }
      skipped.push(peer);
    }
    if (bestPeer !== null) {
      const expireAt = new Date(Date.now() + MATCH_TTL_MS);
      const m = await this.prisma.chatMatch.create({
        data: {
          anonIdA: bestPeer,
          anonIdB: anonId,
          kind: MatchKind.RANDOM,
          status: MatchStatus.ACTIVE,
          matchScore: bestScore,
          matchedTags: bestMatched,
          expireAt,
        },
      });
      const imCredential = await this.im.getImCredential(anonId);
      const peerTags = await this.getDisplayTags(bestPeer);
      return {
        matchId: m.id,
        peerAnonId: bestPeer,
        imCredential,
        waiting: false,
        matchKind: MatchKind.RANDOM,
        matchScore: bestScore,
        matchedTags: bestMatched,
        peerTags,
        expireAt: expireAt.toISOString(),
      };
    }
    // 无可用对象，自己入队等待
    this.matchQueue.push(anonId);
    return { waiting: true };
  }

  // P1-15 取匿名画像展示标签（interestTags + personalityTags 合并，不含 uid）
  private async getDisplayTags(anonId: string): Promise<string[]> {
    const p = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { interestTags: true, personalityTags: true },
    });
    if (!p) return [];
    return [...new Set([...p.interestTags, ...p.personalityTags])];
  }

  // P1-15 规则匹配度：Jaccard 相似度（交集/并集 * 100）；并集为空时 0
  private computeMatchScore(tagsA: string[], tagsB: string[]): { score: number; matched: string[] } {
    const setA = new Set(tagsA);
    const setB = new Set(tagsB);
    const matched = [...setA].filter((t) => setB.has(t));
    const unionSize = new Set([...tagsA, ...tagsB]).size;
    const score = unionSize === 0 ? 0 : Math.round((matched.length / unionSize) * 100);
    return { score, matched };
  }

  // P1-16 匹配历史：当前用户的 ChatMatch 列表（含 peer 展示信息），按时间倒序分页
  async listMatches(anonId: string, page: number, pageSize: number) {
    const [matches, total] = await Promise.all([
      this.prisma.chatMatch.findMany({
        where: { OR: [{ anonIdA: anonId }, { anonIdB: anonId }] },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.chatMatch.count({ where: { OR: [{ anonIdA: anonId }, { anonIdB: anonId }] } }),
    ]);
    // 批量取 peer 的展示信息（nickname/avatar/tags）
    const peerIds = [...new Set(matches.map((m) => (m.anonIdA === anonId ? m.anonIdB : m.anonIdA)))];
    const peers = await this.prisma.anonymousProfile.findMany({
      where: { anonId: { in: peerIds } },
      select: { anonId: true, nickname: true, avatar: true, interestTags: true, personalityTags: true },
    });
    const peerMap = new Map(peers.map((p) => [p.anonId, p]));
    const list = matches.map((m) => {
      const peerAnonId = m.anonIdA === anonId ? m.anonIdB : m.anonIdA;
      const peer = peerMap.get(peerAnonId);
      return {
        id: m.id,
        kind: m.kind,
        peerAnonId,
        peerNickname: peer?.nickname ?? '匿名用户',
        peerAvatar: peer?.avatar ?? null,
        peerTags: peer ? [...new Set([...peer.interestTags, ...peer.personalityTags])] : [],
        matchScore: m.matchScore ?? 0,
        matchedTags: m.matchedTags,
        status: m.status,
        expireAt: m.expireAt ? m.expireAt.toISOString() : null,
        createdAt: m.createdAt.toISOString(),
      };
    });
    return { list, total, page, pageSize };
  }

  // P1-16 从匹配历史恢复指定活跃会话；不进入匹配队列，也不创建新匹配
  async resumeMatch(anonId: string, matchId: string) {
    const match = await this.prisma.chatMatch.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        anonIdA: true,
        anonIdB: true,
        status: true,
        matchScore: true,
        matchedTags: true,
        expireAt: true,
        kind: true,
      },
    });
    if (!match) throw new BizException(30010, '匹配不存在', HttpStatus.NOT_FOUND);
    if (match.anonIdA !== anonId && match.anonIdB !== anonId) {
      throw new BizException(10003, '无权访问此匹配', HttpStatus.FORBIDDEN);
    }
    if (match.status !== MatchStatus.ACTIVE) {
      throw new BizException(30010, '匹配已结束', HttpStatus.GONE);
    }
    if (match.expireAt && match.expireAt.getTime() <= Date.now()) {
      await this.prisma.chatMatch.update({
        where: { id: match.id },
        data: { status: MatchStatus.CLOSED },
      });
      throw new BizException(30010, '匹配已结束', HttpStatus.GONE);
    }

    const peerAnonId = match.anonIdA === anonId ? match.anonIdB : match.anonIdA;
    if (await this.isBlockedEither(anonId, peerAnonId)) {
      await this.prisma.chatMatch.update({
        where: { id: match.id },
        data: { status: MatchStatus.CLOSED },
      });
      throw new BizException(30005, '你已屏蔽对方或被对方屏蔽', HttpStatus.FORBIDDEN);
    }

    const [imCredential, peerTags] = await Promise.all([
      this.im.getImCredential(anonId),
      this.getDisplayTags(peerAnonId),
    ]);
    return {
      matchId: match.id,
      peerAnonId,
      imCredential,
      waiting: false,
      matchKind: match.kind,
      matchScore: match.matchScore ?? 0,
      matchedTags: match.matchedTags,
      peerTags,
      expireAt: match.expireAt ? match.expireAt.toISOString() : null,
    };
  }

  // P1-17 定时关闭过期活跃匹配（cron 调用；惰性关闭在 expireIfStale）
  async closeExpiredMatches() {
    const result = await this.prisma.chatMatch.updateMany({
      where: { status: MatchStatus.ACTIVE, expireAt: { lt: new Date() } },
      data: { status: MatchStatus.CLOSED },
    });
    return { closed: result.count };
  }

  // P1-16 跳过/不喜欢：关闭指定匹配（校验归属）+ 重新匹配返回新对象
  async skipMatch(anonId: string, matchId: string) {
    const m = await this.prisma.chatMatch.findUnique({ where: { id: matchId } });
    if (!m) throw new BizException(30010, '匹配不存在');
    if (m.anonIdA !== anonId && m.anonIdB !== anonId) {
      throw new BizException(10003, '无权操作此匹配');
    }
    if (m.kind !== MatchKind.RANDOM) {
      throw new BizException(30010, '直接聊天不支持跳过', HttpStatus.BAD_REQUEST);
    }
    // 关闭当前匹配
    if (m.status === MatchStatus.ACTIVE) {
      await this.prisma.chatMatch.update({ where: { id: matchId }, data: { status: MatchStatus.CLOSED } });
    }
    // 重新匹配（match 内部会先 removeFromMatchQueue + findActiveMatch，当前已关闭故走队列）
    return this.match(anonId);
  }

  // 派对房：返回房间号 + IM 凭证（客户端 ws join roomId 群聊）
  async joinParty(anonId: string) {
    const imCredential = await this.im.getImCredential(anonId);
    return { roomId: 'treehole-party-main', imCredential };
  }

  async sendMessage(anonId: string, peerAnonId: string, content: string, type?: string, duration?: number) {
    if (!peerAnonId || !content.trim()) {
      throw new BizException(30004, '消息内容无效', HttpStatus.BAD_REQUEST);
    }
    // P0-16 聊天隔离：互相屏蔽不可发消息（精确提示，覆盖 HTTP 主路径）
    if (await this.isBlockedEither(anonId, peerAnonId)) {
      throw new BizException(30005, '你已屏蔽对方或被对方屏蔽', HttpStatus.FORBIDDEN);
    }
    return this.chat.sendMessage(anonId, peerAnonId, content, type, duration);
  }

  async listMessages(anonId: string, peerAnonId: string, cursor?: string, limit = 50) {
    if (!peerAnonId) throw new BizException(30004, '消息对象无效', HttpStatus.BAD_REQUEST);
    return this.chat.listMessages(anonId, peerAnonId, cursor, limit);
  }

  // ===== P8 私聊会话列表 / 聊天设置 =====
  async listAnonChatSessions(anonId: string) {
    return this.chat.listAnonSessions(anonId);
  }

  async clearAnonChatSessions(anonId: string) {
    return this.chat.clearAnonSessions(anonId);
  }

  // P24-06 私聊列表左滑删除单个会话（仅删自己的会话行，不删消息/对端）
  async deleteAnonChatSession(anonId: string, peerAnonId: string) {
    return this.chat.deleteAnonSession(anonId, peerAnonId);
  }

  async getChatAcceptMode(anonId: string) {
    return this.chat.getAcceptMode(anonId);
  }

  async setChatAcceptMode(anonId: string, mode: unknown) {
    return this.chat.setAcceptMode(anonId, mode);
  }

  // ===== P2-11 群聊消息 =====

  // 发群消息：校验成员 + 禁言 + 内容审核（chat.service 内部）
  async sendGroupMessage(anonId: string, groupId: string, content: string, type = 'text') {
    if (!content.trim()) throw new BizException(30004, '消息内容无效', HttpStatus.BAD_REQUEST);
    const group = await this.prisma.anonGroup.findUnique({ where: { id: groupId } });
    if (!group || group.status === 'DISBANDED') throw new BizException(30010, '群聊不存在');
    const member = await this.getMember(groupId, anonId);
    if (!member) throw new BizException(10003, '未加入该群', HttpStatus.FORBIDDEN);
    // P2-10 禁言拦截
    if (member.mutedUntil && member.mutedUntil.getTime() > Date.now()) {
      throw new BizException(30011, '你已被禁言', HttpStatus.FORBIDDEN);
    }
    return this.chat.sendGroupMessage(anonId, groupId, content, type);
  }

  // 群消息历史
  async listGroupMessages(anonId: string, groupId: string, cursor?: string, limit = 50) {
    const group = await this.prisma.anonGroup.findUnique({ where: { id: groupId } });
    if (!group || group.status === 'DISBANDED') throw new BizException(30010, '群聊不存在');
    // 私密群非成员不可看历史
    if (group.isPrivate) {
      const member = await this.getMember(groupId, anonId);
      if (!member) throw new BizException(30007, '私密群聊，需申请加入', HttpStatus.FORBIDDEN);
    }
    return this.chat.listGroupMessages(groupId, cursor, limit);
  }

  // 撤回群消息
  async revokeGroupMessage(anonId: string, groupId: string, messageId: string) {
    const m = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!m || m.groupId !== groupId) throw new BizException(30010, '消息不存在');
    return this.chat.revokeMessage(anonId, messageId);
  }

  // 撤回 1v1 匿名聊天消息：chatId 实际是 matchId（路径占位）
  // 校验顺序：先校验消息是否存在+是 1v1（30010），再校验消息双方都属于该 match（防 chatId 错配，30010），
  // 然后委托 chat.revokeMessage 校验 fromId === operatorId（撤他人返 10003，自己返成功）。
  async revokeAnonChatMessage(anonId: string, chatId: string, messageId: string) {
    const m = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!m || m.groupId) throw new BizException(30010, '消息不存在或非 1v1 消息', HttpStatus.NOT_FOUND);
    const match = await this.prisma.chatMatch.findUnique({ where: { id: chatId } });
    if (!match) throw new BizException(30010, '匹配不存在', HttpStatus.NOT_FOUND);
    const memberIds = [match.anonIdA, match.anonIdB];
    if (!m.toId || !memberIds.includes(m.fromId) || !memberIds.includes(m.toId)) {
      throw new BizException(30010, '消息不属于该匹配', HttpStatus.NOT_FOUND);
    }
    return this.chat.revokeMessage(anonId, messageId);
  }

  // 进入 1v1 聊天时调，清零对方会话未读（前端 fire-and-forget）
  // P0-27 起同时落已读回执（对端会话 peerReadAt + WS 'read-update' 推送），复用 chat.markRead
  async readAnonChat(anonId: string, peerAnonId: string): Promise<void> {
    await this.chat.markRead(anonId, peerAnonId);
  }

  // ===== P2-12 加入申请 =====

  // 申请加入私密群
  async applyJoinGroup(anonId: string, groupId: string, message?: string) {
    const group = await this.prisma.anonGroup.findUnique({ where: { id: groupId } });
    if (!group || group.status === 'DISBANDED') throw new BizException(30010, '群聊不存在');
    if (!group.isPrivate) throw new BizException(30004, '公开群直接加入，无需申请', HttpStatus.BAD_REQUEST);
    if (group.memberCount >= group.maxMembers) throw new BizException(30008, '群聊已满员', HttpStatus.CONFLICT);
    const existingMember = await this.getMember(groupId, anonId);
    if (existingMember) throw new BizException(30009, '已加入该群', HttpStatus.CONFLICT);
    if (message) await this.moderation.checkText(message, await this.resolveAnonOpenid(anonId));
    try {
      return await this.prisma.anonGroupJoinRequest.create({
        data: { groupId, anonId, message: message ?? null },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BizException(30004, '已有待处理申请', HttpStatus.CONFLICT);
      }
      throw e;
    }
  }

  // PENDING 申请列表（OWNER/ADMIN）
  async listJoinRequests(operatorAnonId: string, groupId: string) {
    await this.assertCanManage(groupId, operatorAnonId, 'role');
    const reqs = await this.prisma.anonGroupJoinRequest.findMany({
      where: { groupId, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
    });
    // 批量取申请人昵称
    const anonIds = [...new Set(reqs.map((r) => r.anonId))];
    const profiles = anonIds.length
      ? await this.prisma.anonymousProfile.findMany({
          where: { anonId: { in: anonIds } },
          select: { anonId: true, nickname: true },
        })
      : [];
    const profileMap = new Map(profiles.map((p) => [p.anonId, p]));
    return reqs.map((r) => ({
      id: r.id,
      groupId: r.groupId,
      anonId: r.anonId,
      nickname: profileMap.get(r.anonId)?.nickname ?? '匿名',
      message: r.message,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  // 审批（approve=加入并设置角色 MEMBER；reject=驳回）
  async reviewJoinRequest(operatorAnonId: string, groupId: string, requestId: string, action: 'approve' | 'reject') {
    await this.assertCanManage(groupId, operatorAnonId, 'role');
    const req = await this.prisma.anonGroupJoinRequest.findUnique({ where: { id: requestId } });
    if (!req || req.groupId !== groupId) throw new BizException(30010, '申请不存在');
    if (req.status !== 'PENDING') throw new BizException(30004, '申请已处理', HttpStatus.CONFLICT);
    if (action === 'approve') {
      const group = await this.prisma.anonGroup.findUnique({ where: { id: groupId } });
      if (group && group.memberCount >= group.maxMembers) {
        throw new BizException(30008, '群聊已满员', HttpStatus.CONFLICT);
      }
      await this.prisma.$transaction([
        this.prisma.anonGroupJoinRequest.update({
          where: { id: requestId },
          data: { status: 'APPROVED', reviewedBy: operatorAnonId },
        }),
        this.prisma.anonGroupMember.upsert({
          where: { groupId_anonId: { groupId, anonId: req.anonId } },
          update: { role: 'MEMBER' },
          create: { groupId, anonId: req.anonId, role: 'MEMBER' },
        }),
        this.prisma.anonGroup.update({ where: { id: groupId }, data: { memberCount: { increment: 1 } } }),
      ]);
      await this.emitGroupSystem(groupId, 'member_joined', req.anonId);
    } else {
      await this.prisma.anonGroupJoinRequest.update({
        where: { id: requestId },
        data: { status: 'REJECTED', reviewedBy: operatorAnonId },
      });
    }
    return { id: requestId, action };
  }

  // ===== P2-13 群举报 =====
  async reportGroup(anonId: string, groupId: string, reason?: string) {
    const group = await this.prisma.anonGroup.findUnique({ where: { id: groupId } });
    if (!group || group.status === 'DISBANDED') throw new BizException(30010, '群聊不存在');
    if (reason) await this.moderation.checkText(reason, await this.resolveAnonOpenid(anonId));
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'anon-group',
        targetId: groupId,
        reason: reason ?? '用户举报群聊',
        reporterId: anonId,
        targetPublisherScope: PublicationScope.PLATFORM,
      },
    });
    return { reported: true };
  }

  // ===== P2-94 帖子举报（举报人=anonId，匿名红线：记录不含真实 uid） =====
  async reportPost(anonId: string, postId: string, reason?: string) {
    const post = await this.prisma.anonymousPost.findFirst({
      where: { id: postId, status: PostStatus.APPROVED, deletedAt: null },
      select: { id: true, publisherScope: true, communityId: true },
    });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (reason) await this.moderation.checkText(reason, await this.resolveAnonOpenid(anonId));
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'anon-post',
        targetId: post.id,
        reason: reason ?? '用户举报秘密校园帖',
        reporterId: anonId,
        targetPublisherScope: post.publisherScope,
        targetCommunityId: post.communityId,
      },
    });
    return { reported: true };
  }

  // P13 私聊消息举报（targetType=anon-chat，targetId=对方 anonId；匿名红线：不落真实 uid）
  async reportChat(anonId: string, peerAnonId: string, reason?: string) {
    if (!peerAnonId || peerAnonId === anonId) {
      throw new BizException(30004, '举报对象无效', HttpStatus.BAD_REQUEST);
    }
    const peer = await this.prisma.anonymousProfile.findUnique({
      where: { anonId: peerAnonId },
      select: { anonId: true },
    });
    if (!peer) throw new BizException(30004, '举报对象不存在', HttpStatus.NOT_FOUND);
    if (reason) await this.moderation.checkText(reason, await this.resolveAnonOpenid(anonId));
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'anon-chat',
        targetId: peerAnonId,
        reason: reason ?? '用户举报私聊',
        reporterId: anonId,
        targetPublisherScope: PublicationScope.PLATFORM,
      },
    });
    return { reported: true };
  }

  // P0-16 屏蔽：A 屏蔽 B（按 anonId，幂等），并关闭两人活跃匹配（互相隔离·三处全隔离）
  async block(anonId: string, blockedAnonId: string) {
    if (!blockedAnonId || blockedAnonId === anonId) {
      throw new BizException(30004, '屏蔽对象无效', HttpStatus.BAD_REQUEST);
    }
    await this.prisma.anonBlock.upsert({
      where: { blockerAnonId_blockedAnonId: { blockerAnonId: anonId, blockedAnonId } },
      update: {},
      create: { blockerAnonId: anonId, blockedAnonId },
    });
    // 关闭两人已有活跃匹配（双向），屏蔽后不可再聊
    await this.prisma.chatMatch.updateMany({
      where: {
        status: MatchStatus.ACTIVE,
        OR: [
          { anonIdA: anonId, anonIdB: blockedAnonId },
          { anonIdA: blockedAnonId, anonIdB: anonId },
        ],
      },
      data: { status: MatchStatus.CLOSED },
    });
    return { blocked: true };
  }

  // P0-16 取消屏蔽（单向删 blocker=anonId 的记录；不存在忽略）
  async unblock(anonId: string, blockedAnonId: string) {
    if (!blockedAnonId) throw new BizException(30004, '屏蔽对象无效', HttpStatus.BAD_REQUEST);
    try {
      await this.prisma.anonBlock.delete({
        where: { blockerAnonId_blockedAnonId: { blockerAnonId: anonId, blockedAnonId } },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
    }
    return { blocked: false };
  }

  // P0-16 我的屏蔽列表（仅 blocker=anonId，被屏蔽对端）
  async listBlocks(anonId: string) {
    const blocks = await this.prisma.anonBlock.findMany({
      where: { blockerAnonId: anonId },
      orderBy: { createdAt: 'desc' },
      select: { blockedAnonId: true, createdAt: true },
    });
    return {
      list: blocks.map((b) => ({ blockedAnonId: b.blockedAnonId, createdAt: b.createdAt.toISOString() })),
    };
  }

  // P0-16 双向屏蔽判断（A 屏蔽 B 或 B 屏蔽 A）-> 互相隔离
  private async isBlockedEither(a: string, b: string): Promise<boolean> {
    if (!a || !b || a === b) return false;
    const row = await this.prisma.anonBlock.findFirst({
      where: {
        OR: [
          { blockerAnonId: a, blockedAnonId: b },
          { blockerAnonId: b, blockedAnonId: a },
        ],
      },
      select: { id: true },
    });
    return !!row;
  }

  // P0-16 当前 anonId 的双向屏蔽对端集合（广场列表排除用，A 屏蔽 B 或 B 屏蔽 A 都排除 B）
  // CR-001: 改 public 供 SquareService 复用（广场 union 列表延续屏蔽隔离）
  async getBlockedPeerSet(anonId: string): Promise<Set<string>> {
    const rows = await this.prisma.anonBlock.findMany({
      where: { OR: [{ blockerAnonId: anonId }, { blockedAnonId: anonId }] },
      select: { blockerAnonId: true, blockedAnonId: true },
    });
    const set = new Set<string>();
    for (const r of rows) {
      if (r.blockerAnonId !== anonId) set.add(r.blockerAnonId);
      if (r.blockedAnonId !== anonId) set.add(r.blockedAnonId);
    }
    return set;
  }

  // 匿名点赞 toggle（去重/取消）
  async toggleAnonPostLike(anonId: string, postId: string) {
    const communityId = await this.resolveInteractionCommunity(anonId);
    const post = await this.prisma.anonymousPost.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        AND: [
          this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
          { OR: [{ visibility: 'PUBLIC' }, { anonId }] },
        ],
      },
    });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    await this.publicationPolicy.assertAnonCommunityInteractionAllowed(
      anonId,
      communityId,
    );
    const existing = await this.prisma.anonPostLike.findUnique({
      where: { postId_anonId: { postId, anonId } },
    });
    if (existing) {
      try {
        await this.prisma.$transaction([
          this.prisma.anonPostLike.delete({ where: { id: existing.id } }),
          this.prisma.anonymousPost.update({ where: { id: postId }, data: { likeCount: { decrement: 1 } } }),
        ]);
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
      }
      const after = await this.prisma.anonymousPost.findUnique({ where: { id: postId }, select: { likeCount: true } });
      const liked = await this.prisma.anonPostLike.findUnique({
        where: { postId_anonId: { postId, anonId } },
        select: { id: true },
      });
      return { liked: !!liked, likeCount: Math.max(0, after?.likeCount ?? post.likeCount - 1) };
    }
    try {
      await this.prisma.$transaction([
        this.prisma.anonPostLike.create({ data: { postId, anonId } }),
        this.prisma.anonymousPost.update({ where: { id: postId }, data: { likeCount: { increment: 1 } } }),
      ]);
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    const after = await this.prisma.anonymousPost.findUnique({ where: { id: postId }, select: { likeCount: true } });
    const liked = await this.prisma.anonPostLike.findUnique({
      where: { postId_anonId: { postId, anonId } },
      select: { id: true },
    });
    return { liked: !!liked, likeCount: after?.likeCount ?? post.likeCount + 1 };
  }

  // ===== P24 树洞匿名帖校园豆赞赏（匿名红线：记录仅 anonId，不落真实 uid/openid）=====

  /**
   * 获取匿名帖赞赏信息：人数（按 anonId 去重）/ 累计校园豆 / 当前匿名用户是否已赞 / 最近赞赏名单（匿名昵称+头像）。
   * 读路径与详情同口径可见性 + 屏蔽隔离；不校验赞赏者封禁（对齐 P7 赞赏墙读路径）。
   */
  async getAnonPostAdmireInfo(anonId: string, postId: string): Promise<AnonPostAdmireInfoVo> {
    const { post } = await this.loadAdmirableAnonPost(anonId, postId, false);
    const where = { postId: post.id };
    const [groups, sum, rows, mine] = await Promise.all([
      this.prisma.anonPostReward.groupBy({ by: ['payerAnonId'], where }),
      this.prisma.anonPostReward.aggregate({ where, _sum: { amount: true } }),
      this.prisma.anonPostReward.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: ANON_ADMIRE_LIST_LIMIT * ANON_ADMIRE_SCAN_FACTOR,
        select: { payerAnonId: true, amount: true, createdAt: true },
      }),
      this.prisma.anonPostReward.findFirst({
        where: { ...where, payerAnonId: anonId },
        select: { id: true },
      }),
    ]);
    const count = groups.length;
    const total = sum._sum.amount ?? 0;
    const order: string[] = [];
    const amountByPayer = new Map<string, number>();
    const latestAtByPayer = new Map<string, Date>();
    for (const row of rows) {
      if (!latestAtByPayer.has(row.payerAnonId)) {
        if (order.length >= ANON_ADMIRE_LIST_LIMIT) continue;
        order.push(row.payerAnonId);
        latestAtByPayer.set(row.payerAnonId, row.createdAt);
      }
      amountByPayer.set(row.payerAnonId, (amountByPayer.get(row.payerAnonId) ?? 0) + row.amount);
    }
    const profiles = order.length
      ? await this.prisma.anonymousProfile.findMany({
          where: { anonId: { in: order } },
          select: { anonId: true, nickname: true, avatar: true },
        })
      : [];
    const profileMap = new Map(profiles.map((p) => [p.anonId, p]));
    const list: AnonPostAdmirerVo[] = order.map((payerAnonId) => {
      const profile = profileMap.get(payerAnonId);
      return {
        nickname: profile?.nickname ?? '匿名同学',
        avatar: profile?.avatar ?? null,
        amount: amountByPayer.get(payerAnonId) ?? 0,
        isMe: payerAnonId === anonId,
        createdAt: (latestAtByPayer.get(payerAnonId) ?? new Date()).toISOString(),
      };
    });
    return { postId: post.id, count, total, admired: !!mine, list };
  }

  /**
   * 匿名帖校园豆赞赏：服务端按匿名身份解析真实用户做余额扣减/入账（复用 points.transfer），
   * 响应与赞赏记录（anon_post_rewards）只含匿名信息；幂等键 user+post+requestId；禁自赏；余额不足 81001。
   */
  async admireAnonPost(
    anonId: string,
    postId: string,
    amount: number,
    requestId?: string,
  ): Promise<AnonPostAdmireResultVo> {
    if (
      !Number.isInteger(amount)
      || amount < ADMIRE_AMOUNT_MIN
      || amount > ADMIRE_AMOUNT_MAX
    ) {
      throw new BizException(81005, '校园豆变动数量无效', HttpStatus.BAD_REQUEST);
    }
    const { post, communityId } = await this.loadAdmirableAnonPost(anonId, postId, true);
    await this.publicationPolicy.assertAnonCommunityInteractionAllowed(anonId, communityId);
    const [payerProfile, ownerProfile] = await Promise.all([
      this.prisma.anonymousProfile.findUnique({
        where: { anonId },
        select: { userId: true, nickname: true },
      }),
      this.prisma.anonymousProfile.findUnique({
        where: { anonId: post.anonId },
        select: { userId: true },
      }),
    ]);
    if (!payerProfile) {
      throw new BizException(30001, '匿名态失效，请重新获取', HttpStatus.UNAUTHORIZED);
    }
    if (!ownerProfile) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    // 禁自赏：匿名身份或真实账号任一命中即拒绝（不向响应泄露真实 uid）
    if (anonId === post.anonId || payerProfile.userId === ownerProfile.userId) {
      throw new BizException(81006, '不能给自己赞赏', HttpStatus.BAD_REQUEST);
    }
    const owner = await this.prisma.user.findUnique({
      where: { id: ownerProfile.userId },
      select: { deletedAt: true },
    });
    if (!owner || owner.deletedAt) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (!this.points) {
      throw new BizException(90003, '积分服务暂不可用', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const rid =
      requestId?.trim() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const idempotencyKey = `admire_anon:${payerProfile.userId}:${post.id}:${rid}`;
    let res;
    try {
      res = await this.points.transfer({
        fromUid: payerProfile.userId,
        toUid: ownerProfile.userId,
        amount,
        sourceOut: PointSource.ADMIRE,
        sourceIn: PointSource.ADMIRE_INCOME,
        idempotencyKey,
        bizType: ADMIRE_BIZ_TYPE.ANON_POST,
        bizId: post.id,
        remark: '秘密校园匿名帖校园豆赞赏',
      });
    } catch (e) {
      if (e instanceof BizException && e.bizCode === 81001) {
        throw new BizException(81001, ADMIRE_INSUFFICIENT_MESSAGE, e.getStatus());
      }
      throw e;
    }
    const paidAmount = res.already ? res.amount : amount;
    // 匿名赞赏留痕：仅写 anonId，0 真实 uid/openid；重复 requestId 唯一键冲突幂等忽略
    try {
      await this.prisma.anonPostReward.create({
        data: { postId: post.id, payerAnonId: anonId, amount: paidAmount, requestId: rid },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    const [stats, balance] = await Promise.all([
      this.getAnonPostAdmireStats(post.id, anonId),
      res.already ? this.points.getBalance(payerProfile.userId) : Promise.resolve(res.fromBalance),
    ]);
    // 通知作者：匿名来源（仅匿名昵称快照，头像/真实 uid 不落通知，不泄露赞赏者身份）
    if (!res.already && this.notification) {
      void this.notification
        .createFromActor({
          actorUid: payerProfile.userId,
          targetUid: ownerProfile.userId,
          type: NotificationType.POST_REWARD,
          title: '秘密校园 · 新赞赏',
          content: (a) => `${a} 赞赏了你的匿名帖（${paidAmount} 校园豆）`,
          targetType: 'anon-post',
          targetId: post.id,
          actorAnonymous: true,
          actorNickname: payerProfile.nickname || '匿名同学',
        })
        .catch(() => undefined);
    }
    return {
      postId: post.id,
      amount: paidAmount,
      total: stats.total,
      count: stats.count,
      admired: true,
      balance,
      already: res.already,
    };
  }

  private async getAnonPostAdmireStats(
    postId: string,
    anonId: string,
  ): Promise<{ count: number; total: number; admired: boolean }> {
    const where = { postId };
    const [groups, sum, mine] = await Promise.all([
      this.prisma.anonPostReward.groupBy({ by: ['payerAnonId'], where }),
      this.prisma.anonPostReward.aggregate({ where, _sum: { amount: true } }),
      this.prisma.anonPostReward.findFirst({
        where: { postId, payerAnonId: anonId },
        select: { id: true },
      }),
    ]);
    return { count: groups.length, total: sum._sum.amount ?? 0, admired: !!mine };
  }

  private async loadAdmirableAnonPost(
    anonId: string,
    postId: string,
    interaction: boolean,
  ): Promise<{ post: { id: string; anonId: string; communityId: string }; communityId: string }> {
    const communityId = interaction
      ? await this.resolveInteractionCommunity(anonId)
      : await this.resolveListCommunity(anonId);
    const post = await this.prisma.anonymousPost.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        AND: [
          this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
          { OR: [{ visibility: 'PUBLIC' }, { anonId }] },
        ],
      },
      select: { id: true, anonId: true, communityId: true },
    });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (await this.isBlockedEither(anonId, post.anonId)) {
      throw new BizException(30005, '内容不可见', HttpStatus.FORBIDDEN);
    }
    return { post, communityId };
  }

  // ===== P26 树洞匿名评论校园豆赞赏（匿名红线：记录仅 anonId，不落真实 uid/openid）=====

  /**
   * 获取匿名评论赞赏信息：人数（按 anonId 去重）/ 累计校园豆 / 当前匿名用户是否已赞 / 最近赞赏名单（匿名昵称+头像）。
   * 读路径与评论列表同口径可见性 + 屏蔽隔离；不校验赞赏者封禁（对齐帖赞赏读路径）。
   */
  async getAnonCommentAdmireInfo(
    anonId: string,
    commentId: string,
  ): Promise<AnonCommentAdmireInfoVo> {
    const { comment } = await this.loadAdmirableAnonComment(anonId, commentId, false);
    const where = { commentId: comment.id };
    const [groups, sum, rows, mine] = await Promise.all([
      this.prisma.anonCommentReward.groupBy({ by: ['payerAnonId'], where }),
      this.prisma.anonCommentReward.aggregate({ where, _sum: { amount: true } }),
      this.prisma.anonCommentReward.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: ANON_ADMIRE_LIST_LIMIT * ANON_ADMIRE_SCAN_FACTOR,
        select: { payerAnonId: true, amount: true, createdAt: true },
      }),
      this.prisma.anonCommentReward.findFirst({
        where: { ...where, payerAnonId: anonId },
        select: { id: true },
      }),
    ]);
    const count = groups.length;
    const total = sum._sum.amount ?? 0;
    const order: string[] = [];
    const amountByPayer = new Map<string, number>();
    const latestAtByPayer = new Map<string, Date>();
    for (const row of rows) {
      if (!latestAtByPayer.has(row.payerAnonId)) {
        if (order.length >= ANON_ADMIRE_LIST_LIMIT) continue;
        order.push(row.payerAnonId);
        latestAtByPayer.set(row.payerAnonId, row.createdAt);
      }
      amountByPayer.set(row.payerAnonId, (amountByPayer.get(row.payerAnonId) ?? 0) + row.amount);
    }
    const profiles = order.length
      ? await this.prisma.anonymousProfile.findMany({
          where: { anonId: { in: order } },
          select: { anonId: true, nickname: true, avatar: true },
        })
      : [];
    const profileMap = new Map(profiles.map((p) => [p.anonId, p]));
    const list: AnonCommentAdmirerVo[] = order.map((payerAnonId) => {
      const profile = profileMap.get(payerAnonId);
      return {
        nickname: profile?.nickname ?? '匿名同学',
        avatar: profile?.avatar ?? null,
        amount: amountByPayer.get(payerAnonId) ?? 0,
        isMe: payerAnonId === anonId,
        createdAt: (latestAtByPayer.get(payerAnonId) ?? new Date()).toISOString(),
      };
    });
    return { commentId: comment.id, count, total, admired: !!mine, list };
  }

  /**
   * 匿名评论校园豆赞赏：服务端按匿名身份解析真实用户做余额扣减/入账（复用 points.transfer），
   * 响应与赞赏记录（anon_comment_rewards）只含匿名信息；幂等键 user+comment+requestId；禁自赏；余额不足 81001。
   */
  async admireAnonComment(
    anonId: string,
    commentId: string,
    amount: number,
    requestId?: string,
  ): Promise<AnonCommentAdmireResultVo> {
    if (
      !Number.isInteger(amount)
      || amount < ADMIRE_AMOUNT_MIN
      || amount > ADMIRE_AMOUNT_MAX
    ) {
      throw new BizException(81005, '校园豆变动数量无效', HttpStatus.BAD_REQUEST);
    }
    const { comment, communityId } = await this.loadAdmirableAnonComment(anonId, commentId, true);
    await this.publicationPolicy.assertAnonCommunityInteractionAllowed(anonId, communityId);
    const [payerProfile, ownerProfile] = await Promise.all([
      this.prisma.anonymousProfile.findUnique({
        where: { anonId },
        select: { userId: true, nickname: true },
      }),
      this.prisma.anonymousProfile.findUnique({
        where: { anonId: comment.anonId },
        select: { userId: true },
      }),
    ]);
    if (!payerProfile) {
      throw new BizException(30001, '匿名态失效，请重新获取', HttpStatus.UNAUTHORIZED);
    }
    if (!ownerProfile) throw new BizException(30010, '评论不存在', HttpStatus.NOT_FOUND);
    // 禁自赏：匿名身份或真实账号任一命中即拒绝（不向响应泄露真实 uid）
    if (anonId === comment.anonId || payerProfile.userId === ownerProfile.userId) {
      throw new BizException(81006, '不能给自己赞赏', HttpStatus.BAD_REQUEST);
    }
    const owner = await this.prisma.user.findUnique({
      where: { id: ownerProfile.userId },
      select: { deletedAt: true },
    });
    if (!owner || owner.deletedAt) throw new BizException(30010, '评论不存在', HttpStatus.NOT_FOUND);
    if (!this.points) {
      throw new BizException(90003, '积分服务暂不可用', HttpStatus.SERVICE_UNAVAILABLE);
    }
    const rid =
      requestId?.trim() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const idempotencyKey = `admire_anon_comment:${payerProfile.userId}:${comment.id}:${rid}`;
    let res;
    try {
      res = await this.points.transfer({
        fromUid: payerProfile.userId,
        toUid: ownerProfile.userId,
        amount,
        sourceOut: PointSource.ADMIRE,
        sourceIn: PointSource.ADMIRE_INCOME,
        idempotencyKey,
        bizType: ADMIRE_BIZ_TYPE.ANON_COMMENT,
        bizId: comment.id,
        remark: '秘密校园匿名评论校园豆赞赏',
      });
    } catch (e) {
      if (e instanceof BizException && e.bizCode === 81001) {
        throw new BizException(81001, ADMIRE_INSUFFICIENT_MESSAGE, e.getStatus());
      }
      throw e;
    }
    const paidAmount = res.already ? res.amount : amount;
    // 匿名赞赏留痕：仅写 anonId，0 真实 uid/openid；重复 requestId 唯一键冲突幂等忽略
    try {
      await this.prisma.anonCommentReward.create({
        data: { commentId: comment.id, payerAnonId: anonId, amount: paidAmount, requestId: rid },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    const [stats, balance] = await Promise.all([
      this.getAnonCommentAdmireStats(comment.id, anonId),
      res.already ? this.points.getBalance(payerProfile.userId) : Promise.resolve(res.fromBalance),
    ]);
    // 通知评论作者：匿名来源（仅匿名昵称快照，头像/真实 uid 不落通知，不泄露赞赏者身份）
    if (!res.already && this.notification) {
      void this.notification
        .createFromActor({
          actorUid: payerProfile.userId,
          targetUid: ownerProfile.userId,
          type: NotificationType.COMMENT_REWARD,
          title: '秘密校园 · 新赞赏',
          content: (a) => `${a} 赞赏了你的匿名评论（${paidAmount} 校园豆）`,
          targetType: 'anon-post',
          targetId: comment.postId,
          extraId: comment.id,
          actorAnonymous: true,
          actorNickname: payerProfile.nickname || '匿名同学',
        })
        .catch(() => undefined);
    }
    return {
      commentId: comment.id,
      amount: paidAmount,
      total: stats.total,
      count: stats.count,
      admired: true,
      balance,
      already: res.already,
    };
  }

  private async getAnonCommentAdmireStats(
    commentId: string,
    anonId: string,
  ): Promise<{ count: number; total: number; admired: boolean }> {
    const where = { commentId };
    const [groups, sum, mine] = await Promise.all([
      this.prisma.anonCommentReward.groupBy({ by: ['payerAnonId'], where }),
      this.prisma.anonCommentReward.aggregate({ where, _sum: { amount: true } }),
      this.prisma.anonCommentReward.findFirst({
        where: { commentId, payerAnonId: anonId },
        select: { id: true },
      }),
    ]);
    return { count: groups.length, total: sum._sum.amount ?? 0, admired: !!mine };
  }

  private async getAnonCommentAdmireStatsMap(
    commentIds: string[],
    anonId: string,
  ): Promise<Map<string, { count: number; total: number; admired: boolean }>> {
    const map = new Map<string, { count: number; total: number; admired: boolean }>();
    if (commentIds.length === 0) return map;
    const rows = await this.prisma.anonCommentReward.findMany({
      where: { commentId: { in: commentIds } },
      select: { commentId: true, payerAnonId: true, amount: true },
    });
    const payersByComment = new Map<string, Set<string>>();
    const totalByComment = new Map<string, number>();
    const admiredByComment = new Set<string>();
    for (const row of rows) {
      const set = payersByComment.get(row.commentId) ?? new Set<string>();
      set.add(row.payerAnonId);
      payersByComment.set(row.commentId, set);
      totalByComment.set(row.commentId, (totalByComment.get(row.commentId) ?? 0) + row.amount);
      if (row.payerAnonId === anonId) admiredByComment.add(row.commentId);
    }
    for (const id of commentIds) {
      map.set(id, {
        count: payersByComment.get(id)?.size ?? 0,
        total: totalByComment.get(id) ?? 0,
        admired: admiredByComment.has(id),
      });
    }
    return map;
  }

  private async loadAdmirableAnonComment(
    anonId: string,
    commentId: string,
    interaction: boolean,
  ): Promise<{
    comment: { id: string; anonId: string; postId: string };
    communityId: string;
  }> {
    const communityId = interaction
      ? await this.resolveInteractionCommunity(anonId)
      : await this.resolveListCommunity(anonId);
    const comment = await this.prisma.anonComment.findFirst({
      where: {
        id: commentId,
        deletedAt: null,
        post: {
          status: PostStatus.APPROVED,
          deletedAt: null,
          AND: [
            this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
            { OR: [{ visibility: 'PUBLIC' }, { anonId }] },
          ],
        },
      },
      select: { id: true, anonId: true, postId: true },
    });
    if (!comment) throw new BizException(30010, '评论不存在', HttpStatus.NOT_FOUND);
    if (await this.isBlockedEither(anonId, comment.anonId)) {
      throw new BizException(30005, '内容不可见', HttpStatus.FORBIDDEN);
    }
    return { comment, communityId };
  }

  // ===== 树洞匿名评论（P24-10：二级回复 / 图片 / 排序 / 软删 / 举报）=====

  // 创建评论：验帖 + 屏蔽 + 内容安全（命中抛 90002），写 anonId（0 真实 uid）
  // 兼容旧签名 content:string；新签名 dto 支持 content/images/parentId/replyToId
  async createComment(
    anonId: string,
    postId: string,
    input: CreateAnonCommentDto | string,
  ): Promise<AnonCommentVo> {
    const dto: CreateAnonCommentDto = typeof input === 'string' ? { content: input } : input ?? {};
    const content = (dto.content ?? '').trim();
    const images = (dto.images ?? []).map((url) => url.trim()).filter((url) => !!url);
    if (!content && images.length === 0) {
      throw new BizException(30004, '评论内容不能为空', HttpStatus.BAD_REQUEST);
    }
    const communityId = await this.resolveInteractionCommunity(anonId);
    const post = await this.prisma.anonymousPost.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        AND: [
          this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
          { OR: [{ visibility: 'PUBLIC' }, { anonId }] },
        ],
      },
      select: { id: true, anonId: true, allowComment: true },
    });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    // P24 开放评论：作者关闭评论后拒绝所有新评论/回复（含作者本人；存量帖默认 true）
    if (post.allowComment === false) {
      throw new BizException(30004, '作者已关闭评论', HttpStatus.FORBIDDEN);
    }
    await this.publicationPolicy.assertAnonCommunityInteractionAllowed(
      anonId,
      communityId,
    );
    // P0-16 互相屏蔽：不可评论
    if (await this.isBlockedEither(anonId, post.anonId)) {
      throw new BizException(30005, '内容不可见', HttpStatus.FORBIDDEN);
    }
    // P24-10 回复校验：parentId 指向同帖未删顶层评论；replyToId 指向同楼未删评论/回复
    let parentId: string | null = null;
    let replyToAnonId: string | null = null;
    if (dto.replyToId && !dto.parentId) {
      throw new BizException(30004, '回复缺少所属评论', HttpStatus.BAD_REQUEST);
    }
    if (dto.parentId) {
      const parent = await this.prisma.anonComment.findFirst({
        where: { id: dto.parentId, postId, parentId: null, deletedAt: null },
        select: { id: true, anonId: true },
      });
      if (!parent) throw new BizException(30010, '评论不存在', HttpStatus.NOT_FOUND);
      parentId = parent.id;
      if (dto.replyToId && dto.replyToId !== parent.id) {
        const target = await this.prisma.anonComment.findFirst({
          where: {
            id: dto.replyToId,
            postId,
            deletedAt: null,
            OR: [{ id: parent.id }, { parentId: parent.id }],
          },
          select: { anonId: true },
        });
        if (!target) throw new BizException(30010, '被回复的评论不存在', HttpStatus.NOT_FOUND);
        replyToAnonId = target.anonId;
      } else {
        replyToAnonId = parent.anonId;
      }
    }
    const ownerOpenid = await this.resolveAnonOpenid(anonId);
    if (content) {
      await this.moderation.checkText(content, ownerOpenid);
    }
    // P25-04：开关开启时评论图片改走先发后审（评论落库后异步提交；openid 仅进内部审核表）
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (!asyncImageCheck) {
      for (const url of images) {
        await this.moderation.checkImage(url);
      }
    }
    const comment = await this.prisma.anonComment.create({
      data: { postId, anonId, content, images, parentId, replyToAnonId },
    });
    if (asyncImageCheck && images.length > 0) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'anon_comment',
          bizId: comment.id,
          openid: ownerOpenid,
          mediaUrls: images,
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    const nicknameMap = replyToAnonId
      ? await this.resolveAnonNicknames([replyToAnonId])
      : new Map<string, string>();
    return this.toCommentVo(comment, post.anonId, [], 0, nicknameMap);
  }

  // 评论列表：按顶层评论聚合（回复预览最多 3 条 + replyCount）；page 分页；sort 三态 hot/time_asc/time_desc（latest 兼容=time_desc）
  async listComments(
    anonId: string,
    postId: string,
    page: number,
    pageSize: number,
    sort: 'hot' | 'latest' | 'time_asc' | 'time_desc' = 'latest',
  ) {
    const post = await this.loadCommentablePost(anonId, postId);
    const orderBy: Prisma.AnonCommentOrderByWithRelationInput[] =
      sort === 'hot'
        ? [{ likeCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
        : sort === 'time_asc'
          ? [{ createdAt: 'asc' }, { id: 'asc' }]
          : [{ createdAt: 'desc' }, { id: 'desc' }];
    const [parents, total] = await Promise.all([
      this.prisma.anonComment.findMany({
        where: { postId, parentId: null },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { likes: { where: { anonId }, select: { id: true }, take: 1 } },
      }),
      this.prisma.anonComment.count({ where: { postId, parentId: null } }),
    ]);
    const parentIds = parents.map((p) => p.id);
    const replies = parentIds.length
      ? await this.prisma.anonComment.findMany({
          where: { postId, parentId: { in: parentIds } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: { likes: { where: { anonId }, select: { id: true }, take: 1 } },
        })
      : [];
    const repliesByParent = new Map<string, typeof replies>();
    for (const r of replies) {
      if (!r.parentId) continue;
      const bucket = repliesByParent.get(r.parentId) ?? [];
      bucket.push(r);
      repliesByParent.set(r.parentId, bucket);
    }
    const nicknameMap = await this.resolveAnonNicknames([
      ...parents.map((p) => p.replyToAnonId),
      ...replies.map((r) => r.replyToAnonId),
    ]);
    const admireStats = await this.getAnonCommentAdmireStatsMap(
      [...parents.map((p) => p.id), ...replies.map((r) => r.id)],
      anonId,
    );
    const list = parents.map((p) => {
      const all = repliesByParent.get(p.id) ?? [];
      const preview = all
        .slice(0, 3)
        .map((r) => this.toCommentVo(r, post.anonId, [], 0, nicknameMap, admireStats.get(r.id)));
      return this.toCommentVo(p, post.anonId, preview, all.length, nicknameMap, admireStats.get(p.id));
    });
    return { list, total, page, pageSize };
  }

  // P24-10 顶层评论的完整回复列表（时间正序，page/pageSize）
  async listCommentReplies(
    anonId: string,
    postId: string,
    commentId: string,
    page: number,
    pageSize: number,
  ) {
    const post = await this.loadCommentablePost(anonId, postId);
    const parent = await this.prisma.anonComment.findFirst({
      where: { id: commentId, postId, parentId: null },
      select: { id: true },
    });
    if (!parent) throw new BizException(30010, '评论不存在', HttpStatus.NOT_FOUND);
    const [replies, total] = await Promise.all([
      this.prisma.anonComment.findMany({
        where: { postId, parentId: commentId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { likes: { where: { anonId }, select: { id: true }, take: 1 } },
      }),
      this.prisma.anonComment.count({ where: { postId, parentId: commentId } }),
    ]);
    const nicknameMap = await this.resolveAnonNicknames(replies.map((r) => r.replyToAnonId));
    const admireStats = await this.getAnonCommentAdmireStatsMap(replies.map((r) => r.id), anonId);
    return {
      list: replies.map((r) =>
        this.toCommentVo(r, post.anonId, [], 0, nicknameMap, admireStats.get(r.id)),
      ),
      total,
      page,
      pageSize,
    };
  }

  // 评论所属帖可见性 + 屏蔽校验（列表/回复共用）
  private async loadCommentablePost(anonId: string, postId: string): Promise<{ id: string; anonId: string }> {
    const communityId = await this.resolveListCommunity(anonId);
    const post = await this.prisma.anonymousPost.findFirst({
      where: {
        id: postId,
        status: PostStatus.APPROVED,
        deletedAt: null,
        AND: [
          this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
          { OR: [{ visibility: 'PUBLIC' }, { anonId }] },
        ],
      },
      select: { id: true, anonId: true },
    });
    if (!post) throw new BizException(40001, '帖子不存在', HttpStatus.NOT_FOUND);
    if (await this.isBlockedEither(anonId, post.anonId)) {
      throw new BizException(30005, '内容不可见', HttpStatus.FORBIDDEN);
    }
    return post;
  }

  // 评论点赞 toggle（去重/取消，镜像 confession toggleCommentLike；软删评论不可点赞）
  async toggleCommentLike(anonId: string, commentId: string) {
    const communityId = await this.resolveInteractionCommunity(anonId);
    const comment = await this.prisma.anonComment.findFirst({
      where: {
        id: commentId,
        deletedAt: null,
        post: {
          status: PostStatus.APPROVED,
          deletedAt: null,
          AND: [
            this.publicationPolicy.anonymousPostVisibilityFilter(communityId),
            { OR: [{ visibility: 'PUBLIC' }, { anonId }] },
          ],
        },
      },
    });
    if (!comment) throw new BizException(30010, '评论不存在', HttpStatus.NOT_FOUND);
    await this.publicationPolicy.assertAnonCommunityInteractionAllowed(
      anonId,
      communityId,
    );
    const existing = await this.prisma.anonCommentLike.findUnique({
      where: { commentId_anonId: { commentId, anonId } },
    });
    if (existing) {
      try {
        await this.prisma.$transaction([
          this.prisma.anonCommentLike.delete({ where: { id: existing.id } }),
          this.prisma.anonComment.update({ where: { id: commentId }, data: { likeCount: { decrement: 1 } } }),
        ]);
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
      }
      const after = await this.prisma.anonComment.findUnique({ where: { id: commentId }, select: { likeCount: true } });
      const liked = await this.prisma.anonCommentLike.findUnique({
        where: { commentId_anonId: { commentId, anonId } },
        select: { id: true },
      });
      return { liked: !!liked, likeCount: Math.max(0, after?.likeCount ?? comment.likeCount - 1) };
    }
    try {
      await this.prisma.$transaction([
        this.prisma.anonCommentLike.create({ data: { commentId, anonId } }),
        this.prisma.anonComment.update({ where: { id: commentId }, data: { likeCount: { increment: 1 } } }),
      ]);
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    const after = await this.prisma.anonComment.findUnique({ where: { id: commentId }, select: { likeCount: true } });
    const liked = await this.prisma.anonCommentLike.findUnique({
      where: { commentId_anonId: { commentId, anonId } },
      select: { id: true },
    });
    return { liked: !!liked, likeCount: after?.likeCount ?? comment.likeCount + 1 };
  }

  // P24-10 评论删除（本人按 anonId；软删占位，不物理删；有回复的顶层仍保留占位）
  async deleteComment(anonId: string, commentId: string): Promise<{ deleted: boolean }> {
    const comment = await this.prisma.anonComment.findUnique({
      where: { id: commentId },
      select: { id: true, anonId: true, deletedAt: true },
    });
    if (!comment) throw new BizException(30010, '评论不存在', HttpStatus.NOT_FOUND);
    if (comment.anonId !== anonId) {
      throw new BizException(10003, '只有评论作者可删除', HttpStatus.FORBIDDEN);
    }
    if (comment.deletedAt) return { deleted: true };
    await this.prisma.anonComment.update({
      where: { id: commentId },
      data: { deletedAt: new Date() },
    });
    return { deleted: true };
  }

  // P24-10 举报评论（targetType=anon-comment；重复举报拒绝；匿名红线：仅 anonId）
  async reportComment(anonId: string, commentId: string, reason?: string): Promise<{ reported: boolean }> {
    const comment = await this.prisma.anonComment.findFirst({
      where: {
        id: commentId,
        deletedAt: null,
        post: { status: PostStatus.APPROVED, deletedAt: null },
      },
      select: {
        id: true,
        anonId: true,
        post: { select: { publisherScope: true, communityId: true } },
      },
    });
    if (!comment) throw new BizException(30010, '评论不存在', HttpStatus.NOT_FOUND);
    if (comment.anonId === anonId) {
      throw new BizException(30004, '不能举报自己的评论', HttpStatus.BAD_REQUEST);
    }
    const existing = await this.prisma.moderationRecord.findFirst({
      where: {
        targetType: 'anon-comment',
        targetId: commentId,
        reporterId: anonId,
        status: 'PENDING',
      },
      select: { id: true },
    });
    if (existing) {
      throw new BizException(30004, '已举报该评论，请等待处理', HttpStatus.CONFLICT);
    }
    const finalReason = reason?.trim();
    if (finalReason) {
      await this.moderation.checkText(finalReason, await this.resolveAnonOpenid(anonId));
    }
    await this.prisma.moderationRecord.create({
      data: {
        targetType: 'anon-comment',
        targetId: comment.id,
        reason: finalReason || '用户举报秘密校园评论',
        reporterId: anonId,
        targetPublisherScope: comment.post.publisherScope,
        targetCommunityId: comment.post.communityId,
      },
    });
    return { reported: true };
  }

  // 累计浏览数自增（fire-and-forget；updateMany 避免并发删帖 P2025）
  async incrementViewCount(postId: string): Promise<void> {
    await this.prisma.anonymousPost.updateMany({
      where: { id: postId, deletedAt: null },
      data: { viewCount: { increment: 1 } },
    });
  }

  private async resolveAnonNicknames(anonIds: Array<string | null | undefined>): Promise<Map<string, string>> {
    const ids = [...new Set(anonIds.filter((id): id is string => !!id))];
    if (ids.length === 0) return new Map();
    const profiles = await this.prisma.anonymousProfile.findMany({
      where: { anonId: { in: ids } },
      select: { anonId: true, nickname: true },
    });
    return new Map(profiles.map((p) => [p.anonId, p.nickname]));
  }

  private toCommentVo(
    c: {
      id: string;
      postId: string;
      anonId: string;
      content: string;
      images?: string[];
      parentId?: string | null;
      replyToAnonId?: string | null;
      deletedAt?: Date | null;
      likeCount: number;
      createdAt: Date;
      likes?: { id: string }[];
    },
    postAnonId: string,
    replies: AnonCommentVo[] = [],
    replyCount = 0,
    nicknameMap?: Map<string, string>,
    admireStats?: { count: number; total: number; admired: boolean },
  ): AnonCommentVo {
    const deleted = !!c.deletedAt;
    const replyToAnonId = deleted ? null : (c.replyToAnonId ?? null);
    return {
      id: c.id,
      postId: c.postId,
      authorAnonId: c.anonId,
      content: deleted ? '该评论已删除' : c.content,
      images: deleted ? [] : (c.images ?? []),
      likeCount: c.likeCount,
      liked: !deleted && (c.likes?.length ?? 0) > 0,
      isLZ: !deleted && c.anonId === postAnonId,
      parentId: c.parentId ?? null,
      replyToAnonId,
      replyToNickname: replyToAnonId ? (nicknameMap?.get(replyToAnonId) ?? null) : null,
      deleted,
      replies,
      replyCount,
      admireCount: deleted ? 0 : (admireStats?.count ?? 0),
      admireTotal: deleted ? 0 : (admireStats?.total ?? 0),
      admired: !deleted && (admireStats?.admired ?? false),
      createdAt: c.createdAt.toISOString(),
    };
  }

  private randomNickname(): string {
    const a = NICK_A[Math.floor(Math.random() * NICK_A.length)];
    const b = NICK_B[Math.floor(Math.random() * NICK_B.length)];
    return `${a}${b}`;
  }

  private generateAnonId(): string {
    return `anon_${randomUUID().replace(/-/g, '')}`;
  }

  private removeFromMatchQueue(anonId: string): void {
    for (let i = this.matchQueue.length - 1; i >= 0; i -= 1) {
      if (this.matchQueue[i] === anonId) this.matchQueue.splice(i, 1);
    }
  }

  private findActiveMatch(anonId: string) {
    return this.prisma.chatMatch.findFirst({
      where: {
        kind: MatchKind.RANDOM,
        status: MatchStatus.ACTIVE,
        OR: [{ anonIdA: anonId }, { anonIdB: anonId }],
      },
      select: { id: true, anonIdA: true, anonIdB: true, matchScore: true, matchedTags: true, expireAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async getVisibleAnonProfile(anonId: string, targetAnonId: string) {
    if (!targetAnonId) {
      throw new BizException(30004, '匿名用户无效', HttpStatus.BAD_REQUEST);
    }
    if (anonId !== targetAnonId && await this.isBlockedEither(anonId, targetAnonId)) {
      throw new BizException(30005, '内容不可见', HttpStatus.FORBIDDEN);
    }
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId: targetAnonId },
      select: {
        nickname: true,
        avatar: true,
        personalityTags: true,
        interestTags: true,
        moodState: true,
      },
    });
    if (!profile) {
      throw new BizException(30012, '匿名用户不存在', HttpStatus.NOT_FOUND);
    }
    return profile;
  }

  // P1-17 检查活跃匹配是否过期；过期则 CLOSE 并返回 true（调用方当作无活跃匹配）
  private async expireIfStale(anonId: string, active: { id: string; expireAt: Date | null } | null): Promise<boolean> {
    if (!active || !active.expireAt) return false;
    if (active.expireAt.getTime() > Date.now()) return false;
    await this.prisma.chatMatch.update({ where: { id: active.id }, data: { status: MatchStatus.CLOSED } });
    return true;
  }

  private isLegacyUnsafeAnonId(uid: string, anonId: string): boolean {
    return anonId.startsWith(`anon_${uid.slice(-6)}_`);
  }

  private async rotateUnsafeAnonId(profileId: string, oldAnonId: string) {
    const nextAnonId = this.generateAnonId();
    const profile = await this.prisma.$transaction(async (tx) => {
      await tx.anonymousPost.updateMany({ where: { anonId: oldAnonId }, data: { anonId: nextAnonId } });
      await tx.anonPostLike.updateMany({ where: { anonId: oldAnonId }, data: { anonId: nextAnonId } });
      const matches = await tx.chatMatch.findMany({
        where: { OR: [{ anonIdA: oldAnonId }, { anonIdB: oldAnonId }] },
        select: { id: true, anonIdA: true, anonIdB: true, kind: true },
      });
      for (const match of matches) {
        const anonIdA = match.anonIdA === oldAnonId ? nextAnonId : match.anonIdA;
        const anonIdB = match.anonIdB === oldAnonId ? nextAnonId : match.anonIdB;
        await tx.chatMatch.update({
          where: { id: match.id },
          data: {
            anonIdA,
            anonIdB,
            directKey: match.kind === MatchKind.DIRECT ? [anonIdA, anonIdB].sort().join(':') : null,
          },
        });
      }
      await tx.chatMessage.updateMany({ where: { fromId: oldAnonId }, data: { fromId: nextAnonId } });
      await tx.chatMessage.updateMany({ where: { toId: oldAnonId }, data: { toId: nextAnonId } });
      await tx.chatSession.updateMany({ where: { ownerId: oldAnonId }, data: { ownerId: nextAnonId } });
      await tx.chatSession.updateMany({ where: { peerId: oldAnonId }, data: { peerId: nextAnonId } });
      return tx.anonymousProfile.update({
        where: { id: profileId },
        data: { anonId: nextAnonId },
      });
    });
    this.logger.warn(`rotated legacy unsafe anonId for profile ${profileId}`);
    return profile;
  }

  private toVo(p: {
    id: string;
    anonId: string;
    content: string;
    images: string[];
    videoUrl?: string | null; // P2-83 视频发布（存量行可能未带字段，可选入参）
    videoCover?: string | null;
    mood: string | null;
    locationCity?: string | null; // CR-006 发布地·市（存量行可能未带字段，可选入参）
    locationDistrict?: string | null; // CR-006 发布地·区
    visibility?: PostVisibility; // CR-007（存量调用方可能未带字段，可选入参）
    allowComment?: boolean; // P24 开放评论（存量调用方可能未带字段，可选入参，默认 true）
    editedAt?: Date | null; // CR-007
    updatedAt?: Date; // CR-008（存量调用方可能未带字段，可选入参）
    status: PostStatus;
    likeCount: number;
    publisherScope: PublicationScope;
    viewCount: number;
    boostUntil: Date | null;
    createdAt: Date;
    likes?: { id: string }[];
    _count?: { comments: number };
  }) {
    return {
      id: p.id,
      anonId: p.anonId,
      content: p.content,
      images: p.images,
      videoUrl: p.videoUrl ?? null,
      videoCover: p.videoCover ?? null,
      mood: p.mood,
      locationCity: p.locationCity ?? null,
      locationDistrict: p.locationDistrict ?? null,
      status: p.status, // P23-06 审核状态（作者列表展示审核中/未通过）
      visibility: p.visibility ?? 'PUBLIC',
      editedAt: p.editedAt ? p.editedAt.toISOString() : null,
      updatedAt: (p.updatedAt ?? p.createdAt).toISOString(), // CR-008 排序用更新时间
      likeCount: p.likeCount,
      liked: (p.likes?.length ?? 0) > 0,
      platformPublished: p.publisherScope === PublicationScope.PLATFORM,
      allowComment: p.allowComment !== false, // P24 开放评论（存量默认 true）
      commentCount: p._count?.comments ?? 0,
      viewCount: p.viewCount,
      boosted: p.boostUntil ? p.boostUntil.getTime() > Date.now() : false, // 内容推广
      boostUntil: p.boostUntil ? p.boostUntil.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
    };
  }

  // ===== P2-07~P2-09 树洞群聊 =====

  // P2-08 创建群聊：创建者成为 OWNER
  async createGroup(
    anonId: string,
    dto: {
      name: string;
      avatarUrl?: string;
      description?: string;
      tags?: string[];
      announcement?: string;
      maxMembers?: number;
      isPrivate?: boolean;
    },
  ) {
    const name = dto.name.trim();
    if (!name || name.length > 30) {
      throw new BizException(30004, '群名称无效（1-30 字）', HttpStatus.BAD_REQUEST);
    }
    const maxMembers = dto.maxMembers ?? 100;
    if (!Number.isInteger(maxMembers) || maxMembers < 2 || maxMembers > 500) {
      throw new BizException(30004, '人数上限无效（2-500）', HttpStatus.BAD_REQUEST);
    }
    // 内容安全：群名/简介/公告
    const ownerOpenid = await this.resolveAnonOpenid(anonId);
    await this.moderation.checkText(name, ownerOpenid);
    if (dto.description) await this.moderation.checkText(dto.description, ownerOpenid);
    if (dto.announcement) await this.moderation.checkText(dto.announcement, ownerOpenid);

    const group = await this.prisma.anonGroup.create({
      data: {
        name,
        avatarUrl: dto.avatarUrl ?? null,
        description: dto.description ?? null,
        tags: (dto.tags ?? []).slice(0, 5),
        announcement: dto.announcement ?? null,
        maxMembers,
        isPrivate: !!dto.isPrivate,
        ownerAnonId: anonId,
        memberCount: 1,
      },
    });
    await this.prisma.anonGroupMember.create({
      data: { groupId: group.id, anonId, role: 'OWNER' },
    });
    await this.emitGroupSystem(group.id, 'group_created', anonId);
    return this.toGroupVo(group, true);
  }

  // P2-07 群聊广场：公开群列表（recommend/latest/hot + tag 分类筛选）
  async listGroups(
    anonId: string,
    query: { sort?: string; tag?: string; limit?: number },
  ) {
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const where: Prisma.AnonGroupWhereInput = { isPrivate: false, status: 'ACTIVE' };
    if (query.tag) where.tags = { has: query.tag };
    const sort = query.sort ?? 'recommend';
    const orderBy: Prisma.AnonGroupOrderByWithRelationInput[] =
      sort === 'latest'
        ? [{ createdAt: 'desc' }]
        : sort === 'hot'
          ? [{ memberCount: 'desc' }, { createdAt: 'desc' }]
          : [{ memberCount: 'desc' }, { createdAt: 'desc' }]; // recommend 默认按成员数
    const groups = await this.prisma.anonGroup.findMany({
      where,
      orderBy,
      take: limit,
    });
    // 批量查当前用户已加入的群
    const ids = groups.map((g) => g.id);
    const myMembers = ids.length
      ? await this.prisma.anonGroupMember.findMany({
          where: { groupId: { in: ids }, anonId },
          select: { groupId: true },
        })
      : [];
    const joinedSet = new Set(myMembers.map((m) => m.groupId));
    return groups.map((g) => this.toGroupVo(g, joinedSet.has(g.id)));
  }

  // P2-09 群聊详情：群信息 + 成员 + 是否已加入
  async getGroup(anonId: string, id: string) {
    const group = await this.prisma.anonGroup.findUnique({ where: { id } });
    if (!group || group.status === 'DISBANDED') {
      throw new BizException(30010, '群聊不存在');
    }
    const members = await this.prisma.anonGroupMember.findMany({
      where: { groupId: id },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }], // OWNER/ADMIN/MEMBER
    });
    const isMember = members.some((m) => m.anonId === anonId);
    // 私密群非成员不可见详情
    if (group.isPrivate && !isMember) {
      throw new BizException(30007, '私密群聊，需申请加入', HttpStatus.FORBIDDEN);
    }
    // 批量取匿名展示信息
    const anonIds = members.map((m) => m.anonId);
    const profiles = anonIds.length
      ? await this.prisma.anonymousProfile.findMany({
          where: { anonId: { in: anonIds } },
          select: { anonId: true, nickname: true, avatar: true },
        })
      : [];
    const profileMap = new Map(profiles.map((p) => [p.anonId, p]));
    // P2-11 群消息实时推送：成员连 WS 需要 imCredential
    const imCredential = isMember ? await this.im.getImCredential(anonId) : null;
    return {
      ...this.toGroupVo(group, isMember),
      announcement: group.announcement,
      imCredential,
      members: members.map((m) => {
        const p = profileMap.get(m.anonId);
        return {
          anonId: m.anonId,
          nickname: p?.nickname ?? '匿名',
          avatar: p?.avatar ?? null,
          role: m.role,
          mutedUntil: m.mutedUntil?.toISOString() ?? null,
          joinedAt: m.joinedAt.toISOString(),
        };
      }),
    };
  }

  // 加入公开群（私密群走申请 P2-12）
  async joinGroup(anonId: string, id: string) {
    const group = await this.prisma.anonGroup.findUnique({ where: { id } });
    if (!group || group.status === 'DISBANDED') {
      throw new BizException(30010, '群聊不存在');
    }
    if (group.isPrivate) {
      throw new BizException(30007, '私密群聊，需申请加入', HttpStatus.FORBIDDEN);
    }
    const existing = await this.prisma.anonGroupMember.findUnique({
      where: { groupId_anonId: { groupId: id, anonId } },
    });
    if (existing) throw new BizException(30009, '已加入该群', HttpStatus.CONFLICT);
    if (group.memberCount >= group.maxMembers) {
      throw new BizException(30008, '群聊已满员', HttpStatus.CONFLICT);
    }
    await this.prisma.$transaction([
      this.prisma.anonGroupMember.create({ data: { groupId: id, anonId, role: 'MEMBER' } }),
      this.prisma.anonGroup.update({ where: { id }, data: { memberCount: { increment: 1 } } }),
    ]);
    await this.emitGroupSystem(id, 'member_joined', anonId);
    return { joined: true };
  }

  // 退出群聊；OWNER 退出则解散群
  async leaveGroup(anonId: string, id: string) {
    const member = await this.prisma.anonGroupMember.findUnique({
      where: { groupId_anonId: { groupId: id, anonId } },
    });
    if (!member) throw new BizException(30009, '未加入该群', HttpStatus.NOT_FOUND);
    if (member.role === 'OWNER') {
      // 群主退出 = 解散
      await this.prisma.anonGroup.update({ where: { id }, data: { status: 'DISBANDED', memberCount: 0 } });
      await this.prisma.anonGroupMember.deleteMany({ where: { groupId: id } });
      await this.emitGroupSystem(id, 'group_disbanded', anonId);
      return { left: true, disbanded: true };
    }
    await this.prisma.$transaction([
      this.prisma.anonGroupMember.delete({ where: { id: member.id } }),
      this.prisma.anonGroup.update({ where: { id }, data: { memberCount: { decrement: 1 } } }),
    ]);
    await this.emitGroupSystem(id, 'member_left', anonId);
    return { left: true };
  }

  // P2-14 我的群聊列表（加入/创建的）
  async listMyGroups(anonId: string) {
    const members = await this.prisma.anonGroupMember.findMany({
      where: { anonId, group: { status: 'ACTIVE' } },
      orderBy: { joinedAt: 'desc' },
      include: { group: true },
    });
    return members.map((m) => this.toGroupVo(m.group, true));
  }

  // ===== P2-10 群成员管理 =====

  // 加载成员关系（含 role），用于权限校验
  private async getMember(groupId: string, anonId: string) {
    return this.prisma.anonGroupMember.findUnique({
      where: { groupId_anonId: { groupId, anonId } },
    });
  }

  // 取匿名昵称（群系统消息 actor/target 展示用）
  private async getNick(anonId: string): Promise<string> {
    const p = await this.prisma.anonymousProfile.findUnique({
      where: { anonId },
      select: { nickname: true },
    });
    return p?.nickname ?? '匿名';
  }

  // 群系统消息：业务动作后发（落库 + WS 广播），失败不影响已完成的业务动作
  private async emitGroupSystem(
    groupId: string,
    action: string,
    actorAnonId: string,
    targetAnonId?: string,
    extra?: Record<string, unknown>,
  ) {
    try {
      const actor = { anonId: actorAnonId, nick: await this.getNick(actorAnonId) };
      const target = targetAnonId
        ? { anonId: targetAnonId, nick: await this.getNick(targetAnonId) }
        : undefined;
      await this.chat.sendGroupSystemMessage(groupId, action, actor, target, extra);
    } catch {
      /* 系统消息失败不影响业务动作 */
    }
  }

  // 操作权限校验：OWNER 可做所有；ADMIN 可踢人/禁言但不能设角色；MEMBER 无权限
  private async assertCanManage(
    groupId: string,
    operatorAnonId: string,
    action: 'role' | 'kick' | 'mute' | 'unmute',
  ): Promise<{ operator: { role: 'OWNER' | 'ADMIN' | 'MEMBER' }; target?: { role: 'OWNER' | 'ADMIN' | 'MEMBER'; anonId: string } }> {
    const operator = await this.getMember(groupId, operatorAnonId);
    if (!operator) throw new BizException(10003, '未加入该群', HttpStatus.FORBIDDEN);
    if (action === 'role' && operator.role !== 'OWNER') {
      throw new BizException(10003, '仅群主可设角色', HttpStatus.FORBIDDEN);
    }
    if ((action === 'kick' || action === 'mute' || action === 'unmute') && operator.role === 'MEMBER') {
      throw new BizException(10003, '权限不足', HttpStatus.FORBIDDEN);
    }
    return { operator: { role: operator.role } };
  }

  // P2-10 设角色（OWNER 专属）：target 升级 ADMIN 或降级 MEMBER；不能改 OWNER
  async setMemberRole(operatorAnonId: string, groupId: string, targetAnonId: string, role: 'ADMIN' | 'MEMBER') {
    if (!['ADMIN', 'MEMBER'].includes(role)) {
      throw new BizException(30004, '角色非法', HttpStatus.BAD_REQUEST);
    }
    await this.assertCanManage(groupId, operatorAnonId, 'role');
    const target = await this.getMember(groupId, targetAnonId);
    if (!target) throw new BizException(30009, '目标非群成员', HttpStatus.NOT_FOUND);
    if (target.role === 'OWNER') throw new BizException(30004, '不能修改群主角色', HttpStatus.BAD_REQUEST);
    await this.prisma.anonGroupMember.update({
      where: { id: target.id },
      data: { role },
    });
    await this.emitGroupSystem(groupId, role === 'ADMIN' ? 'role_admin' : 'role_member', operatorAnonId, targetAnonId);
    return { anonId: targetAnonId, role };
  }

  // B3 群主转交：OWNER 把群主转给某成员，自己降为 MEMBER；仅 OWNER 可操作
  async transferOwner(operatorAnonId: string, groupId: string, targetAnonId: string) {
    const operator = await this.getMember(groupId, operatorAnonId);
    if (!operator || operator.role !== 'OWNER') {
      throw new BizException(10003, '仅群主可转交', HttpStatus.FORBIDDEN);
    }
    const target = await this.getMember(groupId, targetAnonId);
    if (!target) throw new BizException(30009, '目标非群成员', HttpStatus.NOT_FOUND);
    if (target.role === 'OWNER') throw new BizException(30004, '目标已是群主', HttpStatus.BAD_REQUEST);
    await this.prisma.$transaction([
      this.prisma.anonGroupMember.update({ where: { id: operator.id }, data: { role: 'MEMBER' } }),
      this.prisma.anonGroupMember.update({ where: { id: target.id }, data: { role: 'OWNER' } }),
      this.prisma.anonGroup.update({ where: { id: groupId }, data: { ownerAnonId: targetAnonId } }),
    ]);
    await this.emitGroupSystem(groupId, 'owner_transferred', operatorAnonId, targetAnonId);
    return { newOwner: targetAnonId };
  }

  // P2-10 踢出成员（OWNER/ADMIN 可踢 MEMBER；ADMIN 不能踢 ADMIN；OWNER 不能踢 OWNER）
  async kickMember(operatorAnonId: string, groupId: string, targetAnonId: string) {
    await this.assertCanManage(groupId, operatorAnonId, 'kick');
    const target = await this.getMember(groupId, targetAnonId);
    if (!target) throw new BizException(30009, '目标非群成员', HttpStatus.NOT_FOUND);
    if (target.role === 'OWNER') throw new BizException(30004, '不能踢群主', HttpStatus.BAD_REQUEST);
    const operator = await this.getMember(groupId, operatorAnonId);
    if (operator!.role === 'ADMIN' && target.role === 'ADMIN') {
      throw new BizException(10003, '管理员不能踢管理员', HttpStatus.FORBIDDEN);
    }
    await this.prisma.$transaction([
      this.prisma.anonGroupMember.delete({ where: { id: target.id } }),
      this.prisma.anonGroup.update({ where: { id: groupId }, data: { memberCount: { decrement: 1 } } }),
    ]);
    await this.emitGroupSystem(groupId, 'member_kicked', operatorAnonId, targetAnonId);
    return { kicked: true, anonId: targetAnonId };
  }

  // P2-10 禁言（OWNER/ADMIN）；days=0 解除
  async muteMember(operatorAnonId: string, groupId: string, targetAnonId: string, days: number) {
    await this.assertCanManage(groupId, operatorAnonId, 'mute');
    const target = await this.getMember(groupId, targetAnonId);
    if (!target) throw new BizException(30009, '目标非群成员', HttpStatus.NOT_FOUND);
    if (target.role === 'OWNER') throw new BizException(30004, '不能禁言群主', HttpStatus.BAD_REQUEST);
    const operator = await this.getMember(groupId, operatorAnonId);
    if (operator!.role === 'ADMIN' && target.role === 'ADMIN') {
      throw new BizException(10003, '管理员不能禁言管理员', HttpStatus.FORBIDDEN);
    }
    if (!Number.isInteger(days) || days < 0 || days > 30) {
      throw new BizException(30004, '禁言天数无效（0-30）', HttpStatus.BAD_REQUEST);
    }
    const mutedUntil = days > 0 ? new Date(Date.now() + days * 86400000) : null;
    await this.prisma.anonGroupMember.update({
      where: { id: target.id },
      data: { mutedUntil },
    });
    await this.emitGroupSystem(
      groupId,
      days > 0 ? 'member_muted' : 'member_unmuted',
      operatorAnonId,
      targetAnonId,
      days > 0 ? { days } : undefined,
    );
    return { mutedUntil: mutedUntil?.toISOString() ?? null };
  }

  private toGroupVo(
    g: {
      id: string;
      name: string;
      avatarUrl: string | null;
      description: string | null;
      tags: string[];
      maxMembers: number;
      isPrivate: boolean;
      ownerAnonId: string;
      status: string;
      memberCount: number;
      createdAt: Date;
    },
    isMember: boolean,
  ) {
    return {
      id: g.id,
      name: g.name,
      avatarUrl: g.avatarUrl,
      description: g.description,
      tags: g.tags,
      maxMembers: g.maxMembers,
      isPrivate: g.isPrivate,
      ownerAnonId: g.ownerAnonId,
      status: g.status,
      memberCount: g.memberCount,
      isMember,
      createdAt: g.createdAt.toISOString(),
    };
  }
}
