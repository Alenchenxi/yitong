import type { AppInstance } from '../../../app';
import {
  listBoardGroups,
  getBoardGroupBoards,
  listBoardGroupPosts,
  type BoardGroupVo,
  type BoardVo,
  type BoardPostsSort,
  type SubBoardVo,
} from '../../../services/board';
import type { PostVo } from '../../../services/confession';
import { reportShareTask } from '../../../services/points';
import { getNavigationLayout } from '../../../utils/navigation';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';

// P17 版块分类页（严格对齐逆向 packagesBlock/blockGroupIndex）：
// 沉浸式封面 + 透明导航（返回/分享/搜索）+ 圆形 logo 叠封面 + 版块名/帖子数/简介两行折叠展开 +
// 吸顶筛选条（热门/最新、只看本校 switch + 提示气泡、分区 chips、版块话题 chips、子版块 chips）+
// 双列瀑布流帖子流 + 空态/加载 + 底部居中上凸 FAB（发帖）。
// 数据复用现有 /board 读接口；帖子流走 P17 新增 GET /board/groups/:id/posts。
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
  };
}

function sumBoardsPostCount(boards: BoardVo[]): number {
  return boards.reduce((sum, b) => sum + (b.postCount || 0), 0);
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
    // 分区 + 头部
    groups: [] as BoardGroupVo[],
    activeGroupId: '',
    groupName: '版块',
    groupIntro: '',
    groupPostCount: 0,
    logoText: '版',
    introHasMore: false,
    introExpanded: false,
    // 筛选条
    boards: [] as BoardVo[],
    topicChips: [] as ChipVo[],
    selectedTopicId: '',
    selectedTopicName: '',
    subTopicChips: [] as ChipVo[],
    selectedSubTopicId: '',
    sort: 'latest' as BoardPostsSort,
    onlyLocal: true,
    showLocalTip: false,
    // 帖子流（瀑布流）
    posts: [] as WaterfallPostView[],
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
  _groupSeq: 0,
  _postsSeq: 0,
  _initialGroupId: '',
  _tipTimer: null as ReturnType<typeof setTimeout> | null,
  _localTipShown: false,

  onLoad(options?: { groupId?: string }) {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this._initialGroupId = options?.groupId || '';
    const layout = getNavigationLayout();
    this.setData({ ...layout, coverHeightPx: layout.navTop + layout.navHeight + 80 });
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });
    // P1-3 匿名内容开关：绑定动态刷新 + 拉取最新开关状态
    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.updateAnonymousContentVisibility(enabled);
      if (changed && this.data.activeGroupId) void this.reloadPosts();
    });
    void app.getAnonymousContentVisibility().then((enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.updateAnonymousContentVisibility(enabled);
      if (changed && this.data.activeGroupId) void this.reloadPosts();
    }).catch(() => {});
    void this.loadGroups();
  },

  onHide() {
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
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    this.setData({
      anonymousContentEnabled: enabled,
      posts: enabled ? this.data.posts : this.data.posts.filter((post) => !post.isAnonymous),
    });
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      if (this.data.activeGroupId) {
        await this.loadGroupBoards(this.data.activeGroupId);
      } else {
        await this.loadGroups();
      }
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // P29 scroll-view 内滚：切换分区/话题/排序/筛选后回到顶部（0/0.01 交替确保重复触发）
  scrollPostsToTop() {
    this.setData({ postsScrollTop: this.data.postsScrollTop === 0 ? 0.01 : 0 });
  },

  // scroll-view bindscrolltolower 触底加载
  onReachBottom() {
    void this.loadPosts();
  },

  async loadGroups() {
    this.setData({ loading: true, loadFailed: false });
    try {
      const groups = await listBoardGroups();
      if (groups.length === 0) {
        this.setData({ groups: [], loading: false, boards: [], posts: [], topicChips: [] });
        return;
      }
      const preferred = this._initialGroupId && groups.some((g) => g.id === this._initialGroupId)
        ? this._initialGroupId
        : (groups.some((g) => g.id === this.data.activeGroupId) ? this.data.activeGroupId : groups[0]!.id);
      this.setData({ groups, activeGroupId: preferred });
      await this.loadGroupBoards(preferred);
    } catch {
      this.setData({ loading: false, loadFailed: true, postsFailed: true, hasMore: false, posts: [] });
    }
  },

  /** 加载分区头部 + 版块话题 chips，随后重拉帖子流 */
  async loadGroupBoards(groupId: string) {
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    const seq = ++this._groupSeq;
    this.setData({ loading: true, loadFailed: false });
    try {
      const res = await getBoardGroupBoards(groupId, communityId);
      if (seq !== this._groupSeq) return;
      const name = res.group.name || '版块';
      const rawIntro = res.group.intro || '';
      const intro = rawIntro || '暂无简介';
      const postCount = res.group.postCount ?? sumBoardsPostCount(res.boards);
      const topicChips: ChipVo[] = [{ id: '', name: '全部' }].concat(
        res.boards.map((b) => ({ id: b.id, name: b.name })),
      );
      this.setData({
        activeGroupId: groupId,
        groupName: name,
        groupIntro: intro,
        groupPostCount: postCount,
        logoText: name.slice(0, 1) || '版',
        introHasMore: rawIntro.includes('\n') || rawIntro.length > 32,
        introExpanded: false,
        boards: res.boards,
        topicChips,
        selectedTopicId: '',
        selectedTopicName: '',
        subTopicChips: [],
        selectedSubTopicId: '',
        loading: false,
      });
      await this.reloadPosts();
      this.maybeShowLocalTip();
    } catch {
      if (seq !== this._groupSeq) return;
      this.setData({ loading: false, loadFailed: true, postsFailed: true, hasMore: false, posts: [] });
    }
  },

  maybeShowLocalTip() {
    if (this._localTipShown) return;
    this._localTipShown = true;
    try {
      if (wx.getStorageSync('yt_board_local_tip_shown')) return;
      wx.setStorageSync('yt_board_local_tip_shown', 1);
    } catch {
      // storage 异常不阻塞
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

  async reloadPosts() {
    this._postsSeq += 1;
    this.setData({
      posts: [],
      nextCursor: null,
      hasMore: true,
      postsFailed: false,
      postsLoading: false,
    });
    await this.loadPosts();
  },

  async loadPosts() {
    if (this.data.postsLoading || !this.data.hasMore || !this.data.activeGroupId) return;
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    const seq = ++this._postsSeq;
    this.setData({ postsLoading: true });
    try {
      const res = await listBoardGroupPosts(this.data.activeGroupId, {
        cursor: this.data.nextCursor ?? undefined,
        limit: 20,
        communityId,
        sort: this.data.sort,
        topicId: this.data.selectedTopicId || undefined,
        subTopicId: this.data.selectedSubTopicId || undefined,
        onlyLocal: this.data.onlyLocal,
      });
      if (seq !== this._postsSeq) return;
      const visibleList = this.data.anonymousContentEnabled
        ? res.list
        : res.list.filter((post) => !post.isAnonymous);
      this.setData({
        posts: [...this.data.posts, ...visibleList.map(toWaterfallView)],
        nextCursor: res.nextCursor,
        hasMore: res.hasMore,
        postsFailed: false,
      });
    } catch {
      if (seq !== this._postsSeq) return;
      if (this.data.posts.length === 0) this.setData({ postsFailed: true, hasMore: false });
    } finally {
      if (seq === this._postsSeq) this.setData({ postsLoading: false });
    }
  },

  onSwitchGroup(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id || id === this.data.activeGroupId) return;
    this.closeLocalTip();
    this.setData({ activeGroupId: id });
    this.scrollPostsToTop();
    void this.loadGroupBoards(id);
  },

  onTapTopic(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id === this.data.selectedTopicId) return;
    const board = this.data.boards.find((b) => b.id === id);
    const children: SubBoardVo[] = board?.children ?? [];
    const subTopicChips: ChipVo[] = children.length > 0
      ? [{ id: '', name: '全部' }].concat(children.map((c) => ({ id: c.id, name: c.name })))
      : [];
    this.setData({
      selectedTopicId: id || '',
      selectedTopicName: board?.name || '',
      selectedSubTopicId: '',
      subTopicChips,
    });
    this.scrollPostsToTop();
    void this.reloadPosts();
  },

  /** P17 保留版块页（blockIndex）入口：选中版块话题后可进入该版块详情页 */
  goSelectedBoard() {
    const boardId = this.data.selectedTopicId;
    const boardName = this.data.selectedTopicName;
    if (!boardId) return;
    wx.navigateTo({
      url: `/pages/board/board/index?boardId=${encodeURIComponent(boardId)}&boardName=${encodeURIComponent(boardName)}&groupId=${encodeURIComponent(this.data.activeGroupId)}`,
    });
  },

  onTapSubTopic(e: WechatMiniprogram.TouchEvent) {
    const id = (e.currentTarget.dataset.id as string) || '';
    if (id === this.data.selectedSubTopicId) return;
    this.setData({ selectedSubTopicId: id });
    this.scrollPostsToTop();
    void this.reloadPosts();
  },

  onChangeSort(e: WechatMiniprogram.TouchEvent) {
    const sort = e.currentTarget.dataset.sort as string;
    if (sort !== 'hot' && sort !== 'latest') return;
    if (this.data.sort === sort) return;
    this.setData({ sort });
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
    if (!this.data.introHasMore && !this.data.introExpanded) return;
    this.setData({ introExpanded: !this.data.introExpanded });
  },

  retryLoad() {
    const shouldReloadGroups = this.data.loadFailed || !this.data.activeGroupId;
    // 先复位失败态并进入加载态，避免加载中与失败块/空态短暂共存
    this.setData({ postsFailed: false, loadFailed: false, loading: true });
    if (shouldReloadGroups) {
      void this.loadGroups();
      return;
    }
    void this.loadGroupBoards(this.data.activeGroupId);
  },

  onBack() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/square/index' });
  },

  onSearch() {
    const keyword = this.data.groupName && this.data.groupName !== '版块' ? this.data.groupName : '';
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

  onPublish() {
    const boardId = this.data.selectedTopicId;
    const boardName = this.data.selectedTopicName;
    wx.navigateTo({
      url: boardId
        ? `/pages/post-create/index?boardId=${encodeURIComponent(boardId)}&boardName=${encodeURIComponent(boardName)}`
        : '/pages/post-create/index',
    });
  },

  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const name = this.data.groupName || '版块';
    return {
      title: `温州大学校园墙-${name}`,
      path: this.data.activeGroupId
        ? `/pages/board/classify/index?groupId=${encodeURIComponent(this.data.activeGroupId)}`
        : '/pages/board/classify/index',
    };
  },
});
