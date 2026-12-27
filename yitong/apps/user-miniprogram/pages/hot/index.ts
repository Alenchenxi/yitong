import type { AppInstance } from '../../app';
import {
  getHotTen,
  getHotBoards,
  getHotHistory,
  getHotTopics,
  getHotActivities,
  getHotCommunities,
  type HotPostItemVo,
  type HotBoardItemVo,
  type HotHistoryItemVo,
  type HotTopicItemVo,
  type HotActivityItemVo,
  type HotCommunityItemVo,
} from '../../services/hot';

// P0-33 热榜页（交互对照 reverse/out/duoduo/src/pages/classify 原版实现）：
// 单页长滚动 + 顶部吸顶三段锚点（校内十大 / 热门版块 / 历史热帖）+ scroll-spy 高亮；
// 1) 校内十大：01~10 排行行（前 3 高亮）、meta（评论/点赞/阅读）、标题两行截断（34/50rpx）、封面缩略图、
//    版块标签 + 作者头像/昵称/相对时间、骨架加载；本地 Storage `hotReadSnsId` 记录已读置灰；
// 2) 热门版块：TOP 徽章（前 3 特殊底色）、首字圆标、版块名、活跃度（近 24h 新帖 + 近 24h 评论）、
//    最新帖摘要（可点直达帖子详情，无 lastPostId 不响应且不冒泡）；整行点击进版块页；
// 3) 历史热帖：进入过校内十大前三的帖子按打标时间倒序、按日分组（分组头只显示原版 dateString 日期字符串）、触底分页；
//    顶部首次提示条（Storage `showHotHistoryTip` 只展示一次）+ 原版同款两列 multiSelector 时光机
//    （近期 1~24 小时前 / 13 个自然月逐日〔原版：当年 1 月..当月 + 上年对应月..12 月〕，
//    选中传 Unix 秒级 timestamp 做榜单快照；时光机条恒显原版固定文案，无清除按钮）。
// 锚点点击仅滚动不重拉（原版行为）；刷新只走下拉刷新/首次进入加载。
// 原版长按菜单（不感兴趣/拉黑）本项目无此体系，本页不做；原版 30s 自动刷新本页不做（下拉刷新即可）。
// 页面根节点 theme-{{theme}}，样式只用 --color-* 变量；无底部固定操作栏（普通页面滚动）。
// WXML 零方法调用/零数组对象字面量：所有文案、排名、日期、相对时间均在 TS 预计算。

const HOT_READ_STORAGE_KEY = 'hotReadSnsId';
const HOT_HISTORY_TIP_KEY = 'showHotHistoryTip'; // 原版同名 key：首次展示后置 1，仅展示一次

type Theme = 'light' | 'dark';

interface TenDisplayItem extends HotPostItemVo {
  rankText: string;
  rankTop: boolean;
  metaText: string;
  boardTag: string;
  timeText: string;
  avatarChar: string;
  hasAvatar: boolean;
  read: boolean;
  showVideoBadge: boolean;
}

interface BoardDisplayItem extends HotBoardItemVo {
  rankText: string;
  rankTop: boolean;
  logoChar: string;
  activityDetailText: string;
  lastPostPreview: string;
  hasLastPost: boolean;
}

interface HistoryDisplayItem extends HotHistoryItemVo {
  rankText: string;
  rankTop: boolean;
  metaText: string;
  boardTag: string;
  timeText: string;
  avatarChar: string;
  hasAvatar: boolean;
  read: boolean;
  showVideoBadge: boolean;
  dateString: string;
  showDate: boolean;
}

interface TimeMachineOption {
  name: string;
  value: number;
}

// P23-01 趋势榜单展示项（文案/排名等全部 TS 预计算，WXML 零方法调用）
interface TrendTopicDisplayItem extends HotTopicItemVo {
  rankText: string;
  heatText: string;
  postText: string;
}

