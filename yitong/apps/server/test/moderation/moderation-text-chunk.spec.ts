import { BizException } from '../../src/common/exceptions/biz.exception';
import { ModerationService } from '../../src/modules/moderation/moderation.service';

// 超长文本内容安全分片单测：
// 微信 msgSecCheck 单次内容上限 2000 字，checkText 对 >2000 码点的文本按 2000 字/片、
// 相邻片重叠 100 码点、按 Unicode 码点切分串行送检；任一片 risky 抛 90002，
// 任一片无结论走 handleCheckUnavailable（生产 90003）；≤2000 字保持单次请求不变。

type SecCheckJson = Record<string, unknown>;

function buildService(): ModerationService {
  const wxToken = {
    isMock: () => false,
    getAccessToken: async () => 'test-access-token',
  };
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

// 提取每次 msgSecCheck 请求体中的 content
function sentContents(fetchMock: jest.Mock): string[] {
  return fetchMock.mock.calls.map((call) => {
    const args = call as unknown as [string, RequestInit];
    const body = JSON.parse(String(args[1]?.body ?? '{}')) as { content?: string };
    return body.content ?? '';
  });
}

function codePointLength(text: string): number {
  return Array.from(text).length;
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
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

describe('ModerationService 超长文本分片 checkText', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    jest.restoreAllMocks();
  });

  it('≤2000 字仅请求 1 次，原文送检', async () => {
    process.env.NODE_ENV = 'production';
    const content = 'a'.repeat(2000);
    const fetchMock = mockFetchSequence([jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } })]);
    await expect(buildService().checkText(content, 'openid_1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentContents(fetchMock)).toEqual([content]);
  });

  it('5000 字触发 3 次 fetch，每片 ≤2000 码点且相邻片重叠 100 字', async () => {
    process.env.NODE_ENV = 'production';
    const content = 'a'.repeat(5000);
    const fetchMock = mockFetchSequence([
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
    ]);
    await expect(buildService().checkText(content, 'openid_1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const contents = sentContents(fetchMock);
    expect(contents).toHaveLength(3);
    for (const chunk of contents) {
      expect(codePointLength(chunk)).toBeLessThanOrEqual(2000);
      expect(chunk.length).toBeGreaterThan(0);
    }
    // 相邻片重叠 100 字：后一片前 100 字等于前一片后 100 字
    const [first, second, third] = contents as [string, string, string];
    expect(first.slice(-100)).toBe(second.slice(0, 100));
    expect(second.slice(-100)).toBe(third.slice(0, 100));
    // 首片起点与末片终点覆盖全文，每片正好 2000/2000/1200
    expect(codePointLength(first)).toBe(2000);
    expect(codePointLength(second)).toBe(2000);
    expect(codePointLength(third)).toBe(1200);
  });

  it('第 2 片 risky 抛 90002 并停止后续送检', async () => {
    process.env.NODE_ENV = 'production';
    const fetchMock = mockFetchSequence([
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
      jsonApiResponse({ errcode: 0, result: { suggest: 'risky', label: 20001 } }),
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
    ]);
    await expectBizCode(buildService().checkText('a'.repeat(5000), 'openid_1'), 90002);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('第 2 片缺 suggest + production 抛 90003', async () => {
    process.env.NODE_ENV = 'production';
    const fetchMock = mockFetchSequence([
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
      jsonApiResponse({ errcode: 0, errmsg: 'ok' }),
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
    ]);
    await expectBizCode(buildService().checkText('a'.repeat(5000), 'openid_1'), 90003);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('超长 emoji 文本按码点切分，不拆代理对且每片 ≤2000 码点', async () => {
    process.env.NODE_ENV = 'production';
    const content = `a${'😀'.repeat(2500)}`;
    const fetchMock = mockFetchSequence([
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
      jsonApiResponse({ errcode: 0, result: { suggest: 'pass' } }),
    ]);
    await expect(buildService().checkText(content, 'openid_1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const chunk of sentContents(fetchMock)) {
      expect(codePointLength(chunk)).toBeLessThanOrEqual(2000);
      expect(hasLoneSurrogate(chunk)).toBe(false);
    }
  });
});
