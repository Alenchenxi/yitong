import { BizException } from '../../src/common/exceptions/biz.exception';
import { ModerationService } from '../../src/modules/moderation/moderation.service';
import Jimp from 'jimp';

// 内容安全 fail-closed 加固单测：
// 核心口径——未从微信拿到明确审核结论（文本缺 suggest / 图片缺 errcode / errcode 业务错误 /
// 响应非 JSON / 请求失败 / 图片下载或规范化失败）时，
// 生产环境必须抛 90003 拒绝发布（fail-closed），不得像旧实现那样 `?? 'pass'` 默认放行。
// 图片 v1 口径：errcode 0=通过、87014=违规；请求体为二进制（先下载图片规范化）。

type SecCheckJson = Record<string, unknown>;

interface TokenStub {
  isMock: () => boolean;
  getAccessToken: jest.Mock;
  invalidateAccessToken: jest.Mock;
}

// 默认 getAccessToken 恒返回同一 token（invalidate 后换不到新 token → 跳过重试）
function makeTokenStub(tokens: string[] = ['test-access-token']): TokenStub {
  let idx = 0;
  return {
    isMock: () => false,
    getAccessToken: jest.fn(async () => tokens[Math.min(idx++, tokens.length - 1)] ?? 'test-access-token'),
    invalidateAccessToken: jest.fn(),
  };
}

function buildService(tokens?: string[]): ModerationService {
  return new ModerationService(makeTokenStub(tokens) as never);
}

function buildServiceWithStub(wxToken: TokenStub): ModerationService {
  return new ModerationService(wxToken as never);
}

// 生成一张合法的极小 JPEG（供图片下载 mock 使用，jimp 可解析）
async function tinyJpeg(): Promise<Buffer> {
  const image = await Jimp.create(4, 4, 0xff0000ff);
  return image.getBufferAsync(Jimp.MIME_JPEG);
}

function imageDownloadResponse(jpeg: Buffer): Record<string, unknown> {
  const bytes = new Uint8Array(jpeg);
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => bytes.buffer,
  };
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

function mockFetchJson(payload: SecCheckJson): void {
  mockFetchSequence([jsonApiResponse(payload)]);
}

function mockFetchHttpError(status: number): void {
  (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValueOnce({
    ok: false,
    status,
    json: async () => ({}),
  });
}

// HTTP 200 但响应体不是合法 JSON（res.json() reject）——与「请求失败」分支区分覆盖
function mockFetchInvalidJsonBody(): void {
  (globalThis as { fetch: unknown }).fetch = jest.fn().mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => {
      throw new Error('Unexpected token < in JSON');
    },
  });
}

async function expectBizCode(promise: Promise<void>, code: number): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(BizException);
  expect((caught as BizException).bizCode).toBe(code);
}

// 捕获 BizException 本体（断言 message 用）；未抛出返回 undefined
async function captureBiz(promise: Promise<void>): Promise<BizException | undefined> {
  try {
    await promise;
  } catch (err) {
    return err as BizException;
  }
  return undefined;
}

