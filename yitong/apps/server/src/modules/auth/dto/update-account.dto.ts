import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateAccountDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  nickname?: string;

  @IsOptional()
  @IsString()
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
}
