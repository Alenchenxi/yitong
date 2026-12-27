import { HttpStatus, Injectable } from '@nestjs/common';
import { MatchKind, MatchStatus, Prisma, type ChatMessage } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import { ChatGateway } from './chat.gateway';

export interface MessageVo {
  id: string;
  fromId: string;
  toId: string | null; // P2-11 群消息时为 null
  content: string;
  type: string; // text / image / voice / 3（duoduo TYPE=3 系统消息）；旧数据 system
  duration: number | null; // 语音时长（秒），仅 type=voice
  groupId: string | null; // P2-11 群消息时为群 id
  deleted: boolean; // P2-11 已撤回
  createdAt: string;
}

export interface MessageListResult {
  list: MessageVo[];
  nextCursor: string | null;
  hasMore: boolean;
  peerReadAt: string | null; // P0-27 已读回执：对端读到自己消息的时间（无会话/未读过为 null）
}

// 私聊握手动作（duoduo TYPE=3 系统消息协议语义：content = `ACTION|||<anonId>`，匿名身份间）
// 匿名红线：第二段只写发起方 anonId（或用空串），绝不写真实 uid / openid；解析方只取 split('|||')[0]，旧 openid 消息兼容。
// 逆向仅有 APPLY / PASS_APPLY 两种动作；无拒绝按钮与 REJECT（旧数据 JSON/REJECT 仅做渲染兼容）。
export type HandshakeAction = 'APPLY' | 'PASS_APPLY';

export interface ApplyResult {
  status: 'pending' | 'passed'; // passed：对端此前也向我发过申请，本次申请即视为互相同意
}

export interface AnonSessionVo {
  peerId: string;
  peerNickname: string;
  peerAvatar: string | null;
  lastMessage: string;
  lastAt: string;
  unreadCount: number;
}

// 私聊接受方式（对照 duoduo chatSetting.methodList）：0=需要通过申请，-1=拒绝所有申请。
// 无 schema 变更：复用 AppConfig KV（key 含 anonId，0 真实 uid）。
export type ChatAcceptMode = 0 | -1;
const CHAT_ACCEPT_MODE_KEY_PREFIX = 'treehole.chat_accept_mode.';
export const CHAT_ACCEPT_REJECT_ALL = -1;

// P0-27 发起 1v1 会话三态：chat=已有 ACTIVE 匹配可直聊；pending=已发出申请待对端处理；passed=本次触发互同意
// P8 intent=view 且无 ACTIVE 匹配时返回 none（不建申请、不改握手状态，仅用于打开会话/看历史）
export type DirectChatInitStatus = 'chat' | 'pending' | 'passed' | 'none';
// P8 直聊入口意图：view=只查 ACTIVE 匹配（打开会话，不产生任何握手副作用）；apply=发起私聊申请（默认）
export type DirectChatIntent = 'view' | 'apply';

export interface SessionVo {
  peerId: string;
  lastMessage: string;
  lastAt: string;
  unreadCount: number; // 未读消息数（前端列表显示红点）
}

// 聊天业务层：消息持久化 + 会话列表 + 历史拉取。
// fromId/toId 为标识符（实名 uid 或树洞 anonId），不假设与 User 表关联，匿名隔离由调用方保证。
// 撤回时效：仅 N 分钟内的消息可撤回（覆盖 1v1 + 群消息；超过返 40004）
const REVOKE_WINDOW_MS = 2 * 60 * 1000;

