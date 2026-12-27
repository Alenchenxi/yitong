import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { BizException } from '../../common/exceptions/biz.exception';
import { WxPayService } from '../../common/wx/wx-pay.service';

// P25 会员连续包月/自动续费：微信支付委托代扣签约抽象（V3 商户 API 签名体系）。
// 与 wx-pay.service.ts（JSAPI 下单）共用 WX_PAY_* 商户签名凭证，另需委托代扣专属配置：
//   WX_AUTO_RENEW_APPID / WX_AUTO_RENEW_MCH_ID（留空复用 WX_USER_APPID / WX_PAY_MCH_ID）
//   WX_PAY_CONTRACT_TEMPLATE_ID（签约模板 ID）、WX_PAY_CONTRACT_PLAN_ID（签约计划/模板计划 ID）
//   WX_AUTO_RENEW_NOTIFY_URL（签约/解约回调地址）
//   WX_AUTO_RENEW_API_BASE（可选，默认 https://api.mch.weixin.qq.com）
// mock/prod 策略：凭证齐全 -> 真实委托代扣请求；缺失 -> dev mock（签约成功/扣款成功，可用
// WX_AUTO_RENEW_MOCK_FAIL=1 模拟扣款失败），prod ensure() 抛 90003 fail-closed。
// ⚠️ 线上启用前需在微信支付商户平台开通「委托代扣」产品、申请签约模板与签约计划，并完成签约/解约回调配置。

export interface AutoRenewSignInput {
  contractCode: string;
  openid: string;
  userId: string;
  planCode: string;
  displayAccount?: string;
}

export interface AutoRenewSignResult {
  contractCode: string;
  wxContractId: string;
  signParams: Record<string, unknown> | null;
  mock: boolean;
}

export interface AutoRenewChargeInput {
  contractCode: string;
  wxContractId?: string | null;
  outTradeNo: string;
  amountFen: number;
  description: string;
  openid: string;
}

export interface AutoRenewChargeResult {
  success: boolean;
  transactionId?: string;
  failureReason?: string;
  mock: boolean;
}

export interface AutoRenewTerminateInput {
  contractCode: string;
  wxContractId?: string | null;
  reason?: string;
}

export interface AutoRenewTerminateResult {
  success: boolean;
  mock: boolean;
}

@Injectable()
export class WxAutoRenewService {
  private readonly logger = new Logger(WxAutoRenewService.name);
  private readonly appid: string;
  private readonly mchid: string;
  private readonly templateId: string;
  private readonly planId: string;
  private readonly notifyUrl: string;
  private readonly apiBase: string;
  private readonly privateKey: string;
  private readonly mchSerialNo: string;
  private readonly ready: boolean;

  constructor(
    private readonly config: ConfigService,
    private readonly wxPay: WxPayService,
  ) {
    this.appid = this.read('WX_AUTO_RENEW_APPID') || this.wxPayAppid();
    this.mchid = this.read('WX_AUTO_RENEW_MCH_ID') || this.wxPayMchId();
    this.templateId = this.read('WX_PAY_CONTRACT_TEMPLATE_ID') || this.read('WX_AUTO_RENEW_TEMPLATE_ID');
    this.planId = this.read('WX_PAY_CONTRACT_PLAN_ID') || this.read('WX_AUTO_RENEW_PLAN_ID');
    this.notifyUrl = this.read('WX_AUTO_RENEW_NOTIFY_URL') || this.read('WX_PAY_CONTRACT_NOTIFY_URL');
    this.apiBase = (this.read('WX_AUTO_RENEW_API_BASE') || 'https://api.mch.weixin.qq.com').replace(/\/+$/, '');
    this.privateKey = this.loadPem('WX_PAY_PRIVATE_KEY', 'WX_PAY_PRIVATE_KEY_PATH');
    this.mchSerialNo = this.read('WX_PAY_MCH_SERIAL_NO');
    this.ready = !!(
      this.wxPay.isReady() &&
      this.appid &&
      this.mchid &&
      this.templateId &&
      this.planId &&
      this.privateKey &&
      this.mchSerialNo
    );
    if (!this.ready) {
      this.logger.warn('WX Auto Renew contract credentials incomplete; contract pay disabled (dev mock / prod 90003)');
    }
  }

  isReady(): boolean {
    return this.ready;
  }

  private read(key: string): string {
    const value = this.config.get<string>(key);
    return typeof value === 'string' ? value.trim() : '';
  }

  private wxPayAppid(): string {
    return this.read('WX_USER_APPID');
  }

  private wxPayMchId(): string {
    return this.read('WX_PAY_MCH_ID');
  }

  private loadPem(contentKey: string, pathKey: string): string {
    const content = this.read(contentKey);
    if (content) {
      const normalized = content.replace(/\\n/g, '\n');
      if (normalized.includes('-----BEGIN')) return normalized;
      try {
        if (fs.existsSync(normalized)) return fs.readFileSync(normalized, 'utf8');
      } catch {
        // 交给调用失败处理
      }
      return normalized;
    }
    const filePath = this.read(pathKey);
    if (filePath) {
      try {
        return fs.readFileSync(filePath, 'utf8');
      } catch {
        this.logger.warn(`${pathKey}=${filePath} 读取失败`);
      }
    }
    return '';
  }

  private ensure(): void {
    if (!this.ready) {
      throw new BizException(90003, '微信委托代扣凭证未配置，无法使用自动续费', 503);
    }
  }

