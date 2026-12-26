import { Global, Module } from '@nestjs/common';
import { AppConfigModule } from '../app-config/app-config.module';
import { ModerationService } from './moderation.service';

// 全局内容安全模块：被 confession / treehole / job 等发帖/评论接口内联调用（无 controller）
// P21-05：ModerationService 读取 AppConfig 本地词库（屏蔽词/白名单）
@Global()
@Module({
  imports: [AppConfigModule],
  providers: [ModerationService],
  exports: [ModerationService],
})
export class ModerationModule {}
