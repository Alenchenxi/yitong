import { HttpStatus, Injectable } from '@nestjs/common';
import { PartyState, PostStatus } from '@prisma/client';
import { BizException } from '../../common/exceptions/biz.exception';
import { WxQrcodeService, type WxQrcodeImage } from '../../common/wx/wx-qrcode.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PublicationPolicyService } from '../publication/publication-policy.service';
import { ReferralService } from '../referral/referral.service';
import type { SharePosterQrDto, SharePosterType } from './dto/share-poster.dto';

export interface SharePosterQrcodeVo extends WxQrcodeImage {
  type: SharePosterType;
  page: string;
  scene: string;
}

// scene 白名单编码：p=<postId>（帖子分享单页/普通详情）、y=<partyId>（攒局详情）、r=<邀请码>（邀请注册）。
// 微信 scene 上限 32 字符，id 部分限制为 28 字符以内（cuid 25 字符）。
const SHORT_ID_PATTERN = /^[A-Za-z0-9_-]{1,28}$/;
const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{4,12}$/;
const QR_WIDTH = 430;

// P24-04 分享海报小程序码：白名单场景 + 目标校验，匿名帖/邀请码均不暴露用户真实 uid。
// 小程序码以 base64 返回（与圈子邀请二维码一致），不落 COS / 临时文件，无需清理。
@Injectable()
export class SharePosterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wxQrcode: WxQrcodeService,
    private readonly publicationPolicy: PublicationPolicyService,
    private readonly referral: ReferralService,
  ) {}

  // 帖子：仅公开已审核未删帖可生成（与 P14 分享单页同口径）；scene 仅编码 postId，匿名帖不携带作者 uid
  async getPostQrcode(postId: string): Promise<SharePosterQrcodeVo> {
    const id = (postId ?? '').trim();
    if (!SHORT_ID_PATTERN.test(id)) throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    const post = await this.prisma.post.findFirst({
      where: {
        id,
        deletedAt: null,
        status: PostStatus.APPROVED,
        visibility: 'PUBLIC',
        AND: [this.publicationPolicy.postVisibilityFilter('')],
      },
      select: { id: true },
    });
    if (!post) throw new BizException(20003, '帖子不存在', HttpStatus.NOT_FOUND);
    return this.create('post', 'pages/post-detail/index', `p=${post.id}`);
  }

  // 攒局：已解散不生成分享码（扫描后无法入局）
  async getPartyQrcode(partyId: string): Promise<SharePosterQrcodeVo> {
    const id = (partyId ?? '').trim();
    if (!SHORT_ID_PATTERN.test(id)) throw new BizException(72001, '攒局不存在', HttpStatus.NOT_FOUND);
    const party = await this.prisma.party.findUnique({ where: { id }, select: { id: true, state: true } });
    if (!party) throw new BizException(72001, '攒局不存在', HttpStatus.NOT_FOUND);
    if (party.state === PartyState.DISBANDED) {
      throw new BizException(72003, '该攒局已解散', HttpStatus.BAD_REQUEST);
    }
    return this.create('party', 'pages/party/detail/index', `y=${party.id}`);
  }

  // 邀请注册：只取当前登录用户自己的邀请码（忽略前端传入值，防枚举/伪造他人邀请码），scene 不含 uid
  async getReferralQrcode(uid: string): Promise<SharePosterQrcodeVo> {
    if (!uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
    const { code } = await this.referral.getMyCode(uid);
    if (!REFERRAL_CODE_PATTERN.test(code)) {
      throw new BizException(80001, '邀请码无效', HttpStatus.BAD_REQUEST);
    }
    return this.create('referral', 'pages/referral/index', `r=${code}`);
  }

  async getQrcode(uid: string, dto: SharePosterQrDto): Promise<SharePosterQrcodeVo> {
    if (dto.type === 'post') return this.getPostQrcode(dto.targetId ?? '');
    if (dto.type === 'party') {
      if (!uid) throw new BizException(10001, '未登录', HttpStatus.UNAUTHORIZED);
      return this.getPartyQrcode(dto.targetId ?? '');
    }
    if (dto.type === 'referral') return this.getReferralQrcode(uid);
    // 白名单兜底（DTO 校验已拦截，防内部调用绕过）
    throw new BizException(40000, '不支持的分享海报场景', HttpStatus.BAD_REQUEST);
  }

  private async create(type: SharePosterType, page: string, scene: string): Promise<SharePosterQrcodeVo> {
    const qr = await this.wxQrcode.getUnlimited({ scene, page, width: QR_WIDTH });
    return { type, page, scene, ...qr };
  }
}
