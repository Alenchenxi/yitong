import type { AppInstance } from '../../app';
import {
  hotKeywords,
  searchAggregate,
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
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import {
  bindJobModuleVisibility,
  unbindJobModuleVisibility,
} from '../../utils/job-module';

// P5 内容搜索页：对齐逆向校友圈（pages/search/searchResult + searchType）
// - 8 类型：帖子 timeline / 闲置 trade / 攒局 party / 媒体 media / 招聘 job / 社团 society / 文件 file / 羊毛团 ymt
// - 4 排序：最新 time / 最热 hot / 最多点赞 favor / 最多评论 comment_count（file 额外 download_count/rate，对齐逆向）
// - 范围切换：只看本校 local / 全网搜索 all
// - 历史搜索支持单条删除；保留既有匿名内容开关过滤、兼职模块开关、关键词高亮、热搜
// - 保留 yitong 既有树洞搜索（匿名内容开关开启时作为附加类型出现，非逆向 8 类型之一）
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
  { key: 'party', label: '攒局', kind: 'pending', pendingHint: '攒局功能即将上线，暂不支持搜索', filterGroups: [] },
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

Page({
  data: {
    q: '',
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
    hasSearched: false,
    hotWords: [] as string[],
    nextCursor: null as string | null,
    hasMore: false,
    loadingMore: false,
    pendingHint: '',
    postResults: [] as Array<PostVo & { timeText: string; contentSegments: HighlightSeg[] }>,
    jobResults: [] as Array<SearchJobItem & { titleSegments: HighlightSeg[]; descSegments: HighlightSeg[] }>,
    societyResults: [] as Array<SearchSocietyItem & { nameSegments: HighlightSeg[]; sloganSegments: HighlightSeg[] }>,
    treeholeResults: [] as Array<AnonPostVo & { timeText: string; contentSegments: HighlightSeg[] }>,
  },

  onLoad(options?: { keyword?: string }) {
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
      ...(resetTreehole ? { resultKind: 'post' as ResultKind } : {}),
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
      ...(resetJob ? { resultKind: 'post' as ResultKind, jobResults: [] } : {}),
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

  async loadHot() {
    try {
      const r = await hotKeywords();
      this.setData({
        hotWords: r.list.map((item) => item.keyword).filter((kw) => !!kw),
      });
    } catch {
      // 热搜加载失败静默，不阻塞搜索
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ q: e.detail.value });
  },

  onConfirm() {
    void this.runSearch();
  },

  // 类型切换：折叠筛选面板，重置结果；已搜索过则立即按新类型重拉
  switchType(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as TabKey | undefined;
    if (!key || key === this.data.type) return;
    this.setData({ type: key, filterVisible: false });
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

  toggleFilterPanel() {
    if (!this.data.currentHasFilter) return;
    this.setData({ filterVisible: !this.data.filterVisible });
  },

  tapFilterOption(e: WechatMiniprogram.TouchEvent) {
    const group = e.currentTarget.dataset.group as string | undefined;
    const value = e.currentTarget.dataset.value as string | undefined;
    if (!group || !value) return;
    const key = this.data.type;
    this.setData({ [`filterMap.${key}.${group}`]: value });
    this.syncFilterView(key);
    if (this.data.hasSearched) void this.runSearch();
  },

  resetFilter() {
    const key = this.data.type;
    const defaults = DEFAULT_FILTERS[key];
    if (!defaults) return;
    this.setData({ [`filterMap.${key}`]: { ...defaults } });
    this.syncFilterView(key);
    if (this.data.hasSearched) void this.runSearch();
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

  clearHistoryTap() {
    clearHistory();
    this.setData({ history: [] });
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

  async runSearch() {
    const q = this.data.q.trim();
    if (!q) {
      wx.showToast({ title: '请输入关键字', icon: 'none' });
      return;
    }
    const seq = ++this._searchSeq;
    const config = this.findTypeConfig(this.data.type);
    const app = getApp<AppInstance>();
    const activeCommunityId = app.globalData.activeCommunityId || undefined;
    this.setData({
      loading: true,
      hasSearched: true,
      resultKind: config.kind,
      filterVisible: false,
      postResults: [],
      jobResults: [],
      societyResults: [],
      treeholeResults: [],
      pendingHint: '',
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
        const r = await listTreeholePosts(
          undefined,
          'latest',
          undefined,
          range === 'local' ? activeCommunityId : undefined,
          q,
        );
        if (seq !== this._searchSeq) return;
        this.setData({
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
        this.setData({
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
        this.setData({ pendingHint: r.hint || config.pendingHint || '暂无相关内容' });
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
      this.setData({
        postResults: visiblePosts.map((p) => ({
          ...p,
          timeText: formatTime(p.createdAt),
          contentSegments: splitHighlight(p.content, q),
        })),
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
        const r = await searchAggregate<SearchJobItem>(q, { type: 'job', cursor, limit: 20 });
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
      const range = this.currentRange(config.key);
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
        postResults: [
          ...this.data.postResults,
          ...visiblePosts.map((p) => ({
            ...p,
            timeText: formatTime(p.createdAt),
            contentSegments: splitHighlight(p.content, q),
          })),
        ],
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

  openPost(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `/pages/post-detail/index?id=${id}` });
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
  _searchSeq: 0,
});
