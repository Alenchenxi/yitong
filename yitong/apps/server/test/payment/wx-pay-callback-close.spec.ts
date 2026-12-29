import crypto from 'node:crypto';
import { BizException } from '../../src/common/exceptions/biz.exception';
import { WxPayService } from '../../src/common/wx/wx-pay.service';

const API_V3_KEY = '0123456789abcdef0123456789abcdef';
const APPID = 'wxappid_test_realpay';
const MCHID = '1900000101';
const MCH_SERIAL = 'MERCHANT_SERIAL_TEST';
const PLATFORM_SERIAL = 'PUB_KEY_ID_TEST_0001';

function makeKeyPair() {
  return crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
}

function encryptResource(plaintext: Record<string, unknown>, associatedData: string) {
  const key = Buffer.from(API_V3_KEY, 'utf8');
  const nonce = crypto.randomBytes(12).toString('base64').slice(0, 12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, Buffer.from(nonce, 'utf8'));
  cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  const enc = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(plaintext), 'utf8')), cipher.final()]);
  return {
    ciphertext: Buffer.concat([enc, cipher.getAuthTag()]).toString('base64'),
    nonce,
    associated_data: associatedData,
  };
}

function makeService() {
  const { privateKey: merchantPriv, publicKey: merchantPub } = makeKeyPair();
  const { privateKey: platformPriv, publicKey: platformPub } = makeKeyPair();
  const configMap: Record<string, string> = {
    WX_USER_APPID: APPID,
    WX_PAY_MCH_ID: MCHID,
    WX_PAY_API_V3_KEY: API_V3_KEY,
    WX_PAY_MCH_SERIAL_NO: MCH_SERIAL,
    WX_PAY_PRIVATE_KEY: merchantPriv.export({ type: 'pkcs8', format: 'pem' }).toString(),
    WX_PAY_PLATFORM_PUBLIC_KEY: platformPub.export({ type: 'spki', format: 'pem' }).toString(),
    WX_PAY_PLATFORM_SERIAL_NO: PLATFORM_SERIAL,
  };
  const config = {
    get<T = unknown>(name: string): T {
      return (Object.prototype.hasOwnProperty.call(configMap, name) ? configMap[name] : undefined) as T;
    },
  };
  const svc = new WxPayService(config as never);
  void merchantPub;

  function buildSignedBody(resource: Record<string, unknown>, serial: string | null = PLATFORM_SERIAL) {
    const body = JSON.stringify({
      id: 'EV-001',
      event_type: 'TRANSACTION.SUCCESS',
      resource: encryptResource(resource, 'transaction'),
    });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(16).toString('hex');
    const message = `${timestamp}\n${nonce}\n${body}\n`;
    const signature = crypto.sign('sha256', Buffer.from(message, 'utf8'), platformPriv).toString('base64');
    return {
      body,
      headers: { timestamp, nonce, signature, ...(serial === null ? {} : { serial }) },
    };
  }

  return { svc, buildSignedBody };
}

async function expectBizCode(fn: () => unknown, code = 90003) {
  try {
    fn();
    throw new Error('expected BizException');
  } catch (e) {
    expect(e).toBeInstanceOf(BizException);
    expect((e as BizException).bizCode).toBe(code);
  }
}

