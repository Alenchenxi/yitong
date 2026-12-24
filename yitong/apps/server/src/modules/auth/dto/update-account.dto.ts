import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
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
import {
  HEIGHT_MAX,
  HEIGHT_MIN,
  MAX_HOBBY_TAGS,
  MAX_HOBBY_TAG_LEN,
  MAX_HOMETOWN_LEN,
  MAX_SIGNATURE_LEN,
  MAX_SCHOOL_LEN,
  WEIGHT_MAX,
  WEIGHT_MIN,
} from '../../../common/profile/profile.util';

export class HobbyCategoryDto {
  @IsInt()
  @Min(1)
  @Max(7)
  type!: number;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  tagName?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_HOBBY_TAGS)
  @IsString({ each: true })
  @MaxLength(MAX_HOBBY_TAG_LEN, { each: true })
  value?: string[];
}

export class UpdateAccountDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  nickname?: string;

  @IsOptional()
  @IsString()
  @IsIn(['male', 'female', 'other'], { message: '性别只能为 male / female / other' })
  gender?: string; // male / female / other

  @IsOptional()
  @IsString()
  birthday?: string; // YYYY-MM-DD
  @IsOptional()
  @IsString()
  @Matches(/^$|^1[3-9]\d{9}$/, { message: '手机号格式不正确' })
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^$|^\S+$/, { message: '微信号不能包含空格' })
  wechat?: string;

  // P0-26 头像 URL（编辑页上传 COS/MinIO 后随 PUT /auth/account 落库）
  @IsOptional()
  @IsString()
  @MaxLength(500)
  avatarUrl?: string;

  // P0-26 个人介绍/签名：≤200 字
  @IsOptional()
  @IsString()
  @MaxLength(200)
  introduction?: string;

  // P0-26 相册：COS/MinIO URL 字符串数组，≤9 张
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(9)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  photos?: string[];

  // P0-26 个性标签：≤10 条，每条 ≤20 字
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(20, { each: true })
  tags?: string[];

  // ===== P12 资料卡 / usersetting =====

  // 学校展示名（不做校园认证；为空时回落当前圈子名）
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SCHOOL_LEN)
  school?: string | null;

  // 个性签名：≤140 字（与介绍分开保留）
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SIGNATURE_LEN)
  signature?: string | null;

  // MBTI：16 型之一（空串/null 清空）
  @IsOptional()
  @IsString()
  @Matches(/^$|^[A-Za-z]{4}$/, { message: 'MBTI 格式不正确' })
  mbti?: string | null;

  // 身高 cm / 体重 kg（null 清空）
  @IsOptional()
  @IsInt()
  @Min(HEIGHT_MIN)
  @Max(HEIGHT_MAX)
  height?: number | null;

  @IsOptional()
  @IsInt()
  @Min(WEIGHT_MIN)
  @Max(WEIGHT_MAX)
  weight?: number | null;

  // 家乡（省-市，≤50 字）
  @IsOptional()
  @IsString()
  @MaxLength(MAX_HOMETOWN_LEN)
  hometown?: string | null;

  // 爱好分类标签：[{type 1-7, value:string[]}]
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => HobbyCategoryDto)
  hobbies?: HobbyCategoryDto[];

  // 展示开关（usersetting 页面也可经 PUT /auth/usersetting 修改）
  @IsOptional()
  @IsBoolean()
  showInfo?: boolean;

  @IsOptional()
  @IsBoolean()
  showVipBadge?: boolean;

  @IsOptional()
  @IsBoolean()
  numberIdDisplay?: boolean;
}
