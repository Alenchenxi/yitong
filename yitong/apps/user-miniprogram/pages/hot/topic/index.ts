import type { AppInstance } from '../../../app';
import {
  getTopic,
  getActivityTopic,
  toggleLike,
  type PostVo,
} from '../../../services/confession';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

// P23-01 话题 / 活动专题聚合详情页：
// - kind=topic → GET /topics/:id?page=&pageSize=（相关帖子分页，触底加载）
// - kind=activity → GET /activity-topics/:id（活动专题关联帖子，一次返回）
// 头部展示名称/简介/封面（无封面用首字占位，不新增图片）/数量；帖子复用 post-card；空态/失败/加载/没有更多齐全。
// 匿名内容开关关闭时过滤匿名帖（与广场/搜索同口径）；主题根接入、样式只用主题 token、WXML 零方法调用。

type TopicKind = 'topic' | 'activity';

interface TopicHeaderView {
  title: string;
  desc: string;
  coverUrl: string;
  coverChar: string;
  countText: string;
}

function decodeQuery(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

Page({
  data: {
    ...themePageInitData(),
    kind: 'topic' as TopicKind,
    topicId: '',
    header: null as TopicHeaderView | null,
    posts: [] as PostVo[],
    page: 1,
    pageSize: 20,
    total: 0,
    hasMore: false,
    loading: true,
    loadingMore: false,
    failed: false,
    errorText: '',
    placeholderText: '',
    anonymousContentEnabled: false,
    refreshing: false, // P29 scroll-view 下拉刷新受控态
  },

  themeUnsubscribe: null as (() => void) | null,
  _seq: 0,

  onLoad(options: Record<string, string | undefined>) {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.themeUnsubscribe = bindThemePage(this);

    const kind: TopicKind = options?.kind === 'activity' ? 'activity' : 'topic';
    const id = decodeQuery(options?.id ?? '');
    wx.setNavigationBarTitle({ title: kind === 'activity' ? '活动专题' : '话题详情' });

    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.setData({
        anonymousContentEnabled: enabled,
        ...(enabled ? {} : { posts: this.data.posts.filter((post) => !post.isAnonymous) }),
      });
      if (changed && enabled && this.data.topicId) {
        void this.reload();
      } else {
        this.updatePlaceholder();
      }
    });

    if (!id) {
      this.setData({
        kind,
        loading: false,
        failed: true,
        errorText: '话题不存在或已下线',
        placeholderText: '',
      });
      return;
    }
    this.setData({ kind, topicId: id });
    void this.reload();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    unbindAnonymousContentVisibility(this);
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      if (this.data.topicId) await this.reload();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  // scroll-view bindscrolltolower 触底加载
  onReachBottom() {
    void this.loadMore();
  },

  filterAnonymous(list: PostVo[]): PostVo[] {
    if (this.data.anonymousContentEnabled) return list;
    return list.filter((post) => !post.isAnonymous);
  },

  updatePlaceholder() {
    const { loading, loadingMore, failed, posts, hasMore } = this.data;
    let text = '';
    if (failed) text = '';
    else if (loading) text = '加载中…';
    else if (posts.length === 0) text = '暂无相关帖子';
    else if (loadingMore) text = '加载中…';
    else if (!hasMore) text = '没有更多了';
    this.setData({ placeholderText: text });
  },

  async reload() {
    if (!this.data.topicId) return;
    const seq = ++this._seq;
    this.setData({ loading: true, loadingMore: false, failed: false, page: 1, hasMore: false, placeholderText: '' });
    try {
      if (this.data.kind === 'activity') {
        const res = await getActivityTopic(this.data.topicId);
        if (seq !== this._seq) return;
        const posts = this.filterAnonymous(res.posts);
        const header: TopicHeaderView = {
          title: res.topic.title,
          desc: res.topic.description || '',
          coverUrl: res.topic.coverUrl || '',
          coverChar: (res.topic.title || '专').slice(0, 1),
          countText: `精选 ${posts.length} 帖`,
        };
        this.setData(
          { header, posts, total: posts.length, page: 1, hasMore: false, loading: false },
          () => this.updatePlaceholder(),
        );
        wx.setNavigationBarTitle({ title: `专题 · ${res.topic.title}` });
        return;
      }
      const res = await getTopic(this.data.topicId, 1, this.data.pageSize);
      if (seq !== this._seq) return;
      const posts = this.filterAnonymous(res.posts.list);
      const header: TopicHeaderView = {
        title: `#${res.topic.name}`,
        desc: res.topic.description || '',
        coverUrl: res.topic.coverUrl || '',
        coverChar: (res.topic.name || '话').slice(0, 1),
        countText: `${res.topic.postCount} 篇帖子`,
      };
      const hasMore = res.posts.list.length > 0
        && res.posts.page * res.posts.pageSize < res.posts.total;
      this.setData(
        { header, posts, total: res.posts.total, page: 1, hasMore, loading: false },
        () => this.updatePlaceholder(),
      );
      wx.setNavigationBarTitle({ title: `话题 · ${res.topic.name}` });
    } catch {
      if (seq !== this._seq) return;
      this.setData(
        {
          header: null,
          posts: [],
          loading: false,
          failed: true,
          errorText: '话题加载失败，点击重试',
        },
        () => this.updatePlaceholder(),
      );
    }
  },

  async loadMore() {
    if (this.data.kind !== 'topic') return;
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore || this.data.failed) return;
    if (!this.data.topicId) return;
    const seq = ++this._seq;
    const nextPage = this.data.page + 1;
    this.setData({ loadingMore: true }, () => this.updatePlaceholder());
    try {
      const res = await getTopic(this.data.topicId, nextPage, this.data.pageSize);
      if (seq !== this._seq) return;
      const pagePosts = this.filterAnonymous(res.posts.list);
      const posts = [...this.data.posts, ...pagePosts];
      const hasMore = res.posts.list.length > 0
        && res.posts.page * res.posts.pageSize < res.posts.total;
      this.setData(
        {
          posts,
          page: nextPage,
          total: res.posts.total,
          hasMore,
          loadingMore: false,
        },
        () => this.updatePlaceholder(),
      );
    } catch {
      if (seq !== this._seq) return;
      this.setData({ loadingMore: false }, () => this.updatePlaceholder());
    }
  },

  retry() {
    void this.reload();
  },

  async onLike(e: WechatMiniprogram.CustomEvent) {
    const { id } = e.detail as { id?: string };
    if (!id) return;
    const idx = this.data.posts.findIndex((post) => post.id === id);
    if (idx < 0) return;
    const post = this.data.posts[idx];
    if (!post) return;
    const nextLiked = !post.liked;
    this.setData({
      [`posts[${idx}].liked`]: nextLiked,
      [`posts[${idx}].likeCount`]: Math.max(0, post.likeCount + (nextLiked ? 1 : -1)),
    });
    try {
      await toggleLike(id);
    } catch {
      const curIdx = this.data.posts.findIndex((item) => item.id === id);
      if (curIdx < 0) return;
      this.setData({
        [`posts[${curIdx}].liked`]: post.liked,
        [`posts[${curIdx}].likeCount`]: post.likeCount,
      });
    }
  },
});
