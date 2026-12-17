import type { AppInstance } from '../../../app';
import { getBoardDetail, listBoardPosts, type BoardDetailVo } from '../../../services/board';
import { toggleLike } from '../../../services/confession';
import type { PostVo } from '../../../services/confession';

// P0-29 版块页（duoduo pages/classify/board 版式，做实 P0-28 骨架的帖子列表占位）：
// 版块名/介绍/帖子数头部 + 版块帖子流（GET /board/:id/posts，含子版块聚合，游标分页），
// 下拉刷新 + 触底分页 + 空态；帖子卡与广场同款 post-card（内部 onTap 跳表白墙详情）。
// 表白墙匿名帖（isAnonymous）沿用广场「全部」流口径：PostVo 原样交给 post-card 渲染，
// 匿名内容开关由各独立页控制，本页不重复过滤（服务端只回公开可见帖）。
// 页面根节点 theme-{{theme}}，样式只用 --color-* 变量；无底部固定操作栏（普通页面滚动）。
Page({
  data: {
    theme: 'light' as 'light' | 'dark', // P0-25 主题骨架
    boardId: '',
    boardName: '版块',
    board: null as BoardDetailVo | null,
    loading: false,
    loadFailed: false,
    // P0-29 帖子流状态
    posts: [] as PostVo[],
    nextCursor: null as string | null,
    hasMore: true,
    postsLoading: false,
    postsEmpty: false, // 首屏成功且无帖
    postsFailed: false, // 首屏失败
  },

  themeUnsubscribe: null as (() => void) | null,
  _postsRequestSeq: 0,

  onLoad(options: { boardId?: string; boardName?: string }) {
    const boardId = options.boardId || '';
    const boardName = decodeURIComponent(options.boardName || '版块');
    this.setData({ boardId, boardName });
    wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: boardName });
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    // P0-25 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => this.setData({ theme }));
    if (boardId) {
      void this.loadDetail();
      void this.reloadPosts();
    }
  },

  onUnload() {
    // P0-25 主题订阅解绑
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onPullDownRefresh() {
    const task = this.data.boardId
      ? Promise.all([this.loadDetail(), this.reloadPosts()])
      : Promise.resolve();
    void task.finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    void this.loadMorePosts();
  },

  async loadDetail() {
    if (!this.data.boardId) return;
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    this.setData({ loading: true, loadFailed: false });
    try {
      const board = await getBoardDetail(this.data.boardId, communityId);
      this.setData({ board, boardName: board.name, loading: false });
      wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: board.name });
    } catch {
      this.setData({ loading: false, loadFailed: true });
    }
  },

  retryLoad() {
    void this.loadDetail();
    void this.reloadPosts();
  },

  /** 帖子流：复位重拉（切换子版块 redirectTo 重进本页时走 onLoad） */
  async reloadPosts() {
    this.setData({ posts: [], nextCursor: null, hasMore: true, postsEmpty: false, postsFailed: false });
    await this.loadMorePosts();
  },

  async loadMorePosts() {
    if (this.data.postsLoading || !this.data.hasMore || !this.data.boardId) return;
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    const seq = ++this._postsRequestSeq;
    this.setData({ postsLoading: true });
    try {
      const res = await listBoardPosts(
        this.data.boardId,
        this.data.nextCursor ?? undefined,
        20,
        communityId,
      );
      // 竞态守卫：只提交最新请求结果（下拉刷新与触底并发时丢弃过期响应）
      if (seq !== this._postsRequestSeq) return;
      this.setData({
        posts: [...this.data.posts, ...res.list],
        nextCursor: res.nextCursor,
        hasMore: res.hasMore,
        postsEmpty: this.data.posts.length === 0 && res.list.length === 0,
        postsFailed: false,
      });
    } catch {
      if (seq !== this._postsRequestSeq) return;
      // 首页失败展示失败空态；翻页失败保留已有列表（下次触底重试）
      if (this.data.posts.length === 0) this.setData({ postsFailed: true, hasMore: false });
    } finally {
      if (seq === this._postsRequestSeq) this.setData({ postsLoading: false });
    }
  },

  /** 点赞：表白墙口径（乐观更新 + 失败回滚，与广场 onLike 同构） */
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

  goBack() {
    wx.navigateBack({
      fail: () => wx.reLaunch({ url: '/pages/square/index' }), // 无上级页面时兜底回广场
    });
  },

  /** P0-30 版块页发布入口：带 boardId 进发帖页（预选本版块） */
  onPublish() {
    if (!this.data.boardId) return;
    wx.navigateTo({
      url: `/pages/post-create/index?boardId=${this.data.boardId}&boardName=${encodeURIComponent(this.data.boardName)}`,
    });
  },

  /** 子版块 chip：本页内原位切换（replace 语义用 redirectTo 重进本页） */
  goSubBoard(e: WechatMiniprogram.TouchEvent) {
    const { id, name } = e.currentTarget.dataset as { id: string; name: string };
    if (!id) return;
    wx.redirectTo({
      url: `/pages/board/board/index?boardId=${id}&boardName=${encodeURIComponent(name)}`,
    });
  },
});
