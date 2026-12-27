import { Global, Module } from '@nestjs/common';
import { AppConfigModule } from '../app-config/app-config.module';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';

// 全局通知模块：供 JobService / AdminService / MerchantService 等注入 create 通知
@Global()
@Module({
  imports: [AppConfigModule],
  controllers: [NotificationController],
  providers: [NotificationService],
  exports: [NotificationService],
})
export class NotificationModule {}
