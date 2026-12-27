import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

// P24-10 树洞评论排序：hot=热门（点赞/时间倒序）；latest=最新（时间倒序，默认兼容旧行为）
export const ANON_COMMENT_SORTS = ['hot', 'latest'] as const;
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
