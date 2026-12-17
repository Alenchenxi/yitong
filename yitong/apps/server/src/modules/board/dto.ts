import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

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
}
