import type { AppInstance } from '../../../app';
import {
  getSocietyDetail,
  getSocietyPosts,
  trackSociety,
  type SocietyPostVo,
  type SocietyVo,
} from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';

interface PostView {
  id: string;
  content: string;
  displayContent: string;
  needsExpand: boolean;
  expanded: boolean;
  images: string[];
  imgLayout: 'one' | 'two' | 'three';
  createdAt: string;
  timeText: string;
  timeLine: string;
  likeCount: number;
  commentCount: number;
  authorNickname: string;
  authorAvatarUrl: string | null;
  hasAvatar: boolean;
  avatarChar: string;
  boardName: string | null;
}

interface PhotoView {
  key: string;
  url: string;
  postId: string;
}

const TYPE_LIST = [
  { title: '帖子', key: 'timeline' as const },
  { title: '相册', key: 'photo' as const },
];
const SORT_LIST = [
  { title: '热门', key: 'hot' as const },
  { title: '最新', key: 'time' as const },
];

Page({
  data: {
    ...themePageInitData(),
    societyId: '',
    society: null as SocietyVo | null,
    loading: true,
    showAllIntro: false,
    hasMoreIntro: false,
    introText: '暂无简介',
    typeList: TYPE_LIST,
    sortList: SORT_LIST,
    typeIndex: 0,
    sortIndex: 0,
    posts: [] as PostView[],
    photos: [] as PhotoView[],
    page: 1,
    hasMore: false,
    listLoading: false,
    emptyText: '暂无内容',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const societyId = query.societyId ?? '';
    this.setData({ societyId });
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    if (!this.data.societyId) return;
    await this.reload();
  },

  async onPullDownRefresh() {
    await this.reload();
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.listLoading) void this.loadPosts(false);
  },

  async reload() {
    this.setData({ loading: true });
    try {
      const society = await getSocietyDetail(this.data.societyId);
      const intro = society.intro ?? '';
      this.setData({
        society,
        introText: intro || '暂无简介',
        hasMoreIntro: intro.includes('\n') || intro.length > 60,
      });
      wx.setNavigationBarTitle({ title: society.name || '社团主页' });
      await this.loadPosts(true);
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadPosts(reset: boolean) {
    if (this.data.listLoading) return;
    if (!reset && !this.data.hasMore) return;
    const page = reset ? 1 : this.data.page + 1;
    const type = TYPE_LIST[this.data.typeIndex]?.key ?? 'timeline';
    const sort = SORT_LIST[this.data.sortIndex]?.key ?? 'hot';
    this.setData({ listLoading: true });
    try {
      const res = await getSocietyPosts(this.data.societyId, { type, sort, page, pageSize: 20 });
      const mapped = res.list.map(toPostView);
      if (type === 'photo') {
        const photos = flattenPhotos(res.list);
        this.setData({
          photos: reset ? photos : [...this.data.photos, ...photos],
          hasMore: res.hasMore,
          page,
          emptyText: sort === 'hot' ? '暂无相册内容' : '暂无相册内容',
        });
      } else {
        this.setData({
          posts: reset ? mapped : [...this.data.posts, ...mapped],
          hasMore: res.hasMore,
          page,
          emptyText: '暂无帖子',
        });
      }
    } catch {
      /* toast */
    } finally {
      this.setData({ listLoading: false });
    }
  },

  toggleIntro() {
    if (!this.data.hasMoreIntro) return;
    this.setData({ showAllIntro: !this.data.showAllIntro });
  },

  async onChangeType(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index ?? 0);
    if (index === this.data.typeIndex) return;
    this.setData({
      typeIndex: index,
      posts: [],
      photos: [],
      page: 1,
      hasMore: false,
    });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    await this.loadPosts(true);
  },

  async onChangeSort(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index ?? 0);
    if (index === this.data.sortIndex) return;
    this.setData({ sortIndex: index, posts: [], photos: [], page: 1, hasMore: false });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    await this.loadPosts(true);
  },

  async onClickFollow() {
    const society = this.data.society;
    if (!society) return;
    const level = society.level;
    if (level === -1) {
      await this.applyTrack('track', 1);
      return;
    }
    wx.showActionSheet({
      itemList: ['取消关注', '禁止提醒', 'App提醒', '推送提醒'],
      success: (res) => {
        if (res.tapIndex === 0) void this.applyTrack('untrack');
        else if (res.tapIndex === 1) void this.applyTrack('track', 0);
        else if (res.tapIndex === 2) void this.applyTrack('track', 1);
        else if (res.tapIndex === 3) void this.applyTrack('track', 2);
      },
    });
  },

  async applyTrack(op: 'track' | 'untrack', level?: number) {
    const society = this.data.society;
    if (!society) return;
    try {
      const res = await trackSociety(society.id, op, level);
      this.setData({
        'society.level': res.level,
        'society.followerCount': res.followerCount,
      });
      if (op === 'track') {
        wx.showToast({ title: res.level === 0 ? '已关注（不提醒）' : '关注成功', icon: 'none' });
      } else {
        wx.showToast({ title: '已取消关注', icon: 'none' });
      }
    } catch {
      /* toast */
    }
  },

  togglePostExpand(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index ?? -1);
    if (index < 0 || index >= this.data.posts.length) return;
    const post = this.data.posts[index];
    if (!post || !post.needsExpand) return;
    const expanded = !post.expanded;
    const displayContent = expanded ? post.content : post.content.slice(0, 80) + '…';
    this.setData({
      [`posts[${index}].expanded`]: expanded,
      [`posts[${index}].displayContent`]: displayContent,
    });
  },

  openPost(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },

  previewPhoto(e: WechatMiniprogram.TouchEvent) {
    const url = String(e.currentTarget.dataset.url ?? '');
    if (!url) return;
    const urls = this.data.photos.map((p) => p.url);
    wx.previewImage({ current: url, urls });
  },

  goActivities() {
    wx.navigateTo({ url: `/pages/society/activity/index?societyId=${encodeURIComponent(this.data.societyId)}` });
  },

  onShareAppMessage() {
    const society = this.data.society;
    return {
      title: society ? `${society.name} - 社团主页` : '社团主页',
      path: `/pages/society/homepage/index?societyId=${encodeURIComponent(this.data.societyId)}`,
    };
  },
});

