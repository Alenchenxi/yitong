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

// P26 双向暗号：toCode（对方暗号）+ fromCode（我的暗号，缺省取本人已设置的暗号）；code/content 保留旧契约兼容
export class SendQiuBoDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  toCode?: string;

  // 旧字段别名（等价 toCode），保留兼容
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  code?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  fromCode?: string;

  // 逆向双向暗号无正文；content 可选（旧契约兼容）
  @IsOptional()
  @IsString()
  @MaxLength(QIU_BO_MAX_CONTENT_LENGTH)
  content?: string;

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
