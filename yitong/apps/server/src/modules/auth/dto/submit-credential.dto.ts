import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

// P27 学生证件认证提交（图片先经 POST /uploads 上传，再回传 URL）
export class SubmitCredentialDto {
  @IsString()
  @MinLength(2)
  @MaxLength(30)
  realName!: string;

  @IsString()
  @MinLength(4)
  @MaxLength(30)
  studentNo!: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  school?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  imageUrl!: string;
}
