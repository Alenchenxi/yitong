import { IsOptional, IsString, MaxLength } from 'class-validator';

// P13 举报入参：reasonId=后台配置的内置原因（选「其他」时也可传），customReason=「其他」自定义输入；
// reason 保留旧版自由文本入参兼容既有调用方与 smoke。
export class ReportDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  reasonId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  customReason?: string;
}
