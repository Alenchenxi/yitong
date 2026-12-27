import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

// P24-06 会员开通/续费下单（金额与天数由服务端按 VipPlan 表计算，前端只传档位 code）
export class CreateMemberVipOrderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  planCode!: string;
}

// P24-06 保存聊天皮肤/装饰选择（字段均可选，只更新传入项；会员专属项由服务端按会员状态校验）
export class SaveCosmeticsDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  skinId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  avatarFrame?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  bubbleDeco?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  title?: string;
}

// P25 开启会员自动续费（连续包月）：仅传档位 code，金额/天数/赠豆由服务端 VipPlan 决定
export class EnableMemberAutoRenewDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  planCode!: string;
}

// P25 关闭会员自动续费（可选原因，仅记录审计/排查）
export class DisableMemberAutoRenewDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reason?: string;
}
