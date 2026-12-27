import type { AppInstance } from '../../app';
import {
  hotKeywords,
  searchAggregate,
  toggleLike,
  type PostVo,
  type SearchAggregateRange,
  type SearchAggregateSort,
  type SearchAggregateType,
  type SearchJobItem,
  type SearchSocietyItem,
} from '../../services/confession';
import {
  listPosts as listTreeholePosts,
  getAnonymousToken,
  hasAnonToken,
  type AnonPostVo,
} from '../../services/treehole';
import { addHistory, getHistory, clearHistory, removeHistory } from '../../utils/search-history';
import { formatTime } from '../../utils/auth';
import { bindThemePage, themePageInitData } from '../../stores/theme';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import {
  bindJobModuleVisibility,
  unbindJobModuleVisibility,
} from '../../utils/job-module';

// P5 内容搜索页：对齐逆向校友圈（pages/search/searchResult + searchType）
// P18-10：对照逆向 SearchIndex / searchResult / searchHistory 做 UI/UX 对齐：
// - 搜索框圆角化 + 清除图标（去文字搜索按钮，保留键盘 confirm）；热搜胶囊前 3 高亮；清空历史 showModal 确认
// - 筛选面板改为 tab 栏下方顶层下拉（遮罩 + 重置/收起），选中 tab 文字后带筛选图标两态
// - 结果富卡片：作者行 + 内容高亮分段 + 缩略图(lazy-load) + 版块标签 + 点赞/评论操作行；媒体三列贴片 / 闲置两列图卡
// - 保留 8 类型 / 4 排序 / 范围 / 历史10条 / 树洞 / 兼职 / 社团 / 游标翻页 / 请求序号防竞态
type TabKey = SearchAggregateType | 'treehole';
type ResultKind = 'post' | 'job' | 'society' | 'treehole' | 'pending';

interface FilterOption {
  text: string;
  value: string;
}
interface FilterGroup {
  name: string;
  text: string;
  options: FilterOption[];
}
interface FilterOptionView extends FilterOption {
  active: boolean;
}
interface FilterGroupView {
  name: string;
  text: string;
  options: FilterOptionView[];
}
interface TypeConfig {
  key: TabKey;
  label: string;
  kind: ResultKind;
  postFilter?: 'trade' | 'media';
  pendingHint?: string;
  filterGroups: FilterGroup[];
}
interface TypeView {
  key: TabKey;
  label: string;
  hasFilter: boolean;
}
interface HotWordView {
  text: string;
  hot: boolean;
  business: boolean;
}

const SORT_OPTIONS: FilterOption[] = [
  { text: '最新', value: 'time' },
  { text: '最热', value: 'hot' },
  { text: '最多点赞', value: 'favor' },
  { text: '最多评论', value: 'comment_count' },
];
const RANGE_OPTIONS: FilterOption[] = [
  { text: '只看本校', value: 'local' },
  { text: '全网搜索', value: 'all' },
];
const FILE_SORT_OPTIONS: FilterOption[] = [
  { text: '最新', value: 'time' },
  { text: '最多下载', value: 'download_count' },
  { text: '评分最高', value: 'rate' },
];
const SORT_GROUP = (options: FilterOption[]): FilterGroup => ({
  name: 'sort',
  text: '排序依据',
  options,
});
const RANGE_GROUP: FilterGroup = { name: 'range', text: '搜索范围', options: RANGE_OPTIONS };