describe('ModerationService fail-closed 加固', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  describe('checkText（文本）', () => {
    it('明确 suggest=pass 时放行', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchJson({ errcode: 0, result: { suggest: 'pass', label: 100 } });
      await expect(buildService().checkText('正常内容', 'openid_1')).resolves.toBeUndefined();
    });

    it('明确 suggest=risky 时抛 90002', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchJson({ errcode: 0, result: { suggest: 'risky', label: 20001 } });
      await expectBizCode(buildService().checkText('违规内容', 'openid_1'), 90002);
    });

    it('suggest=review 时不拦截（留给人工复审）', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchJson({ errcode: 0, result: { suggest: 'review', label: 20002 } });
      await expect(buildService().checkText('疑似内容', 'openid_1')).resolves.toBeUndefined();
    });

    it('result 缺失时回退 detail[0].suggest=risky 仍拦截', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchJson({ errcode: 0, detail: [{ strategy: 'content_model', suggest: 'risky' }] });
      await expectBizCode(buildService().checkText('违规内容', 'openid_1'), 90002);
    });

    it('HTTP 200 + errcode=40001（token 失效）生产环境抛 90003，不得默认放行', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchJson({ errcode: 40001, errmsg: 'invalid credential' });
      await expectBizCode(buildService().checkText('任意内容', 'openid_1'), 90003);
    });

    it('HTTP 200 + errcode=40001 非生产环境 fail-open 放行', async () => {
      process.env.NODE_ENV = 'test';
      mockFetchJson({ errcode: 40001, errmsg: 'invalid credential' });
      await expect(buildService().checkText('任意内容', 'openid_1')).resolves.toBeUndefined();
    });

    it('errcode=0 但缺 suggest 生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchJson({ errcode: 0, errmsg: 'ok' });
      await expectBizCode(buildService().checkText('任意内容', 'openid_1'), 90003);
    });

    it('响应体非 JSON 生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchInvalidJsonBody();
      await expectBizCode(buildService().checkText('任意内容', 'openid_1'), 90003);
    });

    it('请求网络失败生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      (globalThis as { fetch: unknown }).fetch = jest.fn().mockRejectedValueOnce(new Error('network down'));
      await expectBizCode(buildService().checkText('任意内容', 'openid_1'), 90003);
    });

    it('HTTP 非 200 生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchHttpError(500);
      await expectBizCode(buildService().checkText('任意内容', 'openid_1'), 90003);
    });
  });

  describe('checkImage（图片，v1 二进制协议）', () => {
    it('errcode=87014（违规）时抛 90002', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      const fetchMock = mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 87014, errmsg: 'risky content' }),
      ]);
      await expectBizCode(buildService().checkImage('https://cos.example/x.jpg'), 90002);
      // 第二次 fetch（img_sec_check）应以二进制提交，而非 JSON media_url
      const call = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
      expect(String(call[0])).toContain('/wxa/img_sec_check');
      expect(call[1]?.headers).toMatchObject({ 'Content-Type': 'application/octet-stream' });
    });

    it('errcode=0 时放行', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 0, errmsg: 'ok' }),
      ]);
      await expect(buildService().checkImage('https://cos.example/x.jpg')).resolves.toBeUndefined();
    });

    it('HTTP 200 + errcode=40001 生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);
      await expectBizCode(buildService().checkImage('https://cos.example/x.jpg'), 90003);
    });

    it('errcode 缺失（非标准响应）生产环境抛 90003，不默认放行', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errmsg: 'ok' }),
      ]);
      await expectBizCode(buildService().checkImage('https://cos.example/x.jpg'), 90003);
    });

    it('响应体非 JSON 生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      mockFetchSequence([
        imageDownloadResponse(jpeg),
        {
          ok: true,
          status: 200,
          json: async () => {
            throw new Error('Unexpected token < in JSON');
          },
        },
      ]);
      await expectBizCode(buildService().checkImage('https://cos.example/x.jpg'), 90003);
    });

    it('图片下载失败（非 200）生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      mockFetchSequence([{ ok: false, status: 404 }]);
      await expectBizCode(buildService().checkImage('https://cos.example/x.jpg'), 90003);
    });

    it('图片内容非法（jimp 无法解析）生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      const junk = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
      mockFetchSequence([
        { ok: true, status: 200, arrayBuffer: async () => junk.buffer },
        jsonApiResponse({ errcode: 0 }),
      ]);
      const err = await captureBiz(buildService().checkImage('https://cos.example/x.jpg'));
      expect(err?.bizCode).toBe(90003);
      // CR-006 确定性拒绝：报具体原因而非笼统「服务不可用」
      expect(err?.message).toBe('图片格式不支持安全审核，请更换图片后重试');
    });

    it('不可解码图片非生产环境同样确定性拒绝（直抛不区分环境，同 90002 口径）', async () => {
      process.env.NODE_ENV = 'test';
      const junk = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
      mockFetchSequence([
        { ok: true, status: 200, arrayBuffer: async () => junk.buffer },
        jsonApiResponse({ errcode: 0 }),
      ]);
      const err = await captureBiz(buildService().checkImage('https://cos.example/x.jpg'));
      expect(err?.bizCode).toBe(90003);
      expect(err?.message).toBe('图片格式不支持安全审核，请更换图片后重试');
    });

    it('API 请求网络失败生产环境抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      const fetchMock = jest.fn();
      fetchMock.mockResolvedValueOnce(imageDownloadResponse(jpeg));
      fetchMock.mockRejectedValueOnce(new Error('network down'));
      (globalThis as { fetch: unknown }).fetch = fetchMock;
      await expectBizCode(buildService().checkImage('https://cos.example/x.jpg'), 90003);
    });
  });

  describe('token 失效重试（40001 / 40014 / 42001）', () => {
    it('checkText 遇 40001 清缓存换新 token 后重试成功', async () => {
      process.env.NODE_ENV = 'production';
      const stub = makeTokenStub(['t1', 't2']);
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 0, result: { suggest: 'pass', label: 100 } }),
      ]);
      await expect(buildServiceWithStub(stub).checkText('正常内容', 'openid_1')).resolves.toBeUndefined();
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
      expect(stub.invalidateAccessToken).toHaveBeenCalledTimes(1);
      expect(stub.invalidateAccessToken).toHaveBeenCalledWith('t1');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String((fetchMock.mock.calls[1] as [string])[0])).toContain('access_token=t2');
    });

    it.each([40001, 40014, 42001])('checkText 遇 %i 均触发换 token 重试', async (errcode) => {
      process.env.NODE_ENV = 'production';
      const stub = makeTokenStub(['t1', 't2']);
      mockFetchSequence([
        jsonApiResponse({ errcode, errmsg: 'token error' }),
        jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
      ]);
      await expect(buildServiceWithStub(stub).checkText('内容', 'openid_1')).resolves.toBeUndefined();
      expect(stub.invalidateAccessToken).toHaveBeenCalledWith('t1');
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('checkText 重试仍 40001：生产抛 90003 且只重试一次', async () => {
      process.env.NODE_ENV = 'production';
      const stub = makeTokenStub(['t1', 't2', 't3']);
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);
      await expectBizCode(buildServiceWithStub(stub).checkText('内容', 'openid_1'), 90003);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('checkText 重试仍 40001：非生产 fail-open 且只重试一次', async () => {
      process.env.NODE_ENV = 'test';
      const stub = makeTokenStub(['t1', 't2', 't3']);
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);
      await expect(buildServiceWithStub(stub).checkText('内容', 'openid_1')).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('checkText 换到的新 token 与旧 token 相同时跳过重试，按不可用处理', async () => {
      process.env.NODE_ENV = 'production';
      const stub = makeTokenStub(['t1']);
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);
      await expectBizCode(buildServiceWithStub(stub).checkText('内容', 'openid_1'), 90003);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(stub.invalidateAccessToken).toHaveBeenCalledWith('t1');
    });

    it('checkText 刷新 token 抛 90003：生产抛 90003（不可用文案）且不重试', async () => {
      process.env.NODE_ENV = 'production';
      const stub = makeTokenStub(['t1']);
      stub.getAccessToken
        .mockResolvedValueOnce('t1')
        .mockRejectedValueOnce(new BizException(90003, '微信 access_token 获取失败'));
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);
      const err = await captureBiz(
        buildServiceWithStub(stub).checkText('内容', 'openid_1'),
      );
      expect(err?.bizCode).toBe(90003);
      expect(err?.message).toBe('内容安全服务不可用，请稍后重试');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(stub.invalidateAccessToken).toHaveBeenCalledWith('t1');
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('checkText 刷新 token 抛 90003：非生产 fail-open 放行且不重试', async () => {
      process.env.NODE_ENV = 'test';
      const stub = makeTokenStub(['t1']);
      stub.getAccessToken
        .mockResolvedValueOnce('t1')
        .mockRejectedValueOnce(new BizException(90003, '微信 access_token 获取失败'));
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);
      await expect(
        buildServiceWithStub(stub).checkText('内容', 'openid_1'),
      ).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('checkText 非 token 类 errcode（45009）不重试', async () => {
      process.env.NODE_ENV = 'production';
      const stub = makeTokenStub(['t1', 't2']);
      const fetchMock = mockFetchSequence([
        jsonApiResponse({ errcode: 45009, errmsg: 'reach max api daily quota limit' }),
      ]);
      await expectBizCode(buildServiceWithStub(stub).checkText('内容', 'openid_1'), 90003);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(stub.invalidateAccessToken).not.toHaveBeenCalled();
      expect(stub.getAccessToken).toHaveBeenCalledTimes(1);
    });

    it('checkText 重试后遇非 token 业务错误：生产抛 90003', async () => {
      process.env.NODE_ENV = 'production';
      const stub = makeTokenStub(['t1', 't2']);
      mockFetchSequence([
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 45009, errmsg: 'quota limit' }),
      ]);
      await expectBizCode(buildServiceWithStub(stub).checkText('内容', 'openid_1'), 90003);
    });

    it('checkImage 遇 40001 清缓存重试成功，且复用图片字节不重新下载', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      const stub = makeTokenStub(['t1', 't2']);
      const fetchMock = mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 0, errmsg: 'ok' }),
      ]);
      await expect(
        buildServiceWithStub(stub).checkImage('https://cos.example/x.jpg'),
      ).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(3);
      // 图片仅下载一次
      const urls = fetchMock.mock.calls.map((c) => String(c[0]));
      expect(urls.filter((u) => u === 'https://cos.example/x.jpg')).toHaveLength(1);
      expect(urls[1]).toContain('/wxa/img_sec_check');
      expect(urls[2]).toContain('access_token=t2');
      // 重试复用同一份图片字节，不重新编码/下载
      const firstBody = (fetchMock.mock.calls[1] as [string, RequestInit])[1]?.body;
      const retryBody = (fetchMock.mock.calls[2] as [string, RequestInit])[1]?.body;
      expect(retryBody).toBe(firstBody);
      expect(stub.invalidateAccessToken).toHaveBeenCalledWith('t1');
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('checkImage 刷新 token 抛 90003：生产抛 90003 且不重试', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      const stub = makeTokenStub(['t1']);
      stub.getAccessToken
        .mockResolvedValueOnce('t1')
        .mockRejectedValueOnce(new BizException(90003, '微信 access_token 获取失败'));
      const fetchMock = mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);
      const err = await captureBiz(
        buildServiceWithStub(stub).checkImage('https://cos.example/x.jpg'),
      );
      expect(err?.bizCode).toBe(90003);
      expect(err?.message).toBe('内容安全服务不可用，请稍后重试');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('checkImage 重试仍 40001：生产抛 90003 且只重试一次', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      const stub = makeTokenStub(['t1', 't2', 't3']);
      const fetchMock = mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
        jsonApiResponse({ errcode: 40001, errmsg: 'invalid credential' }),
      ]);
      await expectBizCode(
        buildServiceWithStub(stub).checkImage('https://cos.example/x.jpg'),
        90003,
      );
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(stub.getAccessToken).toHaveBeenCalledTimes(2);
    });

    it('checkImage 非 token 错误（87014）不重试，直接抛 90002', async () => {
      process.env.NODE_ENV = 'production';
      const jpeg = await tinyJpeg();
      const stub = makeTokenStub(['t1', 't2']);
      const fetchMock = mockFetchSequence([
        imageDownloadResponse(jpeg),
        jsonApiResponse({ errcode: 87014, errmsg: 'risky content' }),
      ]);
      await expectBizCode(
        buildServiceWithStub(stub).checkImage('https://cos.example/x.jpg'),
        90002,
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(stub.invalidateAccessToken).not.toHaveBeenCalled();
    });
  });
});
