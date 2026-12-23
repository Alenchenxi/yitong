import { Global, Module } from '@nestjs/common';
import { PointsController } from './points.controller';
import { PointsService } from './points.service';

// 人品积分模块：@Global 便于 auth / confession / admin 等模块直接注入 PointsService 写任务流水
@Global()
@Module({
  controllers: [PointsController],
  providers: [PointsService],
  exports: [PointsService],
})
export class PointsModule {}
