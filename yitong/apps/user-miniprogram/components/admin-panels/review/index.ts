// 审核 panel（迁移自 pages/admin/review/index，Page -> Component）
// 5 sub-tab：商家入驻 / 表白墙帖 / 树洞帖 / 评论 / 举报处理
import type { AppInstance } from '../../../app';
import {
  getQueue,
  getModerationContexts,
  approveMerchant,
  rejectMerchant,
  batchMerchants,
  takedownPost,
  takedownAnonPost,
  pinPost,
  featurePost,
  listPostsAdmin,
  listAnonPostsAdmin,
  listCommentsAdmin,
  pinComment,
  listReports,
  resolveReport,
  getReportDetail,
  getReportReasonsAdmin,
  updateReportReasonsAdmin,
  listJobPostsAdmin,
  takedownJobPost,
  restorePost,
  restoreAnonPost,
  restoreJobPost,
  getAdminPostDetail,
  getAdminAnonPostDetail,
  getAdminJobPostDetail,
  getAdminCommentDetail,
  getAdminMerchantDetail,
  listMediaChecksAdmin,
  resolveMediaCheckAdmin,
  listCredentialsAdmin,
  approveCredentialAdmin,
  rejectCredentialAdmin,
  type AdminCredentialStatus,
  type AdminCredentialVo,
  type AdminQueueVo,
  type AdminPostVo,
  type AdminAnonPostVo,
  type AdminCommentVo,
  type AdminReportVo,
  type AdminReportDetailVo,
  type AdminJobPostVo,
  type AdminModerationScope,
  type AdminJobSource,
  type ModerationContextsVo,
  type AdminPostDetailVo,
  type AdminAnonPostDetailVo,
  type AdminJobPostDetailVo,
  type AdminCommentDetailVo,
  type AdminMerchantDetailVo,
  type AdminMediaCheckTaskVo,
  type AdminMediaCheckStatus,
  type AdminMediaCheckBizType,
} from '../../../services/admin';
import {
  JOB_CATEGORY_LABELS,
  SETTLEMENT_LABELS,
  type JobCategory,
  type Settlement,
} from '../../../services/job';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

// root-portal 脱离页面主题根节点，弹层需自行挂主题类才能拿到当前主题变量
const themeUnsubscribers = new WeakMap<object, () => void>();

type Sub = 'merchant' | 'posts' | 'anon' | 'comments' | 'reports' | 'jobs' | 'media';
type ReviewSub = Sub | 'credentials';
const SUBS: ReviewSub[] = ['merchant', 'posts', 'anon', 'comments', 'reports', 'jobs', 'media', 'credentials'];
// P2-95 举报目标类型中文映射（详情弹层展示用；P27 补 notification）
const REPORT_TYPE_TEXT: Record<string, string> = {
  post: '表白墙帖',
  'anon-post': '秘密校园帖',
  'anon-group': '秘密校园群聊',
  job_post: '兼职岗位',
  merchant: '商家',
  application: '兼职报名',
  user: '用户',
  'anon-chat': '匿名私聊',
  notification: '站内通知',
};
// P13 返工：仅这些举报目标支持「成立 + 输入下架」联动下架；user/anon-chat 等仅记录处理结论
const REPORT_TAKEDOWN_TARGET_TYPES = ['post', 'comment', 'anon-post', 'job_post', 'notification'];
type AdminReportRow = AdminReportVo & { targetTypeText: string };
const SUB_LABELS: Record<ReviewSub, string> = {
  merchant: '商家入驻',
  posts: '表白墙帖',
  anon: '秘密校园帖',
  comments: '评论',
  reports: '举报处理',
  jobs: '岗位',
  media: '图片审核',
  credentials: '认证审核',
};

// P25 mediaCheckAsync 任务状态筛选（与后端 MEDIA_CHECK_STATUSES 同构）
const MEDIA_STATUS_OPTIONS: Array<{ value: '' | AdminMediaCheckStatus; label: string }> = [
  { value: '', label: '全部' },
  { value: 'PENDING', label: '待审核' },
  { value: 'APPROVED', label: '已通过' },
  { value: 'RISKY', label: '已驳回' },
  { value: 'FAILED', label: '失败' },
  { value: 'EXPIRED', label: '超时' },
];
const MEDIA_BIZ_OPTIONS: Array<{ value: '' | AdminMediaCheckBizType; label: string }> = [
  { value: '', label: '全部业务' },
  { value: 'post', label: '表白墙帖' },
  { value: 'anon_post', label: '秘密校园帖' },
  { value: 'post_edit', label: '表白墙编辑' },
  { value: 'anon_post_edit', label: '秘密校园编辑' },
  { value: 'post_comment', label: '表白墙评论' },
  { value: 'anon_comment', label: '秘密校园评论' },
  { value: 'party', label: '攒局' },
  { value: 'party_comment', label: '攒局评论' },
  { value: 'activity', label: '活动' },
  { value: 'activity_enrollment', label: '活动报名' },
  { value: 'community', label: '圈子' },
  { value: 'errand_order', label: '跑腿订单' },
  { value: 'chat_message', label: '聊天消息' },
  { value: 'user_profile', label: '用户资料' },
  { value: 'drift_bottle', label: '漂流瓶' },
];

// 审核内容只读详情弹层（表白墙 / 树洞 / 岗位 / 评论 / 商家）
type ContentDetailKind = 'post' | 'anon' | 'job' | 'comment' | 'merchant';
const CONTENT_DETAIL_KINDS: ContentDetailKind[] = ['post', 'anon', 'job', 'comment', 'merchant'];
interface ContentDetailRow {
  label: string;
  value: string;
}
interface ContentDetailView {
  kind: ContentDetailKind;
  typeText: string;
  statusClass: string;
  statusText: string;
  badgeClass: string;
  badgeText: string;
  title: string;
  showContent: boolean;
  content: string;
  images: string[];
  videoUrl: string;
  videoPoster: string;
  tags: string[];
  rows: ContentDetailRow[];
}
const VISIBILITY_TEXT: Record<string, string> = {
  PUBLIC: '公开',
  PRIVATE: '仅自己可见',
  DRAFT: '草稿',
};
const SCOPE_TEXT: Record<string, string> = {
  PLATFORM: '平台发布',
  COMMUNITY: '普通发布',
};
const DURATION_TEXT: Record<string, string> = { D30: '30 天', D90: '90 天' };
const APPLY_MODE_TEXT: Record<string, string> = { IN_APP: '站内报名', CONTACT_ONLY: '电话联系' };
const PIN_SOURCE_TEXT: Record<string, string> = { manual: '手动置顶', hot: '热评置顶' };
const POST_STATUS_INFO: Record<string, { text: string; cls: string }> = {
  PENDING: { text: '待处理', cls: 'adm-status--pending' },
  APPROVED: { text: '已通过', cls: 'adm-status--approved' },
  REJECTED: { text: '已拒绝', cls: 'adm-status--rejected' },
};
const JOB_STATUS_INFO: Record<string, { text: string; cls: string }> = {
  PENDING: { text: '待支付', cls: 'adm-status--pending' },
  PUBLISHED: { text: '已发布', cls: 'adm-status--published' },
  TAKEN_DOWN: { text: '已下架', cls: 'adm-status--rejected' },
  EXPIRED: { text: '已过期', cls: 'adm-status--rejected' },
};
const MERCHANT_STATUS_INFO: Record<string, { text: string; cls: string }> = {
  PENDING: { text: '待审核', cls: 'adm-status--pending' },
  APPROVED: { text: '已通过', cls: 'adm-status--approved' },
  REJECTED: { text: '已拒绝', cls: 'adm-status--rejected' },
};

