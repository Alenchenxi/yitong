import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

// 收藏目标类型允许：'post'（表白墙帖）/ 'anon_post'（树洞匿名帖）/ 'job_post'（兼职岗位）
// P6 马住（追踪帖）：targetType='post_track' 作为收藏表扩展 kind，独立于 'post' 收藏，不混入收藏列表「全部」
export const FAVORITE_TARGET_TYPES = ['post', 'anon_post', 'job_post', 'post_track'] as const;
export type FavoriteTargetType = (typeof FAVORITE_TARGET_TYPES)[number];

// P31 我的收藏列表支持的类型（含 P17 版块关注 board_follow；post_track 仍独立于收藏）
export const FAVORITE_LIST_TARGET_TYPES = [...FAVORITE_TARGET_TYPES, 'board_follow'] as const;
export type FavoriteListTargetType = (typeof FAVORITE_LIST_TARGET_TYPES)[number];

export class ToggleFavoriteDto {
  @IsString()
  @IsIn(FAVORITE_TARGET_TYPES)
  targetType!: FavoriteTargetType;

  @IsString()
  @MinLength(1)
  targetId!: string;
}

export class ListFavoritesQueryDto {
  @IsString()
  @IsIn(FAVORITE_LIST_TARGET_TYPES)
  @IsOptional()
  targetType?: FavoriteListTargetType;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  keyword?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20;
}