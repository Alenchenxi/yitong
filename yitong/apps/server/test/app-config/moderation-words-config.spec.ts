import { PATH_METADATA } from '@nestjs/common/constants';
import { AppConfigController } from '../../src/modules/app-config/app-config.controller';
import { AppConfigService } from '../../src/modules/app-config/app-config.service';
import {
  MODERATION_ALLOWED_WORDS_KEY,
  MODERATION_BLOCKED_WORDS_KEY,
  MODERATION_MAX_WORD_LENGTH,
  MODERATION_MAX_WORDS,
  normalizeModerationWords,
  serializeModerationWords,
  validateModerationWordsInput,
} from '../../src/modules/app-config/moderation-words';
import { AdminService } from '../../src/modules/admin/admin.service';

// P21-05 内容安全词库配置：AppConfig KV（moderation.blocked_words / moderation.allowed_words），
// 管理端通过 GET /admin/settings 与 PUT /admin/settings/:key 读写；不提供公开接口（避免泄露词库）。

describe('P21-05 内容安全词库配置', () => {
  function buildAppConfig(rows: Array<{ key: string; value: unknown }>) {
    const prisma = {
      appConfig: {
        findMany: jest.fn().mockResolvedValue(rows),
      },
    };
    const service = new AppConfigService(prisma as never);
    return { service, prisma };
  }

  const platformAccess = { adminId: 'a', openid: 'o', adminTypeId: 't', adminTypeName: '平台管理员', isPlatform: true, allCommunities: true, communityIds: [], permissions: [] } as never;
  const accessService = { assertPlatform: jest.fn(), audit: jest.fn(async () => undefined) };
  function buildAdmin(prisma: Record<string, unknown>) {
    return new AdminService(prisma as never, {} as never, {} as never, {} as never, accessService as never);
  }

  it('读取归一化：缺失/脏值返回空词库', () => {
    expect(normalizeModerationWords(undefined)).toEqual([]);
    expect(normalizeModerationWords(null)).toEqual([]);
    expect(normalizeModerationWords(123)).toEqual([]);
    expect(normalizeModerationWords('')).toEqual([]);
    expect(normalizeModerationWords(' \n ,，;；、 ')).toEqual([]);
  });

  it('读取归一化：支持换行/中英文逗号/分号/顿号分隔，去空白、去重（忽略大小写）、跳过超长词', () => {
    expect(normalizeModerationWords('代考\n加微信, 刷单，兼职；wechat、WeChat')).toEqual([
      '代考',
      '加微信',
      '刷单',
      '兼职',
      'wechat',
    ]);
    expect(normalizeModerationWords(`正常\n${'长'.repeat(MODERATION_MAX_WORD_LENGTH + 1)}`)).toEqual([
      '正常',
    ]);
  });

  it('读取归一化：超过条数上限时截断到上限', () => {
    const raw = Array.from({ length: MODERATION_MAX_WORDS + 5 }, (_, i) => `w${i}`).join('\n');
    expect(normalizeModerationWords(raw)).toHaveLength(MODERATION_MAX_WORDS);
  });

  it('写入校验：严格校验字符串/单词语/数量/重复，归一化后换行拼接', () => {
    expect(() => validateModerationWordsInput(' 代考 \n 加微信,代考 ')).toThrow('屏蔽词重复');
    expect(validateModerationWordsInput(' 代考 \n 加微信，刷单；兼职、代写 ')).toEqual([
      '代考',
      '加微信',
      '刷单',
      '兼职',
      '代写',
    ]);
    expect(validateModerationWordsInput('', '白名单词')).toEqual([]);
    expect(() => validateModerationWordsInput(123)).toThrow('屏蔽词必须为字符串');
    expect(() => validateModerationWordsInput(['代考'])).toThrow('屏蔽词必须为字符串');
    expect(() => validateModerationWordsInput(`${'x'.repeat(MODERATION_MAX_WORD_LENGTH + 1)}`)).toThrow(
      `屏蔽词单个词最多 ${MODERATION_MAX_WORD_LENGTH} 字`,
    );
    const tooMany = Array.from({ length: MODERATION_MAX_WORDS + 1 }, (_, i) => `w${i}`).join('\n');
    expect(() => validateModerationWordsInput(tooMany)).toThrow(
      `屏蔽词最多 ${MODERATION_MAX_WORDS} 个`,
    );
    expect(serializeModerationWords(['a', 'b'])).toBe('a\nb');
    expect(serializeModerationWords([])).toBe('');
  });

  it('AppConfigService.getModerationWordLists 读取两个 key 并宽松归一化', async () => {
    const { service } = buildAppConfig([
      { key: MODERATION_BLOCKED_WORDS_KEY, value: '代考\n加微信' },
      { key: MODERATION_ALLOWED_WORDS_KEY, value: '学校微信，通知' },
    ]);
    await expect(service.getModerationWordLists()).resolves.toEqual({
      blockedWords: ['代考', '加微信'],
      allowedWords: ['学校微信', '通知'],
    });

    const dirty = buildAppConfig([
      { key: MODERATION_BLOCKED_WORDS_KEY, value: 42 },
      { key: MODERATION_ALLOWED_WORDS_KEY, value: ['not-string'] },
    ]);
    await expect(dirty.service.getModerationWordLists()).resolves.toEqual({
      blockedWords: [],
      allowedWords: [],
    });
  });

  it('AppConfigService.getModerationWordLists 只查询词库 key', async () => {
    const { service, prisma } = buildAppConfig([]);
    await service.getModerationWordLists();
    expect(prisma.appConfig.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: { in: [MODERATION_BLOCKED_WORDS_KEY, MODERATION_ALLOWED_WORDS_KEY] } },
      }),
    );
  });

  it('不提供公开词库接口（避免泄露词库内容）', () => {
    const prototype = AppConfigController.prototype as unknown as Record<string, unknown>;
    for (const name of Object.keys(prototype)) {
      if (typeof prototype[name] !== 'function') continue;
      const path = Reflect.getMetadata(PATH_METADATA, prototype[name] as object);
      if (typeof path === 'string') {
        expect(path).not.toMatch(/moderation|word/i);
      }
    }
  });

  it('管理端设置列表包含默认空串的屏蔽词/白名单词', async () => {
    const prisma = { appConfig: { findMany: jest.fn().mockResolvedValue([]) } };
    const admin = buildAdmin(prisma);

    await expect(admin.getSettings(platformAccess)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: MODERATION_BLOCKED_WORDS_KEY, value: '' }),
        expect.objectContaining({ key: MODERATION_ALLOWED_WORDS_KEY, value: '' }),
      ]),
    );
  });

  it('管理端设置列表回显已保存字符串，脏值回落空串', async () => {
    const clean = buildAdmin({
      appConfig: {
        findMany: jest.fn().mockResolvedValue([
          {
            key: MODERATION_BLOCKED_WORDS_KEY,
            value: '代考\n加微信',
            updatedAt: new Date(0),
            updatedBy: 'admin',
          },
        ]),
      },
    });
    await expect(clean.getSettings(platformAccess)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: MODERATION_BLOCKED_WORDS_KEY, value: '代考\n加微信' }),
        expect.objectContaining({ key: MODERATION_ALLOWED_WORDS_KEY, value: '' }),
      ]),
    );

    const dirty = buildAdmin({
      appConfig: {
        findMany: jest.fn().mockResolvedValue([
          { key: MODERATION_BLOCKED_WORDS_KEY, value: 123, updatedAt: new Date(0), updatedBy: 'a' },
        ]),
      },
    });
    await expect(dirty.getSettings(platformAccess)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: MODERATION_BLOCKED_WORDS_KEY, value: '' }),
      ]),
    );
  });

  it.each([
    [MODERATION_BLOCKED_WORDS_KEY, '屏蔽词'],
    [MODERATION_ALLOWED_WORDS_KEY, '白名单词'],
  ])('管理端写入 %s：归一化后换行保存，空串允许清空', async (key, label) => {
    const prisma = {
      appConfig: {
        upsert: jest.fn().mockImplementation(async (args) => args.create),
      },
    };
    const admin = buildAdmin(prisma);

    await admin.updateSetting(key, ` 代考 , 加微信\n刷单 `, 'admin-openid', platformAccess);
    expect(prisma.appConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key },
        create: expect.objectContaining({
          key,
          value: '代考\n加微信\n刷单',
          updatedBy: 'admin-openid',
        }),
      }),
    );

    prisma.appConfig.upsert.mockClear();
    await admin.updateSetting(key, '   ', 'admin-openid', platformAccess);
    expect(prisma.appConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ key, value: '' }),
      }),
    );

    prisma.appConfig.upsert.mockClear();
    await expect(admin.updateSetting(key, '代考\n代考', 'admin-openid', platformAccess)).rejects.toMatchObject({
      bizCode: 40003,
    });
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
    expect(label).toBeTruthy();
  });

  it.each([123, true, null, undefined, ['代考']])('管理端拒绝非法词库值 %p', async (value) => {
    const prisma = { appConfig: { upsert: jest.fn() } };
    const admin = buildAdmin(prisma);

    await expect(
      admin.updateSetting(MODERATION_BLOCKED_WORDS_KEY, value, 'admin-openid', platformAccess),
    ).rejects.toMatchObject({ bizCode: 40003, status: 400 });
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });

  it('管理端拒绝超长单词与超量词条', async () => {
    const prisma = { appConfig: { upsert: jest.fn() } };
    const admin = buildAdmin(prisma);

    await expect(
      admin.updateSetting(
        MODERATION_ALLOWED_WORDS_KEY,
        '长'.repeat(MODERATION_MAX_WORD_LENGTH + 1),
        'admin-openid',
        platformAccess,
      ),
    ).rejects.toMatchObject({ bizCode: 40003 });
    const tooMany = Array.from({ length: MODERATION_MAX_WORDS + 1 }, (_, i) => `w${i}`).join('\n');
    await expect(
      admin.updateSetting(MODERATION_ALLOWED_WORDS_KEY, tooMany, 'admin-openid', platformAccess),
    ).rejects.toMatchObject({ bizCode: 40003 });
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });
});
