import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { AdminGuard } from '../auth/admin.guard';
import { RequireAdminPermission } from '../admin/admin-access.decorator';
import { ADMIN_PERMISSIONS } from '../admin/admin-permissions';
import { ErrandAdminService } from './errand-admin.service';
import {
  ListAdminErrandOrdersDto,
  ListAdminErrandRunnersDto,
  ReviewErrandCloseDto,
  ReviewErrandRunnerDto,
  TakedownErrandOrderDto,
  UpdateErrandPricingDto,
} from './errand.dto';

// P22-04 跑腿管理端：权限 errand.manage（平台管理员默认拥有）+ 管理员审计
@Controller('admin/errand')
@UseGuards(AdminGuard)
@RequireAdminPermission(ADMIN_PERMISSIONS.ERRAND_MANAGE)
export class ErrandAdminController {
  constructor(private readonly admin: ErrandAdminService) {}

  @Get('orders')
  async listOrders(@Query() query: ListAdminErrandOrdersDto) {
    return ok(await this.admin.listOrders(query));
  }

  @Get('orders/:id')
  async getOrder(@Param('id') id: string) {
    return ok(await this.admin.getOrder(id));
  }

  @Post('orders/:id/takedown')
  async takedownOrder(
    @Param('id') id: string,
    @Body() dto: TakedownErrandOrderDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return ok(await this.admin.takedownOrder(req.adminAccess!, id, dto.reason));
  }

  @Post('orders/:id/close-review')
  async reviewClose(
    @Param('id') id: string,
    @Body() dto: ReviewErrandCloseDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return ok(await this.admin.reviewClose(req.adminAccess!, id, dto));
  }

  @Get('runners')
  async listRunners(@Query() query: ListAdminErrandRunnersDto) {
    return ok(await this.admin.listRunners(query));
  }

  @Post('runners/:id/review')
  async reviewRunner(
    @Param('id') id: string,
    @Body() dto: ReviewErrandRunnerDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return ok(await this.admin.reviewRunner(req.adminAccess!, id, dto));
  }

  @Get('pricing')
  async getPricing() {
    return ok(await this.admin.getPricing());
  }

  @Put('pricing')
  async updatePricing(@Body() dto: UpdateErrandPricingDto, @Req() req: AuthenticatedRequest) {
    return ok(await this.admin.updatePricing(req.adminAccess!, dto));
  }
}
