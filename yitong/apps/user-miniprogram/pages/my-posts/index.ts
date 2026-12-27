// P1-08 + P1-11 我的表白墙：6 tab（我的发布/闲置/点赞/收藏/评论/私密）；P31 移除服务端草稿 tab（P24-01 已下线）
import type { AppInstance } from '../../app';
import {
  listMyPosts,
  listMyLikedPosts,
  listMyCommentedPosts,
  listMyPrivate,
  deletePost,
  updatePostTradeStatus,
  type PostVo,
} from '../../services/confession';
import { listAllFavorites } from '../../services/favorite';
import { formatTime } from '../../utils/auth';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import { bindThemePage, themePageInitData } from '../../stores/theme';

type Tab = 'posts' | 'trade' | 'liked' | 'favorites' | 'commented' | 'private';

// P22 W2 闲置交易：列表项预计算展示字段（WXML 零方法调用）
type PostView = PostVo & {
  timeText: string;
  isSold: boolean;
  isTrade: boolean;
  tradeActionText: string;
  tradeStatusText: string;
  isAuditPending: boolean; // P23-06 异步图片审核中
  isAuditRejected: boolean; // P23-06 图片审核未通过
  checked: boolean; // 管理态勾选
};

interface PageData {
  activeTab: Tab;
  posts: PostView[];
  loading: boolean;
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  anonymousContentEnabled: boolean;
  keyword: string;
  manageMode: boolean;
  selectedCount: number;
  allSelected: boolean;
  canManageTab: boolean;
  batchDeleting: boolean;
}

type ManageTab = 'posts' | 'trade' | 'private';
const MANAGE_TABS: ManageTab[] = ['posts', 'trade', 'private'];

function isManageTab(tab: Tab): boolean {
  return (MANAGE_TABS as string[]).includes(tab);
}

function countChecked(posts: PostView[]): { selectedCount: number; allSelected: boolean } {
  const selectedCount = posts.filter((post) => post.checked).length;
  return { selectedCount, allSelected: posts.length > 0 && selectedCount === posts.length };
}

function toViews(arr: PostVo[]): PostView[] {
  return arr.map((p) => {
    const isSold = p.tradeStatus === 'SOLD';
    const isTrade = p.isTrade === true;
    return {
      ...p,
      timeText: formatTime(p.createdAt),
      isSold,
      isTrade,
      tradeActionText: isSold ? '重新上架' : '标记已售出',
      tradeStatusText: isTrade ? (isSold ? '已售出' : '在售') : '',
      isAuditPending: p.status === 'PENDING',
      isAuditRejected: p.status === 'REJECTED',
      checked: false,
    };
  });
}

