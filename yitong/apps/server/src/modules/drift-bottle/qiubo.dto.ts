import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { QIU_BO_INITIALS_RE, QIU_BO_MAX_CONTENT_LENGTH } from './drift-bottle.constants';

export class SetQiuBoCodeDto {
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  enrollYear!: number;

  @IsString()
  @Matches(QIU_BO_INITIALS_RE, { message: '姓名首字母需为 1-4 位字母' })
  initials!: string;
}

export class SendQiuBoDto {
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  code!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(QIU_BO_MAX_CONTENT_LENGTH)
  content!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  requestId?: string;
}

export class GuessQiuBoDto {
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  code!: string;
}

export class ApplaudQiuBoDto {
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  code!: string;
}

export class SearchQiuBoDto {
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  keyword!: string;
}

export class ReportQiuBoMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  messageId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class AcceptUnlockDto {
  @IsBoolean()
  accept!: boolean;
}

export class PerpetuateUnlockDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  requestId?: string;
}
