import { Global, Module } from '@nestjs/common';
import { AppConfigModule } from '../app-config/app-config.module';
import { ConfessionModule } from '../confession/confession.module';
import { TreeholeModule } from '../treehole/treehole.module';
import { MediaCheckService } from './media-check.service';
import { ModerationService } from './moderation.service';

// 全局内容安全模块：被 confession / treehole / job 等发帖/评论接口内联调用（无 controller）
// P21-05：ModerationService 读取 AppConfig 本地词库（屏蔽词/白名单）
// P23-06：MediaCheckService 处理 mediaCheckAsync 异步审核回调/超时收敛/人工处理
@Global()
@Module({
  imports: [AppConfigModule, ConfessionModule, TreeholeModule],
  providers: [ModerationService, MediaCheckService],
  exports: [ModerationService, MediaCheckService],
})
export class ModerationModule {}
