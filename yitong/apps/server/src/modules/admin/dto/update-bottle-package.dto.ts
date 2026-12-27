import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

// P28 管理端编辑漂流瓶充值套餐：价格必填（>0，0.01 元步进），其余字段可选；金额以服务端表为准，不信前端
export class UpdateBottlePackageDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  price!: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  beans?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  tempBeans?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  flyCards?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  vipDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  bonusBeans?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;
}
