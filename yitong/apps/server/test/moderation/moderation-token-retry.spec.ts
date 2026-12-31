import { BizException } from '../../src/common/exceptions/biz.exception';
import { ModerationService } from '../../src/modules/moderation/moderation.service';
import Jimp from 'jimp';

// 内容安全 token 失效（40001/40014/42001）自动恢复单测：
// - 遇 token 类 errcode：清缓存刷新 token → 重试 1 次（仅 1 次）
// - 刷新后 token 未变 / 重试仍失败：按不可用处理（生产 90003 fail-closed，非生产 fail-open）
// - 非 token 类 errcode 不重试；checkImage 重试复用已下载字节，submitMediaCheck 重试复用 body

type SecCheckJson = Record<string, unknown>;

type TokenStub = {
  isMock: () => boolean;
  getAccessToken: jest.Mock;
  invalidateAccessToken: jest.Mock;
};

// 可刷新的 token 桩：invalidate 匹配当前 token 后，下一次 getAccessToken 返回新 token
function buildRefreshableToken(initial = 'old-token', fresh = 'new-token'): TokenStub {
  let current = initial;
  return {
    isMock: () => false,
    getAccessToken: jest.fn(async () => current),
    invalidateAccessToken: jest.fn((token?: string) => {
      if (token === undefined || token === current) current = fresh;
    }),
  };
}

// token 不变的桩：invalidate 后仍返回同一 token（模拟微信侧未换新凭证）
function buildStaticToken(token = 'same-token'): TokenStub {
  return {
    isMock: () => false,
    getAccessToken: jest.fn(async () => token),
    invalidateAccessToken: jest.fn(),
  };
}

// 刷新失败的桩：首次取到旧 token，invalidate 后再取时抛错（模拟刷新 token 失败）
function buildFailingRefreshToken(initial = 'old-token'): TokenStub {
  return {
    isMock: () => false,
    getAccessToken: jest
      .fn()
      .mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new Error('wx token endpoint down')),
    invalidateAccessToken: jest.fn(),
  };
}

function buildService(wxToken: TokenStub): ModerationService {
  const appConfig = {
    getModerationWordLists: async () => ({ blockedWords: [], allowedWords: [] }),
  };
  return new ModerationService(wxToken as never, appConfig as never);
}

function jsonApiResponse(payload: SecCheckJson): Record<string, unknown> {
  return { ok: true, status: 200, json: async () => payload };
}

function mockFetchSequence(responses: Array<Record<string, unknown>>): jest.Mock {
  const fetchMock = jest.fn();
  for (const r of responses) fetchMock.mockResolvedValueOnce(r);
  (globalThis as { fetch: unknown }).fetch = fetchMock;
  return fetchMock;
}

async function tinyJpeg(): Promise<Buffer> {
  const image = await Jimp.create(4, 4, 0xff0000ff);
  return image.getBufferAsync(Jimp.MIME_JPEG);
}

function imageDownloadResponse(jpeg: Buffer): Record<string, unknown> {
  const bytes = new Uint8Array(jpeg);
  return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer };
}

