import { Module } from '@nestjs/common';
import { SocietyController } from './society.controller';
import { SocietyService } from './society.service';

// P11 社团模块：依赖 CommunityService / PublicationPolicyService 均为 @Global 模块导出
@Module({
  controllers: [SocietyController],
  providers: [SocietyService],
  exports: [SocietyService],
})
export class SocietyModule {}
