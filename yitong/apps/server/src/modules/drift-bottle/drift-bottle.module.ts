import { Module } from '@nestjs/common';
import { AppConfigModule } from '../app-config/app-config.module';
import { TreeholeModule } from '../treehole/treehole.module';
import { DriftBottleController } from './drift-bottle.controller';
import { DriftBottleService } from './drift-bottle.service';

// P23-04 校园漂流瓶 + 匹配池模块。
// ModerationModule / ChatModule / NotificationModule 为 @Global，直接注入；AnonGuard 由 TreeholeModule 导出。
@Module({
  imports: [AppConfigModule, TreeholeModule],
  controllers: [DriftBottleController],
  providers: [DriftBottleService],
  exports: [DriftBottleService],
})
export class DriftBottleModule {}
