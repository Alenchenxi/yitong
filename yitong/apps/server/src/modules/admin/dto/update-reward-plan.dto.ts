import { IsBoolean, IsNumber, IsOptional, Min } from 'class-validator';
import { Type } from 'class-transformer';

// P0-32 后台改赞赏档位：改价（只影响新订单，V3 实付无道具同步延迟）与启停（停用后不可新下单，
// 已支付订单与流水不受影响）。字段全部可选，至少传一个（服务端校验）。
export class UpdateRewardPlanDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