// P22 W2 闲置交易状态（仅审核详情展示，不影响审核流）
const TRADE_STATUS_TEXT: Record<string, string> = {
  ON_SALE: '在售',
  SOLD: '已售出',
};

function detailStatusInfo(map: Record<string, { text: string; cls: string }>, status: string) {
  return map[status] ?? { text: status || '', cls: 'adm-status--neutral' };
}

function pad2(n: number) {
  return n < 10 ? `0${n}` : String(n);
}

// 与 utils/format.wxs 的 dateTime 同格式；仅用于日期字段，避免把普通文本误当日期格式化
function formatDetailTime(value: string | null | undefined) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function appendDetailRow(rows: ContentDetailRow[], label: string, value: string | null | undefined) {
  if (value === null || value === undefined) return;
  const text = String(value).trim();
  if (!text) return;
  rows.push({ label, value: text });
}

function formatContactPair(phone: string | null | undefined, wechat: string | null | undefined) {
  const parts: string[] = [];
  if (phone) parts.push(`手机：${phone}`);
  if (wechat) parts.push(`微信：${wechat}`);
  return parts.join('；');
}

function buildPostDetailView(d: AdminPostDetailVo): ContentDetailView {
  const rows: ContentDetailRow[] = [];
  appendDetailRow(rows, '用户名', d.authorNickname || '未填写');
  if (d.isAnonymous) appendDetailRow(rows, '匿名名称', d.anonName || '匿名用户');
  appendDetailRow(rows, '圈子', d.circleName);
  appendDetailRow(rows, '版块', d.boardName);
  appendDetailRow(rows, '发布范围', SCOPE_TEXT[d.publisherScope] ?? d.publisherScope);
  appendDetailRow(rows, '可见性', VISIBILITY_TEXT[d.visibility] ?? d.visibility);
  appendDetailRow(rows, '置顶', d.pinned ? '是' : '否');
  appendDetailRow(rows, '加精', d.featured ? '是' : '否');
  appendDetailRow(rows, '开放评论', d.allowComment ? '是' : '否');
  appendDetailRow(rows, '点赞数', String(d.likeCount));
  if (d.peizhenInfo !== null && d.peizhenInfo !== undefined) {
    appendDetailRow(rows, '陪诊信息', JSON.stringify(d.peizhenInfo));
  }
  if (d.tradeStatus) {
    appendDetailRow(rows, '交易状态', TRADE_STATUS_TEXT[d.tradeStatus] ?? d.tradeStatus);
  }
  appendDetailRow(rows, '发布时间', formatDetailTime(d.createdAt));
  appendDetailRow(rows, '编辑时间', formatDetailTime(d.editedAt));
  appendDetailRow(rows, '帖子 ID', d.id);
  const isPlatform = d.publisherScope === 'PLATFORM';
  const status = detailStatusInfo(POST_STATUS_INFO, d.status);
  return {
    kind: 'post',
    typeText: '表白墙帖',
    statusClass: status.cls,
    statusText: status.text,
    badgeClass: isPlatform ? 'adm-platform-badge' : 'adm-merchant-badge',
    badgeText: SCOPE_TEXT[d.publisherScope] ?? d.publisherScope,
    title: '',
    showContent: true,
    content: d.content,
    images: d.images ?? [],
    videoUrl: d.videoUrl ?? '',
    videoPoster: d.videoCover ?? '',
    tags: d.tags ?? [],
    rows,
  };
}

function buildAnonDetailView(d: AdminAnonPostDetailVo): ContentDetailView {
  const rows: ContentDetailRow[] = [];
  appendDetailRow(rows, '匿名 ID', d.anonId);
  appendDetailRow(rows, '心情', d.mood);
  appendDetailRow(rows, '发布地', [d.locationCity, d.locationDistrict].filter(Boolean).join(' · '));
  appendDetailRow(rows, '发布范围', SCOPE_TEXT[d.publisherScope] ?? d.publisherScope);
  appendDetailRow(rows, '可见性', VISIBILITY_TEXT[d.visibility] ?? d.visibility);
  appendDetailRow(rows, '点赞数', String(d.likeCount));
  appendDetailRow(rows, '发布时间', formatDetailTime(d.createdAt));
  appendDetailRow(rows, '编辑时间', formatDetailTime(d.editedAt));
  appendDetailRow(rows, '帖子 ID', d.id);
  const isPlatform = d.publisherScope === 'PLATFORM';
  const status = detailStatusInfo(POST_STATUS_INFO, d.status);
  return {
    kind: 'anon',
    typeText: '秘密校园帖',
    statusClass: status.cls,
    statusText: status.text,
    badgeClass: isPlatform ? 'adm-platform-badge' : 'adm-merchant-badge',
    badgeText: SCOPE_TEXT[d.publisherScope] ?? d.publisherScope,
    title: '',
    showContent: true,
    content: d.content,
    images: d.images ?? [],
    videoUrl: d.videoUrl ?? '',
    videoPoster: d.videoCover ?? '',
    tags: [],
    rows,
  };
}

