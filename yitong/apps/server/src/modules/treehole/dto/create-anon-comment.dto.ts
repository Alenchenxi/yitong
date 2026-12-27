import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

// 树洞匿名评论创建（P24-10：支持二级回复 / 图片；content 与 images 至少一项非空，服务层校验）
export class CreateAnonCommentDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  content?: string;

  /** P24-10 评论图片（已上传 URL，≤9；复用于已有上传类型） */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(9)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  images?: string[];

  /** P24-10 所属顶层评论 id（不传=顶级评论；传=回复，必须指向同帖未删顶层评论） */
  @IsOptional()
  @IsString()
  parentId?: string;

  /** P24-10 被回复的具体回复 id（仅回复楼主楼中楼时传；不传=回复顶层评论作者） */
  @IsOptional()
  @IsString()
  replyToId?: string;
}
