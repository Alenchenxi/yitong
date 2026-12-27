import { Body, Controller, Delete, Get, HttpStatus, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ok } from '../../common/dto/api-response';
import { BizException } from '../../common/exceptions/biz.exception';
import type { AuthenticatedRequest } from '../auth/types';
import { Public } from '../auth/public.decorator';
import { AnonGuard } from './anon.guard';
import { TreeholeService } from './treehole.service';
import { AppConfigService } from '../app-config/app-config.service';
import { ReportDto } from '../../common/dto/report.dto';
import { CreateAnonPostDto } from './dto/create-anon-post.dto';
import { UpdateAnonProfileDto } from './dto/update-anon-profile.dto';
import { CreateAnonCommentDto } from './dto/create-anon-comment.dto';
import { AnonCommentsQueryDto } from './dto/anon-comments-query.dto';
import { AnonCommentRepliesQueryDto } from './dto/anon-comment-replies-query.dto';
import { DirectChatDto } from './dto/direct-chat.dto';
import { SetChatSettingDto } from './dto/set-chat-setting.dto';
import { AdmireAnonPostDto } from './dto/admire-anon-post.dto';
import { AdmireAnonCommentDto } from './dto/admire-anon-comment.dto';

@Controller('treehole')
export class TreeholeController {
  constructor(
    private readonly treehole: TreeholeService,
    private readonly appConfig: AppConfigService,
  ) {}

