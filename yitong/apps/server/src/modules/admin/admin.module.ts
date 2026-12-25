import { Module } from '@nestjs/common';
import { ConfessionModule } from '../confession/confession.module';
import { TutorSyncModule } from '../tutor-sync/tutor-sync.module';
import { PaymentModule } from '../payment/payment.module';
import { JobModule } from '../job/job.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { BoardAdminService } from './board-admin.service';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [ConfessionModule, TutorSyncModule, PaymentModule, JobModule],
  controllers: [AdminController],
  providers: [AdminService, DashboardService, BoardAdminService],
  exports: [AdminService],
})
export class AdminModule {}
