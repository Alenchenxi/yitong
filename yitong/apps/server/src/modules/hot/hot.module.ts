import { Module } from '@nestjs/common';
import { HotController } from './hot.controller';
import { HotService } from './hot.service';

// P0-33 热榜模块（用户侧只读统计 + 校内十大前三写时打标）：
// CommunityModule / PublicationModule 均为 @Global()，CommunityService / PublicationPolicyService
// 可直接注入；PrismaModule 同为全局。
@Module({
  controllers: [HotController],
  providers: [HotService],
  exports: [HotService],
})
export class HotModule {}
