import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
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
  ERRAND_MAX_BOUNTY,
  ERRAND_MAX_PRIVATE_IMAGES,
  ERRAND_MAX_WEIGHT_KG,
  ERRAND_MIN_BOUNTY,
} from './errand.constants';

const PHONE_RE = /^1\d{10}$/;
const URL_LIKE_RE = /^https?:\/\/.+|^mock:\/\//i;

export class CargoCountDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  count?: number;
}

export class CargoExpressDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => CargoCountDto)
  small?: CargoCountDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => CargoCountDto)
  medium?: CargoCountDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => CargoCountDto)
  large?: CargoCountDto;
}

export class CargoTakeoutDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  count?: number;
}

export class CargoOtherDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  desc?: string;
}

export class CargoDto {
  @IsIn(['express', 'takeout', 'other'])
  type!: 'express' | 'takeout' | 'other';

  @IsOptional()
  @ValidateNested()
  @Type(() => CargoExpressDto)
  express?: CargoExpressDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => CargoTakeoutDto)
  takeout?: CargoTakeoutDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => CargoOtherDto)
  other?: CargoOtherDto;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(ERRAND_MAX_WEIGHT_KG)
  weight?: number;
}

export class DeliveryRequirementDto {
  // 0 不限 / 1 仅男 / 2 仅女
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2)
  gender?: number;

  // 是否需要上楼 0/1
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1)
  upstairs?: number;

  // 是否有电梯 0/1
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1)
  elevator?: number;

  // 楼层文案，如 "2~3楼" / "3楼"
  @IsOptional()
  @IsString()
  @MaxLength(20)
  floors?: string;
}

export class PrivateInfoDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  content?: string;

  @IsOptional()
  @IsArray()
  @MaxLength(ERRAND_MAX_PRIVATE_IMAGES)
  @IsString({ each: true })
  @Matches(URL_LIKE_RE, { each: true, message: '图片地址不合法' })
  @MaxLength(500, { each: true })
  images?: string[];
}

export class QuoteErrandPriceDto {
  @IsOptional()
  @IsIn(['ERRAND', 'HELP'])
  type?: 'ERRAND' | 'HELP';

  @IsOptional()
  @ValidateNested()
  @Type(() => CargoDto)
  cargo?: CargoDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeliveryRequirementDto)
  deliveryRequirement?: DeliveryRequirementDto;

  @IsOptional()
  @IsString()
  startAddressId?: string;

  @IsOptional()
  @IsString()
  endAddressId?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(ERRAND_MAX_BOUNTY)
  bounty?: number;
}

export class QuoteErrandPriceQueryDto {
  @IsOptional()
  @IsIn(['ERRAND', 'HELP'])
  type?: 'ERRAND' | 'HELP';

  @IsOptional()
  @IsIn(['express', 'takeout', 'other'])
  cargoType?: 'express' | 'takeout' | 'other';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(99)
  expressSmall?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(99)
  expressMedium?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(99)
  expressLarge?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(99)
  takeoutCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  otherDesc?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(ERRAND_MAX_WEIGHT_KG)
  weight?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2)
  gender?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1)
  upstairs?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1)
  elevator?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  floors?: string;

  @IsOptional()
  @IsString()
  startAddressId?: string;

  @IsOptional()
  @IsString()
  endAddressId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  startLatitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  startLongitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  endLatitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  endLongitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(ERRAND_MAX_BOUNTY)
  bounty?: number;
}

export class CreateErrandOrderDto {
  @IsIn(['ERRAND', 'HELP'])
  type!: 'ERRAND' | 'HELP';

  @IsOptional()
  @ValidateNested()
  @Type(() => CargoDto)
  cargo?: CargoDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeliveryRequirementDto)
  deliveryRequirement?: DeliveryRequirementDto;

  @IsOptional()
  @IsString()
  startAddressId?: string;

  @IsOptional()
  @IsString()
  endAddressId?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(ERRAND_MAX_BOUNTY)
  bounty?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  remark?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => PrivateInfoDto)
  privateInfo?: PrivateInfoDto;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(72)
  expiredHour?: number;
}

