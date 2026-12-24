import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { ReportDto } from '../../common/dto/report.dto';
import {
  normalizeReportReasons,
  REPORT_REASONS_KEY,
  resolveReportReasonInput,
} from './report-reasons';

export const ANONYMOUS_CONTENT_ENABLED_KEY = 'content.anonymous_enabled';
export const JOB_MODULE_ENABLED_KEY = 'job.enabled';
export const MERCHANT_REVIEW_ENABLED_KEY = 'merchant.need_review';
export const MP_RELEASE_NOTES_KEY = 'mp.release_notes';
export const MP_RELEASE_NOTES_MAX_LENGTH = 300;
// P5 关键词订阅模板 ID：AppConfig 覆盖项（优先于 env WX_SUBSCRIBE_SEARCH_TEMPLATE_ID，改后免重启即可生效）
export const SEARCH_SUBSCRIBE_TEMPLATE_KEY = 'search.subscribe_template_id';
export const SEARCH_SUBSCRIBE_TEMPLATE_MAX_LENGTH = 128;

export interface AnonymousContentVisibility {
  anonymousContentEnabled: boolean;
}

export interface JobModuleVisibility {
  jobEnabled: boolean;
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

  /** P13 用户端举报原因列表（后台可配置，缺省内置 6 项 + 固定「其他」） */
  async getReportReasons(): Promise<{ reasons: string[] }> {
    const config = await this.prisma.appConfig.findUnique({
      where: { key: REPORT_REASONS_KEY },
      select: { value: true },
    });
    return { reasons: normalizeReportReasons(config?.value) };
  }

  /** P13 解析举报入参为最终 reason 文本（未填返回 undefined，由业务保持原有默认文案） */
  async resolveReportReason(dto: ReportDto | undefined): Promise<string | undefined> {
    if (!dto) return undefined;
    if (!dto.reason?.trim() && !dto.reasonId?.trim() && !dto.customReason?.trim()) return undefined;
    const { reasons } = await this.getReportReasons();
    return resolveReportReasonInput(dto, reasons);
  }
}
