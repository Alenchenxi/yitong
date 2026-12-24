import type { AppInstance } from '../../app';
import { squareFeed, squareTodayHit, type FeedItemVo, type TodayHitItem } from '../../services/square';
import { feed, toggleLike } from '../../services/confession';
import {
  listPosts as listTreeholePosts,
  toggleAnonPostLike,
  hasAnonToken,
  getAnonymousToken,
} from '../../services/treehole';
import { isJobListCursorExpired, listJobPosts, type JobPostVo } from '../../services/job';
import { getActivityPublishScope, listActivities } from '../../services/activity';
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

// 广场（圈子首页）：树洞能力由全局匿名内容开关控制，兼职 tab 由兼职板块开关控制。
const WZU_COMMUNITY_ID = 'cm_wzu_wall';
// 家教小程序 AppID：广场「家教」块点击后外部跳转
const TUTOR_MINI_PROGRAM_APPID = 'wx360d1d10e789017a';

type PlazaTab = 'dynamic' | 'confession' | 'treehole' | 'job' | 'activity';
type RawPageFeedItemVo = FeedItemVo | { kind: 'job_post'; data: JobPostVo } | { kind: 'activity'; data: { id: string; title: string; coverImage: string; approvedCount: number; scope: string; communityName: string | null } };
type WithFeedKey<T> = T & { feedKey: string };
type PageFeedItemVo = WithFeedKey<RawPageFeedItemVo>;
type PageTodayHitItem = WithFeedKey<TodayHitItem>;

function withFeedKey<T extends { kind: string; data: { id: string } }>(item: T): WithFeedKey<T> {
  return { ...item, feedKey: `${item.kind}:${item.data.id}` };
}

interface PageData {
  community: CommunityVo | null;
  banners: BannerVo[];
  todayHit: PageTodayHitItem[];
  items: PageFeedItemVo[];
  nextCursor: string | null;
  hasMore: boolean;
  loading: boolean;
  cursorResetAttempted: boolean;
  activeTab: PlazaTab;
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
    community: null,
    banners: [],
    todayHit: [],
    items: [],
    nextCursor: null,
    hasMore: true,
    loading: false,
    cursorResetAttempted: false,
    activeTab: 'dynamic' as PlazaTab,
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

