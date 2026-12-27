import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { Public } from '../auth/public.decorator';
import { AnonGuard } from '../treehole/anon.guard';
import { BottleMatchService } from './bottle-match.service';
import { BottleFlyService } from './bottle-fly.service';
import {
  BeforeMatchDto,
  ExchangeFlyCardDto,
  ExpandMatchScopeDto,
  InitMatchDto,
  MatchRecordDto,
} from './bottle-match.dto';

// P24-03 漂流瓶匹配状态机 + 跨校 flyGroup（全部匿名态：AnonGuard，仅 anonId）
// 兼容保留既有同步匹配池接口（drift-bottle.controller.ts 的 match/pool、match、match/:id/chat）
@Controller('drift-bottle')
export class BottleMatchController {
  constructor(
    private readonly match: BottleMatchService,
    private readonly fly: BottleFlyService,
  ) {}

  // ===== 匹配配置 / 快问快答前检查 =====
  @Public()
  @UseGuards(AnonGuard)
  @Get('match/config')
  async getConfig(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.match.getConfig(anonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('match/before')
  async beforeMatch(@Body() dto: BeforeMatchDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.match.beforeMatch(anonId, dto ?? {}));
  }

  // ===== 匹配状态机 =====
  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 12 } })
  @Post('match/init')
  async initMatch(@Body() dto: InitMatchDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.match.initMatch(anonId, dto));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('match/start')
  async startMatch(@Body() dto: MatchRecordDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.match.startMatch(anonId, dto.recordId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('match/state/:recordId')
  async getMatchState(@Param('recordId') recordId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.match.getMatchState(anonId, recordId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('match/abort')
  async abortMatch(@Body() dto: MatchRecordDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.match.abortMatch(anonId, dto.recordId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('match/expand')
  async expandMatchScope(@Body() dto: ExpandMatchScopeDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.match.expandMatchScope(anonId, dto.recordId, dto.requestId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('match/chat')
  async creatChat(@Body() dto: MatchRecordDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.match.creatChat(anonId, dto.recordId));
  }

  // ===== 跨校 flyGroup：可飞学校 / 条件 / 飞行卡兑换 =====
  @Public()
  @UseGuards(AnonGuard)
  @Get('fly/status')
  async flyStatus(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.fly.getStatus(anonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('fly/schools')
  async flySchools(@Req() req: Request, @Query('detail') detail?: string) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    if (detail === '1' || detail === 'true') return ok(await this.fly.getStatus(anonId));
    return ok(await this.fly.getSchools(anonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('fly/exchange')
  async exchangeFlyCard(@Body() dto: ExchangeFlyCardDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.fly.exchangeFlyCard(anonId, dto ?? {}));
  }
}