  private buildAuthHeader(method: string, urlPath: string, body: string): string {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(16).toString('hex');
    const message = `${method}\n${urlPath}\n${timestamp}\n${nonce}\n${body}\n`;
    const signature = crypto.sign('sha256', Buffer.from(message, 'utf8'), this.privateKey).toString('base64');
    return (
      `WECHATPAY2-SHA256-RSA2048 mchid="${this.mchid}",nonce_str="${nonce}",` +
      `timestamp="${timestamp}",serial_no="${this.mchSerialNo}",signature="${signature}"`
    );
  }

  private async request<T>(method: 'GET' | 'POST', urlPath: string, payload?: object): Promise<T> {
    this.ensure();
    const body = payload === undefined ? '' : JSON.stringify(payload);
    let res: Response;
    try {
      res = await fetch(`${this.apiBase}${urlPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: this.buildAuthHeader(method, urlPath, body),
        },
        body: body || undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new BizException(90003, '微信委托代扣请求超时或网络异常', 503);
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errCode = typeof data.code === 'string' ? data.code : '';
      const errMessage = String(data.message ?? data.code ?? `HTTP ${res.status}`);
      throw new BizException(
        90003,
        errCode ? `微信委托代扣接口失败：${errCode} ${errMessage}` : `微信委托代扣接口失败：${errMessage}`,
        503,
      );
    }
    return data as T;
  }

  private isProd(): boolean {
    return process.env.NODE_ENV === 'production';
  }

  // 预签约：返回微信侧签约合同号与小程序拉起签约所需参数（真实）/ mock 合同号（dev）
  async signContract(input: AutoRenewSignInput): Promise<AutoRenewSignResult> {
    if (!this.ready) {
      if (this.isProd()) this.ensure();
      this.logger.warn(`dev mode: mock auto renew sign contract=${input.contractCode}`);
      return {
        contractCode: input.contractCode,
        wxContractId: `mock_contract_${input.contractCode}`,
        signParams: null,
        mock: true,
      };
    }
    const data = await this.request<Record<string, unknown>>('POST', '/v3/papay/sign/contracts/pre-sign', {
      appid: this.appid,
      mchid: this.mchid,
      plan_id: this.planId,
      template_id: this.templateId,
      contract_code: input.contractCode,
      contract_display_account: input.displayAccount || '燚桐会员自动续费',
      openid: input.openid,
      ...(this.notifyUrl ? { notify_url: this.notifyUrl } : {}),
    });
    const wxContractId =
      typeof data.contract_id === 'string' && data.contract_id
        ? data.contract_id
        : typeof data.wx_contract_id === 'string' && data.wx_contract_id
          ? data.wx_contract_id
          : input.contractCode;
    return {
      contractCode: input.contractCode,
      wxContractId,
      signParams: data,
      mock: false,
    };
  }

  // 扣款：委托代扣扣款请求（真实）/ mock 直接成功（WX_AUTO_RENEW_MOCK_FAIL=1 模拟失败）
  async chargeContract(input: AutoRenewChargeInput): Promise<AutoRenewChargeResult> {
    if (!this.ready) {
      if (this.isProd()) this.ensure();
      if (process.env.WX_AUTO_RENEW_MOCK_FAIL === '1') {
        return { success: false, failureReason: 'mock 自动续费扣款失败', mock: true };
      }
      this.logger.warn(`dev mode: mock auto renew charge order=${input.outTradeNo}`);
      return { success: true, transactionId: `mock_renew_${input.outTradeNo}`, mock: true };
    }
    try {
      const data = await this.request<Record<string, unknown>>('POST', '/v3/papay/transactions', {
        appid: this.appid,
        mchid: this.mchid,
        plan_id: this.planId,
        contract_code: input.contractCode,
        out_trade_no: input.outTradeNo,
        description: input.description,
        amount: { total: input.amountFen, currency: 'CNY' },
        payer: { openid: input.openid },
      });
      const transactionId =
        typeof data.transaction_id === 'string' && data.transaction_id
          ? data.transaction_id
          : typeof data.pay_order_id === 'string'
            ? data.pay_order_id
            : undefined;
      if (typeof data.pay_order_status === 'string' && data.pay_order_status && data.pay_order_status !== 'SUCCESS') {
        return { success: false, failureReason: `微信委托代扣扣款未成功：${data.pay_order_status}`, mock: false };
      }
      return { success: true, transactionId, mock: false };
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`auto renew charge failed order=${input.outTradeNo}: ${message}`);
      return { success: false, failureReason: message.slice(0, 300), mock: false };
    }
  }

  // 解约：关闭自动续费时尽力通知微信侧（本地合同状态始终由业务层置 CANCELLED，不阻断用户关闭）
  async terminateContract(input: AutoRenewTerminateInput): Promise<AutoRenewTerminateResult> {
    if (!this.ready) {
      if (!this.isProd()) {
        this.logger.warn(`dev mode: mock auto renew terminate contract=${input.contractCode}`);
        return { success: true, mock: true };
      }
      this.logger.warn(`auto renew terminate skipped (contract credentials incomplete): ${input.contractCode}`);
      return { success: false, mock: true };
    }
    try {
      await this.request<Record<string, unknown>>('POST', '/v3/papay/sign/contracts/terminate', {
        appid: this.appid,
        mchid: this.mchid,
        plan_id: this.planId,
        contract_code: input.contractCode,
        ...(input.reason ? { reason: input.reason.slice(0, 100) } : {}),
      });
      return { success: true, mock: false };
    } catch (e: unknown) {
      this.logger.error(
        `auto renew terminate failed contract=${input.contractCode}: ${e instanceof Error ? e.message : String(e)}`,
      );
      return { success: false, mock: false };
    }
  }
}