interface TrendActivityDisplayItem extends HotActivityItemVo {
  rankText: string;
  metaText: string;
  timeText: string;
  communityTag: string;
  coverChar: string;
}

interface TrendCommunityDisplayItem extends HotCommunityItemVo {
  rankText: string;
  logoChar: string;
  metaText: string;
  activityText: string;
}

function formatStartText(iso: string | null): string {
  if (!iso) return '长期活动';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '时间待定';
  return `${d.getMonth() + 1}月${d.getDate()}日 开始`;
}

function buildTrendTopicItems(list: HotTopicItemVo[]): TrendTopicDisplayItem[] {
  return list.map((topic, index) => ({
    ...topic,
    rankText: rankLabel(index),
    heatText: `热度 ${topic.heat}`,
    postText: `近7天 ${topic.recentPostCount} 帖 · 共 ${topic.postCount} 帖`,
  }));
}

function buildTrendActivityItems(list: HotActivityItemVo[]): TrendActivityDisplayItem[] {
  return list.map((activity, index) => ({
    ...activity,
    rankText: rankLabel(index),
    metaText: `${activity.interestCount} 人感兴趣 · ${activity.approvedCount} 人报名`,
    timeText: formatStartText(activity.startTime),
    communityTag: activity.communityName || '平台活动',
    coverChar: (activity.title || '活').slice(0, 1),
  }));
}

function buildTrendCommunityItems(list: HotCommunityItemVo[]): TrendCommunityDisplayItem[] {
  return list.map((community, index) => ({
    ...community,
    rankText: rankLabel(index),
    logoChar: (community.name || '圈').slice(0, 1),
    metaText: `成员 ${community.memberCount} · 近7天 ${community.recentPostCount} 帖`,
    activityText: `活跃度 ${community.activityScore}`,
  }));
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

// 相对时间：刚刚 / N分钟前 / N小时前 / N天前 / MM-DD（与 duoduo friendlyTime 展示意图一致）
function formatRelativeTime(iso: string): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = Date.now() - t;
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / (60 * 1000))}分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / (60 * 60 * 1000))}小时前`;
  if (diff < 30 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / (24 * 60 * 60 * 1000))}天前`;
  const d = new Date(t);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// 日期分组键（本地自然日，YYYY-MM-DD；原版 formatTime(..., 'date') 为 YYYY-MM-DD）
function formatDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function rankLabel(index: number): string {
  const rank = index + 1;
  return rank < 10 ? `0${rank}` : `${rank}`;
}

function buildPostMeta(p: HotPostItemVo): string {
  return `${p.commentCount} 评论 · ${p.likeCount} 点赞 · ${p.viewCount} 阅读`;
}

function buildTenItems(list: HotPostItemVo[], readSet: Set<string>): TenDisplayItem[] {
  return list.map((p, index) => ({
    ...p,
    rankText: rankLabel(index),
    rankTop: index < 3,
    metaText: buildPostMeta(p),
    boardTag: p.boardName ? `#${p.boardName}` : '',
    timeText: formatRelativeTime(p.createdAt),
    avatarChar: p.isAnonymous ? '匿' : (p.authorNickname || '?').slice(0, 1),
    hasAvatar: !p.isAnonymous && !!p.authorAvatarUrl,
    read: readSet.has(p.id),
    showVideoBadge: !!(p.isVideo || p.videoUrl),
  }));
}

function buildBoardItems(list: HotBoardItemVo[]): BoardDisplayItem[] {
  return list.map((b, index) => ({
    ...b,
    rankText: rankLabel(index),
    rankTop: index < 3,
    logoChar: (b.name || '?').slice(0, 1),
    activityDetailText: `近24h +${b.recentPostCount} 帖 · ${b.recentCommentCount} 评论 · 共 ${b.postCount} 帖`,
    hasLastPost: !!b.lastPostContent,
    lastPostPreview: b.lastPostContent || '暂无帖子',
  }));
}

