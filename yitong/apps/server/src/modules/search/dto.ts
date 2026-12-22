import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

// 搜索关键词订阅：新增订阅词（trim 与长度口径在 service 内二次校验）
export class CreateSubscriptionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  keyword!: string;
}

// 订阅命中流查询：游标分页（base64url JSON {t, id}，与 searchPosts 同构）
export class SubscriptionTimelineQueryDto {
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