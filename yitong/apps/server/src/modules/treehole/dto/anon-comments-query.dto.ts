import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

// P26 评论排序三态：hot=热门（点赞/时间倒序）；time_asc=正序；time_desc=倒序
// 兼容旧值 latest：等价于 time_desc（保持默认 latest 与旧客户端行为不变）
export const ANON_COMMENT_SORTS = ['hot', 'latest', 'time_asc', 'time_desc'] as const;
export type AnonCommentSort = (typeof ANON_COMMENT_SORTS)[number];

// 树洞评论分页（page/pageSize，非信息流）
export class AnonCommentsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @IsOptional()
  @IsIn(ANON_COMMENT_SORTS)
  sort?: AnonCommentSort;
}
