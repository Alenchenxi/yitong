import { IsString, MaxLength, MinLength } from 'class-validator';

// P0-27 私聊握手/已读回执/开场白：对端标识（树洞场景为 anonId）
export class ChatPeerDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  peerId!: string;
}
