import type { AppInstance } from '../../app';
import {
  squareFeed,
  squareTodayHit,
  listSquareTagClassify,
  feedGroupForTagId,
  type FeedItemVo,
  type SquareFeedGroup,
  type SquareTagClassifyVo,
  type SquareTagSubVo,
  type TodayHitItem,
} from '../../services/square';
import { hotKeywords, toggleLike, type PostVo } from '../../services/confession';
import { formatTime } from '../../utils/auth';
import { getHotTen, type HotPostItemVo } from '../../services/hot';
import {
  getHotTopics,
  getHotActivities,
  getHotCommunities,
  type HotTopicItemVo,
  type HotActivityItemVo,
  type HotCommunityItemVo,
} from '../../services/hot';
import { listBoardPosts } from '../../services/board';
import {
  toggleAnonPostLike,
  hasAnonToken,
  getAnonymousToken,
} from '../../services/treehole';
import { isJobListCursorExpired } from '../../services/job';
import { getActivityPublishScope } from '../../services/activity';
import {
  acceptCommunityInvite,
  getActiveCommunity,
  getCommunity,
  getCommunityInviteCode,
  listBanners,
  type CommunityVo,
  type BannerVo,
} from '../../services/community';
import { listAnnouncements, type AnnouncementVo } from '../../services/announcement';
import { setCustomTabBarHidden, syncCustomTabBar } from '../../utils/custom-tabbar';
import { getNavigationLayout } from '../../utils/navigation';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import {
  bindJobModuleVisibility,
  unbindJobModuleVisibility,
} from '../../utils/job-module';
import { connectIm, getImToken, getImStatus, isLoggedIn } from '../../services/im';
import { reportShareTask } from '../../services/points';
import { bindThemePage, themePageInitData, type ThemePageData } from '../../stores/theme';

// 家教小程序入口：外部小程序 AppID（不传 path，打开家教小程序首页）
const TUTOR_MINI_PROGRAM_APPID = 'wx360d1d10e789017a';
// 广场首页默认圈子 ID：名称/头像/简介/背景图等均由管理端写库，前端直接展示服务端返回数据
const WZU_COMMUNITY_ID = 'cm_wzu_wall';

// 广场（圈子首页）：树洞能力由全局匿名内容开关控制，兼职分区由兼职板块开关控制。
// P2 对齐 duoduo playground：顶栏 TopSearchBar（热搜词轮播）、十大横滑条/时光机入口、
// 动态话题标签 tagClassifyList（服务端分区/版块，最新+主标签+子标签）、Banner、帖子流；
// 表白墙/树洞/兼职/活动完整页保留各自入口（快捷宫格）。
type RawPageFeedItemVo = FeedItemVo;
type WithFeedKey<T> = T & { feedKey: string };
type PageFeedItemVo = WithFeedKey<RawPageFeedItemVo>;
type PageTodayHitItem = WithFeedKey<TodayHitItem>;

// 动态话题默认基线：「最新」主标签 + 全部子标签（服务端话题加载失败时保持可用）
const DEFAULT_TAG_CLASSIFY: SquareTagClassifyVo[] = [
  { id: '', name: '最新', classList: [{ id: '', name: '全部' }] },
];

interface HotTenDisplayItem {
  id: string;
  rankText: string;
  content: string;
  viewCount: number;
}

// P17 Banner 24 栅格：按数量分配 small(span8)/medium(span12)/large(span24)
interface BannerGridItem extends BannerVo {
  sizeClass: 'small' | 'medium' | 'large';
}

// P17 置顶帖区（duoduo top-timeline-container）展示模型
interface PinnedPostView {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  avatarText: string;
  hasAvatar: boolean;
  isAnon: boolean;
  content: string;
  timeText: string;
  commentCount: number;
}

interface ActiveTagFilter {
  feedGroup?: SquareFeedGroup;
  boardId?: string;
}

// P23-01 广场「校园趋势」展示模型（文案/排名 TS 预计算，WXML 零方法调用）
interface TrendTopicDisplayItem {
  id: string;
  rankText: string;
  name: string;
  heatText: string;
}

interface TrendActivityDisplayItem {
  id: string;
  title: string;
  metaText: string;
}

interface TrendCommunityDisplayItem {
  id: string;
  name: string;
  metaText: string;
}

function buildTrendTopicItems(list: HotTopicItemVo[]): TrendTopicDisplayItem[] {
  return list.map((topic, index) => ({
    id: topic.id,
    rankText: index < 9 ? `0${index + 1}` : `${index + 1}`,
    name: topic.name,
    heatText: `热度 ${topic.heat}`,
  }));
}

function buildTrendActivityItems(list: HotActivityItemVo[]): TrendActivityDisplayItem[] {
  return list.map((activity) => ({
    id: activity.id,
    title: activity.title,
    metaText: `${activity.interestCount} 人感兴趣 · ${activity.approvedCount} 人报名`,
  }));
}

function buildTrendCommunityItems(list: HotCommunityItemVo[]): TrendCommunityDisplayItem[] {
  return list.map((community) => ({
    id: community.id,
    name: community.name,
    metaText: `成员 ${community.memberCount} · 近7天 ${community.recentPostCount} 帖`,
  }));
}

