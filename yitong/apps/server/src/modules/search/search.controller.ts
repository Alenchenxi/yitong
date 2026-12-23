import { Body, Controller, Delete, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { CreateSubscriptionDto, SearchResultQueryDto, SubscriptionTimelineQueryDto } from './dto';
import { SearchService } from './search.service';

// 搜索聚合 + 关键词订阅接口（前缀 /api/v1/search）：
// - GET    /search/result                     8 类型聚合搜索（type/sort/range/cursor/limit）
// - GET    /search/subscriptions              订阅词列表
// - POST   /search/subscriptions              新增订阅词（幂等；≤30 字；上限 10 条；走内容安全）
// - DELETE /search/subscriptions/:id          删除订阅（仅本人）
// - GET    /search/subscriptions/:id/timeline 命中公开帖流（id=all 为全部订阅词 OR 聚合）
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('result')
  async searchResult(@Query() q: SearchResultQueryDto, @Req() req: AuthenticatedRequest) {
    return ok(await this.search.searchResult(req.user?.uid ?? '', q));
  }

  @Get('subscriptions')
  async listSubscriptions(@Req() req: AuthenticatedRequest) {
    return ok(await this.search.listSubscriptions(req.user!.uid));
  }

  @Post('subscriptions')
  async createSubscription(@Body() dto: CreateSubscriptionDto, @Req() req: AuthenticatedRequest) {
    return ok(await this.search.createSubscription(req.user!.uid, dto.keyword));
  }

  @Delete('subscriptions/:id')
  async deleteSubscription(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return ok(await this.search.deleteSubscription(req.user!.uid, id));
  }

  @Get('subscriptions/:id/timeline')
  async timeline(
    @Param('id') id: string,
    @Query() q: SubscriptionTimelineQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return ok(await this.search.timeline(req.user!.uid, id, q.cursor, q.limit ?? 20));
  }
}