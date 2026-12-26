// P1-08 + P1-11 我的表白墙：6 tab（我的发布/我的点赞/我的收藏/我的评论/我的草稿/我的私密）
import type { AppInstance } from '../../app';
import {
  listMyPosts,
  listMyLikedPosts,
  listMyCommentedPosts,
  listMyDrafts,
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

type Tab = 'posts' | 'trade' | 'liked' | 'favorites' | 'commented' | 'drafts' | 'private';

// P22 W2 闲置交易：列表项预计算展示字段（WXML 零方法调用）
type PostView = PostVo & {
  timeText: string;
  isSold: boolean;
  isTrade: boolean;
  tradeActionText: string;
  tradeStatusText: string;
  isAuditPending: boolean; // P23-06 异步图片审核中
  isAuditRejected: boolean; // P23-06 图片审核未通过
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
  } as PageData,

  themeUnsubscribe: null as (() => void) | null,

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
    this.setData({
      anonymousContentEnabled: enabled,
      posts: enabled ? this.data.posts : this.data.posts.filter((post) => !post.isAnonymous),
    });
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
    this.setData({ activeTab: tab });
    this.reload();
  },

  async reload() {
    const tab = this.data.activeTab;
    this.setData({ posts: [], page: 1, total: 0, hasMore: true, loading: true });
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
      } else if (tab === 'drafts') {
        const r = await listMyDrafts(1, this.data.pageSize);
        list = r.list; total = r.total;
      } else if (tab === 'private') {
        const r = await listMyPrivate(1, this.data.pageSize);
        list = r.list; total = r.total;
      } else {
        // favorites：返回的是 FavoriteItem[]，需拼装成 PostVo 形式（仅展示 id+收藏时间）
        const favorites = await listAllFavorites('post');
        const visibleFavorites = this.data.anonymousContentEnabled
          ? favorites
          : favorites.filter((favorite) => !favorite.targetAnonymous);
        list = [];
        total = visibleFavorites.length;
        this.setData({
          posts: visibleFavorites.map((fav) => ({
            id: fav.targetId,
            circleId: '',
            authorId: '',
            authorNickname: '—',
            authorAvatarUrl: null,
            content: `(收藏于 ${formatTime(fav.createdAt)})`,
            images: [],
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
            allowComment: true, // P3 收藏占位卡无评论入口
            createdAt: fav.createdAt,
            editedAt: null,
            platformPublished: false,
            boardId: null, // P0-30 收藏占位卡无版块
            boardName: null,
            peizhenInfo: null,
            tradeStatus: null,
            isTrade: false,
            isSold: false,
            tradeActionText: '',
            tradeStatusText: '',
            isAuditPending: false,
            isAuditRejected: false,
            timeText: formatTime(fav.createdAt),
          })),
          loading: false,
          hasMore: false,
          total: visibleFavorites.length,
        });
        return;
      }
      const visibleList = this.data.anonymousContentEnabled
        ? list
        : list.filter((post) => !post.isAnonymous);
      this.setData({
        posts: toViews(visibleList),
        total,
        hasMore: list.length < total,
        loading: false,
      });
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
      } else if (tab === 'drafts') {
        const r = await listMyDrafts(nextPage, this.data.pageSize);
        list = r.list; total = r.total;
      } else if (tab === 'private') {
        const r = await listMyPrivate(nextPage, this.data.pageSize);
        list = r.list; total = r.total;
      }
      const visibleList = this.data.anonymousContentEnabled
        ? list
        : list.filter((post) => !post.isAnonymous);
      const combined = [...this.data.posts, ...toViews(visibleList)];
      this.setData({
        posts: combined,
        page: nextPage,
        total,
        hasMore: list.length > 0 && nextPage * this.data.pageSize < total,
        loading: false,
      });
    } catch {
      this.setData({ loading: false });
    }
  },

  onReachBottom() {
    this.loadMore();
  },

  goDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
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
          this.setData({
            posts: this.data.posts.map((p) =>
              p.id === id
                ? {
                    ...p,
                    tradeStatus: r.tradeStatus,
                    isSold,
                    tradeActionText: isSold ? '重新上架' : '标记已售出',
                    tradeStatusText: isSold ? '已售出' : '在售',
                  }
                : p,
            ),
          });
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
          this.setData({ posts: this.data.posts.filter((p) => p.id !== id) });
          wx.showToast({ title: '已删除', icon: 'success' });
        } catch {
          /* toast */
        }
      },
    });
  },
});
