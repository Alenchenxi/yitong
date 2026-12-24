import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateCommentDto {
  // P6 评论图片：允许纯图片评论（content 可为空串，服务层校验 content/image 至少一项非空）
  @IsString()
  @MaxLength(500)
  content!: string;

  /** P6 评论图片（单张，已上传 URL） */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  image?: string;

  /** P0-10 回复：所属顶级评论 id（不传=顶级评论；传=回复，必须指向同帖顶级评论） */
  @IsOptional()
  @IsString()
  parentId?: string;

  /** P0-10 回复：被回复的具体评论/回复 id（用于"回复@user"展示；不传=回复顶级评论作者） */
  @IsOptional()
  @IsString()
  replyToId?: string;
}

// P6 作者置顶/取消置顶评论
export class SetCommentTopDto {
  @IsBoolean()
  pinned!: boolean;
}
