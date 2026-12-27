import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { BottleWalletService } from './bottle-wallet.service';
import { ClaimBottleTaskDto } from './bottle-wallet.dto';

// P24-03 漂流瓶钱包 / 充值历史 / 任务（真实登录态：默认 JwtAuthGuard，响应不含 uid/openid）
@Controller('drift-bottle/wallet')
export class BottleWalletController {
  constructor(private readonly wallet: BottleWalletService) {}

  // 账号页聚合：余额 / 套餐 / 充值历史首页 / 任务列表 / 客服 / 协议文案 / 会员状态
  @Get('account')
  async getAccount(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.wallet.getAccount(uid));
  }

  @Get('packages')
  async getPackages() {
    return ok(await this.wallet.getPackages());
  }

  @Get('recharge-history')
  async getRechargeHistory(
    @Req() req: Request,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    const n = Number(limit);
    return ok(await this.wallet.getRechargeHistory(uid, cursor, Number.isInteger(n) ? n : 20));
  }

  @Get('tasks')
  async getTasks(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.wallet.getTasks(uid));
  }

  @Post('tasks/claim')
  async claimTask(@Body() dto: ClaimBottleTaskDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.wallet.claimTask(uid, dto.taskCode));
  }
}
