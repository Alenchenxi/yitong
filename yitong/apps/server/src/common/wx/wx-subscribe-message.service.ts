import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { WxAccessTokenService } from './wx-access-token.service';
import { SEARCH_SUBSCRIBE_TEMPLATE_KEY } from '../../modules/app-config/app-config.service';

// ===== P24-08 订阅消息模板 4 组映射（飞书功能清单：认证 / 推送 / 交付 / 通用）=====
// 现有 5 个已接入场景按组整理（env 键名保持不变，兼容已上线配置；未配置时发送侧返回 no_template 降级，不影响站内通知）：
//   认证组（auth）    ：communityAudit   圈子审核结果通知（community_approved / community_rejected）
//   推送组（push）    ：activityRemind   活动即将开始提醒（activity_reminder）
//   交付组（delivery）：jobApply 招工报名通知（job_apply）、jobStatus 报名状态通知（job_accept / job_reject / job_complete）
//   通用组（general） ：searchSubscription 关键词订阅新帖提醒（search_subscription，复用「帖子动态审核通知」模板）
// 微信后台申请模板时按下方 SUBSCRIBE_TEMPLATE_SCENARIOS 的 fields 核对关键词 ID（thing1/thing2/... / timeN 按位置+类型编号）。
export type SubscribeTemplateGroupKey = 'auth' | 'push' | 'delivery' | 'general';

export interface SubscribeTemplateGroupMeta {
  key: SubscribeTemplateGroupKey;
  name: string;
  description: string;
}

export const SUBSCRIBE_TEMPLATE_GROUPS: readonly SubscribeTemplateGroupMeta[] = [
  { key: 'auth', name: '认证', description: '审核 / 认证结果类通知' },
  { key: 'push', name: '推送', description: '用户主动订阅 / 定时触达类提醒' },
  { key: 'delivery', name: '交付', description: '兼职等服务流程状态类通知' },
  { key: 'general', name: '通用', description: '通用订阅提醒（关键词订阅等）' },
];

export type SubscribeTemplateScenarioKey =
  | 'jobApply'
  | 'jobStatus'
  | 'activityRemind'
  | 'searchSubscription'
  | 'communityAudit';

export interface SubscribeTemplateScenarioMeta {
  key: SubscribeTemplateScenarioKey;
  group: SubscribeTemplateGroupKey;
  envKey: string;
  templateName: string;
  fields: string;
  notificationTypes: readonly string[];
}

export const SUBSCRIBE_TEMPLATE_SCENARIOS: Record<SubscribeTemplateScenarioKey, SubscribeTemplateScenarioMeta> = {
  communityAudit: {
    key: 'communityAudit',
    group: 'auth',
    envKey: 'WX_SUBSCRIBE_COMMUNITY_AUDIT_TEMPLATE_ID',
    templateName: '圈子审核结果通知',
    fields: 'thing1=圈子/事项、thing2=审核结果、thing3=说明、time5=审核时间',
    notificationTypes: ['community_approved', 'community_rejected'],
  },
  activityRemind: {
    key: 'activityRemind',
    group: 'push',
    envKey: 'WX_SUBSCRIBE_ACTIVITY_REMIND_TEMPLATE_ID',
    templateName: '活动即将开始提醒',
    fields: 'thing1=活动名称、time5=活动时间、time2=活动开始时间、thing3=活动地址、thing4=温馨提示',
    notificationTypes: ['activity_reminder'],
  },
  jobApply: {
    key: 'jobApply',
    group: 'delivery',
    envKey: 'WX_SUBSCRIBE_JOB_APPLY_TEMPLATE_ID',
    templateName: '招工报名通知',
    fields: 'thing4=工种、thing1=报名项目、time5=时间',
    notificationTypes: ['job_apply'],
  },
  jobStatus: {
    key: 'jobStatus',
    group: 'delivery',
    envKey: 'WX_SUBSCRIBE_JOB_STATUS_TEMPLATE_ID',
    templateName: '报名状态通知',
    fields: 'thing5=工作名称、thing3=报名状态、thing7=温馨提示、time2=报名时间',
    notificationTypes: ['job_accept', 'job_reject', 'job_complete'],
  },
  searchSubscription: {
    key: 'searchSubscription',
    group: 'general',
    envKey: 'WX_SUBSCRIBE_SEARCH_TEMPLATE_ID',
    templateName: '帖子动态审核通知',
    fields: 'thing5=帖子内容、time7=发帖时间、thing3=备注',
    notificationTypes: ['search_subscription'],
  },
};

