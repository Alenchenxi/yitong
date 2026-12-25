import type { AppInstance } from '../../app';
import { toggleLike, type PostVo } from '../../services/confession';
import {
  blockUser,
  getUserProfile,
  reportUser,
  toggleFollow,
  unblockUser,
  type UserProfileVo,
} from '../../services/follow';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import { genderLabel, HOBBY_CATEGORIES } from '../../utils/profile';
import { getNavigationLayout } from '../../utils/navigation';
import type { ReportSheetInstance, ReportSubmitDetail } from '../../services/report';

// P18-5 个人主页（对齐 duoduo packagesA/homepage）：
// 自定义导航（滚出后显示头像+昵称）/ 模糊头像背景头部 / 人气值 / 成就徽章 / VIP 标识 / 最近访客叠放 /
// 性别年龄 / MBTI / 家乡 / 他人「查看完整资料」页内底部弹层 / 本人「设置个人信息」+ more 浮层 / 历史发帖。
// 保留：介绍 / 标签 / 相册 / 关注 / 举报 / 拉黑 / 取消拉黑。
interface HobbyGroup {
  type: number;
  tagName: string;
  name: string;
  values: string[];
}

interface ProfileView {
  genderText: string;
  ageText: string;
  hometownText: string;
  hasMeta: boolean;
  canCopyNumberId: boolean;
  hobbyGroups: HobbyGroup[];
  hasHobbies: boolean;
  fullGenderText: string;
  fullAgeText: string;
  fullMbtiText: string;
  fullHometownText: string;
  heightText: string;
  weightText: string;
  fullHobbyGroups: HobbyGroup[];
  signatureText: string;
  sincerityPercent: number;
}

const EMPTY_VIEW: ProfileView = {
  genderText: '',
  ageText: '',
  hometownText: '',
  hasMeta: false,
  canCopyNumberId: false,
  hobbyGroups: [],
  hasHobbies: false,
  fullGenderText: '未填写',
  fullAgeText: '未填写',
  fullMbtiText: '未填写',
  fullHometownText: '未填写',
  heightText: '',
  weightText: '',
  fullHobbyGroups: [],
  signatureText: '未填写',
  sincerityPercent: 0,
};

function buildView(profile: UserProfileVo): ProfileView {
  const genderText = genderLabel(profile.gender);
  const ageText = profile.age !== null && profile.age !== undefined ? `${profile.age}岁` : '';
  const hometownText = profile.hometown ? `来自：${profile.hometown}` : '';
  const hobbyGroups: HobbyGroup[] = (profile.hobbies ?? [])
    .filter((h) => Array.isArray(h.value) && h.value.length > 0)
    .map((h) => ({ type: h.type, tagName: h.tagName, name: h.name, values: h.value }));
  const byType = new Map<number, string[]>();
  for (const hobby of profile.hobbies ?? []) {
    if (Array.isArray(hobby.value)) byType.set(hobby.type, hobby.value);
  }
  const fullHobbyGroups: HobbyGroup[] = HOBBY_CATEGORIES.map((category) => ({
    type: category.type,
    tagName: category.tagName,
    name: category.name,
    values: byType.get(category.type) ?? [],
  }));
  const heightText = profile.showInfo
    ? (typeof profile.height === 'number' ? `${profile.height}cm` : '未填写')
    : '';
  const weightText = profile.showInfo
    ? (typeof profile.weight === 'number' ? `${profile.weight}kg` : '未填写')
    : '';
  const rawSincerity = Number(profile.sincerity);
  const sincerityPercent = Number.isFinite(rawSincerity)
    ? Math.max(0, Math.min(100, Math.round(rawSincerity)))
    : 0;
  return {
    genderText,
    ageText,
    hometownText,
    hasMeta: !!(genderText || ageText || profile.mbti || hometownText),
    canCopyNumberId: profile.numberIdVisible && !!profile.numberId && !profile.numberId.includes('*'),
    hobbyGroups,
    hasHobbies: hobbyGroups.length > 0,
    fullGenderText: genderText || '未填写',
    fullAgeText: ageText || '未填写',
    fullMbtiText: profile.mbti || '未填写',
    fullHometownText: profile.hometown || '未填写',
    heightText,
    weightText,
    fullHobbyGroups,
    signatureText: profile.signature && profile.signature.trim() ? profile.signature : '未填写',
    sincerityPercent,
  };
}

