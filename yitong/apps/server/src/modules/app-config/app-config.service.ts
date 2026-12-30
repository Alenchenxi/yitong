import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { ReportDto } from '../../common/dto/report.dto';
import {
  normalizeReportReasons,
  REPORT_REASONS_KEY,
  resolveReportReasonInput,
} from './report-reasons';
import { isFestivalThemeKey } from './festival-theme';
import {
  MODERATION_ALLOWED_WORDS_KEY,
  MODERATION_BLOCKED_WORDS_KEY,
  normalizeModerationWords,
  type ModerationWordLists,
} from './moderation-words';

export const ANONYMOUS_CONTENT_ENABLED_KEY = 'content.anonymous_enabled';
export const JOB_MODULE_ENABLED_KEY = 'job.enabled';
export const SOCIAL_MODULE_ENABLED_KEY = 'social.enabled';
export const MERCHANT_REVIEW_ENABLED_KEY = 'merchant.need_review';
export const MP_RELEASE_NOTES_KEY = 'mp.release_notes';
export const MP_RELEASE_NOTES_MAX_LENGTH = 300;
// P5 关键词订阅模板 ID：AppConfig 覆盖项（优先于 env WX_SUBSCRIBE_SEARCH_TEMPLATE_ID，改后免重启即可生效）
export const SEARCH_SUBSCRIBE_TEMPLATE_KEY = 'search.subscribe_template_id';
export const SEARCH_SUBSCRIBE_TEMPLATE_MAX_LENGTH = 128;
// 节日主题远程配置：开关（缺省开启，仅显式 false 关闭）+ 强制指定节日 key（缺省空串=跟随日期）
export const FESTIVAL_THEME_ENABLED_KEY = 'theme.festival_enabled';
export const FESTIVAL_THEME_FORCED_KEY = 'theme.festival_forced_key';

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

export interface FestivalThemeConfig {
  festivalThemeEnabled: boolean;
  forcedFestivalKey: string;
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
   * 用户端交友模块开关：与兼职/匿名开关同策略，缺省关闭（config?.value === true 才视为开启）。
   * 控制秋波、漂流瓶、私聊、群聊等交友入口，不影响表白墙。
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

  /**
   * 节日主题远程配置：读取宽松（缺省 enabled=true / forced=''，脏值回落默认）。
   * enabled 只把显式 false 视为关闭；forced 非白名单字符串按空串（跟随日期）处理。
   */
  async getFestivalThemeConfig(): Promise<FestivalThemeConfig> {
    const rows = await this.prisma.appConfig.findMany({
      where: { key: { in: [FESTIVAL_THEME_ENABLED_KEY, FESTIVAL_THEME_FORCED_KEY] } },
      select: { key: true, value: true },
    });
    let enabledValue: unknown;
    let forcedValue: unknown;
    for (const row of rows) {
      if (row.key === FESTIVAL_THEME_ENABLED_KEY) enabledValue = row.value;
      else if (row.key === FESTIVAL_THEME_FORCED_KEY) forcedValue = row.value;
    }
    const forcedRaw = typeof forcedValue === 'string' ? forcedValue.trim() : '';
    return {
      festivalThemeEnabled: enabledValue !== false,
      forcedFestivalKey: isFestivalThemeKey(forcedRaw) ? forcedRaw : '',
    };
  }

  /** P13 用户端举报原因列表（后台可配置，缺省内置 6 项 + 固定「其他」） */
  async getReportReasons(): Promise<{ reasons: string[] }> {
    const config = await this.prisma.appConfig.findUnique({
      where: { key: REPORT_REASONS_KEY },
      select: { value: true },
    });
    return { reasons: normalizeReportReasons(config?.value) };
  }

  /**
   * P21-05 内容安全本地词库：屏蔽词 + 白名单词（缺省均为空数组，脏值宽松归一化）。
   * 仅内部服务读取，不对外暴露词库内容。
   */
  async getModerationWordLists(): Promise<ModerationWordLists> {
    const rows = await this.prisma.appConfig.findMany({
      where: { key: { in: [MODERATION_BLOCKED_WORDS_KEY, MODERATION_ALLOWED_WORDS_KEY] } },
      select: { key: true, value: true },
    });
    let blockedValue: unknown;
    let allowedValue: unknown;
    for (const row of rows) {
      if (row.key === MODERATION_BLOCKED_WORDS_KEY) blockedValue = row.value;
      else if (row.key === MODERATION_ALLOWED_WORDS_KEY) allowedValue = row.value;
    }
    return {
      blockedWords: normalizeModerationWords(blockedValue),
      allowedWords: normalizeModerationWords(allowedValue),
    };
  }

  /** P13 解析举报入参为最终 reason 文本（未填返回 undefined，由业务保持原有默认文案） */
  async resolveReportReason(dto: ReportDto | undefined): Promise<string | undefined> {
    if (!dto) return undefined;
    if (!dto.reason?.trim() && !dto.reasonId?.trim() && !dto.customReason?.trim()) return undefined;
    const { reasons } = await this.getReportReasons();
    return resolveReportReasonInput(dto, reasons);
  }
}
