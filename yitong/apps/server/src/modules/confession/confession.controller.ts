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
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import { Public } from '../auth/public.decorator';
import type { AuthenticatedRequest } from '../auth/types';
import { ConfessionService } from './confession.service';
import { AppConfigService } from '../app-config/app-config.service';
import { CommentsQueryDto } from './dto/comments-query.dto';
import { CreateCommentDto, SetCommentTopDto } from './dto/create-comment.dto';
import { CastVoteDto, CreatePostDto, EditPostDto } from './dto/create-post.dto';
import { FeedQueryDto } from './dto/feed-query.dto';
import { LocateCommentQueryDto } from './dto/locate-comment-query.dto';
import { MyPostsQueryDto } from './dto/my-posts-query.dto';
import { ReportDto } from './dto/report.dto';
import { SearchPostsQueryDto } from './dto/search-posts-query.dto';
import { SearchTagsQueryDto } from './dto/search-tags-query.dto';
import { SearchUsersQueryDto } from './dto/search-users-query.dto';
import { SharePosterQrDto } from './dto/share-poster.dto';
import { UpdateTradeStatusDto } from './dto/trade-status.dto';
import { SharePosterService } from './share-poster.service';

// 路由无统一前缀：/circles 与 /posts 直挂 /api/v1（与 API 规范 §6.2 对齐）
// 重要：NestJS 按方法声明顺序匹配路由。`/posts/:id` 是动态段，凡静态段（feed/mine/search 等）
// 都必须排在 `/posts/:id` 之前，否则会被 `:id` 捕走。下面顺序已避免该问题。
@Controller()
export class ConfessionController {
  constructor(
    private readonly confession: ConfessionService,
    private readonly appConfig: AppConfigService,
    private readonly sharePoster: SharePosterService,
  ) {}

  @Get('circles')
  async circles() {
    return ok(await this.confession.listCircles());
  }

  @Throttle({ default: { ttl: 60_000, limit: 5 } }) // 发帖 5/min（API 规范 §8）
  @Post('circles/:id/posts')
  async createPost(
    @Param('id') id: string,
    @Body() dto: CreatePostDto,
    @Req() req: Request,
  ) {
    const user = (req as AuthenticatedRequest).user!;
    return ok(await this.confession.createPost(user.uid, user.openid, id, dto));
  }