function buildJobDetailView(d: AdminJobPostDetailVo): ContentDetailView {
  const rows: ContentDetailRow[] = [];
  const categoryText = d.customCategory?.trim()
    || (d.category ? (JOB_CATEGORY_LABELS[d.category as JobCategory] ?? d.category) : '');
  const settlementText = d.settlement
    ? (SETTLEMENT_LABELS[d.settlement as Settlement] ?? d.settlement)
    : '';
  appendDetailRow(rows, '发布者', d.publisherName);
  appendDetailRow(rows, '商家', d.merchantShopName);
  appendDetailRow(rows, '来源', d.source === 'TUTOR' ? '家教' : '兼职');
  appendDetailRow(rows, '发布范围', SCOPE_TEXT[d.publisherScope] ?? d.publisherScope);
  if (d.source === 'TUTOR') {
    appendDetailRow(rows, '发布来源', formatContactPair(d.contactPhone, d.contactWechat) || '未填写');
    appendDetailRow(
      rows,
      '用户端展示（圈主）',
      formatContactPair(d.userContactPhone, d.userContactWechat) || '圈主未填写',
    );
  } else {
    appendDetailRow(rows, '联系电话', d.contactPhone || '未填写');
    appendDetailRow(rows, '联系微信', d.contactWechat || '未填写');
  }
  appendDetailRow(rows, '薪资', d.salary);
  appendDetailRow(rows, '工作地点', d.location);
  appendDetailRow(rows, '城市', d.locationCity);
  appendDetailRow(rows, '分类', categoryText);
  appendDetailRow(rows, '结算方式', settlementText);
  appendDetailRow(rows, '工作日期', (d.workDates ?? []).join('、'));
  appendDetailRow(rows, '工作时段', (d.workPeriods ?? []).join('、'));
  appendDetailRow(rows, '招聘人数', String(d.headcount));
  appendDetailRow(rows, '急招', d.urgent ? '是' : '否');
  appendDetailRow(rows, '精品', d.featured ? '是' : '否');
  appendDetailRow(rows, '可线上', d.online ? '是' : '否');
  appendDetailRow(rows, '报名方式', APPLY_MODE_TEXT[d.applyMode] ?? d.applyMode);
  appendDetailRow(rows, '报名问题', (d.questions ?? []).join('；'));
  appendDetailRow(rows, '发布时长', DURATION_TEXT[d.duration] ?? d.duration);
  appendDetailRow(rows, '任职要求', d.requirements);
  appendDetailRow(rows, '发布时间', formatDetailTime(d.publishedAt));
  appendDetailRow(rows, '到期时间', formatDetailTime(d.expireAt));
  appendDetailRow(rows, '下架时间', formatDetailTime(d.takenDownAt));
  appendDetailRow(rows, '创建时间', formatDetailTime(d.createdAt));
  appendDetailRow(rows, '岗位 ID', d.id);
  let badgeClass = 'adm-merchant-badge';
  let badgeText = '兼职';
  if (d.source === 'TUTOR') {
    badgeClass = 'adm-tutor-badge';
    badgeText = '家教同步';
  } else if (d.publisherScope === 'PLATFORM') {
    badgeClass = 'adm-platform-badge';
    badgeText = '平台发布';
  }
  const status = detailStatusInfo(JOB_STATUS_INFO, d.status);
  return {
    kind: 'job',
    typeText: '岗位',
    statusClass: status.cls,
    statusText: status.text,
    badgeClass,
    badgeText,
    title: d.title,
    showContent: true,
    content: d.description,
    images: [],
    videoUrl: '',
    videoPoster: '',
    tags: [],
    rows,
  };
}

function buildCommentDetailView(d: AdminCommentDetailVo): ContentDetailView {
  const rows: ContentDetailRow[] = [];
  appendDetailRow(rows, '所属帖子', d.postTitle || '（帖子内容为空）');
  appendDetailRow(rows, '帖子状态', POST_STATUS_INFO[d.postStatus]?.text ?? d.postStatus);
  appendDetailRow(rows, '作者', d.authorNickname || '未填写');
  appendDetailRow(rows, '回复对象', d.replyToNickname || '无');
  appendDetailRow(rows, '点赞数', String(d.likeCount));
  appendDetailRow(rows, '置顶', d.pinned ? '是' : '否');
  appendDetailRow(rows, '置顶来源', d.pinSource ? (PIN_SOURCE_TEXT[d.pinSource] ?? d.pinSource) : '');
  appendDetailRow(rows, '评论时间', formatDetailTime(d.createdAt));
  appendDetailRow(rows, '评论 ID', d.id);
  const deleted = !!d.deletedAt;
  return {
    kind: 'comment',
    typeText: '评论',
    statusClass: deleted ? 'adm-status--rejected' : d.pinned ? 'adm-status--approved' : 'adm-status--neutral',
    statusText: deleted ? '已删除' : d.pinned ? '已置顶' : '正常',
    badgeClass: '',
    badgeText: '',
    title: '',
    showContent: true,
    content: d.content,
    images: d.image ? [d.image] : [],
    videoUrl: '',
    videoPoster: '',
    tags: [],
    rows,
  };
}

function buildMerchantDetailView(d: AdminMerchantDetailVo): ContentDetailView {
  const rows: ContentDetailRow[] = [];
  appendDetailRow(rows, '店名', d.shopName || '未填写');
  appendDetailRow(rows, '营业执照号', d.licenseNo || '未填写');
  appendDetailRow(rows, '联系电话', d.contactPhone || '未填写');
  appendDetailRow(rows, '联系微信', d.contactWechat || '未填写');
  appendDetailRow(rows, '申请人', d.userNickname || '未填写');
  appendDetailRow(rows, '申请时间', formatDetailTime(d.createdAt));
  appendDetailRow(rows, '商家 ID', d.id);
  const status = detailStatusInfo(MERCHANT_STATUS_INFO, d.status);
  return {
    kind: 'merchant',
    typeText: '商家',
    statusClass: status.cls,
    statusText: status.text,
    badgeClass: '',
    badgeText: '',
    title: '',
    showContent: false,
    content: '',
    images: [],
    videoUrl: '',
    videoPoster: '',
    tags: [],
    rows,
  };
}

