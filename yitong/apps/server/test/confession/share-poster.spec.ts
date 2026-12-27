/**
 * P24-04 分享海报小程序码回归测试：全部使用 mock，不连接数据库/微信接口，不产生测试数据。
 */
import { HttpStatus, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PartyState, PostStatus } from '@prisma/client';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { WxQrcodeService } from '../../src/common/wx/wx-qrcode.service';
import { IS_PUBLIC_KEY } from '../../src/modules/auth/public.decorator';
import { ConfessionController } from '../../src/modules/confession/confession.controller';
import { SharePosterService } from '../../src/modules/confession/share-poster.service';

function buildWxQrcode(options: {
  mock?: boolean;
  envVersion?: string;
  token?: string;
} = {}) {
  const config = {
    get: jest.fn((key: string) => (key === 'WX_QRCODE_ENV_VERSION' ? options.envVersion : undefined)),
  };
  const wxToken = {
    isMock: jest.fn().mockReturnValue(options.mock === true),
    getAccessToken: jest.fn().mockResolvedValue(options.token ?? 'token_123'),
  };
  const service = new WxQrcodeService(config as never, wxToken as never);
  return { service, config, wxToken };
}

function imageResponse() {
  const bytes = Buffer.alloc(256, 1);
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'image/png' },
    arrayBuffer: async () => bytes,
  } as unknown as Response;
}

describe('WxQrcodeService', () => {
  const originalEnv = process.env.NODE_ENV;
  const originalFetch = global.fetch;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('缺少凭证且非生产环境返回 mock 占位（不调微信接口）', async () => {
    process.env.NODE_ENV = 'development';
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    const { service, wxToken } = buildWxQrcode({ mock: true });

    const res = await service.getUnlimited({ scene: 'p=post_1', page: 'pages/post-detail/index' });

    expect(res).toEqual({
      available: false,
      mock: true,
      imageBase64: null,
      mimeType: null,
      hint: '开发环境未配置微信凭证，海报暂不展示小程序码',
    });
    expect(wxToken.getAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('生产环境缺凭证 fail-closed 抛 90003', async () => {
    process.env.NODE_ENV = 'production';
    const { service } = buildWxQrcode({ mock: true });

    await expect(
      service.getUnlimited({ scene: 'p=post_1', page: 'pages/post-detail/index' }),
    ).rejects.toMatchObject({ bizCode: 90003 });
  });

  it.each([
    [{ scene: '', page: 'pages/post-detail/index' }, 'scene 空'],
    [{ scene: 'p=' + 'a'.repeat(31), page: 'pages/post-detail/index' }, 'scene 超 32 字符'],
    [{ scene: 'p=post 1', page: 'pages/post-detail/index' }, 'scene 含非法字符'],
    [{ scene: 'p=post_1', page: '/pages/post-detail/index' }, 'page 以 / 开头'],
    [{ scene: 'p=post_1', page: '' }, 'page 为空'],
  ])('参数不合法（%s）拒绝生成', async (params) => {
    const { service, wxToken } = buildWxQrcode();
    await expect(service.getUnlimited(params)).rejects.toMatchObject({ bizCode: 90003 });
    expect(wxToken.getAccessToken).not.toHaveBeenCalled();
  });

  it('调用 getwxacodeunlimit 并带 access_token/scene/page/check_path/env_version/width', async () => {
    process.env.NODE_ENV = 'development';
    const fetchMock = jest.fn().mockResolvedValue(imageResponse());
    global.fetch = fetchMock as unknown as typeof fetch;
    const { service, wxToken } = buildWxQrcode({ token: 'wx_token' });

    const res = await service.getUnlimited({ scene: 'p=post_1', page: 'pages/post-detail/index' });

    expect(res.available).toBe(true);
    expect(res.mock).toBe(false);
    expect(res.mimeType).toBe('image/png');
    expect(res.imageBase64).toBe(Buffer.alloc(256, 1).toString('base64'));
    expect(wxToken.getAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=wx_token');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      scene: 'p=post_1',
      page: 'pages/post-detail/index',
      check_path: false,
      env_version: 'develop',
      width: 430,
      auto_color: false,
    });
  });

  it('同一 scene/page/width 命中缓存不重复请求微信', async () => {
    process.env.NODE_ENV = 'production';
    const fetchMock = jest.fn().mockResolvedValue(imageResponse());
    global.fetch = fetchMock as unknown as typeof fetch;
    const { service, wxToken } = buildWxQrcode();

    await service.getUnlimited({ scene: 'p=post_1', page: 'pages/post-detail/index' });
    await service.getUnlimited({ scene: 'p=post_1', page: 'pages/post-detail/index' });
    await service.getUnlimited({ scene: 'p=post_2', page: 'pages/post-detail/index' });

    expect(wxToken.getAccessToken).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.env_version).toBe('release');
  });

  it('WX_QRCODE_ENV_VERSION 可覆盖默认版本', async () => {
    process.env.NODE_ENV = 'production';
    const fetchMock = jest.fn().mockResolvedValue(imageResponse());
    global.fetch = fetchMock as unknown as typeof fetch;
    const { service } = buildWxQrcode({ envVersion: 'trial' });

    await service.getUnlimited({ scene: 'p=post_1', page: 'pages/post-detail/index' });
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.env_version).toBe('trial');
  });

  it('微信返回 JSON 错误体时抛 90003 并透出 errmsg', async () => {
    process.env.NODE_ENV = 'development';
    const payload = Buffer.from(JSON.stringify({ errcode: 41030, errmsg: 'invalid page' }), 'utf8');
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      arrayBuffer: async () => payload,
    } as unknown as Response);
    global.fetch = fetchMock as unknown as typeof fetch;
    const { service } = buildWxQrcode();

    await expect(
      service.getUnlimited({ scene: 'p=post_1', page: 'pages/post-detail/index' }),
    ).rejects.toThrow(/invalid page/);
  });

  it('微信 HTTP 非 2xx / 网络异常均抛 90003', async () => {
    process.env.NODE_ENV = 'development';
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 502 }) as unknown as typeof fetch;
    const { service } = buildWxQrcode();
    await expect(
      service.getUnlimited({ scene: 'p=post_1', page: 'pages/post-detail/index' }),
    ).rejects.toMatchObject({ bizCode: 90003, status: HttpStatus.BAD_GATEWAY });

    global.fetch = jest.fn().mockRejectedValue(new Error('timeout')) as unknown as typeof fetch;
    await expect(
      service.getUnlimited({ scene: 'p=post_2', page: 'pages/post-detail/index' }),
    ).rejects.toMatchObject({ bizCode: 90003, status: HttpStatus.BAD_GATEWAY });
  });
});

