import { ConfigService } from '@nestjs/config';
import { WxAccessTokenService } from '../../src/common/wx/wx-access-token.service';
import { BizException } from '../../src/common/exceptions/biz.exception';

// WxAccessTokenService 单测：stable_token 请求契约 / 缓存 / 并发去重 / 失效 / 失败不缓存。
// 安排于 test/moderation/（仓库当前无 test/common/ 目录，见计划允许的回落路径）。

function buildService(overrides: Record<string, string | undefined> = {}): WxAccessTokenService {
  const values: Record<string, string | undefined> = {
    WX_USER_APPID: 'wx-appid',
    WX_USER_SECRET: 'wx-secret',
    ...overrides,
  };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService;
  return new WxAccessTokenService(config);
}

function tokenResponse(
  payload: Record<string, unknown> = { access_token: 'tok-1', expires_in: 7200 },
): Record<string, unknown> {
  return { ok: true, status: 200, json: async () => payload };
}

function mockFetch(...responses: Array<Record<string, unknown> | Error>): jest.Mock {
  const fetchMock = jest.fn();
  for (const r of responses) {
    if (r instanceof Error) fetchMock.mockRejectedValueOnce(r);
    else fetchMock.mockResolvedValueOnce(r);
  }
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  return fetchMock;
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

describe('WxAccessTokenService（stable_token）', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('以 POST stable_token 提交 grant_type/appid/secret/force_refresh:false', async () => {
    const fetchMock = mockFetch(tokenResponse());
    const token = await buildService().getAccessToken();
    expect(token).toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.weixin.qq.com/cgi-bin/stable_token');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual({
      grant_type: 'client_credential',
      appid: 'wx-appid',
      secret: 'wx-secret',
      force_refresh: false,
    });
  });

  it('缓存命中不重复请求，过期后刷新', async () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const fetchMock = mockFetch(tokenResponse(), tokenResponse({ access_token: 'tok-2', expires_in: 7200 }));
    const svc = buildService();

    expect(await svc.getAccessToken()).toBe('tok-1');
    now += 1000;
    expect(await svc.getAccessToken()).toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 提前 60s 过期：expiresAt = 起始 + 7200s - 60s
    now = 1_000_000 + 7200_000 - 60_000 + 1;
    expect(await svc.getAccessToken()).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('并发 N 次只发一次请求', async () => {
    let resolveFetch!: (v: unknown) => void;
    const pending = new Promise((r) => {
      resolveFetch = r;
    });
    const fetchMock = jest.fn().mockReturnValue(pending);
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const svc = buildService();

    const calls = Array.from({ length: 5 }, () => svc.getAccessToken());
    resolveFetch(tokenResponse());
    const tokens = await Promise.all(calls);
    expect(tokens).toEqual(Array(5).fill('tok-1'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('invalidateAccessToken 传入当前缓存 token 时清空缓存', async () => {
    const fetchMock = mockFetch(tokenResponse(), tokenResponse({ access_token: 'tok-2' }));
    const svc = buildService();
    expect(await svc.getAccessToken()).toBe('tok-1');
    svc.invalidateAccessToken('tok-1');
    expect(await svc.getAccessToken()).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('invalidateAccessToken 不传 token 时无条件清空缓存', async () => {
    const fetchMock = mockFetch(tokenResponse(), tokenResponse({ access_token: 'tok-2' }));
    const svc = buildService();
    await svc.getAccessToken();
    svc.invalidateAccessToken();
    expect(await svc.getAccessToken()).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('invalidateAccessToken 传入旧 token（不等于当前缓存）时不操作', async () => {
    const fetchMock = mockFetch(tokenResponse());
    const svc = buildService();
    expect(await svc.getAccessToken()).toBe('tok-1');
    svc.invalidateAccessToken('tok-old');
    expect(await svc.getAccessToken()).toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('in-flight 期间调用 invalidate 不影响进行中的请求', async () => {
    let resolveFetch!: (v: unknown) => void;
    const pending = new Promise((r) => {
      resolveFetch = r;
    });
    const fetchMock = jest.fn().mockReturnValue(pending);
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    const svc = buildService();

    const p1 = svc.getAccessToken();
    svc.invalidateAccessToken();
    const p2 = svc.getAccessToken();
    resolveFetch(tokenResponse());
    expect(await Promise.all([p1, p2])).toEqual(['tok-1', 'tok-1']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // 请求完成后缓存生效
    expect(await svc.getAccessToken()).toBe('tok-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('网络失败抛 90003 且不缓存，下次可重取', async () => {
    const fetchMock = mockFetch(new Error('network down'), tokenResponse({ access_token: 'tok-2' }));
    const svc = buildService();
    await expectBizCode(svc.getAccessToken(), 90003);
    expect(await svc.getAccessToken()).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('HTTP 非 200 抛 90003 且不缓存', async () => {
    const fetchMock = mockFetch({ ok: false, status: 502 }, tokenResponse({ access_token: 'tok-2' }));
    const svc = buildService();
    await expectBizCode(svc.getAccessToken(), 90003);
    expect(await svc.getAccessToken()).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('返回 errcode 且无 access_token 时抛 90003 且不缓存', async () => {
    const fetchMock = mockFetch(
      tokenResponse({ errcode: 40013, errmsg: 'invalid appid' }),
      tokenResponse({ access_token: 'tok-2' }),
    );
    const svc = buildService();
    await expectBizCode(svc.getAccessToken(), 90003);
    expect(await svc.getAccessToken()).toBe('tok-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('缺凭证：production 抛 90003 且不请求微信', async () => {
    process.env.NODE_ENV = 'production';
    const fetchMock = mockFetch(tokenResponse());
    const svc = buildService({ WX_USER_APPID: undefined, WX_USER_SECRET: undefined });
    expect(svc.isMock()).toBe(true);
    await expectBizCode(svc.getAccessToken(), 90003);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('缺凭证：非 production 返回 mock-access-token 且不请求微信', async () => {
    process.env.NODE_ENV = 'test';
    const fetchMock = mockFetch(tokenResponse());
    const svc = buildService({ WX_USER_APPID: undefined, WX_USER_SECRET: undefined });
    expect(svc.isMock()).toBe(true);
    expect(await svc.getAccessToken()).toBe('mock-access-token');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
