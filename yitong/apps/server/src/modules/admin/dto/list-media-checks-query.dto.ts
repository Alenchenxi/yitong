import { IsIn, IsOptional, IsString } from 'class-validator';
import {
  MEDIA_CHECK_BIZ_TYPES,
  type MediaCheckBizType,
} from '../../moderation/media-check.constants';

export const MEDIA_CHECK_STATUSES = ['PENDING', 'APPROVED', 'RISKY', 'FAILED', 'EXPIRED'] as const;
export const MEDIA_CHECK_QUERY_BIZ_TYPES = [...MEDIA_CHECK_BIZ_TYPES] as MediaCheckBizType[];
// 兼容旧引用（post / anon_post 列表）
export const MEDIA_CHECK_BIZ_TYPE_VALUES = MEDIA_CHECK_BIZ_TYPES;
// 旧口径示例：'post' / 'anon_post'（P25-04 起扩展至全部业务类型，定义见 media-check.constants.ts）

// P23-06/P25-04 管理端 mediaCheckAsync 异步审核任务列表查询
export class ListMediaChecksQueryDto {
  @IsOptional()
  @IsIn(MEDIA_CHECK_STATUSES)
  status?: (typeof MEDIA_CHECK_STATUSES)[number];

  @IsOptional()
  @IsIn(MEDIA_CHECK_QUERY_BIZ_TYPES)
  bizType?: MediaCheckBizType;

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
