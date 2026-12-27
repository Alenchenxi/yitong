import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RegisterMerchantDto {
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  shopName!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  licenseNo!: string;

  @IsString()
  @Matches(/^1\d{10}$/, { message: '手机号格式不正确' })
  contactPhone!: string;

  // P27 商家扩展资料（可选）
  @IsOptional()
  @IsString()
  @MaxLength(500)
  logo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  companyType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  companySize?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  industry?: string;
}
