import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import { ReportDto } from '../../common/dto/report.dto';
import type { AuthenticatedRequest } from '../auth/types';
import { Public } from '../auth/public.decorator';
import { AnonGuard } from '../treehole/anon.guard';
import { AppConfigService } from '../app-config/app-config.service';
import { DriftBottleService } from './drift-bottle.service';
import {
  CreateBottleDto,
  MatchQueryDto,
  PickBottleDto,
  SendBottleMessageDto,
  SetMatchPoolDto,
} from './drift-bottle.dto';

// P23-04 校园漂流瓶 + 匹配池（全部匿名接口：AnonGuard 校验 anonToken，req.user.uid 即 anonId，不含真实 uid）
// 路由前缀 /api/v1/drift-bottle；静态段先于动态段
@Controller('drift-bottle')
export class DriftBottleController {
  constructor(
    private readonly bottle: DriftBottleService,
    private readonly appConfig: AppConfigService,
  ) {}

  // ===== 我的匿名卡 / 匹配池（静态段）=====

  @Public()
  @UseGuards(AnonGuard)
  @Get('profile')
  async getProfile(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.getMyCard(anonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('card/:anonId')
  async getCard(@Param('anonId') targetAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.getCard(anonId, targetAnonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('match/pool')
  async setMatchPool(@Body() dto: SetMatchPoolDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.setMatchPool(anonId, dto.isInPool));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('match')
  async match(@Body() dto: MatchQueryDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.matchPool(anonId, dto ?? {}));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('match/:targetAnonId/chat')
  async openMatchChat(@Param('targetAnonId') targetAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.openMatchChat(anonId, targetAnonId));
  }

  // ===== 我的瓶子 / 会话列表 =====

  @Public()
  @UseGuards(AnonGuard)
  @Get('mine')
  async listMine(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.listMine(anonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('conversations')
  async listConversations(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.listConversations(anonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('im-credential')
  async getImCredential(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.getImCredential(anonId));
  }

  // ===== 瓶聊消息（复用 ChatService 审核/未读/撤回/WS）=====

  @Public()
  @UseGuards(AnonGuard)
  @Get('chats/:peerAnonId/messages')
  async listMessages(
    @Param('peerAnonId') peerAnonId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Req() req?: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.listBottleMessages(anonId, peerAnonId, cursor, parseLimit(limit)));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  @Post('chats/:peerAnonId/messages')
  async sendMessage(
    @Param('peerAnonId') peerAnonId: string,
    @Body() dto: SendBottleMessageDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.sendBottleMessage(anonId, peerAnonId, dto.content, dto.type));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('chats/:peerAnonId/read')
  async readChat(@Param('peerAnonId') peerAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.readBottleChat(anonId, peerAnonId));
  }

  // ===== 扔 / 捞 / 瓶纸详情 / 动作 =====

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('bottles')
  async createBottle(@Body() dto: CreateBottleDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.createBottle(anonId, dto));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('pick')
  async pickBottle(@Body() dto: PickBottleDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.pickBottle(anonId, dto ?? {}));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('bottles/:id')
  async getBottle(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.getBottle(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Delete('bottles/:id')
  async deleteBottle(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.deleteBottle(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('bottles/:id/return')
  async returnBottle(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.returnBottle(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('bottles/:id/keep')
  async keepBottle(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.bottle.keepBottle(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('bottles/:id/report')
  async reportBottle(@Param('id') id: string, @Body() dto: ReportDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.bottle.reportBottle(anonId, id, reason));
  }
}

function parseLimit(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n)) return 50;
  return Math.min(100, Math.max(1, n));
}