// 历史热帖按日分组：日期变化处 showDate = true（跨页追加时与上一页最后一项比较）
function buildHistoryItems(
  list: HotHistoryItemVo[],
  existing: HistoryDisplayItem[],
  readSet: Set<string>,
): HistoryDisplayItem[] {
  let prevDate = existing.length > 0 ? existing[existing.length - 1]!.dateString : '';
  const startRank = existing.length;
  return list.map((p, index) => {
    const dateString = formatDateKey(p.createdAt);
    const showDate = dateString !== prevDate;
    prevDate = dateString;
    const globalIndex = startRank + index;
    return {
      ...p,
      rankText: rankLabel(globalIndex),
      rankTop: globalIndex < 3,
      metaText: buildPostMeta(p),
      boardTag: p.boardName ? `#${p.boardName}` : '',
      timeText: formatRelativeTime(p.createdAt),
      avatarChar: p.isAnonymous ? '匿' : (p.authorNickname || '?').slice(0, 1),
      hasAvatar: !p.isAnonymous && !!p.authorAvatarUrl,
      read: readSet.has(p.id),
      showVideoBadge: !!(p.isVideo || p.videoUrl),
      dateString,
      showDate,
    };
  });
}

Page({
  data: {
    theme: 'light' as Theme,
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    // 顶部吸顶四段锚点（原版 areaList：图标+名称，选中态下划线/加粗；图标用简单字符代替原版网络图）
    areaList: [
      { id: 'hotTen', icon: '/assets/icons/ui-star-filled.png', name: '校内十大' },
      { id: 'hotTrend', icon: '/assets/icons/ui-share.png', name: '话题趋势' },
      { id: 'hotTopic', icon: '▦', name: '热门版块' },
      { id: 'hotHistory', icon: '◷', name: '历史热帖' },
    ],
    activeAreaId: 'hotTen',
    headerHeightPx: 48,
    skeletonRows: [1, 2, 3, 4, 5],
    skeletonBoards: [1, 2, 3],

    // 校内十大
    tenList: [] as TenDisplayItem[],
    tenLoading: true,
    tenFailed: false,

    // P23-01 趋势榜单（话题 / 活动 / 圈子）
    trendTopics: [] as TrendTopicDisplayItem[],
    trendActivities: [] as TrendActivityDisplayItem[],
    trendCommunities: [] as TrendCommunityDisplayItem[],
    trendLoading: true,
    trendFailed: false,

    // 热门版块
    boardsList: [] as BoardDisplayItem[],
    boardsLoading: true,
    boardsFailed: false,

    // 历史热帖
    historyItems: [] as HistoryDisplayItem[],
    historyLoading: true,
    historyFailed: false,
    historyHasMore: true,
    historyNextCursor: null as string | null,
    historyEmptyText: '还没有历史热帖',
    showHotHistoryTip: false,
    // 时间机器（原版两列 multiSelector）
    timeMachineRange: [[], []] as [TimeMachineOption[], TimeMachineOption[]],
    timeMachineValue: [] as number[],
  },

  themeUnsubscribe: null as (() => void) | null,
  _stickyHeightPx: 48,
  _scrollGuardUntil: 0, // 程序化 pageScrollTo 期间暂停 scroll-spy，避免平滑滚动途中高亮被中间段覆盖
  _measureTimer: null as ReturnType<typeof setTimeout> | null,
  _sectionOffsets: [] as Array<{ id: string; top: number }>,
  _readIds: [] as string[],
  _readSet: new Set<string>(),
  _tenSeq: 0,
  _boardsSeq: 0,
  _historySeq: 0,
  _trendSeq: 0,
  _timeMachineTimestamp: undefined as number | undefined,
  _dayList: [] as TimeMachineOption[][],

  onLoad() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    // P0-25 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });

    // 已读记录（原版 hotReadSnsId：点击过的帖子在榜单中置灰）
    this.loadReadIds();

    // 首次进入提示条（原版语义：展示一次后 storage 记 1，关闭后不再出现）
    let showHotHistoryTip = false;
    try {
      showHotHistoryTip = !wx.getStorageSync(HOT_HISTORY_TIP_KEY);
      if (showHotHistoryTip) wx.setStorageSync(HOT_HISTORY_TIP_KEY, 1);
    } catch {
      showHotHistoryTip = false;
    }
    this.setData({ showHotHistoryTip });

    // 原版同款两列时间机器选项：近期 1~24 小时前 + 13 个自然月逐日
    this.buildTimeMachineRange();

    void this.loadTen();
    void this.loadTrends();
    void this.loadBoards();
    void this.reloadHistory();
  },

  onReady() {
    this.measureHeader();
    this.measureSections();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    if (this._measureTimer) {
      clearTimeout(this._measureTimer);
      this._measureTimer = null;
    }
  },

  onPullDownRefresh() {
    void Promise.all([this.loadTen(), this.loadTrends(), this.loadBoards(), this.reloadHistory()])
      .finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    void this.loadMoreHistory();
  },

  // 滚动监听：以三段 section 的文档偏移做 scroll-spy（吸顶 tab 高亮当前段）
  onPageScroll(e: { scrollTop: number }) {
    // 程序化滚动保护：pageScrollTo 后约 250ms 内不更新高亮（对齐原版点锚点仅滚动 + 高亮锁定）
    if (Date.now() < this._scrollGuardUntil) return;
    if (this._sectionOffsets.length === 0) return;
    const y = e.scrollTop + this._stickyHeightPx + 12;
    let active = 'hotTen';
    for (const sec of this._sectionOffsets) {
      if (y >= sec.top) active = sec.id;
    }
    if (active !== this.data.activeAreaId) this.setData({ activeAreaId: active });
  },

  // 吸顶头部高度动态测量（原版动态 topHeight）：同时供时间机器条 sticky top 与 pageScrollTo offset 使用，
  // 避免提示条换行/字体缩放导致固定 76rpx 估算失配。
  measureHeader() {
    const q = wx.createSelectorQuery();
    q.select('.hot-header').boundingClientRect();
    q.exec((res) => {
      const rect = res[0] as { height?: number } | null;
      if (rect && typeof rect.height === 'number' && rect.height > 0) {
        const headerHeightPx = Math.ceil(rect.height);
        this._stickyHeightPx = headerHeightPx;
        if (headerHeightPx !== this.data.headerHeightPx) {
          this.setData({ headerHeightPx });
        }
      }
    });
  },

  // 程序化滚动到某段（点锚点 / 时间机器选择后）：只滚动不发请求，并加 ~250ms scroll-spy 保护
  scrollToArea(id: string) {
    this.setData({ activeAreaId: id });
    this._scrollGuardUntil = Date.now() + 250;
    wx.pageScrollTo({
      selector: `#${id}`,
      offsetTop: -this._stickyHeightPx,
      duration: 200,
    });
  },

  measureSections() {
    const q = wx.createSelectorQuery();
    q.select('#hotTen').boundingClientRect();
    q.select('#hotTrend').boundingClientRect();
    q.select('#hotTopic').boundingClientRect();
    q.select('#hotHistory').boundingClientRect();
    q.selectViewport().scrollOffset();
    q.exec((res) => {
      const offset = res[4] as { scrollTop?: number } | null;
      const scrollTop = offset?.scrollTop ?? 0;
      const ids = ['hotTen', 'hotTrend', 'hotTopic', 'hotHistory'];
      this._sectionOffsets = ids.map((id, idx) => {
        const rect = res[idx] as { top?: number } | null;
        return { id, top: rect && typeof rect.top === 'number' ? rect.top + scrollTop : 0 };
      });
    });
  },

  loadReadIds() {
    let ids: string[] = [];
    try {
      const raw = wx.getStorageSync(HOT_READ_STORAGE_KEY);
      if (Array.isArray(raw)) {
        ids = raw.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      ids = [];
    }
    this._readIds = ids;
    this._readSet = new Set(ids);
  },

  markRead(id: string) {
    if (!id) return;
    const next = [id, ...this._readIds.filter((item) => item !== id)].slice(0, 50);
    this._readIds = next;
    this._readSet = new Set(next);
    try {
      wx.setStorageSync(HOT_READ_STORAGE_KEY, next);
    } catch {
      // Storage 写入失败不影响浏览
    }
  },

  currentCommunityId(): string | undefined {
    const app = getApp<AppInstance>();
    return app.globalData.activeCommunityId || undefined;
  },

  // ===== 顶部锚点 tab（原版只 pageScrollTo，不重拉数据；刷新走下拉刷新/首次进入加载） =====
  onTapAreaItem(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    this.scrollToArea(id);
  },

  // 版块标签（#版块名）可点：catchtap 防冒泡进详情，跳转沿用项目现有版块页路由与参数
  onTapBoardTag(e: WechatMiniprogram.TouchEvent) {
    const { id, name } = e.currentTarget.dataset as { id?: string; name?: string };
    if (!id) return;
    wx.navigateTo({
      url: `/pages/board/board/index?boardId=${encodeURIComponent(id)}&boardName=${encodeURIComponent(name || '版块')}`,
    });
  },

  // ===== 校内十大 =====
  async loadTen() {
    const seq = ++this._tenSeq;
    this.setData({ tenLoading: true, tenFailed: false });
    try {
      const res = await getHotTen(this.currentCommunityId());
      if (seq !== this._tenSeq) return;
      this.setData(
        { tenList: buildTenItems(res.list, this._readSet), tenLoading: false },
        () => this.measureSections(),
      );
    } catch {
      if (seq !== this._tenSeq) return;
      this.setData({ tenLoading: false, tenFailed: true });
    }
  },

  onTapTen(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const idx = Number(e.currentTarget.dataset.index);
    if (!id) return;
    this.markRead(id);
    if (!Number.isNaN(idx)) {
      const current = this.data.tenList[idx];
      if (current && !current.read) this.setData({ [`tenList[${idx}].read`]: true });
    }
    wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },

  // ===== P23-01 趋势榜单（话题 / 活动 / 圈子）=====
  async loadTrends() {
    const seq = ++this._trendSeq;
    this.setData({ trendLoading: true, trendFailed: false });
    try {
      const [topics, activities, communities] = await Promise.all([
        getHotTopics(6, this.currentCommunityId()),
        getHotActivities(5, this.currentCommunityId()),
        getHotCommunities(5),
      ]);
      if (seq !== this._trendSeq) return;
      this.setData(
        {
          trendTopics: buildTrendTopicItems(topics.list),
          trendActivities: buildTrendActivityItems(activities.list),
          trendCommunities: buildTrendCommunityItems(communities.list),
          trendLoading: false,
        },
        () => this.measureSections(),
      );
    } catch {
      if (seq !== this._trendSeq) return;
      this.setData({ trendLoading: false, trendFailed: true });
    }
  },

  goSearch() {
    wx.navigateTo({ url: '/pages/content-search/index' });
  },

  goTopicsPlaza() {
    wx.navigateTo({ url: '/pages/hot/topics/index' });
  },

  goActivityPlaza() {
    wx.navigateTo({ url: '/pages/activity/index' });
  },

  goCommunityPlaza() {
    wx.navigateTo({ url: '/pages/community/plaza/index' });
  },

  onTapTrendTopic(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/hot/topic/index?kind=topic&id=${encodeURIComponent(id)}` });
  },

  onTapTrendActivity(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/activity/detail/index?id=${encodeURIComponent(id)}` });
  },

  onTapTrendCommunity(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/community/list/index?id=${encodeURIComponent(id)}` });
  },

  // ===== 热门版块 =====
  async loadBoards() {
    const seq = ++this._boardsSeq;
    this.setData({ boardsLoading: true, boardsFailed: false });
    try {
      const res = await getHotBoards(10, this.currentCommunityId());
      if (seq !== this._boardsSeq) return;
      this.setData(
        { boardsList: buildBoardItems(res.list), boardsLoading: false },
        () => this.measureSections(),
      );
    } catch {
      if (seq !== this._boardsSeq) return;
      this.setData({ boardsLoading: false, boardsFailed: true });
    }
  },

  onTapBoard(e: WechatMiniprogram.TouchEvent) {
    const { id, name } = e.currentTarget.dataset as { id?: string; name?: string };
    if (!id) return;
    wx.navigateTo({
      url: `/pages/board/board/index?boardId=${encodeURIComponent(id)}&boardName=${encodeURIComponent(name || '版块')}`,
    });
  },

  // 最新帖摘要行直达帖子详情（catchtap 不冒泡进版块；无 lastPostId 时无效）
  onTapBoardLastPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },

  // ===== 历史热帖 + 时间机器 =====
  updateHistoryEmptyText() {
    this.setData({
      historyEmptyText: this._timeMachineTimestamp !== undefined
        ? '这个时间点还没有历史热帖'
        : '还没有历史热帖',
    });
  },

  async reloadHistory() {
    const seq = ++this._historySeq;
    this.updateHistoryEmptyText();
    this.setData({
      historyItems: [],
      historyNextCursor: null,
      historyHasMore: true,
      historyFailed: false,
      historyLoading: true,
    });
    await this.fetchHistoryPage(seq, undefined, true);
  },

  async loadMoreHistory() {
    if (this.data.historyLoading || !this.data.historyHasMore || this.data.historyFailed) return;
    if (this.data.historyItems.length === 0) return;
    const seq = ++this._historySeq;
    this.setData({ historyLoading: true });
    await this.fetchHistoryPage(seq, this.data.historyNextCursor ?? undefined, false);
  },

  async fetchHistoryPage(seq: number, cursor: string | undefined, reset: boolean) {
    try {
      const res = await getHotHistory(
        cursor,
        this._timeMachineTimestamp,
        20,
        this.currentCommunityId(),
      );
      if (seq !== this._historySeq) return;
      const pageItems = buildHistoryItems(res.list, reset ? [] : this.data.historyItems, this._readSet);
      const items = reset ? pageItems : [...this.data.historyItems, ...pageItems];
      this.setData(
        {
          historyItems: items,
          historyNextCursor: res.nextCursor,
          historyHasMore: res.hasMore,
          historyFailed: false,
          historyLoading: false,
        },
        () => {
          if (reset) this.measureSections();
        },
      );
    } catch {
      if (seq !== this._historySeq) return;
      if (reset) {
        this.setData({ historyLoading: false, historyFailed: true, historyItems: [], historyHasMore: false });
      } else {
        // 翻页失败保留已有列表，下次触底可重试
        this.setData({ historyLoading: false });
      }
    }
  },

  onTapHistory(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const idx = Number(e.currentTarget.dataset.index);
    if (!id) return;
    this.markRead(id);
    if (!Number.isNaN(idx)) {
      const current = this.data.historyItems[idx];
      if (current && !current.read) this.setData({ [`historyItems[${idx}].read`]: true });
    }
    wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },

  // 首次提示条：仅展示一次，关闭后不再出现（storage 已在首次展示时置 1）
  closeHotHistoryTip() {
    this.setData({ showHotHistoryTip: false });
    if (this._measureTimer) clearTimeout(this._measureTimer);
    this._measureTimer = setTimeout(() => {
      this._measureTimer = null;
      this.measureHeader();
      this.measureSections();
    }, 0);
  },

  // 原版同款两列 multiSelector（照原版 refreshTimeMachineList 语义）：
  // 列 0 =「近期」+ 13 个自然月；列 1 = 小时 / 该月逐日；日快照 = 次日 00:00（Unix 秒）
  buildTimeMachineRange() {
    const now = new Date();
    const nowSec = Math.floor(now.getTime() / 1000);
    const nowYear = now.getFullYear();
    const nowMonth = now.getMonth();
    const monthList: TimeMachineOption[] = [{ name: '近期', value: -1 }];
    const dayList: TimeMachineOption[][] = [];

    // 列 0「近期」对应的列 1：1 小时前 ~ 24 小时前（仍为快照时间戳）
    const recentHours: TimeMachineOption[] = [];
    for (let h = 1; h <= 24; h += 1) {
      recentHours.push({ name: `${h}小时前`, value: nowSec - h * 3600 });
    }
    dayList.push(recentHours);

    // 原版 13 个自然月：当年 1 月..当月 + 上年对应月..12 月（顺序从本月倒推跨年）
    // 原版月份文案：当年「M月」、跨年「YYYY年M月」
    for (let i = 0; i < 13; i += 1) {
      const first = new Date(nowYear, nowMonth - i, 1);
      const year = first.getFullYear();
      const month = first.getMonth();
      monthList.push({
        name: year === nowYear ? `${month + 1}月` : `${year}年${month + 1}月`,
        value: i + 1,
      });
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      // 原版 refreshTimeMachineList 当月只生成 1..今日（c = t === a ? n : c 语义），避免出现未来日期；
      // 其余月份维持整月。
      const maxDay = i === 0 ? Math.min(daysInMonth, now.getDate()) : daysInMonth;
      const days: TimeMachineOption[] = [];
      for (let day = 1; day <= maxDay; day += 1) {
        // 原版日文案只显示「D日」；日快照取次日 00:00（含所选自然日全天，避免漏当日最后 1 秒打标帖）
        const nextDayStartSec = Math.floor(new Date(year, month, day + 1).getTime() / 1000);
        days.push({ name: `${day}日`, value: nextDayStartSec });
      }
      dayList.push(days);
    }

    this._dayList = dayList;
    const firstDays = dayList[0] ?? [];
    this.setData({
      timeMachineRange: [monthList, firstDays],
      timeMachineValue: [],
    });
  },

  onTimeMachineColumnChange(e: WechatMiniprogram.CustomEvent) {
    const detail = e.detail as { column?: number; value?: number };
    if (detail.column !== 0) return;
    const monthIndex = detail.value ?? 0;
    const days = this._dayList[monthIndex] ?? this._dayList[0] ?? [];
    this.setData({ 'timeMachineRange[1]': days });
  },

  onTimeMachineChange(e: WechatMiniprogram.CustomEvent) {
    const detail = e.detail as { value?: number[] };
    const values = (detail.value || []).map((v) => (v === null || v === undefined ? 0 : v));
    const monthIndex = values[0] ?? 0;
    const dayIndex = values[1] ?? 0;
    if (
      this.data.timeMachineValue[0] === monthIndex &&
      this.data.timeMachineValue[1] === dayIndex
    ) {
      return;
    }
    const days = this._dayList[monthIndex] ?? this._dayList[0] ?? [];
    if (days.length === 0) return;
    const safeDayIndex = Math.min(Math.max(dayIndex, 0), days.length - 1);
    const day = days[safeDayIndex];
    if (!day) return;
    this._timeMachineTimestamp = day.value;
    this.setData({ timeMachineValue: [monthIndex, safeDayIndex] });
    // 原版 reloadHotHistory 语义：滚到历史热帖段并重拉该段（只发历史列表请求）
    this.scrollToArea('hotHistory');
    void this.reloadHistory();
  },
});
