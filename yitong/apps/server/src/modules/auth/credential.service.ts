import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import type { CredentialStatus } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import type { SubmitCredentialDto } from './dto/submit-credential.dto';

export interface StudentCredentialVo {
  id: string;
  userId: string;
  realName: string;
  studentNo: string;
  school: string | null;
  imageUrl: string;
  status: CredentialStatus;
  reason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

// P27 学生证件认证（用户侧）：提交 / 查看我的认证；管理员审核在 AdminService
@Injectable()
export class CredentialService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly moderation?: ModerationService,
  ) {}

  private toVo(row: {
    id: string;
    userId: string;
    realName: string;
    studentNo: string;
    school: string | null;
    imageUrl: string;
    status: CredentialStatus;
    reason: string | null;
    reviewedBy: string | null;
    reviewedAt: Date | null;
    createdAt: Date;
  }): StudentCredentialVo {
    return {
      id: row.id,
      userId: row.userId,
      realName: row.realName,
      studentNo: row.studentNo,
      school: row.school,
      imageUrl: row.imageUrl,
      status: row.status,
      reason: row.reason,
      reviewedBy: row.reviewedBy,
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async submit(uid: string, dto: SubmitCredentialDto): Promise<StudentCredentialVo> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, openid: true, deletedAt: true, studentVerified: true },
    });
    if (!user || user.deletedAt) {
      throw new BizException(10005, '账号不存在或已被封禁', HttpStatus.FORBIDDEN);
    }
    if (user.studentVerified) {
      throw new BizException(40000, '你已完成学生证件认证', HttpStatus.BAD_REQUEST);
    }
    const pending = await this.prisma.studentCredential.findFirst({
      where: { userId: uid, status: 'PENDING' },
      select: { id: true },
    });
    if (pending) {
      throw new BizException(40000, '已有认证申请正在审核中，请耐心等待', HttpStatus.CONFLICT);
    }
    const realName = dto.realName.trim();
    const studentNo = dto.studentNo.trim();
    const school = dto.school?.trim() || null;
    const imageUrl = dto.imageUrl.trim();
    if (!realName || !studentNo || !imageUrl) {
      throw new BizException(40000, '请完整填写证件认证信息', HttpStatus.BAD_REQUEST);
    }
    // 内容安全红线：先取 openid 再 checkText；P30 图片按开关决定异步先发后审或同步 checkImage（v1 接口）
    const asyncImageCheck = this.moderation?.isImageAsyncEnabled?.() === true;
    if (this.moderation) {
      const text = [realName, studentNo, school].filter(Boolean).join('\n');
      await this.moderation.checkText(text, user.openid);
      if (!asyncImageCheck) {
        await this.moderation.checkImage(imageUrl);
      }
    }
    const created = await this.prisma.studentCredential.create({
      data: {
        userId: uid,
        realName,
        studentNo,
        school,
        imageUrl,
        status: 'PENDING',
      },
    });
    if (asyncImageCheck && this.moderation) {
      void Promise.resolve(
        this.moderation.submitMediaChecksForBiz?.({
          bizType: 'credential',
          bizId: created.id,
          openid: user.openid,
          mediaUrls: [imageUrl],
          type: 'image',
        }),
      ).catch(() => undefined);
    }
    return this.toVo(created);
  }

  async getMine(uid: string): Promise<{
    studentVerified: boolean;
    latest: StudentCredentialVo | null;
    list: StudentCredentialVo[];
  }> {
    const user = await this.prisma.user.findUnique({
      where: { id: uid },
      select: { studentVerified: true },
    });
    if (!user) throw new BizException(10001, '用户不存在', HttpStatus.UNAUTHORIZED);
    const rows = await this.prisma.studentCredential.findMany({
      where: { userId: uid },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    const list = rows.map((row) => this.toVo(row));
    return {
      studentVerified: !!user.studentVerified,
      latest: list[0] ?? null,
      list,
    };
  }
}
