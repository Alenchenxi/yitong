import { IsString, MinLength } from 'class-validator';

// P0-32 帖子赞赏下单：前端只传档位 code，金额一律服务端查 RewardPlan（绝不接受前端金额）
export class CreateRewardOrderDto {
  @IsString()
  @MinLength(1)
  planCode!: string;
}
