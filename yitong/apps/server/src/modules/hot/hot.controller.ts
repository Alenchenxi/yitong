import { Controller, Get, Query, Req } from '@nestjs/common';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { HotService } from './hot.service';
import { HotBoardsQueryDto, HotHistoryQueryDto, HotQueryDto } from './dto';

// P0-33 热榜接口（用户侧）：鉴权走全局 JwtAuthGuard（与 square/board 同策略，强制 access token）。
// 路由前缀 /api/v1/hot：
// - GET /hot/ten      校内十大（近 7 天热度 Top 10，写时打标前三 everTop3At）
// - GET /hot/boards   热门版块（活跃度 = 近 24h 新帖 + 近 24h 评论）
// - GET /hot/history  历史热帖（everTop3At 打标帖按时间倒序分页；?timestamp= 时间机器榜单快照）
@Controller('hot')
export class HotController {
  constructor(private readonly hot: HotService) {}

  @Get('ten')
  async ten(@Req() req: AuthenticatedRequest, @Query() q: HotQueryDto) {
    return ok(await this.hot.ten(req.user!.uid, q));
  }

  @Get('boards')
  async boards(@Req() req: AuthenticatedRequest, @Query() q: HotBoardsQueryDto) {
    return ok(await this.hot.boards(req.user!.uid, q));
  }

  @Get('history')
  async history(@Req() req: AuthenticatedRequest, @Query() q: HotHistoryQueryDto) {
    return ok(await this.hot.history(req.user!.uid, q));
  }
}