function withFeedKey<T extends { kind: string; data: { id: string } }>(item: T): WithFeedKey<T> {
  return { ...item, feedKey: `${item.kind}:${item.data.id}` };
}

function buildHotTenItems(list: HotPostItemVo[]): HotTenDisplayItem[] {
  return list.slice(0, 10).map((post, index) => ({
    id: post.id,
    rankText: index < 9 ? `0${index + 1}` : `${index + 1}`,
    content: post.content || '',
    viewCount: post.viewCount ?? 0,
  }));
}

function buildBannerCards(list: BannerVo[]): BannerGridItem[] {
  if (list.length === 0) return [];
  const sizeClass: BannerGridItem['sizeClass'] =
    list.length === 1 ? 'large' : list.length === 2 ? 'medium' : 'small';
  return list.map((banner) => ({ ...banner, sizeClass }));
}

function buildPinnedPostView(post: PostVo): PinnedPostView {
  const isAnon = !!post.isAnonymous;
  const nickname = post.authorNickname || '匿名用户';
  const avatarUrl = isAnon ? null : (post.authorAvatarUrl || null);
  return {
    id: post.id,
    nickname,
    avatarUrl,
    avatarText: nickname.slice(0, 1) || '?',
    hasAvatar: !!avatarUrl,
    isAnon,
    content: post.content || '',
    timeText: formatTime(post.createdAt || ''),
    commentCount: post.commentCount || 0,
  };
}

// 当前选中主题标签文案（主标签 + 非「全部」子标签）
function buildTagLabel(
  main: SquareTagClassifyVo | undefined,
  subIndex: number,
  subList: SquareTagSubVo[],
): string {
  if (!main) return '最新';
  const sub = subIndex >= 0 ? subList[subIndex] : undefined;
  if (sub && sub.id) return `${main.name} · ${sub.name}`;
  return main.name;
}

function inviteErrorCode(error: unknown): number | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  const code = Number((error as { code?: unknown }).code);
  return Number.isFinite(code) ? code : null;
}
interface PageData extends ThemePageData {
  community: CommunityVo | null;
  banners: BannerVo[];
  bannerCards: BannerGridItem[];
  todayHit: PageTodayHitItem[];
  items: PageFeedItemVo[];
  pinnedPostView: PinnedPostView | null;
  nextCursor: string | null;
  hasMore: boolean;
  loading: boolean;
  cursorResetAttempted: boolean;
  topHotWords: Array<{ text: string; business: boolean }>;
  hotTen: HotTenDisplayItem[];
  trendTopics: TrendTopicDisplayItem[];
  trendActivities: TrendActivityDisplayItem[];
  trendCommunities: TrendCommunityDisplayItem[];
  tagClassifyList: SquareTagClassifyVo[];
  subTagList: SquareTagSubVo[];
  selectTagMain: number;
  selectTagSub: number;
  tagsOpen: boolean;
  tagSubOpen: boolean;
  tagSubTop: number;
  activeTagLabel: string;
  announcements: AnnouncementVo[];
  anonymousContentEnabled: boolean;
  jobModuleEnabled: boolean;
  anonTokenReady: boolean;
  navTop: number;
  navHeight: number;
  navRight: number;
  sharePosterPath: string;
  canPublish: boolean;
}

