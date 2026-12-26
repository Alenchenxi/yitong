import crypto from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { BizException } from '../../src/common/exceptions/biz.exception';
import {
  WxTransferService,
  mapBatchDetailState,
  mapBillState,
} from '../../src/common/wx/wx-transfer.service';
import { ErrandTransferService } from '../../src/modules/errand/errand-transfer.service';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const API_V3_KEY = '0123456789abcdef0123456789abcdef';
const BASE_CREDS: Record<string, string> = {
  WX_USER_APPID: 'wx_user_appid',
  WX_PAY_MCH_ID: '1900000001',
  WX_PAY_MCH_SERIAL_NO: 'MCH_SERIAL_NO',
  WX_PAY_PRIVATE_KEY: privateKey,
  WX_PAY_PLATFORM_PUBLIC_KEY: publicKey,
  WX_PAY_API_V3_KEY: API_V3_KEY,
};

function mockJson(status: number, body: unknown) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  } as unknown as Response;
}

function parseAuthHeader(header: string) {
  const pick = (key: string) => header.match(new RegExp(`${key}="([^"]*)"`))?.[1] ?? '';
  return {
    mchid: pick('mchid'),
    nonce: pick('nonce_str'),
    timestamp: pick('timestamp'),
    serialNo: pick('serial_no'),
    signature: pick('signature'),
  };
}

function buildNotify(plain: Record<string, unknown>, opts: { timestamp?: number; nonce?: string; key?: string } = {}) {
  const key = opts.key ?? API_V3_KEY;
  const iv = 'abcdefghijkl';
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'));
  cipher.setAAD(Buffer.from('mch_transfer', 'utf8'));
  const enc = Buffer.concat([cipher.update(JSON.stringify(plain), 'utf8'), cipher.final()]);
  const ciphertext = Buffer.concat([enc, cipher.getAuthTag()]).toString('base64');
  const rawBody = JSON.stringify({
    resource: { ciphertext, nonce: iv, associated_data: 'mch_transfer' },
  });
  const timestamp = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const nonce = opts.nonce ?? 'notifynonce';
  const message = `${timestamp}\n${nonce}\n${rawBody}\n`;
  const signature = crypto.sign('sha256', Buffer.from(message, 'utf8'), privateKey).toString('base64');
  return { rawBody, headers: { timestamp, nonce, signature } };
}

function makeWx(config: Record<string, string> = {}) {
  return new WxTransferService(new ConfigService({ ...BASE_CREDS, ...config }));
}