/** tmplIds 下发/申请顺序（保留既有 4 个在前，communityAudit 追加在后，兼容旧前端对顺序的依赖） */
const SUBSCRIBE_TEMPLATE_ORDER: readonly SubscribeTemplateScenarioKey[] = [
  'jobApply',
  'jobStatus',
  'activityRemind',
  'searchSubscription',
  'communityAudit',
];

export interface SubscribeTemplateConfig {
  jobApply: string | null;
  jobStatus: string | null;
  activityRemind: string | null; // 活动模块：开始前提醒（specs/features/活动模块.md §4.7）
  searchSubscription: string | null; // 关键词订阅命中新帖提醒
  communityAudit: string | null; // P2-26 圈子创建审核结果（通过/拒绝）
  tmplIds: string[];
}

interface SubscribeSendResp {
  errcode?: number;
  errmsg?: string;
}

export interface SubscribeSendOutcome {
  sent: boolean;
  errcode: number | null;
  errmsg: string | null; // mock_skip / no_template / no_openid / http_<status> / 微信原文 errmsg
}

export interface SubscribeNotificationPayload {
  openid: string;
  type: string;
  title: string;
  content: string;
  targetType?: string | null;
  targetId?: string | null;
  createdAt?: Date;
  // 活动提醒模板「活动即将开始提醒」专用：活动名称/活动时间/活动开始时间/活动地址/温馨提示
  activity?: {
    title: string;
    startAt: Date | null;
    endAt: Date | null;
    location: string | null;
    tip: string;
  } | null;
  // 兼职模板专用：岗位名称（用于 thing4 工种 / thing5 工作名称）
  job?: {
    title: string;
  } | null;
  // 关键词订阅模板专用：命中关键词与正文摘要
  search?: {
    keyword: string;
    snippet: string;
  } | null;
}

@Injectable()
export class WxSubscribeMessageService {
  private readonly logger = new Logger(WxSubscribeMessageService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly wxToken: WxAccessTokenService,
    private readonly prisma: PrismaService,
  ) {}

  // P5：关键词订阅模板 ID 配置化 —— AppConfig `search.subscribe_template_id` 优先，
  // 缺省回退 env WX_SUBSCRIBE_SEARCH_TEMPLATE_ID；两者均未配置时 searchSubscription=null（前端降级提示）
  async getEffectiveTemplates(): Promise<SubscribeTemplateConfig> {
    const templates = this.getTemplates();
    const override = await this.resolveSearchTemplateOverride();
    if (!override) return templates;
    return {
      ...templates,
      searchSubscription: override,
      tmplIds: this.buildTmplIds({
        jobApply: templates.jobApply,
        jobStatus: templates.jobStatus,
        activityRemind: templates.activityRemind,
        searchSubscription: override,
        communityAudit: templates.communityAudit,
      }),
    };
  }

  private async resolveSearchTemplateOverride(): Promise<string | null> {
    try {
      const row = await this.prisma.appConfig.findUnique({
        where: { key: SEARCH_SUBSCRIBE_TEMPLATE_KEY },
        select: { value: true },
      });
      if (typeof row?.value === 'string' && row.value.trim()) return row.value.trim();
    } catch {
      // 读配置失败（如未迁移/连接异常）回退 env，不阻断发送流程
    }
    return null;
  }

