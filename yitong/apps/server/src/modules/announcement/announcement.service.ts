import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { BizException } from '../../common/exceptions/biz.exception';
import { AdminAccessService, type AdminAccessContext } from '../admin/admin-access.service';
import type { CreateAnnouncementDto } from './dto/announcement.dto';
import type { UpdateAnnouncementDto } from './dto/announcement.dto';

@Injectable()
export class AnnouncementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: AdminAccessService,
  ) {}

  // 公开列表（仅 active）
  async listActive() {
    const items = await this.prisma.announcement.findMany({
      where: { active: true },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    return items.map((a) => ({
      id: a.id,
      title: a.title,
      content: a.content,
      createdAt: a.createdAt.toISOString(),
    }));
  }

  // 管理员列表（全部）
  async listAll() {
    const items = await this.prisma.announcement.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return items.map((a) => ({
      id: a.id,
      title: a.title,
      content: a.content,
      active: a.active,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    }));
  }

  async create(dto: CreateAnnouncementDto, access: AdminAccessContext) {
    const a = await this.prisma.announcement.create({
      data: { title: dto.title, content: dto.content },
    });
    await this.accessService.audit(access, 'announcement.create', 'announcement', a.id, {
      title: a.title,
      active: a.active,
    });
    return { id: a.id, title: a.title, content: a.content, active: a.active, createdAt: a.createdAt.toISOString() };
  }

  async update(id: string, dto: UpdateAnnouncementDto, access: AdminAccessContext) {
    const existing = await this.prisma.announcement.findUnique({ where: { id } });
    if (!existing) throw new BizException(90005, '公告不存在', HttpStatus.NOT_FOUND);
    const a = await this.prisma.announcement.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.content !== undefined ? { content: dto.content } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
    });
    await this.accessService.audit(access, 'announcement.update', 'announcement', id, {
      title: a.title,
      fields: Object.keys(dto).filter((k) => dto[k as keyof UpdateAnnouncementDto] !== undefined),
      active: a.active,
    });
    return { id: a.id, title: a.title, content: a.content, active: a.active, updatedAt: a.updatedAt.toISOString() };
  }

  async delete(id: string, access: AdminAccessContext) {
    const existing = await this.prisma.announcement.findUnique({ where: { id } });
    if (!existing) throw new BizException(90005, '公告不存在', HttpStatus.NOT_FOUND);
    await this.prisma.announcement.delete({ where: { id } });
    await this.accessService.audit(access, 'announcement.delete', 'announcement', id, {
      title: existing.title,
    });
    return { deleted: true };
  }
}
