import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// P27 学生证件认证管理端列表筛选（状态 + 分页）
export class ListCredentialsQueryDto {
  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'REJECTED'])
  status?: 'PENDING' | 'APPROVED' | 'REJECTED';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

// P27 驳回证件认证原因（可选，缺省服务端兜底文案）
export class RejectCredentialDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}
