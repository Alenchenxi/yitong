import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { Public } from '../auth/public.decorator';
import { AnonGuard } from '../treehole/anon.guard';
import { BottleUnlockService } from './bottle-unlock.service';
import { AcceptUnlockDto, PerpetuateUnlockDto } from './qiubo.dto';

// P24-03 掉马 / 解冻（匿名会话双方均以 AnonGuard 的 anonId 操作；输出不含真实 uid）
@Controller('drift-bottle')
export class BottleUnlockController {
  constructor(private readonly unlock: BottleUnlockService) {}

  @Public()
  @UseGuards(AnonGuard)
  @Get('chats/:peerAnonId/unlock')
  async getUnlockStatus(@Param('peerAnonId') peerAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.unlock.getStatus(anonId, peerAnonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('chats/:peerAnonId/unlock/request')
  async requestUnlock(@Param('peerAnonId') peerAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.unlock.requestUnlock(anonId, peerAnonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('chats/:peerAnonId/unlock/respond')
  async respondUnlock(
    @Param('peerAnonId') peerAnonId: string,
    @Body() dto: AcceptUnlockDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.unlock.respondUnlock(anonId, peerAnonId, dto.accept));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('chats/:peerAnonId/perpetuate')
  async perpetuate(
    @Param('peerAnonId') peerAnonId: string,
    @Body() dto: PerpetuateUnlockDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.unlock.perpetuateChatRoom(anonId, peerAnonId, dto?.requestId));
  }
}
