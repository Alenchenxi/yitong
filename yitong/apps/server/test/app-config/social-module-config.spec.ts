import { AppConfigController } from '../../src/modules/app-config/app-config.controller';
import {
  SOCIAL_MODULE_ENABLED_KEY,
  AppConfigService,
} from '../../src/modules/app-config/app-config.service';
import { AdminService } from '../../src/modules/admin/admin.service';
import { PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../../src/modules/auth/public.decorator';

describe('交友模块展示配置', () => {
  function buildAppConfig(value?: unknown) {
    const prisma = {
      appConfig: {
        findUnique: jest.fn().mockResolvedValue(
          value === undefined ? null : { key: SOCIAL_MODULE_ENABLED_KEY, value },
        ),
      },
    };
    const service = new AppConfigService(prisma as never);
    return { controller: new AppConfigController(service), prisma };
  }

  it('未配置时公开接口默认关闭交友模块', async () => {
    const { controller } = buildAppConfig();

    await expect(controller.getSocialModuleVisibility()).resolves.toEqual({
      code: 0,
      data: { socialEnabled: false },
      message: 'ok',
    });
  });

  it('公开接口固定注册为 /app-config/social 且无需登录', () => {
    const controllerPath = Reflect.getMetadata(PATH_METADATA, AppConfigController);
    const method = AppConfigController.prototype.getSocialModuleVisibility;
    const methodPath = Reflect.getMetadata(PATH_METADATA, method);
    const isPublic = Reflect.getMetadata(IS_PUBLIC_KEY, method);

    expect(controllerPath).toBe('app-config');
    expect(methodPath).toBe('social');
    expect(isPublic).toBe(true);
  });

  it.each([true, false])('公开接口返回管理员保存的布尔值 %p', async (value) => {
    const { controller } = buildAppConfig(value);

    await expect(controller.getSocialModuleVisibility()).resolves.toEqual({
      code: 0,
      data: { socialEnabled: value },
      message: 'ok',
    });
  });

  it.each(['true', 1, null])('数据库中的非布尔旧值 %p 按关闭处理', async (value) => {
    const { controller } = buildAppConfig(value);

    await expect(controller.getSocialModuleVisibility()).resolves.toEqual({
      code: 0,
      data: { socialEnabled: false },
      message: 'ok',
    });
  });

  it.each([true, false])('管理端允许写入交友模块开关 %p', async (value) => {
    const prisma = {
      appConfig: {
        upsert: jest.fn().mockImplementation(async (args) => args.create),
      },
    };
    const admin = new AdminService(prisma as never, {} as never, {} as never, {} as never, {} as never);

    await admin.updateSetting(SOCIAL_MODULE_ENABLED_KEY, value, 'admin-openid');

    expect(prisma.appConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: SOCIAL_MODULE_ENABLED_KEY },
        create: expect.objectContaining({
          key: SOCIAL_MODULE_ENABLED_KEY,
          value,
          updatedBy: 'admin-openid',
        }),
      }),
    );
  });

  it('管理端设置列表包含默认关闭的交友模块开关', async () => {
    const prisma = {
      appConfig: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const admin = new AdminService(prisma as never, {} as never, {} as never, {} as never, {} as never);

    await expect(admin.getSettings()).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: SOCIAL_MODULE_ENABLED_KEY,
          value: false,
        }),
      ]),
    );
  });

  it.each(['true', 1, null])('管理端拒绝非法交友模块开关 %p 并给出中文标签', async (value) => {
    const prisma = {
      appConfig: {
        upsert: jest.fn(),
      },
    };
    const admin = new AdminService(prisma as never, {} as never, {} as never, {} as never, {} as never);

    await expect(
      admin.updateSetting(SOCIAL_MODULE_ENABLED_KEY, value, 'admin-openid'),
    ).rejects.toMatchObject({
      bizCode: 40003,
      status: 400,
      response: { code: 40003, message: '交友模块配置必须为布尔值' },
    });
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });
});
