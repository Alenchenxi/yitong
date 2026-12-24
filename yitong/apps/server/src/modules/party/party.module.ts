import { Module } from '@nestjs/common';
import { PartyController } from './party.controller';
import { PartyService } from './party.service';

// P10 攒局模块：依赖 ChatService / CommunityService / ModerationService / PointsService / NotificationService
// 均为 @Global() 模块导出，无需显式 imports
@Module({
  controllers: [PartyController],
  providers: [PartyService],
  exports: [PartyService],
})
export class PartyModule {}
