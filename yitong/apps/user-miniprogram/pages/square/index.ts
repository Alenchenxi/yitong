import type { AppInstance } from '../../app';
import {
  squareFeed,
  squareTodayHit,
  type FeedItemVo,
  type SquareFeedGroup,
  type TodayHitItem,
} from '../../services/square';
import { toggleLike } from '../../services/confession';
import {
  toggleAnonPostLike,
  hasAnonToken,
  getAnonymousToken,
} from '../../services/treehole';
import { isJobListCursorExpired } from '../../services/job';
import { getActivityPublishScope } from '../../services/activity';
import {
  acceptCommunityInvite,
  FEATURED_COMMUNITY_NAME,
  getActiveCommunity,
  getCommunity,
  getCommunityInviteCode,
  listBanners,
  listCommunities,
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

// 家教小程序入口：外部小程序 AppID（不传 path，打开家教小程序首页）
const TUTOR_MINI_PROGRAM_APPID = 'wx360d1d10e789017a';
// 广场首页固定展示「温州大学校园墙」圈子（品牌名与圈子名同源）
const WZU_COMMUNITY_NAME = FEATURED_COMMUNITY_NAME;
function brandCommunity(c: CommunityVo): CommunityVo {
  return { ...c, name: WZU_COMMUNITY_NAME };
}

// 广场（圈子首页）：树洞能力由全局匿名内容开关控制，兼职分区由兼职板块开关控制。
// P0-29 duoduo playground 形态：主区由 5 内部 tab 改为分区筛选 chips（全部/投稿/求助/招聘/闲置交易）；
// 表白墙/树洞/兼职/活动完整页保留各自入口（快捷宫格）。
type PlazaGroup = 'all' | SquareFeedGroup;
type RawPageFeedItemVo = FeedItemVo;
type WithFeedKey<T> = T & { feedKey: string };
type PageFeedItemVo = WithFeedKey<RawPageFeedItemVo>;
type PageTodayHitItem = WithFeedKey<TodayHitItem>;

// 分区筛选 chips（duoduo FILTERS 同构）：招聘项由兼职开关控制显隐（buildFilters 重建）
const GROUP_FILTERS: Array<{ id: PlazaGroup; name: string }> = [
  { id: 'all', name: '全部' },
  { id: 'tougao', name: '投稿' },
  { id: 'qiuzhu', name: '求助' },
  { id: 'zhaopin', name: '招聘' },
  { id: 'xianzhi', name: '闲置交易' },
];

function withFeedKey<T extends { kind: string; data: { id: string } }>(item: T): WithFeedKey<T> {
  return { ...item, feedKey: `${item.kind}:${item.data.id}` };
}

function inviteErrorCode(error: unknown): number | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  const code = Number((error as { code?: unknown }).code);
  return Number.isFinite(code) ? code : null;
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
  activeGroup: PlazaGroup;
  filters: Array<{ id: PlazaGroup; name: string }>;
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
    activeGroup: 'all' as PlazaGroup,
    filters: GROUP_FILTERS,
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

  onLoad(options: { referralCode?: string } & Record<string, string | undefined>) {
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
          }
        : {}),
    });
  },

  updateJobModuleVisibility(enabled: boolean) {
    const activeGroup = !enabled && this.data.activeGroup === 'zhaopin'
      ? 'all'
      : this.data.activeGroup;
    this.setData({
      jobModuleEnabled: enabled,
      activeGroup,
      // 兼职关闭时 chips 去掉「招聘」项；重开恢复（duoduo chips 为静态 5 项，本项目受兼职开关约束）
      filters: enabled ? GROUP_FILTERS : GROUP_FILTERS.filter((f) => f.id !== 'zhaopin'),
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

  // 当前圈子：首页固定自动加入并展示「温州大学校园墙」圈子，落 globalData 供发帖作用域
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
    if (c && c.name === WZU_COMMUNITY_NAME) {
      app.globalData.activeCommunityId = c.id;
      this.setData({ community: brandCommunity(c) });
      void this.prepareTimelinePoster(c);
      return;
    }
    try {
      const list = await listCommunities(undefined, { silent: true });
      const featured = list.find((item) => item.name === WZU_COMMUNITY_NAME);
      if (!featured) throw new Error('featured community not found');
      try {
        await acceptCommunityInvite(featured.id, { silent: true, silentBizCodes: [80012] });
      } catch (error) {
        if (inviteErrorCode(error) !== 80012) throw error;
      }
      const full = await getCommunity(featured.id, { silent: true });
      app.globalData.activeCommunityId = full.id;
      this.setData({ community: brandCommunity(full) });
      void this.prepareTimelinePoster(full);
      return;
    } catch (error) {
      console.warn('auto join featured community failed, fallback to previous community', error);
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
      const title = community.name === WZU_COMMUNITY_NAME
        ? WZU_COMMUNITY_NAME
        : '温州大学校园墙-' + community.name;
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
      const group = this.data.activeGroup;
      // P0-29 统一走 GET /square/feed：group=all 维持 union 行为；投稿/求助/闲置/招聘走分区口径
      const resp = await squareFeed(
        this.data.nextCursor ?? undefined,
        20,
        'recommend',
        communityId,
        group === 'all' ? undefined : group,
      );
      // 匿名开关关闭：过滤树洞匿名卡与表白墙匿名帖（与原「圈子动态」tab 同口径）
      let list: RawPageFeedItemVo[] = this.data.anonymousContentEnabled
        ? resp.list
        : resp.list.filter((item) =>
          item.kind !== 'anon_post' && !(item.kind === 'post' && item.data.isAnonymous));
      // 兼职开关关闭：兜底过滤岗位卡（正常不会请求到，防御性保留）
      if (!this.data.jobModuleEnabled) {
        list = list.filter((item) => item.kind !== 'job_post');
      }
      this.setData({
        items: [...this.data.items, ...list.map(withFeedKey)],
        nextCursor: resp.nextCursor,
        hasMore: resp.hasMore,
      });
    } catch (error) {
      // 招聘分区沿用兼职列表游标（岗位编辑/过期后游标失效 40007 → 复位重拉一次）
      if (
        this.data.activeGroup === 'zhaopin'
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

  // P0-29 分区筛选 chips（duoduo onSwitchFilter）：切换分区复位重拉
  switchGroup(e: WechatMiniprogram.TouchEvent) {
    const group = (e.currentTarget.dataset.id as PlazaGroup) ?? 'all';
    if (group === this.data.activeGroup) return;
    this.setData({ activeGroup: group, cursorResetAttempted: false });
    this.reloadFeed();
  },

  // 广场搜索栏 → 搜索 tab（内容搜索页升为 tab，navigateTo 无法跳 tab 页，须 switchTab）
  goSearch() {
    wx.switchTab({ url: '/pages/content-search/index' });
  },

  // 关键词订阅页入口
  goSubscribe() {
    wx.navigateTo({ url: '/pages/search/subscribe/index' });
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
    const tabPages = ['/pages/square/index', '/pages/content-search/index', '/pages/notifications/index', '/pages/profile/index'];
    if (tabPages.includes(pagePath)) {
      // wx.switchTab 不支持携带 query，且各 tab 页当前无可消费的参数通道，故忽略 query 直接跳转 tab；
      // 需要带参跳转的 Banner 应配置为非 tab 页面（走下方 navigateTo 保留完整 query）。
      wx.switchTab({ url: pagePath });
    } else {
      wx.navigateTo({ url: linkUrl });
    }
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
});
