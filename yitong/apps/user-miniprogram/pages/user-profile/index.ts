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
import { genderLabel } from '../../utils/profile';
import type { ReportSheetInstance, ReportSubmitDetail } from '../../services/report';

// P12 个人主页（对齐 duoduo packagesA/homepage）：
// 人气值 / 成就徽章 / VIP 标识 / 最近访客 / 性别年龄 / MBTI / 家乡 / 拉黑 + 保留介绍/标签/相册 + 公开动态。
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
}

const EMPTY_VIEW: ProfileView = {
  genderText: '',
  ageText: '',
  hometownText: '',
  hasMeta: false,
  canCopyNumberId: false,
  hobbyGroups: [],
  hasHobbies: false,
};

function buildView(profile: UserProfileVo): ProfileView {
  const genderText = genderLabel(profile.gender);
  const ageText = profile.age !== null && profile.age !== undefined ? `${profile.age}岁` : '';
  const hometownText = profile.hometown ? `来自：${profile.hometown}` : '';
  const hobbyGroups: HobbyGroup[] = (profile.hobbies ?? [])
    .filter((h) => Array.isArray(h.value) && h.value.length > 0)
    .map((h) => ({ type: h.type, tagName: h.tagName, name: h.name, values: h.value }));
  return {
    genderText,
    ageText,
    hometownText,
    hasMeta: !!(genderText || ageText || profile.mbti || hometownText),
    canCopyNumberId: profile.numberIdVisible && !!profile.numberId && !profile.numberId.includes('*'),
    hobbyGroups,
    hasHobbies: hobbyGroups.length > 0,
  };
}

Page({
  data: {
    ...themePageInitData(),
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

  onLoad(options: { id?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    let userId = '';
    try {
      userId = decodeURIComponent(options.id ?? '').trim();
    } catch {
      // Invalid route input is handled by the error state.
    }
    this.setData({ userId });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    this.loadPage();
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
      });
      wx.setNavigationBarTitle({ title: profile.nickname });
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
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/user-profile/index?id=${encodeURIComponent(id)}` });
  },

  openMore() {
    const profile = this.data.profile;
    if (!profile || profile.isSelf || this.data.blocking) return;
    const items = profile.blockedByMe ? ['举报', '取消拉黑'] : ['举报', '拉黑'];
    wx.showActionSheet({
      itemList: items,
      success: (res) => {
        const item = items[res.tapIndex];
        if (item === '举报') this.openReportSheet(profile.userId);
        else if (item === '取消拉黑') this.doUnblock();
        else if (item === '拉黑') this.doBlock();
      },
    });
  },

  // P13 举报用户（统一举报原因弹层）
  openReportSheet(userId: string) {
    this.pendingReportUserId = userId;
    const sheet = this.selectComponent('#reportSheet') as unknown as ReportSheetInstance | null;
    if (sheet) void sheet.open({ title: '举报用户' });
  },

  pendingReportUserId: '',

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: e.detail.visible === true });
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