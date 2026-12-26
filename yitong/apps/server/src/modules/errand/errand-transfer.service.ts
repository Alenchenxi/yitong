import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';
import {
  WxTransferService,
  mapBillState,
  type WxTransferNotifyHeaders,
  type WxTransferNotifyResult,
  type WxTransferQueryResult,
  type WxTransferResult,
} from '../../common/wx/wx-transfer.service';

export type ErrandTransferStatus = 'SUCCESS' | 'PROCESSING' | 'WAIT_USER_CONFIRM' | 'FAILED';

export interface ErrandTransferInput {
  userId: string;
  openid?: string | null;
  userName?: string | null;
  amountFen: number;
  outBatchNo: string;
}

// 兼容旧 {success,error} 结构；新增 status 区分成功/处理中/待用户确认/失败
export interface ErrandTransferResult {
  success: boolean;
  status: ErrandTransferStatus;
  transferId?: string;
  error?: string;
  outBillNo?: string;
  packageInfo?: string;
  mchId?: string;
  appId?: string;
  uncertain?: boolean;
  notFound?: boolean;
}

// 跑者钱包提现打款抽象：真实微信商家转账（WxTransferService）+ dev mock。
// 凭证缺失时：dev mock（可用 ERRAND_MOCK_TRANSFER_FAIL=1 模拟失败），prod 抛 90003 fail-closed。
@Injectable()
export class ErrandTransferService {
  private readonly logger = new Logger(ErrandTransferService.name);

  constructor(private readonly wxTransfer: WxTransferService) {}

  isReady(): boolean {
    return this.wxTransfer.isReady();
  }

  getClientConfig(): { mchId: string; appId: string } {
    return this.wxTransfer.getClientConfig();
  }

  private fromWxResult(r: WxTransferResult | WxTransferQueryResult): ErrandTransferResult {
    const base = {
      outBillNo: r.outBillNo,
      ...(r.transferId ? { transferId: r.transferId } : {}),
      ...(r.failReason ? { error: r.failReason } : {}),
      ...(r.uncertain ? { uncertain: true } : {}),
      ...('notFound' in r && r.notFound ? { notFound: true } : {}),
    };
    if (r.state === 'SUCCESS') {
      return { success: true, status: 'SUCCESS', ...base };
    }
    if (r.state === 'WAIT_USER_CONFIRM') {
      const cfg = this.wxTransfer.getClientConfig();
      return {
        success: false,
        status: 'WAIT_USER_CONFIRM',
        ...base,
        ...(r.packageInfo ? { packageInfo: r.packageInfo } : {}),
        mchId: cfg.mchId,
        appId: cfg.appId,
      };
    }
    if (r.state === 'FAILED') {
      return { success: false, status: 'FAILED', ...base };
    }
    return { success: false, status: 'PROCESSING', ...base };
  }

  async transfer(input: ErrandTransferInput): Promise<ErrandTransferResult> {
    if (!this.wxTransfer.isReady()) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信商家转账凭证未配置，暂不支持提现', HttpStatus.SERVICE_UNAVAILABLE);
      }
      if (process.env.ERRAND_MOCK_TRANSFER_FAIL === '1') {
        this.logger.warn(`dev mock transfer failed for user=${input.userId} amountFen=${input.amountFen}`);
        return { success: false, status: 'FAILED', error: 'mock 打款失败', outBillNo: input.outBatchNo };
      }
      this.logger.warn(`dev mode: mock transfer user=${input.userId} amountFen=${input.amountFen}`);
      return {
        success: true,
        status: 'SUCCESS',
        transferId: `mock_transfer_${randomUUID()}`,
        outBillNo: input.outBatchNo,
      };
    }
    const wxResult = await this.wxTransfer.createTransfer({
      outBillNo: input.outBatchNo,
      openid: input.openid ?? '',
      amountFen: input.amountFen,
      userName: input.userName ?? null,
    });
    return this.fromWxResult(wxResult);
  }

  // 查询转账单（查询收敛 / 前端刷新进度）
  async query(outBillNo: string): Promise<ErrandTransferResult> {
    if (!this.wxTransfer.isReady()) {
      return { success: false, status: 'PROCESSING', outBillNo, error: 'mock 模式无转账查询' };
    }
    const r = await this.wxTransfer.queryTransfer(outBillNo);
    return this.fromWxResult(r);
  }

  verifyNotify(rawBody: string, headers: WxTransferNotifyHeaders): WxTransferNotifyResult {
    return this.wxTransfer.verifyNotify(headers, rawBody);
  }

  // dev 无凭证回调直达用：解析明文 state
  normalizeRawState(rawState: string): ErrandTransferStatus {
    return mapBillState(rawState).state;
  }
}