  onLoad(options: { referralCode?: string }) {
    if (typeof options?.referralCode === 'string' && options.referralCode) {
      getApp<AppInstance>().globalData.pendingReferralCode = options.referralCode;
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
    unbindAnonymousContentVisibility(this);
    unbindJobModuleVisibility(this);
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    const activeTab = !enabled && this.data.activeTab === 'treehole'
      ? 'dynamic'
      : this.data.activeTab;
    this.setData({
      anonymousContentEnabled: enabled,
      activeTab,
      ...(!enabled
        ? {
            anonTokenReady: false,
            items: this.data.items.filter((item) =>
              item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous)),
            todayHit: this.data.todayHit.filter((item) =>
              item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous)),
          }
        : {}),
    });
  },

  updateJobModuleVisibility(enabled: boolean) {
    const activeTab = !enabled && this.data.activeTab === 'job'
      ? 'dynamic'
      : this.data.activeTab;
    this.setData({
      jobModuleEnabled: enabled,
      activeTab,
      ...(!enabled
        ? { items: this.data.items.filter((item) => item.kind !== 'job_post') }
        : {}),
    });
  },

  async onShow() {
    setCustomTabBarHidden(this, false);
    syncCustomTabBar(this, '/pages/square/index');
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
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
  },

  // 当前圈子：默认按 ID 命中/自动加入「温州大学校园墙」圈子，展示服务端返回数据，落 globalData 供发帖作用域
  async ensureCommunity() {
    const app = getApp<AppInstance>();
    let c: CommunityVo | null = null;
    try {
      c = await getActiveCommunity({ silent: true });
    } catch (error) {
      const cid = app.globalData.activeCommunityId;
      console.warn('getActiveCommunity failed, fallback to cached community', error);
      if (cid) {
        this.setData({ community: { id: cid } as CommunityVo });
      } else {
        this.setData({ community: null });
      }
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
        const code = error && typeof error === 'object' && 'code' in error
          ? Number((error as { code?: unknown }).code)
          : NaN;
        if (code !== 80012) throw error;
      }
      const full = await getCommunity(WZU_COMMUNITY_ID, { silent: true });
      app.globalData.activeCommunityId = full.id;
      this.setData({ community: full });
      void this.prepareTimelinePoster(full);
      return;
    } catch (error) {
      console.warn('auto join WZU community failed, fallback to previous community', error);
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
  // 广告轮播 + 今日上头：随圈子刷新
  async refreshOps() {
    const communityId = this.data.community?.id;
    if (!communityId) return;
    const [hit, banners] = await Promise.all([
      squareTodayHit(communityId, 10)
        .then((result) => ({
          list: this.data.anonymousContentEnabled
            ? result.list
            : result.list.filter((item) =>
              item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous)),
        }))
        .catch(() => ({ list: [] as TodayHitItem[] })),
      listBanners(communityId).catch(() => [] as BannerVo[]),
    ]);
    this.setData({ todayHit: hit.list.map(withFeedKey), banners });
  },

  async reloadFeed() {
    this.setData({
      items: [],
      nextCursor: null,
      hasMore: true,
      cursorResetAttempted: false,
    });
    await this.loadMore();
  },

  async loadMore() {
    if (this.data.loading || !this.data.hasMore) return;
    const communityId = this.data.community?.id;
    this.setData({ loading: true });
    let resetExpiredJobCursor = false;
    try {
      const tab = this.data.activeTab;
      let resp: { list: RawPageFeedItemVo[]; nextCursor: string | null; hasMore: boolean };
      if (tab === 'dynamic') {
        resp = await squareFeed(this.data.nextCursor ?? undefined, 20, 'recommend', communityId);
        if (!this.data.anonymousContentEnabled) {
          resp = {
            ...resp,
            list: resp.list.filter((item) =>
              item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous)),
          };
        }
      } else if (tab === 'confession') {
        const r = await feed(this.data.nextCursor ?? undefined, 20, 'latest', communityId);
        resp = {
          list: r.list
            .filter((post) => this.data.anonymousContentEnabled || !post.isAnonymous)
            .map((p) => ({ kind: 'post' as const, data: p })),
          nextCursor: r.nextCursor,
          hasMore: r.hasMore,
        };
      } else if (tab === 'treehole' && this.data.anonymousContentEnabled) {
        const r = await listTreeholePosts(this.data.nextCursor ?? undefined, 'latest', undefined, communityId);
        resp = {
          list: r.list.map((p) => ({ kind: 'anon_post' as const, data: p })),
          nextCursor: r.nextCursor,
          hasMore: r.hasMore,
        };
      } else if (tab === 'job' && this.data.jobModuleEnabled) {
        const r = await listJobPosts({ cursor: this.data.nextCursor ?? undefined, communityId });
        resp = {
          list: r.list.map((p) => ({ kind: 'job_post' as const, data: p })),
          nextCursor: r.nextCursor,
          hasMore: r.hasMore,
        };
      } else if (tab === 'activity') {
        // 活动分类：当前可见范围内的可报名活动（后端一次性返回，本地不分页）
        const r = await listActivities();
        resp = {
          list: r.list.map((a) => ({ kind: 'activity' as const, data: a })),
          nextCursor: null,
          hasMore: false,
        };
      } else {
        // 开关关闭或未知 tab：返回空页，不发请求
        resp = { list: [], nextCursor: null, hasMore: false };
      }
      this.setData({
        items: [...this.data.items, ...resp.list.map(withFeedKey)],
        nextCursor: resp.nextCursor,
        hasMore: resp.hasMore,
      });
    } catch (error) {
      if (
        this.data.activeTab === 'job'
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
    if (resetExpiredJobCursor) await this.loadMore();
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

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = (e.currentTarget.dataset.tab as PlazaTab) ?? 'dynamic';
    if (tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
    this.reloadFeed();
  },

  // 广场搜索栏 → 内容搜索页（树洞分类由全局开关控制）
  goSearch() {
    wx.navigateTo({ url: '/pages/content-search/index' });
  },

  // 家教块：外部跳转家教小程序（800ms 节流防连点；loading 在 complete 关闭；用户取消静默，其余失败才 toast）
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

  onShareAppMessage() {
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
  // FAB：匿名内容开启时菜单含树洞；活动项仅圈管理员/平台管理员可见（与活动页 FAB 同口径）。
  goCreate() {
    const anon = this.data.anonymousContentEnabled;
    const items = anon ? ['表白墙', '树洞'] : ['表白墙'];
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

  goActivityDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/activity/detail/index?id=${id}` });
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
    if (item.kind === 'job_post' || item.kind === 'activity') return;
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

  _sharePosterCommunityId: '',
  _tutorTapAt: 0, // 家教小程序跳转节流时间戳
});
