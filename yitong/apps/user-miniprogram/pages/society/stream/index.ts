import type { AppInstance } from '../../../app';
import { getSocietyStream, type SocietyPostVo } from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';
import { getNavigationLayout } from '../../../utils/navigation';

interface StreamView {
  id: string;
  content: string;
  displayContent: string;
  needsExpand: boolean;
  expanded: boolean;
  hasContent: boolean;
  images: string[];
  hasImages: boolean;
  coverImage: string;
  imageCount: number;
  hasMoreImages: boolean;
  moreCount: number;
  authorNickname: string;
  authorAvatarUrl: string | null;
  hasAvatar: boolean;
  avatarChar: string;
  timeText: string;
  timeLine: string;
  likeCount: number;
  commentCount: number;
  boardName: string;
}

const SORT_LIST = [
  { title: '热门', key: 'hot' as const },
  { title: '最新', key: 'time' as const },
];

const CONTENT_LIMIT = 120;

function safeDecode(value: string | undefined): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function toStreamView(p: SocietyPostVo): StreamView {
  const images = p.images ?? [];
  const content = p.content ?? '';
  const anonymous = p.authorId === null;
  const authorNickname = p.authorNickname || (anonymous ? '匿名' : '社团成员');
  const timeText = formatTime(p.createdAt);
  const needsExpand = content.length > CONTENT_LIMIT;
  return {
    id: p.id,
    content,
    displayContent: needsExpand ? `${content.slice(0, CONTENT_LIMIT)}…` : content,
    needsExpand,
    expanded: false,
    hasContent: content.length > 0,
    images,
    hasImages: images.length > 0,
    coverImage: images[0] ?? '',
    imageCount: images.length,
    hasMoreImages: images.length > 1,
    moreCount: images.length > 1 ? images.length - 1 : 0,
    authorNickname,
    authorAvatarUrl: p.authorAvatarUrl,
    hasAvatar: !!p.authorAvatarUrl,
    avatarChar: authorNickname.slice(0, 1),
    timeText,
    timeLine: p.boardName ? `${timeText} · ${p.boardName}` : timeText,
    likeCount: p.likeCount,
    commentCount: p.commentCount,
    boardName: p.boardName ?? '',
  };
}

// P25-W2 社团流水：全屏沉浸式竖向 swiper（参考逆向 blockStream）：
// 顶部透明导航+排序 chips；底部作者/正文/评论点赞分享；无图帖降级为文字全屏卡；游标分页接近末尾预加载；
// 保留空态/主题 token/安全区/无新图片/WXML 限制；entry 仍为 homepage/admin-life 的 goStream。
Page({
  data: {
    ...themePageInitData(),
    navTop: 0,
    navHeight: 44,
    navRight: 12,
    societyId: '',
    societyName: '',
    sortList: SORT_LIST,
    sortIndex: 0,
    list: [] as StreamView[],
    currentIndex: 0,
    currentItem: null as StreamView | null,
    hasCurrent: false,
    positionText: '',
    cursor: '',
    hasMore: false,
    hasLoaded: false,
    loading: false,
    reqSeq: 0,
  },

  themeUnsubscribe: null as (() => void) | null,
  destroyed: false,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const layout = getNavigationLayout();
    const societyId = query.societyId ?? '';
    const societyName = safeDecode(query.name) || '社团流水';
    this.setData({ ...layout, societyId, societyName });
    wx.showShareMenu({ menus: ['shareAppMessage'] });
  },

  onUnload() {
    this.destroyed = true;
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    if (!this.data.societyId) return;
    if (!this.data.hasLoaded && !this.data.loading) {
      await this.loadStream(true);
    }
  },

  async onPullDownRefresh() {
    if (this.data.societyId) await this.loadStream(true);
    wx.stopPullDownRefresh();
  },

  // 保留列表版触底接口（全屏 swiper 主路径由 onSwiperChange 预加载触发）
  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) void this.loadStream(false);
  },

  async onChangeSort(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index ?? 0);
    if (index === this.data.sortIndex) return;
    this.setData({
      sortIndex: index,
      list: [],
      currentIndex: 0,
      currentItem: null,
      hasCurrent: false,
      positionText: '',
      cursor: '',
      hasMore: false,
    });
    await this.loadStream(true);
  },

  onSwiperChange(e: WechatMiniprogram.SwiperChange) {
    const index = Number(e.detail.current ?? 0);
    this.syncCurrent(index);
    // 竖向滑到接近末尾时预加载下一页
    if (index >= this.data.list.length - 2 && this.data.hasMore && !this.data.loading) {
      void this.loadStream(false);
    }
  },

  syncCurrent(index: number) {
    const list = this.data.list;
    const safeIndex = Math.max(0, Math.min(index, Math.max(0, list.length - 1)));
    const item = list[safeIndex] ?? null;
    this.setData({
      currentIndex: safeIndex,
      currentItem: item,
      hasCurrent: !!item,
      positionText: list.length > 0 ? `${safeIndex + 1}/${list.length}` : '',
    });
  },

  async loadStream(reset: boolean) {
    if (!this.data.societyId) return;
    if (!reset && (!this.data.hasMore || this.data.loading)) return;
    const seq = this.data.reqSeq + 1;
    const sort = SORT_LIST[this.data.sortIndex]?.key ?? 'hot';
    this.setData({ reqSeq: seq, loading: true });
    try {
      const res = await getSocietyStream(this.data.societyId, {
        sort,
        cursor: reset ? null : this.data.cursor || null,
        limit: 10,
      });
      if (this.destroyed || this.data.reqSeq !== seq) return;
      const mapped = res.list.map(toStreamView);
      const list = reset ? mapped : [...this.data.list, ...mapped];
      const index = reset ? 0 : Math.max(0, Math.min(this.data.currentIndex, list.length - 1));
      const item = list[index] ?? null;
      this.setData({
        list,
        cursor: res.nextCursor ?? '',
        hasMore: res.hasMore,
        hasLoaded: true,
        currentIndex: index,
        currentItem: item,
        hasCurrent: !!item,
        positionText: list.length > 0 ? `${index + 1}/${list.length}` : '',
      });
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      if (!this.destroyed && this.data.reqSeq === seq) this.setData({ loading: false });
    }
  },

  toggleExpand() {
    const current = this.data.currentItem;
    if (!current || !current.needsExpand) return;
    const expanded = !current.expanded;
    const updated: StreamView = {
      ...current,
      expanded,
      displayContent: expanded ? current.content : `${current.content.slice(0, CONTENT_LIMIT)}…`,
    };
    const update: Record<string, unknown> = { currentItem: updated };
    if (this.data.list[this.data.currentIndex]) {
      update[`list[${this.data.currentIndex}]`] = updated;
    }
    this.setData(update);
  },

  openPost(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },

  openComment(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}&focus=1` });
  },

  onShareTap() {
    // noop：仅阻止冒泡，分享由 button open-type="share" 触发
  },

  onBack() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/square/index' });
  },

  onShareAppMessage() {
    const item = this.data.currentItem;
    if (!item) {
      return {
        title: this.data.societyName || '社团流水',
        path: `/pages/society/stream/index?societyId=${encodeURIComponent(this.data.societyId)}`,
      };
    }
    return {
      title: item.content.slice(0, 30) || '社团流水',
      path: `/pages/post-detail/index?id=${encodeURIComponent(item.id)}`,
    };
  },
});