// 逆向 SearchTypeList 对齐（8 类型 + 各自筛选项）
const TYPE_LIST: TypeConfig[] = [
  { key: 'timeline', label: '帖子', kind: 'post', filterGroups: [SORT_GROUP(SORT_OPTIONS), RANGE_GROUP] },
  {
    key: 'trade',
    label: '闲置',
    kind: 'post',
    postFilter: 'trade',
    filterGroups: [SORT_GROUP(SORT_OPTIONS), RANGE_GROUP],
  },
  { key: 'party', label: '攒局', kind: 'pending', pendingHint: '攒局搜索请前往攒局页进行', filterGroups: [] },
  {
    key: 'media',
    label: '媒体',
    kind: 'post',
    postFilter: 'media',
    filterGroups: [SORT_GROUP(SORT_OPTIONS), RANGE_GROUP],
  },
  { key: 'job', label: '招聘', kind: 'job', filterGroups: [] },
  {
    key: 'society',
    label: '社团',
    kind: 'society',
    filterGroups: [SORT_GROUP(SORT_OPTIONS), RANGE_GROUP],
  },
  {
    key: 'file',
    label: '文件',
    kind: 'pending',
    pendingHint: '暂不支持文件搜索',
    filterGroups: [SORT_GROUP(FILE_SORT_OPTIONS), RANGE_GROUP],
  },
  { key: 'ymt', label: '羊毛团', kind: 'pending', pendingHint: '暂不支持羊毛团搜索', filterGroups: [RANGE_GROUP] },
];
const TREEHOLE_TYPE: TypeConfig = { key: 'treehole', label: '秘密校园', kind: 'treehole', filterGroups: [] };

const DEFAULT_FILTERS: Record<string, Record<string, string>> = {
  timeline: { sort: 'time', range: 'local' },
  trade: { sort: 'time', range: 'local' },
  media: { sort: 'time', range: 'local' },
  society: { sort: 'time', range: 'local' },
  file: { sort: 'time', range: 'local' },
  ymt: { range: 'local' },
};

// 关键词高亮分段（TS 预计算，WXML 只渲染 text，避免模板方法调用）
interface HighlightSeg {
  k: number;
  text: string;
  hit: boolean;
}

// P18-10 搜索结果富卡片精简视图（WXML 零方法调用 / 零字面量，字段全部 TS 预计算）
interface PostResultView {
  id: string;
  isAnonymous: boolean;
  nickname: string;
  avatar: string;
  avatarChar: string;
  contentSegments: HighlightSeg[];
  thumbs: string[];
  imgClass: string;
  cover: string;
  boardName: string;
  isSold: boolean; // P22 W2 闲置交易：已售出
  platformPublished: boolean;
  isVideo: boolean;
  likeCount: number;
  liked: boolean;
  commentCount: number;
  timeText: string;
}

function cloneDefaultFilters(): Record<string, Record<string, string>> {
  const copy: Record<string, Record<string, string>> = {};
  for (const key of Object.keys(DEFAULT_FILTERS)) {
    copy[key] = { ...(DEFAULT_FILTERS[key] ?? {}) };
  }
  return copy;
}

function splitHighlight(text: string, keyword: string): HighlightSeg[] {
  const src = text || '';
  const kw = keyword.trim();
  if (!kw || !src) return [{ k: 0, text: src, hit: false }];
  const lowerSrc = src.toLowerCase();
  const lowerKw = kw.toLowerCase();
  const segs: HighlightSeg[] = [];
  let cursor = 0;
  let k = 0;
  while (cursor <= src.length) {
    const idx = lowerSrc.indexOf(lowerKw, cursor);
    if (idx < 0) break;
    if (idx > cursor) segs.push({ k: k++, text: src.slice(cursor, idx), hit: false });
    segs.push({ k: k++, text: src.slice(idx, idx + kw.length), hit: true });
    cursor = idx + kw.length;
    if (kw.length === 0) break;
  }
  if (cursor < src.length) segs.push({ k: k++, text: src.slice(cursor), hit: false });
  if (!segs.length) segs.push({ k: 0, text: src, hit: false });
  return segs;
}

