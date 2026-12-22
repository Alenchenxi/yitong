import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export type SearchPostsSort = 'latest' | 'hot';

// query 布尔解析：仅接受 'true'/'false'；其他字符串原样返回交给 @IsBoolean 拒绝（400）
function parseBooleanQuery(value: unknown): unknown {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return value;
}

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

  // 媒体筛选（阶段2）：true = 仅带图或带视频的帖（images 非空 或 videoUrl 非空）；非法值 400
  @IsOptional()
  @Transform(({ value }) => parseBooleanQuery(value))
  @IsBoolean()
  mediaOnly?: boolean;

  // 交易筛选（阶段2）：true = 仅归属「闲置交易」分区 bg_xianzhi（含其下版块/子版块）的帖；非法值 400
  @IsOptional()
  @Transform(({ value }) => parseBooleanQuery(value))
  @IsBoolean()
  tradeOnly?: boolean;
}