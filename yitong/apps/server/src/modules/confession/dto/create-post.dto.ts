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
// P1-11：visibility=PUBLIC/PRIVATE（DRAFT 已下线，仅保留枚举用于历史数据兼容读取/明确拒绝新建）；私密跳过内容审核+限仅作者可见
// P2-06（P24-01 已下线）：publishAt 定时发布字段仅保留用于明确拒绝旧客户端，不再创建定时帖
// P0-30/P3：boardId 版块归属（创建必选；编辑 undefined=保持、传值=切换，null 拒 40021）；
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
// P3 对齐 DuoRelease：type=1 单选 / 2 多选；optionImages 与 options 下标对齐（可选，空串=无图）；有效期 1~30 天（前端换算 expireAt，服务端校验上限）
export class PostVoteDto {
  // 投票主题（可选，≤30 字；不传/null/空白 = 无主题，VO 返回空串）
  @IsOptional()
  @IsString()
  @MaxLength(30)
  title?: string | null;

  // P3 投票类型：1=单选（默认）2=多选
  @IsOptional()
  @IsInt()
  @IsIn([1, 2])
  type?: 1 | 2;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(6)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(20, { each: true })
  options!: string[];

  // P3 选项图（可选；若传则长度须与 options 一致，每项为已上传 URL 或空串）
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  optionImages?: string[];

  // 截止时间（ISO 8601，须为未来时间且不超过 30 天；不传/null=默认 7 天后截止）
  @IsOptional()
  @IsDateString()
  expireAt?: string | null;
}

// P3 投票提交：单选传 optionIndex；多选传 optionIndexes（1~6 个下标）；两者至少传一个（服务端归一校验）
export class CastVoteDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  optionIndex?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(5, { each: true })
  optionIndexes?: number[];
}

// 发帖/编辑共用字段（不含 boardId：创建必选、编辑可省略保持原版块）
export class PostFieldsDto {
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

  // P1-11 可见性：默认 PUBLIC；PRIVATE=私密投稿；DRAFT 已下线（服务端 20003 拒绝，历史数据兼容读取）
  @IsOptional()
  @IsEnum(['PUBLIC', 'PRIVATE', 'DRAFT'] as const)
  visibility?: 'PUBLIC' | 'PRIVATE' | 'DRAFT';

  // P2-06 定时发布时间（已下线：保留字段识别旧客户端并 20003 拒绝）
  @IsOptional()
  @IsDateString()
  publishAt?: string;

  // P3 开放评论：默认 true（开放）；false = 关闭评论（服务端拦截新评论）
  @IsOptional()
  @IsBoolean()
  allowComment?: boolean;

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

export class CreatePostDto extends PostFieldsDto {
  // P0-30/P3 版块归属：必选（DuoRelease 版块/子版块必选）。版块存在/启用/分区启用/子版块规则由服务校验
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  boardId!: string;

  // P11 社团帖子：可选，指定后帖文同时挂到社团主页（须为当前圈子内启用社团）
  @IsOptional()
  @IsString()
  @MaxLength(80)
  societyId?: string;
}

// P1-10 编辑帖子：内容/媒体/投票等与创建同校验；boardId 可省略（undefined=保持原版块，传值=切换并校验；P3 返工：null 不再允许清空，服务层拒 40021）
export class EditPostDto extends PostFieldsDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  boardId?: string | null;
}
