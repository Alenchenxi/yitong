import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// 搜索聚合（P5 对齐校友圈 8 类型 / 4 排序 / 本校-全网范围）
export const SEARCH_RESULT_TYPES = [
  'timeline',
  'trade',
  'party',
  'media',
  'job',
  'society',
  'file',
  'ymt',
] as const;
export type SearchResultType = (typeof SEARCH_RESULT_TYPES)[number];

export const SEARCH_RESULT_SORTS = [
  'time',
  'hot',
  'favor',
  'comment_count',
  'download_count',
  'rate',
] as const;
export type SearchResultSort = (typeof SEARCH_RESULT_SORTS)[number];

export const SEARCH_RESULT_RANGES = ['local', 'all'] as const;
export type SearchResultRange = (typeof SEARCH_RESULT_RANGES)[number];

export class SearchResultQueryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  q!: string;

  @IsOptional()
  @IsIn(SEARCH_RESULT_TYPES)
  type?: SearchResultType = 'timeline';

  @IsOptional()
  @IsIn(SEARCH_RESULT_SORTS)
  sort?: SearchResultSort = 'time';

  @IsOptional()
  @IsIn(SEARCH_RESULT_RANGES)
  range?: SearchResultRange = 'local';

  @IsOptional()
  @IsString()
  communityId?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}

// 搜索关键词订阅：新增订阅词（trim 与长度口径在 service 内二次校验）
export class CreateSubscriptionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  keyword!: string;
}

// 订阅命中流查询：游标分页（base64url JSON {t, id}，与 searchPosts 同构）
export class SubscriptionTimelineQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}