import { Global, Module } from '@nestjs/common';
import { PublicationModule } from '../publication/publication.module';
import { PointsController } from './points.controller';
import { PointsService } from './points.service';

// 人品积分模块：@Global 便于 auth / confession / admin 等模块直接注入 PointsService 写任务流水
// P7：显式导入 PublicationModule，赞赏校验复用 PublicationPolicyService（圈内互动许可 + 帖子可见性）
@Global()
@Module({
  imports: [PublicationModule],
  controllers: [PointsController],
  providers: [PointsService],
  exports: [PointsService],
})
export class PointsModule {}
