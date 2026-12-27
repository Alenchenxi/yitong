import { Global, Module } from '@nestjs/common';
import { WxAccessTokenService } from './wx-access-token.service';
import { WxSubscribeMessageService } from './wx-subscribe-message.service';
import { WxPayService } from './wx-pay.service';
import { WxQrcodeService } from './wx-qrcode.service';
import { WxTransferService } from './wx-transfer.service';
import { WxXPayService } from './wx-xpay.service';

// 全局微信工具模块：提供平台级 access_token、订阅消息、小程序码、微信支付 V3、商家转账、虚拟支付，供各模块消费
@Global()
@Module({
  providers: [WxAccessTokenService, WxSubscribeMessageService, WxQrcodeService, WxPayService, WxTransferService, WxXPayService],
  exports: [WxAccessTokenService, WxSubscribeMessageService, WxQrcodeService, WxPayService, WxTransferService, WxXPayService],
})
export class WxModule {}