  /** 按 SUBSCRIBE_TEMPLATE_SCENARIOS 读取 env 模板 ID（键名保持兼容，未配置返回 null） */
  private readTemplateEnv(key: SubscribeTemplateScenarioKey): string | null {
    return this.config.get<string>(SUBSCRIBE_TEMPLATE_SCENARIOS[key].envKey) || null;
  }

  /** 按 SUBSCRIBE_TEMPLATE_ORDER 组装 tmplIds 并过滤空值（含 communityAudit，P24-08） */
  private buildTmplIds(configured: Record<SubscribeTemplateScenarioKey, string | null>): string[] {
    return SUBSCRIBE_TEMPLATE_ORDER.map((key) => configured[key]).filter((id): id is string => !!id);
  }

  getTemplates(): SubscribeTemplateConfig {
    const jobApply = this.readTemplateEnv('jobApply'); // 交付组
    const jobStatus = this.readTemplateEnv('jobStatus'); // 交付组
    const activityRemind = this.readTemplateEnv('activityRemind'); // 推送组
    const searchSubscription = this.readTemplateEnv('searchSubscription'); // 通用组
    const communityAudit = this.readTemplateEnv('communityAudit'); // 认证组
    return {
      jobApply,
      jobStatus,
      activityRemind,
      searchSubscription,
      communityAudit,
      tmplIds: this.buildTmplIds({
        jobApply,
        jobStatus,
        activityRemind,
        searchSubscription,
        communityAudit,
      }),
    };
  }

