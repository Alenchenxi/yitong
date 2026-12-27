import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ok } from '../../common/dto/api-response';
import { Public } from '../auth/public.decorator';
import type { AuthenticatedRequest } from '../auth/types';
import { CreateMemberVipOrderDto, SaveCosmeticsDto } from './member.dto';
import { MemberService } from './member.service';

// P24-06 会员体系：档位/状态/下单/购买记录/聊天装扮（真实登录态，响应不含 openid）
@Controller('member')
export class MemberController {
  constructor(private readonly member: MemberService) {}

  @Public()
  @Get('plans')
  async plans() {
    return ok(await this.member.getPlans());
  }

  @Get('status')
  async status(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.member.getStatus(uid));
  }

  @Post('order')
  async order(@Body() dto: CreateMemberVipOrderDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.member.createOrder(uid, dto));
  }

  @Get('orders')
  async orders(
    @Req() req: Request,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.member.listOrders(uid, parsePositiveInt(page, 1), parsePositiveInt(pageSize, 20)));
  }

  @Get('cosmetics')
  async cosmetics(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.member.getCosmetics(uid));
  }

  @Post('cosmetics')
  async saveCosmetics(@Body() dto: SaveCosmeticsDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.member.saveCosmetics(uid, dto));
  }
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
