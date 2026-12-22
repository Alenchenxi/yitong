import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import { BizException } from '../../common/exceptions/biz.exception';
import type { AuthenticatedRequest } from '../auth/types';
import { Public } from '../auth/public.decorator';
import { AnonGuard } from '../treehole/anon.guard';
import { ChatService } from './chat.service';
import { ImService } from './im.service';
import { ChatPeerDto } from './dto/chat-peer.dto';
import { ChatQueryDto } from './dto/chat-query.dto';
import { SendMessageDto } from './dto/send-message.dto';

// 聊天接口：IM 凭证签发 + 消息收发（落库）+ 历史拉取 + 会话列表。
// 实时传输由 MobileIMSDK 服务端承担（ImService 签证），消息持久化在 NestJS 侧。
@Controller('chat')
export class ChatController {
  constructor(
    private readonly im: ImService,
    private readonly chat: ChatService,
  ) {}

  // 换取 IM 登录凭证（loginUserId=uid；树洞匿名由 treehole 模块用 anonId 调 ImService）
  @Post('token')
  async token(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user?.uid;
    if (!uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
    return ok(await this.im.getImCredential(uid));
  }

  @Post('messages')
  async send(@Body() dto: SendMessageDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user?.uid;
    if (!uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
    return ok(await this.chat.sendMessage(uid, dto.peerId, dto.content, dto.type, dto.duration));
  }

  @Get('messages')
  async list(@Query() q: ChatQueryDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user?.uid;
    if (!uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
    return ok(await this.chat.listMessages(uid, q.peerId, q.cursor, clampLimit(q.limit, 50, 1, 100)));
  }

  @Get('sessions')
  async sessions(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user?.uid;
    if (!uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
    return ok(await this.chat.listSessions(uid));
  }

  // ===== P0-27 私聊握手协议 + 已读回执 + 开场白（树洞匿名场景，anonToken 鉴权） =====
  // AnonGuard 把 anonId 挂到 req.user.uid（与 treehole 控制器同一约定），接口拿不到真实 uid（匿名红线）。

  // 发起私聊申请（未匹配用户主动私聊场景）：投 APPLY 系统消息给对端
  // P0-27 返工加固：申请接口限流 5/min（与 treehole 匿名发帖同档，防高频骚扰）
  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('apply')
  async apply(@Body() dto: ChatPeerDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.chat.applyDirectChat(anonId, dto.peerId));
  }

  // 同意私聊申请：落 PASS_APPLY 系统消息 + 建 DIRECT 匹配（双方会话解锁）
  @Public()
  @UseGuards(AnonGuard)
  @Post('pass-apply')
  async passApply(@Body() dto: ChatPeerDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.chat.passApply(anonId, dto.peerId));
  }

  // 拒绝私聊申请：落 REJECT 系统消息（不建匹配，申请方发送仍被拦）
  @Public()
  @UseGuards(AnonGuard)
  @Post('reject-apply')
  async rejectApply(@Body() dto: ChatPeerDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.chat.rejectApply(anonId, dto.peerId));
  }

  // 已读回执：进入会话拉历史时上报——对端会话 unread 清零记 peerReadAt，WS 推 'read-update' 给对端
  @Public()
  @UseGuards(AnonGuard)
  @Post('read')
  async read(@Body() dto: ChatPeerDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.chat.markRead(anonId, dto.peerId));
  }

  // 开场白（duoduo getChatPrologue 语义）：{ prologues, prologue }，prologue 为首条兜底文案兼容旧客户端
  @Public()
  @UseGuards(AnonGuard)
  @Get('prologue')
  async prologue(@Query('peerId') peerId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.chat.getPrologue(anonId, peerId));
  }
}

function clampLimit(raw: number | undefined, fallback: number, min: number, max: number) {
  const n = raw;
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n as number));
}
