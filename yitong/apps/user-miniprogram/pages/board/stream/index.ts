import type { AppInstance } from '../../../app';
import { listBoardMedia, type BoardPostsSort } from '../../../services/board';
import type { PostVo } from '../../../services/confession';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';

// P24-10 版块媒体流：images/video 非空的公开帖双列卡片流（热门/最新游标分页），
// 复用版块帖子流口径与统一主题；点击进入帖子详情。
interface MediaCardView {
  id: string;
  cover: string;
  hasCover: boolean;
  isVideo: boolean;
  badge: string;
  content: string;
  nickname: string;
  avatarUrl: string;
  hasAvatar: boolean;
  avatarText: string;
  likeCount: number;
  commentCount: number;
  isAnonymous: boolean;
}

function toMediaCardView(post: PostVo): MediaCardView {
  const isAnon = !!post.isAnonymous;
  const nickname = post.authorNickname || '匿名用户';
  const avatarUrl = isAnon ? '' : (post.authorAvatarUrl || '');
  const images = post.images || [];
  const isVideo = !!post.videoUrl;
  const cover = images.length > 0 ? images[0]! : (post.videoCover || '');
  const imgCount = images.length;
  const badge = isVideo ? '▶ 视频' : imgCount > 1 ? `${imgCount} 图` : '';
  return {
    id: post.id,
    cover,
    hasCover: !!cover,
    isVideo,
    badge,
    content: post.content || '',
    nickname,
    avatarUrl,
    hasAvatar: !!avatarUrl,
    avatarText: nickname.slice(0, 1) || '?',
    likeCount: post.likeCount || 0,
    commentCount: post.commentCount || 0,
    isAnonymous: isAnon,
  };
}

Page({
  data: {
    ...themePageInitData(),
    boardId: '',
    boardName: '',
    sort: 'hot' as BoardPostsSort,
    list: [] as MediaCardView[],
    nextCursor: null as string | null,
    hasMore: true,
    loading: false,
    loaded: false,
    anonymousContentEnabled: false,
    refreshing: false, // P29 scroll-view 下拉刷新受控态
  },

  themeUnsubscribe: null as (() => void) | null,
  reqSeq: 0,
  destroyed: false,

  onLoad(query: Record<string, string | undefined>) {
    this.themeUnsubscribe = bindThemePage(this);
    let boardName = '';
    try {
      boardName = query.boardName ? decodeURIComponent(query.boardName) : '';
    } catch {
      boardName = query.boardName ?? '';
    }
    this.setData({ boardId: query.boardId ?? '', boardName });
    const app = getApp<AppInstance>();
    bindAnonymousContentVisibility(this, (enabled) => {
      this.updateAnonymousContentVisibility(enabled);
    });
    void app.getAnonymousContentVisibility().then((enabled) => {
      this.updateAnonymousContentVisibility(enabled);
    }).catch(() => {});
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    getApp<AppInstance>().syncThemeChrome();
    void this.reload();
  },

  onUnload() {
    this.destroyed = true;
    unbindAnonymousContentVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    const list = enabled ? this.data.list : this.data.list.filter((item) => !item.isAnonymous);
    this.setData({ anonymousContentEnabled: enabled, list });
  },

  switchSort(e: WechatMiniprogram.TouchEvent) {
    const sort = e.currentTarget.dataset.sort as BoardPostsSort;
    if (sort !== 'hot' && sort !== 'latest') return;
    if (sort === this.data.sort) return;
    this.setData({ sort });
    void this.reload();
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.reload();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // scroll-view bindscrolltolower 触底加载
  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) void this.loadMore();
  },

  async reload() {
    this.reqSeq += 1;
    this.setData({ list: [], nextCursor: null, hasMore: true, loaded: false });
    await this.loadMore();
  },

  async loadMore() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) {
      this.setData({ loading: false, loaded: true });
      wx.stopPullDownRefresh();
      return;
    }
    const seq = ++this.reqSeq;
    const sort = this.data.sort;
    this.setData({ loading: true });
    try {
      const res = await listBoardMedia({
        boardId: this.data.boardId || undefined,
        sort,
        cursor: this.data.nextCursor ?? undefined,
        limit: 20,
        communityId: app.globalData.activeCommunityId || undefined,
      });
      if (this.destroyed || seq !== this.reqSeq || sort !== this.data.sort) return;
      const views = res.list
        .filter((post) => this.data.anonymousContentEnabled || !post.isAnonymous)
        .map(toMediaCardView);
      this.setData({
        list: [...this.data.list, ...views],
        nextCursor: res.nextCursor,
        hasMore: res.hasMore,
        loaded: true,
      });
    } catch {
      if (!this.destroyed && seq === this.reqSeq) this.setData({ loaded: true });
    } finally {
      if (!this.destroyed && seq === this.reqSeq) this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  goDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },
});