// 一致性批2：预设通用开场白池（树洞匿名私聊用，纯通用文案，不含任何用户资料，防去匿名化）
const PROLOGUE_PRESETS = [
  '你好呀，看到你的分享觉得很有共鸣，想认识一下～',
  '嗨～第一次聊天有点紧张，希望别嫌我冒昧',
  '你好，路过你的动态，感觉你是个有趣的人，聊聊吗？',
  '哈喽～我们好像挺聊得来的，交个朋友吧？',
  '你好呀，想听听你的故事，从今天的心情开始聊？',
  '嗨～最近过得怎么样，有什么想吐槽的吗？',
];

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
    private readonly gateway: ChatGateway,
  ) {}

  // 内容安全：msgSecCheck v2 必传 openid（缺失被微信以 40003 拒绝 → 生产 fail-closed 90003）。
  // 聊天链路 fromId 为 anonId，经 AnonymousProfile.userId → User.openid 解析，仅服务端审核使用。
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

  // 发消息：存 ChatMessage + 双向更新 ChatSession（双方都能看到）
  // P1-18 voice：duration 为秒（1-60），语音不做内联文本/图片审核（异步语音审核留 P3-06）
  async sendMessage(
    fromId: string,
    toId: string,
    content: string,
    type = 'text',
    duration?: number,
  ): Promise<MessageVo> {
    if (!(await this.canSendDirectMessage(fromId, toId))) {
      // P0-27 握手协议（duoduo 语义）：对端曾向自己发起私聊申请（APPLY 待处理）时，
      // 直接回复即视为同意——自动落 PASS_APPLY 解锁并建 DIRECT 匹配，无需先显式点同意。
      if (!(await this.autoConsentIfPendingApply(fromId, toId))) {
        throw new BizException(30003, '匿名会话未匹配，不能发送消息', HttpStatus.FORBIDDEN);
      }
    }
    const msgType = type === 'image' || type === 'voice' ? type : 'text';
    let msgDuration: number | null = null;
    if (msgType === 'voice') {
      const d = duration ?? 0;
      if (!Number.isInteger(d) || d < 1 || d > 60) {
        throw new BizException(30004, '语音时长无效', HttpStatus.BAD_REQUEST);
      }
      msgDuration = d;
    }
    // P0-15 聊天安全审核：文字 checkText / 图片 checkImage（命中违规抛 90002）
    // P25-04：开关开启时图片/语音改走先发后审（消息落库后异步提交审核任务）
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (msgType === 'image') {
      if (!asyncImageCheck) await this.moderation.checkImage(content);
    } else if (msgType === 'text') {
      await this.moderation.checkText(content, await this.resolveAnonOpenid(fromId));
    }
    const mediaOpenid =
      asyncImageCheck && (msgType === 'image' || msgType === 'voice')
        ? await this.resolveAnonOpenid(fromId)
        : undefined;
    const result = await this.prisma.$transaction(async (tx) => {
      const m = await tx.chatMessage.create({
        data: { fromId, toId, content, type: msgType, duration: msgDuration },
      });
      const lastMessage = msgType === 'image' ? '[图片]' : msgType === 'voice' ? '[语音]' : content;
      await tx.chatSession.upsert({
        where: { ownerId_peerId: { ownerId: fromId, peerId: toId } },
        update: { lastMessage, lastAt: m.createdAt },
        create: { ownerId: fromId, peerId: toId, lastMessage, lastAt: m.createdAt, unreadCount: 0 },
      });
      // 接收方会话未读 +1；create 分支首次置 1
      const toSession = await tx.chatSession.upsert({
        where: { ownerId_peerId: { ownerId: toId, peerId: fromId } },
        update: { lastMessage, lastAt: m.createdAt, unreadCount: { increment: 1 } },
        create: { ownerId: toId, peerId: fromId, lastMessage, lastAt: m.createdAt, unreadCount: 1 },
      });
      return { msg: m, toUnread: toSession.unreadCount };
    });
    if (asyncImageCheck && (msgType === 'image' || msgType === 'voice')) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'chat_message',
          bizId: result.msg.id,
          openid: mediaOpenid,
          mediaUrls: [content],
          type: msgType === 'voice' ? 'voice' : 'image',
        }),
      ).catch(() => undefined);
    }
    // 主动 forward 给对方（含真实 id 让对方能撤回匹配），不依赖发送方前端 WS 双发；对方不在线丢
    try {
      this.gateway.sendToUser(toId, {
        type: 'msg',
        fromId,
        content: result.msg.content,
        msgType,
        duration: result.msg.duration ?? undefined,
        id: result.msg.id,
        ts: result.msg.createdAt.getTime(),
      });
      // 未读数推送：让对方会话列表实时刷新（前端可显示红点）
      this.gateway.sendToUser(toId, {
        type: 'unread-update',
        peerId: fromId,
        unreadCount: result.toUnread,
        ts: Date.now(),
      });
    } catch {
      /* forward 失败不影响落库 */
    }
    return this.toMsgVo(result.msg);
  }

  // 消息历史（双向，游标分页；游标 = 上一页最早一条的 createdAt，往更旧拉）
  async listMessages(
    ownerId: string,
    peerId: string,
    cursor?: string,
    limit = 50,
  ): Promise<MessageListResult> {
    const where: Prisma.ChatMessageWhereInput = {
      OR: [
        { fromId: ownerId, toId: peerId },
        { fromId: peerId, toId: ownerId },
      ],
    };
    if (cursor) {
      const t = new Date(cursor);
      if (!Number.isNaN(t.getTime())) where.createdAt = { lt: t };
    }
    const msgs = await this.prisma.chatMessage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });
    const hasMore = msgs.length > limit;
    const slice = hasMore ? msgs.slice(0, limit) : msgs;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last ? last.createdAt.toISOString() : null;
    // 反转为时间正序（旧->新）便于展示
    const list = slice.map((m) => this.toMsgVo(m)).reverse();
    // P0-27 已读回执：带上对端读到自己的时间（发「已读」标记用）
    const session = await this.prisma.chatSession.findUnique({
      where: { ownerId_peerId: { ownerId, peerId } },
      select: { peerReadAt: true },
    });
    return { list, nextCursor, hasMore, peerReadAt: session?.peerReadAt?.toISOString() ?? null };
  }

  async listSessions(ownerId: string): Promise<SessionVo[]> {
    const sessions = await this.prisma.chatSession.findMany({
      where: { ownerId },
      orderBy: { lastAt: 'desc' },
    });
    return sessions.map((s) => ({
      peerId: s.peerId,
      lastMessage: s.lastMessage,
      lastAt: s.lastAt.toISOString(),
      unreadCount: s.unreadCount,
    }));
  }

  // P0-27 已读回执：进入会话时上报（原 resetUnread 升级）。
  // - owner 会话 unread 清零（会话不存在则 updateMany 静默返回 count=0 不报错）
  // - 对端（peer）会话记 peerReadAt=now：对端据此给自己的消息展示「已读」
  // - WS 推 'read-update' 给对端（在线实时刷新已读标记；离线靠下次拉历史带 peerReadAt）
  // P0-27 二次返工：入参加 validateHandshakePeer 收紧（非匿名标识/空值/自己均 30004 拒绝，
  // 与其他握手接口一致——此前任意字符串 peerId 会静默返回成功）。调用方（/chat/read 与
  // treehole readAnonChat）均经 AnonGuard，ownerId 恒为 anonId，无真实 uid 旧路径受影响。
  async markRead(ownerId: string, peerId: string): Promise<{ readAt: string }> {
    this.validateHandshakePeer(ownerId, peerId);
    const readAt = new Date();
    await this.prisma.chatSession.updateMany({
      where: { ownerId, peerId },
      data: { unreadCount: 0 },
    });
    await this.prisma.chatSession.updateMany({
      where: { ownerId: peerId, peerId: ownerId },
      data: { peerReadAt: readAt },
    });
    try {
      this.gateway.sendToUser(peerId, {
        type: 'read-update',
        peerId: ownerId,
        readAt: readAt.toISOString(),
        ts: Date.now(),
      });
    } catch {
      /* 推送失败不影响回执落库 */
    }
    return { readAt: readAt.toISOString() };
  }

  // ===== 私聊握手协议（duoduo TYPE=3：APPLY / PASS_APPLY，匿名身份 1v1）=====

  // 主动与陌生匿名身份发起 1v1 会话的统一入口（duoduo 握手协议：APPLY / PASS_APPLY，无 REJECT）。
  // 供 /chat/apply 与 treehole authors/:anonId/chat（P1-34）共用，杜绝旧接口绕过握手。
  // intent=view：只查 ACTIVE 匹配返回 matchId（打开会话/查看历史），不做任何握手写入；
  // intent=apply（默认）：幂等投递 APPLY——自己的 APPLY 已在待处理时不重投（duplicated=true）；
  // 对端 APPLY 待处理时视为互同意。
  // 抛错语义：30004 非匿名/无效对象；30005 双向屏蔽；30017 对方设置为拒绝所有申请。
  async initiateDirectChat(
    fromId: string,
    peerId: string,
    intent: DirectChatIntent = 'apply',
  ): Promise<{ status: DirectChatInitStatus; matchId: string | null; duplicated: boolean }> {
    this.validateHandshakePeer(fromId, peerId);
    if (await this.isBlockedEither(fromId, peerId)) {
      throw new BizException(30005, '你已屏蔽对方或被对方屏蔽', HttpStatus.FORBIDDEN);
    }
    const active = await this.prisma.chatMatch.findFirst({
      where: {
        status: MatchStatus.ACTIVE,
        OR: [
          { anonIdA: fromId, anonIdB: peerId },
          { anonIdA: peerId, anonIdB: fromId },
        ],
      },
      select: { id: true },
    });
    if (active) return { status: 'chat', matchId: active.id, duplicated: false };
    // view 意图：无 ACTIVE 匹配也直接返回，不投 APPLY、不改任何握手状态
    if (intent === 'view') return { status: 'none', matchId: null, duplicated: false };
    const latest = await this.latestHandshake(fromId, peerId);
    const latestAction = this.parseHandshakeAction(latest);
    if (latestAction === 'APPLY') {
      if (latest!.fromId === peerId) {
        // 对端此前已向我发起申请：本次发起即视为互同意（双向意愿明确，直接握手成功）
        await this.consentHandshake(fromId, peerId);
        const m = await this.prisma.chatMatch.findFirst({
          where: {
            status: MatchStatus.ACTIVE,
            OR: [
              { anonIdA: fromId, anonIdB: peerId },
              { anonIdA: peerId, anonIdB: fromId },
            ],
          },
          select: { id: true },
        });
        return { status: 'passed', matchId: m?.id ?? null, duplicated: false };
      }
      // 自己的 APPLY 待处理：幂等不重投（防重复打扰对端）
      return { status: 'pending', matchId: null, duplicated: true };
    }
    // 对端在聊天设置中选择「拒绝所有申请」：不投递 APPLY，直接拒绝本次发起
    if (await this.getAcceptMode(peerId) === CHAT_ACCEPT_REJECT_ALL) {
      throw new BizException(30017, '对方暂不接受私聊申请', HttpStatus.FORBIDDEN);
    }
    // 无待处理申请（或最近一次是已完成的 PASS_APPLY / 旧数据）：投递新 APPLY
    await this.sendHandshakeMessage(fromId, peerId, 'APPLY');
    return { status: 'pending', matchId: null, duplicated: false };
  }

  // 发起私聊申请（POST /chat/apply 显式申请语义）：投一条 TYPE=3 系统消息 `APPLY|||<anonId>` 给对端。
  // 匿名红线：fromId/toId 与 content 第二段均为 anonId，不含真实 uid / openid。
  async applyDirectChat(fromId: string, peerId: string): Promise<ApplyResult> {
    const init = await this.initiateDirectChat(fromId, peerId);
    if (init.status === 'chat') {
      throw new BizException(30013, '你们已经可以互发私信，无需申请', HttpStatus.BAD_REQUEST);
    }
    if (init.duplicated) {
      throw new BizException(30014, '已发送过私聊申请，等待对方处理', HttpStatus.BAD_REQUEST);
    }
    return { status: init.status === 'passed' ? 'passed' : 'pending' };
  }

  // ===== 私聊设置：接受私聊方式（duoduo chatSetting picker：需要通过申请 / 拒绝所有申请）=====
  async getAcceptMode(anonId: string): Promise<ChatAcceptMode> {
    const row = await this.prisma.appConfig.findUnique({
      where: { key: `${CHAT_ACCEPT_MODE_KEY_PREFIX}${anonId}` },
      select: { value: true },
    });
    return row?.value === CHAT_ACCEPT_REJECT_ALL ? CHAT_ACCEPT_REJECT_ALL : 0;
  }

  async setAcceptMode(anonId: string, mode: unknown): Promise<{ mode: ChatAcceptMode }> {
    if (mode !== 0 && mode !== CHAT_ACCEPT_REJECT_ALL) {
      throw new BizException(30004, '私聊设置无效', HttpStatus.BAD_REQUEST);
    }
    const value = mode as ChatAcceptMode;
    await this.prisma.appConfig.upsert({
      where: { key: `${CHAT_ACCEPT_MODE_KEY_PREFIX}${anonId}` },
      update: { value, updatedBy: anonId },
      create: { key: `${CHAT_ACCEPT_MODE_KEY_PREFIX}${anonId}`, value, updatedBy: anonId },
    });
    return { mode: value };
  }

  // ===== 会话列表（duoduo chatIndex）：树洞匿名 1v1 会话 + 对方匿名画像 =====
  async listAnonSessions(ownerId: string): Promise<AnonSessionVo[]> {
    const sessions = await this.prisma.chatSession.findMany({
      where: { ownerId },
      orderBy: { lastAt: 'desc' },
      take: 100,
    });
    if (sessions.length === 0) return [];
    const peerIds = sessions.map((s) => s.peerId);
    const [profiles, blocks] = await Promise.all([
      this.prisma.anonymousProfile.findMany({
        where: { anonId: { in: peerIds } },
        select: { anonId: true, nickname: true, avatar: true },
      }),
      this.prisma.anonBlock.findMany({
        where: {
          OR: [{ blockerAnonId: ownerId }, { blockedAnonId: ownerId }],
        },
        select: { blockerAnonId: true, blockedAnonId: true },
      }),
    ]);
    const profileMap = new Map(profiles.map((p) => [p.anonId, p]));
    const blockedSet = new Set<string>();
    for (const b of blocks) {
      blockedSet.add(b.blockerAnonId === ownerId ? b.blockedAnonId : b.blockerAnonId);
    }
    return sessions
      .filter((s) => !blockedSet.has(s.peerId))
      .map((s) => {
        const p = profileMap.get(s.peerId);
        return {
          peerId: s.peerId,
          peerNickname: p?.nickname ?? '匿名用户',
          peerAvatar: p?.avatar ?? null,
          lastMessage: s.lastMessage,
          lastAt: s.lastAt.toISOString(),
          unreadCount: s.unreadCount,
        };
      });
  }

  // 清空我的树洞私聊会话列表（duoduo clearChats 语义）：只删 ownerId=anonId 的会话行。
  // 不删消息、不删对端会话（对端再发消息时 upsert 重建我的列表行，历史仍完整保留）。
  async clearAnonSessions(anonId: string): Promise<{ deletedSessions: number }> {
    const sessions = await this.prisma.chatSession.deleteMany({
      where: { ownerId: anonId },
    });
    return { deletedSessions: sessions.count };
  }

  // P24-06 私聊列表左滑删除单个会话：只删 ownerId=anonId + peerId 的一行，不删消息、不删对端会话
  async deleteAnonSession(anonId: string, peerId: string): Promise<{ deleted: boolean }> {
    const peer = peerId?.trim();
    if (!peer) throw new BizException(30004, '会话对象无效', HttpStatus.BAD_REQUEST);
    const res = await this.prisma.chatSession.deleteMany({
      where: { ownerId: anonId, peerId: peer },
    });
    return { deleted: res.count > 0 };
  }

  // 开场白（duoduo getChatPrologue 语义）：对端匿名画像兜底文案 + 预设通用开场白池。
  // 保持匿名画像兜底，不改读 User.introduction（避免把实名公开资料带进匿名会话，去匿名化风险）。
  // 入参收紧（复用 validateHandshakePeer，非匿名标识 30004 拒绝）。
  // 返回 { prologues, prologue }：prologue 保持首条（匿名画像兜底）兼容旧客户端；
  // prologues 为「兜底文案 + 全部预设通用开场白（洗牌）」，前端一次展示 2 条、换一批轮转、点击追加。
  async getPrologue(selfId: string, peerId: string): Promise<{ prologues: string[]; prologue: string }> {
    this.validateHandshakePeer(selfId, peerId);
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId: peerId },
      select: { nickname: true, moodState: true },
    });
    const mood = profile?.moodState?.trim();
    const prologue = mood
      ? `对方最近的心情是「${mood}」，去聊聊吧`
      : profile
        ? `「${profile.nickname}」还没有留下开场白，先和 TA 打个招呼吧`
        : '先和对方打个招呼，开启你们的对话吧';
    // Fisher-Yates 洗牌预设池（匿名池仅公共文案，不含任何用户资料）
    const pool = [...PROLOGUE_PRESETS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const cur = pool[i];
      const swap = pool[j];
      if (cur !== undefined && swap !== undefined) {
        pool[i] = swap;
        pool[j] = cur;
      }
    }
    const prologues = [prologue, ...pool];
    return { prologues, prologue };
  }

  // 握手双方基础校验：对端存在、非自己、双方均为匿名身份（握手只管匿名 1v1 场景）
  private validateHandshakePeer(selfId: string, peerId: string): void {
    if (!peerId || peerId === selfId) {
      throw new BizException(30004, '私聊对象无效', HttpStatus.BAD_REQUEST);
    }
    if (!this.isAnonIdentifier(selfId) || !this.isAnonIdentifier(peerId)) {
      throw new BizException(30004, '私聊握手仅支持匿名身份', HttpStatus.BAD_REQUEST);
    }
  }

  // 同意动作（互相同意 / 回复触发同意共用，逆向无同意按钮）：建 DIRECT 匹配 + 投 PASS_APPLY 系统消息
  private async consentHandshake(consenterId: string, peerId: string): Promise<void> {
    await this.ensureDirectMatch(consenterId, peerId);
    await this.sendHandshakeMessage(consenterId, peerId, 'PASS_APPLY');
  }

  // 建或恢复 DIRECT 匹配（与 treehole.directChat 同一 directKey 约定，保证会话解锁一致）
  private async ensureDirectMatch(a: string, b: string): Promise<void> {
    const directKey = [a, b].sort().join(':');
    await this.prisma.chatMatch.upsert({
      where: { directKey },
      update: { status: MatchStatus.ACTIVE },
      create: {
        anonIdA: a,
        anonIdB: b,
        kind: MatchKind.DIRECT,
        directKey,
        status: MatchStatus.ACTIVE,
        matchedTags: [],
        expireAt: null,
      },
    });
  }

  // 自动同意判定（sendMessage 拦截后调用）：sender 为 APPLY 的被申请方时自动落 PASS_APPLY。
  // 屏蔽中不算（isBlockedEither 优先），返回 false 则维持原 30003 拦截。
  private async autoConsentIfPendingApply(senderId: string, peerId: string): Promise<boolean> {
    if (await this.isBlockedEither(senderId, peerId)) return false;
    const latest = await this.latestHandshake(senderId, peerId);
    if (this.parseHandshakeAction(latest) !== 'APPLY') return false;
    const m = latest!;
    if (m.fromId !== peerId || m.toId !== senderId) return false; // 只认「对端向我申请」的待处理项
    await this.consentHandshake(senderId, peerId);
    return true;
  }

  // 最近一次 1v1 握手系统消息（duoduo TYPE=3；兼容旧版 type='system' 历史数据）
  private async latestHandshake(a: string, b: string): Promise<ChatMessage | null> {
    return this.prisma.chatMessage.findFirst({
      where: {
        type: { in: ['3', 'system'] },
        groupId: null,
        toId: { not: null },
        OR: [
          { fromId: a, toId: b },
          { fromId: b, toId: a },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  // 解析握手动作：兼容三种形态（只取 `split('|||')[0]`，第二段旧 openid / 新 anonId 均不影响判定）——
  // 1) 逆向新协议 TYPE=3：content = `ACTION|||<anonId>`（APPLY / PASS_APPLY；旧数据 `ACTION|||openid` 同样兼容）
  // 2) 旧版 JSON：content = {"action":"APPLY|PASS_APPLY"}（历史消息兼容）
  // 3) 旧 REJECT（仅历史数据，不再生成）：不参与协议判定（视为无握手）
  private parseHandshakeAction(m: ChatMessage | null): HandshakeAction | null {
    if (!m || !m.toId || m.groupId) return null;
    if (m.content.includes('|||')) {
      const action = m.content.split('|||')[0];
      return action === 'APPLY' || action === 'PASS_APPLY' ? action : null;
    }
    try {
      const parsed = JSON.parse(m.content) as { action?: unknown };
      return parsed.action === 'APPLY' || parsed.action === 'PASS_APPLY'
        ? (parsed.action as HandshakeAction)
        : null;
    } catch {
      return null;
    }
  }

  // 投握手系统消息：落库 TYPE=3（type='3'，content = `ACTION|||<anonId>`）+ 双向会话 lastMessage 更新 +
  // 对端未读 +1 + WS 推送（对端在线即见 APPLY / 解锁提示；离线靠会话列表与历史拉取）
  private async sendHandshakeMessage(fromId: string, toId: string, action: HandshakeAction): Promise<MessageVo> {
    const lastMessage = action === 'APPLY' ? '[私聊申请]' : '[已同意私聊]';
    // 逆向协议 content = `ACTION|||token`：第二段写发起方 anonId（匿名红线：不写真实 uid / openid）
    const content = `${action}|||${fromId}`;
    const m = await this.prisma.chatMessage.create({
      data: { fromId, toId, content, type: '3' },
    });
    const toUnread = await this.prisma.$transaction(async (tx) => {
      await tx.chatSession.upsert({
        where: { ownerId_peerId: { ownerId: fromId, peerId: toId } },
        update: { lastMessage, lastAt: m.createdAt },
        create: { ownerId: fromId, peerId: toId, lastMessage, lastAt: m.createdAt, unreadCount: 0 },
      });
      const toSession = await tx.chatSession.upsert({
        where: { ownerId_peerId: { ownerId: toId, peerId: fromId } },
        update: { lastMessage, lastAt: m.createdAt, unreadCount: { increment: 1 } },
        create: { ownerId: toId, peerId: fromId, lastMessage, lastAt: m.createdAt, unreadCount: 1 },
      });
      return toSession.unreadCount;
    });
    try {
      this.gateway.sendToUser(toId, {
        type: 'msg',
        fromId,
        content,
        msgType: '3',
        id: m.id,
        ts: m.createdAt.getTime(),
      });
      this.gateway.sendToUser(toId, {
        type: 'unread-update',
        peerId: fromId,
        unreadCount: toUnread,
        ts: Date.now(),
      });
    } catch {
      /* 推送失败不影响落库 */
    }
    return this.toMsgVo(m);
  }

  // ===== P2-11 群聊消息 =====

  // 发群消息（文字/图片，禁言拦截由调用方 treehole.service 处理）。
  // openid 可选：实名场景（活动群聊 fromId=uid）由调用方传 user.openid 供内容审核，
  // 缺省按树洞匿名链路解析（resolveAnonOpenid）。
  async sendGroupMessage(fromId: string, groupId: string, content: string, type = 'text', openid?: string): Promise<MessageVo> {
    const msgType = type === 'image' ? 'image' : 'text';
    const asyncImageCheck = this.moderation.isImageAsyncEnabled?.() === true;
    if (msgType === 'image') {
      if (!asyncImageCheck) await this.moderation.checkImage(content);
    } else {
      await this.moderation.checkText(content, openid ?? await this.resolveAnonOpenid(fromId));
    }
    const m = await this.prisma.chatMessage.create({
      data: { fromId, toId: null, groupId, content, type: msgType },
    });
    if (asyncImageCheck && msgType === 'image') {
      const mediaOpenid = openid ?? (await this.resolveAnonOpenid(fromId));
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'chat_message',
          bizId: m.id,
          openid: mediaOpenid,
          mediaUrls: [content],
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    // P2-11 实时广播给群房间在线成员（排除发送方，发送方靠前端乐观更新）；离线成员靠历史拉取。
    // 由后端主动广播，不依赖发送方前端 WS 双发，避免发送方 WS 断连时其他人收不到实时推送。
    // payload 带 id（真实 DB id），前端撤回广播靠它匹配。
    try {
      this.gateway.broadcastToRoom(
        `group:${groupId}`,
        {
          type: 'room-msg',
          roomId: `group:${groupId}`,
          id: m.id,
          fromId: m.fromId,
          content: m.content,
          msgType,
          ts: Date.now(),
        },
        m.fromId,
      );
    } catch {
      /* 广播失败不影响落库 */
    }
    return this.toMsgVo(m);
  }

  // 群系统消息：落库 ChatMessage(type='system', fromId='system') + WS 广播给在线成员。
  // actor/target 用 anonId + nick 快照（退群后历史文案仍可显示）；fromId='system' 不含真实 uid（匿名红线）。
  async sendGroupSystemMessage(
    groupId: string,
    action: string,
    actor: { anonId: string; nick: string },
    target?: { anonId: string; nick: string },
    extra?: Record<string, unknown>,
  ): Promise<MessageVo> {
    const content = JSON.stringify({ action, actor, target, extra });
    const m = await this.prisma.chatMessage.create({
      data: { fromId: 'system', toId: null, groupId, content, type: 'system' },
    });
    // 实时广播给群房间在线成员（离线成员靠历史拉取补偿）
    try {
      this.gateway.broadcastToRoom(`group:${groupId}`, {
        type: 'room-msg',
        roomId: `group:${groupId}`,
        fromId: 'system',
        content,
        msgType: 'system',
        ts: Date.now(),
      });
    } catch {
      /* 广播失败不影响落库 */
    }
    return this.toMsgVo(m);
  }

  // 群消息历史（游标分页）
  async listGroupMessages(groupId: string, cursor?: string, limit = 50) {
    const where: Prisma.ChatMessageWhereInput = {
      groupId,
      deletedAt: null,
    };
    const decodedCursor = cursor ? this.decodeGroupMessageCursor(cursor) : null;
    if (decodedCursor?.id) {
      where.OR = [
        { createdAt: { lt: decodedCursor.createdAt } },
        { createdAt: decodedCursor.createdAt, id: { lt: decodedCursor.id } },
      ];
    } else if (decodedCursor) {
      // Legacy clients sent a raw ISO timestamp.
      where.createdAt = { lt: decodedCursor.createdAt };
    }
    const msgs = await this.prisma.chatMessage.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = msgs.length > limit;
    const slice = hasMore ? msgs.slice(0, limit) : msgs;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify({ t: last.createdAt.toISOString(), id: last.id })).toString('base64url')
      : null;
    return {
      list: slice.reverse().map((m) => this.toMsgVo(m)),
      nextCursor,
      hasMore,
    };
  }

  private decodeGroupMessageCursor(cursor: string): { createdAt: Date; id: string | null } | null {
    try {
      const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
        t?: unknown;
        id?: unknown;
      };
      const createdAt = new Date(String(parsed.t ?? ''));
      if (!Number.isNaN(createdAt.getTime()) && typeof parsed.id === 'string' && parsed.id) {
        return { createdAt, id: parsed.id };
      }
    } catch {
      // Fall through to the legacy ISO cursor.
    }
    const legacy = new Date(cursor);
    return Number.isNaN(legacy.getTime()) ? null : { createdAt: legacy, id: null };
  }

  // 撤回消息（仅发送者可撤回，标记 deletedAt）
  async revokeMessage(operatorId: string, messageId: string) {
    const m = await this.prisma.chatMessage.findUnique({ where: { id: messageId } });
    if (!m) throw new BizException(30010, '消息不存在');
    if (m.fromId !== operatorId) throw new BizException(10003, '只能撤回自己的消息', HttpStatus.FORBIDDEN);
    // 撤回时效：仅 2 分钟内的消息可撤（防止事后翻旧账误撤）
    if (Date.now() - m.createdAt.getTime() > REVOKE_WINDOW_MS) {
      throw new BizException(40004, `只能撤回 ${REVOKE_WINDOW_MS / 60000} 分钟内的消息`, HttpStatus.FORBIDDEN);
    }
    if (m.deletedAt) return this.toMsgVo(m);
    const updated = await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date(), content: '[已撤回]' },
    });
    // 清 1v1 双方 ChatSession.lastMessage（会话列表展示用）
    if (!m.groupId && m.toId) {
      try {
        await this.prisma.chatSession.updateMany({
          where: {
            OR: [
              { ownerId: m.fromId, peerId: m.toId },
              { ownerId: m.toId, peerId: m.fromId },
            ],
          },
          data: { lastMessage: '[已撤回]' },
        });
      } catch {
        /* 清 lastMessage 失败不影响撤回落库 */
      }
    }
    // P2-11 撤回实时同步：群消息广播 room 排除操作方；1v1 forward 给 m.toId（对方在线才发，不在线靠历史拉取看到[已撤回]）
    if (m.groupId) {
      try {
        this.gateway.broadcastToRoom(
          `group:${m.groupId}`,
          {
            type: 'room-revoke',
            roomId: `group:${m.groupId}`,
            messageId: m.id,
            ts: Date.now(),
          },
          operatorId,
        );
      } catch {
        /* 广播失败不影响撤回落库 */
      }
    } else if (m.toId) {
      try {
        this.gateway.sendToUser(m.toId, {
          type: 'msg-revoke',
          fromId: m.fromId,
          messageId: m.id,
          ts: Date.now(),
        });
      } catch {
        /* forward 失败不影响撤回落库 */
      }
    }
    return this.toMsgVo(updated);
  }

  private toMsgVo(m: ChatMessage): MessageVo {
    return {
      id: m.id,
      fromId: m.fromId,
      toId: m.toId,
      content: m.deletedAt ? '[已撤回]' : m.content,
      type: m.type,
      duration: m.duration,
      groupId: m.groupId,
      deleted: !!m.deletedAt,
      createdAt: m.createdAt.toISOString(),
    };
  }

  // P24-03 掉马/解冻元数据接入：仅当双方会话解锁记录为 APPROVED 且未过期时，返回对端真实资料卡
  // （仅双方可按各自 anonId 视角查询；不返回真实 uid/openid，避免绕过匿名红线）。
  async getUnlockedPeerRealProfile(
    viewerAnonId: string,
    peerAnonId: string,
  ): Promise<{
    nickname: string;
    avatarUrl: string | null;
    gender: string | null;
    school: string | null;
    mbti: string | null;
    signature: string | null;
  } | null> {
    if (!viewerAnonId || !peerAnonId || viewerAnonId === peerAnonId) return null;
    const pairKey = [viewerAnonId, peerAnonId].sort().join(':');
    const lock = await this.prisma.bottleChatUnlock.findUnique({ where: { pairKey } });
    if (!lock || lock.status !== 'APPROVED') return null;
    if (lock.expireAt && lock.expireAt.getTime() <= Date.now()) return null;
    const profile = await this.prisma.anonymousProfile.findUnique({
      where: { anonId: peerAnonId },
      select: { userId: true },
    });
    if (!profile) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: profile.userId },
      select: { nickname: true, avatarUrl: true, gender: true, school: true, mbti: true, signature: true },
    });
    if (!user) return null;
    return {
      nickname: user.nickname,
      avatarUrl: user.avatarUrl ?? null,
      gender: user.gender ?? null,
      school: user.school ?? null,
      mbti: user.mbti ?? null,
      signature: user.signature ?? null,
    };
  }

  private async canSendDirectMessage(from: string, to: string): Promise<boolean> {
    const fromAnon = this.isAnonIdentifier(from);
    const toAnon = this.isAnonIdentifier(to);
    if (!fromAnon && !toAnon) return true;
    if (!fromAnon || !toAnon) return false;
    const match = await this.prisma.chatMatch.findFirst({
      where: {
        status: MatchStatus.ACTIVE,
        OR: [
          { anonIdA: from, anonIdB: to },
          { anonIdA: to, anonIdB: from },
        ],
      },
      select: { id: true },
    });
    if (!match) return false;
    // P0-16 屏蔽双向隔离（防御纵深，覆盖直调 chat 路径与 WS 网关同源检查）
    return !(await this.isBlockedEither(from, to));
  }

  // P0-16 / P0-27 共用：双向屏蔽判定（任一方向存在 AnonBlock 即隔离）
  private async isBlockedEither(a: string, b: string): Promise<boolean> {
    const blocked = await this.prisma.anonBlock.findFirst({
      where: {
        OR: [
          { blockerAnonId: a, blockedAnonId: b },
          { blockerAnonId: b, blockedAnonId: a },
        ],
      },
      select: { id: true },
    });
    return !!blocked;
  }

  private isAnonIdentifier(id: string): boolean {
    return id.startsWith('anon_');
  }
}
