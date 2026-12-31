import { BizException } from '../../src/common/exceptions/biz.exception';
import { WxAccessTokenService } from '../../src/common/wx/wx-access-token.service';

// 微信平台级 access_token 用 cgi-bin/stable_token（POST）获取：
// - 不再是 cgi-bin/token（会被同 AppID 其他调用/进程刷新作废 → 内容安全 40001）
// - force_refresh 固定 false，缓存命中原样复用，提前 60s 过期
// - 并发冷启动共享一次 in-flight 请求；失败不缓存、可重取
// - invalidateAccessToken 只清理匹配当前缓存的 token，不影响在途请求

type TokenPayload = {
  access_token?: string;
  expires_in?: number;
  errcode?: number;
  errmsg?: string;
};

function buildService(
  credentials: { appid?: string; secret?: string } = { appid: 'wx_appid', secret: 'wx_secret' },
): WxAccessTokenService {
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'WX_USER_APPID') return credentials.appid;
      if (key === 'WX_USER_SECRET') return credentials.secret;
      return undefined;
    }),
  };
  return new WxAccessTokenService(config as never);
}

function okResponse(payload: TokenPayload): Record<string, unknown> {
  return { ok: true, status: 200, json: async () => payload };
}

function installFetch(mock: jest.Mock): jest.Mock {
  (globalThis as { fetch: unknown }).fetch = mock;
  return mock;
}

async function expectBizCode(promise: Promise<unknown>, code: number): Promise<BizException> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(BizException);
  expect((caught as BizException).bizCode).toBe(code);
  return caught as BizException;
}

