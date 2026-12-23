import { Module } from '@nestjs/common';
import { ConfessionModule } from '../confession/confession.module';
import { JobVisibilityModule } from '../job-visibility/job-visibility.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

// 搜索聚合 + 关键词订阅模块：8 类型聚合搜索 / CRUD + 命中流；
// 内容安全/通知/聊天网关/圈子服务均为 @Global 可直接注入，
// 帖子搜索复用 ConfessionService（游标/PostVo 口径与 searchPosts 一致），岗位可见性复用 JobVisibilityPolicyService。
@Module({
  imports: [ConfessionModule, JobVisibilityModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}