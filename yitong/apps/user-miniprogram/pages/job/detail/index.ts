import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { bindJobModulePageGuard, requireJobModuleVisibility } from '../../../utils/job-module';
import { isSinglePageMode } from '../../../utils/single-page';
import {
  getJobPost,
  listJobPosts,
  listPostReviews,
  listPostApplications,
  transitionApp,
  batchTransitionApps,
  ensureJobConversation,
  reportJob,
  reportMerchant,
  reportApplication,
  merchantReviewApp,
  JOB_CATEGORY_LABELS,
  SETTLEMENT_LABELS,
  type JobPostVo,
  type JobReviewVo,
  type JobAppVo,
} from '../../../services/job';
import { checkFavorite, toggleFavorite } from '../../../services/favorite';
import { reportShareTask } from '../../../services/points';
import { requestJobApplySubscribe } from '../../../services/subscribe-message';
import type { ReportSheetInstance, ReportSubmitDetail } from '../../../services/report';

const STATUS_TEXT: Record<string, string> = {
  PENDING: '待处理',
  ACCEPTED: '已录用',
  DONE: '已完成',
  CANCELLED: '已取消',
  REJECTED: '未录用',
};

Page({
  data: {
    ...themePageInitData(),
    post: null as (JobPostVo & {
      favorited?: boolean;
      categoryLabel?: string;
      settlementLabel?: string;
      workDatesText?: string;
      workPeriodsText?: string;
    }) | null,
    reviews: [] as Array<JobReviewVo & { stars: string }>,
    apps: [] as Array<JobAppVo & { statusText: string; selected: boolean; reviewed: boolean }>,
    starValues: [1, 2, 3, 4, 5],
    isMerchantOwner: false,
    applying: false,
    transitioning: '',
    subscribingApply: false,
    batchMode: false,
    batchProcessing: false,
    // P1-26 商家评价学生
    reviewAppId: '',
    reviewRating: 5,
    reviewContent: '',
    reviewSubmitting: false,
    reviewedIds: [] as string[], // 已评过的报名 id 前端隐去按钮
    singlePage: false, // 朋友圈单页模式（scene 1154）：展示兜底引导
    reportSheetVisible: false, // P13 返工：举报弹层打开时隐藏底部原生输入区
    // P26/P27 企业信息卡（字段取商家扩展/岗位 VO，无字段不造假）
    companyInitial: '',
    publisherInitial: '',
    logoFailed: false,
    publisherAvatarFailed: false,
    mapMarkers: [] as Array<{ latitude: number; longitude: number; width: number; height: number }>,
    otherJobs: [] as Array<Pick<JobPostVo, 'id' | 'title' | 'salary' | 'location'>>,
    otherJobsTotal: 0,
  },
  postId: '',
  pendingReport: null as { type: 'job' | 'merchant' | 'application'; id: string } | null,

  openReportSheet(title: string, pending: { type: 'job' | 'merchant' | 'application'; id: string }) {
    this.pendingReport = pending;
    const sheet = this.selectComponent('#reportSheet') as unknown as ReportSheetInstance | null;
    if (sheet) void sheet.open({ title });
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: e.detail.visible === true });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<ReportSubmitDetail>) {
    const pending = this.pendingReport;
    this.pendingReport = null;
    if (!pending) return;
    try {
      if (pending.type === 'job') {
        await reportJob(pending.id, e.detail);
        wx.showToast({ title: '举报成功', icon: 'none' });
      } else if (pending.type === 'merchant') {
        await reportMerchant(pending.id, e.detail);
        wx.showToast({ title: '举报成功', icon: 'none' });
      } else {
        await reportApplication(pending.id, e.detail);
        wx.showToast({ title: '投诉成功', icon: 'none' });
      }
    } catch {
      /* toast */
    }
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { id?: string }) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (isSinglePageMode()) {
      this.setData({ singlePage: true });
      return;
    }
    // 兼职板块平台开关：关闭时 user 角色退出本页（商家查看报名不受影响）
    bindJobModulePageGuard(this);
    if (!options?.id) {
      wx.showToast({ title: '参数错误', icon: 'none' });
      return;
    }
    this.postId = options.id;
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    if (!(await requireJobModuleVisibility())) return;
    if (this.postId) await this.load();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    try {
      const post = await getJobPost(this.postId);
      const reviews = await listPostReviews(this.postId).catch(() => []);
      const favorite = await checkFavorite('job_post', this.postId).catch(() => null);
      const hasCoords = typeof post.locationLat === 'number' && typeof post.locationLng === 'number';
      const companyName = (post.merchantShopName || post.publisherName || '企').trim();
      const publisherName = (post.publisherName || post.merchantShopName || '发').trim();
      this.setData({
        post: {
          ...post,
          publisherTags: post.publisherTags ?? [],
          favorited: favorite?.favorited ?? false,
          // P0-17 结构化字段展示标签
          categoryLabel: post.customCategory ||
            (post.category ? JOB_CATEGORY_LABELS[post.category] : ''),
          settlementLabel: post.settlement ? SETTLEMENT_LABELS[post.settlement] : '',
          workDatesText: post.workDates.join('、'),
          workPeriodsText: post.workPeriods.join('、'),
        },
        companyInitial: companyName.slice(0, 1) || '企',
        publisherInitial: publisherName.slice(0, 1) || '发',
        logoFailed: false,
        publisherAvatarFailed: false,
        mapMarkers: hasCoords
          ? [{ latitude: post.locationLat as number, longitude: post.locationLng as number, width: 28, height: 28 }]
          : [],
        otherJobs: [],
        otherJobsTotal: 0,
        reviews: reviews.map((r) => ({ ...r, stars: '★'.repeat(r.rating) })),
      });
      void this.loadOtherJobs(post);
      const app = getApp<AppInstance>();
      if (app.globalData.currentRole === 'MERCHANT') {
        try {
          const apps = await listPostApplications(this.postId);
          // P1-26 由 reviews 反推 reviewedIds，过滤已评过按钮
          const reviewedIds = reviews
            .filter((r) => r.direction === 'merchant_to_stu')
            .map((r) => r.applicationId);
          this.setData({
            isMerchantOwner: true,
            reviewedIds,
            apps: apps.map((a) => ({
              ...a,
              statusText: STATUS_TEXT[a.status] ?? a.status,
              selected: false,
              reviewed: reviewedIds.includes(a.id),
            })),
          });
        } catch {
          this.setData({ isMerchantOwner: false });
        }
      }
    } catch {
      /* toast */
    }
  },

  // P27 其他在招岗位：按商家 ID 查询（返回商家在招总数 + 列表），排除当前岗
  async loadOtherJobs(post: JobPostVo) {
    if (!post.merchantId) return;
    try {
      const resp = await listJobPosts({ merchantId: post.merchantId });
      const all = resp.list ?? [];
      const list = all
        .filter((item) => item.id !== post.id && item.merchantId === post.merchantId)
        .slice(0, 5)
        .map((item) => ({
          id: item.id,
          title: item.title,
          salary: item.salary,
          location: item.location,
        }));
      const total = typeof resp.total === 'number' ? resp.total : all.length;
      const otherTotal = Math.max(0, total - 1);
      if (this.postId === post.id) this.setData({ otherJobs: list, otherJobsTotal: otherTotal });
    } catch {
      /* 静默失败不影响详情 */
    }
  },

  onLogoError() {
    this.setData({ logoFailed: true });
  },

  onPublisherAvatarError() {
    this.setData({ publisherAvatarFailed: true });
  },

  openLocation() {
    const post = this.data.post;
    if (!post || typeof post.locationLat !== 'number' || typeof post.locationLng !== 'number') return;
    wx.openLocation({
      latitude: post.locationLat,
      longitude: post.locationLng,
      name: post.merchantShopName || post.title,
      address: post.location,
      scale: 16,
    });
  },

  goOtherJob(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `/pages/job/detail/index?id=${id}` });
  },

  async apply() {
    const post = this.data.post;
    if (!post || post.applyMode === 'CONTACT_ONLY' || this.data.applying) return;
    if (post.myApplication) {
      this.setData({ applying: true });
      try {
        const conversation = await ensureJobConversation(post.myApplication.id);
        wx.navigateTo({
          url: `/pages/job/chat/index?applicationId=${encodeURIComponent(post.myApplication.id)}&conversationId=${encodeURIComponent(conversation.id)}`,
        });
      } finally {
        this.setData({ applying: false });
      }
      return;
    }
    // P0-21 报名走报名页（带简历 + 报名问题）
    wx.navigateTo({ url: `/pages/job/apply/index?id=${this.postId}` });
  },

  async subscribeJobApply() {
    if (this.data.subscribingApply) return;
    this.setData({ subscribingApply: true });
    try {
      const accepted = await requestJobApplySubscribe();
      wx.showToast({ title: accepted ? '已订阅报名提醒' : '未开启订阅', icon: 'none' });
    } finally {
      this.setData({ subscribingApply: false });
    }
  },

  async transition(e: WechatMiniprogram.TouchEvent) {
    const { id, action } = e.currentTarget.dataset as { id: string; action: 'accept' | 'complete' | 'reject' };
    if (this.data.transitioning) return;
    this.setData({ transitioning: id });
    try {
      await transitionApp(id, action);
      wx.showToast({ title: '已操作', icon: 'success' });
      await this.load();
    } catch {
      /* toast */
    } finally {
      this.setData({ transitioning: '' });
    }
  },

  // P0-23 批量录用/拒绝
  toggleBatchMode() {
    this.setData({
      batchMode: !this.data.batchMode,
      apps: this.data.apps.map((a) => ({ ...a, selected: false })),
    });
  },
  toggleSelect(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    this.setData({
      apps: this.data.apps.map((a) => (a.id === id ? { ...a, selected: !a.selected } : a)),
    });
  },
  selectAll() {
    const allSelected = this.data.apps.filter((a) => a.status === 'PENDING').every((a) => a.selected);
    this.setData({
      apps: this.data.apps.map((a) => (a.status === 'PENDING' ? { ...a, selected: !allSelected } : a)),
    });
  },
  async batchAction(e: WechatMiniprogram.TouchEvent) {
    const action = e.currentTarget.dataset.action as 'accept' | 'reject';
    const ids = this.data.apps.filter((a) => a.selected).map((a) => a.id);
    if (this.data.batchProcessing || ids.length === 0 || !this.postId) return;
    this.setData({ batchProcessing: true });
    try {
      const r = await batchTransitionApps(this.postId, ids, action);
      const ok = r.processed.filter((p) => p.ok).length;
      wx.showToast({ title: `已处理 ${ok} 条`, icon: 'none' });
      this.setData({ batchMode: false });
      await this.load();
    } catch {
      /* toast */
    } finally {
      this.setData({ batchProcessing: false });
    }
  },

  async onFavorite() {
    if (!this.data.post) return;
    try {
      const r = await toggleFavorite({ targetType: 'job_post', targetId: this.data.post.id });
      this.setData({ 'post.favorited': r.favorited });
      wx.showToast({ title: r.favorited ? '已收藏' : '已取消', icon: 'success' });
    } catch {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  // 联系方式复制：每个联系方式行一个独立复制按钮，data-field 指向 post 上的字段
  copyContact(e: WechatMiniprogram.TouchEvent) {
    const field = e.currentTarget.dataset.field as 'contactPhone' | 'contactWechat';
    const value = this.data.post?.[field];
    if (!value) return;
    wx.setClipboardData({ data: value });
  },

  // P0-19 分享
  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const post = this.data.post;
    return {
      title: post ? `${post.title} · ${post.salary}` : '温州大学校园墙兼职',
      path: `/pages/job/detail/index?id=${this.postId}`,
    };
  },

  // 分享到朋友圈：仅 Android 右上角入口，打开为单页模式
  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const post = this.data.post;
    return {
      title: post ? `${post.title} · ${post.salary}` : '温州大学校园墙兼职',
      query: `id=${this.postId}`,
    };
  },

  // ===== P1-26 商家评价学生 =====
  openMerchantReview(e: WechatMiniprogram.TouchEvent) {
    const appId = e.currentTarget.dataset.id as string;
    this.setData({ reviewAppId: appId, reviewRating: 5, reviewContent: '' });
  },
  cancelMerchantReview() {
    this.setData({ reviewAppId: '' });
  },
  pickReviewRating(e: WechatMiniprogram.TouchEvent) {
    this.setData({ reviewRating: Number(e.currentTarget.dataset.r) });
  },
  onMerchantReviewInput(e: WechatMiniprogram.Input) {
    this.setData({ reviewContent: e.detail.value });
  },
  async submitMerchantReview() {
    if (this.data.reviewSubmitting) return;
    const { reviewAppId, reviewRating, reviewContent } = this.data;
    if (!reviewContent.trim()) {
      wx.showToast({ title: '请写评语', icon: 'none' });
      return;
    }
    this.setData({ reviewSubmitting: true });
    try {
      await merchantReviewApp(reviewAppId, { rating: reviewRating, content: reviewContent.trim() });
      wx.showToast({ title: '评价成功', icon: 'success' });
      const reviewedIds = [...this.data.reviewedIds, reviewAppId];
      this.setData({
        reviewAppId: '',
        reviewedIds,
        apps: this.data.apps.map((a) => (a.id === reviewAppId ? { ...a, reviewed: true } : a)),
      });
      await this.load();
    } catch {
      /* toast */
    } finally {
      this.setData({ reviewSubmitting: false });
    }
  },

  // P0-19 举报岗位（P13 统一举报原因弹层）
  onReport() {
    if (!this.postId) return;
    this.openReportSheet('举报岗位', { type: 'job', id: this.postId });
  },

  // P1-27 举报商家
  onReportMerchant() {
    const merchantId = this.data.post?.merchantId;
    if (!merchantId) return;
    this.openReportSheet('举报商家', { type: 'merchant', id: merchantId });
  },

  // P1-27 报名投诉（商家视角：投诉该报名的学生）
  onReportApplication(e: WechatMiniprogram.TouchEvent) {
    const appId = e.currentTarget.dataset.id as string;
    if (!appId) return;
    this.openReportSheet('投诉该报名', { type: 'application', id: appId });
  },
});
