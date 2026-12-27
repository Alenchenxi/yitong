import type { AppInstance } from '../../../app';
import {
  getBoardDetail,
  listBoardPosts,
  toggleBoardFollow,
  type BoardDetailVo,
  type BoardPostsSort,
} from '../../../services/board';
import { toggleLike, type PostVo } from '../../../services/confession';
import { reportShareTask } from '../../../services/points';
import { getNavigationLayout } from '../../../utils/navigation';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';

// P17 版块页（严格对齐逆向 packagesBlock/blockIndex）：
// 沉浸式封面 + 透明导航（返回/分享/搜索）+ 圆形 logo 叠封面 + 版块名/关注按钮/帖子数+关注数/简介两行折叠展开 +
// 吸顶筛选条（热门/最新、只看本校 switch + 提示气泡、子版块 chips 含「全部」）+ 列表/瀑布流（闲置交易分组）+ 空态/加载 +
// 底部居中上凸 FAB（发帖）。关注复用 Favorite(targetType=board_follow)；只看本校走 onlyLocal 参数。
type ChipVo = { id: string; name: string };

interface WaterfallPostView {
  id: string;
  cover: string;
  hasCover: boolean;
  isVideo: boolean;
  content: string;
  avatarUrl: string;
  hasAvatar: boolean;
  avatarText: string;
  nickname: string;
  commentCount: number;
  isAnonymous: boolean;
  isSold: boolean; // P22 W2 闲置交易：已售出标记（置灰）
}

