import { IsIn, IsOptional } from 'class-validator';

// P8 私聊设置：接受私聊方式（0=需要通过申请，-1=拒绝所有申请）
export class SetChatSettingDto {
  @IsOptional()
  @IsIn([0, -1])
  mode?: 0 | -1;
}