describe('WxPayService 回调校验 / V3 关单', () => {
  it('支付回调：appid/mchid 匹配且序列号正确时解密成功', () => {
    const { svc, buildSignedBody } = makeService();
    const { body, headers } = buildSignedBody({
      appid: APPID,
      mchid: MCHID,
      out_trade_no: 'order_a',
      transaction_id: 'wx_tx_a',
      trade_state: 'SUCCESS',
      amount: { total: 1000 },
    });
    const dec = svc.verifyAndParseCallback(headers, body);
    expect(dec.out_trade_no).toBe('order_a');
    expect(dec.amount).toEqual({ total: 1000 });
  });

  it('支付回调：appid 不匹配拒绝 90003', () => {
    const { svc, buildSignedBody } = makeService();
    const { body, headers } = buildSignedBody({
      appid: 'wx_other_appid',
      mchid: MCHID,
      out_trade_no: 'order_a',
      trade_state: 'SUCCESS',
      amount: { total: 1000 },
    });
    expectBizCode(() => svc.verifyAndParseCallback(headers, body));
  });

  it('支付回调：mchid 不匹配拒绝 90003', () => {
    const { svc, buildSignedBody } = makeService();
    const { body, headers } = buildSignedBody({
      appid: APPID,
      mchid: '1900000999',
      out_trade_no: 'order_a',
      trade_state: 'SUCCESS',
      amount: { total: 1000 },
    });
    expectBizCode(() => svc.verifyAndParseCallback(headers, body));
  });

  it('退款回调：mchid 不匹配拒绝 90003，匹配时通过', () => {
    const { svc, buildSignedBody } = makeService();
    const bad = buildSignedBody({
      mchid: '1900000999',
      out_trade_no: 'order_a',
      out_refund_no: 'order_a_R1',
      refund_status: 'SUCCESS',
      amount: { total: 1000, refund: 1000 },
    });
    expectBizCode(() => svc.verifyAndParseRefundCallback(bad.headers, bad.body));

    const ok = buildSignedBody({
      mchid: MCHID,
      out_trade_no: 'order_a',
      out_refund_no: 'order_a_R1',
      refund_status: 'SUCCESS',
      amount: { total: 1000, refund: 1000 },
    });
    const dec = svc.verifyAndParseRefundCallback(ok.headers, ok.body);
    expect(dec.out_refund_no).toBe('order_a_R1');
  });

  it('退款回调（production）：V3 退款资源不含 appid，凭 mchid 通过', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { svc, buildSignedBody } = makeService();
      const ok = buildSignedBody({
        mchid: MCHID,
        out_trade_no: 'order_a',
        out_refund_no: 'order_a_R1',
        refund_id: '50300000001',
        refund_status: 'SUCCESS',
        amount: { total: 1000, refund: 1000, payer_total: 1000, payer_refund: 1000 },
      });
      const dec = svc.verifyAndParseRefundCallback(ok.headers, ok.body);
      expect(dec.refund_status).toBe('SUCCESS');
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it('回调头 Wechatpay-Serial 缺失或不匹配时拒绝 90003', () => {
    const { svc, buildSignedBody } = makeService();
    const payload = {
      appid: APPID,
      mchid: MCHID,
      out_trade_no: 'order_a',
      trade_state: 'SUCCESS',
      amount: { total: 1000 },
    };
    const missing = buildSignedBody(payload, null);
    expectBizCode(() => svc.verifyAndParseCallback(missing.headers, missing.body));
    const mismatch = buildSignedBody(payload, 'PUB_KEY_ID_OTHER');
    expectBizCode(() => svc.verifyAndParseCallback(mismatch.headers, mismatch.body));
  });

  it('V3 关单：调用正确 URL/mchid，204 成功；ORDERNOTEXIST 视为已关闭；ORDERPAID 抛出', async () => {
    const { svc } = makeService();
    const realFetch = global.fetch;
    const captured: Array<{ url: string; method?: string; body?: string; auth?: string }> = [];
    let responseStatus = 204;
    let responseBody: Record<string, unknown> = {};
    global.fetch = (async (url: unknown, init?: RequestInit) => {
      captured.push({
        url: String(url),
        method: init?.method,
        body: init?.body as string,
        auth: (init?.headers as Record<string, string> | undefined)?.Authorization,
      });
      if (responseStatus === 204) {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify(responseBody), {
        status: responseStatus,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    try {
      await svc.closeOrder('order_1');
      expect(captured[0]?.url).toBe('https://api.mch.weixin.qq.com/v3/pay/transactions/out-trade-no/order_1/close');
      expect(captured[0]?.method).toBe('POST');
      expect(JSON.parse(captured[0]?.body ?? '{}')).toEqual({ mchid: MCHID });
      expect(captured[0]?.auth).toContain(`mchid="${MCHID}"`);

      responseStatus = 400;
      responseBody = { code: 'ORDERNOTEXIST', message: '订单不存在' };
      await expect(svc.closeOrder('order_1')).resolves.toBeUndefined();

      responseStatus = 400;
      responseBody = { code: 'ORDERPAID', message: '订单已支付' };
      await expect(svc.closeOrder('order_1')).rejects.toMatchObject({ bizCode: 90003 });
    } finally {
      global.fetch = realFetch;
    }
  });
});
