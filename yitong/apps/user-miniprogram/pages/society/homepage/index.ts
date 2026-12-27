import type { AppInstance } from '../../../app';
import {
  getSocietyAdminSession,
  getSocietyDetail,
  getSocietyPosts,
  setSocietyAdminSession,
  trackSociety,
  type SocietyPostVo,
  type SocietyVo,
} from '../../../services/society';
import { deletePost } from '../../../services/confession';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';
import { getNavigationLayout } from '../../../utils/navigation';
import { reportShareTask } from '../../../services/points';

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

// P18-7 社团主页（对齐逆向 packagesA/society/homepage）：
// 自定义导航（返回 + 分享）/ 封面 fixed 于导航下、资料卡上滑覆盖 / 无封面 abbr 大字 /
// 大头像滚动分档淡出 / 帖子相册 tab 滑块 / 热门最新 chips 吸顶 / 帖子卡片内联点赞评论（点击跳详情）/
// 相册 3 列 / 空态；保留页面级滚动、onReachBottom、下拉刷新、活动入口与关注 actionSheet。
Page({
  data: {
    ...themePageInitData(),
    navTop: 0,
    navHeight: 44,
    navRight: 12,
    avatarOpacity: 1,
    societyId: '',
    society: null as SocietyVo | null,
    canManage: false, // P24-05：后台 canManage 或本设备社团管理员登录态命中当前社团
    adminSessionActive: false,
    loading: true,
    showAllIntro: false,
    hasMoreIntro: false,
    introText: '暂无简介',
    typeList: TYPE_LIST,
    sortList: SORT_LIST,
    typeIndex: 0,
    sortIndex: 0,
    posts: [] as PostView[],
    displayPosts: [] as PostView[],
    searchMode: false,
    searchKeyword: '',
    searchFocus: false,
    pushLevelText: '',
    photos: [] as PhotoView[],
    page: 1,
    hasMore: false,
    listLoading: false,
    listReqSeq: 0,
    emptyText: '暂无内容',
  },

  themeUnsubscribe: null as (() => void) | null,
  destroyed: false,
  _avatarStep: 0,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const layout = getNavigationLayout();
    const societyId = query.societyId ?? '';
    this.setData({ ...layout, societyId });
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
    await this.reload();
  },

  // 头像随滚动分档淡出（仅档位变化时 setData）
  onPageScroll(e: { scrollTop: number }) {
    const step = 4;
    const range = 160;
    const progress = Math.max(0, Math.min(1, e.scrollTop / range));
    const tier = Math.round(progress * step);
    if (tier === this._avatarStep) return;
    this._avatarStep = tier;
    this.setData({ avatarOpacity: Number((1 - tier / step).toFixed(2)) });
  },

  async onPullDownRefresh() {
    await this.reload();
    wx.stopPullDownRefresh();
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.listLoading) void this.loadPosts(false);
  },

  onBack() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
      return;
    }
    wx.switchTab({ url: '/pages/square/index' });
  },

  async reload() {
    this.setData({ loading: true });
    try {
      const society = await getSocietyDetail(this.data.societyId);
      const intro = society.intro ?? '';
      // 读取本设备社团管理员登录态（登录成功写入）；命中当前社团即视为管理态
      const session = getSocietyAdminSession();
      const adminSessionActive = !!session && session.societyId === society.id;
      this.setData({
        society,
        introText: intro || '暂无简介',
        hasMoreIntro: intro.includes('\n') || intro.length > 60,
        pushLevelText: pushLevelLabelOf(society.level),
        adminSessionActive,
        canManage: society.canManage || adminSessionActive,
      });
      await this.loadPosts(true);
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadPosts(reset: boolean) {
    // 重置加载（切 tab/排序）可抢占旧请求；分页加载需等当前请求结束
    if (!reset && this.data.listLoading) return;
    if (!reset && !this.data.hasMore) return;
    const seq = this.data.listReqSeq + 1;
    const page = reset ? 1 : this.data.page + 1;
    const type = TYPE_LIST[this.data.typeIndex]?.key ?? 'timeline';
    const sort = SORT_LIST[this.data.sortIndex]?.key ?? 'hot';
    this.setData({ listReqSeq: seq, listLoading: true });
    try {
      const res = await getSocietyPosts(this.data.societyId, { type, sort, page, pageSize: 20 });
      if (this.destroyed || this.data.listReqSeq !== seq) return;
      const mapped = res.list.map(toPostView);
      if (type === 'photo') {
        const photos = flattenPhotos(res.list);
        this.setData({
          photos: reset ? photos : [...this.data.photos, ...photos],
          hasMore: res.hasMore,
          page,
          emptyText: '暂无相册内容',
        });
      } else {
        const nextPosts = reset ? mapped : [...this.data.posts, ...mapped];
        this.setData({
          posts: nextPosts,
          displayPosts: filterPosts(nextPosts, this.data.searchKeyword),
          hasMore: res.hasMore,
          page,
          emptyText: '暂无帖子',
        });
      }
    } catch {
      /* toast */
    } finally {
      if (!this.destroyed && this.data.listReqSeq === seq) this.setData({ listLoading: false });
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
      displayPosts: [],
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
    this.setData({ sortIndex: index, posts: [], displayPosts: [], photos: [], page: 1, hasMore: false });
    wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    await this.loadPosts(true);
  },

  // ===== 社团帖子页内搜索（后端无社团内帖子搜索接口，过滤已加载帖子，滚动继续加载） =====

  toggleSearch() {
    if (!this.data.society) return;
    const patch: { searchMode: boolean; searchFocus: boolean; typeIndex?: number; photos?: PhotoView[] } = {
      searchMode: true,
      searchFocus: true,
    };
    if (this.data.typeIndex !== 0) {
      patch.typeIndex = 0;
      patch.photos = [];
    }
    this.setData(patch, () => {
      if (this.data.posts.length === 0 && !this.data.listLoading) void this.loadPosts(true);
    });
  },

  closeSearch() {
    this.setData({
      searchMode: false,
      searchFocus: false,
      searchKeyword: '',
      displayPosts: this.data.posts,
    });
  },

  onSearchInput(e: WechatMiniprogram.Input) {
    const keyword = e.detail.value || '';
    this.setData({
      searchKeyword: keyword,
      displayPosts: filterPosts(this.data.posts, keyword),
    });
  },

  onSearchClear() {
    this.setData({ searchKeyword: '', displayPosts: this.data.posts });
  },

  onShareTap() {
    // noop：仅阻止冒泡，分享由 button open-type="share" 触发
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
        pushLevelText: pushLevelLabelOf(res.level),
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
    const id = String(e.currentTarget.dataset.id ?? '');
    const index = this.data.posts.findIndex((p) => p.id === id);
    if (index < 0) return;
    const post = this.data.posts[index];
    if (!post || !post.needsExpand) return;
    const expanded = !post.expanded;
    const displayContent = expanded ? post.content : post.content.slice(0, 80) + '…';
    this.setData({
      posts: this.data.posts.map((p, i) => (i === index ? { ...p, expanded, displayContent } : p)),
      displayPosts: this.data.displayPosts.map((p) =>
        p.id === id ? { ...p, expanded, displayContent } : p,
      ),
    });
  },

  openPost(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },

  // 帖子卡片评论数入口：跳详情并自动聚焦评论框
  openComment(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}&focus=1` });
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

  // ===== P24-05 社团主页管理能力（canManage 或本设备管理员登录态） =====

  goStream() {
    const name = this.data.society?.name ?? '';
    wx.navigateTo({
      url: `/pages/society/stream/index?societyId=${encodeURIComponent(this.data.societyId)}&name=${encodeURIComponent(name)}`,
    });
  },

  goCreatePost() {
    // P25-W2 主页发帖带 societyId：发帖成功后同时挂到当前社团主页
    wx.navigateTo({
      url: `/pages/post-create/index?societyId=${encodeURIComponent(this.data.societyId)}`,
    });
  },

  openAdminMore() {
    const items: Array<{ key: string; label: string }> = [
      { key: 'stream', label: '社团流水' },
      { key: 'post', label: '发布帖子' },
    ];
    if (this.data.society?.loginCode) items.push({ key: 'code', label: '复制社团登录码' });
    if (this.data.adminSessionActive) items.push({ key: 'logout', label: '退出管理员登录态' });
    wx.showActionSheet({
      itemList: items.map((i) => i.label),
      success: (res) => {
        const item = items[res.tapIndex];
        if (!item) return;
        if (item.key === 'stream') this.goStream();
        else if (item.key === 'post') this.goCreatePost();
        else if (item.key === 'code') {
          wx.setClipboardData({
            data: this.data.society?.loginCode ?? '',
            success: () => wx.showToast({ title: '登录码已复制', icon: 'none' }),
          });
        } else if (item.key === 'logout') {
          setSocietyAdminSession(null);
          this.setData({ adminSessionActive: false, canManage: !!this.data.society?.canManage });
          wx.showToast({ title: '已退出管理员登录态', icon: 'none' });
        }
      },
    });
  },

  // 管理态帖子操作：删除帖子（后端校验平台管理员/帖子所属社团管理员/作者）
  openPostManage(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.showActionSheet({
      itemList: ['删除帖子'],
      success: (res) => {
        if (res.tapIndex !== 0) return;
        wx.showModal({
          title: '删除帖子',
          content: '确定删除该社团帖子吗？删除后不可恢复。',
          confirmText: '删除',
          confirmColor: '#E63946',
          success: async (r) => {
            if (!r.confirm) return;
            try {
              await deletePost(id);
              wx.showToast({ title: '已删除', icon: 'success' });
              await this.reload();
            } catch {
              /* toast 已由 request 处理 */
            }
          },
        });
      },
    });
  },

  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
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

function pushLevelLabelOf(level: number): string {
  if (level === 0) return '不提醒';
  if (level === 1) return 'App提醒';
  if (level === 2) return '推送提醒';
  return '';
}

function filterPosts(list: PostView[], keyword: string): PostView[] {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return list;
  return list.filter(
    (p) =>
      p.content.toLowerCase().includes(kw) ||
      p.authorNickname.toLowerCase().includes(kw) ||
      (p.boardName || '').toLowerCase().includes(kw),
  );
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
