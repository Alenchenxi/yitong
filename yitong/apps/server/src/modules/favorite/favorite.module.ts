import { Module } from '@nestjs/common';
import { PublicationModule } from '../publication/publication.module';
import { FavoriteController } from './favorite.controller';
import { FavoriteService } from './favorite.service';

// P9 返工：显式导入 PublicationModule，收藏/马住目标校验复用圈子帖子可见性口径
@Module({
  imports: [PublicationModule],
  controllers: [FavoriteController],
  providers: [FavoriteService],
  exports: [FavoriteService],
})
export class FavoriteModule {}
