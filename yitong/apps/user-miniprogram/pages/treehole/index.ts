import type { AppInstance } from '../../app';
import {
  hasAnonToken,
  getAnonymousToken,
  listPosts,
  toggleAnonPostLike,
  getAnonTags,
  type AnonPostVo,
} from '../../services/treehole';
import { formatTime } from '../../utils/auth';
import { isSinglePageMode } from '../../utils/single-page';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import { reportShareTask } from '../../services/points';
import { listAllFavorites, toggleFavorite } from '../../services/favorite';
import {
  bindAnonymousContentPageGuard,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import {
  bindSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../utils/social-module';

type Tab = 'recommend' | 'latest' | 'mood' | 'nearby';

interface NearbyPeopleComponent {
  refresh(): void;
  loadMore(): void;
}

Page({
  data: {
    ...themePageInitData(),
    posts: [] as Array<AnonPostVo & { timeText: string; isUpdated: boolean; anonShort: string; favorited: boolean }>,
    nextCursor: null as string | null,
    hasMore: true,
    loading: false,
    anonNickname: '',
    activeTab: 'recommend' as Tab,
    moods: [] as string[], // E3 从标签库动态拉取（getAnonTags.mood）
    selectedMood: '',
    singlePage: false, // 朋友圈单页模式（scene 1154）：展示兜底引导
    refreshing: false, // P29 scroll-view 下拉刷新受控态
    socialEnabled: false, // 交友模块开关：控制匹配/群聊/私聊/漂流瓶/秋波/校园豆入口
  },

  themeUnsubscribe: null as (() => void) | null,
  favoriteIds: new Set<string>(), // P24-10 已收藏树洞帖 id 集合（Favorite targetType=anon_post）

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    // 平台开关关闭时立即退出树洞（tab 页常驻，onLoad 绑一次；对齐详情页与 job/index 守卫）；
    // 单页模式禁跳转，绑定无意义且回放会触发无效 switchTab，跳过
    if (!isSinglePageMode()) {
      bindAnonymousContentPageGuard(this);
      bindSocialModuleVisibility(this, (enabled) => {
        this.applySocialVisibility(enabled);
      });
    }
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  applySocialVisibility(enabled: boolean) {
    const leavingNearby = !enabled && this.data.activeTab === 'nearby';
    if (this.data.socialEnabled !== enabled || leavingNearby) {
      this.setData({
        socialEnabled: enabled,
        ...(leavingNearby ? { activeTab: 'recommend' as Tab } : {}),
      });
    }
    if (leavingNearby) this.reload();
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] });
    if (isSinglePageMode()) {
      this.setData({ singlePage: true });
      return;
    }
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    if (!(await app.getAnonymousContentVisibility())) {
      wx.switchTab({ url: '/pages/square/index' });
      return;
    }
    void this.loadFavoriteIds();
    if (!hasAnonToken()) {
      try {
        const r = await getAnonymousToken();
        this.setData({ anonNickname: r.nickname });
      } catch {
        return;
      }
    } else if (!this.data.anonNickname) {
      getAnonymousToken()
        .then((r) => this.setData({ anonNickname: r.nickname }))
        .catch(() => {});
    }
    if (this.data.moods.length === 0) this.loadMoods();
    const socialEnabled = await app.getSocialModuleVisibility();
    const leavingNearby = !socialEnabled && this.data.activeTab === 'nearby';
    this.applySocialVisibility(socialEnabled);
    if (this.data.activeTab === 'nearby') {
      wx.nextTick(() => this.getNearbyComponent()?.refresh());
    } else if (this.data.posts.length === 0 && !leavingNearby) {
      this.reload();
    }
  },

  // P24-10 拉取当前用户已收藏树洞帖 id 集合并回填列表卡片收藏态（匿名内容开关关闭时不影响）
  async loadFavoriteIds() {
    try {
      const favorites = await listAllFavorites('anon_post');
      this.favoriteIds = new Set(favorites.map((item) => item.targetId));
      if (this.data.posts.length > 0) {
        this.setData({
          posts: this.data.posts.map((p) => ({ ...p, favorited: this.favoriteIds.has(p.id) })),
        });
      }
    } catch {
      /* 收藏态加载失败不阻塞列表 */
    }
  },

  // E3 从标签库拉取 mood chips（与 profile/post 同源，后台配置新增 mood 时首页同步）
  async loadMoods() {
    try {
      const lib = await getAnonTags();
      this.setData({ moods: lib.mood.map((t) => t.name) });
    } catch {
      /* 降级：mood tab 无 chips 可选，不影响 recommend/latest */
    }
  },

  async reload() {
    this.setData({ posts: [], nextCursor: null, hasMore: true });
    await this.loadMore();
  },

  async loadMore() {
    if (this.data.loading || !this.data.hasMore) return;
    this.setData({ loading: true });
    try {
      const sort: 'latest' | 'recommend' =
        this.data.activeTab === 'recommend' ? 'recommend' : 'latest';
      const mood =
        this.data.activeTab === 'mood' && this.data.selectedMood
          ? this.data.selectedMood
          : undefined;
      const resp = await listPosts(this.data.nextCursor ?? undefined, sort, mood);
      this.setData({
        posts: [
          ...this.data.posts,
          ...resp.list.map((p) => ({
            ...p,
            // CR-008 编辑过的帖子显示更新时间
            timeText: formatTime(p.updatedAt && p.updatedAt !== p.createdAt ? p.updatedAt : p.createdAt),
            isUpdated: !!p.updatedAt && p.updatedAt !== p.createdAt,
            anonShort: p.anonId.slice(0, 10),
            favorited: this.favoriteIds.has(p.id),
          })),
        ],
        nextCursor: resp.nextCursor,
        hasMore: resp.hasMore,
      });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      if (this.data.activeTab === 'nearby') {
        this.getNearbyComponent()?.refresh();
      } else {
        await this.reload();
      }
    } finally {
      this.setData({ refreshing: false });
    }
  },
  // scroll-view bindscrolltolower 触底加载（同时保留附近的人组件委托）
  onReachBottom() {
    if (this.data.activeTab === 'nearby') {
      this.getNearbyComponent()?.loadMore();
      return;
    }
    this.loadMore();
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    if (this.data.singlePage) return; // 单页模式禁跳转，避免无效请求与误导 toast
    const tab = (e.currentTarget.dataset.tab as Tab) ?? 'recommend';
    if (tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
    if (tab !== 'nearby') this.reload();
  },

  getNearbyComponent() {
    return this.selectComponent('#treehole-nearby') as unknown as NearbyPeopleComponent | null;
  },

  // P0-13 情绪分类筛选（mood tab 下选情绪）
  pickMood(e: WechatMiniprogram.TouchEvent) {
    if (this.data.singlePage) return;
    const mood = e.currentTarget.dataset.mood as string;
    this.setData({ selectedMood: mood === this.data.selectedMood ? '' : mood });
    this.reload();
  },

  goPost() {
    wx.navigateTo({ url: '/pages/treehole/post/index' });
  },
  goMatch() {
    wx.navigateTo({ url: '/pages/treehole/chat/index' });
  },
  goMatches() {
    wx.navigateTo({ url: '/pages/treehole/matches/index' });
  },
  goGroups() {
    wx.navigateTo({ url: '/pages/treehole/groups/index' });
  },
  goChats() {
    wx.navigateTo({ url: '/pages/treehole/chat-index/index' });
  },
  goProfile() {
    wx.navigateTo({ url: '/pages/treehole/profile/index' });
  },
  goQuiz() {
    wx.navigateTo({ url: '/pages/treehole/quiz/index' });
  },
  goBottle() {
    wx.navigateTo({ url: '/pages/bottle/home/index' });
  },
  goBottleMatch() {
    wx.navigateTo({ url: '/pages/bottle/match/index' });
  },
  goQiubo() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/index' });
  },
  goBottleAccount() {
    wx.navigateTo({ url: '/pages/bottle/account/index' });
  },
  goMood() {
    wx.navigateTo({ url: '/pages/treehole/quiz/index?type=mood' });
  },
  goDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/treehole/detail/index?id=${id}` });
  },

  previewImage(e: WechatMiniprogram.TouchEvent) {
    const { id, src } = e.currentTarget.dataset as { id: string; src: string };
    const post = this.data.posts.find((item) => item.id === id);
    if (src && post?.images.length) {
      wx.previewImage({ current: src, urls: post.images });
    }
  },

  goAuthor(e: WechatMiniprogram.TouchEvent) {
    const anonId = e.currentTarget.dataset.anonId as string;
    if (anonId) {
      wx.navigateTo({ url: `/pages/treehole/author/index?anonId=${encodeURIComponent(anonId)}` });
    }
  },

  // 转发给微信好友：列表卡片转发按钮 + 右上角菜单分享
  onShareAppMessage(e: { target?: { dataset?: { id?: string } } }) {
    void reportShareTask('miniprogram').catch(() => undefined);
    const id = e?.target?.dataset?.id ?? this.data.posts[0]?.id ?? '';
    return {
      title: '秘密校园匿名分享',
      path: id ? `/pages/treehole/detail/index?id=${id}` : '/pages/treehole/index',
    };
  },

  // 分享到朋友圈：仅 Android 右上角入口，打开为单页模式
  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    return { title: '秘密校园匿名分享', query: '' };
  },

  // 转发按钮 catchtap 吞冒泡（防卡片 onTap 跳详情）
  onShareTap() {
    // noop
  },

  // P24-10 首页卡片收藏/取消收藏（复用 Favorite targetType=anon_post；未登录由 requireAuth 引导）
  async onFavorite(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const idx = this.data.posts.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const post = this.data.posts[idx];
    const next = !post.favorited;
    this.setData({ [`posts[${idx}].favorited`]: next });
    try {
      const r = await toggleFavorite({ targetType: 'anon_post', targetId: id });
      if (r.favorited) this.favoriteIds.add(id);
      else this.favoriteIds.delete(id);
      this.setData({ [`posts[${idx}].favorited`]: r.favorited });
      wx.showToast({ title: r.favorited ? '已收藏' : '已取消收藏', icon: 'success' });
    } catch {
      this.setData({ [`posts[${idx}].favorited`]: post.favorited });
    }
  },

  async onLike(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const idx = this.data.posts.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const post = this.data.posts[idx];
    const nextLiked = !post.liked;
    const nextCount = post.likeCount + (nextLiked ? 1 : -1);
    this.setData({
      [`posts[${idx}].liked`]: nextLiked,
      [`posts[${idx}].likeCount`]: Math.max(0, nextCount),
    });
    try {
      await toggleAnonPostLike(id);
    } catch {
      this.setData({
        [`posts[${idx}].liked`]: post.liked,
        [`posts[${idx}].likeCount`]: post.likeCount,
      });
    }
  },
});
