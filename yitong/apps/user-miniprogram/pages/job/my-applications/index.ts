import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { bindJobModulePageGuard, requireJobModuleVisibility } from '../../../utils/job-module';
import {
  cancelApp,
  ensureJobConversation,
  listMyApplications,
  reportApplication,
  reviewApp,
  type JobAppVo,
} from '../../../services/job';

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
    apps: [] as Array<JobAppVo & { statusText: string }>,
    starValues: [1, 2, 3, 4, 5],
    reviewAppId: '',
    rating: 5,
    reviewContent: '',
    submitting: false,
    reportSheetVisible: false, // P13 返工：举报弹层打开时隐藏底部原生输入区
  },

  themeUnsubscribe: null as (() => void) | null,

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 兼职板块平台开关：关闭时 user 角色退出本页
    if (!(await requireJobModuleVisibility())) return;
    await this.load();
  },

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    bindJobModulePageGuard(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    try {
      const apps = await listMyApplications();
      this.setData({
        apps: apps.map((a) => ({ ...a, statusText: STATUS_TEXT[a.status] ?? a.status })),
      });
    } catch {
      /* toast */
    }
  },

  openReview(e: WechatMiniprogram.TouchEvent) {
    this.setData({
      reviewAppId: e.currentTarget.dataset.id as string,
      rating: 5,
      reviewContent: '',
    });
  },

  cancelReview() {
    this.setData({ reviewAppId: '' });
  },

  pickRating(e: WechatMiniprogram.TouchEvent) {
    this.setData({ rating: Number(e.currentTarget.dataset.r) });
  },

  onReviewInput(e: WechatMiniprogram.Input) {
    this.setData({ reviewContent: e.detail.value });
  },

  async submitReview() {
    if (this.data.submitting) return;
    const { reviewAppId, rating, reviewContent } = this.data;
    if (!reviewContent.trim()) {
      wx.showToast({ title: '请写评价', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    try {
      await reviewApp(reviewAppId, { rating, content: reviewContent.trim() });
      wx.showToast({ title: '评价成功', icon: 'success' });
      this.setData({ reviewAppId: '' });
      await this.load();
    } catch {
      /* toast */
    } finally {
      this.setData({ submitting: false });
    }
  },

  // P1-23 取消未处理报名：二次确认后调 cancelApp，成功后刷新
  confirmCancel(e: WechatMiniprogram.TouchEvent) {
    const appId = e.currentTarget.dataset.id as string;
    if (!appId) return;
    wx.showModal({
      title: '取消报名',
      content: '确认取消此报名？取消后商家将收到通知。',
      confirmText: '确认取消',
      confirmColor: '#E63946',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await cancelApp(appId);
          wx.showToast({ title: '已取消', icon: 'success' });
          await this.load();
        } catch {
          /* toast */
        }
      },
    });
  },

  pendingReportAppId: '',

  // P1-27 学生投诉商家（针对该报名；P13 统一举报原因弹层）
  onReport(e: WechatMiniprogram.TouchEvent) {
    const appId = e.currentTarget.dataset.id as string;
    if (!appId) return;
    this.pendingReportAppId = appId;
    const sheet = this.selectComponent('#reportSheet') as unknown as ReportSheetInstance | null;
    if (sheet) void sheet.open({ title: '投诉商家' });
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: e.detail.visible === true });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<ReportSubmitDetail>) {
    const appId = this.pendingReportAppId;
    this.pendingReportAppId = '';
    if (!appId) return;
    try {
      await reportApplication(appId, e.detail);
      wx.showToast({ title: '投诉成功', icon: 'none' });
    } catch {
      /* toast */
    }
  },

  async goChat(e: WechatMiniprogram.TouchEvent) {
    const appId = e.currentTarget.dataset.id as string;
    if (!appId) return;
    try {
      wx.showLoading({ title: '进入沟通', mask: true });
      const conversation = await ensureJobConversation(appId);
      wx.hideLoading();
      wx.navigateTo({ url: `/pages/job/chat/index?applicationId=${appId}&conversationId=${conversation.id}` });
    } catch {
      wx.hideLoading();
    }
  },
});