describe('WxAccessTokenService stable_token', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('请求 stable_token：POST + JSON 体含 grant_type/appid/secret/force_refresh:false', async () => {
    const fetchMock = installFetch(
      jest.fn().mockResolvedValueOnce(okResponse({ access_token: 'tok-1', expires_in: 7200 })),
    );
    const service = buildService();

    await expect(service.getAccessToken()).resolves.toBe('tok-1');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('https://api.weixin.qq.com/cgi-bin/stable_token');
    expect(call[1]?.method).toBe('POST');
    expect(call[1]?.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(call[1]?.body))).toEqual({
      grant_type: 'client_credential',
      appid: 'wx_appid',
      secret: 'wx_secret',
      force_refresh: false,
    });
  });

  it('缓存命中不发第二次请求；提前 60s 过期后刷新', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const fetchMock = installFetch(
      jest
        .fn()
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-1', expires_in: 7200 }))
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-2', expires_in: 7200 })),
    );
    const service = buildService();

    await expect(service.getAccessToken()).resolves.toBe('tok-1');
    await expect(service.getAccessToken()).resolves.toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 有效期 7200s，提前 60s 过期 → 7140s 边界前仍命中缓存
    now += (7200 - 60) * 1000 - 1;
    await expect(service.getAccessToken()).resolves.toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 到达过期点后重新获取
    now += 1;
    await expect(service.getAccessToken()).resolves.toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('并发 N 次冷启动只发一次请求，共享同一 token', async () => {
    let resolveFetch!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    const fetchMock = installFetch(jest.fn().mockReturnValueOnce(pending));
    const service = buildService();

    const calls = Array.from({ length: 5 }, () => service.getAccessToken());
    await Promise.resolve();
    resolveFetch(okResponse({ access_token: 'tok-concurrent', expires_in: 7200 }));

    await expect(Promise.all(calls)).resolves.toEqual(Array(5).fill('tok-concurrent'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('并发 N 次冷启动共享的请求失败后全部 reject，inFlight 已清可重新获取', async () => {
    let rejectFetch!: (reason: unknown) => void;
    const pending = new Promise((_, reject) => {
      rejectFetch = reject;
    });
    const fetchMock = installFetch(
      jest
        .fn()
        .mockReturnValueOnce(pending)
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-after-concurrent-fail', expires_in: 7200 })),
    );
    const service = buildService();

    const calls = Array.from({ length: 5 }, () => service.getAccessToken());
    await Promise.resolve();
    rejectFetch(new Error('network down'));

    const settled = await Promise.allSettled(calls);
    for (const item of settled) {
      expect(item.status).toBe('rejected');
      if (item.status === 'rejected') {
        expect(item.reason).toBeInstanceOf(BizException);
        expect((item.reason as BizException).bizCode).toBe(90003);
      }
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // inFlight 已清：再次调用重新发起请求并成功
    await expect(service.getAccessToken()).resolves.toBe('tok-after-concurrent-fail');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('invalidateAccessToken：传入当前缓存 token 时清空，下次重新获取', async () => {
    const fetchMock = installFetch(
      jest
        .fn()
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-1', expires_in: 7200 }))
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-2', expires_in: 7200 })),
    );
    const service = buildService();

    await service.getAccessToken();
    service.invalidateAccessToken('tok-1');

    await expect(service.getAccessToken()).resolves.toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('invalidateAccessToken：不传 token 时清空缓存', async () => {
    const fetchMock = installFetch(
      jest
        .fn()
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-1', expires_in: 7200 }))
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-2', expires_in: 7200 })),
    );
    const service = buildService();

    await service.getAccessToken();
    service.invalidateAccessToken();

    await expect(service.getAccessToken()).resolves.toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('invalidateAccessToken：传入旧 token（不等于当前缓存）不操作', async () => {
    const fetchMock = installFetch(
      jest.fn().mockResolvedValueOnce(okResponse({ access_token: 'tok-1', expires_in: 7200 })),
    );
    const service = buildService();

    await service.getAccessToken();
    service.invalidateAccessToken('tok-stale');

    await expect(service.getAccessToken()).resolves.toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('in-flight 期间 invalidateAccessToken 不影响在途请求结果', async () => {
    let resolveFetch!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    const fetchMock = installFetch(jest.fn().mockReturnValueOnce(pending));
    const service = buildService();

    const first = service.getAccessToken();
    await Promise.resolve();
    service.invalidateAccessToken();
    const second = service.getAccessToken();

    resolveFetch(okResponse({ access_token: 'tok-inflight', expires_in: 7200 }));
    await expect(Promise.all([first, second])).resolves.toEqual(['tok-inflight', 'tok-inflight']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('网络失败抛 90003 且不缓存，下次可重取', async () => {
    const fetchMock = installFetch(
      jest
        .fn()
        .mockRejectedValueOnce(new Error('network down'))
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-retry', expires_in: 7200 })),
    );
    const service = buildService();

    await expectBizCode(service.getAccessToken(), 90003);
    await expect(service.getAccessToken()).resolves.toBe('tok-retry');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('HTTP 非 200 抛 90003 且不缓存，下次可重取', async () => {
    const fetchMock = installFetch(
      jest
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
        .mockResolvedValueOnce(okResponse({ access_token: 'tok-after-500', expires_in: 7200 })),
    );
    const service = buildService();

    await expectBizCode(service.getAccessToken(), 90003);
    await expect(service.getAccessToken()).resolves.toBe('tok-after-500');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('返回 errcode 无 access_token 时抛 90003', async () => {
    installFetch(
      jest.fn().mockResolvedValueOnce(okResponse({ errcode: 40001, errmsg: 'invalid credential' })),
    );
    const service = buildService();

    const err = await expectBizCode(service.getAccessToken(), 90003);
    expect(err.message).toContain('invalid credential');
  });

  it('缺凭证：production 抛 90003，非 production 返回 mock-access-token 且不发请求', async () => {
    const fetchMock = installFetch(jest.fn());
    const service = buildService({});

    process.env.NODE_ENV = 'production';
    await expectBizCode(service.getAccessToken(), 90003);

    process.env.NODE_ENV = 'test';
    await expect(service.getAccessToken()).resolves.toBe('mock-access-token');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