describe('P22 W2 微信商家转账：就绪检测 / 状态映射 / 签名请求 / 回调验签', () => {
  const originalFetch = global.fetch;
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.NODE_ENV = originalEnv;
    delete process.env.ERRAND_MOCK_TRANSFER_FAIL;
    jest.restoreAllMocks();
  });

  it('映射函数：新/旧版状态覆盖', () => {
    expect(mapBillState('ACCEPTED').state).toBe('PROCESSING');
    expect(mapBillState('PROCESSING').state).toBe('PROCESSING');
    expect(mapBillState('TRANSFERING').state).toBe('PROCESSING');
    expect(mapBillState('CANCELING').state).toBe('PROCESSING');
    expect(mapBillState('WAIT_USER_CONFIRM').state).toBe('WAIT_USER_CONFIRM');
    expect(mapBillState('SUCCESS').state).toBe('SUCCESS');
    expect(mapBillState('FAIL').state).toBe('FAILED');
    expect(mapBillState('CANCELLED').state).toBe('FAILED');
    expect(mapBillState('WHATEVER').state).toBe('PROCESSING');
    expect(mapBatchDetailState('PENDING').state).toBe('PROCESSING');
    expect(mapBatchDetailState('SUCCESS').state).toBe('SUCCESS');
    expect(mapBatchDetailState('FAIL').state).toBe('FAILED');
    expect(mapBatchDetailState('CANCELLED').state).toBe('FAILED');
  });

  it('isReady：复用 WX_PAY_* 凭证就绪；WX_TRANSFER_* 覆盖；缺任一或 mode 非法不就绪', () => {
    const base = makeWx();
    expect(base.isReady()).toBe(true);
    expect(base.getMode()).toBe('bill');
    expect(base.getClientConfig()).toEqual({ mchId: '1900000001', appId: 'wx_user_appid' });

    // 完全不配凭证
    expect(new WxTransferService(new ConfigService({})).isReady()).toBe(false);
    // 缺 APIv3 key 长度不对
    expect(makeWx({ WX_PAY_API_V3_KEY: 'short' }).isReady()).toBe(false);
    // 缺私钥
    expect(makeWx({ WX_PAY_PRIVATE_KEY: '' }).isReady()).toBe(false);
    // 缺平台公钥
    expect(makeWx({ WX_PAY_PLATFORM_PUBLIC_KEY: '' }).isReady()).toBe(false);
    // 非法 mode
    expect(makeWx({ WX_TRANSFER_API_MODE: 'unknown' }).isReady()).toBe(false);
    // WX_TRANSFER_* 覆盖凭证
    const override = makeWx({
      WX_USER_APPID: '',
      WX_PAY_MCH_ID: '',
      WX_PAY_MCH_SERIAL_NO: '',
      WX_PAY_PRIVATE_KEY: '',
      WX_PAY_PLATFORM_PUBLIC_KEY: '',
      WX_PAY_API_V3_KEY: '',
      WX_TRANSFER_APPID: 'wx_t',
      WX_TRANSFER_MCH_ID: 'mch_t',
      WX_TRANSFER_MCH_SERIAL_NO: 'serial_t',
      WX_TRANSFER_PRIVATE_KEY: privateKey,
      WX_TRANSFER_PLATFORM_PUBLIC_KEY: publicKey,
      WX_TRANSFER_API_V3_KEY: API_V3_KEY,
    });
    expect(override.isReady()).toBe(true);
    expect(override.getClientConfig()).toEqual({ mchId: 'mch_t', appId: 'wx_t' });
  });

  it('bill 模式：POST /v3/fund-app/mch-transfer/transfer-bills，V3 签名可验证，body 字段完整', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      mockJson(200, { out_bill_no: 'log_1', transfer_bill_no: 'TB1', state: 'ACCEPTED' }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    const wx = makeWx({ WX_TRANSFER_NOTIFY_URL: 'https://ex.com/api/v1/errand/wallet/transfer-notify' });
    const res = await wx.createTransfer({ outBillNo: 'log_1', openid: 'openid_1', amountFen: 1000 });

    expect(res.state).toBe('PROCESSING');
    expect(res.rawState).toBe('ACCEPTED');
    const call = fetchMock.mock.calls[0]!;
    const url = call[0] as string;
    const init = call[1] as RequestInit;
    expect(url).toBe('https://api.mch.weixin.qq.com/v3/fund-app/mch-transfer/transfer-bills');
    expect(init.method).toBe('POST');
    // 验证签名
    const auth = parseAuthHeader(String((init.headers as Record<string, string>).Authorization));
    expect(auth.mchid).toBe('1900000001');
    expect(auth.serialNo).toBe('MCH_SERIAL_NO');
    const message = `POST\n/v3/fund-app/mch-transfer/transfer-bills\n${auth.timestamp}\n${auth.nonce}\n${String(init.body)}\n`;
    expect(
      crypto.verify('sha256', Buffer.from(message, 'utf8'), publicKey, Buffer.from(auth.signature, 'base64')),
    ).toBe(true);
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      appid: 'wx_user_appid',
      out_bill_no: 'log_1',
      transfer_scene_id: '1000',
      openid: 'openid_1',
      transfer_amount: 1000,
      transfer_remark: '跑者钱包提现',
      notify_url: 'https://ex.com/api/v1/errand/wallet/transfer-notify',
    });
    expect(body.transfer_scene_report_infos).toEqual([
      { info_type: '活动名称', info_content: '校园跑腿提现' },
      { info_type: '奖励说明', info_content: '跑者钱包余额提现至微信零钱' },
    ]);
    expect(body.user_name).toBeUndefined();
  });

  it('bill 模式：WAIT_USER_CONFIRM 返回 packageInfo；SUCCESS/FAIL/CANCELLED 映射正确', async () => {
    const wx = makeWx();
    const run = async (payload: Record<string, unknown>) => {
      global.fetch = jest.fn().mockResolvedValue(mockJson(200, payload)) as unknown as typeof fetch;
      return wx.createTransfer({ outBillNo: 'log_1', openid: 'openid_1', amountFen: 100 });
    };
    const confirm = await run({ out_bill_no: 'log_1', state: 'WAIT_USER_CONFIRM', package_info: 'pkg_info_1' });
    expect(confirm.state).toBe('WAIT_USER_CONFIRM');
    expect(confirm.packageInfo).toBe('pkg_info_1');
    expect((await run({ out_bill_no: 'log_1', state: 'SUCCESS', transfer_bill_no: 'TB9' })).state).toBe('SUCCESS');
    expect((await run({ out_bill_no: 'log_1', state: 'FAIL', fail_reason: '余额不足' }))).toMatchObject({
      state: 'FAILED',
      failReason: '余额不足',
    });
    expect((await run({ out_bill_no: 'log_1', state: 'CANCELLED' })).state).toBe('FAILED');
    expect((await run({ out_bill_no: 'log_1', state: 'TRANSFERING' })).state).toBe('PROCESSING');
  });

  it('bill 模式：单笔 >= 2000 元传加密 user_name，可解密还原；小额不传', async () => {
    const fetchMock = jest.fn().mockResolvedValue(mockJson(200, { out_bill_no: 'log_2', state: 'ACCEPTED' }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const wx = makeWx();
    await wx.createTransfer({ outBillNo: 'log_2', openid: 'oid', amountFen: 200_000, userName: '张三' });
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as { user_name?: string };
    expect(body.user_name).toBeTruthy();
    const plain = crypto
      .privateDecrypt(
        { key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING },
        Buffer.from(body.user_name!, 'base64'),
      )
      .toString('utf8');
    expect(plain).toBe('张三');

    fetchMock.mockClear();
    await wx.createTransfer({ outBillNo: 'log_3', openid: 'oid', amountFen: 100, userName: '张三' });
    const small = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as { user_name?: string };
    expect(small.user_name).toBeUndefined();
  });

  it('请求错误：4xx 明确拒绝 -> FAILED；5xx / 网络异常 -> PROCESSING uncertain', async () => {
    const wx = makeWx();
    global.fetch = jest.fn().mockResolvedValue(mockJson(400, { code: 'PARAM_ERROR', message: '参数错误' })) as unknown as typeof fetch;
    const biz = await wx.createTransfer({ outBillNo: 'log_1', openid: 'oid', amountFen: 100 });
    expect(biz.state).toBe('FAILED');
    expect(biz.failReason).toContain('参数错误');

    global.fetch = jest.fn().mockResolvedValue(mockJson(500, { code: 'SYSTEM_ERROR', message: '系统繁忙' })) as unknown as typeof fetch;
    const serverErr = await wx.createTransfer({ outBillNo: 'log_1', openid: 'oid', amountFen: 100 });
    expect(serverErr.state).toBe('PROCESSING');
    expect(serverErr.uncertain).toBe(true);

    global.fetch = jest.fn().mockRejectedValue(new Error('timeout')) as unknown as typeof fetch;
    const timeout = await wx.createTransfer({ outBillNo: 'log_1', openid: 'oid', amountFen: 100 });
    expect(timeout.state).toBe('PROCESSING');
    expect(timeout.uncertain).toBe(true);

    // 缺 openid 直接失败
    const noOpenid = await wx.createTransfer({ outBillNo: 'log_1', openid: '', amountFen: 100 });
    expect(noOpenid.state).toBe('FAILED');
  });

  it('batch 模式：POST /v3/transfer/batches 单笔明细；FINISHED/CLOSED 查明细得最终态', async () => {
    const wx = makeWx({ WX_TRANSFER_API_MODE: 'batch' });
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(mockJson(200, { batch_id: 'B1', out_batch_no: 'log_b1', batch_status: 'ACCEPTED' }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const accepted = await wx.createTransfer({ outBillNo: 'log_b1', openid: 'oid', amountFen: 500 });
    expect(accepted.state).toBe('PROCESSING');
    expect(accepted.transferId).toBe('B1');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.mch.weixin.qq.com/v3/transfer/batches');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      out_batch_no: 'log_b1',
      total_amount: 500,
      total_num: 1,
    });
    expect((body.transfer_detail_list as Array<Record<string, unknown>>)[0]).toMatchObject({
      out_detail_no: 'log_b1',
      transfer_amount: 500,
      openid: 'oid',
    });

    // FINISHED -> 立刻查明细
    fetchMock
      .mockResolvedValueOnce(mockJson(200, { batch_id: 'B2', out_batch_no: 'log_b2', batch_status: 'FINISHED' }))
      .mockResolvedValueOnce(mockJson(200, { out_detail_no: 'log_b2', detail_id: 'D2', transfer_status: 'SUCCESS' }));
    const finished = await wx.createTransfer({ outBillNo: 'log_b2', openid: 'oid', amountFen: 500 });
    expect(finished.state).toBe('SUCCESS');
    expect(finished.transferId).toBe('D2');
    expect(fetchMock.mock.calls[2]![0]).toBe(
      'https://api.mch.weixin.qq.com/v3/transfer/batches/out-batch-no/log_b2/details/out-detail-no/log_b2',
    );

    // CLOSED + 明细 FAIL
    fetchMock
      .mockResolvedValueOnce(mockJson(200, { batch_id: 'B3', out_batch_no: 'log_b3', batch_status: 'CLOSED' }))
      .mockResolvedValueOnce(mockJson(200, { out_detail_no: 'log_b3', detail_id: 'D3', transfer_status: 'FAIL', fail_reason: '卡号异常' }));
    const closed = await wx.createTransfer({ outBillNo: 'log_b3', openid: 'oid', amountFen: 500 });
    expect(closed.state).toBe('FAILED');
    expect(closed.failReason).toBe('卡号异常');
  });

  it('查询：bill 按 out-bill-no 查并映射；404 -> notFound FAILED；5xx -> uncertain PROCESSING', async () => {
    const wx = makeWx();
    const fetchMock = jest.fn().mockResolvedValueOnce(
      mockJson(200, { out_bill_no: 'log_q1', transfer_bill_no: 'TBQ', state: 'WAIT_USER_CONFIRM', package_info: 'pkg_q' }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    const found = await wx.queryTransfer('log_q1');
    expect(found).toMatchObject({ found: true, state: 'WAIT_USER_CONFIRM', packageInfo: 'pkg_q', transferId: 'TBQ' });
    expect(fetchMock.mock.calls[0]![0]).toBe(
      'https://api.mch.weixin.qq.com/v3/fund-app/mch-transfer/transfer-bills/out-bill-no/log_q1',
    );
    expect((fetchMock.mock.calls[0]![1] as RequestInit).method).toBe('GET');

    global.fetch = jest.fn().mockResolvedValue(mockJson(404, { code: 'RESOURCE_NOT_EXISTS', message: '单不存在' })) as unknown as typeof fetch;
    const missing = await wx.queryTransfer('log_missing');
    expect(missing).toMatchObject({ found: false, state: 'FAILED', notFound: true });

    global.fetch = jest.fn().mockResolvedValue(mockJson(503, { message: '服务不可用' })) as unknown as typeof fetch;
    const uncertain = await wx.queryTransfer('log_q1');
    expect(uncertain).toMatchObject({ state: 'PROCESSING', uncertain: true });
  });

  it('回调：验签 + 解密 + 商户/appid 校验；篡改/过期/签名错拒绝', () => {
    const wx = makeWx();
    const { rawBody, headers } = buildNotify({
      mch_id: '1900000001',
      appid: 'wx_user_appid',
      out_bill_no: 'log_1',
      transfer_bill_no: 'TB1',
      state: 'SUCCESS',
    });
    const ok = wx.verifyNotify(headers, rawBody);
    expect(ok).toMatchObject({ outBillNo: 'log_1', state: 'SUCCESS', rawState: 'SUCCESS', transferId: 'TB1' });

    // FAIL 带原因
    const failNotify = buildNotify({
      mch_id: '1900000001',
      out_bill_no: 'log_1',
      state: 'FAIL',
      fail_reason: '账户异常',
    });
    expect(wx.verifyNotify(failNotify.headers, failNotify.rawBody)).toMatchObject({
      state: 'FAILED',
      failReason: '账户异常',
    });

    // 商户号不匹配
    const wrongMch = buildNotify({ mch_id: '9999', out_bill_no: 'log_1', state: 'SUCCESS' });
    expect(() => wx.verifyNotify(wrongMch.headers, wrongMch.rawBody)).toThrow(BizException);

    // appid 不匹配
    const wrongApp = buildNotify({ appid: 'wx_other', out_bill_no: 'log_1', state: 'SUCCESS' });
    expect(() => wx.verifyNotify(wrongApp.headers, wrongApp.rawBody)).toThrow(BizException);

    // 签名错误
    expect(() => wx.verifyNotify({ ...headers, signature: 'bad' }, rawBody)).toThrow(BizException);
    // 缺头
    expect(() => wx.verifyNotify({}, rawBody)).toThrow(BizException);
    // 时间戳过期（防重放）
    const old = buildNotify(
      { mch_id: '1900000001', out_bill_no: 'log_1', state: 'SUCCESS' },
      { timestamp: Math.floor(Date.now() / 1000) - 600 },
    );
    expect(() => wx.verifyNotify(old.headers, old.rawBody)).toThrow(BizException);
    // 解密失败（错误密钥）
    const wrongKey = buildNotify(
      { mch_id: '1900000001', out_bill_no: 'log_1', state: 'SUCCESS' },
      { key: 'ffffffffffffffffffffffffffffffff' },
    );
    expect(() => wx.verifyNotify(wrongKey.headers, wrongKey.rawBody)).toThrow(BizException);
  });
});

describe('P22 W2 ErrandTransferService：真实通道 + mock 保留 + fail-closed', () => {
  const originalFetch = global.fetch;
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.NODE_ENV = originalEnv;
    delete process.env.ERRAND_MOCK_TRANSFER_FAIL;
    jest.restoreAllMocks();
  });

  it('dev 无凭证保留 mock：成功与 ERRAND_MOCK_TRANSFER_FAIL 失败', async () => {
    const transfer = new ErrandTransferService(new WxTransferService(new ConfigService({})));
    expect(transfer.isReady()).toBe(false);
    const ok = await transfer.transfer({ userId: 'u1', openid: 'oid', amountFen: 100, outBatchNo: 'log_1' });
    expect(ok).toMatchObject({ success: true, status: 'SUCCESS' });
    expect(ok.transferId).toMatch(/^mock_transfer_/);

    process.env.ERRAND_MOCK_TRANSFER_FAIL = '1';
    const failed = await transfer.transfer({ userId: 'u1', openid: 'oid', amountFen: 100, outBatchNo: 'log_1' });
    expect(failed).toMatchObject({ success: false, status: 'FAILED', error: 'mock 打款失败' });
  });

  it('prod 无凭证 fail-closed 90003', async () => {
    process.env.NODE_ENV = 'production';
    const transfer = new ErrandTransferService(new WxTransferService(new ConfigService({})));
    await expect(transfer.transfer({ userId: 'u1', openid: 'oid', amountFen: 100, outBatchNo: 'log_1' })).rejects.toBeInstanceOf(
      BizException,
    );
    await transfer
      .transfer({ userId: 'u1', openid: 'oid', amountFen: 100, outBatchNo: 'log_1' })
      .catch((e: BizException) => expect(e.bizCode).toBe(90003));
  });

  it('真实通道结果桥接：WAIT_USER_CONFIRM 带 packageInfo/mchId/appId；FAILED 带 error；SUCCESS 成功', async () => {
    const wx = makeWx();
    const transfer = new ErrandTransferService(wx);

    global.fetch = jest.fn().mockResolvedValue(
      mockJson(200, { out_bill_no: 'log_1', state: 'WAIT_USER_CONFIRM', package_info: 'pkg_1' }),
    ) as unknown as typeof fetch;
    const confirm = await transfer.transfer({ userId: 'u1', openid: 'oid', amountFen: 100, outBatchNo: 'log_1' });
    expect(confirm).toMatchObject({
      success: false,
      status: 'WAIT_USER_CONFIRM',
      packageInfo: 'pkg_1',
      mchId: '1900000001',
      appId: 'wx_user_appid',
    });

    global.fetch = jest.fn().mockResolvedValue(
      mockJson(200, { out_bill_no: 'log_2', state: 'SUCCESS', transfer_bill_no: 'TB2' }),
    ) as unknown as typeof fetch;
    const ok = await transfer.transfer({ userId: 'u1', openid: 'oid', amountFen: 100, outBatchNo: 'log_2' });
    expect(ok).toMatchObject({ success: true, status: 'SUCCESS', transferId: 'TB2' });

    global.fetch = jest.fn().mockResolvedValue(
      mockJson(200, { out_bill_no: 'log_3', state: 'FAIL', fail_reason: '风控拦截' }),
    ) as unknown as typeof fetch;
    const fail = await transfer.transfer({ userId: 'u1', openid: 'oid', amountFen: 100, outBatchNo: 'log_3' });
    expect(fail).toMatchObject({ success: false, status: 'FAILED', error: '风控拦截' });

    // 查询桥接
    global.fetch = jest.fn().mockResolvedValue(
      mockJson(200, { out_bill_no: 'log_1', state: 'SUCCESS', transfer_bill_no: 'TB1' }),
    ) as unknown as typeof fetch;
    const q = await transfer.query('log_1');
    expect(q).toMatchObject({ success: true, status: 'SUCCESS', outBillNo: 'log_1' });

    // mock 模式查询：保持处理中
    const mockTransfer = new ErrandTransferService(new WxTransferService(new ConfigService({})));
    const mockQ = await mockTransfer.query('log_1');
    expect(mockQ.status).toBe('PROCESSING');
  });
});
