import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { bindJobModulePageGuard, requireJobModuleVisibility } from '../../../utils/job-module';
import {
  applyJob,
  ensureJobConversation,
  getJobPost,
  getMyResume,
  type JobAppVo,
  type JobPostVo,
  type ResumeVo,
} from '../../../services/job';
import { requestJobStatusSubscribe } from '../../../services/subscribe-message';

Page({
  data: {
    ...themePageInitData(),
    postId: '',
    post: null as JobPostVo | null,
    resume: null as ResumeVo | null,
    answers: [] as string[],
    applying: false,
    loaded: false,
    application: null as JobAppVo | null,
    phoneAuthorized: false, // P26 授权查看手机号勾选（P27 随报名 phoneAuth 提交落库）
  },

  themeUnsubscribe: null as (() => void) | null,

  async onLoad(query: Record<string, string | undefined>) {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 兼职板块平台开关：关闭时 user 角色退出本页
    bindJobModulePageGuard(this);
    if (!(await requireJobModuleVisibility())) return;
    this.setData({ postId: query.id ?? '' });
    await this.load();
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    // 从简历页返回后刷新简历
    if (this.data.postId && this.data.loaded) await this.loadResume();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async load() {
    if (!this.data.postId) return;
    try {
      const [post, resume] = await Promise.all([getJobPost(this.data.postId), getMyResume()]);
      this.setData({
        post,
        resume,
        answers: (post.questions ?? []).map(() => ''),
        loaded: true,
      });
    } catch {
      /* toast */
    }
  },

  async loadResume() {
    try {
      const resume = await getMyResume();
      this.setData({ resume });
    } catch {
      /* toast */
    }
  },

  onAnswerInput(e: WechatMiniprogram.Input) {
    const idx = Number(e.currentTarget.dataset.idx);
    const answers = [...this.data.answers];
    answers[idx] = e.detail.value;
    this.setData({ answers });
  },

  goResume() {
    wx.navigateTo({ url: '/pages/resume/index' });
  },

  // P26 授权查看手机号勾选（对齐逆向投递确认弹窗）
  togglePhoneAuthorized() {
    this.setData({ phoneAuthorized: !this.data.phoneAuthorized });
  },

  async submit() {
    if (this.data.applying || !this.data.post) return;
    if (!this.data.phoneAuthorized) {
      wx.showToast({ title: '请先勾选授权查看手机号', icon: 'none' });
      return;
    }
    const questions = this.data.post.questions ?? [];
    for (let i = 0; i < questions.length; i += 1) {
      const a = this.data.answers[i] ?? '';
      if (!a.trim()) {
        wx.showToast({ title: `请回答第 ${i + 1} 题`, icon: 'none' });
        return;
      }
    }
    this.setData({ applying: true });
    try {
      await requestJobStatusSubscribe();
      const application = await applyJob(this.data.postId, {
        resumeId: this.data.resume?.id,
        answers: questions.length > 0 ? this.data.answers.map((a) => (a ?? '').trim()) : undefined,
        phoneAuth: this.data.phoneAuthorized,
      });
      const refreshedPost = await getJobPost(this.data.postId).catch(() => this.data.post);
      this.setData({ application, post: refreshedPost });
    } catch {
      /* 40002 重复报名 toast 已弹 */
    } finally {
      this.setData({ applying: false });
    }
  },

  async goChat() {
    const application = this.data.application;
    if (!application) return;
    try {
      wx.showLoading({ title: '进入沟通', mask: true });
      const conversation = await ensureJobConversation(application.id);
      wx.hideLoading();
      wx.redirectTo({ url: `/pages/job/chat/index?applicationId=${application.id}&conversationId=${conversation.id}` });
    } catch {
      wx.hideLoading();
    }
  },

  backToJob() {
    wx.navigateBack();
  },
});
