import type { AppInstance } from '../../../app';
import { listBoardMedia, type BoardPostsSort } from '../../../services/board';
import { toggleLike, type PostVo } from '../../../services/confession';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';

// P24-10 版块媒体流：对齐逆向 packagesBlock/blockStream，全屏竖向 swiper（顶部作者/正文浮层 + 底部固定操作栏），
// 保留原 listBoardMedia 接口、热门/最新排序、匿名内容开关、空态与主题；点击进入帖子详情。
interface MediaCardView {
  id: string;
  cover: string;
  hasCover: boolean;
  isVideo: boolean;
  videoUrl: string;
  badge: string;
  content: string;
  nickname: string;
  avatarUrl: string;
  hasAvatar: boolean;
  avatarText: string;
  timeText: string;
  likeCount: number;
  likeText: string;
  liked: boolean;
  commentCount: number;
  commentText: string;
  admireCount: number;
  admireText: string;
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
  const likeCount = post.likeCount || 0;
  const commentCount = post.commentCount || 0;
  const admireCount = post.admireCount || 0;
  return {
    id: post.id,
    cover,
    hasCover: !!cover,
    isVideo,
    videoUrl: post.videoUrl || '',
    badge,
    content: post.content || '',
    nickname,
    avatarUrl,
    hasAvatar: !!avatarUrl,
    avatarText: nickname.slice(0, 1) || '?',
    timeText: formatTime(post.createdAt || ''),
    likeCount,
    likeText: likeCount > 0 ? String(likeCount) : '点赞',
    liked: !!post.liked,
    commentCount,
    commentText: commentCount > 0 ? String(commentCount) : '评论',
    admireCount,
    admireText: admireCount > 0 ? String(admireCount) : '赞赏',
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
    current: 0,
    nextCursor: null as string | null,
    hasMore: true,
    loading: false,
    loaded: false,
    anonymousContentEnabled: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  likePending: {} as Record<string, boolean>,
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

  onShareAppMessage() {
    const item = this.data.list[this.data.current];
    if (item) {
      return {
        title: item.content || '媒体流',
        path: `/pages/post-detail/index?id=${encodeURIComponent(item.id)}`,
        imageUrl: item.cover || undefined,
      };
    }
    return { title: '媒体流', path: '/pages/board/stream/index' };
  },

  syncNavTitle() {
    const total = this.data.list.length;
    const title = total > 0 ? `${Math.min(this.data.current + 1, total)}/${total}` : '媒体流';
    wx.setNavigationBarTitle({ title });
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    let list = this.data.list;
    if (!enabled) list = list.filter((item) => !item.isAnonymous);
    // 过滤后当前下标防越界
    const current = list.length === 0 ? 0 : Math.min(this.data.current, list.length - 1);
    this.setData({ anonymousContentEnabled: enabled, list, current });
    this.syncNavTitle();
  },

  switchSort(e: WechatMiniprogram.TouchEvent) {
    const sort = e.currentTarget.dataset.sort as BoardPostsSort;
    if (sort !== 'hot' && sort !== 'latest') return;
    if (sort === this.data.sort) return;
    this.setData({ sort, current: 0 });
    void this.reload();
  },

  onSwiperChange(e: WechatMiniprogram.SwiperChange) {
    const current = e.detail.current ?? 0;
    this.setData({ current });
    this.syncNavTitle();
    // 滑动到接近末尾提前加载下一页
    if (this.data.hasMore && !this.data.loading && current >= this.data.list.length - 2) {
      void this.loadMore();
    }
  },

  async reload() {
    this.reqSeq += 1;
    this.setData({ list: [], current: 0, nextCursor: null, hasMore: true, loaded: false });
    this.syncNavTitle();
    await this.loadMore();
  },

  async loadMore() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) {
      this.setData({ loading: false, loaded: true });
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
      this.syncNavTitle();
    } catch {
      if (!this.destroyed && seq === this.reqSeq) this.setData({ loaded: true });
    } finally {
      if (!this.destroyed && seq === this.reqSeq) this.setData({ loading: false });
    }
  },

  async onLike(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id || this.likePending[id]) return;
    const index = this.data.list.findIndex((item) => item.id === id);
    if (index < 0) return;
    const target = this.data.list[index]!;
    const nextLiked = !target.liked;
    const nextCount = Math.max(0, target.likeCount + (nextLiked ? 1 : -1));
    const nextText = nextCount > 0 ? String(nextCount) : '点赞';
    this.likePending[id] = true;
    this.setData({
      [`list[${index}].liked`]: nextLiked,
      [`list[${index}].likeCount`]: nextCount,
      [`list[${index}].likeText`]: nextText,
    } as Record<string, unknown>);
    try {
      const res = await toggleLike(id);
      const curIndex = this.data.list.findIndex((item) => item.id === id);
      if (curIndex >= 0) {
        const count = res.likeCount;
        this.setData({
          [`list[${curIndex}].liked`]: res.liked,
          [`list[${curIndex}].likeCount`]: count,
          [`list[${curIndex}].likeText`]: count > 0 ? String(count) : '点赞',
        } as Record<string, unknown>);
      }
    } catch {
      const curIndex = this.data.list.findIndex((item) => item.id === id);
      if (curIndex >= 0) {
        const count = this.data.list[curIndex]!.likeCount;
        this.setData({
          [`list[${curIndex}].liked`]: target.liked,
          [`list[${curIndex}].likeCount`]: target.likeCount,
          [`list[${curIndex}].likeText`]: count > 0 ? String(count) : '点赞',
        } as Record<string, unknown>);
      }
    } finally {
      delete this.likePending[id];
    }
  },

  goDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },
});
