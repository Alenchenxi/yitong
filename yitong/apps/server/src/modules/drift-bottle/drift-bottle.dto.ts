import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { BOTTLE_CHANNELS } from './drift-bottle.constants';

const CHANNEL_LIST = [...BOTTLE_CHANNELS];
const IMAGE_URL_RE = /^https?:\/\/.+/i;

export class CreateBottleDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  content!: string;

  @IsInt()
  @IsIn(CHANNEL_LIST)
  @Type(() => Number)
  channel!: number;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  @Matches(IMAGE_URL_RE, { message: '图片地址无效' })
  imageUrl?: string;
}

export class PickBottleDto {
  @IsOptional()
  @IsInt()
  @IsIn(CHANNEL_LIST)
  @Type(() => Number)
  channel?: number;
}

export class SetMatchPoolDto {
  @IsBoolean()
  isInPool!: boolean;
}

export class MatchQueryDto {
  @IsOptional()
  @IsIn(['male', 'female'])
  gender?: 'male' | 'female';

  @IsOptional()
  @IsString()
  @MaxLength(50)
  school?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  mbti?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  tag?: string;
}

export class SendBottleMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content!: string;

  @IsOptional()
  @IsIn(['text', 'image'])
  type?: 'text' | 'image';
}
