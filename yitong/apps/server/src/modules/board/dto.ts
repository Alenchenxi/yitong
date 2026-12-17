import { IsOptional, IsString } from 'class-validator';

// P0-28 版块查询入参（帖子计数按圈子作用域）

export class BoardCommunityQueryDto {
  // 圈子（Community）作用域：缺省取用户当前圈子（读路径兜底默认圈，与广场 feed 一致）
  @IsOptional()
  @IsString()
  communityId?: string;
}
