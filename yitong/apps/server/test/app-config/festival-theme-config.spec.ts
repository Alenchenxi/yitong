import { PATH_METADATA } from '@nestjs/common/constants';
import { AppConfigController } from '../../src/modules/app-config/app-config.controller';
import {
  FESTIVAL_THEME_ENABLED_KEY,
  FESTIVAL_THEME_FORCED_KEY,
  AppConfigService,
} from '../../src/modules/app-config/app-config.service';
import {
  FESTIVAL_THEME_KEYS,
  isFestivalThemeKey,
} from '../../src/modules/app-config/festival-theme';
import { AdminService } from '../../src/modules/admin/admin.service';
import { IS_PUBLIC_KEY } from '../../src/modules/auth/public.decorator';

describe('节日主题远程配置', () => {
  const platformAccess = { adminId: 'admin-1', openid: 'admin-openid', isPlatform: true } as never;
  const accessService = { assertPlatform: () => undefined, audit: async () => undefined };
  function buildAppConfig(rows: Array<{ key: string; value: unknown }> = []) {
    const prisma = {
      appConfig: {
        findMany: jest.fn().mockResolvedValue(rows),
      },
    };
    const service = new AppConfigService(prisma as never);
    return { controller: new AppConfigController(service), service, prisma };
  }

  function buildAdmin(prisma: Record<string, unknown>) {
    return new AdminService(prisma as never, {} as never, {} as never, {} as never, accessService as never);
  }

  it('白名单固定为与小程序 FESTIVAL_RULES 对齐的 10 个节日 key', () => {
    expect([...FESTIVAL_THEME_KEYS]).toEqual([
      'new-year',
      'spring-festival',
      'valentine',
      'lantern-festival',
      'labor-day',
      'dragon-boat',
      'qixi',
      'mid-autumn',
      'national-day',
      'christmas',
    ]);
    expect(isFestivalThemeKey('christmas')).toBe(true);
    expect(isFestivalThemeKey('not-a-festival')).toBe(false);
    expect(isFestivalThemeKey('')).toBe(false);
  });

  it('公开接口固定注册为 /app-config/festival-theme 且无需登录', () => {
    const controllerPath = Reflect.getMetadata(PATH_METADATA, AppConfigController);
    const method = AppConfigController.prototype.getFestivalThemeConfig;
    expect(controllerPath).toBe('app-config');
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe('festival-theme');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, method)).toBe(true);
  });

  it('未配置时公开接口默认开启且不指定节日', async () => {
    const { controller } = buildAppConfig();

    await expect(controller.getFestivalThemeConfig()).resolves.toEqual({
      code: 0,
      data: { festivalThemeEnabled: true, forcedFestivalKey: '' },
      message: 'ok',
    });
  });

  it('公开接口返回管理员保存的开关与强制节日', async () => {
    const { controller } = buildAppConfig([
      { key: FESTIVAL_THEME_ENABLED_KEY, value: false },
      { key: FESTIVAL_THEME_FORCED_KEY, value: 'spring-festival' },
    ]);

    await expect(controller.getFestivalThemeConfig()).resolves.toEqual({
      code: 0,
      data: { festivalThemeEnabled: false, forcedFestivalKey: 'spring-festival' },
      message: 'ok',
    });
  });

  it('显式关闭开关生效，脏值回落默认（enabled=true / forced=空串）', async () => {
    const disabled = buildAppConfig([{ key: FESTIVAL_THEME_ENABLED_KEY, value: false }]);
    await expect(disabled.service.getFestivalThemeConfig()).resolves.toEqual({
      festivalThemeEnabled: false,
      forcedFestivalKey: '',
    });

    const dirty = buildAppConfig([
      { key: FESTIVAL_THEME_ENABLED_KEY, value: 'false' },
      { key: FESTIVAL_THEME_FORCED_KEY, value: 'not-a-festival' },
    ]);
    await expect(dirty.service.getFestivalThemeConfig()).resolves.toEqual({
      festivalThemeEnabled: true,
      forcedFestivalKey: '',
    });

    const dirtyTypes = buildAppConfig([
      { key: FESTIVAL_THEME_ENABLED_KEY, value: 0 },
      { key: FESTIVAL_THEME_FORCED_KEY, value: 123 },
    ]);
    await expect(dirtyTypes.service.getFestivalThemeConfig()).resolves.toEqual({
      festivalThemeEnabled: true,
      forcedFestivalKey: '',
    });
  });

  it('管理端设置列表包含默认开启的开关与默认空串的强制节日', async () => {
    const prisma = {
      appConfig: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const admin = buildAdmin(prisma);

    await expect(admin.getSettings(platformAccess)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: FESTIVAL_THEME_ENABLED_KEY, value: true }),
        expect.objectContaining({ key: FESTIVAL_THEME_FORCED_KEY, value: '' }),
      ]),
    );
  });

  it('管理端设置列表回显已保存值，脏值回落默认', async () => {
    const prisma = {
      appConfig: {
        findMany: jest.fn().mockResolvedValue([
          { key: FESTIVAL_THEME_ENABLED_KEY, value: false, updatedAt: new Date(0), updatedBy: 'admin' },
          { key: FESTIVAL_THEME_FORCED_KEY, value: '  christmas  ', updatedAt: new Date(0), updatedBy: 'admin' },
        ]),
      },
    };
    const admin = buildAdmin(prisma);

    const settings = await admin.getSettings(platformAccess);
    expect(settings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: FESTIVAL_THEME_ENABLED_KEY, value: false }),
        expect.objectContaining({ key: FESTIVAL_THEME_FORCED_KEY, value: 'christmas' }),
      ]),
    );

    const dirtyPrisma = {
      appConfig: {
        findMany: jest.fn().mockResolvedValue([
          { key: FESTIVAL_THEME_ENABLED_KEY, value: 'no', updatedAt: new Date(0), updatedBy: 'admin' },
          { key: FESTIVAL_THEME_FORCED_KEY, value: 'unknown', updatedAt: new Date(0), updatedBy: 'admin' },
        ]),
      },
    };
    const dirtyAdmin = buildAdmin(dirtyPrisma);
    await expect(dirtyAdmin.getSettings(platformAccess)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: FESTIVAL_THEME_ENABLED_KEY, value: true }),
        expect.objectContaining({ key: FESTIVAL_THEME_FORCED_KEY, value: '' }),
      ]),
    );
  });

  it.each([true, false])('管理端允许写入节日主题开关 %p', async (value) => {
    const prisma = {
      appConfig: {
        upsert: jest.fn().mockImplementation(async (args) => args.create),
      },
    };
    const admin = buildAdmin(prisma);

    await admin.updateSetting(FESTIVAL_THEME_ENABLED_KEY, value, 'admin-openid', platformAccess);

    expect(prisma.appConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: FESTIVAL_THEME_ENABLED_KEY },
        create: expect.objectContaining({
          key: FESTIVAL_THEME_ENABLED_KEY,
          value,
          updatedBy: 'admin-openid',
        }),
      }),
    );
  });

  it.each(['true', 1, null, undefined])('管理端拒绝非法节日主题开关 %p', async (value) => {
    const prisma = { appConfig: { upsert: jest.fn() } };
    const admin = buildAdmin(prisma);

    await expect(
      admin.updateSetting(FESTIVAL_THEME_ENABLED_KEY, value, 'admin-openid', platformAccess),
    ).rejects.toMatchObject({ bizCode: 40003, status: 400, message: '节日主题开关必须为布尔值' });
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });

  it('管理端允许写入白名单节日 key 并去除首尾空白、空串恢复跟随日期', async () => {
    const prisma = {
      appConfig: {
        upsert: jest.fn().mockImplementation(async (args) => args.create),
      },
    };
    const admin = buildAdmin(prisma);

    await admin.updateSetting(FESTIVAL_THEME_FORCED_KEY, '  spring-festival  ', 'admin-openid', platformAccess);
    expect(prisma.appConfig.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { key: FESTIVAL_THEME_FORCED_KEY },
        create: expect.objectContaining({ value: 'spring-festival', updatedBy: 'admin-openid' }),
      }),
    );

    await admin.updateSetting(FESTIVAL_THEME_FORCED_KEY, '', 'admin-openid', platformAccess);
    expect(prisma.appConfig.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { key: FESTIVAL_THEME_FORCED_KEY },
        create: expect.objectContaining({ value: '' }),
      }),
    );
  });

  it.each(['unknown-key', 'Christmas', 123, null, true, undefined])(
    '管理端拒绝非法强制节日值 %p',
    async (value) => {
      const prisma = { appConfig: { upsert: jest.fn() } };
      const admin = buildAdmin(prisma);

      await expect(
        admin.updateSetting(FESTIVAL_THEME_FORCED_KEY, value, 'admin-openid', platformAccess),
      ).rejects.toMatchObject({ bizCode: 40003, status: 400, message: '节日主题指定值无效' });
      expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
    },
  );

  it('不支持的管理端配置 key 仍返回 40004', async () => {
    const prisma = { appConfig: { upsert: jest.fn() } };
    const admin = buildAdmin(prisma);

    await expect(admin.updateSetting('theme.unknown', true, 'admin-openid', platformAccess)).rejects.toMatchObject({
      bizCode: 40004,
      status: 400,
    });
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });
});
