import { Controller, HttpStatus, Param, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ok } from '../../common/dto/api-response';
import { Public } from '../auth/public.decorator';
import type { AuthenticatedRequest } from '../auth/types';
import { ErrandWalletService } from './errand-wallet.service';

// 微信商家转账回调应答：SUCCESS 必须 2xx（200/204），FAIL 返 5xx 让微信重试
function setAckStatus(res: Response, code: string): void {
  res.status(code === 'SUCCESS' ? HttpStatus.OK : HttpStatus.INTERNAL_SERVER_ERROR);
}

// P22 W2：跑者钱包提现 —— 商家转账回调入口 + 处理中进度刷新
@Controller('errand/wallet')
export class ErrandTransferController {
  constructor(private readonly wallet: ErrandWalletService) {}

  // 微信商家转账回调（V3 JSON 加密报文，免鉴权）：验签 + 解密 -> 更新提现流水状态
  @Public()
  @Post('transfer-notify')
  async transferNotify(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody?.toString('utf8') ?? '';
    const r = await this.wallet.handleTransferNotify(rawBody, {
      timestamp: this.headerString(req, 'wechatpay-timestamp'),
      nonce: this.headerString(req, 'wechatpay-nonce'),
      signature: this.headerString(req, 'wechatpay-signature'),
    });
    setAckStatus(res, r.code);
    return r;
  }

  // 用户刷新待处理提现进度（返回最新状态；WAIT_USER_CONFIRM 时重新下发 packageInfo 供 wx.requestMerchantTransfer）
  @Post('withdraw/:logId/refresh')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  async refresh(@Req() req: AuthenticatedRequest, @Param('logId') logId: string) {
    return ok(await this.wallet.refreshWithdraw(req.user!.uid, logId));
  }

  private headerString(req: Request, name: string): string | undefined {
    const v = req.headers[name];
    return typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
  }
}
