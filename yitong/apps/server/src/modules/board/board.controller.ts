import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { BoardService } from './board.service';
import { BoardCommunityQueryDto } from './dto';

// P0-28 版块体系用户侧接口（duoduo classify/board 数据源）：
// 鉴权走全局 JwtAuthGuard（与 square 同策略：强制 access token）；
// 路由前缀 /api/v1/board。注意 groups 字面量路由必须声明在 :id 之前。
@Controller('board')
export class BoardController {
  constructor(private readonly board: BoardService) {}

  /** 分区列表（顶部切换条） */
  @Get('groups')
  async listGroups() {
    return ok(await this.board.listGroups());
  }

  /** 某分区下的版块列表（duoduo getTopicsInGroup：分区信息 + 版块 + 子版块 + 当前圈子帖子数） */
  @Get('groups/:id/boards')
  async groupBoards(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Query() q: BoardCommunityQueryDto,
  ) {
    return ok(await this.board.getGroupBoards(id, req.user!.uid, q.communityId));
  }

  /** 单个版块详情（介绍弹窗用） */
  @Get(':id')
  async boardDetail(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Query() q: BoardCommunityQueryDto,
  ) {
    return ok(await this.board.getBoardDetail(id, req.user!.uid, q.communityId));
  }
}
