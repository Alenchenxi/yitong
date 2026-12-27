import { Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ok } from '../../common/dto/api-response';
import type { AuthenticatedRequest } from '../auth/types';
import { BoardService } from './board.service';
import {
  BoardCommunityQueryDto,
  BoardGroupPostsQueryDto,
  BoardLeaderboardQueryDto,
  BoardMediaQueryDto,
  BoardPostsQueryDto,
} from './dto';

// P0-28 版块体系用户侧接口（duoduo classify/board 数据源）：
// 鉴权走全局 JwtAuthGuard（与 square 同策略：强制 access token）；
// 路由前缀 /api/v1/board。注意 groups 字面量路由必须声明在 :id 之前。
// P0-29 新增 GET :id/posts（版块帖子流，游标分页）。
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

  /** P17 分区帖子流（blockGroupIndex 同构：分区/版块/子版块聚合，热门/最新，只看本校） */
  @Get('groups/:id/posts')
  async groupPosts(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Query() q: BoardGroupPostsQueryDto,
  ) {
    return ok(await this.board.listGroupPosts(id, req.user!.uid, q));
  }

  /** P3 发帖器版块选择页：全部分区 + 版块（含子版块，不含帖子计数）；注意须声明在 :id 之前 */
  @Get('topics')
  async releaseTopics() {
    return ok(await this.board.listReleaseTopics());
  }

  /** P24-10 版块贡献榜（近 N 天发帖/评论/获赞聚合 Top 用户；匿名帖聚合为匿名条目不泄露真实身份） */
  @Get('leaderboard')
  async leaderboard(@Req() req: AuthenticatedRequest, @Query() q: BoardLeaderboardQueryDto) {
    return ok(await this.board.getLeaderboard(req.user!.uid, q));
  }

  /** P24-10 版块媒体流（images/video 非空的帖子，hot/latest 游标分页） */
  @Get('media')
  async media(@Req() req: AuthenticatedRequest, @Query() q: BoardMediaQueryDto) {
    return ok(await this.board.listMedia(req.user!.uid, q));
  }

  /** P17 版块关注/取消关注（复用 Favorite targetType=board_follow） */
  @Post(':id/follow')
  async toggleFollow(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return ok(await this.board.toggleFollow(req.user!.uid, id));
  }

  /** 单个版块详情（版块页头部；含关注态/关注数） */
  @Get(':id')
  async boardDetail(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Query() q: BoardCommunityQueryDto,
  ) {
    return ok(await this.board.getBoardDetail(id, req.user!.uid, q.communityId));
  }

  /** 版块帖子流（P0-29：含子版块聚合，游标分页，口径与版块计数一致） */
  @Get(':id/posts')
  async boardPosts(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Query() q: BoardPostsQueryDto,
  ) {
    return ok(await this.board.listBoardPosts(id, req.user!.uid, q));
  }
}
