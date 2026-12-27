import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const SHARE_POSTER_TYPES = ['post', 'party', 'referral'] as const;
export type SharePosterType = (typeof SHARE_POSTER_TYPES)[number];

// P24-04 分享海报小程序码请求：白名单场景（帖子 / 攒局 / 邀请注册）
export class SharePosterQrDto {
  @IsIn(SHARE_POSTER_TYPES)
  type!: SharePosterType;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetId?: string;
}