function buildPosterService(overrides: {
  post?: Record<string, unknown> | null;
  party?: Record<string, unknown> | null;
  referralCode?: string;
} = {}) {
  const prisma = {
    post: { findFirst: jest.fn().mockResolvedValue('post' in overrides ? overrides.post : { id: 'post_1' }) },
    party: {
      findUnique: jest
        .fn()
        .mockResolvedValue('party' in overrides ? overrides.party : { id: 'party_1', state: PartyState.OPEN }),
    },
  };
  const visibilityMarker = { marker: 'visibility' };
  const publicationPolicy = {
    postVisibilityFilter: jest.fn().mockReturnValue(visibilityMarker),
  };
  const referral = {
    getMyCode: jest.fn().mockResolvedValue({ code: overrides.referralCode ?? 'ABCDEF', createdAt: '2026-12-27T00:00:00.000Z' }),
  };
  const wxQrcode = {
    getUnlimited: jest.fn().mockResolvedValue({
      available: true,
      mock: false,
      imageBase64: 'aW1hZ2U=',
      mimeType: 'image/png',
      hint: '',
    }),
  };
  const service = new SharePosterService(
    prisma as never,
    wxQrcode as never,
    publicationPolicy as never,
    referral as never,
  );
  return { service, prisma, publicationPolicy, referral, wxQrcode, visibilityMarker };
}