function toPostView(p: SocietyPostVo): PostView {
  const content = p.content ?? '';
  const needsExpand = content.length > 100;
  const images = p.images ?? [];
  const n = images.length;
  const imgLayout: PostView['imgLayout'] = n <= 0 ? 'one' : n === 1 ? 'one' : n <= 4 ? 'two' : 'three';
  const timeText = formatTime(p.createdAt);
  const timeLine = p.boardName ? `${timeText} · ${p.boardName}` : timeText;
  const anonymous = p.authorId === null;
  const authorNickname = p.authorNickname || (anonymous ? '匿名' : '社团成员');
  return {
    id: p.id,
    content,
    displayContent: needsExpand ? `${content.slice(0, 80)}…` : content,
    needsExpand,
    expanded: false,
    images,
    imgLayout,
    createdAt: p.createdAt,
    timeText,
    timeLine,
    likeCount: p.likeCount,
    commentCount: p.commentCount,
    authorNickname,
    authorAvatarUrl: p.authorAvatarUrl,
    hasAvatar: !!p.authorAvatarUrl,
    avatarChar: authorNickname.slice(0, 1),
    boardName: p.boardName,
  };
}

function flattenPhotos(list: SocietyPostVo[]): PhotoView[] {
  const out: PhotoView[] = [];
  for (const post of list) {
    const images = post.images ?? [];
    for (let i = 0; i < images.length; i += 1) {
      const url = images[i];
      if (!url) continue;
      out.push({ key: `${post.id}_${i}`, url, postId: post.id });
    }
  }
  return out;
}
