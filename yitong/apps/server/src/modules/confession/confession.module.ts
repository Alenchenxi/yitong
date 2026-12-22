import { Module } from '@nestjs/common';
import { ConfessionController } from './confession.controller';
import { ConfessionScheduler } from './confession.scheduler';
import { ConfessionService } from './confession.service';
import { SubscriptionNotifyModule } from '../search/subscription-notify.module';

@Module({
  imports: [SubscriptionNotifyModule],
  controllers: [ConfessionController],
  providers: [ConfessionService, ConfessionScheduler],
  exports: [ConfessionService],
})
export class ConfessionModule {}
