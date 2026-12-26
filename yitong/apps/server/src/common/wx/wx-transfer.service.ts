import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { BizException } from '../exceptions/biz.exception';

// 微信商家转账 V3（跑腿钱包提现打款）封装层。
// 双模式（env WX_TRANSFER_API_MODE）：
//   - bill（默认）：新版商家转账 POST /v3/fund-app/mch-transfer/transfer-bills，支持用户确认（WAIT_USER_CONFIRM + package_info）。
//   - batch：旧版批量转账 POST /v3/transfer/batches（单笔明细），无用户确认，查询明细收敛。
// 凭证复用 wx-pay 同一套 V3 凭证（WX_USER_APPID / WX_PAY_*），也可用 WX_TRANSFER_* 覆盖。
// 仅做真实调用；凭证缺失时 isReady()=false，由 ErrandTransferService 决定 mock / 90003。
// 金额单位：分（整数）。

export type WxTransferMode = 'bill' | 'batch';
export type WxTransferState = 'SUCCESS' | 'PROCESSING' | 'WAIT_USER_CONFIRM' | 'FAILED';

export interface WxTransferCreateInput {
  outBillNo: string;
  openid: string;
  amountFen: number;
  userName?: string | null;
}

export interface WxTransferResult {
  state: WxTransferState;
  outBillNo: string;
  transferId?: string;
  packageInfo?: string;
  failReason?: string;
  rawState?: string;
  uncertain?: boolean;
}

export interface WxTransferQueryResult {
  found: boolean;
  state: WxTransferState;
  outBillNo: string;
  transferId?: string;
  packageInfo?: string;
  failReason?: string;
  rawState?: string;
  notFound?: boolean;
  uncertain?: boolean;
}

export interface WxTransferNotifyResult {
  outBillNo: string;
  state: WxTransferState;
  rawState: string;
  transferId?: string;
  failReason?: string;
}

export interface WxTransferNotifyHeaders {
  timestamp?: string;
  nonce?: string;
  signature?: string;
}

class WxTransferApiError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly wechatCode?: string,
  ) {
    super(message);
  }
}

// 新版商家转账单状态映射（ACCEPTED/PROCESSING/TRANSFERING/CANCELING 视为处理中，CANCELLED/CANCELED 视为失败可重试）
export function mapBillState(raw?: string): { state: WxTransferState; raw: string } {
  const value = (raw ?? '').toUpperCase();
  switch (value) {
    case 'SUCCESS':
      return { state: 'SUCCESS', raw: value };
    case 'WAIT_USER_CONFIRM':
      return { state: 'WAIT_USER_CONFIRM', raw: value };
    case 'FAIL':
    case 'FAILED':
    case 'CANCELLED':
    case 'CANCELED':
      return { state: 'FAILED', raw: value };
    case 'ACCEPTED':
    case 'PROCESSING':
    case 'TRANSFERING':
    case 'CANCELING':
      return { state: 'PROCESSING', raw: value };
    default:
      return { state: 'PROCESSING', raw: value || 'UNKNOWN' };
  }
}

// 旧版批量转账明细状态映射
export function mapBatchDetailState(raw?: string): { state: WxTransferState; raw: string } {
  const value = (raw ?? '').toUpperCase();
  switch (value) {
    case 'SUCCESS':
      return { state: 'SUCCESS', raw: value };
    case 'FAIL':
    case 'FAILED':
    case 'CANCELLED':
    case 'CANCELED':
      return { state: 'FAILED', raw: value };
    case 'PENDING':
    case 'PROCESSING':
    case 'CANCELING':
    case 'TRANSFERING':
    case 'ACCEPTED':
      return { state: 'PROCESSING', raw: value };
    default:
      return { state: 'PROCESSING', raw: value || 'UNKNOWN' };
  }
}

function isUncertainTransferError(err: WxTransferApiError): boolean {
  if (err.httpStatus === 0 || err.httpStatus === 429 || err.httpStatus >= 500) return true;
  const code = (err.wechatCode ?? '').toUpperCase();
  return code === 'SYSTEM_ERROR' || code === 'FREQUENCY_LIMITED' || code === 'BANK_ERROR';
}

const TRANSFER_API_BASE = 'https://api.mch.weixin.qq.com';
// 单笔 >= 2000 元需传收款人实名（user_name 用微信支付公钥加密）
const REALNAME_REQUIRED_FEN = 200_000;