  @Get('circles/:id/posts')
  async listCirclePosts(
    @Param('id') id: string,
    @Query() q: FeedQueryDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listCirclePosts(uid, id, q));
  }

  // ===== 静态段路由（必须排在 :id 之前）=====
  @Get('posts/feed')
  async feed(@Query() q: FeedQueryDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.feed(uid, q));
  }

  // P2-01 置顶最热帖子（首页顶部横向滚动，全时段 top N）
  @Get('posts/hot-top')
  async hotTop(@Query('limit') limit: string | undefined, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listHotTop(uid, limit ? Number(limit) : 10));
  }

  // P2-02 今日上头（近 24h 最热，page 分页滚动加载）
  @Get('posts/today-hit')
  async todayHit(@Query() q: MyPostsQueryDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listTodayHit(uid, q.page ?? 1, q.pageSize ?? 20));
  }

  @Get('posts/mine')
  async myPosts(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listMyPosts(uid));
  }

  // P1-08 我的表白墙：我点赞的帖子（按时间倒序分页）
  @Get('posts/mine/liked')
  async myLikedPosts(@Req() req: Request, @Query() q: MyPostsQueryDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listMyLikedPosts(uid, q.page ?? 1, q.pageSize ?? 20));
  }

  // P1-08 我的表白墙：我评论过的帖子（按时间倒序去重分页）
  @Get('posts/mine/commented')
  async myCommentedPosts(@Req() req: Request, @Query() q: MyPostsQueryDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listMyCommentedPosts(uid, q.page ?? 1, q.pageSize ?? 20));
  }

  // P1-11 我的草稿（P24-01 起服务端不再新建，仅保留历史 DRAFT 数据兼容读取；前端草稿改走本地 Storage）
  @Get('posts/mine/drafts')
  async myDrafts(@Req() req: Request, @Query() q: MyPostsQueryDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listMyByVisibility(uid, 'DRAFT', q.page ?? 1, q.pageSize ?? 20));
  }

  // P1-11 我的私密投稿
  @Get('posts/mine/private')
  async myPrivate(@Req() req: Request, @Query() q: MyPostsQueryDto) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listMyByVisibility(uid, 'PRIVATE', q.page ?? 1, q.pageSize ?? 20));
  }

  @Get('posts/search')
  async searchPosts(@Query() q: SearchPostsQueryDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user?.uid ?? '';
    return ok(
      await this.confession.searchPosts(uid, q.q, q.limit ?? 20, q.communityId, q.sort ?? 'latest', q.cursor, {
        mediaOnly: q.mediaOnly,
        tradeOnly: q.tradeOnly,
      }),
    );
  }

  @Get('users/search')
  async searchUsers(@Query() q: SearchUsersQueryDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user?.uid ?? '';
    return ok(await this.confession.searchUsers(uid, q.q, q.limit ?? 20));
  }

  @Get('tags/search')
  async searchTags(@Query() q: SearchTagsQueryDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user?.uid ?? '';
    return ok(await this.confession.searchTags(uid, q.q, q.limit ?? 20));
  }

  @Get('search/hot')
  async hotKeywords() {
    return ok(await this.confession.hotKeywords());
  }

  // P2-03 活动专题
  @Get('activity-topics')
  async listActivityTopics() {
    return ok(await this.confession.listActivityTopics());
  }
  @Get('activity-topics/:id')
  async getActivityTopic(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.getActivityTopic(uid, id));
  }

  // P2-04 校园话题
  @Get('topics')
  async listTopics() {
    return ok(await this.confession.listTopics());
  }
  @Get('topics/:id')
  async getTopic(@Param('id') id: string, @Query() q: MyPostsQueryDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.getTopic(uid, id, q.page ?? 1, q.pageSize ?? 20));
  }

  // ===== 动态段路由 =====
  // P14 分享单页公开内容（scene 1154 免登录）：只读公开已审核未删帖正文+评论（脱敏，不含作者/用户真实 ID）
  @Public()
  @Get('posts/:id/share')
  async getSharePost(@Param('id') id: string) {
    return ok(await this.confession.getSharePost(id));
  }

  // P14 分享计数（转发好友 / 朋友圈 onTimelineShare）：需登录，仅公开帖可计数
  @Throttle({ default: { ttl: 60_000, limit: 10 } }) // 分享计数 10/min，防刷量
  @Post('posts/:id/share')
  async sharePost(@Param('id') id: string) {
    return ok(await this.confession.incrementShareCount(id));
  }

  // P24-04 帖子分享海报小程序码（公开帖免登录可生成；scene 仅编码 postId，匿名帖不泄露作者真实 uid）
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } }) // 小程序码 20/min
  @Post('posts/:id/poster-qrcode')
  async postPosterQrcode(@Param('id') id: string) {
    return ok(await this.sharePoster.getPostQrcode(id));
  }

  // P24-04 分享海报小程序码（白名单场景：post 公开帖 / party 攒局 / referral 当前用户邀请码）
  @Throttle({ default: { ttl: 60_000, limit: 20 } }) // 小程序码 20/min
  @Post('share/poster/qrcode')
  async sharePosterQrcode(@Body() dto: SharePosterQrDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user?.uid ?? '';
    return ok(await this.sharePoster.getQrcode(uid, dto));
  }

  @Get('posts/:id')
  async getPost(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    const result = await this.confession.getPost(uid, id);
    void this.confession.incrementViewCount(id).catch(() => undefined); // 累计浏览数 PV（fire-and-forget）
    return ok(result);
  }

  @Post('posts/:id/like')
  async like(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.toggleLike(uid, id));
  }

  // P27 帖子踩/反对（toggle；需登录；返回 hated/hateCount）
  @Post('posts/:id/hate')
  async hate(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.toggleHate(uid, id));
  }

  // P0-31 点赞墙：点赞用户列表（游标分页，点赞时间倒序；返回公开资料 + isMe 高亮标识）
  @Get('posts/:id/likers')
  async listLikers(
    @Param('id') id: string,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.listLikers(uid, id, cursor, limit ? Number(limit) : 20));
  }

  // P0-31/P3 投票（单选 optionIndex / 多选 optionIndexes；过期 20011 / 重复 20012 / 越界 20013；返回最新投票 VO）
  @Throttle({ default: { ttl: 60_000, limit: 30 } }) // 投票 30/min
  @Post('posts/:id/vote')
  async castVote(
    @Param('id') id: string,
    @Body() dto: CastVoteDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.castVote(uid, id, dto));
  }

  @Post('posts/:id/report')
  async report(@Param('id') id: string, @Body() dto: ReportDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.confession.reportPost(uid, id, reason));
  }

  // P1-10 编辑帖子
  @Put('posts/:id')
  async editPost(@Param('id') id: string, @Body() dto: EditPostDto, @Req() req: Request) {
    const user = (req as AuthenticatedRequest).user!;
    return ok(await this.confession.editPost(user.uid, id, user.openid, dto));
  }

  // P1-10 删除帖子（软删）
  @Delete('posts/:id')
  async deletePost(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.deletePost(uid, id));
  }

  // P22 W2 闲置交易：作者标记已售出 / 重新上架（仅闲置交易分区帖子；纯信息发布不接支付）
  @Post('posts/:id/trade-status')
  async updateTradeStatus(
    @Param('id') id: string,
    @Body() dto: UpdateTradeStatusDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.updateTradeStatus(uid, id, dto));
  }

  @Throttle({ default: { ttl: 60_000, limit: 5 } }) // 评论 5/min（smoke 测试场景用 throttle: 30/min 环境开关后续做）
  @Post('posts/:id/comments')
  async createComment(
    @Param('id') id: string,
    @Body() dto: CreateCommentDto,
    @Req() req: Request,
  ) {
    const user = (req as AuthenticatedRequest).user!;
    return ok(await this.confession.createComment(user.uid, user.openid, id, dto));
  }

  @Get('posts/:id/comments')
  async listComments(
    @Param('id') id: string,
    @Query() q: CommentsQueryDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user?.uid ?? '';
    return ok(
      await this.confession.listComments(uid, id, q.page ?? 1, q.pageSize ?? 20, q.sort ?? 'hot'),
    );
  }

  // P1-01 评论跳转定位（静态段，排在 :id/comments/:commentId 之前）
  @Get('posts/:id/comments/locate')
  async locateComment(@Param('id') id: string, @Query() q: LocateCommentQueryDto) {
    return ok(await this.confession.locateComment(id, q.commentId, q.pageSize ?? 20));
  }

  // P1-01 回复分页
  @Get('posts/:id/comments/:commentId/replies')
  async listReplies(
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @Query() q: CommentsQueryDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user?.uid ?? '';
    return ok(
      await this.confession.listReplies(uid, id, commentId, q.page ?? 1, q.pageSize ?? 10),
    );
  }

  // P1-02 评论点赞 toggle（静态段 + 顶级评论或回复都接受，必须在 comments/:commentId/replies 之前已声明动态段：当前 /comments/:id 顶层路由无冲突，可放这里）
  // 备注：NestJS 不会因为 comments/:id/like 与 comments/:id/comments/locate/... 路径匹配冲突而误匹配（路径段数不同）
  @Post('comments/:id/like')
  async toggleCommentLike(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.toggleCommentLike(uid, id));
  }

  // P6 作者置顶/取消置顶评论（仅帖子作者、仅顶级评论）
  @Post('comments/:id/top')
  async setCommentTop(
    @Param('id') id: string,
    @Body() dto: SetCommentTopDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.setCommentTop(uid, id, dto.pinned));
  }

  // P6 举报评论（写 ModerationRecord，targetType=comment）
  @Post('comments/:id/report')
  async reportComment(
    @Param('id') id: string,
    @Body() dto: ReportDto,
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.confession.reportComment(uid, id, reason));
  }

  // P6 删除自己的评论（软删占位）
  @Delete('comments/:id')
  async deleteComment(@Param('id') id: string, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.confession.deleteComment(uid, id));
  }
}