function callArg(fetchMock: jest.Mock, index: number): [string, RequestInit] {
  return fetchMock.mock.calls[index] as unknown as [string, RequestInit];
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

describe('ModerationService token 失效自动恢复', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  describe('checkText', () => {
    it.each([40001, 40014, 42001])(
      'token 类 errcode %s 清缓存刷新后重试一次并成功',
      async (errcode) => {
        process.env.NODE_ENV = 'production';
        const wxToken = buildRefreshableToken();
        const fetchMock = mockFetchSequence([
          jsonApiResponse({ errcode, errmsg: 'token invalid' }),
          jsonApiResponse({ errcode: 0, result: { suggest: 'pass', label: 100 } }),
        ]);

        await expect(buildService(wxToken).checkText('正常内容', 'openid_1')).resolves.toBeUndefined();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(wxToken.invalidateAccessToken).toHaveBeenCalledWith('old-token');
        expect(wxToken.getAccessToken).toHaveBeenCalledTimes(2);
        expect(callArg(fetchMock, 0)[0]).toContain('/wxa/msg_sec_check?access_token=old-token');
        expect(callArg(fetchMock, 1)[0]).toContain('/wxa/msg_sec_check?access_token=new-token');
      },
    );

    it('刷新后 token 未变时跳过重试，生产按不可用抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildStaticToken();
      const fetchMock = mockFetchSequence([jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' })]);

      await expectBizCode(buildService(wxToken).checkText('任意内容', 'openid_1'), 90003);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledWith('same-token');
      expect(wxToken.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('重试仍 40001 时生产抛 90003，只重试一次', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildRefreshableToken();
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);

      await expectBizCode(buildService(wxToken).checkText('任意内容', 'openid_1'), 90003);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledTimes(1);
    });

    it('重试仍 40001 时非生产 fail-open 放行，只重试一次', async () => {
      process.env.NODE_ENV = 'test';
      const wxToken = buildRefreshableToken();
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);

      await expect(buildService(wxToken).checkText('任意内容', 'openid_1')).resolves.toBeUndefined();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledTimes(1);
    });

    it('非 token 类 errcode（如 45009）不重试，保持原 fail-closed 行为', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildRefreshableToken();
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 45009, errmsg: 'reach max api daily quota limit' }),
      ]);

      await expectBizCode(buildService(wxToken).checkText('任意内容', 'openid_1'), 90003);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(wxToken.invalidateAccessToken).not.toHaveBeenCalled();
      expect(wxToken.getAccessToken).toHaveBeenCalledTimes(1);
    });

    it('刷新 token 时 getAccessToken 抛错：不重试 fetch，生产抛 90003 内容安全不可用', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildFailingRefreshToken();
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);

      const err = await expectBizCode(buildService(wxToken).checkText('任意内容', 'openid_1'), 90003);

      expect(err.message).toBe('内容安全服务不可用，请稍后重试');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledWith('old-token');
      expect(wxToken.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('刷新 token 时 getAccessToken 抛错：不重试 fetch，非生产 fail-open 放行', async () => {
      process.env.NODE_ENV = 'test';
      const wxToken = buildFailingRefreshToken();
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);

      await expect(buildService(wxToken).checkText('任意内容', 'openid_1')).resolves.toBeUndefined();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledWith('old-token');
      expect(wxToken.getAccessToken).toHaveBeenCalledTimes(2);
    });
  });

  describe('checkImage', () => {
    it('token 类 errcode 刷新重试成功，且复用已下载图片字节、不重新下载', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildRefreshableToken();
      const jpeg = await tinyJpeg();
      const fetchMock = mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 0, errmsg: 'ok' }),
      ]);

      await expect(
        buildService(wxToken).checkImage('https://cos.example/x.jpg'),
      ).resolves.toBeUndefined();

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledWith('old-token');
      // 仅下载一次图片：第一、二次接口调用都是 img_sec_check
      expect(callArg(fetchMock, 0)[0]).toBe('https://cos.example/x.jpg');
      expect(callArg(fetchMock, 1)[0]).toContain('/wxa/img_sec_check?access_token=old-token');
      expect(callArg(fetchMock, 2)[0]).toContain('/wxa/img_sec_check?access_token=new-token');
      // 重试复用同一已规范化字节，而非重新下载
      expect(callArg(fetchMock, 2)[1]?.body).toBe(callArg(fetchMock, 1)[1]?.body);
    });

    it('重试仍 40001 时生产抛 90003，只重试一次且不重新下载图片', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildRefreshableToken();
      const jpeg = await tinyJpeg();
      const fetchMock = mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);

      await expectBizCode(buildService(wxToken).checkImage('https://cos.example/x.jpg'), 90003);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      const downloadCalls = fetchMock.mock.calls.filter(
        (call) => String((call as unknown as [string])[0]) === 'https://cos.example/x.jpg',
      );
      expect(downloadCalls).toHaveLength(1);
    });

    it('非 token 类 errcode（87014 违规）不重试，仍抛 90002', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildRefreshableToken();
      const jpeg = await tinyJpeg();
      const fetchMock = mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 87014, errmsg: 'risky content' }),
      ]);

      await expectBizCode(buildService(wxToken).checkImage('https://cos.example/x.jpg'), 90002);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(wxToken.invalidateAccessToken).not.toHaveBeenCalled();
    });
  });

  describe('submitMediaCheck', () => {
    it('token 类 errcode 清缓存刷新后重试一次并复用 body', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildRefreshableToken();
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 0, errmsg: 'ok', trace_id: 'trace_retry' }),
      ]);

      const res = await buildService(wxToken).submitMediaCheck({
        mediaUrl: 'https://cdn.example/a.jpg',
        openid: 'openid_1',
      });

      expect(res.traceId).toBe('trace_retry');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledWith('old-token');
      expect(callArg(fetchMock, 0)[0]).toContain('/wxa/media_check_async?access_token=old-token');
      expect(callArg(fetchMock, 1)[0]).toContain('/wxa/media_check_async?access_token=new-token');
      expect(callArg(fetchMock, 1)[1]?.body).toBe(callArg(fetchMock, 0)[1]?.body);
    });

    it('重试仍 40001 时生产抛 90003，只重试一次', async () => {
      process.env.NODE_ENV = 'production';
      const wxToken = buildRefreshableToken();
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);

      await expectBizCode(
        buildService(wxToken).submitMediaCheck({
          mediaUrl: 'https://cdn.example/a.jpg',
          openid: 'openid_1',
        }),
        90003,
      );

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledTimes(1);
    });

    it('重试仍 40001 时非生产 fail-open 返回 null，只重试一次', async () => {
      process.env.NODE_ENV = 'test';
      const wxToken = buildRefreshableToken();
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);

      const res = await buildService(wxToken).submitMediaCheck({
        mediaUrl: 'https://cdn.example/a.jpg',
        openid: 'openid_1',
      });

      expect(res.traceId).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(wxToken.invalidateAccessToken).toHaveBeenCalledTimes(1);
    });
  });
});
