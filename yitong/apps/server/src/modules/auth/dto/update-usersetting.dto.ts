import { IsBoolean, IsOptional } from 'class-validator';

// P12 usersetting 展示开关（对应 duoduo setInfoDisplay / setVipBadgeDisplay / setNumberIdDisplay）
export class UpdateUsersettingDto {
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
