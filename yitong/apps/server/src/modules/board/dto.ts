import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export type BoardPostsSort = 'hot' | 'latest';

// P0-28 版块查询入参（帖子计数按圈子作用域）

export class BoardCommunityQueryDto {
  // 圈子（Community）作用域：缺省取用户当前圈子（读路径兜底默认圈，与广场 feed 一致）
  @IsOptional()
  @IsString()
  communityId?: string;
}

// P0-29 版块帖子流入参（游标分页；游标为 base64url JSON {t, id}，与广场/表白墙一致）
export class BoardPostsQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  // 圈子（Community）作用域：缺省取用户当前圈子（与帖子计数同口径）
  @IsOptional()
  @IsString()
  communityId?: string;

  // 排序：默认 hot（likeCount desc, viewCount desc, updatedAt desc, id desc）；latest = updatedAt desc, id desc
  @IsOptional()
  @IsIn(['hot', 'latest'])
  sort?: BoardPostsSort = 'hot';

  // 子版块过滤：缺省 = 本版块 + 全部启用子版块聚合；传值 = 仅该子版块（须属于当前版块且启用）
  @IsOptional()
  @IsString()
  childId?: string;
}
