import { Module } from '@nestjs/common';
import { ConfessionModule } from '../confession/confession.module';
import { AppConfigModule } from '../app-config/app-config.module';
import { FollowController } from './follow.controller';
import { FollowService } from './follow.service';

@Module({
  imports: [ConfessionModule, AppConfigModule],
  controllers: [FollowController],
  providers: [FollowService],
  exports: [FollowService],
})
export class FollowModule {}
