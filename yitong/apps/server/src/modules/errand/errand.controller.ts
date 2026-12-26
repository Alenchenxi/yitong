import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { ErrandAddressService } from './errand-address.service';
import { ErrandService } from './errand.service';
import {
  ApplyErrandRunnerDto,
  CancelErrandOrderDto,
  CloseErrandOrderDto,
  CreateErrandAddressDto,
  CreateErrandOrderDto,
  ListErrandHallQueryDto,
  ListMyErrandQueryDto,
  QuoteErrandPriceDto,
  QuoteErrandPriceQueryDto,
  SubmitErrandImageDto,
  ToggleErrandRunnerDto,
  UpdateErrandAddressDto,
  WithdrawErrandDto,
} from './errand.dto';
import { ErrandRunnerService } from './errand-runner.service';
import { ErrandWalletService } from './errand-wallet.service';

// P22-04 跑腿悬赏（对齐逆向 packagesPao + 飞书功能清单）
// 路由前缀 /api/v1/errand；静态段（price/runner/addresses/wallet/hall/mine/active-count）先于动态段
@Controller('errand')
export class ErrandController {
  constructor(
    private readonly errand: ErrandService,
    private readonly runner: ErrandRunnerService,
    private readonly addresses: ErrandAddressService,
    private readonly wallet: ErrandWalletService,
  ) {}

  // ===== 计价（服务端算价，不信前端）=====

  @Get('price')
  async quoteGet(@Req() req: AuthenticatedRequest, @Query() query: QuoteErrandPriceQueryDto) {
    return ok(await this.errand.quoteFromQuery(req.user!.uid, query));
  }

  @Post('price')
  async quotePost(@Req() req: AuthenticatedRequest, @Body() dto: QuoteErrandPriceDto) {
    return ok(await this.errand.quoteFromDto(req.user!.uid, dto));
  }

  // ===== 跑者入驻 =====

  @Get('runner/agreement')
  agreement() {
    return ok(this.runner.getAgreement());
  }

  @Get('runner/me')
  async runnerMe(@Req() req: AuthenticatedRequest) {
    return ok(await this.runner.me(req.user!.uid));
  }

  @Post('runner/apply')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async runnerApply(@Req() req: AuthenticatedRequest, @Body() dto: ApplyErrandRunnerDto) {
    return ok(await this.runner.apply(req.user!.uid, dto));
  }

  @Put('runner/toggle')
  async runnerToggle(@Req() req: AuthenticatedRequest, @Body() dto: ToggleErrandRunnerDto) {
    return ok(await this.runner.toggle(req.user!.uid, dto.enabled));
  }

  // ===== 地址簿 =====

  @Get('addresses')
  async listAddresses(@Req() req: AuthenticatedRequest) {
    return ok(await this.addresses.list(req.user!.uid));
  }

  @Post('addresses')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async createAddress(@Req() req: AuthenticatedRequest, @Body() dto: CreateErrandAddressDto) {
    return ok(await this.addresses.create(req.user!.uid, dto));
  }

  @Put('addresses/:id')
  async updateAddress(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateErrandAddressDto,
  ) {
    return ok(await this.addresses.update(req.user!.uid, id, dto));
  }

  @Put('addresses/:id/default')
  async setDefaultAddress(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.addresses.setDefault(req.user!.uid, id));
  }

  @Delete('addresses/:id')
  async removeAddress(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.addresses.remove(req.user!.uid, id));
  }

  // ===== 钱包 =====

  @Get('wallet')
  async getWallet(@Req() req: AuthenticatedRequest) {
    return ok(await this.wallet.getWallet(req.user!.uid));
  }

  @Get('wallet/logs')
  async walletLogs(
    @Req() req: AuthenticatedRequest,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string,
  ) {
    return ok(
      await this.wallet.listLogs(req.user!.uid, {
        cursor,
        limit: limit ? Number(limit) : undefined,
        type,
      }),
    );
  }

  @Post('wallet/withdraw')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async withdraw(@Req() req: AuthenticatedRequest, @Body() dto: WithdrawErrandDto) {
    return ok(await this.wallet.withdraw(req.user!.uid, dto.amount));
  }

  @Post('wallet/withdraw/:logId/retry')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async retryWithdraw(@Req() req: AuthenticatedRequest, @Param('logId') logId: string) {
    return ok(await this.wallet.retryWithdraw(req.user!.uid, logId));
  }

  // ===== 任务大厅 / 我的 =====

  @Get('hall')
  async hall(@Req() req: AuthenticatedRequest, @Query() query: ListErrandHallQueryDto) {
    return ok(await this.errand.hall(req.user!.uid, query));
  }

  @Get('mine')
  async mine(@Req() req: AuthenticatedRequest, @Query() query: ListMyErrandQueryDto) {
    return ok(await this.errand.listMine(req.user!.uid, query));
  }

  @Get('active-count')
  async activeCount(@Req() req: AuthenticatedRequest) {
    return ok(await this.errand.activeCount(req.user!.uid));
  }

  // ===== 订单 =====

  @Post('orders')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async createOrder(@Req() req: AuthenticatedRequest, @Body() dto: CreateErrandOrderDto) {
    return ok(await this.errand.createOrder(req.user!.uid, dto));
  }

  @Get('orders/:id')
  async detail(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.errand.getDetail(req.user!.uid, id));
  }

  @Post('orders/:id/pay')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async pay(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.errand.payOrder(req.user!.uid, id));
  }

  @Post('orders/:id/cancel')
  async cancel(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: CancelErrandOrderDto,
  ) {
    return ok(await this.errand.cancelOrder(req.user!.uid, id, dto.reason));
  }

  @Post('orders/:id/take')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async take(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.errand.takeOrder(req.user!.uid, id));
  }

  @Post('orders/:id/pickup')
  async pickUp(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: SubmitErrandImageDto,
  ) {
    return ok(await this.errand.pickUp(req.user!.uid, id, dto.image));
  }

  @Post('orders/:id/deliver')
  async deliver(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: SubmitErrandImageDto,
  ) {
    return ok(await this.errand.deliver(req.user!.uid, id, dto.image));
  }

  @Post('orders/:id/confirm')
  async confirm(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.errand.confirmOrder(req.user!.uid, id));
  }

  @Post('orders/:id/close')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async close(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: CloseErrandOrderDto,
  ) {
    return ok(await this.errand.requestClose(req.user!.uid, id, dto.reason, dto.image));
  }

  @Get('orders/:id/contact')
  async contact(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.errand.getContact(req.user!.uid, id));
  }
}
