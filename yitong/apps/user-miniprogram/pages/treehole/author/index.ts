import type { AppInstance } from '../../../app';
import {
  getAnonymousToken,
  getAnonAuthor,
  hasAnonToken,
  listAnonAuthorPosts,
  startAnonAuthorChat,
  toggleAnonAuthorFollow,
  toggleAnonPostLike,
  type AnonAuthorVo,
  type AnonPostVo,
} from '../../../services/treehole';
import { formatTime } from '../../../utils/auth';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  bindSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../utils/social-module';

type AuthorView = AnonAuthorVo & { displayTags: string[] };
type AuthorPostView = AnonPostVo & { timeText: string };

Page({
  data: {
    ...themePageInitData(),
    anonId: '',
    author: null as AuthorView | null,
    posts: [] as AuthorPostView[],
    nextCursor: null as string | null,
    hasMore: true,
    loading: true,
    loadingMore: false,
    chatting: false,
    followLoading: false,
    loadFailed: false,
    refreshing: false, // P29 scroll-view 下拉刷新受控态
    socialEnabled: false, // 交友模块开关：控制作者页聊天按钮
  },

  themeUnsubscribe: null as (() => void) | null,

  async onLoad(query: { anonId?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindSocialModuleVisibility(this, (enabled) => {
      this.setData({ socialEnabled: enabled });
    });
    let anonId = '';
    try {
      anonId = decodeURIComponent(query.anonId ?? '').trim();
    } catch {
      // Invalid route input is handled by the empty state below.
    }
    this.setData({ anonId });
    await this.loadPage();
  },

  async loadPage() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (!await requireAnonymousContentVisibility()) return;
    bindAnonymousContentPageGuard(this);
    if (!this.data.anonId) {
      this.setData({ loading: false, loadFailed: true });
      return;
    }
    this.setData({ loading: true, loadFailed: false, posts: [], nextCursor: null, hasMore: true });
    try {
      if (!hasAnonToken()) await getAnonymousToken();
      const author = await getAnonAuthor(this.data.anonId);
      this.setData({
        author: {
          ...author,
          avatar: /^(\/assets\/|https?:)/.test(author.avatar || '') ? author.avatar : null,
          displayTags: [...new Set([...author.personalityTags, ...author.interestTags])],
        },
      });
      await this.loadMore();
    } catch {
      this.setData({ loadFailed: true });
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async loadMore() {
    if (this.data.loadingMore || !this.data.hasMore || !this.data.anonId) return;
    this.setData({ loadingMore: true });
    try {
      const result = await listAnonAuthorPosts(this.data.anonId, this.data.nextCursor ?? undefined);
      const views = result.list.map((post) => ({ ...post, timeText: formatTime(post.createdAt) }));
      this.setData({
        posts: [...this.data.posts, ...views],
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      });
    } catch {
      if (this.data.posts.length === 0) this.setData({ loadFailed: true });
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.loadPage();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // scroll-view bindscrolltolower 触底加载
  onReachBottom() {
    this.loadMore();
  },

  goDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/treehole/detail/index?id=${encodeURIComponent(id)}` });
  },

  async onLike(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const idx = this.data.posts.findIndex((post) => post.id === id);
    if (idx < 0) return;
    const post = this.data.posts[idx];
    const liked = !post.liked;
    this.setData({
      [`posts[${idx}].liked`]: liked,
      [`posts[${idx}].likeCount`]: Math.max(0, post.likeCount + (liked ? 1 : -1)),
    });
    try {
      const result = await toggleAnonPostLike(id);
      this.setData({
        [`posts[${idx}].liked`]: result.liked,
        [`posts[${idx}].likeCount`]: result.likeCount,
      });
    } catch {
      this.setData({
        [`posts[${idx}].liked`]: post.liked,
        [`posts[${idx}].likeCount`]: post.likeCount,
      });
    }
  },

  // P1-34 作者直聊入口（P0-27 握手收敛后的三态处理）：
  // chat/passed → 进入会话；pending → 已发申请（apply 意图），提示对方回复即同意、不跳转；
  // 服务端业务错误（30005 屏蔽等）由 anonRequest 统一 toast 服务端文案，此处不再覆盖。
  async startChat() {
    if (!(await getApp<AppInstance>().getSocialModuleVisibility())) {
      wx.showToast({ title: '交友模块暂未开启', icon: 'none' });
      return;
    }
    if (this.data.chatting || this.data.author?.isSelf) return;
    this.setData({ chatting: true });
    wx.showLoading({ title: '正在进入聊天...', mask: true });
    try {
      const result = await startAnonAuthorChat(this.data.anonId, 'apply');
      if (result.status === 'pending') {
        wx.hideLoading();
        wx.showToast({ title: '已发送私聊申请，对方回复即可开始聊天', icon: 'none' });
        return;
      }
      if (!result.matchId || !result.peerAnonId) {
        wx.hideLoading();
        wx.showToast({ title: '暂时无法发起聊天', icon: 'none' });
        return;
      }
      wx.hideLoading();
      wx.navigateTo({
        url: `/pages/treehole/chat/index?matchId=${encodeURIComponent(result.matchId)}&peerAnonId=${encodeURIComponent(result.peerAnonId)}`,
      });
    } catch {
      // 30016 冷却文案 / 30005 屏蔽等已由 anonRequest toast，这里静默
      wx.hideLoading();
    } finally {
      this.setData({ chatting: false });
    }
  },

  async toggleFollow() {
    if (this.data.followLoading || this.data.author?.isSelf || !this.data.author) return;
    const previous = this.data.author;
    this.setData({ followLoading: true });
    try {
      const result = await toggleAnonAuthorFollow(this.data.anonId);
      this.setData({
        'author.following': result.following,
        'author.followerCount': result.followerCount,
      });
      wx.showToast({ title: result.following ? '已关注' : '已取消关注', icon: 'none' });
    } catch {
      this.setData({ author: previous });
    } finally {
      this.setData({ followLoading: false });
    }
  },
});
