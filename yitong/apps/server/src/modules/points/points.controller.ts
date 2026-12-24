import { Body, Controller, Get, HttpStatus, Post, Query, Req } from '@nestjs/common';
import { ok } from '../../common/dto/api-response';
import { BizException } from '../../common/exceptions/biz.exception';
import type { AuthenticatedRequest } from '../auth/types';
import { MakeupCheckinDto, PointLedgerQueryDto, ShareTaskDto, AdmireDto, AdmireWallQueryDto } from './dto';
import { PointsService } from './points.service';

@Controller('points')
export class PointsController {
  constructor(private readonly points: PointsService) {}

  // 人品概览：余额 / 今日已得 / 每日上限 / 签到状态 / 补签卡
  @Get('summary')
  async summary(@Req() req: AuthenticatedRequest) {
    return ok(await this.points.getSummary(req.user!.uid));
  }

  // 每日签到（幂等：当日重复调用返回 alreadyCheckedIn=true）
  @Post('checkin')
  async checkin(@Req() req: AuthenticatedRequest) {
    return ok(await this.points.checkin(req.user!.uid));
  }

  // 签到日历（month=YYYY-MM，缺省当月；北京时间）
  @Get('checkin/calendar')
  async calendar(@Query('month') month: string | undefined, @Req() req: AuthenticatedRequest) {
    return ok(await this.points.getCheckinCalendar(req.user!.uid, month));
  }

  // 补签（消耗 1 张补签卡，仅今天之前近 30 天；补签当日不发奖励）
  @Post('checkin/makeup')
  async makeup(@Body() dto: MakeupCheckinDto, @Req() req: AuthenticatedRequest) {
    return ok(await this.points.makeupCheckin(req.user!.uid, dto.date));
  }

  // 每日/一次性任务列表与进度
  @Get('tasks')
  async tasks(@Req() req: AuthenticatedRequest) {
    return ok(await this.points.listTasks(req.user!.uid));
  }

  // 分享任务上报（分享成功后调用；每日首次 +5）
  @Post('tasks/share')
  async share(@Body() dto: ShareTaskDto, @Req() req: AuthenticatedRequest) {
    const uid = req.user!.uid;
    if (!uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
    return ok(await this.points.awardShare(uid, dto.kind ?? 'post', dto.postId));
  }

  // 人品明细（游标分页）
  @Get('ledger')
  async ledger(@Query() q: PointLedgerQueryDto, @Req() req: AuthenticatedRequest) {
    return ok(await this.points.listLedger(req.user!.uid, q.cursor, q.limit ?? 20));
  }

  // P7 人品赞赏（帖子/评论）：余额校验 + 双向流水（ADMIRE / ADMIRE_INCOME）；requestId 幂等
  @Post('admire')
  async admire(@Body() dto: AdmireDto, @Req() req: AuthenticatedRequest) {
    const uid = req.user!.uid;
    if (!uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
    return ok(
      await this.points.admire(uid, dto.targetType, dto.targetId, dto.amount, dto.requestId),
    );
  }

  // P7 赞赏墙：N 人已赞赏 / 共获得 X 人品赞赏 + 赞赏者头像
  @Get('admire/wall')
  async admireWall(@Query() q: AdmireWallQueryDto, @Req() req: AuthenticatedRequest) {
    return ok(await this.points.getAdmireWall(q.targetType, q.targetId, req.user?.uid));
  }
}
