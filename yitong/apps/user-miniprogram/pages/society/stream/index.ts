import type { AppInstance } from '../../../app';
import { getSocietyStream, type SocietyPostVo } from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';

interface StreamView {
  id: string;
  content: string;
  hasContent: boolean;
  images: string[];
  hasImages: boolean;
  coverImage: string;
  imageCount: number;
  extraCount: number;
  hasExtra: boolean;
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
  return {
    id: p.id,
    content,
    hasContent: content.length > 0,
    images,
    hasImages: images.length > 0,
    coverImage: images[0] ?? '',
    imageCount: images.length,
    extraCount: images.length > 1 ? images.length - 1 : 0,
    hasExtra: images.length > 1,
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

// P24-05 社团流水（blockStream）：竖向沉浸式流水（热门/最新 + 游标分页；列表版，主题 token/无新图片）
Page({
  data: {
    ...themePageInitData(),
    societyId: '',
    societyName: '',
    sortList: SORT_LIST,
    sortIndex: 0,
    list: [] as StreamView[],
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
    const societyId = query.societyId ?? '';
    const societyName = safeDecode(query.name) || '社团流水';
    this.setData({ societyId, societyName });
    wx.setNavigationBarTitle({ title: societyName });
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

  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) void this.loadStream(false);
  },

  async onChangeSort(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index ?? 0);
    if (index === this.data.sortIndex) return;
    this.setData({ sortIndex: index, list: [], cursor: '', hasMore: false });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    await this.loadStream(true);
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
      this.setData({
        list: reset ? mapped : [...this.data.list, ...mapped],
        cursor: res.nextCursor ?? '',
        hasMore: res.hasMore,
        hasLoaded: true,
      });
    } catch {
      /* toast 已由 request 处理 */
    } finally {
      if (!this.destroyed && this.data.reqSeq === seq) this.setData({ loading: false });
    }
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

  onBack() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/square/index' });
  },
});
