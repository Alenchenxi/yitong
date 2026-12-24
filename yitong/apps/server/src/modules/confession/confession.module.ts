import { Module } from '@nestjs/common';
import { ConfessionController } from './confession.controller';
import { ConfessionScheduler } from './confession.scheduler';
import { ConfessionService } from './confession.service';
import { SubscriptionNotifyModule } from '../search/subscription-notify.module';
import { AppConfigModule } from '../app-config/app-config.module';

@Module({
  imports: [SubscriptionNotifyModule, AppConfigModule],
  controllers: [ConfessionController],
  providers: [ConfessionService, ConfessionScheduler],
  exports: [ConfessionService],
})
export class ConfessionModule {}
