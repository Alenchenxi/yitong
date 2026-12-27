import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import {
  ActivityFeedQueryDto,
  AttachSocietyPostDto,
  CreateSocietyDto,
  ListSocietyPostsDto,
  ListSocietiesDto,
  ManagedSocietiesQueryDto,
  SocietyLeaderboardDto,
  SocietyLoginDto,
  SocietyLoginListDto,
  SocietyRandomDto,
  SocietyStreamQueryDto,
  TrackSocietyDto,
  UpdateSocietyDto,
} from './dto';
import { SocietyService } from './society.service';

// P11 社团 + 社团活动（对齐逆向 packagesA/society：index / search / leaderboard / homepage / login）
@Controller('societies')
export class SocietyController {
  constructor(private readonly society: SocietyService) {}

  // ===== 静态段路由（必须先于 :id） =====

  @Get()
  async list(@Req() req: AuthenticatedRequest, @Query() query: ListSocietiesDto) {
    return ok(await this.society.list(req.user!.uid, query));
  }

  @Get('tags')
  async tags(@Req() req: AuthenticatedRequest, @Query('communityId') communityId?: string) {
    return ok(await this.society.tags(req.user!.uid, communityId));
  }

  @Get('tracked')
  async tracked(@Req() req: AuthenticatedRequest, @Query('communityId') communityId?: string) {
    return ok(await this.society.tracked(req.user!.uid, communityId));
  }

  @Get('leaderboard')
  async leaderboard(@Req() req: AuthenticatedRequest, @Query() query: SocietyLeaderboardDto) {
    return ok(await this.society.leaderboard(req.user!.uid, query));
  }

  @Get('random')
  async random(@Req() req: AuthenticatedRequest, @Query() query: SocietyRandomDto) {
    return ok(await this.society.random(req.user!.uid, query));
  }

  @Get('login-list')
  async loginList(@Req() req: AuthenticatedRequest, @Query() query: SocietyLoginListDto) {
    return ok(await this.society.loginList(req.user!.uid, query));
  }

  // P24-05 adminLife：我管理的社团列表（静态段，先于 :id）
  @Get('managed')
  async managed(@Req() req: AuthenticatedRequest, @Query() query: ManagedSocietiesQueryDto) {
    return ok(await this.society.managed(req.user!.uid, query));
  }

  @Get('activity-feed')
  async activityFeed(@Req() req: AuthenticatedRequest, @Query() query: ActivityFeedQueryDto) {
    return ok(await this.society.activityFeed(req.user!.uid, query));
  }

  @Post()
  async create(@Req() req: AuthenticatedRequest, @Body() dto: CreateSocietyDto) {
    return ok(await this.society.create(req.user!.uid, dto));
  }

  // ===== 动态段路由 =====

  @Get(':id')
  async detail(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.society.detail(req.user!.uid, id));
  }

  @Put(':id')
  async update(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: UpdateSocietyDto) {
    return ok(await this.society.update(req.user!.uid, id, dto));
  }

  @Delete(':id')
  async remove(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return ok(await this.society.remove(req.user!.uid, id));
  }

  @Post(':id/track')
  async track(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: TrackSocietyDto) {
    return ok(await this.society.track(req.user!.uid, id, dto));
  }

  @Post(':id/login')
  async login(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: SocietyLoginDto) {
    return ok(await this.society.login(req.user!.uid, id, dto));
  }

  @Get(':id/posts')
  async listPosts(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query() query: ListSocietyPostsDto) {
    return ok(await this.society.listPosts(req.user!.uid, id, query));
  }

  // P24-05 社团流水（blockStream）：sort=hot|time + cursor 分页
  @Get(':id/stream')
  async stream(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Query() query: SocietyStreamQueryDto) {
    return ok(await this.society.stream(req.user!.uid, id, query));
  }

  @Post(':id/posts')
  async attachPost(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: AttachSocietyPostDto) {
    return ok(await this.society.attachPost(req.user!.uid, id, dto.postId));
  }

  @Get(':id/activities')
  async listActivities(@Param('id') id: string) {
    return ok(await this.society.listActivities(id));
  }
}
