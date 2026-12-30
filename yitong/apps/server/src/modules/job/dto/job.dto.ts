import { IsArray, ArrayMinSize, ArrayMaxSize, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

// P0-17 岗位分类 / 结算方式枚举值（与 schema.prisma JobCategory / Settlement 对齐）
export const JOB_CATEGORY_VALUES = [
  'CATERING',
  'RETAIL',
  'PROMOTION',
  'EXHIBITION',
  'TUTORING',
  'CAMPUS_AGENT',
  'ONLINE',
  'SURVEY',
  'INTERNSHIP',
  'LONG_TERM',
] as const;
export const SETTLEMENT_VALUES = ['DAILY', 'WEEKLY', 'MONTHLY', 'COMPLETION'] as const;
// P0-17 工作日期 / 工作时段白名单（结构化，防任意文本）
export const WORK_DATE_VALUES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日', '可商议'] as const;
export const WORK_PERIOD_VALUES = ['上午', '下午', '晚上', '全天', '可商议'] as const;

export class CreateJobPostDto {
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  description!: string;

  // P0-19 任职要求（可空，与工作内容分开）
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  requirements?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(50)
  salary!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  location!: string;

  // P2-79 去百度地图:工作地点经微信 wx.chooseLocation 地图选点获得,location + 经纬度必填(服务端校验)。
  // 坐标入参为 GCJ-02(微信系),服务端本地公式转 BD-09 后落库;城市由服务端从地址解析,不再由前端传入。
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  locationLng?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  locationLat?: number;

  // P0-17 结构化字段第一批
  @IsIn(JOB_CATEGORY_VALUES)
  category!: (typeof JOB_CATEGORY_VALUES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(20)
  customCategory?: string;

  @IsOptional()
  @IsBoolean()
  isCustomCategory?: boolean;

  @IsIn(SETTLEMENT_VALUES)
  settlement!: (typeof SETTLEMENT_VALUES)[number];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  workDates?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  workPeriods?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  headcount?: number;

  @IsOptional()
  @IsBoolean()
  urgent?: boolean;

  @IsOptional()
  @IsBoolean()
  online?: boolean;

  // P0-21 报名问题（商家设置，报名时必答）
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  questions?: string[];

  @IsIn(['D30', 'D90'])
  duration!: 'D30' | 'D90';

  // 圈子：发岗归属圈子（可选；缺省服务端取 merchant 当前圈子 -> 默认）
  @IsOptional()
  @IsString()
  communityId?: string;

  // P2-75 联系方式快照覆盖：不传落默认商家资料；展示优先级仍是 圈子管理员→圈主→快照
  @IsOptional()
  @IsString()
  @MaxLength(30)
  contactPhone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  contactWechat?: string;
}

// M3-04 编辑岗位：所有字段 optional；duration 不在字段内（创建后不可改）；
// P2-77 category / customCategory / isCustomCategory 传同值放行、传不同值由 service 拒绝（创建后不可改）；
// title 2026-11-27 放开可改（随编辑提交，服务端内容安全审核照走）
export class UpdateJobPostDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  title?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  requirements?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  salary?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  location?: string;

  // P2-79 去百度地图:编辑模式坐标可选(传则必须成对,服务端校验);坐标 GCJ-02,服务端转 BD-09
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  locationLng?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  locationLat?: number;

  @IsOptional()
  @IsIn(JOB_CATEGORY_VALUES)
  category?: (typeof JOB_CATEGORY_VALUES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(20)
  customCategory?: string;

  @IsOptional()
  @IsBoolean()
  isCustomCategory?: boolean;

  @IsOptional()
  @IsIn(SETTLEMENT_VALUES)
  settlement?: (typeof SETTLEMENT_VALUES)[number];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  workDates?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  workPeriods?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  headcount?: number;

  @IsOptional()
  @IsBoolean()
  urgent?: boolean;

  @IsOptional()
  @IsBoolean()
  online?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  questions?: string[];
}

export class JobListQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  /** mine=1 时返回当前商家自己的岗位（含草稿），需商家角色 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1)
  mine?: number;

  /** P0-17 urgent=1 只返回急招岗位（status=PUBLISHED 且 urgent=true） */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1)
  urgent?: number;

  /** P27 按商家查询在招岗位（公开在招口径：PUBLISHED + 未软删 + 未过期 + 可见圈子；返回 total 计数） */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  merchantId?: string;

  /** P0-18 关键词（匹配 title / description，不区分大小写） */
  @IsOptional()
  @IsString()
  keyword?: string;

  /** P0-18 分类 */
  @IsOptional()
  @IsIn([...JOB_CATEGORY_VALUES])
  category?: string;

  /** P0-18 结算方式 */
  @IsOptional()
  @IsIn([...SETTLEMENT_VALUES])
  settlement?: string;

  /** P0-18 工作地点（contains，不区分大小写） */
  @IsOptional()
  @IsString()
  location?: string;

  /** 用户端区域筛选所属城市，与 location 区县条件组合使用 */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  city?: string;

  /** P0-18 薪资下限（按 salaryAmount 过滤） */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  salaryMin?: number;

  /** P0-18 薪资上限（按 salaryAmount 过滤） */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  salaryMax?: number;

  /** P0-18 online=1 只返回可线上岗位 */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1)
  online?: number;

  /** M3-03 商家岗位状态筛选（仅 mine=1 时生效；公开列表总是 PUBLISHED+未过期） */
  @IsOptional()
  @IsIn(['PENDING', 'PUBLISHED', 'TAKEN_DOWN', 'EXPIRED'])
  status?: 'PENDING' | 'PUBLISHED' | 'TAKEN_DOWN' | 'EXPIRED';

  /** 用户端"最近"tab：按距离排序，需配合 userLng/userLat */
  @IsOptional()
  @IsIn(['nearest'])
  sort?: 'nearest';

  // 圈子：按圈子过滤岗位（缺省 = 全量）
  @IsOptional()
  @IsString()
  communityId?: string;

  /** 用户当前经度（sort=nearest 时必传，GCJ-02 坐标） */
  @IsOptional()
  @Type(() => Number)
  @Min(-180)
  @Max(180)
  userLng?: number;

  /** 用户当前纬度（sort=nearest 时必传，GCJ-02 坐标） */
  @IsOptional()
  @Type(() => Number)
  @Min(-90)
  @Max(90)
  userLat?: number;
}

