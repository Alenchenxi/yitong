import { Module } from '@nestjs/common';
import { ConfessionModule } from '../confession/confession.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

// 搜索关键词订阅模块：CRUD + 命中流；内容安全/通知/聊天网关均为 @Global 可直接注入，
// 命中流复用 ConfessionService（游标/PostVo 口径与 searchPosts 一致）。
@Module({
  imports: [ConfessionModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}