  // 换匿名 token：需登录（access token），返回 anonToken（不含 uid）
  @Post('anonymous-token')
  async anonymousToken(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.getAnonymousToken(uid));
  }

  // P0-12 匿名身份资料：用 access token（uid），get/update（AnonymousProfile 后台可追溯）
  @Get('profile')
  async getProfile(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.getProfile(uid));
  }

  @Put('profile')
  async updateProfile(@Body() dto: UpdateAnonProfileDto, @Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.updateProfile(uid, dto));
  }

  // P1-13 标签库：按 category 分组返回 active 标签（公开，前端 chips 用）
  @Public()
  @Get('tags')
  async listTags() {
    return ok(await this.treehole.listTags());
  }

  // P1-14 问卷题库（公开）
  @Public()
  @Get('questionnaire')
  async getQuestionnaire(@Query('type') type: string) {
    return ok(this.treehole.getQuestionnaire(type));
  }

  // P1-14 提交问卷（access token；结果入画像）
  @Post('questionnaire/submit')
  async submitQuestionnaire(
    @Body() dto: { type?: string; answers?: { questionId: string; optionId: string }[] },
    @Req() req: Request,
  ) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.submitQuestionnaire(uid, dto.type ?? '', dto.answers ?? []));
  }

  // 以下接口用 anonToken 鉴权（@Public 跳过 JwtAuthGuard + @UseGuards(AnonGuard)）

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 5 } }) // 匿名发帖 5/min
  @Post('posts')
  async createPost(@Body() dto: CreateAnonPostDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.createPost(anonId, dto));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('posts')
  async listPosts(
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('sort') sort?: string,
    @Query('mood') mood?: string,
    @Query('keyword') keyword?: string,
    @Query('communityId') communityId?: string,
    @Req() req?: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(
      await this.treehole.listPosts(anonId, {
        cursor,
        limit: parsePositiveInt(limit, 20, 1, 50),
        sort: sort === 'recommend' ? 'recommend' : 'latest',
        mood,
        keyword,
        communityId,
      }),
    );
  }

  // 我的匿名帖：用 access token（非 anon），按 userId -> anonId 查
  @Get('posts/mine')
  async myPosts(@Req() req: Request) {
    const uid = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listMyAnonPosts(uid));
  }

  // CR-007 编辑树洞帖（仅作者；anonToken 鉴权，anonId 比对；平台帖仅平台管理员）
  @Public()
  @UseGuards(AnonGuard)
  @Put('posts/:id')
  async editPost(@Param('id') id: string, @Body() dto: CreateAnonPostDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.editPost(anonId, id, dto));
  }

  // CR-007 作者删除树洞帖（软删；平台删除走 admin 接口）
  @Public()
  @UseGuards(AnonGuard)
  @Delete('posts/:id')
  async deletePost(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.deletePost(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('posts/:id')
  async getPost(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    const result = await this.treehole.getPost(anonId, id);
    void this.treehole.incrementViewCount(id).catch(() => undefined); // 累计浏览数 PV（fire-and-forget）
    return ok(result);
  }

  // P1-34 匿名作者主页与动态列表（仅匿名资料，不返回真实用户字段）
  @Public()
  @UseGuards(AnonGuard)
  @Get('authors/me/following')
  async listMyAnonFollowing(
    @Query('page') page: string | undefined,
    @Query('pageSize') pageSize: string | undefined,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listAnonFollowing(
      anonId,
      parsePositiveInt(page, 1, 1, 10_000),
      parsePositiveInt(pageSize, 30, 1, 50),
    ));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('authors/:anonId/posts')
  async listAuthorPosts(
    @Param('anonId') targetAnonId: string,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(
      await this.treehole.listAuthorPosts(
        anonId,
        targetAnonId,
        cursor,
        parsePositiveInt(limit, 20, 1, 50),
      ),
    );
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('authors/:anonId')
  async getAuthor(@Param('anonId') targetAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.getAuthor(anonId, targetAnonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Post('authors/:anonId/follow')
  async toggleAuthorFollow(@Param('anonId') targetAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.toggleAnonFollow(anonId, targetAnonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('authors/:anonId/chat')
  async directChat(
    @Param('anonId') targetAnonId: string,
    @Body() dto: DirectChatDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.directChat(anonId, targetAnonId, dto?.intent ?? 'apply'));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('posts/:id/like')
  async toggleLike(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.toggleAnonPostLike(anonId, id));
  }

  // P24 匿名帖赞赏：信息（人数/累计/已赞/匿名名单）与提交（校园豆余额扣减，anonToken 鉴权）
  @Public()
  @UseGuards(AnonGuard)
  @Get('posts/:id/admire')
  async getAnonPostAdmire(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.getAnonPostAdmireInfo(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('posts/:id/admire')
  async admireAnonPost(
    @Param('id') id: string,
    @Body() dto: AdmireAnonPostDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.admireAnonPost(anonId, id, dto.amount, dto.requestId));
  }

  // ===== 树洞匿名评论（AnonGuard 鉴权；posts/:id/comments 段数多于 posts/:id 无匹配冲突）=====
  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 5 } }) // 匿名评论 5/min（API 规范 §8）
  @Post('posts/:id/comments')
  async createComment(@Param('id') id: string, @Body() dto: CreateAnonCommentDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.createComment(anonId, id, dto));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('posts/:id/comments')
  async listComments(
    @Param('id') id: string,
    @Query() q: AnonCommentsQueryDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(
      await this.treehole.listComments(anonId, id, q.page ?? 1, q.pageSize ?? 20, q.sort ?? 'latest'),
    );
  }

  // P24-10 顶层评论的回复分页列表
  @Public()
  @UseGuards(AnonGuard)
  @Get('posts/:id/comments/:commentId/replies')
  async listCommentReplies(
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @Query() q: AnonCommentRepliesQueryDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(
      await this.treehole.listCommentReplies(anonId, id, commentId, q.page ?? 1, q.pageSize ?? 10),
    );
  }

  // P26 匿名评论赞赏：信息（人数/累计/已赞/匿名名单）与提交（校园豆余额扣减，anonToken 鉴权）
  @Public()
  @UseGuards(AnonGuard)
  @Get('comments/:id/admire')
  async getAnonCommentAdmire(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.getAnonCommentAdmireInfo(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('comments/:id/admire')
  async admireAnonComment(
    @Param('id') id: string,
    @Body() dto: AdmireAnonCommentDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.admireAnonComment(anonId, id, dto.amount, dto.requestId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('comments/:id/like')
  async toggleCommentLike(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.toggleCommentLike(anonId, id));
  }

  // P24-10 删除评论（本人按 anonId；软删占位）
  @Public()
  @UseGuards(AnonGuard)
  @Delete('comments/:id')
  async deleteComment(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.deleteComment(anonId, id));
  }

  // P24-10 举报评论（admin 举报队列 targetType=anon-comment；匿名红线：仅 anonId）
  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('comments/:id/report')
  async reportComment(
    @Param('id') id: string,
    @Body() dto: ReportDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.treehole.reportComment(anonId, id, reason));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } }) // 匹配 10/min（API 规范 §8）
  @Post('match')
  async match(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.match(anonId));
  }

  // P1-16 匹配历史列表
  @Public()
  @UseGuards(AnonGuard)
  @Get('matches')
  async listMatches(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Req() req?: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(
      await this.treehole.listMatches(
        anonId,
        parsePositiveInt(page, 1, 1, 1000),
        parsePositiveInt(pageSize, 20, 1, 50),
      ),
    );
  }

  // P1-16 从历史记录恢复指定活跃匹配，不触发重新匹配
  @Public()
  @UseGuards(AnonGuard)
  @Get('matches/:id/resume')
  async resumeMatch(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.resumeMatch(anonId, id));
  }

  // P1-16 跳过/不喜欢当前匹配 + 重新匹配
  @Public()
  @UseGuards(AnonGuard)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('matches/:id/skip')
  async skipMatch(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.skipMatch(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('party/join')
  async joinParty(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.joinParty(anonId));
  }

  // ===== P2-07~P2-09 树洞群聊 =====
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups')
  async createGroup(
    @Body() dto: {
      name?: string;
      avatarUrl?: string;
      description?: string;
      tags?: string[];
      announcement?: string;
      maxMembers?: number;
      isPrivate?: boolean;
    },
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.createGroup(anonId, dto as { name: string; avatarUrl?: string; description?: string; tags?: string[]; announcement?: string; maxMembers?: number; isPrivate?: boolean }));
  }

  // P2-07 群聊广场
  @Public()
  @UseGuards(AnonGuard)
  @Get('groups')
  async listGroups(
    @Query('sort') sort: string | undefined,
    @Query('tag') tag: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listGroups(anonId, { sort, tag, limit: limit ? Number(limit) : undefined }));
  }

  // P2-14 我的群聊（静态段必须排在 groups/:id 之前）
  @Public()
  @UseGuards(AnonGuard)
  @Get('groups/mine')
  async listMyGroups(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listMyGroups(anonId));
  }

  // P2-09 群聊详情
  @Public()
  @UseGuards(AnonGuard)
  @Get('groups/:id')
  async getGroup(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.getGroup(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/join')
  async joinGroup(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.joinGroup(anonId, id));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/leave')
  async leaveGroup(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.leaveGroup(anonId, id));
  }

  // ===== P2-10 群成员管理 =====
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/members/:anonId/role')
  async setMemberRole(
    @Param('id') id: string,
    @Param('anonId') targetAnonId: string,
    @Body() body: { role?: string },
    @Req() req: Request,
  ) {
    if (body.role !== 'ADMIN' && body.role !== 'MEMBER') {
      throw new BizException(30004, '角色非法（仅 ADMIN/MEMBER）', HttpStatus.BAD_REQUEST);
    }
    const operatorAnonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.setMemberRole(operatorAnonId, id, targetAnonId, body.role));
  }
  // B3 群主转交
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/transfer')
  async transferOwner(@Param('id') id: string, @Body() body: { targetAnonId?: string }, @Req() req: Request) {
    const operatorAnonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.transferOwner(operatorAnonId, id, body.targetAnonId ?? ''));
  }
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/members/:anonId/kick')
  async kickMember(@Param('id') id: string, @Param('anonId') targetAnonId: string, @Req() req: Request) {
    const operatorAnonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.kickMember(operatorAnonId, id, targetAnonId));
  }
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/members/:anonId/mute')
  async muteMember(
    @Param('id') id: string,
    @Param('anonId') targetAnonId: string,
    @Body() body: { days?: number },
    @Req() req: Request,
  ) {
    const operatorAnonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.muteMember(operatorAnonId, id, targetAnonId, body.days ?? 0));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('messages')
  async sendMessage(
    @Body() dto: { peerAnonId?: string; content?: string; type?: string; duration?: number },
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(
      await this.treehole.sendMessage(anonId, dto.peerAnonId ?? '', dto.content ?? '', dto.type, dto.duration),
    );
  }

  // ===== P2-11 群消息 =====
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/messages')
  async sendGroupMessage(
    @Param('id') id: string,
    @Body() dto: { content?: string; type?: string },
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.sendGroupMessage(anonId, id, dto.content ?? '', dto.type));
  }
  @Public()
  @UseGuards(AnonGuard)
  @Get('groups/:id/messages')
  async listGroupMessages(
    @Param('id') id: string,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listGroupMessages(anonId, id, cursor, limit ? Number(limit) : 50));
  }
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/messages/:msgId/revoke')
  async revokeGroupMessage(@Param('id') id: string, @Param('msgId') msgId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.revokeGroupMessage(anonId, id, msgId));
  }

  // 1v1 匿名聊天撤回（chatId 路径占位；chat.service.revokeMessage 校验 fromId === operatorId）
  @Public()
  @UseGuards(AnonGuard)
  @Post('chats/:chatId/messages/:msgId/revoke')
  async revokeAnonChatMessage(@Param('chatId') chatId: string, @Param('msgId') msgId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.revokeAnonChatMessage(anonId, chatId, msgId));
  }

  // ===== P8 私聊会话列表 / 聊天设置（duoduo chatIndex / chatSetting）=====
  // 我的树洞匿名 1v1 会话列表（含对方匿名昵称/头像、未读；已屏蔽对象不展示）
  @Public()
  @UseGuards(AnonGuard)
  @Get('chats')
  async listAnonChatSessions(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listAnonChatSessions(anonId));
  }

  // 清空我的树洞私聊记录（duoduo clearChats）
  @Public()
  @UseGuards(AnonGuard)
  @Post('chats/clear')
  async clearAnonChatSessions(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.clearAnonChatSessions(anonId));
  }

  // P24-06 左滑删除单个私聊会话（仅删自己的会话行，不删消息/对端；对端再发消息会重建）
  @Public()
  @UseGuards(AnonGuard)
  @Delete('chats/:peerAnonId')
  async deleteAnonChatSession(@Param('peerAnonId') peerAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.deleteAnonChatSession(anonId, peerAnonId));
  }

  // 聊天设置：接受私聊方式（0=需要通过申请，-1=拒绝所有申请）
  @Public()
  @UseGuards(AnonGuard)
  @Get('chat-setting')
  async getChatSetting(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok({ mode: await this.treehole.getChatAcceptMode(anonId) });
  }

  @Public()
  @UseGuards(AnonGuard)
  @Post('chat-setting')
  async setChatSetting(@Body() dto: SetChatSettingDto, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.setChatAcceptMode(anonId, dto?.mode));
  }

  // 进入 1v1 聊天时调：清零对方会话未读（前端 fire-and-forget）
  @Public()
  @UseGuards(AnonGuard)
  @Post('chats/:peerAnonId/read')
  async readAnonChat(@Param('peerAnonId') peerAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    await this.treehole.readAnonChat(anonId, peerAnonId);
    return ok({});
  }

  // ===== P2-12 加入申请 =====
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/apply')
  async applyJoinGroup(
    @Param('id') id: string,
    @Body() body: { message?: string },
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.applyJoinGroup(anonId, id, body.message));
  }
  @Public()
  @UseGuards(AnonGuard)
  @Get('groups/:id/requests')
  async listJoinRequests(@Param('id') id: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listJoinRequests(anonId, id));
  }
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/requests/:reqId/review')
  async reviewJoinRequest(
    @Param('id') id: string,
    @Param('reqId') reqId: string,
    @Body() body: { action?: string },
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.reviewJoinRequest(anonId, id, reqId, body.action === 'approve' ? 'approve' : 'reject'));
  }

  // ===== P2-13 群举报 =====
  @Public()
  @UseGuards(AnonGuard)
  @Post('groups/:id/report')
  async reportGroup(
    @Param('id') id: string,
    @Body() dto: ReportDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.treehole.reportGroup(anonId, id, reason));
  }

  // ===== P2-94 帖子举报（anonToken 鉴权；理由选填，经内容安全审核） =====
  @Public()
  @UseGuards(AnonGuard)
  @Post('posts/:id/report')
  async reportPost(
    @Param('id') id: string,
    @Body() dto: ReportDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.treehole.reportPost(anonId, id, reason));
  }

  // ===== P13 私聊消息举报（anonToken 鉴权，举报对象为对方匿名用户） =====
  @Public()
  @UseGuards(AnonGuard)
  @Post('chats/:peerAnonId/report')
  async reportChat(
    @Param('peerAnonId') peerAnonId: string,
    @Body() dto: ReportDto,
    @Req() req: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    const reason = await this.appConfig.resolveReportReason(dto);
    return ok(await this.treehole.reportChat(anonId, peerAnonId, reason));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('messages')
  async listMessages(
    @Query('peerAnonId') peerAnonId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Req() req?: Request,
  ) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listMessages(anonId, peerAnonId, cursor, parsePositiveInt(limit, 50, 1, 100)));
  }

  // P0-16 黑名单/屏蔽：blocker 屏蔽 blocked（anonToken 鉴权），互相隔离广场/匹配/聊天
  @Public()
  @UseGuards(AnonGuard)
  @Post('blocks')
  async block(@Body() dto: { blockedAnonId?: string }, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.block(anonId, dto.blockedAnonId ?? ''));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Delete('blocks/:blockedAnonId')
  async unblock(@Param('blockedAnonId') blockedAnonId: string, @Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.unblock(anonId, blockedAnonId));
  }

  @Public()
  @UseGuards(AnonGuard)
  @Get('blocks')
  async listBlocks(@Req() req: Request) {
    const anonId = (req as AuthenticatedRequest).user!.uid;
    return ok(await this.treehole.listBlocks(anonId));
  }
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number) {
  const n = Number(raw);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
