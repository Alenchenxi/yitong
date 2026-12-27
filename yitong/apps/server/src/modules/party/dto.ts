import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  PARTY_CHATS_FORMS,
  PARTY_CHAT_MODES,
  PARTY_MAX_COMMENT_LEN,
  PARTY_MAX_CONTENT_LEN,
  PARTY_MAX_IMAGES,
  PARTY_MAX_SUPPLEMENT_LEN,
  PARTY_MAX_TOTAL,
  PARTY_MIN_TOTAL,
  type PartyChatModeValue,
  type PartyChatsFormValue,
} from './party.constants';

// P10 攒局入参 DTO（对齐逆向 pages/party + packagesParty）

export class ListPartiesDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  tagId?: number;

  // 有空位（逆向 PartyFilter「有空位」开关）
  @IsOptional()
  @IsIn(['0', '1', 'true', 'false'])
  free?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  keyword?: string;

  // 当前用户性别 0 不限 / 1 男 / 2 女（逆向 fetchPartyList gender 参数）
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2)
  gender?: number;

  @IsOptional()
  @IsString()
  communityId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

export class ListJoinedPartiesDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  tagId?: number;

  @IsOptional()
  @IsString()
  communityId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

export class CreatePartyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(PARTY_MAX_CONTENT_LEN)
  content!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  tagId!: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PARTY_MAX_IMAGES)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  images?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  locationName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressDetail?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @IsBoolean()
  genderFree?: boolean;

  // P24-07 群聊形态：DOT 红点提醒 / NUM 数字提醒（默认 NUM）
  @IsOptional()
  @IsIn(PARTY_CHAT_MODES)
  chatMode?: PartyChatModeValue;

  // genderFree=false 时按男/女席位；genderFree=true 时用 total（含局长）
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(PARTY_MAX_TOTAL)
  male?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(PARTY_MAX_TOTAL)
  female?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(PARTY_MIN_TOTAL)
  @Max(PARTY_MAX_TOTAL)
  total?: number;
}

export class UpdatePartyDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(PARTY_MAX_CONTENT_LEN)
  content?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PARTY_MAX_IMAGES)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  images?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  locationName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressDetail?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @IsBoolean()
  genderFree?: boolean;

  // P24-07 群聊形态：发布/编辑可选 DOT / NUM
  @IsOptional()
  @IsIn(PARTY_CHAT_MODES)
  chatMode?: PartyChatModeValue;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(PARTY_MAX_TOTAL)
  male?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(PARTY_MAX_TOTAL)
  female?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(PARTY_MIN_TOTAL)
  @Max(PARTY_MAX_TOTAL)
  total?: number;
}

// P24-07b 用户级攒局消息提示方式设置（DOT 红点 / NUM 数字 / NONE 不显示）
export class UpdatePartyChatFormDto {
  @IsIn(PARTY_CHATS_FORMS)
  chatForm!: PartyChatsFormValue;
}

export class JoinPartyDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(PARTY_MAX_TOTAL - 1)
  seatNo?: number;
}

export class ExpelMemberDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PARTY_MAX_TOTAL - 1)
  seatNo!: number;
}

// P13 举报入参统一复用公共 ReportDto（reasonId/customReason/旧 reason 兼容）
export { ReportDto } from '../../common/dto/report.dto';

export class CreatePartyCommentDto {
  @IsOptional()
  @IsString()
  @MaxLength(PARTY_MAX_COMMENT_LEN)
  content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  image?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  rootId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  replyUserId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  replyNickname?: string;

  @IsOptional()
  @IsString()
  @MaxLength(PARTY_MAX_COMMENT_LEN)
  replyContent?: string;
}

export class SendPartyChatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(PARTY_MAX_COMMENT_LEN)
  content!: string;

  @IsOptional()
  @IsIn(['text', 'image'])
  type?: 'text' | 'image';
}

// P27 攒局补充内容（发布/编辑共用；长度上限 500，频率由 service + Throttle 双控）
export class CreatePartySupplementDto {
  @IsString()
  @MinLength(1)
  @MaxLength(PARTY_MAX_SUPPLEMENT_LEN)
  content!: string;
}

export class UpdatePartySupplementDto {
  @IsString()
  @MinLength(1)
  @MaxLength(PARTY_MAX_SUPPLEMENT_LEN)
  content!: string;
}
