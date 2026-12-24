import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

// P6 评论排序：hot=热门（默认，原 P1-04 顺序）/ time_asc=正序 / time_desc=倒序
export const COMMENT_SORTS = ['hot', 'time_asc', 'time_desc'] as const;
export type CommentSort = (typeof COMMENT_SORTS)[number];

// 评论分页（page/pageSize，非信息流）
export class CommentsQueryDto {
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

  // P6 评论排序（热门/正序/倒序；不传=热门）
  @IsOptional()
  @IsIn(COMMENT_SORTS)
  sort?: CommentSort;
}
