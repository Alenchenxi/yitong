import { Body, Controller, Delete, Get, HttpStatus, Optional, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ok } from '../../common/dto/api-response';
import { ReportDto } from '../../common/dto/report.dto';
import { BizException } from '../../common/exceptions/biz.exception';
import type { AuthenticatedRequest } from '../auth/types';
import { AppConfigService } from '../app-config/app-config.service';
import { NotificationService, type NotificationCategory } from './notification.service';

const NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = ['apply', 'system', 'order', 'interact'];

@Controller('notifications')
export class NotificationController {
  constructor(
    private readonly notification: NotificationService,
    @Optional() private readonly appConfig?: AppConfigService,
  ) {}

  @Get('subscribe-templates')
  async subscribeTemplates() {
    return ok(await this.notification.getSubscribeTemplates());
  }

  // M4-01 各分类未读数（供前端 tab 角标）
  @Get('unread-counts')
  async unreadCounts(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.notification.unreadCountByCategory(uid));
  }

  @Get()
  async list(
    @Query('unreadOnly') unreadOnly?: string,
    @Query('category') category?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Req() req?: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    const cat = NOTIFICATION_CATEGORIES.find((c) => c === category);
    return ok(
      await this.notification.list(
        uid,
        unreadOnly === '1',
        parsePositiveInt(page, 1, 1, 10_000),
        parsePositiveInt(pageSize, 20, 1, 50),
        cat,
      ),
    );
  }

  // P9 帖子动态列表（追踪/马住帖 + 新增评论数）
  @Get('tracked-posts')
  async trackedPosts(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Req() req?: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(
      await this.notification.listTrackedPosts(
        uid,
        parsePositiveInt(page, 1, 1, 10_000),
        parsePositiveInt(pageSize, 20, 1, 50),
      ),
    );
  }

  @Post(':id/read')
  async markRead(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.notification.markRead(id, uid));
  }

  // P26-W3 通知长按举报：复用统一举报原因配置，落 ModerationRecord（targetType=notification）
  @Post(':id/report')
  async reportNotification(
    @Param('id') id: string,
    @Body() dto: ReportDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    const reason = this.appConfig ? await this.appConfig.resolveReportReason(dto) : dto.reason;
    return ok(await this.notification.reportNotification(uid, id, reason));
  }

  // P26-W3 通知长按删除：仅允许删除自己的通知
  @Delete(':id')
  async removeNotification(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.notification.removeNotification(uid, id));
  }

  @Post('read-all')
  async markAllRead(@Query('category') category?: string, @Req() req?: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    // 返工（顺手）：显式传入非法 category 时必须拒绝（400），避免误当全局已读执行
    let cat: NotificationCategory | undefined;
    if (category !== undefined && category !== '') {
      cat = NOTIFICATION_CATEGORIES.find((c) => c === category);
      if (!cat) throw new BizException(40000, '通知分类非法', HttpStatus.BAD_REQUEST);
    }
    return ok(await this.notification.markAllRead(uid, cat));
  }
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number) {
  const n = Number(raw);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