  /** 真实发送结果外露（活动提醒落 activity_reminders.result 用，2026-11-24 用户口径：发送记录要说真话） */
  async sendForNotification(payload: SubscribeNotificationPayload): Promise<SubscribeSendOutcome> {
    if (this.wxToken.isMock()) {
      this.logger.warn('WX credentials not set; skip subscribe message in dev');
      return { sent: false, errcode: null, errmsg: 'mock_skip' };
    }

    const templateId =
      payload.type === 'search_subscription'
        ? ((await this.resolveSearchTemplateOverride()) ?? this.templateIdFor(payload.type))
        : this.templateIdFor(payload.type);
    if (!templateId) {
      this.logger.warn(`subscribe template not configured for notification type ${payload.type}`);
      return { sent: false, errcode: null, errmsg: 'no_template' };
    }

    const accessToken = await this.wxToken.getAccessToken();
    const url = `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${accessToken}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        touser: payload.openid,
        template_id: templateId,
        page: this.pageFor(payload),
        miniprogram_state: process.env.NODE_ENV === 'production' ? 'formal' : 'developer',
        lang: 'zh_CN',
        data: this.dataFor(payload),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      this.logger.warn(`subscribe message send failed: HTTP ${res.status}`);
      return { sent: false, errcode: null, errmsg: `http_${res.status}` };
    }

    const data = (await res.json()) as SubscribeSendResp;
    if (data.errcode && data.errcode !== 0) {
      this.logger.warn(`subscribe message send failed: ${data.errcode} ${data.errmsg ?? ''}`);
      return { sent: false, errcode: data.errcode, errmsg: data.errmsg ?? null };
    }
    return { sent: true, errcode: 0, errmsg: null };
  }

  private templateIdFor(type: string) {
    const templates = this.getTemplates();
    if (type === 'job_apply') return templates.jobApply;
    if (type === 'job_accept' || type === 'job_complete' || type === 'job_reject') return templates.jobStatus;
    if (type === 'activity_reminder') return templates.activityRemind;
    if (type === 'search_subscription') return templates.searchSubscription;
    if (type === 'community_approved' || type === 'community_rejected') return templates.communityAudit;
    return null;
  }

  private pageFor(payload: SubscribeNotificationPayload) {
    if (payload.type === 'search_subscription') {
      if (payload.targetType === 'post' && payload.targetId) {
        return `pages/post-detail/index?id=${encodeURIComponent(payload.targetId)}`;
      }
      if (payload.targetType === 'anon-post' && payload.targetId) {
        return `pages/treehole/detail/index?id=${encodeURIComponent(payload.targetId)}`;
      }
    }
    if (payload.targetType === 'job_post' && payload.targetId) {
      return `pages/job/detail/index?id=${encodeURIComponent(payload.targetId)}`;
    }
    if (payload.targetType === 'application') {
      return 'pages/job/my-applications/index';
    }
    if (payload.targetType === 'activity' && payload.targetId) {
      return `pages/activity/detail/index?id=${encodeURIComponent(payload.targetId)}`;
    }
    if (payload.targetType === 'community') {
      const tab = payload.type === 'community_rejected' ? 'rejected' : 'joined';
      return `pages/community/mine/index?tab=${tab}`;
    }
    return 'pages/notifications/index';
  }

  private dataFor(payload: SubscribeNotificationPayload): Record<string, { value: string }> {
    const time = formatDate(payload.createdAt ?? new Date());
    if (payload.type === 'job_apply') {
      // 模板「招工报名通知」：thing4=工种、thing1=报名项目、time5=时间
      return {
        thing4: { value: truncate(payload.job?.title ?? payload.title, 20) }, // 工种
        thing1: { value: truncate(payload.content || payload.title, 20) }, // 报名项目
        time5: { value: time }, // 时间
      };
    }
    if (payload.type === 'activity_reminder') {
      // 模板「活动即将开始提醒」：thing1=活动名称、time5=活动时间、time2=活动开始时间、thing3=活动地址、thing4=温馨提示
      const start = formatDate(payload.activity?.startAt ?? payload.createdAt ?? new Date());
      const end = payload.activity?.endAt ? formatDate(payload.activity.endAt).slice(11) : null;
      return {
        thing1: { value: truncate(payload.activity?.title ?? payload.title, 20) }, // 活动名称
        time5: { value: end ? `${start}~${end}` : start }, // 活动时间
        time2: { value: chineseDate(payload.activity?.startAt ?? payload.createdAt ?? new Date()) }, // 活动开始时间
        thing3: { value: truncate(payload.activity?.location || '待定', 20) }, // 活动地址
        thing4: { value: truncate(payload.activity?.tip ?? payload.content, 20) }, // 温馨提示
      };
    }
    if (payload.type === 'search_subscription') {
      // 模板「帖子动态审核通知」：thing5=帖子内容、time7=发帖时间、thing3=备注
      const keyword = payload.search?.keyword?.trim();
      return {
        thing5: { value: truncate(payload.search?.snippet ?? payload.content, 20) }, // 帖子内容
        time7: { value: time }, // 发帖时间
        thing3: { value: truncate(keyword ? `关键词：${keyword}` : '点击查看详情', 20) }, // 备注
      };
    }
    if (payload.type === 'community_approved' || payload.type === 'community_rejected') {
      // 模板「圈子审核结果通知」：thing1=圈子/事项、thing2=审核结果、thing3=说明、time5=审核时间
      return {
        thing1: { value: truncate(payload.title, 20) }, // 圈子/事项
        thing2: { value: payload.type === 'community_approved' ? '已通过' : '未通过' }, // 审核结果
        thing3: { value: truncate(payload.content || payload.title, 20) }, // 说明
        time5: { value: time }, // 审核时间
      };
    }
    // 模板「报名状态通知」：thing5=工作名称、thing3=报名状态、thing7=温馨提示、time2=报名时间
    return {
      thing5: { value: truncate(payload.job?.title ?? payload.title, 20) }, // 工作名称
      thing3: {
        value:
          payload.type === 'job_accept'
            ? '已录用'
            : payload.type === 'job_reject'
              ? '未录用'
              : '已完成',
      }, // 报名状态
      thing7: { value: truncate(payload.content, 20) }, // 温馨提示
      time2: { value: time }, // 报名时间
    };
  }
}

function truncate(value: string, max: number) {
  return value.length > max ? value.slice(0, max) : value;
}

function formatDate(date: Date) {
  const pad = (n: number) => `${n}`.padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// time 类关键词兼容日期型校验（模板卡片示例即「2021年2月2日」格式）
function chineseDate(date: Date) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}