Page({
  data: {
    ...themePageInitData(),
    navTop: 0,
    navHeight: 44,
    navRight: 12,
    showNavInfo: false,
    moreVisible: false,
    fullProfileVisible: false,
    userId: '',
    profile: null as UserProfileVo | null,
    view: EMPTY_VIEW,
    posts: [] as PostVo[],
    page: 1,
    pageSize: 20,
    hasMore: true,
    loading: true,
    loadingMore: false,
    followLoading: false,
    blocking: false,
    loadFailed: false,
    reportSheetVisible: false, // P13 返工：举报弹层显隐（供宿主按需避让原生组件）
  },

  themeUnsubscribe: null as (() => void) | null,
  navObserver: null as WechatMiniprogram.IntersectionObserver | null,

  onLoad(options: { id?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    const layout = getNavigationLayout();
    let userId = '';
    try {
      userId = decodeURIComponent(options.id ?? '').trim();
    } catch {
      // Invalid route input is handled by the error state.
    }
    this.setData({ ...layout, userId });
  },

  onReady() {
    if (this.data.profile) this.setupNavObserver();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    this.navObserver?.disconnect();
    this.navObserver = null;
  },

  onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    this.loadPage();
  },

  // P18-5 头部滚出后导航显示头像+昵称（IntersectionObserver，状态变更才 setData）
  setupNavObserver() {
    if (this.navObserver) return;
    try {
      const observer = wx.createIntersectionObserver(this);
      observer.relativeToViewport({ top: -40 }).observe('.head-info', (res) => {
        const show = res.intersectionRatio <= 0;
        if (show !== this.data.showNavInfo) this.setData({ showNavInfo: show });
      });
      this.navObserver = observer;
    } catch {
      this.navObserver = null;
    }
  },

  async loadPage() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (!this.data.userId) {
      this.setData({ loading: false, loadFailed: true });
      return;
    }
    this.setData({
      loading: true,
      loadFailed: false,
      posts: [],
      page: 1,
      hasMore: true,
    });
    try {
      const profile = await getUserProfile(this.data.userId, 1, this.data.pageSize);
      this.setData({
        profile,
        view: buildView(profile),
        posts: profile.posts.list,
        page: 1,
        hasMore: profile.posts.list.length < profile.posts.total,
      }, () => {
        this.setupNavObserver();
      });
    } catch {
      this.setData({ loadFailed: true });
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  onPullDownRefresh() {
    this.loadPage();
  },

  onReachBottom() {
    this.loadMore();
  },

  async loadMore() {
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore || !this.data.profile) return;
    this.setData({ loadingMore: true });
    try {
      const nextPage = this.data.page + 1;
      const profile = await getUserProfile(this.data.userId, nextPage, this.data.pageSize);
      const posts = [...this.data.posts, ...profile.posts.list];
      this.setData({
        profile: {
          ...this.data.profile,
          following: profile.following,
          followerCount: profile.followerCount,
          followingCount: profile.followingCount,
          postCount: profile.postCount,
        },
        posts,
        page: nextPage,
        hasMore: posts.length < profile.posts.total,
      });
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  onBack() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/square/index' });
  },

  noop() {
    // 阻止浮层/遮罩事件冒泡与滚动穿透
  },

  async toggleFollow() {
    const profile = this.data.profile;
    if (!profile || profile.isSelf || profile.blocked || this.data.followLoading) return;
    this.setData({ followLoading: true });
    try {
      const result = await toggleFollow(profile.userId);
      this.setData({
        'profile.following': result.following,
        'profile.followerCount': Math.max(
          0,
          profile.followerCount + (result.following ? 1 : -1),
        ),
      });
      wx.showToast({ title: result.following ? '已关注' : '已取消关注', icon: 'none' });
    } catch {
      /* request 层已 toast（如被拉黑 70011） */
    } finally {
      this.setData({ followLoading: false });
    }
  },

  copyNumberId() {
    const profile = this.data.profile;
    if (!profile || !this.data.view.canCopyNumberId) return;
    wx.setClipboardData({ data: profile.numberId });
  },

  toVisitorList() {
    if (!this.data.profile?.isSelf) return;
    wx.navigateTo({ url: '/pages/profile/visitors/index' });
  },

  goEdit() {
    wx.navigateTo({ url: '/pages/settings/account/index' });
  },

  openVisitorsHome(e: WechatMiniprogram.TouchEvent) {
    if (!this.data.profile?.isSelf) return;
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/user-profile/index?id=${encodeURIComponent(id)}` });
  },

  // P18-5 more 浮层（页内浮层替代 wx.showActionSheet；与完整资料弹层 / report-sheet 互斥）
  openMore() {
    const profile = this.data.profile;
    if (!profile || profile.isSelf || this.data.blocking) return;
    this.setData({
      moreVisible: !this.data.moreVisible,
      fullProfileVisible: false,
    });
  },

  closeMore() {
    if (!this.data.moreVisible) return;
    this.setData({ moreVisible: false });
  },

  onMoreAction(e: WechatMiniprogram.TouchEvent) {
    const action = String(e.currentTarget.dataset.action ?? '');
    const profile = this.data.profile;
    this.setData({ moreVisible: false });
    if (!profile) return;
    if (action === 'report') this.openReportSheet('举报用户', profile.userId);
    else if (action === 'unblock') this.doUnblock();
    else if (action === 'block') this.doBlock();
  },

  // P18-5 他人视角「查看完整资料」页内底部弹层
  openFullProfile() {
    const profile = this.data.profile;
    if (!profile || profile.blocked) return;
    this.setData({ fullProfileVisible: true, moreVisible: false });
  },

  closeFullProfile() {
    if (!this.data.fullProfileVisible) return;
    this.setData({ fullProfileVisible: false });
  },

  // P13 举报用户（统一举报原因弹层）
  openReportSheet(title: string, userId: string) {
    this.pendingReportUserId = userId;
    this.setData({ moreVisible: false, fullProfileVisible: false });
    const sheet = this.selectComponent('#reportSheet') as unknown as ReportSheetInstance | null;
    if (sheet) void sheet.open({ title });
  },

  pendingReportUserId: '',

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    const visible = e.detail.visible === true;
    if (visible) {
      this.setData({ reportSheetVisible: true, moreVisible: false, fullProfileVisible: false });
    } else {
      this.setData({ reportSheetVisible: false });
    }
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<ReportSubmitDetail>) {
    const userId = this.pendingReportUserId;
    this.pendingReportUserId = '';
    if (!userId) return;
    try {
      await reportUser(userId, e.detail);
      wx.showToast({ title: '已举报，平台将核实', icon: 'success' });
    } catch {
      /* toast */
    }
  },

  doBlock() {
    const profile = this.data.profile;
    if (!profile) return;
    wx.showModal({
      title: '拉黑该用户',
      content: '拉黑后对方将无法关注你，也无法查看你的主页详情与动态。',
      confirmText: '拉黑',
      confirmColor: '#F53F3F',
      success: async (r) => {
        if (!r.confirm) return;
        this.setData({ blocking: true });
        try {
          await blockUser(profile.userId);
          wx.showToast({ title: '已拉黑', icon: 'none' });
          await this.loadPage();
        } catch {
          /* toast */
        } finally {
          this.setData({ blocking: false });
        }
      },
    });
  },

  doUnblock() {
    const profile = this.data.profile;
    if (!profile) return;
    wx.showModal({
      title: '取消拉黑',
      content: '取消拉黑后对方可以重新关注你并查看你的主页。',
      confirmText: '确定',
      success: async (r) => {
        if (!r.confirm) return;
        this.setData({ blocking: true });
        try {
          await unblockUser(profile.userId);
          wx.showToast({ title: '已取消拉黑', icon: 'none' });
          await this.loadPage();
        } catch {
          /* toast */
        } finally {
          this.setData({ blocking: false });
        }
      },
    });
  },

  // P0-26 相册预览：点任一图放大浏览整本相册
  onPreviewPhoto(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string;
    const photos = this.data.profile?.photos ?? [];
    if (!url || photos.length === 0) return;
    wx.previewImage({ current: url, urls: photos });
  },

  async onLike(e: WechatMiniprogram.CustomEvent) {
    const { id } = e.detail as { id: string };
    const index = this.data.posts.findIndex((post) => post.id === id);
    if (index < 0) return;
    const post = this.data.posts[index];
    const nextLiked = !post.liked;
    this.setData({
      [`posts[${index}].liked`]: nextLiked,
      [`posts[${index}].likeCount`]: Math.max(0, post.likeCount + (nextLiked ? 1 : -1)),
    });
    try {
      const result = await toggleLike(id);
      this.setData({
        [`posts[${index}].liked`]: result.liked,
        [`posts[${index}].likeCount`]: result.likeCount,
      });
    } catch {
      this.setData({
        [`posts[${index}].liked`]: post.liked,
        [`posts[${index}].likeCount`]: post.likeCount,
      });
    }
  },
});
