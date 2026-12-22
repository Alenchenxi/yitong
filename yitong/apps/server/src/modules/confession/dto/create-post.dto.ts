import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PEIZHEN_SERVICES } from '../peizhen';

// 发帖：文字必填（1-2000），图片可选（最多 9 张，传已上传的 COS URL）
// P0-09 增强：标签（最多 5 个，每个 1-12 字）、匿名/实名、视频（URL+封面）
// P1-11：visibility=PUBLIC/PRIVATE/DRAFT；草稿（DRAFT）和私密（PRIVATE）跳过内容审核+限仅作者可见
// P2-06：publishAt 定时发布（未来时间），到点 DRAFT->PUBLIC + 审核
// P0-30：boardId 版块归属（可空；null=不进版块，只进「全部」流；编辑时传 null 清空版块）；
//        peizhenInfo 陪诊版块结构化信息（仅 boardId=陪诊版块时允许携带，全字段可空）
// P0-31：vote 发起投票（可空；2~6 个选项、每项 ≤20 字、截止时间可空默认 7 天；匿名帖不允许带投票）

export class PeizhenInfoDto {
  // 就诊医院（≤50）
  @IsOptional()
  @IsString()
  @MaxLength(50)
  hospital?: string | null;

  // 就诊日期（YYYY-MM-DD；服务端另做真实日历校验）
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '就诊日期须为 YYYY-MM-DD' })
  visitDate?: string | null;

  // 就诊时间（HH:MM；服务端另做时分范围校验）
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: '就诊时间须为 HH:MM' })
  visitTime?: string | null;

  // 科室（≤30）
  @IsOptional()
  @IsString()
  @MaxLength(30)
  department?: string | null;

  // 需要的服务（多选；仅允许固定枚举值）
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PEIZHEN_SERVICES.length)
  @IsIn(PEIZHEN_SERVICES as unknown as string[], { each: true })
  services?: string[] | null;

  // 报酬（≤30，如「面议」「100元/半天」；纯文本描述，不涉及支付）
  @IsOptional()
  @IsString()
  @MaxLength(30)
  reward?: string | null;
}

// P0-31 发起投票：2~6 个选项、每项 ≤20 字；截止时间可空（默认创建时间 + 7 天）
// 匿名帖不允许带投票（防刷票，服务端强校验）；投票创建后不可修改（编辑仅允许给从未有过投票的帖新增）
export class PostVoteDto {
  // 投票主题（可选，≤30 字；不传/null/空白 = 无主题，VO 返回空串）
  @IsOptional()
  @IsString()
  @MaxLength(30)
  title?: string | null;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(6)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(20, { each: true })
  options!: string[];

  // 截止时间（ISO 8601，须为未来时间；不传/null=默认 7 天后截止；显式传 null 表示永久有效不做截止）
  @IsOptional()
  @IsDateString()
  expireAt?: string | null;
}

export class CastVoteDto {
  @IsInt()
  @Min(0)
  @Max(5)
  optionIndex!: number;
}

export class CreatePostDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(9)
  @IsString({ each: true })
  images?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(12, { each: true })
  tags?: string[];

  @IsOptional()
  @IsBoolean()
  isAnonymous?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  videoUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  videoCover?: string;

  // P1-11 可见性：默认 PUBLIC；DRAFT=草稿、PRIVATE=私密投稿
  @IsOptional()
  @IsEnum(['PUBLIC', 'PRIVATE', 'DRAFT'] as const)
  visibility?: 'PUBLIC' | 'PRIVATE' | 'DRAFT';

  // P2-06 定时发布时间（ISO 8601，须为未来时间）；仅与 PUBLIC 配合，到点转公开
  @IsOptional()
  @IsDateString()
  publishAt?: string;

  // P0-30 版块归属：可空；不传/null=不选版块（进「全部」流）。版块存在/启用/分区启用由服务校验
  @IsOptional()
  @IsString()
  boardId?: string | null;

  // P0-30 陪诊结构化信息：仅所选版块为陪诊（bd_qz_peizhen）时允许携带，服务端强校验
  @IsOptional()
  @Type(() => PeizhenInfoDto)
  @ValidateNested()
  peizhenInfo?: PeizhenInfoDto | null;

  // P0-31 发起投票（可空）：仅表白墙实名帖；编辑时只允许给从未有过投票的帖新增，改已有投票抛 400
  @IsOptional()
  @Type(() => PostVoteDto)
  @ValidateNested()
  vote?: PostVoteDto | null;
}
