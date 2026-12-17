import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

// 广场 union feed sort 白名单：recommend | latest（关注流不暴露，留在表白墙 /posts/feed?sort=follow）
export type SquareFeedSort = 'recommend' | 'latest';

// P0-29 广场时间线分区筛选（duoduo playground chips）：
// tougao=投稿 / qiuzhu=求助 / xianzhi=闲置交易 → 该分区下表白墙 Post（含子版块，映射种子分区 id bg_<group>）；
// zhaopin=招聘 → 当前圈子可见 JobPost（沿用兼职列表口径）；缺省不传 = 全部（原 union 行为不变）
export type SquareFeedGroup = 'tougao' | 'qiuzhu' | 'zhaopin' | 'xianzhi';

export class SquareFeedQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  @IsOptional()
  @IsIn(['recommend', 'latest'])
  sort?: SquareFeedSort = 'recommend';

  // P0-29 分区筛选：不传 = 全部（表白墙 Post + 树洞匿名帖 union）
  @IsOptional()
  @IsIn(['tougao', 'qiuzhu', 'zhaopin', 'xianzhi'])
  group?: SquareFeedGroup;

  // 圈子（Community）作用域：缺省取用户当前圈子
  @IsOptional()
  @IsString()
  communityId?: string;
}

// 今日上头：近24h 浏览量 TopN（默认 10，max 50）
export class SquareTodayHitQueryDto {
  @IsOptional()
  @IsString()
  communityId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 10;
}