function toPostResultView(post: PostVo, keyword: string): PostResultView {
  const isAnonymous = !!post.isAnonymous;
  const nickname = isAnonymous ? '匿名' : post.authorNickname || '匿名用户';
  const avatar = isAnonymous ? '' : post.authorAvatarUrl || '';
  const avatarChar = nickname.slice(0, 1) || '匿';
  const images = Array.isArray(post.images) ? post.images.filter((url) => !!url) : [];
  const thumbs = images.slice(0, 3);
  if (thumbs.length === 0 && post.videoCover) thumbs.push(post.videoCover);
  const cover = thumbs[0] || '';
  let imgClass = '';
  if (thumbs.length === 1) imgClass = 'thumbs-1';
  else if (thumbs.length === 2) imgClass = 'thumbs-2';
  else if (thumbs.length >= 3) imgClass = 'thumbs-3';
  return {
    id: post.id,
    isAnonymous,
    nickname,
    avatar,
    avatarChar,
    contentSegments: splitHighlight(post.content, keyword),
    thumbs,
    imgClass,
    cover,
    boardName: post.boardName || '',
    isSold: post.tradeStatus === 'SOLD',
    platformPublished: !!post.platformPublished,
    isVideo: !!post.videoUrl,
    likeCount: post.likeCount ?? 0,
    liked: !!post.liked,
    commentCount: post.commentCount ?? 0,
    timeText: formatTime(post.createdAt),
  };
}

