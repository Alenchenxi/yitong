import type {
  AppStatus,
  JobApplyMode,
  JobCategory,
  JobDuration,
  JobPostStatus,
  JobVisibilityScope,
  Settlement,
} from '@prisma/client';

// 岗位 VO（服务端 JobPostVo；前端 services/job.ts 镜像定义）
export interface JobPostVo {
  id: string;
  merchantId: string;
  merchantShopName: string;
  // P27 商家扩展字段（企业信息卡）
  merchantLogoUrl: string | null;
  companyType: string | null;
  companySize: string | null;
  industry: string | null;
  publisherName: string | null;
  publisherAvatarUrl: string | null; // P27 发布者/商家账号头像（能取则取）
  publisherTags: string[]; // P27 发布者个性标签（能取则取）
  title: string;
  description: string;
  requirements: string | null;
  contactPhone: string | null;
  contactWechat: string | null;
  contactInstruction: string | null;
  salary: string;
  salaryAmount: number | null;
  location: string;
  locationLng: number | null;
  locationLat: number | null;
  locationCity: string | null;
  category: JobCategory | null;
  customCategory: string | null;
  settlement: Settlement | null;
  workDates: string[];
  workPeriods: string[];
  headcount: number;
  urgent: boolean;
  featured: boolean;
  online: boolean;
  questions: string[];
  duration: JobDuration;
  expireAt: string | null;
  validityText: string;
  visibilityScope: JobVisibilityScope;
  applyMode: JobApplyMode;
  isExternalSource: boolean;
  platformPublished: boolean;
  status: JobPostStatus;
  takenDownAt: string | null;
  publishedAt: string | null; // P2-74 首次发布时间（null=从未发布过）
  canFreeRepublish: boolean; // P2-74 PENDING+已发布过+原有效期未过 → 可免付费直接重发
  deletedAt: string | null;
  createdAt: string;
  updatedAt?: string; // CR-008 排序用更新时间（商家编辑刷新；岗位列表排序键）
  myApplication?: {
    id: string;
    status: AppStatus;
    conversationId: string | null;
  } | null;
  editedFromStatus?: string;
  needsRepublish?: boolean;
}

// P24-10 兼职浏览历史条目（GET /job-posts/views）：当前登录求职者最近浏览岗位（按岗位去重，最新在前）
// 脱敏：不返回联系方式 / 报名问题 / 简历等任何敏感字段，仅岗位卡展示字段
export interface JobViewHistoryItemVo {
  jobId: string;
  /** 最近一次浏览该岗位的时间（ISO） */
  viewedAt: string;
  title: string;
  salary: string;
  merchantShopName: string;
  location: string;
  category: JobCategory | null;
  customCategory: string | null;
  urgent: boolean;
  online: boolean;
  expireAt: string | null;
  validityText: string;
}

export interface JobViewHistoryResult {
  list: JobViewHistoryItemVo[];
  total: number;
  page: number;
  pageSize: number;
}
