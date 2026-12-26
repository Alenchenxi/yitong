import { IsBoolean } from 'class-validator';

// P21-04 热搜词商业标记（管理端配置 business 圆点）
export class UpdateHotSearchBusinessDto {
  @IsBoolean()
  isBusiness!: boolean;
}