Page({
  data: {
    ...themePageInitData(),
    community: null,
    banners: [],
    bannerCards: [],
    todayHit: [],
    items: [],
    pinnedPostView: null,
    nextCursor: null,
    hasMore: true,
    loading: false,
    cursorResetAttempted: false,
    topHotWords: [],
    hotTen: [],
    trendTopics: [],
    trendActivities: [],
    trendCommunities: [],
    tagClassifyList: DEFAULT_TAG_CLASSIFY,
    subTagList: DEFAULT_TAG_CLASSIFY[0]!.classList,
    selectTagMain: 0,
    selectTagSub: 0,
    tagsOpen: false,
    tagSubOpen: false,
    tagSubTop: 0,
    activeTagLabel: '最新',
    announcements: [],
    anonymousContentEnabled: false,
    jobModuleEnabled: false,
    anonTokenReady: false,
    navTop: 0,
    navHeight: 44,
    navRight: 12,
    sharePosterPath: '',
    canPublish: false,
  } as PageData,

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { referralCode?: string } & Record<string, string | undefined>) {
    this.themeUnsubscribe = bindThemePage(this);
    if (typeof options?.referralCode === 'string' && options.referralCode) {
      const app = getApp<AppInstance>();
      // 已登录态打开邀请链接不保留邀请码（仅新用户注册生效），避免后续自动重登复用旧码
      app.globalData.pendingReferralCode = app.globalData.token ? '' : options.referralCode;
    }
    wx.showShareMenu({
      menus: ['shareAppMessage', 'shareTimeline'],
    });
    bindAnonymousContentVisibility(this, (enabled) => {
      const changed = enabled !== this.data.anonymousContentEnabled;
      this.updateAnonymousContentVisibility(enabled);
      if (changed && this.data.community) {
        void this.refreshOps();
        void this.reloadFeed();
      }
    });
    bindJobModuleVisibility(this, (enabled) => {
      const changed = enabled !== this.data.jobModuleEnabled;
      this.updateJobModuleVisibility(enabled);
      if (changed && this.data.community) {
        void this.reloadFeed();
      }
    });
    this.setData(getNavigationLayout());
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    unbindAnonymousContentVisibility(this);
    unbindJobModuleVisibility(this);
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    this.setData({
      anonymousContentEnabled: enabled,
      ...(!enabled
        ? {
            anonTokenReady: false,
            items: this.data.items.filter((item) =>
              item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous)),
            todayHit: this.data.todayHit.filter((item) =>
              item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous)),
            ...(this.data.pinnedPostView && this.data.pinnedPostView.isAnon
              ? { pinnedPostView: null }
              : {}),
          }
        : {}),
    });
  },

  updateJobModuleVisibility(enabled: boolean) {
    const raw = this._tagClassifyRaw.length > 0 ? this._tagClassifyRaw : DEFAULT_TAG_CLASSIFY;
    const visibleTags = enabled ? raw : raw.filter((tag) => tag.id !== 'bg_zhaopin');
    const activeTag = this.data.tagClassifyList[this.data.selectTagMain];
    const activeTagId = activeTag?.id ?? '';
    let selectTagMain = visibleTags.findIndex((tag) => tag.id === activeTagId);
    let selectTagSub = this.data.selectTagSub;
    if (selectTagMain < 0) {
      selectTagMain = 0;
      selectTagSub = 0;
    }
    const subTagList = visibleTags[selectTagMain]?.classList ?? [];
    if (selectTagSub >= subTagList.length) selectTagSub = 0;
    this.setData({
      jobModuleEnabled: enabled,
      tagClassifyList: visibleTags,
      selectTagMain,
      selectTagSub,
      subTagList,
      activeTagLabel: buildTagLabel(visibleTags[selectTagMain], selectTagSub, subTagList),
      ...(!enabled
        ? { items: this.data.items.filter((item) => item.kind !== 'job_post') }
        : {}),
    });
  },

  async onShow() {
    setCustomTabBarHidden(this, false);
    syncCustomTabBar(this, '/pages/square/index');
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    void this.loadHotKeywords();
    // 关键词订阅命中推送依赖全局 WS：进入广场时经 services/im.ts 单连接幂等接入（不影响聊天 handler）
    void this.ensureImConnected(app);
    // 活动发布入口按角色显示：仅圈管理员/平台管理员可见（服务端 publish-scope 同源口径）；每次显示刷新，角色变更切回即生效
    getActivityPublishScope()
      .then((scope) => this.setData({ canPublish: scope.platform || scope.communities.length > 0 }))
      .catch(() => {});
    const anonymousContentEnabled = await app.getAnonymousContentVisibility();
    this.updateAnonymousContentVisibility(anonymousContentEnabled);
    const jobModuleEnabled = await app.getJobModuleVisibility();
    this.updateJobModuleVisibility(jobModuleEnabled);
    if (anonymousContentEnabled) {
      this.setData({ anonTokenReady: hasAnonToken() });
      if (!hasAnonToken()) {
        getAnonymousToken()
          .then(() => this.setData({ anonTokenReady: true }))
          .catch(() => {});
      }
    }
    const prevCommunityId = this.data.community?.id ?? '';
    await this.ensureCommunity();
    const newCommunityId = this.data.community?.id ?? '';
    if (newCommunityId !== this._tagClassifyCommunityId) {
      this._tagClassifyCommunityId = newCommunityId;
      void this.loadTagClassify();
    }
    if (newCommunityId) {
      // 已加入圈子：复位加入页门闩
      app.globalData.joinGate = false;
      if (newCommunityId !== prevCommunityId) {
        // 圈子变化（首载或切换）→ 刷新 头卡/轮播/今日上头/列表
        await this.refreshOps();
        await this.reloadFeed();
      } else if (this.data.items.length === 0) {
        this.reloadFeed();
      }
    }
    listAnnouncements().then((a) => this.setData({ announcements: a })).catch(() => {});
  },

  onHide() {
    setCustomTabBarHidden(this, false);
    if (this.data.tagsOpen || this.data.tagSubOpen) {
      this.setData({ tagsOpen: false, tagSubOpen: false });
    }
  },

  // 当前圈子：首页默认按 ID 选择「温州大学校园墙」圈子并自动加入，落 globalData 供发帖作用域
  async ensureCommunity() {
    const app = getApp<AppInstance>();
    let c: CommunityVo | null = null;
    try {
      c = await getActiveCommunity({ silent: true });
    } catch (error) {
      console.warn('getActiveCommunity failed, fallback to cached community', error);
      const cid = app.globalData.activeCommunityId;
      if (cid) this.setData({ community: { id: cid } as CommunityVo });
      else this.setData({ community: null });
      return;
    }
    if (c && c.id === WZU_COMMUNITY_ID) {
      app.globalData.activeCommunityId = c.id;
      this.setData({ community: c });
      void this.prepareTimelinePoster(c);
      return;
    }
    try {
      try {
        await acceptCommunityInvite(WZU_COMMUNITY_ID, { silent: true, silentBizCodes: [80012] });
      } catch (error) {
        if (inviteErrorCode(error) !== 80012) throw error;
      }
      const full = await getCommunity(WZU_COMMUNITY_ID, { silent: true });
      app.globalData.activeCommunityId = full.id;
      this.setData({ community: full });
      void this.prepareTimelinePoster(full);
      return;
    } catch (error) {
      console.warn('auto join default community failed, fallback to previous community', error);
    }
    if (c) {
      app.globalData.activeCommunityId = c.id;
      this.setData({ community: c });
    } else {
      app.globalData.activeCommunityId = '';
      this.setData({ community: null });
    }
  },

  /**
   * 朋友圈回调只能同步返回图片；因此在当前圈子加载后提前生成一张本地邀请海报。
   * 海报内嵌官方小程序码，供朋友圈展示与扫码加入。
   */
  async prepareTimelinePoster(community: CommunityVo) {
    if (this._sharePosterCommunityId === community.id && this.data.sharePosterPath) return;
    this._sharePosterCommunityId = community.id;
    try {
      const code = await getCommunityInviteCode(community.id);
      const codePath = await new Promise<string>((resolve, reject) => {
        const filePath = wx.env.USER_DATA_PATH + '/square-invite-' + community.id + '.png';
        wx.getFileSystemManager().writeFile({
          filePath,
          data: code.imageBase64,
          encoding: 'base64',
          success: () => resolve(filePath),
          fail: reject,
        });
      });
      const width = 375;
      const height = 375;
      const ctx = wx.createCanvasContext('squareInvitePoster', this);
      ctx.setFillStyle('#F9C801');
      ctx.fillRect(0, 0, width, height);
      ctx.setFillStyle('#FFFFFF');
      ctx.fillRect(18, 18, width - 36, height - 36);
      ctx.setFillStyle('#1D2129');
      ctx.setTextAlign('center');
      ctx.setTextBaseline('middle');
      ctx.setFontSize(21);
      const title = community.name;
      ctx.fillText(title.length > 18 ? title.slice(0, 18) + '…' : title, width / 2, 62);
      ctx.setFillStyle('#F5F6F8');
      ctx.fillRect(94, 90, 187, 187);
      ctx.drawImage(codePath, 102, 98, 171, 171);
      ctx.setFillStyle('#4E5969');
      ctx.setFontSize(14);
      ctx.fillText('扫码加入这个圈子', width / 2, 315);
      ctx.setFillStyle('#86909C');
      ctx.setFontSize(11);
      ctx.fillText('温州大学校园墙', width / 2, 340);
      const posterPath = await new Promise<string>((resolve, reject) => {
        ctx.draw(false, () => {
          wx.canvasToTempFilePath({
            canvasId: 'squareInvitePoster',
            x: 0,
            y: 0,
            width,
            height,
            destWidth: 750,
            destHeight: 750,
            fileType: 'png',
            success: (result) => resolve(result.tempFilePath),
            fail: reject,
          }, this);
        });
      });
      if (this.data.community?.id === community.id) {
        this.setData({ sharePosterPath: posterPath });
      }
    } catch {
      // 海报预生成失败时，朋友圈分享仍回退使用圈子背景图。
      if (this.data.community?.id === community.id) this.setData({ sharePosterPath: '' });
    }
  },
  // 顶栏 TopSearchBar 热搜词（duoduo playground 顶栏轮播热词；失败静默保留静态占位）
  async loadHotKeywords() {
    if (this._hotWordsLoaded) return;
    this._hotWordsLoaded = true;
    try {
      const result = await hotKeywords();
      const words = result.list
        .filter((item) => !!item.keyword)
        .slice(0, 5)
        .map((item) => ({ text: item.keyword, business: !!item.isBusiness }));
      this.setData({ topHotWords: words });
    } catch {
      this._hotWordsLoaded = false;
    }
  },

  // 动态话题标签 tagClassifyList（服务端分区/版块，复用既有 /board 接口）
  async loadTagClassify() {
    if (this._tagClassifyLoading) return;
    this._tagClassifyLoading = true;
    try {
      const list = await listSquareTagClassify(this.data.community?.id);
      if (list.length > 0) {
        this._tagClassifyRaw = list;
        this.applyTagClassifyList();
      }
    } catch {
      // 话题标签加载失败：保留「最新」默认筛选，不阻塞帖子流；清掉圈子缓存值允许下次 onShow 重试
      this._tagClassifyCommunityId = '';
    } finally {
      this._tagClassifyLoading = false;
    }
  },

  // 把原始 tagClassifyList 按兼职开关过滤并同步当前选中项（保持 id 稳定）
  applyTagClassifyList() {
    const raw = this._tagClassifyRaw.length > 0 ? this._tagClassifyRaw : DEFAULT_TAG_CLASSIFY;
    const visibleTags = this.data.jobModuleEnabled
      ? raw
      : raw.filter((tag) => tag.id !== 'bg_zhaopin');
    const activeTag = this.data.tagClassifyList[this.data.selectTagMain];
    const activeTagId = activeTag?.id ?? '';
    let selectTagMain = visibleTags.findIndex((tag) => tag.id === activeTagId);
    let selectTagSub = this.data.selectTagSub;
    if (selectTagMain < 0) {
      selectTagMain = 0;
      selectTagSub = 0;
    }
    const subTagList = visibleTags[selectTagMain]?.classList ?? [];
    if (selectTagSub >= subTagList.length) selectTagSub = 0;
    this.setData({
      tagClassifyList: visibleTags,
      selectTagMain,
      selectTagSub,
      subTagList,
      activeTagLabel: buildTagLabel(visibleTags[selectTagMain], selectTagSub, subTagList),
    });
  },

  getActiveTagFilter(): ActiveTagFilter {
    const mainItem = this.data.tagClassifyList[this.data.selectTagMain];
    if (!mainItem || !mainItem.id) return {};
    const sub = this.data.selectTagSub >= 0 ? mainItem.classList[this.data.selectTagSub] : undefined;
    const feedGroup = feedGroupForTagId(mainItem.id);
    // 招聘分区走兼职岗位流（子标签不切岗位分类）
    if (feedGroup === 'zhaopin') return { feedGroup };
    if (sub && sub.id) return { boardId: sub.id };
    if (feedGroup) return { feedGroup };
    // 管理端新增的非种子分区：退化为该分区首个版块的帖子流
    const firstBoard = mainItem.classList.find((item) => !!item.id);
    return firstBoard ? { boardId: firstBoard.id } : {};
  },

  // 广告轮播 + 今日上头 + 十大 + 校园趋势：随圈子刷新
  async refreshOps() {
    const communityId = this.data.community?.id;
    if (!communityId) return;
    const [hit, banners, hotTen, hotTopics, hotActivities, hotCommunities] = await Promise.all([
      squareTodayHit(communityId, 10)
        .then((result) => ({
          list: this.data.anonymousContentEnabled
            ? result.list
            : result.list.filter((item) =>
              item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous)),
        }))
        .catch(() => ({ list: [] as TodayHitItem[] })),
      listBanners(communityId).catch(() => [] as BannerVo[]),
      getHotTen(communityId).catch(() => ({ list: [] as HotPostItemVo[] })),
      // P23-01 校园趋势：失败静默降级为空（区块隐藏，不影响首页其他内容）
      getHotTopics(6, communityId).catch(() => ({ list: [] as HotTopicItemVo[] })),
      getHotActivities(4, communityId).catch(() => ({ list: [] as HotActivityItemVo[] })),
      getHotCommunities(5).catch(() => ({ list: [] as HotCommunityItemVo[] })),
    ]);
    // 匿名内容开关关闭：十大同口径过滤匿名帖（与 todayHit 一致），避免点击匿名帖跳详情
    const tenList = this.data.anonymousContentEnabled
      ? hotTen.list
      : hotTen.list.filter((post) => !post.isAnonymous);
    this.setData({
      todayHit: hit.list.map(withFeedKey),
      banners,
      bannerCards: buildBannerCards(banners),
      hotTen: buildHotTenItems(tenList),
      trendTopics: buildTrendTopicItems(hotTopics.list),
      trendActivities: buildTrendActivityItems(hotActivities.list),
      trendCommunities: buildTrendCommunityItems(hotCommunities.list),
    });
  },

  async reloadFeed() {
    // 递增序列号：使在途旧请求响应失效（快速切换标签时丢弃过期响应）
    this._feedRequestSeq += 1;
    this.setData({
      items: [],
      pinnedPostView: null,
      nextCursor: null,
      hasMore: true,
      cursorResetAttempted: false,
    });
    if (this.data.loading) {
      // 前序请求仍在途：标记 pending，待其 finally 结束后补拉最新标签流
      this._pendingReload = true;
      return;
    }
    this._pendingReload = false;
    await this.loadMore();
  },

  async loadMore() {
    if (this.data.loading || !this.data.hasMore) return;
    const communityId = this.data.community?.id;
    const seq = ++this._feedRequestSeq;
    this.setData({ loading: true });
    let resetExpiredJobCursor = false;
    try {
      const filter = this.getActiveTagFilter();
      let responseItems: RawPageFeedItemVo[] = [];
      let nextCursor: string | null = null;
      let hasMore = false;
      if (filter.boardId) {
        // 子标签（版块）：走既有版块帖子流（最新排序，表白墙帖）
        const resp = await listBoardPosts(filter.boardId, {
          cursor: this.data.nextCursor ?? undefined,
          limit: 20,
          communityId,
          sort: 'latest',
        });
        responseItems = resp.list.map((post) => ({ kind: 'post' as const, data: post }));
        nextCursor = resp.nextCursor;
        hasMore = resp.hasMore;
      } else {
        // 最新/分区：走 GET /square/feed（不传 group = union 双源；分区 = 对应分区口径）
        const resp = await squareFeed(
          this.data.nextCursor ?? undefined,
          20,
          'recommend',
          communityId,
          filter.feedGroup,
        );
        responseItems = resp.list;
        nextCursor = resp.nextCursor;
        hasMore = resp.hasMore;
      }
      // 响应写回前比对 token：过期响应直接丢弃（不污染当前列表/游标）
      if (seq === this._feedRequestSeq) {
        // 匿名开关关闭：过滤树洞匿名卡与表白墙匿名帖（与原「圈子动态」tab 同口径）
        let list: RawPageFeedItemVo[] = this.data.anonymousContentEnabled
          ? responseItems
          : responseItems.filter((item) =>
            item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous));
        // 兼职开关关闭：兜底过滤岗位卡（正常不会请求到，防御性保留）
        if (!this.data.jobModuleEnabled) {
          list = list.filter((item) => item.kind !== 'job_post');
        }
        const isFirstPage = !this.data.nextCursor && !this.data.pinnedPostView && this.data.items.length === 0;
        let pinnedPostView = this.data.pinnedPostView;
        if (isFirstPage) {
          const pinnedIndex = list.findIndex((item) => item.kind === 'post' && item.data.pinned);
          if (pinnedIndex >= 0) {
            const pinnedItem = list[pinnedIndex];
            if (pinnedItem && pinnedItem.kind === 'post') {
              pinnedPostView = buildPinnedPostView(pinnedItem.data);
              list = list.filter((_, idx) => idx !== pinnedIndex);
            }
          }
        }
        this.setData({
          items: [...this.data.items, ...list.map(withFeedKey)],
          pinnedPostView,
          nextCursor,
          hasMore,
        });
      }
    } catch (error) {
      // 招聘分区沿用兼职列表游标（岗位编辑/过期后游标失效 40007 → 复位重拉一次）
      if (
        seq === this._feedRequestSeq
        && this.getActiveTagFilter().feedGroup === 'zhaopin'
        && this.data.nextCursor
        && !this.data.cursorResetAttempted
        && isJobListCursorExpired(error)
      ) {
        resetExpiredJobCursor = true;
        this.setData({
          items: [],
          nextCursor: null,
          hasMore: true,
          cursorResetAttempted: true,
        });
      }
    } finally {
      this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
    if (resetExpiredJobCursor) {
      await this.loadMore();
      return;
    }
    // reloadFeed 在前序请求在途期间被调用：前序结束后补拉最新标签流
    if (this._pendingReload) {
      this._pendingReload = false;
      await this.loadMore();
    }
  },

  onPullDownRefresh() {
    this.ensureCommunity().then(() => {
      this.refreshOps();
      this.reloadFeed();
    });
  },

  onReachBottom() {
    this.loadMore();
  },

  // P17 话题切换：全屏遮罩弹层 + 四列换行宫格 + 选中子标签面板（duoduo playground tagsOpen）
  // 面板 top：头部 110rpx + 网格上边距 8rpx + 所选行高 (row+1)*92rpx
  calcTagSubTop(index: number): number {
    return 118 + (Math.floor(index / 4) + 1) * 92;
  },

  openTags() {
    const item = this.data.tagClassifyList[this.data.selectTagMain];
    const hasSubs = !!item && item.classList.length > 1;
    this.setData({
      tagsOpen: true,
      tagSubOpen: hasSubs,
      tagSubTop: this.calcTagSubTop(this.data.selectTagMain),
    });
  },

  closeTags() {
    this.setData({ tagsOpen: false, tagSubOpen: false });
  },

  /** 遮罩内容区 catchtap 占位，阻止冒泡关闭弹层 */
  noop() {
    // catchtap 占位
  },

  /** 弹层主标签点击（duoduo tagMainClick）：同标签切换子面板；有子标签保留弹层并展示子面板；无子标签直接切换并收起 */
  onTagOverlayMainTap(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const item = this.data.tagClassifyList[index];
    if (Number.isNaN(index) || !item) return;
    if (index === this.data.selectTagMain) {
      if (item.classList.length > 1) {
        this.setData({ tagSubOpen: !this.data.tagSubOpen, tagSubTop: this.calcTagSubTop(index) });
      } else {
        this.setData({ tagSubOpen: false });
      }
      return;
    }
    if (item.classList.length <= 1) {
      this.setData({
        selectTagMain: index,
        selectTagSub: 0,
        subTagList: item.classList,
        tagsOpen: false,
        tagSubOpen: false,
        activeTagLabel: buildTagLabel(item, 0, item.classList),
      });
      void this.reloadFeed();
      return;
    }
    // 切换主标签先按「全部」子标签刷新，子面板停留供继续细化
    this.setData({
      selectTagMain: index,
      selectTagSub: 0,
      subTagList: item.classList,
      tagSubOpen: true,
      tagSubTop: this.calcTagSubTop(index),
      activeTagLabel: buildTagLabel(item, 0, item.classList),
    });
    void this.reloadFeed();
  },

  /** 弹层子标签点击（duoduo tagSubClick）：选中并收起；重复点击选中项收起弹层 */
  onTagOverlaySubTap(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const item = this.data.subTagList[index];
    if (Number.isNaN(index) || !item) return;
    if (index === this.data.selectTagSub) {
      this.setData({ tagsOpen: false, tagSubOpen: false });
      return;
    }
    const main = this.data.tagClassifyList[this.data.selectTagMain];
    this.setData({
      selectTagSub: index,
      tagsOpen: false,
      tagSubOpen: false,
      activeTagLabel: buildTagLabel(main, index, this.data.subTagList),
    });
    void this.reloadFeed();
  },

  // P17 置顶帖区点击进详情
  goPinnedDetail() {
    const pinned = this.data.pinnedPostView;
    if (pinned?.id) wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(pinned.id)}` });
  },

  // 十大横滑条条目 → 帖子详情
  goHotItem(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
  },

  // 十大标题 / 时光机入口 → 热榜页（含时光机历史热帖）
  goHotPage() {
    wx.navigateTo({ url: '/pages/hot/index' });
  },

  // 广场顶栏 TopSearchBar → 内容搜索页（已移出 tab，保留普通页与旧链接兼容）
  goSearch() {
    wx.navigateTo({ url: '/pages/content-search/index' });
  },

  // 关键词订阅页入口
  goSubscribe() {
    wx.navigateTo({ url: '/pages/search/subscribe/index' });
  },

  // P23-01 校园趋势入口：话题广场 / 话题详情 / 活动详情 / 圈子预览
  goTopicsPlaza() {
    wx.navigateTo({ url: '/pages/hot/topics/index' });
  },

  goTrendTopic(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/hot/topic/index?kind=topic&id=${encodeURIComponent(id)}` });
  },

  goTrendActivity(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/activity/detail/index?id=${encodeURIComponent(id)}` });
  },

  goTrendCommunity(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined;
    if (!id) return;
    wx.navigateTo({ url: `/pages/community/list/index?id=${encodeURIComponent(id)}` });
  },

  // 关键词订阅 WS 幂等接入（已连接/连接中跳过，失败静默）
  async ensureImConnected(app: AppInstance) {
    const status = getImStatus();
    if (isLoggedIn() || status === 'connecting' || status === 'connected' || status === 'reconnecting') return;
    try {
      const cred = await getImToken(app);
      await connectIm(cred);
    } catch {
      // WS 连接失败静默：页面数据走 HTTP 接口，不影响使用
    }
  },

  // 二级快捷入口：表白墙/树洞/兼职/活动（从 tab 降级为宫格入口）
  goQuickEntry(e: WechatMiniprogram.TouchEvent) {
    const path = e.currentTarget.dataset.path as string;
    if (path) wx.navigateTo({ url: path });
  },

  // 家教入口：跳转外部家教小程序（复刻 onBannerTap MINI_PROGRAM 分支的节流/loading/取消静默容错）
  goTutorMiniProgram() {
    const now = Date.now();
    if (now - this._tutorTapAt < 800) return;
    this._tutorTapAt = now;
    wx.showLoading({ title: '正在打开…', mask: true });
    wx.navigateToMiniProgram({
      appId: TUTOR_MINI_PROGRAM_APPID,
      complete: () => wx.hideLoading(),
      fail: (err) => {
        const msg = err && err.errMsg ? err.errMsg : '';
        if (msg.indexOf('cancel') === -1) {
          setTimeout(() => wx.showToast({ title: '小程序跳转失败', icon: 'none' }), 100);
        }
      },
    });
  },

  // P0-29 Banner 三类跳转：PAGE=站内路径；MINI_PROGRAM=外部小程序（appId + path 可空）；H5=webview 承载页（url 编码传递）
  onBannerTap(e: WechatMiniprogram.TouchEvent) {
    const banner = e.currentTarget.dataset.banner as BannerVo | undefined;
    if (!banner || !banner.linkUrl) {
      if (banner && banner.targetType === 'MINI_PROGRAM') {
        // 小程序类型允许 linkUrl 为空（仅拉起小程序首页），无 appId 才视为不可跳
        if (!banner.appId) {
          wx.showToast({ title: '广告配置缺失，暂无法跳转', icon: 'none' });
          return;
        }
      } else {
        return;
      }
    }
    const linkUrl = banner.linkUrl ?? '';
    if (banner.targetType === 'MINI_PROGRAM') {
      // P0-31 跳转体验：800ms 节流防连点；loading 遮罩在 complete 关闭；
      // fail 区分用户取消（errMsg 含 cancel → 静默返回）与其他失败（才 toast，延后避开 hideLoading 同层冲突）
      const now = Date.now();
      if (now - this._bannerTapAt < 800) return;
      this._bannerTapAt = now;
      wx.showLoading({ title: '正在打开…', mask: true });
      wx.navigateToMiniProgram({
        appId: banner.appId ?? '',
        path: linkUrl || undefined,
        complete: () => wx.hideLoading(),
        fail: (err) => {
          const msg = err && err.errMsg ? err.errMsg : '';
          if (msg.indexOf('cancel') === -1) {
            setTimeout(() => wx.showToast({ title: '小程序跳转失败', icon: 'none' }), 100);
          }
        },
      });
      return;
    }
    if (banner.targetType === 'H5') {
      if (/^https?:\/\//i.test(linkUrl)) {
        wx.navigateTo({
          url: `/pages/common/webview/index?url=${encodeURIComponent(linkUrl)}`,
        });
      } else {
        wx.showToast({ title: '链接格式不正确', icon: 'none' });
      }
      return;
    }
    // PAGE（默认，含存量数据）：站内页面路径（tab 页须 switchTab）
    // 先剥离 ?query 再比对路径：tab 页路径含 query 时也能命中 switchTab 分支
    const queryIndex = linkUrl.indexOf('?');
    const pagePath = queryIndex >= 0 ? linkUrl.slice(0, queryIndex) : linkUrl;
    if (!pagePath.startsWith('/pages/')) {
      wx.showToast({ title: '链接格式不正确', icon: 'none' });
      return;
    }
    const tabPages = ['/pages/square/index', '/pages/notifications/index', '/pages/party/index', '/pages/profile/index'];
    if (tabPages.includes(pagePath)) {
      // wx.switchTab 不支持携带 query，且各 tab 页当前无可消费的参数通道，故忽略 query 直接跳转 tab；
      // 需要带参跳转的 Banner 应配置为非 tab 页面（走下方 navigateTo 保留完整 query）。
      wx.switchTab({ url: pagePath });
    } else {
      wx.navigateTo({ url: linkUrl });
    }
  },

  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const community = this.data.community;
    if (!community) {
      return { title: '来温州大学校园墙发现校园生活', path: '/pages/square/index' };
    }
    return {
      title: `邀请你加入「${community.name}」圈子`,
      path: '/pages/square/index',
      imageUrl: community.backgroundImage || community.logo || undefined,
    };
  },

  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const community = this.data.community;
    if (!community) {
      return { title: '来温州大学校园墙发现校园生活', query: '' };
    }
    return {
      title: '邀请你加入「' + community.name + '」圈子',
      query: '',
      imageUrl: this.data.sharePosterPath || community.backgroundImage || community.logo || undefined,
    };
  },
  // FAB：匿名内容开启时菜单含秘密校园；活动项仅圈管理员/平台管理员可见（与活动页 FAB 同口径）。
  goCreate() {
    const anon = this.data.anonymousContentEnabled;
    const items = anon ? ['表白墙', '秘密校园'] : ['表白墙'];
    const urls = anon ? ['/pages/post-create/index', '/pages/treehole/post/index'] : ['/pages/post-create/index'];
    if (this.data.canPublish) {
      items.push('活动');
      urls.push('/pages/activity/publish/index');
    }
    wx.showActionSheet({
      itemList: items,
      success: (result) => {
        const url = urls[result.tapIndex];
        if (url) wx.navigateTo({ url });
      },
    });
  },

  goPostDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/treehole/detail/index?id=${id}` });
  },

  goAnonAuthor(e: WechatMiniprogram.CustomEvent) {
    const anonId = (e.detail as { anonId?: string }).anonId;
    if (anonId) {
      wx.navigateTo({ url: `/pages/treehole/author/index?anonId=${encodeURIComponent(anonId)}` });
    }
  },

  // 今日上头条目按内容来源跳转。
  goTodayHit(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const kind = e.currentTarget.dataset.kind as string;
    if (!id) return;
    wx.navigateTo({
      url: kind === 'anon_post'
        ? `/pages/treehole/detail/index?id=${id}`
        : `/pages/post-detail/index?id=${id}`,
    });
  },

  // 点赞分发：表白墙与树洞分别使用真实身份/匿名身份接口。
  async onLike(e: WechatMiniprogram.CustomEvent) {
    const { id } = e.detail as { id: string };
    const idx = this.data.items.findIndex((item) => item.data.id === id);
    if (idx < 0) return;
    const item = this.data.items[idx];
    if (item.kind === 'job_post') return; // 岗位卡无点赞
    if (item.kind === 'anon_post' && !hasAnonToken()) return;

    const p = item.data;
    const nextLiked = !p.liked;
    const nextCount = p.likeCount + (nextLiked ? 1 : -1);
    this.setData({
      [`items[${idx}].data.liked`]: nextLiked,
      [`items[${idx}].data.likeCount`]: Math.max(0, nextCount),
    });
    try {
      if (item.kind === 'anon_post') await toggleAnonPostLike(id);
      else await toggleLike(id);
    } catch {
      // 回滚
      this.setData({
        [`items[${idx}].data.liked`]: p.liked,
        [`items[${idx}].data.likeCount`]: p.likeCount,
      });
    }
  },

  _bannerTapAt: 0, // P0-31 banner 跳转节流时间戳
  _tutorTapAt: 0, // 家教小程序跳转节流时间戳
  _sharePosterCommunityId: '',
  _hotWordsLoaded: false,
  _tagClassifyRaw: DEFAULT_TAG_CLASSIFY as SquareTagClassifyVo[],
  _tagClassifyLoading: false,
  _tagClassifyCommunityId: '',
  _feedRequestSeq: 0,
  _pendingReload: false,
});
