import { Module } from '@nestjs/common';
import { ConfessionController } from './confession.controller';
import { ConfessionScheduler } from './confession.scheduler';
import { ConfessionService } from './confession.service';
import { SubscriptionNotifyModule } from '../search/subscription-notify.module';
import { AppConfigModule } from '../app-config/app-config.module';
import { ReferralModule } from '../referral/referral.module';
import { SharePosterService } from './share-poster.service';

@Module({
  imports: [SubscriptionNotifyModule, AppConfigModule, ReferralModule],
  controllers: [ConfessionController],
  providers: [ConfessionService, ConfessionScheduler, SharePosterService],
  exports: [ConfessionService],
})
export class ConfessionModule {}
