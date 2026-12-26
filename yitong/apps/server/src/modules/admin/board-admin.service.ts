import { HttpStatus, Injectable } from '@nestjs/common';
import { BoardStatus, Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminAccessService, type AdminAccessContext } from './admin-access.service';

// P0-28 版块体系管理端服务（分区 + 版块树的维护）：
// - 版块是全局数据（首版只有一个圈子），不按圈子授权，权限统一走 GLOBAL_OPERATIONS
//   （operations.global，控制器 @RequireAdminPermission 声明；圈级管理员不可改版块树）；
// - 版块名/介绍为管理员录入的配置内容：与 Banner 管理同策略，不接 msgSecCheck（见改动记录说明）；
// - 树最多三级（分区 → 版块 → 子版块）：parentId 只允许指向同分区下的顶级版块；
//   换父/换分区时做防环与层级校验，带子版块的版块禁止跨分区移动（避免孤儿子版块）。
// 错误码：40020 分区不存在 / 40021 版块不存在 / 40022 层级超限 / 40023 父版块非法（成环或跨分区）/ 40024 参数错误

@Injectable()
export class BoardAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: AdminAccessService,
  ) {}

  // ===== 分区（BoardGroup）管理 =====

  /** 分区 + 版块树（管理端列表，含停用项） */
  async listBoardTree() {
    const groups = await this.prisma.boardGroup.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: {
        boards: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, name: true, intro: true, logo: true, parentId: true, sortOrder: true, status: true, createdAt: true },
        },
      },
    });
    // 组装两级树：顶级版块 + 子版块（管理员可直观看到层级与归属）
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      intro: g.intro,
      sortOrder: g.sortOrder,
      status: g.status,
      createdAt: g.createdAt,
      boards: this.assembleAdminTree(g.boards),
    }));
  }

  async createBoardGroup(
    dto: { name: string; intro?: string | null; sortOrder?: number },
    access: AdminAccessContext,
  ) {
    const name = this.requireName(dto.name);
    const created = await this.prisma.boardGroup.create({
      data: {
        name,
        intro: dto.intro ?? null,
        sortOrder: dto.sortOrder ?? 0,
        status: BoardStatus.ENABLED,
      },
    });
    await this.accessService.audit(access, 'board_group.create', 'board_group', created.id, {
      name: created.name,
      sortOrder: created.sortOrder,
    });
    return created;
  }

  async updateBoardGroup(
    id: string,
    dto: { name?: string; intro?: string | null; sortOrder?: number; status?: string },
    access: AdminAccessContext,
  ) {
    const existing = await this.prisma.boardGroup.findUnique({ where: { id } });
    if (!existing) throw new BizException(40020, '分区不存在', HttpStatus.NOT_FOUND);
    const data: Prisma.BoardGroupUpdateInput = {};
    if (dto.name !== undefined) data.name = this.requireName(dto.name);
    if (dto.intro !== undefined) data.intro = dto.intro;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.status !== undefined) data.status = dto.status === 'DISABLED' ? BoardStatus.DISABLED : BoardStatus.ENABLED;
    const updated = await this.prisma.boardGroup.update({ where: { id }, data });
    await this.accessService.audit(access, 'board_group.update', 'board_group', id, { fields: Object.keys(dto) });
    return updated;
  }

  async toggleBoardGroup(id: string, enabled: boolean, access: AdminAccessContext) {
    const existing = await this.prisma.boardGroup.findUnique({ where: { id } });
    if (!existing) throw new BizException(40020, '分区不存在', HttpStatus.NOT_FOUND);
    const updated = await this.prisma.boardGroup.update({
      where: { id },
      data: { status: enabled ? BoardStatus.ENABLED : BoardStatus.DISABLED },
    });
    await this.accessService.audit(access, 'board_group.toggle', 'board_group', id, { enabled });
    return updated;
  }

  // ===== 版块（Board）管理 =====

  async createBoard(
    dto: { groupId: string; parentId?: string | null; name: string; intro?: string | null; logo?: string | null; sortOrder?: number },
    access: AdminAccessContext,
  ) {
    const name = this.requireName(dto.name);
    const logo = this.normalizeLogoUrl(dto.logo);
    const group = await this.prisma.boardGroup.findUnique({ where: { id: dto.groupId } });
    if (!group) throw new BizException(40020, '分区不存在', HttpStatus.NOT_FOUND);
    let parentId: string | null = null;
    if (dto.parentId) {
      parentId = await this.assertValidParent(dto.parentId, { groupId: dto.groupId });
    }
    const created = await this.prisma.board.create({
      data: {
        groupId: dto.groupId,
        parentId,
        name,
        intro: dto.intro ?? null,
        logo,
        sortOrder: dto.sortOrder ?? 0,
        status: BoardStatus.ENABLED,
      },
    });
    await this.accessService.audit(access, 'board.create', 'board', created.id, {
      groupId: created.groupId,
      parentId: created.parentId,
      name: created.name,
    });
    return created;
  }

  async updateBoard(
    id: string,
    dto: { groupId?: string; parentId?: string | null; name?: string; intro?: string | null; logo?: string | null; sortOrder?: number; status?: string },
    access: AdminAccessContext,
  ) {
    const existing = await this.prisma.board.findUnique({ where: { id } });
    if (!existing) throw new BizException(40021, '版块不存在', HttpStatus.NOT_FOUND);

    // 目标分区：缺省维持原分区；带子版块时禁止跨分区移动（子版块 groupId 会错位成孤儿）
    let groupId = existing.groupId;
    if (dto.groupId !== undefined && dto.groupId !== existing.groupId) {
      const group = await this.prisma.boardGroup.findUnique({ where: { id: dto.groupId } });
      if (!group) throw new BizException(40020, '分区不存在', HttpStatus.NOT_FOUND);
      const childCount = await this.prisma.board.count({ where: { parentId: id } });
      if (childCount > 0) {
        throw new BizException(40023, '该版块下有子版块，不能移动到其他分区（请先处理子版块）', HttpStatus.BAD_REQUEST);
      }
      groupId = dto.groupId;
    }

    // 父版块：null=升为分区直属；非空需同分区 + 顶级 + 不成环（不能把自己挂到自己后代上）
    let parentId = existing.parentId;
    if (dto.parentId !== undefined) {
      if (dto.parentId === null || dto.parentId === '') {
        parentId = null;
      } else {
        // 该版块已有子版块时不能再降级为子版块（孙版块会超出三级上限）
        const childCount = await this.prisma.board.count({ where: { parentId: id } });
        if (childCount > 0) {
          throw new BizException(40022, '该版块下有子版块，不能再挂到其他版块下（层级最多三级）', HttpStatus.BAD_REQUEST);
        }
        const parent = await this.assertValidParent(dto.parentId, { groupId, selfId: id });
        parentId = parent;
      }
    }

    const data: Prisma.BoardUpdateInput = {
      ...(groupId !== existing.groupId ? { group: { connect: { id: groupId } } } : {}),
      ...(parentId !== existing.parentId ? { parent: parentId ? { connect: { id: parentId } } : { disconnect: true } } : {}),
    };
    if (dto.name !== undefined) data.name = this.requireName(dto.name);
    if (dto.intro !== undefined) data.intro = dto.intro;
    if (dto.logo !== undefined) data.logo = this.normalizeLogoUrl(dto.logo);
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.status !== undefined) data.status = dto.status === 'DISABLED' ? BoardStatus.DISABLED : BoardStatus.ENABLED;
    const updated = await this.prisma.board.update({ where: { id }, data });
    await this.accessService.audit(access, 'board.update', 'board', id, { fields: Object.keys(dto) });
    return updated;
  }

  async toggleBoard(id: string, enabled: boolean, access: AdminAccessContext) {
    const existing = await this.prisma.board.findUnique({ where: { id } });
    if (!existing) throw new BizException(40021, '版块不存在', HttpStatus.NOT_FOUND);
    const updated = await this.prisma.board.update({
      where: { id },
      data: { status: enabled ? BoardStatus.ENABLED : BoardStatus.DISABLED },
    });
    await this.accessService.audit(access, 'board.toggle', 'board', id, { enabled });
    return updated;
  }

  // ===== 私有：校验 =====

  private requireName(name: string | undefined): string {
    const trimmed = (name ?? '').trim();
    if (!trimmed) throw new BizException(40024, '名称不能为空', HttpStatus.BAD_REQUEST);
    if (trimmed.length > 20) throw new BizException(40024, '名称最多 20 字', HttpStatus.BAD_REQUEST);
    return trimmed;
  }

  /**
   * 版块 logo URL 归一化/校验（P21-04）：空串/null → null；非空必须是合法 http(s) URL 且 ≤500 字符。
   * 上传沿用现有 /uploads?type=community 约定（管理端 ops 面板同圈子 logo 上传）。
   */
  private normalizeLogoUrl(logo: string | null | undefined): string | null {
    if (logo === undefined || logo === null) return null;
    const trimmed = logo.trim();
    if (!trimmed) return null;
    if (trimmed.length > 500) {
      throw new BizException(40024, '版块 logo 链接最多 500 字符', HttpStatus.BAD_REQUEST);
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new BizException(40024, '版块 logo 需为合法的 http(s) 链接', HttpStatus.BAD_REQUEST);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new BizException(40024, '版块 logo 需为合法的 http(s) 链接', HttpStatus.BAD_REQUEST);
    }
    return trimmed;
  }

  /**
   * 校验父版块合法性并返回其 id：
   * - 必须存在且与目标版块同分区；
   * - 必须是顶级版块（parent.parentId 为空）——保证树最多三级（分区→版块→子版块）；
   * - selfId 场景（编辑时换父）沿 parent 链上溯，途经 selfId 即成环，拒绝。
   */
  private async assertValidParent(
    parentId: string,
    opts: { groupId: string; selfId?: string },
  ): Promise<string> {
    const parent = await this.prisma.board.findUnique({ where: { id: parentId } });
    if (!parent) throw new BizException(40021, '父版块不存在', HttpStatus.NOT_FOUND);
    if (parent.groupId !== opts.groupId) {
      throw new BizException(40023, '父版块必须在同一分区下', HttpStatus.BAD_REQUEST);
    }
    if (parent.parentId) {
      throw new BizException(40022, '版块层级最多三级（分区 → 版块 → 子版块）', HttpStatus.BAD_REQUEST);
    }
    if (opts.selfId) {
      // 防环：父版块已是顶级版块（parentId 为空），自己不可能出现在其祖先链上；
      // 但仍显式禁止 parent === self（把自己挂到自己下面）
      if (parent.id === opts.selfId) {
        throw new BizException(40023, '不能把自己设为自己的父版块', HttpStatus.BAD_REQUEST);
      }
    }
    return parent.id;
  }

  /** 管理端两级树组装（输入为同分区的全部版块平铺列表） */
  private assembleAdminTree(
    boards: Array<{ id: string; name: string; intro: string | null; logo: string | null; parentId: string | null; sortOrder: number; status: string; createdAt: Date }>,
  ) {
    const byId = new Map(boards.map((b) => [b.id, b]));
    const childrenOf = new Map<string, Array<Record<string, unknown>>>();
    const tops: Array<Record<string, unknown>> = [];
    for (const b of boards) {
      const node: Record<string, unknown> = { ...b, children: [] as Array<Record<string, unknown>> };
      if (b.parentId && byId.has(b.parentId)) {
        const list = childrenOf.get(b.parentId) ?? [];
        list.push(node);
        childrenOf.set(b.parentId, list);
      } else {
        tops.push(node);
      }
    }
    for (const top of tops) {
      top.children = childrenOf.get(top.id as string) ?? [];
    }
    return tops;
  }
}
