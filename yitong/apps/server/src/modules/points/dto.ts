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

// P7 人品赞赏：可赞帖子 / 评论；预设 20/66/99/233 或自定义正整数金额
// requestId 为客户端幂等键（防重复提交/重复扣加，重试复用同一 requestId）
export class AdmireDto {
  @IsIn(['POST', 'COMMENT'])
  targetType!: 'POST' | 'COMMENT';

  @IsString()
  @MaxLength(64)
  targetId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999999)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  requestId?: string;
}

// P7 赞赏墙查询：targetType=POST|COMMENT + targetId
export class AdmireWallQueryDto {
  @IsIn(['POST', 'COMMENT'])
  targetType!: 'POST' | 'COMMENT';

  @IsString()
  @MaxLength(64)
  targetId!: string;
}
