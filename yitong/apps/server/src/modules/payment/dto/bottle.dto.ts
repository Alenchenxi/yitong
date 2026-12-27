import { IsString, MaxLength, MinLength } from 'class-validator';

// P24-03 漂流瓶充值下单（金额由服务端按套餐表计算，前端只传套餐 code）
export class CreateBottleRechargeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  packageCode!: string;
}