export class JobRecommendQueryDto {
  @IsOptional()
  @IsIn([...SETTLEMENT_VALUES])
  settlement?: (typeof SETTLEMENT_VALUES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  city?: string;
}
// M3-07 单岗位 stats 端点 query：range=day|week|month|all（非法值回退 all，由 service 兜底而非 @IsIn）
export class JobPostStatsQueryDto {
  @IsOptional()
  @IsString()
  range?: string = 'all';
}

export class TransitionDto {
  @IsIn(['accept', 'complete', 'reject'])
  action!: 'accept' | 'complete' | 'reject';
}

// P0-23 批量录用/拒绝
export class BatchTransitionDto {
  @IsArray()
  @IsString({ each: true })
  ids!: string[];

  @IsIn(['accept', 'reject'])
  action!: 'accept' | 'reject';
}

export class CreateReviewDto {
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  content!: string;
}

// P0-19 举报岗位（创建 ModerationRecord，管理员审核队列可见）；P13 统一入参（reason/reasonId/customReason）
export { ReportDto } from '../../../common/dto/report.dto';

// P0-21 报名：可附简历 + 回答问题（answers 与 post.questions 顺序对齐）
export class ApplyDto {
  @IsOptional()
  @IsString()
  resumeId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  answers?: string[];

  // P27 报名页「授权查看手机号」勾选确认（兼容旧客户端：缺省 false）
  @IsOptional()
  @IsBoolean()
  phoneAuth?: boolean;
}

// P0-21 简历 upsert（一人一份）
export class UpsertResumeDto {
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(30)
  phone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  wechat?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  selfIntro?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  skills?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  availabilities?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  experience?: string;
}

// M3-08 曝光上报 DTO：前端 onShow 批量上报当前可见岗位 ID，后端按 (postId, userId, hourBucket) 去重
export class RecordImpressionsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  postIds!: string[];
}

// ===== P2-73 批量导入岗位（全圈直发）=====
// 哑管道口径：坐标四件套与数据质量由调用方负责，服务端只做 token 校验 +
// 基本格式/枚举校验 + 原样落库；固定值（森阳商家/D90 90天/PLATFORM 全圈/直接
// PUBLISHED）与缺省值在 service 补齐。字段名写错会因 forbidNonWhitelisted 整批 400。
export class BatchImportJobPostItem {
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  requirements?: string;

  // 薪资文本需含数字，服务端提取第一段数字作 salaryAmount（薪资范围筛选用）
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  salary!: string;

  // 地点展示文本（必填）；坐标为 GCJ-02（微信系），服务端转 BD-09 后落库
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  location!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  locationLng?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  locationLat?: number;

  // 城市回落值：服务端优先从地址文本解析，解析不出才用它（批量导入调用方可不传）
  @IsOptional()
  @IsString()
  @MaxLength(20)
  locationCity?: string;

  @IsIn(JOB_CATEGORY_VALUES)
  category!: (typeof JOB_CATEGORY_VALUES)[number];

  // 自定义类型名：仅 category=LONG_TERM 可带；按「是否传值」判定自定义，不另设开关
  @IsOptional()
  @IsString()
  @MaxLength(20)
  customCategory?: string;

  @IsIn(SETTLEMENT_VALUES)
  settlement!: (typeof SETTLEMENT_VALUES)[number];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  workDates?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  workPeriods?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999)
  headcount?: number;

  @IsOptional()
  @IsBoolean()
  urgent?: boolean;

  @IsOptional()
  @IsBoolean()
  online?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  questions?: string[];

  // 归属圈子（审核归属用）；不传默认 cm_default，全圈同步下不影响可见范围
  @IsOptional()
  @IsString()
  communityId?: string;

  // 联系方式快照覆盖：不传落默认商家资料；展示优先级仍是 圈子管理员→圈主→快照
  @IsOptional()
  @IsString()
  @MaxLength(30)
  contactPhone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  contactWechat?: string;
}

export class BatchImportJobPostsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => BatchImportJobPostItem)
  posts!: BatchImportJobPostItem[];
}

// P24-10 兼职浏览历史分页入参（当前登录求职者最近浏览岗位，按岗位去重）
export class JobViewsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 20;
}
