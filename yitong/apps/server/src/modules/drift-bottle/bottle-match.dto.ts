import { Type } from 'class-transformer';
import { IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class ExchangeFlyCardDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  count?: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  requestId?: string;
}

export class BeforeMatchDto {
  @IsOptional()
  @IsIn(['male', 'female'])
  gender?: 'male' | 'female';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetGroupId?: string;
}

export class InitMatchDto {
  @IsObject()
  answers!: Record<string, string>;

  @IsOptional()
  @IsIn(['male', 'female'])
  gender?: 'male' | 'female';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetGroupId?: string;

  // 客户端幂等键（防止重复点击重复扣豆）
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  requestId?: string;
}

export class MatchRecordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  recordId!: string;
}

export class ExpandMatchScopeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  recordId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  requestId?: string;
}

