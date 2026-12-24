import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

// P11 社团模块入参 DTO

export class ListSocietiesDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  keyword?: string;

  @IsOptional()
  @IsString()
  communityId?: string;

  // query 字符串：'1' / 'true' 走「我关注的社团」
  @IsOptional()
  @IsString()
  onlyTracked?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class SocietyLeaderboardDto {
  @IsOptional()
  @IsIn(['hot', 'track'])
  type?: 'hot' | 'track';

  @IsOptional()
  @IsString()
  communityId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class SocietyRandomDto {
  @IsOptional()
  @IsString()
  communityId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  limit?: number;
}

export class SocietyLoginListDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string;

  @IsOptional()
  @IsString()
  communityId?: string;
}

class SocietyFieldsDto {
  @IsString()
  @Length(1, 30)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  abbr?: string;

  @IsString()
  @MaxLength(500)
  logo!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  coverImage?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  slogan?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  intro?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  popularity?: number;

  @IsOptional()
  @IsString()
  @MinLength(6)
  @MaxLength(64)
  loginCode?: string;
}

export class CreateSocietyDto extends SocietyFieldsDto {
  @IsOptional()
  @IsString()
  communityId?: string;
}

export class UpdateSocietyDto {
  @IsOptional()
  @IsString()
  @Length(1, 30)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  abbr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  logo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  coverImage?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  slogan?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  intro?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  popularity?: number;

  @IsOptional()
  @IsString()
  @MinLength(6)
  @MaxLength(64)
  loginCode?: string;
}

export class TrackSocietyDto {
  @IsOptional()
  @IsIn(['track', 'untrack'])
  op?: 'track' | 'untrack';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([0, 1, 2])
  level?: number;
}

export class SocietyLoginDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string;
}

export class ListSocietyPostsDto {
  @IsOptional()
  @IsIn(['timeline', 'photo'])
  type?: 'timeline' | 'photo';

  @IsOptional()
  @IsIn(['hot', 'time'])
  sort?: 'hot' | 'time';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

export class AttachSocietyPostDto {
  @IsString()
  @Length(1, 80)
  postId!: string;
}

export class ActivityFeedQueryDto {
  @IsOptional()
  @IsString()
  societyId?: string;

  @IsOptional()
  @IsString()
  communityId?: string;
}