export class CancelErrandOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class SubmitErrandImageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  @Matches(URL_LIKE_RE, { message: '图片地址不合法' })
  image!: string;
}

export class CloseErrandOrderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(URL_LIKE_RE, { message: '图片地址不合法' })
  image?: string;
}

export class ListErrandHallQueryDto {
  @IsOptional()
  @IsIn(['ERRAND', 'HELP'])
  type?: 'ERRAND' | 'HELP';

  @IsOptional()
  @IsString()
  @MaxLength(50)
  keyword?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ListMyErrandQueryDto {
  @IsOptional()
  @IsIn(['author', 'taker'])
  identity?: 'author' | 'taker';

  @IsOptional()
  @IsIn([
    'PENDING_PAY',
    'WAITING_TAKE',
    'WAITING_PICKUP',
    'DELIVERING',
    'WAITING_CONFIRM',
    'COMPLETED',
    'CANCELLED',
    'CLOSE_AUDIT',
  ])
  state?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ApplyErrandRunnerDto {
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  realName!: string;

  @IsString()
  @Matches(PHONE_RE, { message: '手机号格式不正确' })
  phone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  studentNo?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  agreementVersion!: string;
}

export class ToggleErrandRunnerDto {
  @IsBoolean()
  enabled!: boolean;
}

export class CreateErrandAddressDto {
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  username!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2)
  gender?: number;

  @IsString()
  @Matches(PHONE_RE, { message: '手机号格式不正确' })
  phone!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  addressName!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  address!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  detail?: string;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateErrandAddressDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  username?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2)
  gender?: number;

  @IsOptional()
  @IsString()
  @Matches(PHONE_RE, { message: '手机号格式不正确' })
  phone?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  addressName?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  detail?: string;

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class WithdrawErrandDto {
  @IsString()
  @Matches(/^\d+(\.\d{1,2})?$/, { message: '提现金额格式不正确' })
  amount!: string;
}

// ===== 管理端 =====

export class ListAdminErrandOrdersDto {
  @IsOptional()
  @IsIn([
    'PENDING_PAY',
    'WAITING_TAKE',
    'WAITING_PICKUP',
    'DELIVERING',
    'WAITING_CONFIRM',
    'COMPLETED',
    'CANCELLED',
    'CLOSE_AUDIT',
  ])
  state?: string;

  @IsOptional()
  @IsIn(['ERRAND', 'HELP'])
  type?: 'ERRAND' | 'HELP';

  @IsOptional()
  @IsString()
  @MaxLength(50)
  keyword?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class TakedownErrandOrderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  reason!: string;
}

export class ReviewErrandCloseDto {
  @IsBoolean()
  approve!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ListAdminErrandRunnersDto {
  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'DISABLED'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  keyword?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class ReviewErrandRunnerDto {
  @IsIn(['APPROVE', 'REJECT', 'DISABLE', 'ENABLE'])
  action!: 'APPROVE' | 'REJECT' | 'DISABLE' | 'ENABLE';

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ErrandPricingRuleNestedDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  express?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  takeout?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  other?: number;
}

export class ErrandParcelFeeDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  small?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  medium?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  large?: number;
}

export class UpdateErrandPricingDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  initPrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50_000)
  freeDistanceMeters?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50)
  perKmPrice?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => ErrandPricingRuleNestedDto)
  cargoTypeFee?: ErrandPricingRuleNestedDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ErrandParcelFeeDto)
  parcelFee?: ErrandParcelFeeDto;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  takeoutFeePerItem?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  freeWeightKg?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50)
  perKgPrice?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50)
  floorPricePerFloor?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  specialTimeFee?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  specialTimeStart?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  specialTimeEnd?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(0.5)
  platformFeeRate?: number;
}