@Injectable()
export class WxTransferService {
  private readonly logger = new Logger(WxTransferService.name);
  private readonly appid: string;
  private readonly mchid: string;
  private readonly apiV3Key: string;
  private readonly privateKey: string;
  private readonly mchSerialNo: string;
  private readonly platformPublicKey: string;
  private readonly mode: WxTransferMode;
  private readonly modeValid: boolean;
  private readonly sceneId: string;
  private readonly sceneReportName: string;
  private readonly sceneReportDesc: string;
  private readonly remark: string;
  private readonly batchName: string;
  private readonly batchRemark: string;
  private readonly notifyUrl: string;
  private readonly ready: boolean;

  constructor(private readonly config: ConfigService) {
    this.appid = this.pick('WX_TRANSFER_APPID', 'WX_USER_APPID');
    this.mchid = this.pick('WX_TRANSFER_MCH_ID', 'WX_PAY_MCH_ID');
    this.apiV3Key = this.pick('WX_TRANSFER_API_V3_KEY', 'WX_PAY_API_V3_KEY');
    this.privateKey =
      this.loadPem('WX_TRANSFER_PRIVATE_KEY', 'WX_TRANSFER_PRIVATE_KEY_PATH') ||
      this.loadPem('WX_PAY_PRIVATE_KEY', 'WX_PAY_PRIVATE_KEY_PATH');
    this.mchSerialNo = this.pick('WX_TRANSFER_MCH_SERIAL_NO', 'WX_PAY_MCH_SERIAL_NO');
    this.platformPublicKey =
      this.loadPem('WX_TRANSFER_PLATFORM_PUBLIC_KEY', 'WX_TRANSFER_PLATFORM_PUBLIC_KEY_PATH') ||
      this.loadPem('WX_PAY_PLATFORM_PUBLIC_KEY', 'WX_PAY_PLATFORM_PUBLIC_KEY_PATH');
    const rawMode = (this.config.get<string>('WX_TRANSFER_API_MODE') ?? 'bill').trim().toLowerCase();
    this.modeValid = rawMode === 'bill' || rawMode === 'batch';
    this.mode = rawMode === 'batch' ? 'batch' : 'bill';
    this.sceneId = (this.config.get<string>('WX_TRANSFER_SCENE_ID') ?? '').trim() || '1000';
    this.sceneReportName =
      (this.config.get<string>('WX_TRANSFER_SCENE_REPORT_NAME') ?? '').trim() || '校园跑腿提现';
    this.sceneReportDesc =
      (this.config.get<string>('WX_TRANSFER_SCENE_REPORT_DESC') ?? '').trim() || '跑者钱包余额提现至微信零钱';
    this.remark = ((this.config.get<string>('WX_TRANSFER_REMARK') ?? '').trim() || '跑者钱包提现').slice(0, 32);
    this.batchName = ((this.config.get<string>('WX_TRANSFER_BATCH_NAME') ?? '').trim() || '跑者钱包提现').slice(0, 32);
    this.batchRemark = ((this.config.get<string>('WX_TRANSFER_BATCH_REMARK') ?? '').trim() || '跑者钱包提现').slice(0, 32);
    this.notifyUrl = (this.config.get<string>('WX_TRANSFER_NOTIFY_URL') ?? '').trim();
    this.ready = !!(
      this.modeValid &&
      this.appid &&
      this.mchid &&
      this.apiV3Key.length === 32 &&
      this.privateKey &&
      this.mchSerialNo &&
      this.platformPublicKey
    );
    if (!this.ready) {
      this.logger.warn(
        `WX Transfer credentials incomplete or invalid mode (${rawMode}); real withdraw disabled (dev mock / prod 90003)`,
      );
    }
  }

  isReady(): boolean {
    return this.ready;
  }

  getMode(): WxTransferMode {
    return this.mode;
  }

  getClientConfig(): { mchId: string; appId: string } {
    return { mchId: this.mchid, appId: this.appid };
  }

  private pick(primaryKey: string, fallbackKey: string): string {
    return ((this.config.get<string>(primaryKey) ?? '').trim() || (this.config.get<string>(fallbackKey) ?? '').trim());
  }

