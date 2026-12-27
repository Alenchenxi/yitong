import { Module } from '@nestjs/common';
import { BoostModule } from '../boost/boost.module';
import { ConfessionModule } from '../confession/confession.module';
import { PaymentController } from './payment.controller';
import { RewardController } from './reward.controller';
import { WxPushController } from './wx-push.controller';
import { PaymentService } from './payment.service';
import { WxAutoRenewService } from './wx-auto-renew.service';
import { XpayPropSyncService } from './xpay-prop-sync.service';

@Module({
  imports: [BoostModule, ConfessionModule],
  controllers: [PaymentController, RewardController, WxPushController],
  providers: [PaymentService, XpayPropSyncService, WxAutoRenewService],
  exports: [PaymentService, XpayPropSyncService, WxAutoRenewService],
})
export class PaymentModule {}
