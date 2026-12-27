import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { QiuboService } from './qiubo.service';
import {
  ApplaudQiuBoDto,
  GuessQiuBoDto,
  ReportQiuBoMessageDto,
  SearchQiuBoDto,
  SendQiuBoDto,
  SetQiuBoCodeDto,
} from './qiubo.dto';

// P24-03 秋波暗号（真实登录态：默认 JwtAuthGuard；所有输出匿名卡 + 暗号，不返回真实 uid/openid）
// 路由前缀 /api/v1/drift-bottle/qiubo；静态段先于动态段
@Controller('drift-bottle/qiubo')
export class QiuboController {
  constructor(private readonly qiubo: QiuboService) {}

  @Get('config')
  async getConfig() {
    return ok(await this.qiubo.getConfig());
  }

  // setMyQiuboCode：设置暗号（唯一且不可修改）
  @Post('code')
  async setMyCode(@Body() dto: SetQiuBoCodeDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.setMyQiuboCode(uid, dto));
  }

  // signMyCode：我的暗号 + 匿名卡 + 海报文案数据 + 未读数
  @Get('code/mine')
  async myCode(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.getMyCode(uid));
  }

  @Get('search')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async search(@Req() req: Request, @Query('keyword') keyword = '') {
    const uid = (req as AuthenticatedRequest).user!.uid;
    if (!keyword.trim() || keyword.trim().length > 32) {
      return ok({ list: [], total: 0 });
    }
    return ok(await this.qiubo.searchQiuBoCode(uid, { keyword }));
  }

  @Post('search')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async searchPost(@Body() dto: SearchQiuBoDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.searchQiuBoCode(uid, dto));
  }

  @Post('send')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async send(@Body() dto: SendQiuBoDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.sendQiuBo(uid, dto));
  }

  @Post('messages/:messageId/withdraw')
  async withdraw(@Param('messageId') messageId: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.withdrawQiubo(uid, messageId));
  }

  @Get('received')
  async received(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.receivedQiuBoList(uid));
  }

  @Get('unread')
  async unread(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.unreadCount(uid));
  }

  @Post('read')
  async markRead(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.markAllRead(uid));
  }

  @Post('guess')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async guess(@Body() dto: GuessQiuBoDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.guessCode(uid, dto));
  }

  @Post('applaud')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async applaud(@Body() dto: ApplaudQiuBoDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.applaud(uid, dto));
  }

  @Get('leaderboard/types')
  async leaderboardTypes() {
    return ok(this.qiubo.leaderboardTypes());
  }

  @Get('leaderboard')
  async leaderboard(
    @Req() req: Request,
    @Query('type') type?: string,
    @Query('limit') limit?: string,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.leaderboard(uid, type, limit));
  }

  @Get('statistics')
  async statistics() {
    return ok(await this.qiubo.statistics());
  }

  @Get('records')
  async records(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.records(uid));
  }

  @Post('report')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async report(@Body() dto: ReportQiuBoMessageDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.qiubo.reportMessage(uid, dto));
  }
}