Page({
  data: {
    ...themePageInitData(),
    activeTab: 'posts',
    posts: [],
    loading: true,
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: true,
    anonymousContentEnabled: false,
    keyword: '',
    manageMode: false,
    selectedCount: 0,
    allSelected: false,
    canManageTab: true,
    batchDeleting: false,
  } as PageData,

  themeUnsubscribe: null as (() => void) | null,
  rawPosts: [] as PostView[], // 未按关键词过滤的原始列表（搜索/管理态基于它派生）

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentVisibility(this, (enabled) => {
      this.updateAnonymousContentVisibility(enabled);
    });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    if (!enabled) {
      this.rawPosts = this.rawPosts.filter((post) => !post.isAnonymous);
    }
    this.setData({ anonymousContentEnabled: enabled });
    this.applyPosts();
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.updateAnonymousContentVisibility(await app.getAnonymousContentVisibility());
    await this.reload();
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as Tab;
    if (tab === this.data.activeTab) return;
    this.setData({
      activeTab: tab,
      manageMode: false,
      canManageTab: isManageTab(tab),
      selectedCount: 0,
      allSelected: false,
    });
    this.reload();
  },

  // 关键词过滤 + 管理态勾选态派生（WXML 零方法调用）
  applyPosts() {
    const kw = this.data.keyword.trim().toLowerCase();
    const checkedMap = new Map<string, boolean>();
    for (const p of this.data.posts) {
      if (p.checked) checkedMap.set(p.id, true);
    }
    const base = this.data.anonymousContentEnabled
      ? this.rawPosts
      : this.rawPosts.filter((post) => !post.isAnonymous);
    const filtered = kw
      ? base.filter((post) => {
          const content = (post.content || '').toLowerCase();
          const board = (post.boardName || '').toLowerCase();
          const author = (post.authorNickname || '').toLowerCase();
          return content.includes(kw) || board.includes(kw) || author.includes(kw);
        })
      : base;
    const posts = filtered.map((post) => {
      const checked = !!checkedMap.get(post.id);
      return checked === post.checked ? post : { ...post, checked };
    });
    this.setData({ posts, ...countChecked(posts) });
  },

  async reload() {
    const tab = this.data.activeTab;
    this.rawPosts = [];
    this.setData({ posts: [], page: 1, total: 0, hasMore: true, loading: true, selectedCount: 0, allSelected: false });
    try {
      let list: PostVo[] = [];
      let total = 0;
      if (tab === 'posts') {
        const r = await listMyPosts();
        list = r.list; total = r.list.length;
      } else if (tab === 'trade') {
        // P22 W2 我的闲置：复用我的发帖接口，按版块归属闲置交易分区筛选（我的闲置轻量管理）
        const r = await listMyPosts();
        list = r.list.filter((post) => post.isTrade === true);
        total = list.length;
      } else if (tab === 'liked') {
        const r = await listMyLikedPosts(1, this.data.pageSize);
        list = r.list; total = r.total;
      } else if (tab === 'commented') {
        const r = await listMyCommentedPosts(1, this.data.pageSize);
        list = r.list; total = r.total;
      } else if (tab === 'private') {
        const r = await listMyPrivate(1, this.data.pageSize);
        list = r.list; total = r.total;
      } else {
        // P31 收藏：使用后端真实卡片数据（标题/作者/首图/收藏时间），不再拼装占位内容
        const favorites = await listAllFavorites('post');
        const visibleFavorites = this.data.anonymousContentEnabled
          ? favorites
          : favorites.filter((favorite) => !favorite.targetAnonymous);
        const favViews: PostView[] = visibleFavorites.map((fav) => ({
          id: fav.targetId,
          circleId: '',
          authorId: '',
          authorNickname: fav.authorName,
          authorAvatarUrl: fav.authorAvatarUrl,
          content: fav.title,
          images: fav.coverUrl ? [fav.coverUrl] : [],
          tags: [],
          isAnonymous: fav.targetAnonymous,
          videoUrl: null,
          videoCover: null,
          likeCount: 0,
          liked: false,
          commentCount: 0,
          viewCount: 0,
          visibility: 'PUBLIC' as const,
          pinned: false,
          featured: false,
          boosted: false,
          boostUntil: null,
          publishAt: null,
          allowComment: true,
          createdAt: fav.createdAt,
          editedAt: null,
          platformPublished: false,
          boardId: null,
          boardName: fav.summary || null,
          peizhenInfo: null,
          tradeStatus: null,
          isTrade: false,
          isSold: false,
          tradeActionText: '',
          tradeStatusText: '',
          isAuditPending: false,
          isAuditRejected: false,
          timeText: formatTime(fav.createdAt),
          checked: false,
        }));
        this.rawPosts = favViews;
        this.setData({ loading: false, hasMore: false, total: visibleFavorites.length });
        this.applyPosts();
        return;
      }
      const visibleList = this.data.anonymousContentEnabled
        ? list
        : list.filter((post) => !post.isAnonymous);
      this.rawPosts = toViews(visibleList);
      this.setData({
        total,
        hasMore: list.length < total,
        loading: false,
      });
      this.applyPosts();
    } catch {
      this.setData({ loading: false });
    }
  },

  async loadMore() {
    if (this.data.loading || !this.data.hasMore) return;
    if (this.data.activeTab === 'posts' || this.data.activeTab === 'trade' || this.data.activeTab === 'favorites') {
      // posts/trade/favorites 暂不分页
      return;
    }
    this.setData({ loading: true });
    try {
      const nextPage = this.data.page + 1;
      const tab = this.data.activeTab;
      let list: PostVo[] = [];
      let total = 0;
      if (tab === 'liked') {
        const r = await listMyLikedPosts(nextPage, this.data.pageSize);
        list = r.list; total = r.total;
      } else if (tab === 'commented') {
        const r = await listMyCommentedPosts(nextPage, this.data.pageSize);
        list = r.list; total = r.total;
      } else if (tab === 'private') {
        const r = await listMyPrivate(nextPage, this.data.pageSize);
        list = r.list; total = r.total;
      }
      const visibleList = this.data.anonymousContentEnabled
        ? list
        : list.filter((post) => !post.isAnonymous);
      this.rawPosts = [...this.rawPosts, ...toViews(visibleList)];
      this.setData({
        page: nextPage,
        total,
        hasMore: list.length > 0 && nextPage * this.data.pageSize < total,
        loading: false,
      });
      this.applyPosts();
    } catch {
      this.setData({ loading: false });
    }
  },

  onScrollToLower() {
    this.loadMore();
  },

  onReachBottom() {
    this.loadMore();
  },

  onKeywordInput(e: WechatMiniprogram.Input) {
    this.setData({ keyword: e.detail.value || '' });
    this.applyPosts();
  },

  onClearKeyword() {
    this.setData({ keyword: '' });
    this.applyPosts();
  },

  onItemTap(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    if (this.data.manageMode) {
      this.toggleManageItem(id);
      return;
    }
    this.goDetail(id);
  },

  // ===== 管理态：管理按钮 / 勾选 / 全选 / 批量删除 =====

  onToggleManage() {
    if (!this.data.canManageTab) return;
    const next = !this.data.manageMode;
    if (!next && this.data.posts.some((p) => p.checked)) {
      this.setData({ posts: this.data.posts.map((p) => (p.checked ? { ...p, checked: false } : p)) });
    }
    this.setData({
      manageMode: next,
      selectedCount: 0,
      allSelected: false,
    });
  },

  toggleManageItem(id: string) {
    const index = this.data.posts.findIndex((p) => p.id === id);
    if (index < 0) return;
    const posts = this.data.posts.map((p, i) => (i === index ? { ...p, checked: !p.checked } : p));
    this.setData({ posts, ...countChecked(posts) });
  },

  onToggleSelectAll() {
    if (this.data.posts.length === 0) return;
    const next = !this.data.allSelected;
    const posts = this.data.posts.map((p) => (p.checked === next ? p : { ...p, checked: next }));
    this.setData({ posts, ...countChecked(posts) });
  },

  onBatchDelete() {
    if (this.data.batchDeleting) return;
    const targets = this.data.posts.filter((p) => p.checked);
    if (targets.length === 0) {
      wx.showToast({ title: '请先选择要删除的帖子', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '批量删除',
      content: `删除后所有圈子都不再可见，确定删除选中的 ${targets.length} 条帖子吗？`,
      confirmText: '删除',
      confirmColor: '#E63946',
      success: (res) => {
        if (res.confirm) void this.doBatchDelete(targets.map((p) => p.id));
      },
    });
  },

  async doBatchDelete(ids: string[]) {
    this.setData({ batchDeleting: true });
    let ok = 0;
    let fail = 0;
    const deleted = new Set<string>();
    for (const id of ids) {
      try {
        await deletePost(id);
        ok += 1;
        deleted.add(id);
      } catch {
        fail += 1;
      }
    }
    this.rawPosts = this.rawPosts.filter((p) => !deleted.has(p.id));
    this.setData({
      batchDeleting: false,
      manageMode: false,
      selectedCount: 0,
      allSelected: false,
      total: Math.max(0, this.data.total - ok),
    });
    if (fail === 0) {
      wx.showToast({ title: `已删除 ${ok} 条`, icon: 'success' });
    } else if (ok === 0) {
      wx.showToast({ title: '删除失败', icon: 'none' });
    } else {
      wx.showToast({ title: `已删除 ${ok} 条，${fail} 条失败`, icon: 'none' });
    }
    this.applyPosts();
  },

  // 擦亮帖子：跳现有 boost 曝光页
  onBoostPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `/pages/boost/index?type=post&id=${encodeURIComponent(id)}` });
  },

  goDetail(id: string) {
    if (!id) return;
    // P1-11 draft 在我的草稿 tab 下不可点（草稿状态 getPost 仍可读，因 author=me）；允许正常导航
    wx.navigateTo({ url: `/pages/post-detail/index?id=${id}` });
  },

  continueDraft(e: WechatMiniprogram.TouchEvent) {
    // P1-11 我的草稿：点击继续编辑
    const id = e.currentTarget.dataset.id as string;
    const post = this.data.posts.find((p) => p.id === id);
    if (!post) return;
    wx.setStorageSync('yitong_edit_post_draft', post);
    wx.navigateTo({ url: `/pages/post-create/index?editId=${id}` });
  },

  // P22 W2 闲置交易：作者在「我的闲置」/我的发布中标记已售出 / 重新上架
  onToggleTrade(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const post = this.data.posts.find((p) => p.id === id);
    if (!post || !post.isTrade) return;
    const next: 'ON_SALE' | 'SOLD' = post.isSold ? 'ON_SALE' : 'SOLD';
    wx.showModal({
      title: next === 'SOLD' ? '标记为已售出' : '重新上架',
      content: next === 'SOLD' ? '标记后帖子将显示「已售出」，其他同学仍可浏览。' : '重新上架后帖子恢复在售状态。',
      confirmText: next === 'SOLD' ? '标记已售出' : '重新上架',
      confirmColor: '#F9C801',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          const r = await updatePostTradeStatus(id, next);
          const isSold = r.tradeStatus === 'SOLD';
          this.rawPosts = this.rawPosts.map((p) =>
            p.id === id
              ? {
                  ...p,
                  tradeStatus: r.tradeStatus,
                  isSold,
                  tradeActionText: isSold ? '重新上架' : '标记已售出',
                  tradeStatusText: isSold ? '已售出' : '在售',
                }
              : p,
          );
          this.applyPosts();
          wx.showToast({ title: isSold ? '已标记为已售出' : '已重新上架', icon: 'none' });
        } catch {
          /* toast */
        }
      },
    });
  },

  // CR-007 删除自己的帖子（软删，全圈子不可见）；成功后本地移除
  onDeletePost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const post = this.data.posts.find((p) => p.id === id);
    if (!post) return;
    wx.showModal({
      title: '删除帖子',
      content: '删除后所有圈子都不再可见，确定删除吗？',
      confirmText: '删除',
      confirmColor: '#E63946',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await deletePost(id);
          this.rawPosts = this.rawPosts.filter((p) => p.id !== id);
          this.setData({ total: Math.max(0, this.data.total - 1) });
          this.applyPosts();
          wx.showToast({ title: '已删除', icon: 'success' });
        } catch {
          /* toast */
        }
      },
    });
  },
});
