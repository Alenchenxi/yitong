import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

// 补签：date=YYYY-MM-DD（仅支持补签今天之前、近 30 天内的未签到日期）
export class MakeupCheckinDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '补签日期格式应为 YYYY-MM-DD' })
  date!: string;
}

// 分享任务上报（客户端分享成功回调）：kind=post 帖子分享 / miniprogram 小程序分享
export class ShareTaskDto {
  @IsOptional()
  @IsIn(['post', 'miniprogram'])
  kind?: 'post' | 'miniprogram';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  postId?: string;
}

// 人品明细游标分页
export class PointLedgerQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}
