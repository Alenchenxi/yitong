import type { AppInstance } from '../../../app';
import { getBoardDetail, listBoardPosts, type BoardDetailVo, type BoardPostsSort } from '../../../services/board';
import { toggleLike } from '../../../services/confession';
import type { PostVo } from '../../../services/confession';

// P0-29 版块页（duoduo pages/classify/board 版式，做实 P0-28 骨架的帖子列表占位）：
// 版块名/介绍/帖子数头部 + 版块帖子流（GET /board/:id/posts，含子版块聚合，游标分页），
// 下拉刷新 + 触底分页 + 空态；帖子卡与广场同款 post-card（内部 onTap 跳表白墙详情）。
// 一致性批 2（阶段 4）：头部「热门/最新」排序（默认热门）、子版块「全部」chips 原位切换
// （setData 重拉，不 redirectTo 跳页）、版块介绍展开/收起、右上角分享（onShareAppMessage）；
// 保留原生导航栏与「＋发帖」入口。
// 表白墙匿名帖（isAnonymous）沿用广场「全部」流口径：PostVo 原样交给 post-card 渲染，
// 匿名内容开关由各独立页控制，本页不重复过滤（服务端只回公开可见帖）。
// 页面根节点 theme-{{theme}}，样式只用 --color-* 变量；无底部固定操作栏（普通页面滚动）。
interface SubChipVo {
  id: string;
  name: string;
}

Page({
  data: {
    theme: 'light' as 'light' | 'dark', // P0-25 主题骨架
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    boardId: '',
    boardName: '版块',
    board: null as BoardDetailVo | null,
    loading: false,
    loadFailed: false,
    // 排序 / 子版块过滤 / 介绍展开
    sort: 'hot' as BoardPostsSort,
    selectedChildId: '', // '' = 全部（版块 + 全部启用子版块聚合）
    subChips: [] as SubChipVo[],
    introHasMore: false,
    introExpanded: false,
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
    // 畸形编码参数兜底：decode 失败退回原始字符串 / 默认「版块」，不抛错中断页面
    const rawBoardName = options.boardName || '';
    let boardName = '版块';
    try {
      boardName = rawBoardName ? decodeURIComponent(rawBoardName) : '版块';
    } catch {
      boardName = rawBoardName || '版块';
    }
    this.setData({ boardId, boardName });
    wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: boardName });
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    // P0-25 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });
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

  /** 版块分享：分享当前版块页（右上角菜单 + 页内分享按钮） */
  onShareAppMessage() {
    const name = this.data.boardName || '版块';
    const boardId = this.data.boardId;
    return {
      title: `${name} - 温州大学校园墙`,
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
      const intro = board.intro || '';
      // 子版块 chips：首位固定「全部」（id 为空 = 不传 childId，服务端聚合全部启用子版块）
      const subChips: SubChipVo[] = [{ id: '', name: '全部' }].concat(
        board.children.map((c) => ({ id: c.id, name: c.name })),
      );
      this.setData({
        board,
        boardName: board.name,
        loading: false,
        subChips,
        introHasMore: intro.includes('\n') || intro.length > 60,
        introExpanded: false,
      });
      wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: board.name });
    } catch {
      this.setData({ loading: false, loadFailed: true });
    }
  },

  retryLoad() {
    void this.loadDetail();
    void this.reloadPosts();
  },

  /** 帖子流：复位重拉（切换排序 / 子版块时原位调用，不跳页） */
  async reloadPosts() {
    // 使在途请求失效，并复位 loading 以便立即发起新请求
    this._postsRequestSeq += 1;
    this.setData({
      posts: [],
      nextCursor: null,
      hasMore: true,
      postsEmpty: false,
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
      });
      // 竞态守卫：只提交最新请求结果（下拉刷新与触底 / 切换排序并发时丢弃过期响应）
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

  /** 排序切换：热门 / 最新（默认热门），原位重拉帖子流 */
  onChangeSort(e: WechatMiniprogram.TouchEvent) {
    const { sort } = e.currentTarget.dataset as { sort?: string };
    if (sort !== 'hot' && sort !== 'latest') return;
    if (this.data.sort === sort) return;
    this.setData({ sort });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    void this.reloadPosts();
  },

  /** 子版块 chip：本页内原位切换（含「全部」，不跳页不重进） */
  onTapSubBoard(e: WechatMiniprogram.TouchEvent) {
    const { id } = e.currentTarget.dataset as { id?: string };
    const nextId = id || '';
    if (nextId === this.data.selectedChildId) return;
    this.setData({ selectedChildId: nextId });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    void this.reloadPosts();
  },

  /** 版块介绍展开 / 收起 */
  toggleIntro() {
    this.setData({ introExpanded: !this.data.introExpanded });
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

  /** P0-30/P3 版块页发布入口：带 boardId 进发帖页（预选本版块；选中子版块时带子版块 id） */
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
