import { IsIn, IsOptional, IsString } from 'class-validator';

export const MEDIA_CHECK_STATUSES = ['PENDING', 'APPROVED', 'RISKY', 'FAILED', 'EXPIRED'] as const;
export const MEDIA_CHECK_BIZ_TYPES = ['post', 'anon_post'] as const;

// P23-06 管理端 mediaCheckAsync 异步审核任务列表查询
export class ListMediaChecksQueryDto {
  @IsOptional()
  @IsIn(MEDIA_CHECK_STATUSES)
  status?: (typeof MEDIA_CHECK_STATUSES)[number];

  @IsOptional()
  @IsIn(MEDIA_CHECK_BIZ_TYPES)
  bizType?: (typeof MEDIA_CHECK_BIZ_TYPES)[number];

  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  pageSize?: string;
}

export class ResolveMediaCheckDto {
  @IsIn(['approve', 'reject'])
  action!: 'approve' | 'reject';

  @IsOptional()
  @IsString()
  reason?: string;
}
