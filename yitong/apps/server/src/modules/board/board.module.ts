import { Module } from '@nestjs/common';
import { BoardController } from './board.controller';
import { BoardService } from './board.service';

// P0-28 版块体系模块（用户侧读接口）：
// CommunityModule 是 @Global()，CommunityService 可直接注入（圈子作用域解析）；
// PrismaModule 同为全局。管理端接口在 admin 模块（AdminController + BoardAdminService）。
@Module({
  controllers: [BoardController],
  providers: [BoardService],
  exports: [BoardService],
})
export class BoardModule {}
