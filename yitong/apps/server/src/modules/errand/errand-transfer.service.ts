import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { BizException } from '../../common/exceptions/biz.exception';

export interface ErrandTransferInput {
  userId: string;
  openid?: string | null;
  amountFen: number;
  outBatchNo: string;
}

export interface ErrandTransferResult {
  success: boolean;
  transferId?: string;
  error?: string;
}

// 跑者钱包提现打款抽象：当前为 mock 打款（dev），真实微信商家转账待拿到商户转账凭证后在此接入。
// prod 凭证缺失 fail-closed 抛 90003（与其他微信能力 mock 策略一致）。
// dev 可用 ERRAND_MOCK_TRANSFER_FAIL=1 模拟打款失败，验证「提现记录失败重试」链路。
@Injectable()
export class ErrandTransferService {
  private readonly logger = new Logger(ErrandTransferService.name);
  private readonly realReady: boolean;

  constructor() {
    // 真实商家转账凭证（WX_TRANSFER_*）接入后在此判定；当前恒为 false
    this.realReady = false;
  }

  isReady(): boolean {
    return this.realReady;
  }

  async transfer(input: ErrandTransferInput): Promise<ErrandTransferResult> {
    if (!this.realReady) {
      if (process.env.NODE_ENV === 'production') {
        throw new BizException(90003, '微信商家转账凭证未配置，暂不支持提现', HttpStatus.SERVICE_UNAVAILABLE);
      }
      if (process.env.ERRAND_MOCK_TRANSFER_FAIL === '1') {
        this.logger.warn(`dev mock transfer failed for user=${input.userId} amountFen=${input.amountFen}`);
        return { success: false, error: 'mock 打款失败' };
      }
      this.logger.warn(`dev mode: mock transfer user=${input.userId} amountFen=${input.amountFen}`);
      return { success: true, transferId: `mock_transfer_${randomUUID()}` };
    }
    // 真实微信商家转账接口接入位（后续实现）
    return { success: false, error: 'transfer not implemented' };
  }
}