function toWaterfallView(post: PostVo): WaterfallPostView {
  const isAnon = !!post.isAnonymous;
  const nickname = post.authorNickname || '匿名用户';
  const avatarUrl = isAnon ? '' : (post.authorAvatarUrl || '');
  const cover = post.images && post.images.length > 0
    ? post.images[0]!
    : (post.videoCover || '');
  return {
    id: post.id,
    cover,
    hasCover: !!cover,
    isVideo: !!post.videoUrl,
    content: post.content || '',
    avatarUrl,
    hasAvatar: !!avatarUrl,
    avatarText: nickname.slice(0, 1) || '?',
    nickname,
    commentCount: post.commentCount || 0,
    isAnonymous: isAnon,
    isSold: post.tradeStatus === 'SOLD',
  };
}

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    navTop: 0,
    navHeight: 44,
    navRight: 12,
    coverHeightPx: 160,
    boardId: '',
    boardName: '版块',
    board: null as BoardDetailVo | null,
    groupId: '',
    groupName: '',
    logoText: '版',
    introHasMore: false,
    introExpanded: false,
    followed: false,
    userCount: 0,
    followLoading: false,
    // 筛选
    sort: 'hot' as BoardPostsSort,
    onlyLocal: true,
    showLocalTip: false,
    selectedChildId: '',
    subChips: [] as ChipVo[],
    waterFull: false,
    // 帖子流
    posts: [] as PostVo[],
    waterfallPosts: [] as WaterfallPostView[],
    nextCursor: null as string | null,
    hasMore: true,
    postsLoading: false,
    postsFailed: false,
    loading: false,
    loadFailed: false,
    anonymousContentEnabled: false,
    refreshing: false, // P29 scroll-view 下拉刷新受控态
    postsScrollTop: 0, // P29 scroll-view 切换筛选后回到顶部
  },

  themeUnsubscribe: null as (() => void) | null,
  _postsRequestSeq: 0,
  _tipTimer: null as ReturnType<typeof setTimeout> | null,
  _followTipTimer: null as ReturnType<typeof setTimeout> | null,
  _localTipShown: false,

  onLoad(options: { boardId?: string; boardName?: string; groupId?: string }) {
    const boardId = options.boardId || '';
    const rawBoardName = options.boardName || '';
    let boardName = '版块';
    try {
      boardName = rawBoardName ? decodeURIComponent(rawBoardName) : '版块';
    } catch {
      boardName = rawBoardName || '版块';
    }
    const layout = getNavigationLayout();
    this.setData({
      ...layout,
      coverHeightPx: layout.navTop + layout.navHeight + 80,
      boardId,
      boardName,
      logoText: boardName.slice(0, 1) || '版',
      groupId: options.groupId || '',
      waterFull: (options.groupId || '') === 'bg_xianzhi' || boardId.startsWith('bd_xz_'),
    });
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });
    if (boardId) {
      // P1-3 匿名内容开关：绑定动态刷新 + 拉取最新开关状态
      bindAnonymousContentVisibility(this, (enabled) => {
        const changed = enabled !== this.data.anonymousContentEnabled;
        this.updateAnonymousContentVisibility(enabled);
        if (changed) void this.reloadPosts();
      });
      void app.getAnonymousContentVisibility().then((enabled) => {
        const changed = enabled !== this.data.anonymousContentEnabled;
        this.updateAnonymousContentVisibility(enabled);
        if (changed) void this.reloadPosts();
      }).catch(() => {});
      void this.loadDetail();
      void this.reloadPosts();
    }
  },

  onShow() {
    this.scheduleFollowTip();
  },

  onHide() {
    this.clearFollowTipTimer();
    if (this._tipTimer) {
      clearTimeout(this._tipTimer);
      this._tipTimer = null;
    }
    if (this.data.showLocalTip) this.setData({ showLocalTip: false });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    unbindAnonymousContentVisibility(this);
    if (this._tipTimer) {
      clearTimeout(this._tipTimer);
      this._tipTimer = null;
    }
    this.clearFollowTipTimer();
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    const posts = enabled ? this.data.posts : this.data.posts.filter((post) => !post.isAnonymous);
    const waterfallPosts = enabled
      ? this.data.waterfallPosts
      : this.data.waterfallPosts.filter((post) => !post.isAnonymous);
    this.setData({ anonymousContentEnabled: enabled, posts, waterfallPosts });
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      if (this.data.boardId) {
        await Promise.all([this.loadDetail(), this.reloadPosts()]);
      }
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // P29 scroll-view 内滚：切换排序/子版块/筛选后回到顶部（0/0.01 交替确保重复触发）
  scrollPostsToTop() {
    this.setData({ postsScrollTop: this.data.postsScrollTop === 0 ? 0.01 : 0 });
  },

  // scroll-view bindscrolltolower 触底加载
  onReachBottom() {
    void this.loadMorePosts();
  },

  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const name = this.data.boardName || '版块';
    const boardId = this.data.boardId;
    return {
      title: `温州大学校园墙-${name}版`,
      path: boardId
        ? `/pages/board/board/index?boardId=${encodeURIComponent(boardId)}&boardName=${encodeURIComponent(name)}`
        : '/pages/square/index',
    };
  },

  async loadDetail() {
    if (!this.data.boardId) return;
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    this.setData({ loading: true, loadFailed: false });
    try {
      const board = await getBoardDetail(this.data.boardId, communityId);
      const rawIntro = board.intro || '';
      const subChips: ChipVo[] = [{ id: '', name: '全部' }].concat(
        board.children.map((c) => ({ id: c.id, name: c.name })),
      );
      const waterFull = board.groupId === 'bg_xianzhi' || board.id.startsWith('bd_xz_');
      this.setData({
        board,
        boardName: board.name,
        groupId: board.groupId,
        groupName: board.groupName,
        logoText: board.name.slice(0, 1) || '版',
        loading: false,
        subChips,
        followed: board.followed,
        userCount: board.userCount,
        introHasMore: rawIntro.includes('\n') || rawIntro.length > 32,
        introExpanded: false,
        waterFull,
      });
      this.scheduleFollowTip();
    } catch {
      this.setData({ loading: false, loadFailed: true });
    }
  },

  retryLoad() {
    void this.loadDetail();
    void this.reloadPosts();
  },

  async reloadPosts() {
    this._postsRequestSeq += 1;
    this.setData({
      posts: [],
      waterfallPosts: [],
      nextCursor: null,
      hasMore: true,
      postsFailed: false,
      postsLoading: false,
    });
    await this.loadMorePosts();
  },

  async loadMorePosts() {
    if (this.data.postsLoading || !this.data.hasMore || !this.data.boardId) return;
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    const seq = ++this._postsRequestSeq;
    this.setData({ postsLoading: true });
    try {
      const res = await listBoardPosts(this.data.boardId, {
        cursor: this.data.nextCursor ?? undefined,
        limit: 20,
        communityId,
        sort: this.data.sort,
        childId: this.data.selectedChildId || undefined,
        onlyLocal: this.data.onlyLocal,
      });
      if (seq !== this._postsRequestSeq) return;
      const visibleList = this.data.anonymousContentEnabled
        ? res.list
        : res.list.filter((post) => !post.isAnonymous);
      this.setData({
        posts: [...this.data.posts, ...visibleList],
        waterfallPosts: [...this.data.waterfallPosts, ...visibleList.map(toWaterfallView)],
        nextCursor: res.nextCursor,
        hasMore: res.hasMore,
        postsFailed: false,
      });
      this.maybeShowLocalTip();
    } catch {
      if (seq !== this._postsRequestSeq) return;
      if (this.data.posts.length === 0) this.setData({ postsFailed: true, hasMore: false });
    } finally {
      if (seq === this._postsRequestSeq) this.setData({ postsLoading: false });
    }
  },

  maybeShowLocalTip() {
    if (this._localTipShown) return;
    this._localTipShown = true;
    try {
      if (wx.getStorageSync('yt_board_local_tip_shown')) return;
      wx.setStorageSync('yt_board_local_tip_shown', 1);
    } catch {
      // ignore
    }
    this.setData({ showLocalTip: true });
    this._tipTimer = setTimeout(() => {
      this._tipTimer = null;
      this.setData({ showLocalTip: false });
    }, 6000);
  },

  closeLocalTip() {
    if (this._tipTimer) {
      clearTimeout(this._tipTimer);
      this._tipTimer = null;
    }
    this.setData({ showLocalTip: false });
  },

  /** 首次进入 10s 未关注提示（duoduo blockIndex setTipTimer；7 小时内只提示一次） */
  scheduleFollowTip() {
    if (this._followTipTimer || !this.data.board || this.data.followed) return;
    let last = 0;
    try {
      last = Number(wx.getStorageSync('boardTipTime') || 0);
    } catch {
      last = 0;
    }
    if (Date.now() - last < 7 * 60 * 60 * 1000) return;
    this._followTipTimer = setTimeout(() => {
      this._followTipTimer = null;
      if (this.data.followed) return;
      try {
        wx.setStorageSync('boardTipTime', Date.now());
      } catch {
        // ignore
      }
      wx.showModal({
        content: '关注本版块，可以避免错过精彩的内容哦',
        confirmText: '关注',
        cancelText: '放弃',
        confirmColor: this.data.themeColor || '#F9C801',
        success: (res) => {
          if (res.confirm) void this.onToggleFollow();
        },
      });
    }, 10000);
  },

  clearFollowTipTimer() {
    if (this._followTipTimer) {
      clearTimeout(this._followTipTimer);
      this._followTipTimer = null;
    }
  },

  /** 排序切换：热门 / 最新（默认热门） */
  onChangeSort(e: WechatMiniprogram.TouchEvent) {
    const { sort } = e.currentTarget.dataset as { sort?: string };
    if (sort !== 'hot' && sort !== 'latest') return;
    if (this.data.sort === sort) return;
    this.setData({ sort });
    this.scrollPostsToTop();
    void this.reloadPosts();
  },

  onTapSubBoard(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id?: string };
    const nextId = id || '';
    if (nextId === this.data.selectedChildId) return;
    this.setData({ selectedChildId: nextId });
    this.scrollPostsToTop();
    void this.reloadPosts();
  },

  onToggleOnlyLocal() {
    this.closeLocalTip();
    this.setData({ onlyLocal: !this.data.onlyLocal });
    this.scrollPostsToTop();
    void this.reloadPosts();
  },

  toggleIntro() {
    this.setData({ introExpanded: !this.data.introExpanded });
  },

  /** P17 关注/取消关注（Favorite targetType=board_follow） */
  async onToggleFollow() {
    if (!this.data.boardId || this.data.followLoading) return;
    this.setData({ followLoading: true });
    try {
      const res = await toggleBoardFollow(this.data.boardId);
      this.setData({ followed: res.followed, userCount: res.userCount, followLoading: false });
      if (res.followed) this.clearFollowTipTimer();
      wx.showToast({ title: res.followed ? '已关注' : '已取消关注', icon: 'none' });
    } catch {
      this.setData({ followLoading: false });
      wx.showToast({ title: '操作失败，请稍后重试', icon: 'none' });
    }
  },

  onBack() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/square/index' });
  },

  onSearch() {
    const keyword = this.data.boardName && this.data.boardName !== '版块' ? this.data.boardName : '';
    wx.navigateTo({
      url: keyword
        ? `/pages/content-search/index?keyword=${encodeURIComponent(keyword)}`
        : '/pages/content-search/index',
    });
  },

  onTapPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },

  async onLike(e: WechatMiniprogram.CustomEvent) {
    const { id } = e.detail as { id: string };
    const idx = this.data.posts.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const p = this.data.posts[idx]!;
    const nextLiked = !p.liked;
    const nextCount = p.likeCount + (nextLiked ? 1 : -1);
    this.setData({
      [`posts[${idx}].liked`]: nextLiked,
      [`posts[${idx}].likeCount`]: Math.max(0, nextCount),
    });
    try {
      await toggleLike(id);
    } catch {
      this.setData({
        [`posts[${idx}].liked`]: p.liked,
        [`posts[${idx}].likeCount`]: p.likeCount,
      });
    }
  },

  // P24-10 版块运营入口：贡献榜 / 媒体流
  goLeaderboard() {
    if (!this.data.boardId) return;
    wx.navigateTo({
      url: `/pages/board/leaderboard/index?boardId=${encodeURIComponent(this.data.boardId)}&boardName=${encodeURIComponent(this.data.boardName)}`,
    });
  },

  goMediaStream() {
    if (!this.data.boardId) return;
    wx.navigateTo({
      url: `/pages/board/stream/index?boardId=${encodeURIComponent(this.data.boardId)}&boardName=${encodeURIComponent(this.data.boardName)}`,
    });
  },

  onPublish() {
    if (!this.data.boardId) return;
    const childId = this.data.selectedChildId;
    const sub = this.data.subChips.find((c) => c.id === childId);
    const id = childId || this.data.boardId;
    const name = sub ? sub.name : this.data.boardName;
    wx.navigateTo({
      url: `/pages/post-create/index?boardId=${encodeURIComponent(id)}&boardName=${encodeURIComponent(name)}`,
    });
  },
});
