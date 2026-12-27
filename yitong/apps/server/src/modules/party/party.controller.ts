import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import { BizException } from '../../common/exceptions/biz.exception';
import type { AuthenticatedRequest } from '../auth/types';
import { AppConfigService } from '../app-config/app-config.service';
import {
  CreatePartyCommentDto,
  CreatePartyDto,
  CreatePartySupplementDto,
  ExpelMemberDto,
  JoinPartyDto,
  ListJoinedPartiesDto,
  ListPartiesDto,
  ReportDto,
  SendPartyChatDto,
  UpdatePartyChatFormDto,
  UpdatePartyDto,
  UpdatePartySupplementDto,
} from './dto';
import { PartyService } from './party.service';

// P10 攒局全套（对齐逆向 pages/party + packagesParty）
// 静态段路由（tags/banner/stats/joined/messages）必须先于动态段 :id 注册
@Controller('parties')
export class PartyController {
  constructor(
    private readonly party: PartyService,
    private readonly appConfig: AppConfigService,
  ) {}

  // ===== 静态段路由 =====

  @Get()
  async list(@Req() req: AuthenticatedRequest, @Query() query: ListPartiesDto) {
    return ok(await this.party.list(req.user!.uid, query));
  }

  @Get('tags')
  async tags(@Req() req: AuthenticatedRequest, @Query('communityId') communityId?: string) {
    return ok(await this.party.getMeta(req.user!.uid, communityId));
  }

  @Get('banner')
  async banner() {
    return ok(await this.party.getBanner());
  }

  @Get('stats')
  async stats(@Req() req: AuthenticatedRequest, @Query('communityId') communityId?: string) {
    return ok(await this.party.getStats(req.user!.uid, communityId));
  }

  @Get('joined')
  async joined(@Req() req: AuthenticatedRequest, @Query() query: ListJoinedPartiesDto) {
    return ok(await this.party.listJoined(req.user!.uid, query));
  }

  @Get('messages')
  async messages(@Req() req: AuthenticatedRequest) {
    return ok(await this.party.listMessages(req.user!.uid));
  }

  @Post('messages/read-all')
  async readAllMessages(@Req() req: AuthenticatedRequest) {
    return ok(await this.party.readAllMessages(req.user!.uid));
  }

  @Post('messages/:partyId/read')
  async readPartyMessages(@Req() req: AuthenticatedRequest, @Param('partyId') partyId: string) {
    return ok(await this.party.readPartyMessages(req.user!.uid, partyId));
  }

  // P24-07b 用户级攒局消息提示方式（DOT 红点 / NUM 数字 / NONE 不显示）
  @Get('chat-form')
  async getChatForm(@Req() req: AuthenticatedRequest) {
    return ok(await this.party.getChatForm(req.user!.uid));
  }

  @Put('chat-form')
  async updateChatForm(@Req() req: AuthenticatedRequest, @Body() dto: UpdatePartyChatFormDto) {
    return ok(await this.party.updateChatForm(req.user!.uid, dto.chatForm));
  }

  @Post()
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async create(@Req() req: AuthenticatedRequest, @Body() dto: CreatePartyDto) {
    return ok(await this.party.create(req.user!.uid, dto));
  }

  // ===== 动态段路由 =====

  @Get(':id')
  async detail(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.party.detail(req.user!.uid, id));
  }

  @Put(':id')
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdatePartyDto,
  ) {
    return ok(await this.party.update(req.user!.uid, id, dto));
  }

  @Post(':id/join')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async join(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: JoinPartyDto,
  ) {
    return ok(await this.party.join(req.user!.uid, id, dto));
  }

  @Post(':id/exit')
  async exit(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.party.exit(req.user!.uid, id));
  }

  @Post(':id/expel')
  async expel(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: ExpelMemberDto,
  ) {
    return ok(await this.party.expel(req.user!.uid, id, dto.seatNo));
  }

  @Post(':id/start')
  async start(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.party.start(req.user!.uid, id));
  }

  @Post(':id/disband')
  async disband(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.party.disband(req.user!.uid, id));
  }

  @Post(':id/refresh')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async refresh(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.party.refresh(req.user!.uid, id));
  }

  @Post(':id/report')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  async report(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: ReportDto,
  ) {
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.party.report(req.user!.uid, id, reason));
  }

  // ===== 公开讨论 =====

  @Get(':id/comments')
  async comments(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.party.listComments(req.user!.uid, id));
  }

  @Post(':id/comments')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async createComment(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: CreatePartyCommentDto,
  ) {
    return ok(await this.party.createComment(req.user!.uid, id, dto));
  }

  @Delete(':id/comments/:commentId')
  async deleteComment(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
  ) {
    return ok(await this.party.deleteComment(req.user!.uid, id, commentId));
  }

  // ===== P27 多条「补充」内容 =====

  @Get(':id/supplements')
  async listSupplements(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.party.listSupplements(req.user!.uid, id));
  }

  @Post(':id/supplements')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async createSupplement(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: CreatePartySupplementDto,
  ) {
    return ok(await this.party.createSupplement(req.user!.uid, id, dto));
  }

  @Put(':id/supplements/:supplementId')
  async updateSupplement(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('supplementId') supplementId: string,
    @Body() dto: UpdatePartySupplementDto,
  ) {
    return ok(await this.party.updateSupplement(req.user!.uid, id, supplementId, dto));
  }

  @Delete(':id/supplements/:supplementId')
  async deleteSupplement(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('supplementId') supplementId: string,
  ) {
    return ok(await this.party.deleteSupplement(req.user!.uid, id, supplementId));
  }

  // ===== 局内私聊 =====

  @Get(':id/chat/messages')
  async listChat(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('cursor') cursor?: string,
  ) {
    if (!req.user?.uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
    return ok(await this.party.listChat(req.user.uid, id, cursor));
  }

  @Post(':id/chat/messages')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async sendChat(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: SendPartyChatDto,
  ) {
    return ok(await this.party.sendChat(req.user!.uid, id, dto));
  }
}
