import { Module } from '@nestjs/common';
import { SubscriptionNotifyService } from './subscription-notify.service';

// 搜索关键词订阅命中提醒公共模块：表白墙（ConfessionModule）与树洞（TreeholeModule）共用，
// 独立成模块避免 SearchModule ↔ ConfessionModule 循环依赖；Prisma / Notification / ChatGateway 均为全局。
@Module({
  providers: [SubscriptionNotifyService],
  exports: [SubscriptionNotifyService],
})
export class SubscriptionNotifyModule {}