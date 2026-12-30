import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export const ANONYMOUS_CONTENT_ENABLED_KEY = 'content.anonymous_enabled';
export const JOB_MODULE_ENABLED_KEY = 'job.enabled';
export const SOCIAL_MODULE_ENABLED_KEY = 'social.enabled';
export const MERCHANT_REVIEW_ENABLED_KEY = 'merchant.need_review';
export const MP_RELEASE_NOTES_KEY = 'mp.release_notes';
export const MP_RELEASE_NOTES_MAX_LENGTH = 300;

export interface AnonymousContentVisibility {
  anonymousContentEnabled: boolean;
}

export interface JobModuleVisibility {
  jobEnabled: boolean;
}

export interface SocialModuleVisibility {
  socialEnabled: boolean;
}

export interface MpReleaseNotes {
  notes: string;
}

@Injectable()
export class AppConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async getAnonymousContentVisibility(): Promise<AnonymousContentVisibility> {
    const config = await this.prisma.appConfig.findUnique({
      where: { key: ANONYMOUS_CONTENT_ENABLED_KEY },
      select: { value: true },
    });

    return { anonymousContentEnabled: config?.value === true };
  }

  /**
   * 用户端兼职板块开关：与匿名内容开关同策略，缺省关闭（config?.value === true 才视为开启），
   * 旧数据库未执行 seed 时也保持隐藏，由管理端按运营需要开启。
   */
  async getJobModuleVisibility(): Promise<JobModuleVisibility> {
    const config = await this.prisma.appConfig.findUnique({
      where: { key: JOB_MODULE_ENABLED_KEY },
      select: { value: true },
    });

    return { jobEnabled: config?.value === true };
  }

  /**
   * 用户端交友模块开关（随机匹配/私聊/群聊等）：与兼职板块开关同策略，缺省关闭
   * （缺行、非布尔、false 均视为关闭；config?.value === true 才开启），由管理端显式开启。
   */
  async getSocialModuleVisibility(): Promise<SocialModuleVisibility> {
    const config = await this.prisma.appConfig.findUnique({
      where: { key: SOCIAL_MODULE_ENABLED_KEY },
      select: { value: true },
    });

    return { socialEnabled: config?.value === true };
  }

  /**
   * 商家入驻审核开关：只把显式 false 视为关闭。
   * 这样旧数据库尚未执行 seed 时仍保持历史生产行为（需要审核）。
   */
  async isMerchantReviewEnabled(): Promise<boolean> {
    const config = await this.prisma.appConfig.findUnique({
      where: { key: MERCHANT_REVIEW_ENABLED_KEY },
      select: { value: true },
    });
    return config?.value !== false;
  }

  /**
   * P2-79 小程序版本更新说明：发版时由管理端填写，用户端 onUpdateReady 弹窗展示。
   * 缺省空串（用户端弹窗回退通用文案）；非字符串旧值按空串处理。
   */
  async getMpReleaseNotes(): Promise<MpReleaseNotes> {
    const config = await this.prisma.appConfig.findUnique({
      where: { key: MP_RELEASE_NOTES_KEY },
      select: { value: true },
    });
    return { notes: typeof config?.value === 'string' ? config.value : '' };
  }
}
