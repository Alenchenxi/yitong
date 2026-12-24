import { PATH_METADATA } from '@nestjs/common/constants';
import { AppConfigController } from '../../src/modules/app-config/app-config.controller';
import { AppConfigService } from '../../src/modules/app-config/app-config.service';
import {
  DEFAULT_REPORT_REASONS,
  normalizeReportReasons,
  REPORT_CUSTOM_REASON_LABEL,
  REPORT_REASONS_KEY,
  resolveReportReasonInput,
  validateReportReasonsInput,
} from '../../src/modules/app-config/report-reasons';
import { AdminService } from '../../src/modules/admin/admin.service';
import { IS_PUBLIC_KEY } from '../../src/modules/auth/public.decorator';

describe('P13 举报原因配置化', () => {
  function buildConfig(value?: unknown) {
    const prisma = {
      appConfig: {
        findUnique: jest.fn().mockResolvedValue(
          value === undefined ? null : { key: REPORT_REASONS_KEY, value },
        ),
      },
    };
    const service = new AppConfigService(prisma as never);
    return { service, controller: new AppConfigController(service), prisma };
  }

  it('未配置时返回内置 6 项（含「其他」）', async () => {
    const { controller } = buildConfig();
    await expect(controller.getReportReasons()).resolves.toEqual({
      code: 0,
      data: { reasons: DEFAULT_REPORT_REASONS },
      message: 'ok',
    });
  });

  it('公开接口固定注册为 /app-config/report-reasons 且无需登录', () => {
    const controllerPath = Reflect.getMetadata(PATH_METADATA, AppConfigController);
    const method = AppConfigController.prototype.getReportReasons;
    expect(controllerPath).toBe('app-config');
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe('report-reasons');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, method)).toBe(true);
  });

  it('读取已配置列表并补回缺失的「其他」；脏值回退默认', () => {
    expect(normalizeReportReasons(['广告引流', '辱骂骚扰'])).toEqual([
      '广告引流',
      '辱骂骚扰',
      REPORT_CUSTOM_REASON_LABEL,
    ]);
    expect(normalizeReportReasons('["广告引流"]')).toEqual(['广告引流', REPORT_CUSTOM_REASON_LABEL]);
    expect(normalizeReportReasons('not-json')).toEqual(DEFAULT_REPORT_REASONS);
    expect(normalizeReportReasons([])).toEqual(DEFAULT_REPORT_REASONS);
  });

  it('写入校验：拒绝空/重复/超长/超数量，并固定保留「其他」', () => {
    expect(validateReportReasonsInput([' 广告引流 ', '其他'])).toEqual([
      '广告引流',
      '其他',
    ]);
    expect(validateReportReasonsInput(['新人引导'])).toEqual([
      '新人引导',
      REPORT_CUSTOM_REASON_LABEL,
    ]);
    expect(() => validateReportReasonsInput([])).toThrow('举报原因列表不能为空');
    expect(() => validateReportReasonsInput(['广告引流', '广告引流'])).toThrow('举报原因重复');
    expect(() => validateReportReasonsInput(['x'.repeat(21)])).toThrow('举报原因最多 20 字');
    expect(() => validateReportReasonsInput(Array.from({ length: 21 }, (_, i) => `原因${i}`))).toThrow(
      '举报原因最多 20 项',
    );
  });

  it('resolveReportReason：命中内置 / 自定义优先 / 无效 reasonId 拒绝 / 旧 reason 兼容 / 空返回 undefined', async () => {
    const { service } = buildConfig(['广告引流', '人身攻击', '其他']);
    await expect(service.resolveReportReason({ reasonId: '广告引流' })).resolves.toBe('广告引流');
    await expect(
      service.resolveReportReason({ reasonId: '其他', customReason: '  违规引流  ' }),
    ).resolves.toBe('违规引流');
    await expect(service.resolveReportReason({ reason: '历史自由理由' })).resolves.toBe('历史自由理由');
    await expect(service.resolveReportReason({})).resolves.toBeUndefined();
    await expect(service.resolveReportReason({ reasonId: '不存在的原因' })).rejects.toMatchObject({
      bizCode: 40003,
    });
    await expect(service.resolveReportReason({ reasonId: '其他' })).rejects.toMatchObject({
      bizCode: 40003,
    });
    expect(() => resolveReportReasonInput({ customReason: 'x'.repeat(201) }, ['其他'])).toThrow(
      '自定义举报原因最多 200 字',
    );
  });

  it('管理端读取/更新举报原因走 AppConfig report.reasons，并校验平台管理员 + 审计', async () => {
    const prisma = {
      appConfig: {
        findUnique: jest.fn().mockResolvedValue({ value: ['广告引流', '其他'] }),
        upsert: jest.fn().mockImplementation(async (args) => args.create),
      },
    };
    const accessService = {
      assertPlatform: jest.fn(),
      audit: jest.fn().mockResolvedValue(undefined),
    };
    const access = { adminId: 'admin-1', openid: 'admin-openid', isPlatform: true } as never;
    const admin = new AdminService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      accessService as never,
    );
    await expect(admin.getReportReasons(access)).resolves.toEqual({ reasons: ['广告引流', '其他'] });
    await expect(admin.updateReportReasons(['辱骂骚扰'], 'admin-openid', access)).resolves.toEqual({
      reasons: ['辱骂骚扰', REPORT_CUSTOM_REASON_LABEL],
    });
    expect(accessService.assertPlatform).toHaveBeenCalledTimes(2);
    expect(accessService.assertPlatform).toHaveBeenCalledWith(access);
    expect(prisma.appConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: REPORT_REASONS_KEY },
        create: expect.objectContaining({
          key: REPORT_REASONS_KEY,
          value: ['辱骂骚扰', REPORT_CUSTOM_REASON_LABEL],
          updatedBy: 'admin-openid',
        }),
      }),
    );
    expect(accessService.audit).toHaveBeenCalledWith(
      access,
      'report_reasons.update',
      'app_config',
      REPORT_REASONS_KEY,
      { reasons: ['辱骂骚扰', REPORT_CUSTOM_REASON_LABEL] },
    );
  });
});
