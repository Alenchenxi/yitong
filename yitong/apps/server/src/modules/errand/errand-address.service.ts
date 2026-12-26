import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ERRAND_ERR, ERRAND_MAX_ADDRESSES } from './errand.constants';
import type { CreateErrandAddressDto, UpdateErrandAddressDto } from './errand.dto';

export interface ErrandAddressVo {
  id: string;
  username: string;
  gender: number;
  phone: string;
  addressName: string;
  address: string;
  detail: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

type AddressRow = Prisma.ErrandAddressGetPayload<object>;

// 跑腿地址簿 CRUD（默认地址唯一；删除默认地址后自动顺延最近使用的一条）
@Injectable()
export class ErrandAddressService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const rows = await this.prisma.errandAddress.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
    return rows.map((row) => this.toVo(row));
  }

  async findOwned(userId: string, id: string): Promise<AddressRow> {
    const row = await this.prisma.errandAddress.findFirst({ where: { id, userId } });
    if (!row) throw new BizException(ERRAND_ERR.ADDRESS_NOT_FOUND, '地址不存在', HttpStatus.NOT_FOUND);
    return row;
  }

  async findOwnedMany(userId: string, ids: string[]): Promise<Map<string, AddressRow>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.errandAddress.findMany({ where: { userId, id: { in: ids } } });
    return new Map(rows.map((row) => [row.id, row]));
  }

  async create(userId: string, dto: CreateErrandAddressDto): Promise<ErrandAddressVo> {
    const count = await this.prisma.errandAddress.count({ where: { userId } });
    if (count >= ERRAND_MAX_ADDRESSES) {
      throw new BizException(ERRAND_ERR.ADDRESS_LIMIT, `地址簿最多保存 ${ERRAND_MAX_ADDRESSES} 条`, HttpStatus.CONFLICT);
    }
    const makeDefault = dto.isDefault === true || count === 0;
    const created = await this.prisma.$transaction(async (tx) => {
      if (makeDefault) {
        await tx.errandAddress.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      }
      return tx.errandAddress.create({
        data: {
          userId,
          username: dto.username.trim(),
          gender: dto.gender ?? 0,
          phone: dto.phone.trim(),
          addressName: dto.addressName.trim(),
          address: dto.address.trim(),
          detail: dto.detail?.trim() ?? '',
          latitude: dto.latitude ?? null,
          longitude: dto.longitude ?? null,
          isDefault: makeDefault,
        },
      });
    });
    return this.toVo(created);
  }

  async update(userId: string, id: string, dto: UpdateErrandAddressDto): Promise<ErrandAddressVo> {
    const existing = await this.findOwned(userId, id);
    // 地址簿恒需至少一个默认地址：默认地址不可直接取消，请先将其它地址设为默认
    if (dto.isDefault === false && existing.isDefault) {
      throw new BizException(ERRAND_ERR.INVALID_INPUT, '默认地址不可取消，请将其他地址设为默认', HttpStatus.BAD_REQUEST);
    }
    const data: Prisma.ErrandAddressUpdateInput = {};
    if (dto.username !== undefined) data.username = dto.username.trim();
    if (dto.gender !== undefined) data.gender = dto.gender;
    if (dto.phone !== undefined) data.phone = dto.phone.trim();
    if (dto.addressName !== undefined) data.addressName = dto.addressName.trim();
    if (dto.address !== undefined) data.address = dto.address.trim();
    if (dto.detail !== undefined) data.detail = dto.detail.trim();
    if (dto.latitude !== undefined) data.latitude = dto.latitude;
    if (dto.longitude !== undefined) data.longitude = dto.longitude;
    const makeDefault = dto.isDefault === true;
    const updated = await this.prisma.$transaction(async (tx) => {
      if (makeDefault) {
        await tx.errandAddress.updateMany({ where: { userId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
        data.isDefault = true;
      }
      return tx.errandAddress.update({ where: { id }, data });
    });
    return this.toVo(updated);
  }

  async remove(userId: string, id: string): Promise<{ deleted: true }> {
    const existing = await this.findOwned(userId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.errandAddress.delete({ where: { id } });
      if (existing.isDefault) {
        const next = await tx.errandAddress.findFirst({
          where: { userId },
          orderBy: { updatedAt: 'desc' },
        });
        if (next) await tx.errandAddress.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
    return { deleted: true };
  }

  async setDefault(userId: string, id: string): Promise<ErrandAddressVo> {
    await this.findOwned(userId, id);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.errandAddress.updateMany({ where: { userId, isDefault: true, id: { not: id } }, data: { isDefault: false } });
      return tx.errandAddress.update({ where: { id }, data: { isDefault: true } });
    });
    return this.toVo(updated);
  }

  toVo(row: AddressRow): ErrandAddressVo {
    return {
      id: row.id,
      username: row.username,
      gender: row.gender,
      phone: row.phone,
      addressName: row.addressName,
      address: row.address,
      detail: row.detail,
      latitude: row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
      longitude: row.longitude === null || row.longitude === undefined ? null : Number(row.longitude),
      isDefault: row.isDefault,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