Component({
  options: { addGlobalClass: true },

  lifetimes: {
    attached() {
      if (!themeUnsubscribers.has(this)) {
        themeUnsubscribers.set(this, bindThemePage(this));
      }
    },
    detached() {
      themeUnsubscribers.get(this)?.();
      themeUnsubscribers.delete(this);
      this.triggerEvent('lockscroll', { locked: false });
    },
  },

  properties: {
    params: {
      type: Object,
      value: {},
      observer(n) {
        this.onParams((n || {}) as Record<string, unknown>);
      },
    },
  },

  data: {
    ...themePageInitData(),
    sub: 'merchant' as ReviewSub,
    allowedSubs: [] as ReviewSub[],
    subLabels: SUB_LABELS,
    moderationScopes: [] as ModerationContextsVo['scopes'],
    moderationCommunities: [] as ModerationContextsVo['communities'],
    moderationCommunityOptions: [] as Array<{ id: string; name: string }>,
    moderationScope: 'COMMUNITY' as AdminModerationScope,
    moderationCommunityId: '',
    moderationCommunityIndex: 0,
    isPlatformAdmin: false,
    // 商家入驻
    queue: null as AdminQueueVo | null,
    merchantStatus: 'PENDING' as 'all' | 'PENDING' | 'APPROVED' | 'REJECTED',
    filteredMerchants: [] as AdminQueueVo['merchants'],
    // 表白墙帖
    posts: [] as AdminPostVo[],
    postPage: 0,
    postHasMore: false,
    postKeyword: '',
    postStatus: '',
    // 树洞帖
    anonPosts: [] as AdminAnonPostVo[],
    anonPostPage: 0,
    anonPostHasMore: false,
    // 评论
    comments: [] as AdminCommentVo[],
    commentPage: 0,
    commentHasMore: false,
    commentPostId: '',
    commentKeyword: '',
    commentAuthorId: '',
    commentAuthorNickname: '',
    commentPostTitleKw: '',
    // 举报
    reports: [] as AdminReportRow[],
    reportStatus: 'PENDING',
    reportPage: 0,
    reportHasMore: false,
    reportDetail: null as (AdminReportDetailVo & { typeText: string }) | null,
    // 审核内容只读详情弹层（表白墙 / 树洞 / 岗位）
    contentDetail: null as ContentDetailView | null,
    contentDetailLoading: false,
    contentDetailRequestVersion: 0,
    // P13 举报原因配置
    reportReasons: [] as string[],
    newReportReason: '',
    savingReportReason: false,
    // 岗位（R4）
    jobs: [] as AdminJobPostVo[],
    jobPage: 0,
    jobHasMore: false,
    jobSource: '' as '' | AdminJobSource,
    jobSourceOptions: [
      { value: '', label: '全部' },
      { value: 'TUTOR', label: '家教' },
      { value: 'LOCAL', label: '兼职' },
    ] as Array<{ value: '' | AdminJobSource; label: string }>,
    jobScopeOptions: [] as Array<{ scope: AdminModerationScope; label: string }>,
    // P25 图片审核任务（mediaCheckAsync）
    mediaChecks: [] as AdminMediaCheckTaskVo[],
    mediaPage: 0,
    mediaHasMore: false,
    mediaStatus: '' as '' | AdminMediaCheckStatus,
    mediaBizType: '' as '' | AdminMediaCheckBizType,
    mediaStatusOptions: MEDIA_STATUS_OPTIONS,
    mediaBizOptions: MEDIA_BIZ_OPTIONS,
    mediaDetail: null as AdminMediaCheckTaskVo | null,
    mediaBusy: false,
    // P27 学生证件认证审核
    credentials: [] as AdminCredentialVo[],
    credentialStatus: '' as '' | AdminCredentialStatus,
    credentialPage: 0,
    credentialHasMore: false,
    credentialDetail: null as AdminCredentialVo | null,
    credentialBusy: false,
    loading: false,
    loadingMore: false,
    requestVersion: 0,
  },

  methods: {
    beginRequest() {
      const requestVersion = this.data.requestVersion + 1;
      this.setData({ requestVersion, loading: false, loadingMore: false });
      return requestVersion;
    },

    isCurrentRequest(requestVersion: number) {
      return requestVersion === this.data.requestVersion;
    },
    // shell 注入 params（带 _ts nonce 保证同值重触发）；可接 sub 预选子 tab
    onParams(params: Record<string, unknown>) {
      const sub = params.sub as ReviewSub | undefined;
      if (!sub || !SUBS.includes(sub)) return;
      // P31：认证审核仅平台管理员可用，非平台忽略预选 sub
      if (sub === 'credentials') {
        const access = getApp<AppInstance>().globalData.adminAccess;
        if (!access || !access.isPlatform) return;
      }
      this.setData({ sub, ...this.closedContentDetailPatch(), reportDetail: null });
    },

    // 等价原 onShow：requireAuth + 加载当前 sub-tab
    onPanelShow() {
      const app = getApp<AppInstance>();
      if (!app.requireAuth()) return;
      const access = app.globalData.adminAccess;
      if (!access) return;
      const can = (permission: string) =>
        access.isPlatform || access.permissions.includes(permission);
      const allowedSubs = SUBS.filter((sub) => {
        if (sub === 'merchant') return can('merchant.review');
        if (sub === 'reports') return can('report.manage');
        // P31：认证审核子 tab 仅平台管理员可见（非平台不显示且不请求）
        if (sub === 'credentials') return access.isPlatform === true;
        return can('content.moderate');
      });
      const sub = allowedSubs.includes(this.data.sub) ? this.data.sub : allowedSubs[0];
      if (!sub) return;
      if (this.data.contentDetail || this.data.reportDetail || this.data.mediaDetail) this.triggerEvent('lockscroll', { locked: false });
      this.setData({
        allowedSubs,
        sub,
        isPlatformAdmin: access.isPlatform,
        ...this.closedContentDetailPatch(),
        reportDetail: null,
      });
      if (can('content.moderate') || can('report.manage')) {
        void this.ensureModerationContexts().then(() => this.load());
      } else {
        void this.load();
      }
    },

    async ensureModerationContexts() {
      if (this.data.moderationScopes.length > 0) return;
      const contexts = await getModerationContexts();
      const scope = contexts.scopes.some((item) => item.scope === 'PLATFORM') ? 'PLATFORM' : 'COMMUNITY';
      this.setData({
        moderationScopes: contexts.scopes,
        moderationCommunities: contexts.communities,
        moderationCommunityOptions: [{ id: '', name: '全部授权圈子' }, ...contexts.communities],
        moderationScope: scope,
        moderationCommunityId: '',
        moderationCommunityIndex: 0,
        jobSource: '',
        jobScopeOptions: contexts.scopes.map((item) => ({
          scope: item.scope,
          label: item.scope === 'PLATFORM' ? '平台发布' : '普通发布',
        })),
      });
    },

    moderationQuery() {
      return {
        scope: this.data.moderationScope,
        communityId: this.data.moderationScope === 'COMMUNITY'
          ? (this.data.moderationCommunityId || undefined)
          : undefined,
      };
    },

    switchModerationScope(e: WechatMiniprogram.TouchEvent) {
      const scope = e.currentTarget.dataset.scope as AdminModerationScope;
      if (!this.data.moderationScopes.some((item) => item.scope === scope)) return;
      this.setData({
        moderationScope: scope,
        moderationCommunityId: '',
        moderationCommunityIndex: 0,
        ...this.closedContentDetailPatch(),
      });
      void this.load();
    },

    onModerationCommunityChange(e: WechatMiniprogram.PickerChange) {
      const index = Number(e.detail.value) || 0;
      const selected = this.data.moderationCommunityOptions[index];
      this.setData({
        moderationCommunityIndex: index,
        moderationCommunityId: selected?.id ?? '',
        ...this.closedContentDetailPatch(),
      });
      void this.load();
    },

    // 原页无 onReachBottom；shell 触底时按当前 sub-tab 分发到对应 loadMore
    onPanelReachBottom() {
      const sub = this.data.sub;
      if (sub === 'posts') this.loadMorePosts();
      else if (sub === 'anon') this.loadMoreAnonPosts();
      else if (sub === 'comments') this.loadMoreComments();
      else if (sub === 'reports') this.loadMoreReports();
      else if (sub === 'jobs') this.loadMoreJobs();
      else if (sub === 'media') this.loadMoreMediaChecks();
      else if (sub === 'credentials') this.loadMoreCredentials();
    },

    onPanelPullDown() {
      void this.load().finally(() => wx.stopPullDownRefresh());
    },

    switchSub(e: WechatMiniprogram.TouchEvent) {
      const s = e.currentTarget.dataset.sub as ReviewSub;
      const allowed = this.data.allowedSubs as ReviewSub[];
      if (SUBS.includes(s) && allowed.includes(s)) {
        if (s === 'credentials' && !this.data.isPlatformAdmin) return;
        this.setData({ sub: s, ...this.closedContentDetailPatch() });
        void this.load();
      }
    },

    async load() {
      const requestVersion = this.beginRequest();
      this.setData({ loading: true });
      try {
        const sub = this.data.sub;
        if (sub === 'merchant') {
          const queue = await getQueue();
          if (!this.isCurrentRequest(requestVersion)) return;
          this.setData({ queue });
          this.filterMerchants();
        } else if (sub === 'posts') {
          await this.loadPosts(false, requestVersion);
        } else if (sub === 'anon') {
          await this.loadAnonPosts(false, requestVersion);
        } else if (sub === 'comments') {
          await this.loadComments(false, requestVersion);
        } else if (sub === 'reports') {
          await Promise.all([
            this.loadReports(false, requestVersion),
            this.data.isPlatformAdmin ? this.loadReportReasons() : Promise.resolve(),
          ]);
        } else if (sub === 'jobs') {
          await this.loadJobs(false, requestVersion);
        } else if (sub === 'media') {
          await this.loadMediaChecks(false, requestVersion);
        } else if (sub === 'credentials') {
          // P31：仅平台管理员可请求证件认证队列
          if (this.data.isPlatformAdmin) await this.loadCredentials(false, requestVersion);
        }
      } catch {
        /* toast */
      } finally {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loading: false });
      }
    },

    // ===== 商家入驻 =====
    switchMerchantStatus(e: WechatMiniprogram.TouchEvent) {
      const s = e.currentTarget.dataset.s as 'all' | 'PENDING' | 'APPROVED' | 'REJECTED';
      this.setData({ merchantStatus: s, ...this.closedContentDetailPatch() });
      this.filterMerchants();
    },

    // 按 merchantStatus 在前端过滤 queue（server 端 getQueue 返回全量，前端按 tab 切片）
    filterMerchants() {
      const all = this.data.queue?.merchants ?? [];
      const status = this.data.merchantStatus;
      const filtered = status === 'all' ? all : all.filter((m) => m.status === status);
      this.setData({ filteredMerchants: filtered });
    },

    approve(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '审核通过',
        editable: true,
        placeholderText: '审核理由（可选）',
        success: async (r) => {
          if (r.confirm) {
            await approveMerchant(id, r.content || undefined);
            wx.showToast({ title: '已通过', icon: 'success' });
            this.load();
          }
        },
      });
    },
    reject(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '审核拒绝',
        editable: true,
        placeholderText: '拒绝理由（可选）',
        success: async (r) => {
          if (r.confirm) {
            await rejectMerchant(id, r.content || undefined);
            wx.showToast({ title: '已拒绝', icon: 'success' });
            this.load();
          }
        },
      });
    },
    batchApprove() {
      const pendingIds = this.data.queue?.merchants.filter((m) => m.status === 'PENDING').map((m) => m.id) ?? [];
      if (pendingIds.length === 0) {
        wx.showToast({ title: '无待审核商家', icon: 'none' });
        return;
      }
      wx.showModal({
        title: '批量通过',
        content: `确定批量通过 ${pendingIds.length} 个待审核商家？`,
        success: async (r) => {
          if (r.confirm) {
            await batchMerchants(pendingIds, 'approve');
            wx.showToast({ title: '批量通过成功', icon: 'success' });
            this.load();
          }
        },
      });
    },

    // ===== 表白墙帖 =====
    async loadPosts(append: boolean, requestVersion?: number) {
      const activeRequestVersion = requestVersion ?? this.beginRequest();
      const page = append ? this.data.postPage + 1 : 1;
      const keyword = this.data.postKeyword || undefined;
      const status = this.data.postStatus || undefined;
      const query = this.moderationQuery();
      const r = await listPostsAdmin(page, 20, keyword, status, query);
      if (!this.isCurrentRequest(activeRequestVersion)) return;
      const posts = append ? [...this.data.posts, ...r.list] : r.list;
      this.setData({ posts, postPage: page, postHasMore: posts.length < r.total });
    },
    loadMorePosts() {
      if (!this.data.postHasMore || this.data.loading || this.data.loadingMore) return;
      const requestVersion = this.beginRequest();
      this.setData({ loadingMore: true });
      void this.loadPosts(true, requestVersion).finally(() => {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loadingMore: false });
      });
    },
    switchPostStatus(e: WechatMiniprogram.TouchEvent) {
      this.setData({ postStatus: e.currentTarget.dataset.s as string, ...this.closedContentDetailPatch() });
      void this.loadPosts(false);
    },
    onPostKeywordInput(e: WechatMiniprogram.Input) {
      this.setData({ postKeyword: e.detail.value });
    },
    searchPosts() {
      void this.loadPosts(false);
    },
    takedown(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '下架帖子',
        editable: true,
        placeholderText: '下架理由（可选）',
        success: async (r) => {
          if (r.confirm) {
            await takedownPost(id, r.content || undefined);
            wx.showToast({ title: '已下架', icon: 'success' });
            this.load();
          }
        },
      });
    },
    togglePin(e: WechatMiniprogram.TouchEvent) {
      const { id, pinned } = e.currentTarget.dataset as { id: string; pinned: boolean };
      void pinPost(id, !pinned).then(() => {
        wx.showToast({ title: !pinned ? '已置顶' : '已取消置顶', icon: 'success' });
        this.load();
      });
    },
    toggleFeature(e: WechatMiniprogram.TouchEvent) {
      const { id, featured } = e.currentTarget.dataset as { id: string; featured: boolean };
      void featurePost(id, !featured).then(() => {
        wx.showToast({ title: !featured ? '已加精' : '已取消加精', icon: 'success' });
        this.load();
      });
    },

    // ===== 树洞帖 =====
    async loadAnonPosts(append: boolean, requestVersion?: number) {
      const activeRequestVersion = requestVersion ?? this.beginRequest();
      const page = append ? this.data.anonPostPage + 1 : 1;
      const query = this.moderationQuery();
      const r = await listAnonPostsAdmin(page, 20, query);
      if (!this.isCurrentRequest(activeRequestVersion)) return;
      const anonPosts = append ? [...this.data.anonPosts, ...r.list] : r.list;
      this.setData({ anonPosts, anonPostPage: page, anonPostHasMore: anonPosts.length < r.total });
    },
    loadMoreAnonPosts() {
      if (!this.data.anonPostHasMore || this.data.loading || this.data.loadingMore) return;
      const requestVersion = this.beginRequest();
      this.setData({ loadingMore: true });
      void this.loadAnonPosts(true, requestVersion).finally(() => {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loadingMore: false });
      });
    },
    takedownAnon(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '下架匿名帖',
        editable: true,
        placeholderText: '下架理由（可选）',
        success: async (r) => {
          if (r.confirm) {
            await takedownAnonPost(id, r.content || undefined);
            wx.showToast({ title: '已下架', icon: 'success' });
            this.load();
          }
        },
      });
    },

    // ===== 岗位（R4 管理员主动下架）=====
    async loadJobs(append: boolean, requestVersion?: number) {
      const activeRequestVersion = requestVersion ?? this.beginRequest();
      const page = append ? this.data.jobPage + 1 : 1;
      const query = this.moderationQuery();
      const jobSource = this.data.jobSource || undefined;
      const r = await listJobPostsAdmin(page, 20, { ...query, jobSource });
      if (!this.isCurrentRequest(activeRequestVersion)) return;
      const jobs = append ? [...this.data.jobs, ...r.list] : r.list;
      this.setData({ jobs, jobPage: page, jobHasMore: jobs.length < r.total });
    },

    switchJobSource(e: WechatMiniprogram.TouchEvent) {
      const source = e.currentTarget.dataset.source as '' | AdminJobSource;
      if (source === this.data.jobSource) return;
      if (!this.data.jobSourceOptions.some((item) => item.value === source)) return;
      this.setData({
        jobSource: source,
        jobs: [],
        jobPage: 0,
        jobHasMore: false,
        ...this.closedContentDetailPatch(),
      });
      void this.load();
    },

    loadMoreJobs() {
      if (!this.data.jobHasMore || this.data.loading || this.data.loadingMore) return;
      const requestVersion = this.beginRequest();
      this.setData({ loadingMore: true });
      void this.loadJobs(true, requestVersion).finally(() => {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loadingMore: false });
      });
    },

    takedownJob(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '下架岗位',
        editable: true,
        placeholderText: '下架理由（可选）',
        success: async (r) => {
          if (r.confirm) {
            await takedownJobPost(id, r.content || undefined);
            wx.showToast({ title: '已下架', icon: 'success' });
            this.load();
          }
        },
      });
    },

    restorePostTap(e: WechatMiniprogram.TouchEvent) {
      const { id, version } = e.currentTarget.dataset as { id: string; version: number };
      void restorePost(id, Number(version)).then(() => {
        wx.showToast({ title: '已恢复', icon: 'success' });
        return this.loadPosts(false);
      }).catch(() => this.loadPosts(false));
    },

    restoreAnonPostTap(e: WechatMiniprogram.TouchEvent) {
      const { id, version } = e.currentTarget.dataset as { id: string; version: number };
      void restoreAnonPost(id, Number(version)).then(() => {
        wx.showToast({ title: '已恢复', icon: 'success' });
        return this.loadAnonPosts(false);
      }).catch(() => this.loadAnonPosts(false));
    },

    restoreJobPostTap(e: WechatMiniprogram.TouchEvent) {
      const { id, version } = e.currentTarget.dataset as { id: string; version: number };
      void restoreJobPost(id, Number(version)).then(() => {
        wx.showToast({ title: '已恢复', icon: 'success' });
        return this.load();
      }).catch(() => this.load());
    },

    // ===== 评论 =====
    async loadComments(append: boolean, requestVersion?: number) {
      const activeRequestVersion = requestVersion ?? this.beginRequest();
      const page = append ? this.data.commentPage + 1 : 1;
      const postId = this.data.commentPostId || undefined;
      const keyword = this.data.commentKeyword || undefined;
      const authorId = this.data.commentAuthorId || undefined;
      const authorNickname = this.data.commentAuthorNickname || undefined;
      const postTitle = this.data.commentPostTitleKw || undefined;
      const r = await listCommentsAdmin(postId, page, 20, keyword, authorId, authorNickname, postTitle);
      if (!this.isCurrentRequest(activeRequestVersion)) return;
      const comments = append ? [...this.data.comments, ...r.list] : r.list;
      this.setData({ comments, commentPage: page, commentHasMore: comments.length < r.total });
    },
    loadMoreComments() {
      if (!this.data.commentHasMore || this.data.loading || this.data.loadingMore) return;
      const requestVersion = this.beginRequest();
      this.setData({ loadingMore: true });
      void this.loadComments(true, requestVersion).finally(() => {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loadingMore: false });
      });
    },
    onCommentPostIdInput(e: WechatMiniprogram.Input) {
      this.setData({ commentPostId: e.detail.value });
    },
    onCommentKeywordInput(e: WechatMiniprogram.Input) {
      this.setData({ commentKeyword: e.detail.value });
    },
    onAuthorIdInput(e: WechatMiniprogram.Input) {
      this.setData({ commentAuthorId: e.detail.value });
    },
    onAuthorNicknameInput(e: WechatMiniprogram.Input) {
      this.setData({ commentAuthorNickname: e.detail.value });
    },
    onPostTitleKwInput(e: WechatMiniprogram.Input) {
      this.setData({ commentPostTitleKw: e.detail.value });
    },
    searchComments() {
      this.setData({ comments: [], commentPage: 0 });
      void this.loadComments(false);
    },
    pinCommentTap(e: WechatMiniprogram.TouchEvent) {
      const { id, pinned } = e.currentTarget.dataset as { id: string; pinned: boolean };
      void pinComment(id, !pinned).then(() => {
        wx.showToast({ title: !pinned ? '已置顶' : '已取消置顶', icon: 'success' });
        void this.loadComments(false);
      });
    },

    // ===== 举报处理 =====
    async loadReportReasons() {
      try {
        const r = await getReportReasonsAdmin();
        this.setData({ reportReasons: r.reasons });
      } catch {
        /* toast 已在 request 内 */
      }
    },

    onNewReportReasonInput(e: WechatMiniprogram.Input) {
      this.setData({ newReportReason: e.detail.value });
    },

    async persistReportReasons(next: string[]): Promise<boolean> {
      this.setData({ savingReportReason: true });
      try {
        const r = await updateReportReasonsAdmin(next);
        this.setData({ reportReasons: r.reasons });
        return true;
      } catch {
        return false;
      } finally {
        this.setData({ savingReportReason: false });
      }
    },

    async addReportReason() {
      if (this.data.savingReportReason) return;
      const label = this.data.newReportReason.trim();
      if (!label) {
        wx.showToast({ title: '请输入举报原因', icon: 'none' });
        return;
      }
      if (label.length > 20) {
        wx.showToast({ title: '举报原因最多 20 字', icon: 'none' });
        return;
      }
      if (this.data.reportReasons.includes(label)) {
        wx.showToast({ title: '该举报原因已存在', icon: 'none' });
        return;
      }
      const others = this.data.reportReasons.filter((item) => item !== '其他');
      if (others.length >= 19) {
        wx.showToast({ title: '举报原因最多 20 项', icon: 'none' });
        return;
      }
      const ok = await this.persistReportReasons([...others, label, '其他']);
      if (ok) {
        this.setData({ newReportReason: '' });
        wx.showToast({ title: '已添加', icon: 'success' });
      }
    },

    async deleteReportReason(e: WechatMiniprogram.TouchEvent) {
      if (this.data.savingReportReason) return;
      const reason = e.currentTarget.dataset.reason as string;
      if (!reason || reason === '其他') return;
      const ok = await this.persistReportReasons(
        this.data.reportReasons.filter((item) => item !== reason),
      );
      if (ok) wx.showToast({ title: '已删除', icon: 'success' });
    },

    async loadReports(append: boolean, requestVersion?: number) {
      const activeRequestVersion = requestVersion ?? this.beginRequest();
      const page = append ? this.data.reportPage + 1 : 1;
      const status = this.data.reportStatus;
      const query = this.moderationQuery();
      const r = await listReports(status, page, 20, query);
      if (!this.isCurrentRequest(activeRequestVersion)) return;
      const mapped = r.list.map((item) => ({
        ...item,
        targetTypeText: REPORT_TYPE_TEXT[item.targetType] ?? item.targetType,
      }));
      const reports = append ? [...this.data.reports, ...mapped] : mapped;
      this.setData({ reports, reportPage: page, reportHasMore: reports.length < r.total });
    },

    loadMoreReports() {
      if (!this.data.reportHasMore || this.data.loading || this.data.loadingMore) return;
      const requestVersion = this.beginRequest();
      this.setData({ loadingMore: true });
      void this.loadReports(true, requestVersion).finally(() => {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loadingMore: false });
      });
    },

    switchReportStatus(e: WechatMiniprogram.TouchEvent) {
      this.setData({ reportStatus: e.currentTarget.dataset.s as string, ...this.closedContentDetailPatch() });
      this.load();
    },
    resolveReportTap(e: WechatMiniprogram.TouchEvent) {
      const { id, action } = e.currentTarget.dataset as { id: string; action: 'approve' | 'reject' };
      const isApprove = action === 'approve';
      const targetType = this.data.reportDetail?.id === id
        ? this.data.reportDetail.targetType
        : this.data.reports.find((item) => item.id === id)?.targetType ?? '';
      const canTakedown = !targetType || REPORT_TAKEDOWN_TARGET_TYPES.includes(targetType);
      wx.showModal({
        title: isApprove ? '举报成立' : '举报驳回',
        editable: true,
        placeholderText: isApprove
          ? (canTakedown ? '处理结果（可选），输入"下架"可下架内容' : '处理结果（可选），仅记录处理结论')
          : '驳回原因（可选）',
        success: async (r) => {
          if (r.confirm) {
            const takedown = isApprove && canTakedown && /下架/.test(r.content || '');
            await resolveReport(id, action, r.content || undefined, takedown);
            wx.showToast({ title: '已处理', icon: 'success' });
            this.triggerEvent('lockscroll', { locked: false });
            this.setData({ reportDetail: null }); // 详情弹层打开时同步关闭（弹层内也可处理）
            this.load();
          }
        },
      });
    },

    // P2-95 点击队列条目查看举报详情（目标全文 + 完整举报信息）
    async openReportDetail(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      if (!id || this.data.reportDetail) return;
      try {
        const d = await getReportDetail(id);
        this.setData({ reportDetail: { ...d, typeText: REPORT_TYPE_TEXT[d.targetType] ?? d.targetType } });
        this.triggerEvent('lockscroll', { locked: true });
      } catch {
        /* toast 已在 request 内 */
      }
    },

    closeReportDetail() {
      this.triggerEvent('lockscroll', { locked: false });
      this.setData({ reportDetail: null });
    },

    // ===== 审核内容只读详情（查看按钮 → 详情弹层）=====
    closedContentDetailPatch() {
      if (this.data.contentDetail || this.data.mediaDetail || this.data.credentialDetail) {
        this.triggerEvent('lockscroll', { locked: false });
      }
      return {
        contentDetail: null as ContentDetailView | null,
        contentDetailLoading: false,
        contentDetailRequestVersion: this.data.contentDetailRequestVersion + 1,
        mediaDetail: null as AdminMediaCheckTaskVo | null,
        credentialDetail: null as AdminCredentialVo | null,
      };
    },

    async openContentDetail(e: WechatMiniprogram.TouchEvent) {
      const { kind, id } = e.currentTarget.dataset as { kind?: ContentDetailKind; id?: string };
      if (!id || !kind || !CONTENT_DETAIL_KINDS.includes(kind) || this.data.contentDetailLoading) return;
      const requestVersion = this.data.contentDetailRequestVersion + 1;
      this.setData({ contentDetailRequestVersion: requestVersion, contentDetailLoading: true });
      try {
        let view: ContentDetailView;
        if (kind === 'post') {
          view = buildPostDetailView(await getAdminPostDetail(id));
        } else if (kind === 'anon') {
          view = buildAnonDetailView(await getAdminAnonPostDetail(id));
        } else if (kind === 'job') {
          view = buildJobDetailView(await getAdminJobPostDetail(id));
        } else if (kind === 'comment') {
          view = buildCommentDetailView(await getAdminCommentDetail(id));
        } else if (kind === 'merchant') {
          view = buildMerchantDetailView(await getAdminMerchantDetail(id));
        } else {
          if (this.data.contentDetailRequestVersion === requestVersion) {
            this.setData({ contentDetailLoading: false });
          }
          return;
        }
        if (this.data.contentDetailRequestVersion !== requestVersion) return;
        this.setData({ contentDetail: view });
        this.triggerEvent('lockscroll', { locked: true });
      } catch {
        /* 失败 toast 已在 request 内弹出 */
      } finally {
        if (this.data.contentDetailRequestVersion === requestVersion) {
          this.setData({ contentDetailLoading: false });
        }
      }
    },

    closeContentDetail() {
      this.setData(this.closedContentDetailPatch());
    },

    previewDetailImage(e: WechatMiniprogram.TouchEvent) {
      const current = e.currentTarget.dataset.url as string;
      const urls = this.data.contentDetail?.images ?? [];
      if (!current || urls.length === 0) return;
      wx.previewImage({ urls, current });
    },

    // ===== P25 图片审核任务（GET /admin/media-checks + POST /:id/resolve）=====
    async loadMediaChecks(append: boolean, requestVersion?: number) {
      const activeRequestVersion = requestVersion ?? this.beginRequest();
      const page = append ? this.data.mediaPage + 1 : 1;
      const r = await listMediaChecksAdmin({
        status: this.data.mediaStatus,
        bizType: this.data.mediaBizType,
        page,
        pageSize: 20,
      });
      if (!this.isCurrentRequest(activeRequestVersion)) return;
      const mediaChecks = append ? [...this.data.mediaChecks, ...r.list] : r.list;
      this.setData({ mediaChecks, mediaPage: page, mediaHasMore: mediaChecks.length < r.total });
    },
    loadMoreMediaChecks() {
      if (!this.data.mediaHasMore || this.data.loading || this.data.loadingMore) return;
      const requestVersion = this.beginRequest();
      this.setData({ loadingMore: true });
      void this.loadMediaChecks(true, requestVersion).finally(() => {
        if (this.isCurrentRequest(requestVersion)) this.setData({ loadingMore: false });
      });
    },
    switchMediaStatus(e: WechatMiniprogram.TouchEvent) {
      const s = e.currentTarget.dataset.s as '' | AdminMediaCheckStatus;
      this.setData({ mediaStatus: s, mediaChecks: [], mediaPage: 0, mediaHasMore: false, ...this.closedContentDetailPatch() });
      void this.loadMediaChecks(false);
    },
    switchMediaBizType(e: WechatMiniprogram.TouchEvent) {
      const b = e.currentTarget.dataset.b as '' | AdminMediaCheckBizType;
      this.setData({ mediaBizType: b, mediaChecks: [], mediaPage: 0, mediaHasMore: false, ...this.closedContentDetailPatch() });
      void this.loadMediaChecks(false);
    },
    refreshMediaChecks() {
      if (this.data.loading) return;
      void this.loadMediaChecks(false);
    },
    openMediaDetail(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      if (!id) return;
      const task = this.data.mediaChecks.find((item) => item.id === id);
      if (!task) return;
      this.setData({ mediaDetail: task });
      this.triggerEvent('lockscroll', { locked: true });
    },
    closeMediaDetail() {
      this.triggerEvent('lockscroll', { locked: false });
      this.setData({ mediaDetail: null });
    },
    previewMediaImage() {
      const task = this.data.mediaDetail;
      const url = task?.mediaUrl || task?.url || '';
      if (!url) return;
      wx.previewImage({ urls: [url], current: url });
    },
    resolveMediaTap(e: WechatMiniprogram.TouchEvent) {
      const { id, action } = e.currentTarget.dataset as { id?: string; action?: 'approve' | 'reject' };
      if (!id || !action || this.data.mediaBusy) return;
      const isApprove = action === 'approve';
      wx.showModal({
        title: isApprove ? '人工通过' : '人工驳回',
        editable: true,
        placeholderText: isApprove ? '通过理由（可选）' : '驳回理由（可选）',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (reason.length > 200) {
            wx.showToast({ title: '理由最多 200 字', icon: 'none' });
            return;
          }
          this.setData({ mediaBusy: true });
          try {
            await resolveMediaCheckAdmin(id, action, reason || undefined);
            wx.showToast({ title: isApprove ? '已通过' : '已驳回', icon: 'success' });
            if (this.data.mediaDetail?.id === id) {
              this.triggerEvent('lockscroll', { locked: false });
              this.setData({ mediaDetail: null });
            }
            await this.loadMediaChecks(false);
          } catch {
            /* 失败 toast 已在 request 内弹出 */
          } finally {
            this.setData({ mediaBusy: false });
          }
        },
      });
    },

    // ===== P27 学生证件认证审核（GET /admin/credentials + POST /:id/approve|reject）=====
    async loadCredentials(append: boolean, requestVersion?: number) {
      const activeRequestVersion = requestVersion ?? this.beginRequest();
      const page = append ? this.data.credentialPage + 1 : 1;
      const r = await listCredentialsAdmin({
        status: this.data.credentialStatus,
        page,
        pageSize: 20,
      });
      if (activeRequestVersion !== this.data.requestVersion) return;
      const credentials = append ? [...this.data.credentials, ...r.list] : r.list;
      this.setData({
        credentials,
        credentialPage: page,
        credentialHasMore: credentials.length < r.total,
      });
    },
    loadMoreCredentials() {
      if (!this.data.credentialHasMore || this.data.loading || this.data.loadingMore) return;
      const requestVersion = this.beginRequest();
      this.setData({ loadingMore: true });
      void this.loadCredentials(true, requestVersion).finally(() => {
        if (requestVersion === this.data.requestVersion) this.setData({ loadingMore: false });
      });
    },
    switchCredentialStatus(e: WechatMiniprogram.TouchEvent) {
      const s = e.currentTarget.dataset.s as '' | AdminCredentialStatus;
      if (s === this.data.credentialStatus) return;
      this.setData({
        credentialStatus: s,
        credentials: [],
        credentialPage: 0,
        credentialHasMore: false,
        ...this.closedContentDetailPatch(),
      });
      void this.loadCredentials(false);
    },
    openCredentialDetail(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      if (!id) return;
      const item = this.data.credentials.find((c) => c.id === id);
      if (!item) return;
      this.setData({ credentialDetail: item });
      this.triggerEvent('lockscroll', { locked: true });
    },
    closeCredentialDetail() {
      this.triggerEvent('lockscroll', { locked: false });
      this.setData({ credentialDetail: null });
    },
    previewCredentialImage(e: WechatMiniprogram.TouchEvent) {
      const url = (e.currentTarget.dataset.url as string) || this.data.credentialDetail?.imageUrl || '';
      if (!url) return;
      wx.previewImage({ current: url, urls: [url] });
    },
    resolveCredentialTap(e: WechatMiniprogram.TouchEvent) {
      const { id, action } = e.currentTarget.dataset as { id?: string; action?: 'approve' | 'reject' };
      if (!id || !action || this.data.credentialBusy) return;
      const isApprove = action === 'approve';
      wx.showModal({
        title: isApprove ? '通过证件认证' : '驳回证件认证',
        content: isApprove ? '确认通过该学生的证件认证？通过后用户将获得学生认证状态。' : undefined,
        editable: !isApprove,
        placeholderText: isApprove ? '' : '驳回原因（可选），将通知用户',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (!isApprove && reason.length > 200) {
            wx.showToast({ title: '驳回原因最多 200 字', icon: 'none' });
            return;
          }
          this.setData({ credentialBusy: true });
          try {
            if (isApprove) await approveCredentialAdmin(id);
            else await rejectCredentialAdmin(id, reason || undefined);
            wx.showToast({ title: isApprove ? '已通过' : '已驳回', icon: 'success' });
            if (this.data.credentialDetail?.id === id) {
              this.triggerEvent('lockscroll', { locked: false });
              this.setData({ credentialDetail: null });
            }
            await this.loadCredentials(false);
          } catch {
            /* 失败 toast 已在 request 内弹出 */
          } finally {
            this.setData({ credentialBusy: false });
          }
        },
      });
    },

    noop() {},
  },
});