describe('SharePosterService', () => {
  it('帖子小程序码：仅公开已审核未删帖，scene=p=<postId>，页面 post-detail', async () => {
    const { service, prisma, publicationPolicy, visibilityMarker, wxQrcode } = buildPosterService();

    const res = await service.getQrcode('user_1', { type: 'post', targetId: 'post_1' });

    expect(res).toMatchObject({
      type: 'post',
      page: 'pages/post-detail/index',
      scene: 'p=post_1',
      available: true,
      mock: false,
      imageBase64: 'aW1hZ2U=',
    });
    expect(prisma.post.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'post_1',
        deletedAt: null,
        status: PostStatus.APPROVED,
        visibility: 'PUBLIC',
        AND: [visibilityMarker],
      },
      select: { id: true },
    });
    expect(publicationPolicy.postVisibilityFilter).toHaveBeenCalledWith('');
    expect(wxQrcode.getUnlimited).toHaveBeenCalledWith({
      scene: 'p=post_1',
      page: 'pages/post-detail/index',
      width: 430,
    });
  });

  it('匿名帖也不泄露作者真实 uid：scene 仅含 postId 且查询不取 authorId', async () => {
    const { service, prisma, wxQrcode } = buildPosterService();
    // 模拟匿名帖：即便数据库行带 authorId，服务只 select id，scene 也不会出现 uid
    prisma.post.findFirst.mockResolvedValue({ id: 'post_anon', authorId: 'user_secret_author' });

    const res = await service.getQrcode('user_viewer', { type: 'post', targetId: 'post_anon' });

    expect(res.scene).toBe('p=post_anon');
    expect(res.scene).not.toContain('user_secret_author');
    expect(wxQrcode.getUnlimited).toHaveBeenCalledWith(
      expect.objectContaining({ scene: 'p=post_anon' }),
    );
    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ select: { id: true } }),
    );
  });

  it('帖子不存在/不可见/非法 id 抛 20003 且不调微信', async () => {
    const notFound = buildPosterService({ post: null });
    await expect(notFound.service.getPostQrcode('post_missing')).rejects.toMatchObject({ bizCode: 20003 });
    expect(notFound.wxQrcode.getUnlimited).not.toHaveBeenCalled();

    const badId = buildPosterService();
    await expect(badId.service.getPostQrcode('p=1&uid=user_secret')).rejects.toMatchObject({ bizCode: 20003 });
    await expect(badId.service.getPostQrcode('a'.repeat(29))).rejects.toMatchObject({ bizCode: 20003 });
    expect(badId.prisma.post.findFirst).not.toHaveBeenCalled();
  });

  it('攒局小程序码：scene=y=<partyId>，页面 party/detail；不存在 72001，已解散 72003', async () => {
    const open = buildPosterService();
    const res = await open.service.getQrcode('user_1', { type: 'party', targetId: 'party_1' });
    expect(res).toMatchObject({ type: 'party', page: 'pages/party/detail/index', scene: 'y=party_1' });

    const missing = buildPosterService({ party: null });
    await expect(missing.service.getPartyQrcode('party_x')).rejects.toMatchObject({ bizCode: 72001 });

    const disbanded = buildPosterService({ party: { id: 'party_1', state: PartyState.DISBANDED } });
    await expect(disbanded.service.getPartyQrcode('party_1')).rejects.toMatchObject({ bizCode: 72003 });
    expect(disbanded.wxQrcode.getUnlimited).not.toHaveBeenCalled();
  });

  it('攒局场景必须登录', async () => {
    const { service, wxQrcode } = buildPosterService();
    await expect(service.getQrcode('', { type: 'party', targetId: 'party_1' })).rejects.toMatchObject({
      bizCode: 10001,
    });
    expect(wxQrcode.getUnlimited).not.toHaveBeenCalled();
  });

  it('邀请小程序码：仅取当前登录用户自己的邀请码，scene=r=<code>，忽略前端 targetId', async () => {
    const { service, referral, prisma, wxQrcode } = buildPosterService({ referralCode: 'K7M2QX' });

    const res = await service.getQrcode('user_1', { type: 'referral', targetId: 'user_other' });

    expect(res).toMatchObject({
      type: 'referral',
      page: 'pages/referral/index',
      scene: 'r=K7M2QX',
    });
    expect(referral.getMyCode).toHaveBeenCalledWith('user_1');
    expect(prisma.post.findFirst).not.toHaveBeenCalled();
    expect(wxQrcode.getUnlimited).toHaveBeenCalledWith({
      scene: 'r=K7M2QX',
      page: 'pages/referral/index',
      width: 430,
    });
  });

  it('邀请场景未登录 10001 / 非法邀请码 80001', async () => {
    const { service } = buildPosterService();
    await expect(service.getQrcode('', { type: 'referral' })).rejects.toMatchObject({ bizCode: 10001 });

    const badCode = buildPosterService({ referralCode: 'bad-code' });
    await expect(badCode.service.getReferralQrcode('user_1')).rejects.toMatchObject({ bizCode: 80001 });
    expect(badCode.wxQrcode.getUnlimited).not.toHaveBeenCalled();
  });

  it('白名单兜底：未知 scene 类型抛 40000', async () => {
    const { service, wxQrcode } = buildPosterService();
    await expect(
      service.getQrcode('user_1', { type: 'other' as never }),
    ).rejects.toMatchObject({ bizCode: 40000 });
    expect(wxQrcode.getUnlimited).not.toHaveBeenCalled();
  });
});

describe('ConfessionController 分享海报路由契约', () => {
  it('公开帖子小程序码路由 @Public，白名单场景路由需登录', () => {
    const proto = ConfessionController.prototype as unknown as Record<string, unknown>;
    const publicHandler = ConfessionController.prototype.postPosterQrcode;
    const authHandler = ConfessionController.prototype.sharePosterQrcode;
    expect(Reflect.getMetadata(PATH_METADATA, publicHandler)).toBe('posts/:id/poster-qrcode');
    expect(Reflect.getMetadata(METHOD_METADATA, publicHandler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, publicHandler)).toBe(true);
    expect(Reflect.getMetadata(PATH_METADATA, authHandler)).toBe('share/poster/qrcode');
    expect(Reflect.getMetadata(METHOD_METADATA, authHandler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, authHandler)).toBeUndefined();
    expect(proto).toBeDefined();
  });
});
