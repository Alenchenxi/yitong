import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export type SearchPostsSort = 'latest' | 'hot';

// P1-05 搜索帖子内容（批次2：新增 sort 排序与 cursor 游标分页）
export class SearchPostsQueryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  q!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  // 内容搜索按圈子过滤（content-search 页传递当前圈子 id）
  @IsOptional()
  @IsString()
  communityId?: string;

  // 排序：默认 latest（保持原有排序行为）；hot = likeCount desc, viewCount desc, updatedAt desc, id desc
  @IsOptional()
  @IsIn(['latest', 'hot'])
  sort?: SearchPostsSort = 'latest';

  // 游标：base64url JSON {t, id, lc?, vc?}，与广场游标同构（t 为排序时间键）
  @IsOptional()
  @IsString()
  cursor?: string;
}