Page({
  data: {
    ...themePageInitData(),
    q: '',
    inputFocus: true,
    types: TYPE_LIST.map((t) => ({ key: t.key, label: t.label, hasFilter: t.filterGroups.length > 0 })) as TypeView[],
    type: 'timeline' as TabKey,
    resultKind: 'post' as ResultKind,
    filterMap: cloneDefaultFilters(),
    currentFilterGroups: [] as FilterGroupView[],
    filterChanged: false,
    currentHasFilter: true,
    filterVisible: false,
    anonymousContentEnabled: false,
    jobModuleEnabled: false,
    loading: false,
    history: [] as string[],
    historyExpanded: false,
    hasSearched: false,
    hotWords: [] as HotWordView[],
    nextCursor: null as string | null,
    hasMore: false,
    loadingMore: false,
    pendingHint: '',
    localFallback: false,
    postResults: [] as PostResultView[],
    jobResults: [] as Array<SearchJobItem & { titleSegments: HighlightSeg[]; descSegments: HighlightSeg[] }>,
    societyResults: [] as Array<SearchSocietyItem & { nameSegments: HighlightSeg[]; sloganSegments: HighlightSeg[] }>,
    treeholeResults: [] as Array<AnonPostVo & { timeText: string; contentSegments: HighlightSeg[] }>,
  },

  onLoad(options?: { keyword?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.updateAnonymousContentVisibility(enabled);
      if (changed && this.data.hasSearched) void this.runSearch();
    });
    bindJobModuleVisibility(this, (enabled) => {
      const changed = enabled !== this.data.jobModuleEnabled;
      const wasJobTab = this.data.type === 'job';
      this.updateJobModuleVisibility(enabled);
      if (changed && this.data.hasSearched && (wasJobTab || this.data.type === 'job')) void this.runSearch();
    });
    this.syncFilterView(this.data.type);
    // P17：版块/分区页搜索入口预填关键词并直接查询
    const rawKeyword = options?.keyword || '';
    if (rawKeyword) {
      let keyword = rawKeyword;
      try {
        keyword = decodeURIComponent(rawKeyword);
      } catch {
        keyword = rawKeyword;
      }
      this.setData({ q: keyword }, () => {
        void this.runSearch();
      });
    }
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    unbindAnonymousContentVisibility(this);
    unbindJobModuleVisibility(this);
  },

  buildTypeViews(anonymousEnabled: boolean, jobEnabled: boolean): TypeView[] {
    const list: TypeView[] = TYPE_LIST.filter((t) => jobEnabled || t.key !== 'job').map((t) => ({
      key: t.key,
      label: t.label,
      hasFilter: t.filterGroups.length > 0,
    }));
    // 保留既有树洞搜索能力：匿名内容开关开启时附加展示
    if (anonymousEnabled) {
      list.push({ key: TREEHOLE_TYPE.key, label: TREEHOLE_TYPE.label, hasFilter: false });
    }
    return list;
  },

  findTypeConfig(key: TabKey): TypeConfig {
    if (key === 'treehole') return TREEHOLE_TYPE;
    return TYPE_LIST.find((t) => t.key === key) ?? TYPE_LIST[0]!;
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    const resetTreehole = !enabled && this.data.type === 'treehole';
    const type = resetTreehole ? ('timeline' as TabKey) : this.data.type;
    this.setData({
      anonymousContentEnabled: enabled,
      type,
      types: this.buildTypeViews(enabled, this.data.jobModuleEnabled),
      ...(resetTreehole ? { resultKind: 'post' as ResultKind, filterVisible: false } : {}),
      ...(!enabled ? { treeholeResults: [] } : {}),
    });
    this.syncFilterView(type);
  },

  updateJobModuleVisibility(enabled: boolean) {
    const resetJob = !enabled && this.data.type === 'job';
    const type = resetJob ? ('timeline' as TabKey) : this.data.type;
    this.setData({
      jobModuleEnabled: enabled,
      type,
      types: this.buildTypeViews(this.data.anonymousContentEnabled, enabled),
      ...(resetJob ? { resultKind: 'post' as ResultKind, jobResults: [], filterVisible: false } : {}),
    });
    if (resetJob) this.syncFilterView(type);
  },

  async onShow() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const anonymousContentEnabled = await app.getAnonymousContentVisibility();
    this.updateAnonymousContentVisibility(anonymousContentEnabled);
    const jobModuleEnabled = await app.getJobModuleVisibility();
    this.updateJobModuleVisibility(jobModuleEnabled);
    this.setData({ history: getHistory() });
    void this.loadHot();
  },

  // P23-01 话题广场入口（校园话题 / 活动专题聚合页）
  goTopics() {
    wx.navigateTo({ url: '/pages/hot/topics/index' });
  },

  // P31 攒局类型引导：跳转攒局页搜索（content-search 不提供攒局搜索）
  goPartySearch() {
    wx.navigateTo({ url: '/pages/party/search/index' });
  },

  async loadHot() {
    try {
      const r = await hotKeywords();
      this.setData({
        hotWords: r.list
          .filter((item) => !!item.keyword)
          .map((item, index) => ({
            text: item.keyword,
            hot: index < 3,
            business: !!item.isBusiness,
          })),
      });
    } catch {
      // 热搜加载失败静默，不阻塞搜索
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ q: e.detail.value });
  },

  // P18-10 清除图标：清空输入并聚焦（同时回到热搜/历史首页，丢弃在途请求）
  onClearInput() {
    this._searchSeq += 1;
    this._fallbackToAll = false;
    this.setData(
      {
        q: '',
        inputFocus: false,
        hasSearched: false,
        loading: false,
        loadingMore: false,
        filterVisible: false,
        pendingHint: '',
        localFallback: false,
        postResults: [],
        jobResults: [],
        societyResults: [],
        treeholeResults: [],
        nextCursor: null,
        hasMore: false,
      },
      () => {
        this.setData({ inputFocus: true });
      },
    );
  },

  onConfirm() {
    void this.runSearch();
  },

  // 类型切换：选中 tab 且带筛选图标时切换顶层筛选浮层；换 tab 关闭浮层并重查
  switchType(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as TabKey | undefined;
    if (!key) return;
    if (key === this.data.type) {
      if (this.data.currentHasFilter) this.toggleFilterPanel();
      return;
    }
    this.setData({ type: key, filterVisible: false, inputFocus: false });
    this.syncFilterView(key);
    if (this.data.hasSearched) void this.runSearch();
  },

  // 计算当前类型的筛选面板展示视图（选中态在 TS 里算好，WXML 零方法调用）
  syncFilterView(key: TabKey) {
    const config = this.findTypeConfig(key);
    const values = this.data.filterMap[key] ?? {};
    const defaults = DEFAULT_FILTERS[key] ?? {};
    const groups: FilterGroupView[] = config.filterGroups.map((group) => ({
      name: group.name,
      text: group.text,
      options: group.options.map((opt) => ({
        text: opt.text,
        value: opt.value,
        active: values[group.name] === opt.value,
      })),
    }));
    const changed = config.filterGroups.some((group) => (values[group.name] ?? '') !== (defaults[group.name] ?? ''));
    this.setData({
      currentFilterGroups: groups,
      filterChanged: changed,
      currentHasFilter: config.filterGroups.length > 0,
    });
  },

  // 顶层下拉筛选浮层：打开前让原生 input 失焦，避免层级穿透
  toggleFilterPanel() {
    if (!this.data.currentHasFilter) return;
    const next = !this.data.filterVisible;
    this.setData({
      filterVisible: next,
      ...(next ? { inputFocus: false } : {}),
    });
  },

  closeFilter() {
    this.setData({ filterVisible: false });
  },

  noop() {},

  tapFilterOption(e: WechatMiniprogram.TouchEvent) {
    const group = e.currentTarget.dataset.group as string | undefined;
    const value = e.currentTarget.dataset.value as string | undefined;
    if (!group || !value) return;
    const key = this.data.type;
    this.setData({ [`filterMap.${key}.${group}`]: value });
    this.syncFilterView(key);
    if (this.data.hasSearched) void this.runSearch({ keepFilter: true });
  },

  resetFilter() {
    const key = this.data.type;
    const defaults = DEFAULT_FILTERS[key];
    if (!defaults) return;
    this.setData({ [`filterMap.${key}`]: { ...defaults } });
    this.syncFilterView(key);
    if (this.data.hasSearched) void this.runSearch({ keepFilter: true });
  },

  tapHistory(e: WechatMiniprogram.TouchEvent) {
    const kw = (e.currentTarget.dataset.kw as string) ?? '';
    this.setData({ q: kw });
    void this.runSearch();
  },

  // 单条历史删除（不触发搜索）
  deleteHistoryTap(e: WechatMiniprogram.TouchEvent) {
    const kw = (e.currentTarget.dataset.kw as string) ?? '';
    removeHistory(kw);
    this.setData({ history: getHistory() });
  },

  tapHot(e: WechatMiniprogram.TouchEvent) {
    const kw = (e.currentTarget.dataset.kw as string) ?? '';
    if (!kw) return;
    this.setData({ q: kw });
    void this.runSearch();
  },

  // P18-10 清空历史先确认（对齐逆向 searchHistory / SearchIndex historyClear）
  async clearHistoryTap() {
    if (!this.data.history.length) return;
    const res = await wx.showModal({
      title: '清空搜索历史',
      content: '确定清空所有搜索历史？',
      confirmText: '清空',
      confirmColor: this.data.themeColor,
    });
    if (!res.confirm) return;
    clearHistory();
    this.setData({ history: [], historyExpanded: false });
  },

  // 历史标签展开/收起（对齐逆向 SearchIndex switchAllHistory）
  toggleHistoryExpand() {
    this.setData({ historyExpanded: !this.data.historyExpanded });
  },

  currentRange(key: TabKey): SearchAggregateRange {
    const value = (this.data.filterMap[key] ?? {}).range;
    return value === 'all' ? 'all' : 'local';
  },

  currentSort(key: TabKey): SearchAggregateSort {
    const value = (this.data.filterMap[key] ?? {}).sort;
    if (value === 'hot' || value === 'favor' || value === 'comment_count' || value === 'download_count' || value === 'rate') {
      return value;
    }
    return 'time';
  },

  async runSearch(opts?: { keepFilter?: boolean }) {
    const q = this.data.q.trim();
    if (!q) {
      wx.showToast({ title: '请输入关键字', icon: 'none' });
      return;
    }
    const seq = ++this._searchSeq;
    this._fallbackToAll = false;
    const config = this.findTypeConfig(this.data.type);
    const app = getApp<AppInstance>();
    const activeCommunityId = app.globalData.activeCommunityId || undefined;
    this.setData({
      loading: true,
      hasSearched: true,
      resultKind: config.kind,
      ...(opts?.keepFilter ? {} : { filterVisible: false }),
      postResults: [],
      jobResults: [],
      societyResults: [],
      treeholeResults: [],
      pendingHint: '',
      localFallback: false,
      nextCursor: null,
      hasMore: false,
      loadingMore: false,
    });
    addHistory(q);
    this.setData({ history: getHistory() });
    try {
      if (config.kind === 'treehole') {
        if (!hasAnonToken()) await getAnonymousToken().catch(() => {});
        const range = this.currentRange(config.key);
        let r = await listTreeholePosts(
          undefined,
          'latest',
          undefined,
          range === 'local' ? activeCommunityId : undefined,
          q,
        );
        if (seq !== this._searchSeq) return;
        let localFallback = false;
        if (range === 'local' && r.list.length === 0) {
          const fallback = await listTreeholePosts(undefined, 'latest', undefined, undefined, q);
          if (seq !== this._searchSeq) return;
          if (fallback.list.length > 0) {
            r = fallback;
            localFallback = true;
          }
        }
        this._fallbackToAll = localFallback;
        this.setData({
          localFallback,
          treeholeResults: r.list.map((post) => ({
            ...post,
            timeText: formatTime(post.createdAt),
            contentSegments: splitHighlight(post.content, q),
          })),
        });
        return;
      }
      if (config.kind === 'job') {
        if (!this.data.jobModuleEnabled) {
          this.setData({ pendingHint: '兼职模块暂未开启' });
          return;
        }
        const r = await searchAggregate<SearchJobItem>(q, { type: 'job', limit: 20 });
        if (seq !== this._searchSeq) return;
        const jobFallback = !!r.localFallback;
        this._fallbackToAll = jobFallback;
        this.setData({
          localFallback: jobFallback,
          jobResults: r.list.map((item) => ({
            ...item,
            titleSegments: splitHighlight(item.title, q),
            descSegments: splitHighlight(item.description, q),
          })),
          nextCursor: r.nextCursor ?? null,
          hasMore: !!r.hasMore || !!r.nextCursor,
        });
        return;
      }
      if (config.kind === 'society') {
        const range = this.currentRange(config.key);
        const r = await searchAggregate<SearchSocietyItem>(q, {
          type: 'society',
          sort: this.currentSort(config.key),
          range,
          communityId: range === 'local' ? activeCommunityId : undefined,
          limit: 20,
        });
        if (seq !== this._searchSeq) return;
        this.setData({
          localFallback: !!r.localFallback,
          societyResults: r.list.map((item) => ({
            ...item,
            nameSegments: splitHighlight(item.name, q),
            sloganSegments: splitHighlight(item.slogan ?? '', q),
          })),
          nextCursor: null,
          hasMore: false,
        });
        return;
      }
      if (config.kind === 'pending') {
        const r = await searchAggregate(q, {
          type: config.key as SearchAggregateType,
          sort: this.currentSort(config.key),
          range: this.currentRange(config.key),
          communityId: this.currentRange(config.key) === 'local' ? activeCommunityId : undefined,
        });
        if (seq !== this._searchSeq) return;
        this.setData({ localFallback: false, pendingHint: r.hint || config.pendingHint || '暂无相关内容' });
        return;
      }
      const range = this.currentRange(config.key);
      const r = await searchAggregate<PostVo>(q, {
        type: config.key as SearchAggregateType,
        sort: this.currentSort(config.key),
        range,
        communityId: range === 'local' ? activeCommunityId : undefined,
        limit: 20,
      });
      if (seq !== this._searchSeq) return;
      const visiblePosts = this.data.anonymousContentEnabled
        ? r.list
        : r.list.filter((post) => !post.isAnonymous);
      const postFallback = !!r.localFallback;
      this._fallbackToAll = postFallback;
      this.setData({
        localFallback: postFallback,
        postResults: visiblePosts.map((p) => toPostResultView(p, q)),
        nextCursor: r.nextCursor ?? null,
        hasMore: !!r.hasMore || !!r.nextCursor,
      });
    } catch {
      if (seq !== this._searchSeq) return;
      wx.showToast({ title: '搜索失败', icon: 'none' });
    } finally {
      if (seq === this._searchSeq) this.setData({ loading: false });
    }
  },

  onReachBottom() {
    void this.loadMore();
  },

  openSociety(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    wx.navigateTo({ url: `/pages/society/homepage/index?societyId=${encodeURIComponent(id)}` });
  },

  // 触底翻页：帖子 / 招聘结果按游标加载，其余类型无分页
  async loadMore() {
    if (this.data.loading || this.data.loadingMore) return;
    const config = this.findTypeConfig(this.data.type);
    if (config.kind !== 'post' && config.kind !== 'job') return;
    if (config.kind === 'job' && !this.data.jobModuleEnabled) return;
    const q = this.data.q.trim();
    const cursor = this.data.nextCursor;
    if (!q || !this.data.hasSearched || !this.data.hasMore || !cursor) return;
    const seq = this._searchSeq;
    const app = getApp<AppInstance>();
    const activeCommunityId = app.globalData.activeCommunityId || undefined;
    this.setData({ loadingMore: true });
    try {
      if (config.kind === 'job') {
        const r = await searchAggregate<SearchJobItem>(q, {
          type: 'job',
          range: this._fallbackToAll ? 'all' : undefined,
          cursor,
          limit: 20,
        });
        if (seq !== this._searchSeq) return;
        this.setData({
          jobResults: [
            ...this.data.jobResults,
            ...r.list.map((item) => ({
              ...item,
              titleSegments: splitHighlight(item.title, q),
              descSegments: splitHighlight(item.description, q),
            })),
          ],
          nextCursor: r.nextCursor ?? null,
          hasMore: !!r.hasMore || !!r.nextCursor,
        });
        return;
      }
      const requestedRange = this.currentRange(config.key);
      const range = this._fallbackToAll ? 'all' : requestedRange;
      const r = await searchAggregate<PostVo>(q, {
        type: config.key as SearchAggregateType,
        sort: this.currentSort(config.key),
        range,
        communityId: range === 'local' ? activeCommunityId : undefined,
        cursor,
        limit: 20,
      });
      if (seq !== this._searchSeq) return;
      const visiblePosts = this.data.anonymousContentEnabled
        ? r.list
        : r.list.filter((post) => !post.isAnonymous);
      this.setData({
        postResults: [...this.data.postResults, ...visiblePosts.map((p) => toPostResultView(p, q))],
        nextCursor: r.nextCursor ?? null,
        hasMore: !!r.hasMore || !!r.nextCursor,
      });
    } catch {
      if (seq !== this._searchSeq) return;
      wx.showToast({ title: '加载失败', icon: 'none' });
    } finally {
      if (seq === this._searchSeq) this.setData({ loadingMore: false });
    }
  },

  // 帖子/闲置/媒体卡片点击进详情；评论操作带 focus=1 聚焦评论区
  openPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    const focus = e.currentTarget.dataset.focus === '1' ? '&focus=1' : '';
    wx.navigateTo({ url: `/pages/post-detail/index?id=${id}${focus}` });
  },

  // P18-10 结果卡片点赞：乐观更新，失败回滚（按 id 重新定位，避免并发列表变化错位）
  async tapPostLike(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    const idx = this.data.postResults.findIndex((item) => item.id === id);
    if (idx < 0) return;
    const post = this.data.postResults[idx];
    if (!post) return;
    const nextLiked = !post.liked;
    const nextCount = Math.max(0, post.likeCount + (nextLiked ? 1 : -1));
    this.setData({
      [`postResults[${idx}].liked`]: nextLiked,
      [`postResults[${idx}].likeCount`]: nextCount,
    });
    try {
      await toggleLike(id);
    } catch {
      const curIdx = this.data.postResults.findIndex((item) => item.id === id);
      if (curIdx < 0) return;
      this.setData({
        [`postResults[${curIdx}].liked`]: post.liked,
        [`postResults[${curIdx}].likeCount`]: post.likeCount,
      });
    }
  },

  openTreehole(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id && this.data.anonymousContentEnabled) {
      wx.navigateTo({ url: `/pages/treehole/detail/index?id=${id}` });
    }
  },

  openJob(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id || !this.data.jobModuleEnabled) return;
    wx.navigateTo({ url: `/pages/job/detail/index?id=${id}` });
  },

  // 搜索请求序号：新搜索/切换类型/切换筛选递增，丢弃过期响应
  themeUnsubscribe: null as (() => void) | null,
  _searchSeq: 0,
  // P21-04：当前结果是否已回退全网（仅本次搜索有效；翻页沿用回退后的 range）
  _fallbackToAll: false,
});
