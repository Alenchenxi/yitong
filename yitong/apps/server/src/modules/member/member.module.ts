import { Module } from '@nestjs/common';
import { PaymentModule } from '../payment/payment.module';
import { MemberController } from './member.controller';
import { MemberService } from './member.service';

// P24-06 会员模块：通知模块为 @Global，直接注入；支付为下单依赖
@Module({
  imports: [PaymentModule],
  controllers: [MemberController],
  providers: [MemberService],
  exports: [MemberService],
})
export class MemberModule {}
