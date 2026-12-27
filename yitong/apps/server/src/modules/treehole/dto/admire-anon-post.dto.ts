import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// P24 树洞匿名帖赞赏：金额正整数（1..999999 校园豆），requestId 为客户端幂等键
export class AdmireAnonPostDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999999)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  requestId?: string;
}
