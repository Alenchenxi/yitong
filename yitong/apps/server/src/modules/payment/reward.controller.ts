import { Body, Controller, Get, HttpStatus, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ok } from '../../common/dto/api-response';
import { BizException } from '../../common/exceptions/biz.exception';
import type { AuthenticatedRequest } from '../auth/types';
import { ConfessionService } from '../confession/confession.service';
import {
  PaymentService,
  REWARD_DISCONTINUED_CODE,
  REWARD_DISCONTINUED_MESSAGE,
} from './payment.service';
import { CreateRewardOrderDto } from './dto/reward.dto';

// P0-32 帖子赞赏路由（挂在 posts/:id/* 下，PaymentModule 提供——PaymentModule 已导入 ConfessionModule）：
// - GET  /posts/:id/reward-plans 启用档位（金额服务端按 RewardPlan 算）
// - POST /posts/:id/reward        下单（body 只有 planCode；5/min 限流；WXPAY_V3 通道）
// - GET  /posts/:id/rewarders     赞赏用户列表（游标分页，形态与 P0-31 likers 一致）
// 与 ConfessionController 的 posts/:id/:sub 路由路径互不冲突（子段名不同）。
@Controller()
export class RewardController {
  constructor(
    private readonly payment: PaymentService,
    private readonly confession: ConfessionService,
  ) {}

  // 赞赏档位：P7 人民币赞赏已下线，不再读 RewardPlan 表，直接返回空列表（保留旧路由兼容老客户端）
  @Get('posts/:id/reward-plans')
  async rewardPlans(@Param('id') _id: string) {
    return ok([]);
  }

  // 赞赏下单：按档位服务端计价 → 创建 PaymentOrder（scene=POST_REWARD，channel=WXPAY_V3）
  // → dev mock 直成 / 生产 JSAPI prepay 返回 wxPayParams（wx.requestPayment 原样透传）
  @Throttle({ default: { ttl: 60_000, limit: 5 } }) // 赞赏下单 5/min（与发帖/评论限流习惯一致）
  @Post('posts/:id/reward')
  async createReward(
    @Param('id') id: string,
    @Body() dto: CreateRewardOrderDto,
    @Req() req: Request,
  ) {
    // P7：人民币赞赏下线，拒绝新单返回 50011（历史 PostReward/PaymentOrder 保留不删）
    void id;
    void dto;
    void req;
    throw new BizException(REWARD_DISCONTINUED_CODE, REWARD_DISCONTINUED_MESSAGE, HttpStatus.GONE);
  }

  // 赞赏用户列表（游标分页，赞赏时间倒序；公开资料 + isMe，形态与点赞墙 likers 一致）
  @Get('posts/:id/rewarders')
  async listRewarders(
    @Param('id') id: string,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listRewarders(uid, id, cursor, limit ? Number(limit) : 20));
  }
}
