import { Module } from '@nestjs/common';
import { AppConfigModule } from '../app-config/app-config.module';
import { PartyController } from './party.controller';
import { PartyService } from './party.service';

// P10 攒局模块：依赖 ChatService / CommunityService / ModerationService / PointsService / NotificationService
// 均为 @Global() 模块导出，无需显式 imports；P13 举报原因解析依赖 AppConfigModule
@Module({
  imports: [AppConfigModule],
  controllers: [PartyController],
  providers: [PartyService],
  exports: [PartyService],
})
export class PartyModule {}
