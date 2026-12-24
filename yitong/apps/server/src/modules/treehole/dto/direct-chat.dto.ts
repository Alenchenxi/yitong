import { IsIn, IsOptional } from 'class-validator';

// P8 作者直聊入口意图：view=只查 ACTIVE 匹配（打开会话/看历史，无握手副作用）；apply=发起私聊申请（默认）
export class DirectChatDto {
  @IsOptional()
  @IsIn(['view', 'apply'])
  intent?: 'view' | 'apply';
}
