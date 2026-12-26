import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, type ErrandRunner } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { PrismaService } from '../../prisma/prisma.service';
import { ModerationService } from '../moderation/moderation.service';
import {
  ERRAND_AGREEMENT_CONTENT,
  ERRAND_AGREEMENT_TITLE,
  ERRAND_AGREEMENT_VERSION,
  ERRAND_ERR,
} from './errand.constants';
import type { ApplyErrandRunnerDto } from './errand.dto';

// 跑者入驻：申请 + 开关 + 协议版本留痕（逆向 PaoerPage：勾选协议即成为接单员，管理端可停用）
@Injectable()
export class ErrandRunnerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moderation: ModerationService,
  ) {}

  getAgreement() {
    return {
      version: ERRAND_AGREEMENT_VERSION,
      title: ERRAND_AGREEMENT_TITLE,
      content: ERRAND_AGREEMENT_CONTENT,
    };
  }

  async apply(userId: string, dto: ApplyErrandRunnerDto) {
    if (dto.agreementVersion !== ERRAND_AGREEMENT_VERSION) {
      throw new BizException(
        ERRAND_ERR.AGREEMENT_OUTDATED,
        '协议版本已更新，请重新阅读并同意最新协议',
        HttpStatus.CONFLICT,
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { openid: true },
    });
    // 内容安全：申请资料文本检测必须传真实 openid（AGENTS §8 msgSecCheck v2）
    await this.moderation.checkText(dto.realName.trim(), user?.openid);
    if (dto.studentNo?.trim()) {
      await this.moderation.checkText(dto.studentNo.trim(), user?.openid);
    }
    const existing = await this.prisma.errandRunner.findUnique({ where: { userId } });
    const data = {
      realName: dto.realName.trim(),
      phone: dto.phone.trim(),
      studentNo: dto.studentNo?.trim() || null,
      agreementVersion: ERRAND_AGREEMENT_VERSION,
      agreedAt: new Date(),
    };
    if (existing) {
      // 被管理端停用的跑者再次提交申请不自动恢复，需管理端启用
      const keepDisabled = existing.status === 'DISABLED';
      await this.prisma.errandRunner.update({
        where: { userId },
        data: {
          ...data,
          ...(keepDisabled ? {} : { status: 'APPROVED', enabled: true, reviewNote: null }),
        },
      });
    } else {
      await this.prisma.errandRunner.create({
        data: { userId, ...data, status: 'APPROVED', enabled: true },
      });
    }
    return this.me(userId);
  }

  async me(userId: string) {
    const row = await this.prisma.errandRunner.findUnique({ where: { userId } });
    return this.toVo(row);
  }

  async toggle(userId: string, enabled: boolean) {
    const row = await this.prisma.errandRunner.findUnique({ where: { userId } });
    if (!row) {
      throw new BizException(ERRAND_ERR.NOT_RUNNER, '请先申请成为接单员', HttpStatus.FORBIDDEN);
    }
    if (row.status !== 'APPROVED') {
      throw new BizException(ERRAND_ERR.RUNNER_DISABLED, '接单资格已停用，请联系平台管理员', HttpStatus.FORBIDDEN);
    }
    if (enabled && row.agreementVersion !== ERRAND_AGREEMENT_VERSION) {
      throw new BizException(
        ERRAND_ERR.AGREEMENT_OUTDATED,
        '协议版本已更新，请重新阅读并同意最新协议',
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.errandRunner.update({ where: { userId }, data: { enabled } });
    return this.me(userId);
  }

  // 接单前校验：已入驻 + 未停用 + 接单开关开启 + 协议为当前版本
  async requireActiveRunner(userId: string): Promise<ErrandRunner> {
    const row = await this.prisma.errandRunner.findUnique({ where: { userId } });
    if (!row) {
      throw new BizException(ERRAND_ERR.NOT_RUNNER, '请先申请成为接单员', HttpStatus.FORBIDDEN);
    }
    if (row.status !== 'APPROVED') {
      throw new BizException(ERRAND_ERR.RUNNER_DISABLED, '接单资格已停用，请联系平台管理员', HttpStatus.FORBIDDEN);
    }
    if (!row.enabled) {
      throw new BizException(ERRAND_ERR.RUNNER_DISABLED, '接单开关已关闭，请先开启接单', HttpStatus.FORBIDDEN);
    }
    if (row.agreementVersion !== ERRAND_AGREEMENT_VERSION) {
      throw new BizException(
        ERRAND_ERR.AGREEMENT_OUTDATED,
        '协议版本已更新，请重新阅读并同意最新协议',
        HttpStatus.CONFLICT,
      );
    }
    return row;
  }

  toVo(row: ErrandRunner | null, reviewNote?: string | null) {
    return {
      isRunner: !!row && row.status === 'APPROVED',
      hasApplied: !!row,
      status: row?.status ?? null,
      enabled: row?.enabled ?? false,
      realName: row?.realName ?? null,
      phone: row?.phone ?? null,
      studentNo: row?.studentNo ?? null,
      agreementVersion: row?.agreementVersion ?? null,
      currentAgreementVersion: ERRAND_AGREEMENT_VERSION,
      agreementOutdated: !!row && row.agreementVersion !== ERRAND_AGREEMENT_VERSION,
      agreedAt: row?.agreedAt?.toISOString() ?? null,
      reviewNote: reviewNote ?? row?.reviewNote ?? null,
    };
  }

  static isUniqueError(e: unknown): boolean {
    return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
  }
}
