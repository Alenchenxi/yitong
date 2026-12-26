import { Module } from '@nestjs/common';
import { PaymentModule } from '../payment/payment.module';
import { ErrandAddressService } from './errand-address.service';
import { ErrandAdminController } from './errand-admin.controller';
import { ErrandAdminService } from './errand-admin.service';
import { ErrandController } from './errand.controller';
import { ErrandPricingService } from './errand-pricing.service';
import { ErrandRunnerService } from './errand-runner.service';
import { ErrandScheduler } from './errand.scheduler';
import { ErrandService } from './errand.service';
import { ErrandTransferController } from './errand-transfer.controller';
import { ErrandTransferService } from './errand-transfer.service';
import { ErrandWalletService } from './errand-wallet.service';

// P22-04 跑腿悬赏模块：计价 / 支付托管（复用 PaymentModule）/ 订单状态机 / 跑者入驻 / 地址簿 / 钱包提现
// Moderation / Notification / Chat / Prisma 均为 @Global 模块导出；AdminGuard/AdminAccessService 由 AuthModule（@Global）导出
@Module({
  imports: [PaymentModule],
  controllers: [ErrandController, ErrandAdminController, ErrandTransferController],
  providers: [
    ErrandService,
    ErrandPricingService,
    ErrandAddressService,
    ErrandRunnerService,
    ErrandWalletService,
    ErrandTransferService,
    ErrandAdminService,
    ErrandScheduler,
  ],
  exports: [ErrandService, ErrandPricingService, ErrandWalletService],
})
export class ErrandModule {}
