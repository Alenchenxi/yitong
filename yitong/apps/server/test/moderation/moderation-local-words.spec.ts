import { BizException } from '../../src/common/exceptions/biz.exception';
import { ModerationService } from '../../src/modules/moderation/moderation.service';

// P21-05 本地内容安全词库单测：
// - 屏蔽词命中抛 90002（文案与微信内容安全一致，不泄露词库内容）
// - 白名单优先于屏蔽词：白名单词从文本剥离后再匹配屏蔽词
// - 空词库保持原有行为；脏配置宽松归一化；mock 模式同样执行本地词库检查
// - checkImage 不受本地词库影响

function buildService(options: {
  blockedWords?: string[];
  allowedWords?: string[];
  mock?: boolean;
  loadError?: Error;
} = {}) {
  const wxToken = {
    isMock: () => options.mock === true,
    getAccessToken: async () => 'test-access-token',
    invalidateAccessToken: jest.fn(),
  };
  const getModerationWordLists = jest.fn(async () => {
    if (options.loadError) throw options.loadError;
    return {
      blockedWords: options.blockedWords ?? [],
      allowedWords: options.allowedWords ?? [],
    };
  });
  const appConfig = { getModerationWordLists };
  const service = new ModerationService(wxToken as never, appConfig as never);
  return { service, getModerationWordLists };
}

describe('ModerationService 本地词库', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('命中屏蔽词抛 90002（mock 模式同样拦截），错误文案不泄露词库', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({ blockedWords: ['代考'], mock: true });

    let caught: unknown;
    try {
      await service.checkText('可以帮我代考吗', 'openid_1');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BizException);
    expect((caught as BizException).bizCode).toBe(90002);
    expect((caught as BizException).message).toBe('内容包含违规信息，请修改后重试');
    expect((caught as BizException).message).not.toContain('代考');
  });

  it('未命中屏蔽词放行（mock 模式）', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({ blockedWords: ['代考'], mock: true });
    await expect(service.checkText('正常内容', 'openid_1')).resolves.toBeUndefined();
  });

  it('大小写不敏感匹配（英文屏蔽词）', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({ blockedWords: ['WeChat'], mock: true });
    await expect(service.checkText('add my wechat now', 'openid_1')).rejects.toMatchObject({
      bizCode: 90002,
    });
  });

  it('白名单词从文本剥离后不再命中屏蔽词', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({
      blockedWords: ['微信'],
      allowedWords: ['学校微信'],
      mock: true,
    });
    await expect(service.checkText('请关注学校微信通知', 'openid_1')).resolves.toBeUndefined();
  });

  it('白名单优先于屏蔽词：同一词同时在白名单与屏蔽词时放行', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({
      blockedWords: ['通知'],
      allowedWords: ['通知'],
      mock: true,
    });
    await expect(service.checkText('重要通知', 'openid_1')).resolves.toBeUndefined();
  });

  it('白名单剥离后其余屏蔽词仍命中拦截', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({
      blockedWords: ['微信', '代考'],
      allowedWords: ['学校微信'],
      mock: true,
    });
    await expect(service.checkText('学校微信里找人代考', 'openid_1')).rejects.toMatchObject({
      bizCode: 90002,
    });
  });

  it('白名单剥离用空格占位，不因拼接产生新屏蔽词', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({
      blockedWords: ['AB'],
      allowedWords: ['B'],
      mock: true,
    });
    // 原文 AB 中 B 为白名单词：剥离后只剩 "A "，不应算命中屏蔽词 AB
    await expect(service.checkText('AB', 'openid_1')).resolves.toBeUndefined();
    const other = buildService({ blockedWords: ['AB'], allowedWords: ['X'], mock: true });
    await expect(other.service.checkText('AB', 'openid_1')).rejects.toMatchObject({
      bizCode: 90002,
    });
  });

  it('空词库保持原有行为（正常放行，不抛）', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({ mock: true });
    await expect(service.checkText('任意内容', 'openid_1')).resolves.toBeUndefined();
  });

  it('空内容直接返回，不读取词库', async () => {
    const { service, getModerationWordLists } = buildService({ blockedWords: ['代考'], mock: true });
    await expect(service.checkText('')).resolves.toBeUndefined();
    expect(getModerationWordLists).not.toHaveBeenCalled();
  });

  it('词库读取失败时降级为空词库并告警，不阻断业务', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = buildService({ loadError: new Error('db down'), mock: true });
    await expect(service.checkText('任意内容', 'openid_1')).resolves.toBeUndefined();
  });

  it('30s 内复用缓存，不重复读取 AppConfig', async () => {
    process.env.NODE_ENV = 'test';
    const { service, getModerationWordLists } = buildService({
      blockedWords: ['代考'],
      mock: true,
    });
    await service.checkText('正常内容', 'openid_1');
    await service.checkText('正常内容2', 'openid_1');
    expect(getModerationWordLists).toHaveBeenCalledTimes(1);
  });

  it('checkImage 不读取本地词库', async () => {
    process.env.NODE_ENV = 'test';
    const { service, getModerationWordLists } = buildService({ blockedWords: ['代考'], mock: true });
    await expect(service.checkImage('https://cos.example/x.jpg')).resolves.toBeUndefined();
    expect(getModerationWordLists).not.toHaveBeenCalled();
  });

  it('未注入 AppConfig 时保持原有行为', async () => {
    process.env.NODE_ENV = 'test';
    const wxToken = {
      isMock: () => true,
      getAccessToken: async () => 't',
      invalidateAccessToken: jest.fn(),
    };
    const service = new ModerationService(wxToken as never);
    await expect(service.checkText('任意内容', 'openid_1')).resolves.toBeUndefined();
  });
});
