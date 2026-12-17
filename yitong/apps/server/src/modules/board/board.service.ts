import { HttpStatus, Injectable } from '@nestjs/common';
import { BoardStatus, PostStatus, PostVisibility } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { CommunityService } from '../community/community.service';
import type { BoardDetailVo, BoardGroupBoardsVo, BoardGroupVo, SubBoardVo, BoardVo } from './types';

// P0-28 版块体系用户侧读服务：
// - 分区/版块为全局数据（首版只有一个圈子），帖子计数按 Post.communityId 过滤；
// - 计数只统计已审核通过（APPROVED）、公开（PUBLIC）、未删除（deletedAt null）的帖子；
// - 父版块计数包含其子版块（duoduo 语义）。
// 错误码：40020 分区不存在 / 40021 版块不存在
@Injectable()
export class BoardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly community: CommunityService,
  ) {}

  /** 分区列表（仅启用，按 sortOrder） */
  async listGroups(): Promise<BoardGroupVo[]> {
    const groups = await this.prisma.boardGroup.findMany({
      where: { status: BoardStatus.ENABLED },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, intro: true, sortOrder: true },
    });
    return groups;
  }

  /**
   * 某分区下的版块列表（duoduo getTopicsInGroup 语义）：
   * 分区信息 + 版块列表（含介绍、子版块、当前圈子帖子数；父版块计数含子版块）。
   */
  async getGroupBoards(
    groupId: string,
    uid: string,
    communityId?: string,
  ): Promise<BoardGroupBoardsVo> {
    const group = await this.prisma.boardGroup.findFirst({
      where: { id: groupId, status: BoardStatus.ENABLED },
      select: { id: true, name: true, intro: true, sortOrder: true },
    });
    if (!group) throw new BizException(40020, '分区不存在', HttpStatus.NOT_FOUND);

    const boards = await this.prisma.board.findMany({
      where: { groupId, status: BoardStatus.ENABLED },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true, intro: true, parentId: true },
    });
    const counts = await this.postCountsByBoard(
      boards.map((b) => b.id),
      uid,
      communityId,
    );
    const byId = new Map(boards.map((b) => [b.id, b]));
    const childrenOf = new Map<string, SubBoardVo[]>();
    const tops: BoardVo[] = [];
    for (const b of boards) {
      const vo: SubBoardVo = {
        id: b.id,
        name: b.name,
        intro: b.intro,
        postCount: counts.get(b.id) ?? 0,
      };
      if (b.parentId && byId.has(b.parentId)) {
        const list = childrenOf.get(b.parentId) ?? [];
        list.push(vo);
        childrenOf.set(b.parentId, list);
      } else {
        // parentId 指向已停用/跨分区父版块的孤儿版块：按顶级展示，避免列表丢项
        tops.push({ id: vo.id, name: vo.name, intro: vo.intro, postCount: vo.postCount, children: [] });
      }
    }
    for (const top of tops) {
      top.children = childrenOf.get(top.id) ?? [];
      // 父版块计数包含子版块（duoduo 语义）
      for (const child of top.children) top.postCount += child.postCount;
    }
    return { group, boards: tops };
  }

  /** 单个版块详情（介绍弹窗用；禁用版块按不存在处理） */
  async getBoardDetail(id: string, uid: string, communityId?: string): Promise<BoardDetailVo> {
    const board = await this.prisma.board.findFirst({
      where: { id, status: BoardStatus.ENABLED },
      include: { group: { select: { id: true, name: true } }, parent: { select: { id: true, name: true } } },
    });
    if (!board) throw new BizException(40021, '版块不存在', HttpStatus.NOT_FOUND);
    const [selfCount, children] = await Promise.all([
      this.countBoardPosts([board.id], uid, communityId),
      this.prisma.board.findMany({
        where: { parentId: board.id, status: BoardStatus.ENABLED },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, name: true, intro: true },
      }),
    ]);
    const childCounts = await this.postCountsByBoard(
      children.map((c) => c.id),
      uid,
      communityId,
    );
    const childVos: SubBoardVo[] = children.map((c) => ({
      id: c.id,
      name: c.name,
      intro: c.intro,
      postCount: childCounts.get(c.id) ?? 0,
    }));
    // 父版块计数包含子版块
    const postCount = selfCount + childVos.reduce((sum, c) => sum + c.postCount, 0);
    return {
      id: board.id,
      name: board.name,
      intro: board.intro,
      postCount,
      children: childVos,
      groupId: board.group.id,
      groupName: board.group.name,
      parentId: board.parent?.id ?? null,
      parentName: board.parent?.name ?? null,
    };
  }

  /** 批量统计一批版块的帖子数（当前圈子、APPROVED/PUBLIC/未删除） */
  private async postCountsByBoard(
    boardIds: string[],
    uid: string,
    communityId?: string,
  ): Promise<Map<string, number>> {
    if (boardIds.length === 0) return new Map();
    const scope = await this.resolveScope(uid, communityId);
    const rows = await this.prisma.post.groupBy({
      by: ['boardId'],
      where: {
        boardId: { in: boardIds },
        communityId: scope,
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
      },
      _count: { _all: true },
    });
    const map = new Map<string, number>();
    for (const row of rows) {
      if (row.boardId) map.set(row.boardId, row._count._all);
    }
    return map;
  }

  private async countBoardPosts(boardIds: string[], uid: string, communityId?: string): Promise<number> {
    if (boardIds.length === 0) return 0;
    const scope = await this.resolveScope(uid, communityId);
    return this.prisma.post.count({
      where: {
        boardId: { in: boardIds },
        communityId: scope,
        status: PostStatus.APPROVED,
        visibility: PostVisibility.PUBLIC,
        deletedAt: null,
      },
    });
  }

  /** 圈子作用域：显式传入即校验，否则用户当前圈子，兜底默认圈（读路径语义，与广场一致） */
  private async resolveScope(uid: string, communityId?: string): Promise<string> {
    return this.community.resolveFeedCommunityId(uid, communityId ?? null);
  }
}
