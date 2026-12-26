import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { FollowListQueryDto } from './dto/follow-list-query.dto';
import { UpdateVisitIncognitoDto } from './dto/update-visit-incognito.dto';
import { FollowService } from './follow.service';
import { AppConfigService } from '../app-config/app-config.service';
import { ReportDto } from '../../common/dto/report.dto';

@Controller('users')
export class FollowController {
  constructor(
    private readonly follow: FollowService,
    private readonly appConfig: AppConfigService,
  ) {}

  // ===== 静态段路由（me）— 必须排在 :id 动态段前，否则被 :id 捕走 =====
  // P1-09 我的关注列表
  @Get('me/following')
  async myFollowing(@Req() req: Request, @Query() q: FollowListQueryDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.listFollowing(uid, q.page ?? 1, q.pageSize ?? 30));
  }

  // P1-09 我的粉丝列表
  @Get('me/followers')
  async myFollowers(@Req() req: Request, @Query() q: FollowListQueryDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.listFollowers(uid, q.page ?? 1, q.pageSize ?? 30));
  }

  // P12 我的最近访客列表
  @Get('me/visitors')
  async myVisitors(@Req() req: Request, @Query() q: FollowListQueryDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.listMyVisitors(uid, q.page ?? 1, q.pageSize ?? 20));
  }

  // P12 我的拉黑列表
  @Get('me/blocks')
  async myBlocks(@Req() req: Request, @Query() q: FollowListQueryDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.listBlocks(uid, q.page ?? 1, q.pageSize ?? 30));
  }

  // P21-06 隐身访问开关：读取 / 设置（登录用户，服务端持久化）
  @Get('me/visit-incognito')
  async visitIncognito(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.getVisitIncognito(uid));
  }

  @Put('me/visit-incognito')
  async setVisitIncognito(@Req() req: Request, @Body() dto: UpdateVisitIncognitoDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.setVisitIncognito(uid, dto.enabled));
  }

  // ===== 动态段路由 =====
  // P2-55 表白墙实名用户主页
  @Get(':id/profile')
  async profile(
    @Param('id') id: string,
    @Query() q: FollowListQueryDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.getProfile(uid, id, q.page ?? 1, q.pageSize ?? 20));
  }

  // 关注/取关 toggle
  @Post(':id/follow')
  async toggle(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.toggle(uid, id));
  }

  // P12 拉黑 / 取消拉黑
  @Post(':id/block')
  async block(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.block(uid, id));
  }

  @Delete(':id/block')
  async unblock(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.unblock(uid, id));
  }

  // P13 举报用户（写 ModerationRecord，targetType=user，仅平台管理端可处理）
  @Post(':id/report')
  async report(@Param('id') id: string, @Body() dto: ReportDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.follow.reportUser(uid, id, reason));
  }

  // 查关注状态
  @Get(':id/following')
  async isFollowing(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.follow.isFollowing(uid, id));
  }

  // P1-09 指定用户的关注列表
  @Get(':id/follow-list')
  async userFollowing(@Param('id') id: string, @Query() q: FollowListQueryDto) {
    return ok(await this.follow.listFollowing(id, q.page ?? 1, q.pageSize ?? 30));
  }

  // P1-09 指定用户的粉丝列表
  @Get(':id/follower-list')
  async userFollowers(@Param('id') id: string, @Query() q: FollowListQueryDto) {
    return ok(await this.follow.listFollowers(id, q.page ?? 1, q.pageSize ?? 30));
  }
}
