import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

// P0-33 热榜查询入参（圈子作用域解析与 square/board 一致：缺省取当前圈子，读路径兜底默认圈）

export class HotQueryDto {
  @IsOptional()
  @IsString()
  communityId?: string;
}

export class HotBoardsQueryDto extends HotQueryDto {
  // 热门版块条数（默认 10，最多 20）
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number = 10;
}

export class HotHistoryQueryDto extends HotQueryDto {
  // 游标：base64url JSON {t: everTop3At ISO, id}
  @IsOptional()
  @IsString()
  cursor?: string;

  // 时间机器快照时间戳（Unix 秒；返回 everTop3At <= timestamp 的历史榜单）
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(4102444800) // 2100-01-01 UTC（Unix 秒）：防止超大整数转 Date/落 Postgres TIMESTAMP 溢出 500
  timestamp?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}

// P23-01 趋势榜单：话题/活动/圈子（limit 1~20，默认 10）
export class HotTopicsQueryDto extends HotQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number = 10;
}

export class HotActivitiesQueryDto extends HotQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number = 10;
}

export class HotCommunitiesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number = 10;
}