  // PEM 加载：优先环境变量内容（PEM 或 \n 转义），也兼容内容键直接填文件路径（线上已验证配置），其次路径键
  private loadPem(contentKey: string, pathKey: string): string {
    const content = (this.config.get<string>(contentKey) ?? '').trim();
    if (content) {
      const normalized = content.replace(/\\n/g, '\n');
      if (normalized.includes('-----BEGIN')) return normalized;
      try {
        if (fs.existsSync(normalized)) return fs.readFileSync(normalized, 'utf8');
      } catch {
        // 交给下方验签/初始化失败处理
      }
      return normalized;
    }
    const filePath = (this.config.get<string>(pathKey) ?? '').trim();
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
      throw new BizException(90003, '微信商家转账凭证未配置，暂不支持提现');
    }
  }

  private nonceStr(): string {
    return crypto.randomBytes(16).toString('hex');
  }

  // V3 请求签名：HTTP方法\nURL路径(含query)\n时间戳\n随机串\n请求体\n -> 商户私钥 RSA-SHA256 -> base64
  private buildAuthHeader(method: string, urlPath: string, body: string): string {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = this.nonceStr();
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
      res = await fetch(`${TRANSFER_API_BASE}${urlPath}`, {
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
      throw new WxTransferApiError('微信商家转账请求超时或网络异常', 0);
    }
    if (res.status === 204) return {} as T;
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const code = typeof data.code === 'string' ? data.code : undefined;
      const message =
        typeof data.message === 'string' && data.message
          ? data.message
          : typeof data.code === 'string'
            ? data.code
            : `HTTP ${res.status}`;
      throw new WxTransferApiError(`微信商家转账接口失败：${message}`, res.status, code);
    }
    return data as T;
  }

  // 收款人姓名加密（微信支付公钥 RSA-OAEP SHA-1，官方要求）；仅 >=2000 元需要
  private encryptUserName(name: string | null | undefined): string | undefined {
    const trimmed = (name ?? '').trim();
    if (!trimmed) return undefined;
    try {
      return crypto
        .publicEncrypt(
          { key: this.platformPublicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING },
          Buffer.from(trimmed, 'utf8'),
        )
        .toString('base64');
    } catch {
      this.logger.warn('user_name 加密失败（平台公钥不可用于加密），已忽略');
      return undefined;
    }
  }

  async createTransfer(input: WxTransferCreateInput): Promise<WxTransferResult> {
    this.ensure();
    if (!input.openid) {
      return { state: 'FAILED', outBillNo: input.outBillNo, failReason: '缺少收款用户 openid', rawState: 'NO_OPENID' };
    }
    try {
      return this.mode === 'batch'
        ? await this.createBatchTransfer(input)
        : await this.createBillTransfer(input);
    } catch (e) {
      if (e instanceof WxTransferApiError) {
        const rawState = e.wechatCode ?? `HTTP_${e.httpStatus}`;
        if (isUncertainTransferError(e)) {
          // 结果未知（超时/网络/5xx/系统异常）：保持处理中，等待查询/回调收敛，避免误置 FAILED 后被重复重试
          this.logger.warn(`transfer uncertain for outBillNo=${input.outBillNo}: ${e.message}`);
          return { state: 'PROCESSING', outBillNo: input.outBillNo, failReason: e.message, rawState, uncertain: true };
        }
        return { state: 'FAILED', outBillNo: input.outBillNo, failReason: e.message, rawState };
      }
      throw e;
    }
  }

  private async createBillTransfer(input: WxTransferCreateInput): Promise<WxTransferResult> {
    const body: Record<string, unknown> = {
      appid: this.appid,
      out_bill_no: input.outBillNo,
      transfer_scene_id: this.sceneId,
      openid: input.openid,
      transfer_amount: input.amountFen,
      transfer_remark: this.remark,
      transfer_scene_report_infos: [
        { info_type: '活动名称', info_content: this.sceneReportName },
        { info_type: '奖励说明', info_content: this.sceneReportDesc },
      ],
    };
    if (input.amountFen >= REALNAME_REQUIRED_FEN) {
      const encryptedName = this.encryptUserName(input.userName);
      if (encryptedName) body.user_name = encryptedName;
    }
    if (this.notifyUrl) body.notify_url = this.notifyUrl;
    const data = await this.request<{
      out_bill_no?: string;
      transfer_bill_no?: string;
      state?: string;
      package_info?: string;
      fail_reason?: string;
    }>('POST', '/v3/fund-app/mch-transfer/transfer-bills', body);
    const mapped = mapBillState(data.state);
    return {
      state: mapped.state,
      outBillNo: data.out_bill_no ?? input.outBillNo,
      transferId: data.transfer_bill_no,
      ...(data.package_info ? { packageInfo: data.package_info } : {}),
      ...(data.fail_reason ? { failReason: data.fail_reason } : {}),
      rawState: mapped.raw,
    };
  }

  private async createBatchTransfer(input: WxTransferCreateInput): Promise<WxTransferResult> {
    const detail: Record<string, unknown> = {
      out_detail_no: input.outBillNo,
      transfer_amount: input.amountFen,
      transfer_remark: this.remark,
      openid: input.openid,
    };
    if (input.amountFen >= REALNAME_REQUIRED_FEN) {
      const encryptedName = this.encryptUserName(input.userName);
      if (encryptedName) detail.user_name = encryptedName;
    }
    const data = await this.request<{
      batch_id?: string;
      out_batch_no?: string;
      batch_status?: string;
    }>('POST', '/v3/transfer/batches', {
      appid: this.appid,
      out_batch_no: input.outBillNo,
      batch_name: this.batchName,
      batch_remark: this.batchRemark,
      total_amount: input.amountFen,
      total_num: 1,
      transfer_detail_list: [detail],
    });
    const batchStatus = String(data.batch_status ?? 'PROCESSING').toUpperCase();
    if (batchStatus === 'FINISHED' || batchStatus === 'CLOSED') {
      // 批次已结束：查明细拿最终态；查询失败保持处理中等待收敛
      const q = await this.queryTransfer(input.outBillNo);
      if (q.uncertain) {
        return {
          state: 'PROCESSING',
          outBillNo: input.outBillNo,
          transferId: q.transferId ?? data.batch_id,
          failReason: q.failReason,
          rawState: batchStatus,
          uncertain: true,
        };
      }
      return {
        state: q.state,
        outBillNo: q.outBillNo,
        transferId: q.transferId ?? data.batch_id,
        ...(q.failReason ? { failReason: q.failReason } : {}),
        rawState: q.rawState ?? batchStatus,
      };
    }
    return {
      state: 'PROCESSING',
      outBillNo: data.out_batch_no ?? input.outBillNo,
      transferId: data.batch_id,
      rawState: batchStatus,
    };
  }

  async queryTransfer(outBillNo: string): Promise<WxTransferQueryResult> {
    this.ensure();
    try {
      return this.mode === 'batch' ? await this.queryBatchDetail(outBillNo) : await this.queryBill(outBillNo);
    } catch (e) {
      if (e instanceof WxTransferApiError) {
        if (e.httpStatus === 404) {
          return {
            found: false,
            state: 'FAILED',
            outBillNo,
            notFound: true,
            failReason: '转账单不存在或已关闭',
            rawState: e.wechatCode ?? 'NOT_FOUND',
          };
        }
        return {
          found: false,
          state: 'PROCESSING',
          outBillNo,
          uncertain: true,
          failReason: e.message,
          rawState: e.wechatCode ?? `HTTP_${e.httpStatus}`,
        };
      }
      throw e;
    }
  }

  private async queryBill(outBillNo: string): Promise<WxTransferQueryResult> {
    const data = await this.request<{
      out_bill_no?: string;
      transfer_bill_no?: string;
      state?: string;
      package_info?: string;
      fail_reason?: string;
    }>('GET', `/v3/fund-app/mch-transfer/transfer-bills/out-bill-no/${encodeURIComponent(outBillNo)}`);
    const mapped = mapBillState(data.state);
    return {
      found: true,
      state: mapped.state,
      outBillNo: data.out_bill_no ?? outBillNo,
      transferId: data.transfer_bill_no,
      ...(data.package_info ? { packageInfo: data.package_info } : {}),
      ...(data.fail_reason ? { failReason: data.fail_reason } : {}),
      rawState: mapped.raw,
    };
  }

  private async queryBatchDetail(outBillNo: string): Promise<WxTransferQueryResult> {
    const data = await this.request<{
      out_detail_no?: string;
      detail_id?: string;
      transfer_status?: string;
      fail_reason?: string;
    }>(
      'GET',
      `/v3/transfer/batches/out-batch-no/${encodeURIComponent(outBillNo)}/details/out-detail-no/${encodeURIComponent(outBillNo)}`,
    );
    const mapped = mapBatchDetailState(data.transfer_status);
    return {
      found: true,
      state: mapped.state,
      outBillNo: data.out_detail_no ?? outBillNo,
      transferId: data.detail_id,
      ...(data.fail_reason ? { failReason: data.fail_reason } : {}),
      rawState: mapped.raw,
    };
  }

  // V3 回调验签 + 解密（新版商家转账回调；与支付回调同套平台公钥 + APIv3 密钥）
  verifyNotify(headers: WxTransferNotifyHeaders, rawBody: string): WxTransferNotifyResult {
    this.ensure();
    const { timestamp, nonce, signature } = headers;
    if (!timestamp || !nonce || !signature) {
      throw new BizException(90003, '微信转账回调缺少验签头');
    }
    if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) {
      throw new BizException(90003, '微信转账回调时间戳过期');
    }
    const message = `${timestamp}\n${nonce}\n${rawBody}\n`;
    const okVerify = crypto.verify(
      'sha256',
      Buffer.from(message, 'utf8'),
      this.platformPublicKey,
      Buffer.from(signature, 'base64'),
    );
    if (!okVerify) {
      throw new BizException(90003, '微信转账回调验签失败');
    }
    let body: { resource?: { ciphertext?: string; nonce?: string; associated_data?: string } };
    try {
      body = JSON.parse(rawBody) as typeof body;
    } catch {
      throw new BizException(90003, '微信转账回调报文格式错误');
    }
    if (!body.resource?.ciphertext || !body.resource.nonce) {
      throw new BizException(90003, '微信转账回调缺少加密资源');
    }
    const dec = this.decryptResource(body.resource);
    const mchId = typeof dec.mch_id === 'string' ? dec.mch_id : '';
    const appid = typeof dec.appid === 'string' ? dec.appid : '';
    if (mchId && mchId !== this.mchid) {
      throw new BizException(90003, '微信转账回调商户号不匹配');
    }
    if (appid && appid !== this.appid) {
      throw new BizException(90003, '微信转账回调 appid 不匹配');
    }
    const outBillNo =
      typeof dec.out_bill_no === 'string'
        ? dec.out_bill_no
        : typeof dec.out_batch_no === 'string'
          ? dec.out_batch_no
          : typeof dec.out_detail_no === 'string'
            ? dec.out_detail_no
            : '';
    if (!outBillNo) {
      throw new BizException(90003, '微信转账回调缺少商户单号');
    }
    const rawState = typeof dec.state === 'string'
      ? dec.state
      : typeof dec.bill_state === 'string'
        ? dec.bill_state
        : typeof dec.transfer_status === 'string'
          ? dec.transfer_status
          : '';
    const mapped = mapBillState(rawState);
    const transferId =
      typeof dec.transfer_bill_no === 'string'
        ? dec.transfer_bill_no
        : typeof dec.batch_id === 'string'
          ? dec.batch_id
          : undefined;
    const failReason =
      typeof dec.fail_reason === 'string'
        ? dec.fail_reason
        : typeof dec.fail_msg === 'string'
          ? dec.fail_msg
          : undefined;
    return {
      outBillNo,
      state: mapped.state,
      rawState: mapped.raw,
      ...(transferId ? { transferId } : {}),
      ...(failReason ? { failReason } : {}),
    };
  }

  private decryptResource(resource: { ciphertext?: string; nonce?: string; associated_data?: string }): Record<string, unknown> {
    if (!resource.ciphertext || !resource.nonce) {
      throw new BizException(90003, '微信转账回调缺少加密资源');
    }
    try {
      const data = Buffer.from(resource.ciphertext, 'base64');
      const authTag = data.subarray(data.length - 16);
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        Buffer.from(this.apiV3Key, 'utf8'),
        Buffer.from(resource.nonce, 'utf8'),
      );
      decipher.setAuthTag(authTag);
      if (resource.associated_data) {
        decipher.setAAD(Buffer.from(resource.associated_data, 'utf8'));
      }
      const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
      return JSON.parse(plain.toString('utf8')) as Record<string, unknown>;
    } catch {
      throw new BizException(90003, '微信转账回调解密失败');
    }
  }
}
