import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export type BoardPostsSort = 'hot' | 'latest';

// 查询串布尔转换（'true'/'1' -> true，其余 false；缺省字段走默认值）
function toBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === '1' || value === 1;
}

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

  // P17 只看本校（duoduo onlyLocalGroup）：缺省 true = 当前圈子；false = 全网（不按圈子过滤）
  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  onlyLocal?: boolean = true;
}

// P17 版块分区页帖子流（blockGroupIndex 同构）：分区下全部/指定版块/指定子版块聚合，支持热门/最新与只看本校
export class BoardGroupPostsQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  // 圈子（Community）作用域：缺省取用户当前圈子
  @IsOptional()
  @IsString()
  communityId?: string;

  // 排序：默认 latest（blockGroupIndex 默认最新）
  @IsOptional()
  @IsIn(['hot', 'latest'])
  sort?: BoardPostsSort = 'latest';

  // 话题（版块）筛选：缺省 = 分区下全部启用版块
  @IsOptional()
  @IsString()
  topicId?: string;

  // 子话题（子版块）筛选：须属于 topicId
  @IsOptional()
  @IsString()
  subTopicId?: string;

  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  onlyLocal?: boolean = true;
}

// 版块贡献榜入参：近 N 天（默认 7，最多 30）按版块/全站聚合 Top 用户
export class BoardLeaderboardQueryDto {
  // 版块 ID（缺省 = 全站启用版块聚合；传值 = 该版块 + 启用子版块）
  @IsOptional()
  @IsString()
  boardId?: string;

  // 圈子作用域（缺省取用户当前圈子，与版块帖子流口径一致）
  @IsOptional()
  @IsString()
  communityId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  days?: number = 7;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}

// 版块媒体流入参（仅 images/video 非空的帖子；游标分页与版块帖子流同构）
export class BoardMediaQueryDto {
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
  @IsString()
  communityId?: string;

  // 排序：默认 hot（likeCount desc, viewCount desc, updatedAt desc, id desc）；latest = updatedAt desc, id desc
  @IsOptional()
  @IsIn(['hot', 'latest'])
  sort?: BoardPostsSort = 'hot';

  // 版块 ID（缺省 = 全站启用版块；传值 = 该版块 + 启用子版块）
  @IsOptional()
  @IsString()
  boardId?: string;

  // 只看本校（缺省 true = 当前圈子；false = 全网）
  @IsOptional()
  @Transform(({ value }) => toBoolean(value))
  @IsBoolean()
  onlyLocal?: boolean = true;
}
