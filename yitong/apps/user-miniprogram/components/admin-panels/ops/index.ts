// 管理 shell「运营」panel（迁移自 pages/admin/ops/index，Page -> Component）
// 6 sub-tab（公告/活动专题/话题/树洞标签/岗位精品/单价）逻辑全部保留；
// bottom-tab 上移 shell，panel 不再持有 tabs/current；同端 tab 跳转改 switchtab 事件冒泡 shell。
import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  listActivityTopicsAdmin,
  createActivityTopic,
  updateActivityTopicAdmin,
  deleteActivityTopic,
  addActivityTopicPostAdmin,
  removeActivityTopicPostAdmin,
  listActivityTopicPostsAdmin,
  listTopicsAdmin,
  createTopic,
  updateTopicAdmin,
  deleteTopic,
  setPostTopicAdmin,
  listTopicPostsAdmin,
  listHotSearchesAdmin,
  updateHotSearchBusinessAdmin,
  type AdminHotSearchVo,
  type AdminTopicLinkedPostVo,
  listAnonTagsAdmin,
  createAnonTag,
  deleteAnonTag,
  updateAnonTag,
  listJobPostsAdmin,
  featureJob,
  getPricing,
  updatePricing,
  getBoostPlans,
  updateBoostPlanPrice,
  getBottlePackagesAdmin,
  updateBottlePackageAdmin,
  getVipPlansAdmin,
  updateVipPlanAdmin,
  listBannersAdmin,
  createBannerAdmin,
  updateBannerAdmin,
  deleteBannerAdmin,
  toggleBannerAdmin,
  listBoardsAdmin,
  createBoardGroupAdmin,
  updateBoardGroupAdmin,
  toggleBoardGroupAdmin,
  createBoardAdmin,
  updateBoardAdmin,
  toggleBoardAdmin,
  type AdminBoardGroupVo,
  type AdminBoardNodeVo,
  listCommunitiesAdmin,
  disableCommunityAdmin,
  enableCommunityAdmin,
  deleteCommunityAdmin,
  approveCommunityAdmin,
  rejectCommunityAdmin,
  updateCommunityAdmin,
  getAppSettings,
  updateAppSetting,
  type ActivityTopicVo,
  type TopicVo,
  type AnonTagVo,
  type AdminJobPostVo,
  type PricingVo,
  type BoostPlanVo,
  type BottlePackageAdminVo,
  type VipPlanAdminVo,
  type AdminBannerVo,
  type AdminCommunityVo,
} from '../../../services/admin';
import { uploadImage } from '../../../services/upload';
import {
  listAllAnnouncements,
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  type AdminAnnouncementVo,
} from '../../../services/announcement';

type Sub =
  | 'announce'
  | 'activity'
  | 'topic'
  | 'tags'
  | 'jobs'
  | 'pricing'
  | 'boost'
  | 'bottle'
  | 'vip'
  | 'banner'
  | 'board'
  | 'community'
  | 'hot'
  | 'settings';
const SUBS: Sub[] = [
  'announce',
  'activity',
  'topic',
  'tags',
  'jobs',
  'pricing',
  'boost',
  'bottle',
  'vip',
  'banner',
  'board',
  'community',
  'hot',
  'settings',
];
const SUB_LABELS: Record<Sub, string> = {
  announce: '公告',
  activity: '活动专题',
  topic: '话题',
  tags: '秘密校园标签',
  jobs: '岗位精品',
  pricing: '岗位单价',
  boost: '推广价',
  bottle: '充值套餐',
  vip: '会员档位',
  banner: '广告位',
  board: '版块',
  community: '圈子',
  hot: '热搜词',
  settings: '系统设置',
};

// P28 虚拟支付档位：XPAY 道具同步状态展示文案 + 样式类（WXML 不能调方法，TS 预计算）
type XpaySyncView = { xpayStatusText: string; xpayStatusCls: string };
type BottlePackageView = BottlePackageAdminVo & XpaySyncView & { kindText: string };
type VipPlanView = VipPlanAdminVo & XpaySyncView;

function xpaySyncView(status: string | null): XpaySyncView {
  if (status === 'READY') return { xpayStatusText: '已生效', xpayStatusCls: 'adm-status--approved' };
  if (status === 'SYNCING') return { xpayStatusText: '同步中', xpayStatusCls: 'adm-status--pending' };
  if (status === 'FAILED') return { xpayStatusText: '失败', xpayStatusCls: 'adm-status--rejected' };
  return { xpayStatusText: '未同步', xpayStatusCls: 'adm-status--neutral' };
}

function bottleKindText(kind: string): string {
  if (kind === 'VIP') return '会员';
  if (kind === 'FLY_CARD') return '飞行卡';
  return '校园豆';
}

function parseNonNegInt(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return 0;
  const n = Number(t);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

// P23-02 活动专题/话题编辑状态选项（与后端 update 接口 PUBLISHED / DRAFT 同构）
type TopicStatusValue = 'PUBLISHED' | 'DRAFT';
const TOPIC_STATUS_OPTIONS: Array<{ value: TopicStatusValue; label: string }> = [
  { value: 'PUBLISHED', label: '已发布' },
  { value: 'DRAFT', label: '草稿' },
];

// P0-29 Banner 跳转类型（服务端 BannerTargetType 同构）：PAGE=站内路径 / MINI_PROGRAM=外部小程序 / H5=网页链接
type BannerTargetTypeValue = 'PAGE' | 'MINI_PROGRAM' | 'H5';
const BANNER_TARGET_TYPE_OPTIONS: Array<{ value: BannerTargetTypeValue; label: string }> = [
  { value: 'PAGE', label: '站内页面' },
  { value: 'MINI_PROGRAM', label: '外部小程序' },
  { value: 'H5', label: '网页链接' },
];

// 管理端「系统设置 → 节日主题」强制指定节日 picker 选项（TS 预计算；key 与服务端白名单/小程序 FESTIVAL_RULES 一致）
const FESTIVAL_FORCED_OPTIONS: Array<{ key: string; name: string }> = [
  { key: '', name: '跟随日期自动' },
  { key: 'new-year', name: '跨年/元旦' },
  { key: 'spring-festival', name: '春节' },
  { key: 'valentine', name: '情人节' },
  { key: 'lantern-festival', name: '元宵节' },
  { key: 'labor-day', name: '劳动节' },
  { key: 'dragon-boat', name: '端午节' },
  { key: 'qixi', name: '七夕节' },
  { key: 'mid-autumn', name: '中秋节' },
  { key: 'national-day', name: '国庆节' },
  { key: 'christmas', name: '圣诞节' },
];

const themeUnsubscribers = new WeakMap<object, () => void>();

// P21-05 内容安全词库：与后端 moderation-words 校验口径一致（分隔符/长度/数量/重复）
const MODERATION_WORD_MAX_COUNT = 500;
const MODERATION_WORD_MAX_LENGTH = 50;
const MODERATION_WORD_SEPARATOR = /[\r\n,，;；、]+/;
type ModerationWordParseResult = { words: string[]; error: string };
function parseModerationWordInput(raw: string, label: string): ModerationWordParseResult {
  const words: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(MODERATION_WORD_SEPARATOR)) {
    const word = part.trim();
    if (!word) continue;
    if (word.length > MODERATION_WORD_MAX_LENGTH) {
      return { words: [], error: `${label}单个词最多 ${MODERATION_WORD_MAX_LENGTH} 字` };
    }
    const key = word.toLowerCase();
    if (seen.has(key)) return { words: [], error: `${label}重复：${word}` };
    seen.add(key);
    words.push(word);
    if (words.length > MODERATION_WORD_MAX_COUNT) {
      return { words: [], error: `${label}最多 ${MODERATION_WORD_MAX_COUNT} 个` };
    }
  }
  return { words, error: '' };
}

// P25 趋势榜单运营置顶：与后端 trend-pinned.config.ts 校验口径一致（三组 ID 列表，每组最多 20 个、单个最多 64 字符）
const TREND_PINNED_MAX_ITEMS = 20;
const TREND_PINNED_MAX_ID_LENGTH = 64;
const TREND_PINNED_SEPARATOR = /[\r\n,，;；、]+/;
function parseTrendPinnedIds(raw: string, label: string): { ids: string[]; error: string } {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(TREND_PINNED_SEPARATOR)) {
    const id = part.trim();
    if (!id) continue;
    if (id.length > TREND_PINNED_MAX_ID_LENGTH) {
      return { ids: [], error: `${label}单个 ID 最多 ${TREND_PINNED_MAX_ID_LENGTH} 字符` };
    }
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length > TREND_PINNED_MAX_ITEMS) {
      return { ids: [], error: `${label}最多 ${TREND_PINNED_MAX_ITEMS} 项` };
    }
  }
  return { ids, error: '' };
}
function readStringArray(raw: unknown, key: string): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const value = (raw as Record<string, unknown>)[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim());
}

Component({
  options: {
    addGlobalClass: true,
  },

  lifetimes: {
    attached() {
      if (!themeUnsubscribers.has(this)) {
        themeUnsubscribers.set(this, bindThemePage(this));
      }
    },
    detached() {
      themeUnsubscribers.get(this)?.();
      themeUnsubscribers.delete(this);
    },
  },

  properties: {
    params: {
      type: Object,
      value: {},
      observer(n) {
        this.onParams((n || {}) as Record<string, unknown>);
      },
    },
  },

  data: {
    ...themePageInitData(),
    sub: 'announce' as Sub,
    allowedSubs: [] as Sub[],
    subLabels: SUB_LABELS,
    canCommunityEdit: false,
    canCommunityReview: false,
    settingsDenied: false,
    // 公告
    announcements: [] as AdminAnnouncementVo[],
    annTitle: '',
    annContent: '',
    // 活动专题
    activityTopics: [] as ActivityTopicVo[],
    actTitle: '',
    actDesc: '',
    // P23-02 活动专题编辑 / 关联帖子
    editingActId: '',
    editingActTitle: '',
    editingActDesc: '',
    editingActCover: '',
    editingActSort: '',
    editingActStatusIndex: 0,
    actStatusOptions: TOPIC_STATUS_OPTIONS,
    actUploading: false,
    actSaving: false,
    actLinkId: '',
    actLinkTitle: '',
    actLinkStatus: 'DRAFT' as TopicStatusValue,
    actLinkPosts: [] as AdminTopicLinkedPostVo[],
    actLinkPage: 0,
    actLinkTotal: 0,
    actLinkKeyword: '',
    actLinkLoading: false,
    actNewPostId: '',
    actNewPostSort: '',
    actPostBusy: false,
    // 话题
    topics: [] as TopicVo[],
    topicName: '',
    topicDesc: '',
    // P23-02 话题编辑 / 关联帖子
    editingTopicId: '',
    editingTopicName: '',
    editingTopicDesc: '',
    editingTopicCover: '',
    editingTopicSort: '',
    editingTopicStatusIndex: 0,
    topicStatusOptions: TOPIC_STATUS_OPTIONS,
    topicUploading: false,
    topicSaving: false,
    topicLinkId: '',
    topicLinkName: '',
    topicLinkStatus: 'DRAFT' as TopicStatusValue,
    topicLinkPosts: [] as AdminTopicLinkedPostVo[],
    topicLinkPage: 0,
    topicLinkTotal: 0,
    topicLinkKeyword: '',
    topicLinkLoading: false,
    topicNewPostId: '',
    topicPostBusy: false,
    // P23-02 热搜词商业标记
    hotSearches: [] as AdminHotSearchVo[],
    hotKeyword: '',
    hotTogglingId: '',
    // 树洞标签
    anonTags: [] as AnonTagVo[],
    tagName: '',
    tagCategory: 'personality',
    tagSort: '',
    tagFilterCat: '',
    editingTagId: '',
    editingTagName: '',
    editingTagSort: '',
    // 岗位精品
    jobPosts: [] as AdminJobPostVo[],
    // 单价
    pricing: [] as PricingVo[],
    editingDuration: '',
    editingPrice: '',
    // 推广价
    boostPlans: [] as BoostPlanVo[],
    editingBoostCode: '',
    editingBoostPrice: '',
    // P28 充值套餐
    bottlePackages: [] as BottlePackageView[],
    editingBottleCode: '',
    bfName: '',
    bfPrice: '',
    bfBeans: '',
    bfTempBeans: '',
    bfFlyCards: '',
    bfVipDays: '',
    bfBonusBeans: '',
    bfSortOrder: '',
    bfEnabled: true,
    savingBottle: false,
    // P28 会员档位
    vipPlans: [] as VipPlanView[],
    editingVipCode: '',
    vfName: '',
    vfDays: '',
    vfPrice: '',
    vfBonusBeans: '',
    vfTag: '',
    vfDescription: '',
    vfSortOrder: '',
    vfAutoRenew: false,
    vfEnabled: true,
    savingVip: false,
    // 广告位 Banner
    banners: [] as (AdminBannerVo & { targetDesc: string; targetTypeLabel: string })[],
    bnTitle: '',
    bnImageUrl: '',
    bnLinkUrl: '',
    bnSortOrder: '',
    // P0-29 跳转类型（PAGE / MINI_PROGRAM / H5）+ 小程序 appId
    bnTargetType: 'PAGE' as BannerTargetTypeValue,
    bnTargetTypeIndex: 0,
    bnTargetTypeOptions: BANNER_TARGET_TYPE_OPTIONS,
    bnAppId: '',
    bnUploading: false,
    bnCommunityId: '',
    bnCommunityIndex: 0,
    bnScope: 'pick' as 'all' | 'pick',
    bnTargetIds: [] as string[],
    bnTargetChips: [] as { id: string; name: string; on: boolean }[],
    bannerPlatform: false,
    editingBannerId: '',
    editingBannerSort: '',
    editingBannerLink: '',
    editingBannerTargetType: 'PAGE' as BannerTargetTypeValue,
    editingBannerTargetTypeIndex: 0,
    editingBannerAppId: '',
    // P0-28 版块体系
    boardGroups: [] as AdminBoardGroupVo[],
    // 新建分区
    bgName: '',
    bgSortOrder: '',
    // 新建版块（分区 picker + 父版块 picker + 名称/介绍/排序）
    bdGroupIndex: 0,
    bdGroupId: '',
    bdParentOptions: [] as { id: string; name: string }[], // 首项为「分区直属（无父版块）」占位
    bdParentIndex: 0,
    bdName: '',
    bdIntro: '',
    bdSortOrder: '',
    // P23-02 新建版块 logo（复用编辑版块上传/输入模式）
    bdLogo: '',
    bdLogoUploading: false,
    // 编辑分区
    editingGroupId: '',
    editingGroupName: '',
    editingGroupIntro: '',
    editingGroupSort: '',
    // 编辑版块（名称/介绍/排序 + 父版块切换 + P21-04 logo）
    editingBoardId: '',
    editingBoardName: '',
    editingBoardIntro: '',
    editingBoardLogo: '',
    editingBoardSort: '',
    editingBoardParentOptions: [] as { id: string; name: string }[],
    editingBoardParentIndex: 0,
    editingBoardParentId: '' as string, // '' = 分区直属
    editingBoardUploading: false,
    // 圈子
    communities: [] as AdminCommunityVo[],
    cmKeyword: '',
    cmStatus: '' as '' | 'PENDING' | 'ACTIVE' | 'DISABLED', // P2-26 圈子状态筛选
    cmPendingCount: 0,
    editingCommunityId: '',
    editingCommunityName: '',
    editingCommunityDescription: '',
    editingCommunityLogo: '',
    editingCommunityBackground: '',
    editingCommunityUploading: false,
    // 全局设置
    anonymousContentEnabled: false,
    togglingAnonymousContent: false,
    jobModuleEnabled: false,
    togglingJobModule: false,
    socialModuleEnabled: false,
    togglingSocialModule: false,
    needReviewEnabled: false,
    togglingNeedReview: false,
    merchantReviewEnabled: true,
    togglingMerchantReview: false,
    tutorSyncEnabled: false,
    togglingTutorSync: false,
    tutorSyncBatchSize: '100',
    tutorSyncConfirmedBatchSize: '100',
    appSettingsLoaded: false,
    savingTutorSync: false,
    // P2-79 版本更新说明（编辑中 / 已保存回显）
    mpReleaseNotes: '',
    mpReleaseNotesConfirmed: '',
    savingMpReleaseNotes: false,
    // P21-05 内容安全词库（屏蔽词 / 白名单词，换行或逗号分隔）
    blockedWords: '',
    blockedWordsConfirmed: '',
    allowedWords: '',
    allowedWordsConfirmed: '',
    savingModerationWords: false,
    // 节日主题：开关（缺省开启）+ 强制指定节日（缺省跟随日期自动）
    festivalThemeEnabled: true,
    togglingFestivalTheme: false,
    festivalForcedKey: '',
    festivalForcedIndex: 0,
    festivalForcedLabel: '跟随日期自动',
    festivalForcedOptions: FESTIVAL_FORCED_OPTIONS,
    savingFestivalForced: false,
    // P25 趋势榜单运营置顶（hot.trend_pinned：topics/activities/communities 三组 ID 列表）
    trendPinnedTopics: '',
    trendPinnedActivities: '',
    trendPinnedCommunities: '',
    trendPinnedConfirmed: { topics: '', activities: '', communities: '' },
    savingTrendPinned: false,
    loadRequestId: 0,
    loading: false,
  },

  methods: {
    /** shell 注入参数（带 _ts nonce）；ops 暂不消费 shell params，空实现守接口 */
    onParams(_params: Record<string, unknown>) {
      // no-op：sub-tab 切换由页内 switchSub 处理
    },

    /** 等价原 onShow：requireAuth + 加载当前 sub-tab */
    onPanelShow() {
      const app = getApp<AppInstance>();
      if (!app.requireAuth()) return;
      const access = app.globalData.adminAccess;
      if (!access) return;
      const can = (permission: string) =>
        access.isPlatform || access.permissions.includes(permission);
      const allowedSubs = SUBS.filter((sub) => {
        if (sub === 'banner') return can('community.banner.manage');
        if (sub === 'community') {
          return can('community.view') || can('community.edit') || can('community.review');
        }
        // 系统设置包含平台级开关与发布说明，仅平台管理员可见（后端 getSettings/updateSetting 同步 assertPlatform）
        if (sub === 'settings') return access.isPlatform && can('operations.global');
        // 版块为全局数据（P0-28）：与公告/专题等全局运营配置同权限 operations.global
        return can('operations.global');
      });
      if (this.data.sub === 'settings' && !access.isPlatform) {
        this.setData({
          allowedSubs,
          settingsDenied: true,
          loading: false,
          loadRequestId: this.data.loadRequestId + 1,
        });
        return;
      }
      const sub = allowedSubs.includes(this.data.sub) ? this.data.sub : allowedSubs[0];
      if (!sub) return;
      this.setData({
        allowedSubs,
        sub,
        settingsDenied: false,
        canCommunityEdit: can('community.edit'),
        canCommunityReview: can('community.review'),
      });
      void this.load();
    },

    /** ops 各 sub-tab 均为单页加载（无 cursor 翻页），空实现守接口 */
    onPanelReachBottom() {
      // no-op
    },

    onPanelPullDown() {
      this.load().finally(() => wx.stopPullDownRefresh());
    },

    switchSub(e: WechatMiniprogram.TouchEvent) {
      const s = e.currentTarget.dataset.sub as Sub;
      if (SUBS.includes(s)) {
        this.setData({ sub: s });
        void this.load();
      }
    },

    async load() {
      const sub = this.data.sub;
      if (sub === 'settings' && this.data.settingsDenied) return;
      if (sub === 'hot' && this.data.hotTogglingId) return;
      if (sub === 'bottle' && this.data.savingBottle) return;
      if (sub === 'vip' && this.data.savingVip) return;
      if (
        sub === 'settings'
        && (
          this.data.togglingAnonymousContent
          || this.data.togglingNeedReview
          || this.data.togglingMerchantReview
          || this.data.togglingJobModule
          || this.data.togglingSocialModule
          || this.data.togglingTutorSync
          || this.data.savingTutorSync || this.data.savingMpReleaseNotes
          || this.data.togglingFestivalTheme || this.data.savingFestivalForced
          || this.data.savingModerationWords
          || this.data.savingTrendPinned
        )
      ) {
        return;
      }
      const requestId = this.data.loadRequestId + 1;
      this.setData({ loading: true, loadRequestId: requestId });
      const commit = (updates: Record<string, unknown>) => {
        if (requestId !== this.data.loadRequestId) return;
        this.setData(updates);
      };
      try {
        if (sub === 'announce') {
          commit({ announcements: await listAllAnnouncements() });
        } else if (sub === 'activity') {
          commit({ activityTopics: await listActivityTopicsAdmin() });
        } else if (sub === 'topic') {
          commit({ topics: await listTopicsAdmin() });
        } else if (sub === 'tags') {
          commit({ anonTags: await listAnonTagsAdmin(this.data.tagFilterCat || undefined) });
        } else if (sub === 'jobs') {
          commit({ jobPosts: await listJobPostsAdmin() });
        } else if (sub === 'pricing') {
          commit({ pricing: await getPricing() });
        } else if (sub === 'boost') {
          commit({ boostPlans: await getBoostPlans() });
        } else if (sub === 'bottle') {
          const list = await getBottlePackagesAdmin();
          commit({
            bottlePackages: list.map((p) => ({
              ...p,
              kindText: bottleKindText(p.kind),
              ...xpaySyncView(p.xpayPropStatus),
            })),
          });
        } else if (sub === 'vip') {
          const list = await getVipPlansAdmin();
          commit({
            vipPlans: list.map((p) => ({ ...p, ...xpaySyncView(p.xpayPropStatus) })),
          });
        } else if (sub === 'banner') {
          const [banners, communities] = await Promise.all([
            listBannersAdmin(),
            listCommunitiesAdmin(),
          ]);
          const access = getApp<AppInstance>().globalData.adminAccess;
          const bannerPlatform = access?.isPlatform === true;
          const withDesc = banners.map((item) => ({
            ...item,
            // 投放范围展示：全圈 / 指定圈名列表 / 存量单圈兜底
            targetDesc: item.allCommunities
              ? '全部圈子'
              : item.targets.length > 0
                ? item.targets.map((t) => t.community.name).join('、')
                : item.community.name,
            // P0-29 跳转类型标签（列表展示）
            targetTypeLabel:
              BANNER_TARGET_TYPE_OPTIONS.find((o) => o.value === item.targetType)?.label
              ?? item.targetType,
          }));
          const bnCommunityIndex = Math.max(
            0,
            communities.findIndex((item) => item.id === this.data.bnCommunityId),
          );
          commit({
            banners: withDesc,
            communities,
            bnCommunityIndex,
            bnCommunityId: communities[bnCommunityIndex]?.id ?? '',
            bannerPlatform,
          });
          this.refreshBannerTargetChips();
        } else if (sub === 'board') {
          // P0-28 版块树：分区 + 版块两级树 + 新建表单的分区/父版块 picker 数据
          const boardGroups = await listBoardsAdmin();
          const bdGroupId = this.data.bdGroupId || boardGroups[0]?.id || '';
          const bdGroupIndex = Math.max(
            0,
            boardGroups.findIndex((g) => g.id === bdGroupId),
          );
          commit({ boardGroups, bdGroupId, bdGroupIndex });
          this.refreshBoardParentOptions();
        } else if (sub === 'community') {
          const list = await listCommunitiesAdmin(
            this.data.cmStatus || undefined,
            this.data.cmKeyword || undefined,
          );
          const pendingCount = (await listCommunitiesAdmin('PENDING')).length;
          commit({ communities: list, cmPendingCount: pendingCount });
        } else if (sub === 'hot') {
          const keyword = this.data.hotKeyword.trim();
          commit({ hotSearches: await listHotSearchesAdmin(keyword || undefined) });
        } else if (sub === 'settings') {
          const cfgList = await getAppSettings();
          const anonymousContent = cfgList.find((item) => item.key === 'content.anonymous_enabled');
          const jobModule = cfgList.find((item) => item.key === 'job.enabled');
          const socialModule = cfgList.find((item) => item.key === 'social.enabled');
          const needReview = cfgList.find((item) => item.key === 'community.need_review');
          const merchantReview = cfgList.find((item) => item.key === 'merchant.need_review');
          const tutorSyncEnabled = cfgList.find((item) => item.key === 'tutor_sync.enabled');
          const batchSizeSetting = cfgList.find((item) => item.key === 'tutor_sync.max_demands');
          const normalizedBatchSize =
            typeof batchSizeSetting?.value === 'number' ? String(batchSizeSetting.value) : '100';
          const mpReleaseNotesSetting = cfgList.find((item) => item.key === 'mp.release_notes');
          const normalizedNotes =
            typeof mpReleaseNotesSetting?.value === 'string' ? mpReleaseNotesSetting.value : '';
          const festivalEnabledSetting = cfgList.find((item) => item.key === 'theme.festival_enabled');
          const festivalForcedSetting = cfgList.find((item) => item.key === 'theme.festival_forced_key');
          const blockedWordsSetting = cfgList.find((item) => item.key === 'moderation.blocked_words');
          const allowedWordsSetting = cfgList.find((item) => item.key === 'moderation.allowed_words');
          const normalizedBlockedWords =
            typeof blockedWordsSetting?.value === 'string' ? blockedWordsSetting.value : '';
          const normalizedAllowedWords =
            typeof allowedWordsSetting?.value === 'string' ? allowedWordsSetting.value : '';
          // P25 趋势置顶：后端返回对象（兼容历史字符串 JSON）
          let trendPinnedRaw: unknown = cfgList.find((item) => item.key === 'hot.trend_pinned')?.value;
          if (typeof trendPinnedRaw === 'string') {
            try {
              trendPinnedRaw = JSON.parse(trendPinnedRaw);
            } catch {
              trendPinnedRaw = null;
            }
          }
          const trendTopics = readStringArray(trendPinnedRaw, 'topics').join('\n');
          const trendActivities = readStringArray(trendPinnedRaw, 'activities').join('\n');
          const trendCommunities = readStringArray(trendPinnedRaw, 'communities').join('\n');
          const normalizedFestivalEnabled = festivalEnabledSetting?.value !== false;
          const festivalForcedRaw =
            typeof festivalForcedSetting?.value === 'string' ? festivalForcedSetting.value.trim() : '';
          const forcedOptionIndex = FESTIVAL_FORCED_OPTIONS.findIndex((item) => item.key === festivalForcedRaw);
          const normalizedForcedIndex = forcedOptionIndex < 0 ? 0 : forcedOptionIndex;
          const normalizedForcedOption = FESTIVAL_FORCED_OPTIONS[normalizedForcedIndex] ?? FESTIVAL_FORCED_OPTIONS[0]!;
          commit({
            anonymousContentEnabled: anonymousContent?.value === true,
            jobModuleEnabled: jobModule?.value === true,
            socialModuleEnabled: socialModule?.value === true,
            needReviewEnabled: needReview?.value === true,
            merchantReviewEnabled: merchantReview?.value !== false,
            tutorSyncEnabled: tutorSyncEnabled?.value === true,
            tutorSyncBatchSize: normalizedBatchSize,
            tutorSyncConfirmedBatchSize: normalizedBatchSize,
            mpReleaseNotes: normalizedNotes,
            mpReleaseNotesConfirmed: normalizedNotes,
            festivalThemeEnabled: normalizedFestivalEnabled,
            festivalForcedKey: normalizedForcedOption.key,
            festivalForcedIndex: normalizedForcedIndex,
            festivalForcedLabel: normalizedForcedOption.name,
            blockedWords: normalizedBlockedWords,
            blockedWordsConfirmed: normalizedBlockedWords,
            allowedWords: normalizedAllowedWords,
            allowedWordsConfirmed: normalizedAllowedWords,
            trendPinnedTopics: trendTopics,
            trendPinnedActivities: trendActivities,
            trendPinnedCommunities: trendCommunities,
            trendPinnedConfirmed: {
              topics: trendTopics,
              activities: trendActivities,
              communities: trendCommunities,
            },
            appSettingsLoaded: true,
          });
        }
      } catch {
        /* toast */
      } finally {
        if (requestId === this.data.loadRequestId) {
          this.setData({ loading: false });
        }
      }
    },

    // ===== 公告 =====
    onAnnInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'annTitle' | 'annContent';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    async createAnn() {
      if (!this.data.annTitle.trim() || !this.data.annContent.trim()) {
        wx.showToast({ title: '请填标题和内容', icon: 'none' });
        return;
      }
      await createAnnouncement({
        title: this.data.annTitle.trim(),
        content: this.data.annContent.trim(),
      });
      wx.showToast({ title: '已发布', icon: 'success' });
      this.setData({ annTitle: '', annContent: '' });
      this.load();
    },
    async toggleAnn(e: WechatMiniprogram.TouchEvent) {
      const { id, active } = e.currentTarget.dataset as { id: string; active: boolean };
      await updateAnnouncement(id, { active: !active });
      this.load();
    },
    deleteAnn(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '删除公告',
        content: '确定删除？',
        success: async (r) => {
          if (r.confirm) {
            await deleteAnnouncement(id);
            wx.showToast({ title: '已删除', icon: 'success' });
            this.load();
          }
        },
      });
    },

    // ===== 活动专题 =====
    onActInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'actTitle' | 'actDesc';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    async createAct() {
      if (!this.data.actTitle.trim()) {
        wx.showToast({ title: '请填标题', icon: 'none' });
        return;
      }
      await createActivityTopic({
        title: this.data.actTitle.trim(),
        description: this.data.actDesc.trim() || undefined,
        status: 'PUBLISHED',
      });
      wx.showToast({ title: '已创建', icon: 'success' });
      this.setData({ actTitle: '', actDesc: '' });
      this.load();
    },
    deleteAct(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '删除专题',
        content: '确定删除？关联帖关系会一并清除。',
        success: async (r) => {
          if (r.confirm) {
            await deleteActivityTopic(id);
            if (this.data.editingActId === id) this.cancelEditAct();
            if (this.data.actLinkId === id) this.closeActLinks();
            wx.showToast({ title: '已删除', icon: 'success' });
            this.load();
          }
        },
      });
    },
    /** P23-02 专题上架/下架（PUBLISHED <-> DRAFT） */
    async toggleActStatus(e: WechatMiniprogram.TouchEvent) {
      const { id, status } = e.currentTarget.dataset as { id: string; status: string };
      if (!id || this.data.loading || this.data.actSaving) return;
      const next: TopicStatusValue = status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
      try {
        await updateActivityTopicAdmin(id, { status: next });
        if (this.data.actLinkId === id) this.closeActLinks();
        wx.showToast({ title: next === 'PUBLISHED' ? '已发布' : '已下架为草稿', icon: 'success' });
        void this.load();
      } catch {
        /* toast */
      }
    },
    startEditAct(e: WechatMiniprogram.TouchEvent) {
      const item = e.currentTarget.dataset.item as ActivityTopicVo;
      if (!item) return;
      const statusIndex = Math.max(
        0,
        TOPIC_STATUS_OPTIONS.findIndex((o) => o.value === item.status),
      );
      this.setData({
        editingActId: item.id,
        editingActTitle: item.title,
        editingActDesc: item.description ?? '',
        editingActCover: item.coverUrl ?? '',
        editingActSort: String(item.sortOrder),
        editingActStatusIndex: statusIndex,
      });
    },
    onEditActInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'editingActTitle' | 'editingActDesc' | 'editingActCover' | 'editingActSort';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    onEditActStatusChange(e: WechatMiniprogram.PickerChange) {
      const index = Number(e.detail.value) || 0;
      if (index < 0 || index >= TOPIC_STATUS_OPTIONS.length) return;
      this.setData({ editingActStatusIndex: index });
    },
    chooseActCover() {
      if (this.data.actUploading) return;
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        success: (res) => {
          const file = res.tempFiles[0];
          if (!file) return;
          this.setData({ actUploading: true });
          uploadImage(file.tempFilePath, 'activity')
            .then((url) => this.setData({ editingActCover: url }))
            .catch(() => {})
            .finally(() => this.setData({ actUploading: false }));
        },
      });
    },
    cancelEditAct() {
      this.setData({
        editingActId: '',
        editingActTitle: '',
        editingActDesc: '',
        editingActCover: '',
        editingActSort: '',
        editingActStatusIndex: 0,
      });
    },
    async saveAct() {
      if (!this.data.editingActId || this.data.actSaving) return;
      const title = this.data.editingActTitle.trim();
      if (!title) {
        wx.showToast({ title: '请填标题', icon: 'none' });
        return;
      }
      const sortText = this.data.editingActSort.trim();
      const sortOrder = sortText ? Number(sortText) : 0;
      if (!Number.isFinite(sortOrder)) {
        wx.showToast({ title: '排序请输入数字', icon: 'none' });
        return;
      }
      const statusOption = TOPIC_STATUS_OPTIONS[this.data.editingActStatusIndex] ?? TOPIC_STATUS_OPTIONS[0]!;
      this.setData({ actSaving: true });
      try {
        await updateActivityTopicAdmin(this.data.editingActId, {
          title,
          description: this.data.editingActDesc.trim() || null,
          coverUrl: this.data.editingActCover.trim() || null,
          sortOrder,
          status: statusOption.value,
        });
        wx.showToast({ title: '已保存', icon: 'success' });
        this.cancelEditAct();
        void this.load();
      } catch {
        /* toast */
      } finally {
        this.setData({ actSaving: false });
      }
    },
    toggleActLinks(e: WechatMiniprogram.TouchEvent) {
      const item = e.currentTarget.dataset.item as ActivityTopicVo;
      if (!item) return;
      if (this.data.actLinkId === item.id) {
        this.closeActLinks();
        return;
      }
      this.setData({
        actLinkId: item.id,
        actLinkTitle: item.title,
        actLinkStatus: item.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
        actLinkPosts: [],
        actLinkPage: 0,
        actLinkTotal: 0,
        actLinkKeyword: '',
        actNewPostId: '',
        actNewPostSort: '',
      });
      void this.loadActLinks(item, true);
    },
    closeActLinks() {
      this.setData({
        actLinkId: '',
        actLinkTitle: '',
        actLinkStatus: 'DRAFT' as TopicStatusValue,
        actLinkPosts: [],
        actLinkPage: 0,
        actLinkTotal: 0,
        actLinkKeyword: '',
        actNewPostId: '',
        actNewPostSort: '',
      });
    },
    // P25 改用管理端列表接口：含草稿/各审核状态，分页 + 关键词搜索，草稿专题也可查看
    async loadActLinks(item: ActivityTopicVo, reset: boolean) {
      if (this.data.actLinkLoading) return;
      const page = reset ? 1 : this.data.actLinkPage + 1;
      this.setData({ actLinkLoading: true });
      try {
        const res = await listActivityTopicPostsAdmin(item.id, page, 20, this.data.actLinkKeyword);
        if (this.data.actLinkId !== item.id) return;
        const list = res.posts.list ?? [];
        const merged = reset ? list : [...this.data.actLinkPosts, ...list];
        this.setData({
          actLinkPosts: merged,
          actLinkPage: page,
          actLinkTotal: res.posts.total ?? merged.length,
        });
      } catch {
        if (reset && this.data.actLinkId === item.id) {
          this.setData({ actLinkPosts: [], actLinkPage: 0, actLinkTotal: 0 });
        }
      } finally {
        this.setData({ actLinkLoading: false });
      }
    },
    loadMoreActLinks() {
      const item = this.data.activityTopics.find((t) => t.id === this.data.actLinkId);
      if (!item || this.data.actLinkLoading) return;
      void this.loadActLinks(item, false);
    },
    onActLinkKeywordInput(e: WechatMiniprogram.Input) {
      this.setData({ actLinkKeyword: e.detail.value });
    },
    searchActLinks() {
      const item = this.data.activityTopics.find((t) => t.id === this.data.actLinkId);
      if (!item || this.data.actLinkLoading) return;
      void this.loadActLinks(item, true);
    },
    onActNewPostInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'actNewPostId' | 'actNewPostSort';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    async addActLinkPost() {
      const topicId = this.data.actLinkId;
      if (!topicId || this.data.actPostBusy) return;
      const postId = this.data.actNewPostId.trim();
      if (!postId) {
        wx.showToast({ title: '请填帖子 ID', icon: 'none' });
        return;
      }
      const sortText = this.data.actNewPostSort.trim();
      const sortOrder = sortText ? Number(sortText) : 0;
      if (!Number.isFinite(sortOrder)) {
        wx.showToast({ title: '排序请输入数字', icon: 'none' });
        return;
      }
      this.setData({ actPostBusy: true });
      try {
        await addActivityTopicPostAdmin(topicId, postId, sortOrder);
        wx.showToast({ title: '已添加关联帖子', icon: 'success' });
        this.setData({ actNewPostId: '', actNewPostSort: '' });
        const item = this.data.activityTopics.find((t) => t.id === topicId);
        if (item) await this.loadActLinks(item, true);
      } catch {
        /* toast */
      } finally {
        this.setData({ actPostBusy: false });
      }
    },
    async removeActLinkPost(e: WechatMiniprogram.TouchEvent) {
      const topicId = this.data.actLinkId;
      const postId = e.currentTarget.dataset.postid as string;
      if (!topicId || !postId || this.data.actPostBusy) return;
      this.setData({ actPostBusy: true });
      try {
        await removeActivityTopicPostAdmin(topicId, postId);
        wx.showToast({ title: '已移除关联', icon: 'success' });
        this.setData({
          actLinkPosts: this.data.actLinkPosts.filter((p) => p.id !== postId),
          actLinkTotal: Math.max(0, this.data.actLinkTotal - 1),
        });
      } catch {
        /* toast */
      } finally {
        this.setData({ actPostBusy: false });
      }
    },

    // ===== 话题 =====
    onTopicInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'topicName' | 'topicDesc';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    async createTopic() {
      if (!this.data.topicName.trim()) {
        wx.showToast({ title: '请填话题名', icon: 'none' });
        return;
      }
      await createTopic({
        name: this.data.topicName.trim(),
        description: this.data.topicDesc.trim() || undefined,
        status: 'PUBLISHED',
      });
      wx.showToast({ title: '已创建', icon: 'success' });
      this.setData({ topicName: '', topicDesc: '' });
      this.load();
    },
    deleteTopic(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '删除话题',
        content: '确定删除？帖子关联会置空。',
        success: async (r) => {
          if (r.confirm) {
            await deleteTopic(id);
            if (this.data.editingTopicId === id) this.cancelEditTopic();
            if (this.data.topicLinkId === id) this.closeTopicLinks();
            wx.showToast({ title: '已删除', icon: 'success' });
            this.load();
          }
        },
      });
    },
    /** P23-02 话题上架/下架（PUBLISHED <-> DRAFT） */
    async toggleTopicStatus(e: WechatMiniprogram.TouchEvent) {
      const { id, status } = e.currentTarget.dataset as { id: string; status: string };
      if (!id || this.data.loading || this.data.topicSaving) return;
      const next: TopicStatusValue = status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
      try {
        await updateTopicAdmin(id, { status: next });
        if (this.data.topicLinkId === id) this.closeTopicLinks();
        wx.showToast({ title: next === 'PUBLISHED' ? '已发布' : '已下架为草稿', icon: 'success' });
        void this.load();
      } catch {
        /* toast */
      }
    },
    startEditTopic(e: WechatMiniprogram.TouchEvent) {
      const item = e.currentTarget.dataset.item as TopicVo;
      if (!item) return;
      const statusIndex = Math.max(
        0,
        TOPIC_STATUS_OPTIONS.findIndex((o) => o.value === item.status),
      );
      this.setData({
        editingTopicId: item.id,
        editingTopicName: item.name,
        editingTopicDesc: item.description ?? '',
        editingTopicCover: item.coverUrl ?? '',
        editingTopicSort: String(item.sortOrder),
        editingTopicStatusIndex: statusIndex,
      });
    },
    onEditTopicInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'editingTopicName' | 'editingTopicDesc' | 'editingTopicCover' | 'editingTopicSort';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    onEditTopicStatusChange(e: WechatMiniprogram.PickerChange) {
      const index = Number(e.detail.value) || 0;
      if (index < 0 || index >= TOPIC_STATUS_OPTIONS.length) return;
      this.setData({ editingTopicStatusIndex: index });
    },
    chooseTopicCover() {
      if (this.data.topicUploading) return;
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        success: (res) => {
          const file = res.tempFiles[0];
          if (!file) return;
          this.setData({ topicUploading: true });
          uploadImage(file.tempFilePath, 'activity')
            .then((url) => this.setData({ editingTopicCover: url }))
            .catch(() => {})
            .finally(() => this.setData({ topicUploading: false }));
        },
      });
    },
    cancelEditTopic() {
      this.setData({
        editingTopicId: '',
        editingTopicName: '',
        editingTopicDesc: '',
        editingTopicCover: '',
        editingTopicSort: '',
        editingTopicStatusIndex: 0,
      });
    },
    async saveTopic() {
      if (!this.data.editingTopicId || this.data.topicSaving) return;
      const name = this.data.editingTopicName.trim();
      if (!name) {
        wx.showToast({ title: '请填话题名', icon: 'none' });
        return;
      }
      const sortText = this.data.editingTopicSort.trim();
      const sortOrder = sortText ? Number(sortText) : 0;
      if (!Number.isFinite(sortOrder)) {
        wx.showToast({ title: '排序请输入数字', icon: 'none' });
        return;
      }
      const statusOption = TOPIC_STATUS_OPTIONS[this.data.editingTopicStatusIndex] ?? TOPIC_STATUS_OPTIONS[0]!;
      this.setData({ topicSaving: true });
      try {
        await updateTopicAdmin(this.data.editingTopicId, {
          name,
          description: this.data.editingTopicDesc.trim() || null,
          coverUrl: this.data.editingTopicCover.trim() || null,
          sortOrder,
          status: statusOption.value,
        });
        wx.showToast({ title: '已保存', icon: 'success' });
        this.cancelEditTopic();
        void this.load();
      } catch {
        /* toast */
      } finally {
        this.setData({ topicSaving: false });
      }
    },
    toggleTopicLinks(e: WechatMiniprogram.TouchEvent) {
      const item = e.currentTarget.dataset.item as TopicVo;
      if (!item) return;
      if (this.data.topicLinkId === item.id) {
        this.closeTopicLinks();
        return;
      }
      this.setData({
        topicLinkId: item.id,
        topicLinkName: item.name,
        topicLinkStatus: item.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
        topicLinkPosts: [],
        topicLinkPage: 0,
        topicLinkTotal: 0,
        topicLinkKeyword: '',
        topicNewPostId: '',
      });
      void this.loadTopicLinks(item, true);
    },
    closeTopicLinks() {
      this.setData({
        topicLinkId: '',
        topicLinkName: '',
        topicLinkStatus: 'DRAFT' as TopicStatusValue,
        topicLinkPosts: [],
        topicLinkPage: 0,
        topicLinkTotal: 0,
        topicLinkKeyword: '',
        topicNewPostId: '',
      });
    },
    // P25 改用管理端列表接口：含草稿/各审核状态，分页 + 关键词搜索，草稿话题也可查看
    async loadTopicLinks(item: TopicVo, reset: boolean) {
      if (this.data.topicLinkLoading) return;
      const page = reset ? 1 : this.data.topicLinkPage + 1;
      this.setData({ topicLinkLoading: true });
      try {
        const res = await listTopicPostsAdmin(item.id, page, 20, this.data.topicLinkKeyword);
        if (this.data.topicLinkId !== item.id) return;
        const list = res.posts.list ?? [];
        const merged = reset ? list : [...this.data.topicLinkPosts, ...list];
        this.setData({
          topicLinkPosts: merged,
          topicLinkPage: page,
          topicLinkTotal: res.posts.total ?? merged.length,
        });
      } catch {
        if (reset && this.data.topicLinkId === item.id) {
          this.setData({ topicLinkPosts: [], topicLinkPage: 0, topicLinkTotal: 0 });
        }
      } finally {
        this.setData({ topicLinkLoading: false });
      }
    },
    loadMoreTopicLinks() {
      const item = this.data.topics.find((t) => t.id === this.data.topicLinkId);
      if (!item || this.data.topicLinkLoading) return;
      void this.loadTopicLinks(item, false);
    },
    onTopicLinkKeywordInput(e: WechatMiniprogram.Input) {
      this.setData({ topicLinkKeyword: e.detail.value });
    },
    searchTopicLinks() {
      const item = this.data.topics.find((t) => t.id === this.data.topicLinkId);
      if (!item || this.data.topicLinkLoading) return;
      void this.loadTopicLinks(item, true);
    },
    onTopicNewPostInput(e: WechatMiniprogram.Input) {
      this.setData({ topicNewPostId: e.detail.value });
    },
    async addTopicLinkPost() {
      const topicId = this.data.topicLinkId;
      if (!topicId || this.data.topicPostBusy) return;
      const postId = this.data.topicNewPostId.trim();
      if (!postId) {
        wx.showToast({ title: '请填帖子 ID', icon: 'none' });
        return;
      }
      this.setData({ topicPostBusy: true });
      try {
        await setPostTopicAdmin(postId, topicId);
        wx.showToast({ title: '已加入话题', icon: 'success' });
        this.setData({ topicNewPostId: '' });
        const item = this.data.topics.find((t) => t.id === topicId);
        if (item) await this.loadTopicLinks(item, true);
      } catch {
        /* toast */
      } finally {
        this.setData({ topicPostBusy: false });
      }
    },
    async removeTopicLinkPost(e: WechatMiniprogram.TouchEvent) {
      const postId = e.currentTarget.dataset.postid as string;
      if (!postId || this.data.topicPostBusy) return;
      this.setData({ topicPostBusy: true });
      try {
        await setPostTopicAdmin(postId, null);
        wx.showToast({ title: '已移出话题', icon: 'success' });
        this.setData({
          topicLinkPosts: this.data.topicLinkPosts.filter((p) => p.id !== postId),
          topicLinkTotal: Math.max(0, this.data.topicLinkTotal - 1),
        });
      } catch {
        /* toast */
      } finally {
        this.setData({ topicPostBusy: false });
      }
    },

    // ===== P23-02 热搜词商业标记 =====
    onHotSearchInput(e: WechatMiniprogram.Input) {
      this.setData({ hotKeyword: e.detail.value });
    },
    searchHotSearches() {
      if (this.data.hotTogglingId) return;
      void this.load();
    },
    /** 商业标记开关：乐观更新 + 失败回滚 + loading/单条在途守卫 */
    async toggleHotSearchBusiness(e: WechatMiniprogram.SwitchChange) {
      const id = e.currentTarget.dataset.id as string;
      if (!id || this.data.loading || this.data.hotTogglingId) return;
      const index = this.data.hotSearches.findIndex((item) => item.id === id);
      if (index < 0) return;
      const current = this.data.hotSearches[index];
      if (!current) return;
      const previous = current.isBusiness;
      const next = !previous;
      this.setData({
        hotTogglingId: id,
        [`hotSearches[${index}].isBusiness`]: next,
      });
      try {
        await updateHotSearchBusinessAdmin(id, next);
        wx.showToast({ title: next ? '已标记为商业词' : '已取消商业标记', icon: 'success' });
      } catch {
        this.setData({ [`hotSearches[${index}].isBusiness`]: previous });
      } finally {
        this.setData({ hotTogglingId: '' });
      }
    },

    // ===== 树洞标签 =====
    onTagInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'tagName' | 'tagSort';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    pickTagCat(e: WechatMiniprogram.TouchEvent) {
      this.setData({ tagCategory: e.currentTarget.dataset.c as string });
    },
    async createTag() {
      if (!this.data.tagName.trim()) {
        wx.showToast({ title: '请填标签名', icon: 'none' });
        return;
      }
      await createAnonTag({
        name: this.data.tagName.trim(),
        category: this.data.tagCategory,
        sortOrder: Number(this.data.tagSort) || 0,
      });
      wx.showToast({ title: '已创建', icon: 'success' });
      this.setData({ tagName: '', tagSort: '' });
      this.load();
    },
    deleteTag(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      wx.showModal({
        title: '停用标签',
        content: '停用后标签将从用户画像消失，历史标签字符串保留但不再有效。确定？',
        success: async (r) => {
          if (r.confirm) {
            await deleteAnonTag(id);
            wx.showToast({ title: '已停用', icon: 'success' });
            this.load();
          }
        },
      });
    },
    async toggleTag(e: WechatMiniprogram.TouchEvent) {
      const { id, active } = e.currentTarget.dataset as { id: string; active: boolean };
      await updateAnonTag(id, { active: !active });
      wx.showToast({ title: !active ? '已启用' : '已停用', icon: 'success' });
      this.load();
    },
    switchTagCat(e: WechatMiniprogram.TouchEvent) {
      this.setData({ tagFilterCat: e.currentTarget.dataset.c as string });
      this.load();
    },
    startEditTag(e: WechatMiniprogram.TouchEvent) {
      const { id, name, sort } = e.currentTarget.dataset as {
        id: string;
        name: string;
        sort: number;
      };
      this.setData({ editingTagId: id, editingTagName: name, editingTagSort: String(sort) });
    },
    onEditTagInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'editingTagName' | 'editingTagSort';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    async saveTag() {
      if (!this.data.editingTagName.trim()) {
        wx.showToast({ title: '请填标签名', icon: 'none' });
        return;
      }
      await updateAnonTag(this.data.editingTagId, {
        name: this.data.editingTagName.trim(),
        sortOrder: Number(this.data.editingTagSort) || 0,
      });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.setData({ editingTagId: '', editingTagName: '', editingTagSort: '' });
      this.load();
    },
    cancelEditTag() {
      this.setData({ editingTagId: '', editingTagName: '', editingTagSort: '' });
    },

    // ===== 岗位精品 =====
    async toggleJobFeature(e: WechatMiniprogram.TouchEvent) {
      const { id, featured } = e.currentTarget.dataset as { id: string; featured: boolean };
      await featureJob(id, !featured);
      wx.showToast({ title: !featured ? '已设精品' : '已取消精品', icon: 'success' });
      this.load();
    },

    // ===== 单价 =====
    startEdit(e: WechatMiniprogram.TouchEvent) {
      const { dur, price } = e.currentTarget.dataset as { dur: string; price: string };
      this.setData({ editingDuration: dur, editingPrice: price });
    },
    onPriceInput(e: WechatMiniprogram.Input) {
      this.setData({ editingPrice: e.detail.value });
    },
    async savePrice() {
      if (!this.data.editingDuration || !this.data.editingPrice) return;
      const price = Number(this.data.editingPrice);
      // E1 单价校验：防非数字 / 0 / 负数（后端 updatePricing 另有 60004 兜底）
      if (!Number.isFinite(price) || price <= 0) {
        wx.showToast({ title: '请输入大于 0 的单价', icon: 'none' });
        return;
      }
      await updatePricing({ duration: this.data.editingDuration as 'D30' | 'D90', price });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.setData({ editingDuration: '', editingPrice: '' });
      this.load();
    },
    cancelEdit() {
      this.setData({ editingDuration: '', editingPrice: '' });
    },

    // ===== 推广价 =====
    startEditBoost(e: WechatMiniprogram.TouchEvent) {
      const { code, price } = e.currentTarget.dataset as { code: string; price: string };
      this.setData({ editingBoostCode: code, editingBoostPrice: price });
    },
    onBoostPriceInput(e: WechatMiniprogram.Input) {
      this.setData({ editingBoostPrice: e.detail.value });
    },
    async saveBoostPrice() {
      if (!this.data.editingBoostCode || !this.data.editingBoostPrice) return;
      const price = Number(this.data.editingBoostPrice);
      // 校验：防非数字 / 负数（后端 60004 兜底）
      if (!Number.isFinite(price) || price < 0) {
        wx.showToast({ title: '请输入有效的推广价', icon: 'none' });
        return;
      }
      await updateBoostPlanPrice(this.data.editingBoostCode, price);
      wx.showToast({ title: '已保存', icon: 'success' });
      this.setData({ editingBoostCode: '', editingBoostPrice: '' });
      this.load();
    },
    cancelEditBoost() {
      this.setData({ editingBoostCode: '', editingBoostPrice: '' });
    },

    // ===== P28 充值套餐（漂流瓶 BottleRechargePackage） =====
    refreshBottlePackages() {
      void this.load();
    },
    startEditBottle(e: WechatMiniprogram.TouchEvent) {
      const code = e.currentTarget.dataset.code as string;
      const item = this.data.bottlePackages.find((p) => p.code === code);
      if (!item) return;
      this.setData({
        editingBottleCode: code,
        bfName: item.name,
        bfPrice: item.price,
        bfBeans: String(item.beans),
        bfTempBeans: String(item.tempBeans),
        bfFlyCards: String(item.flyCards),
        bfVipDays: String(item.vipDays),
        bfBonusBeans: String(item.bonusBeans),
        bfSortOrder: String(item.sortOrder),
        bfEnabled: item.enabled,
      });
    },
    onBottleEditInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as
        | 'bfName' | 'bfPrice' | 'bfBeans' | 'bfTempBeans' | 'bfFlyCards'
        | 'bfVipDays' | 'bfBonusBeans' | 'bfSortOrder';
      if (!field) return;
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    onBottleEnabledChange(e: WechatMiniprogram.SwitchChange) {
      this.setData({ bfEnabled: e.detail.value });
    },
    cancelEditBottle() {
      this.setData({ editingBottleCode: '' });
    },
    async saveBottlePackage() {
      const code = this.data.editingBottleCode;
      if (!code || this.data.savingBottle) return;
      const old = this.data.bottlePackages.find((p) => p.code === code);
      const name = this.data.bfName.trim();
      if (!name) {
        wx.showToast({ title: '请输入套餐名称', icon: 'none' });
        return;
      }
      const price = Number(this.data.bfPrice);
      if (!Number.isFinite(price) || price <= 0 || Math.abs(Math.round(price * 100) - price * 100) > 1e-6) {
        wx.showToast({ title: '价格需大于 0 且最多两位小数', icon: 'none' });
        return;
      }
      const beans = parseNonNegInt(this.data.bfBeans);
      const tempBeans = parseNonNegInt(this.data.bfTempBeans);
      const flyCards = parseNonNegInt(this.data.bfFlyCards);
      const vipDays = parseNonNegInt(this.data.bfVipDays);
      const bonusBeans = parseNonNegInt(this.data.bfBonusBeans);
      const sortOrder = parseNonNegInt(this.data.bfSortOrder);
      if (
        beans === null || tempBeans === null || flyCards === null
        || vipDays === null || bonusBeans === null || sortOrder === null
      ) {
        wx.showToast({ title: '数量/排序须为非负整数', icon: 'none' });
        return;
      }
      const priceChanged = !!old && Math.round(Number(old.price) * 100) !== Math.round(price * 100);
      this.setData({ savingBottle: true });
      try {
        await updateBottlePackageAdmin(code, {
          price,
          name,
          enabled: this.data.bfEnabled,
          beans,
          tempBeans,
          flyCards,
          vipDays,
          bonusBeans,
          sortOrder,
        });
        wx.showToast({
          title: priceChanged ? '已触发新道具同步，约15分钟后生效' : '已保存',
          icon: 'none',
        });
        // 先解除 saving 标记，否则 load() 的保存中守卫会拦截本次刷新
        this.setData({ editingBottleCode: '', savingBottle: false });
        await this.load();
      } catch {
        /* request 已提示 */
      } finally {
        this.setData({ savingBottle: false });
      }
    },

    // ===== P28 会员档位（VipPlan） =====
    refreshVipPlans() {
      void this.load();
    },
    startEditVip(e: WechatMiniprogram.TouchEvent) {
      const code = e.currentTarget.dataset.code as string;
      const item = this.data.vipPlans.find((p) => p.code === code);
      if (!item) return;
      this.setData({
        editingVipCode: code,
        vfName: item.name,
        vfDays: String(item.days),
        vfPrice: item.price,
        vfBonusBeans: String(item.bonusBeans),
        vfTag: item.tag || '',
        vfDescription: item.description || '',
        vfSortOrder: String(item.sortOrder),
        vfAutoRenew: item.autoRenew,
        vfEnabled: item.enabled,
      });
    },
    onVipEditInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as
        | 'vfName' | 'vfDays' | 'vfPrice' | 'vfBonusBeans' | 'vfTag' | 'vfDescription' | 'vfSortOrder';
      if (!field) return;
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    onVipAutoRenewChange(e: WechatMiniprogram.SwitchChange) {
      this.setData({ vfAutoRenew: e.detail.value });
    },
    onVipEnabledChange(e: WechatMiniprogram.SwitchChange) {
      this.setData({ vfEnabled: e.detail.value });
    },
    cancelEditVip() {
      this.setData({ editingVipCode: '' });
    },
    async saveVipPlan() {
      const code = this.data.editingVipCode;
      if (!code || this.data.savingVip) return;
      const old = this.data.vipPlans.find((p) => p.code === code);
      const name = this.data.vfName.trim();
      if (!name) {
        wx.showToast({ title: '请输入档位名称', icon: 'none' });
        return;
      }
      const price = Number(this.data.vfPrice);
      if (!Number.isFinite(price) || price <= 0 || Math.abs(Math.round(price * 100) - price * 100) > 1e-6) {
        wx.showToast({ title: '价格需大于 0 且最多两位小数', icon: 'none' });
        return;
      }
      const daysRaw = Number(this.data.vfDays);
      if (!Number.isInteger(daysRaw) || daysRaw <= 0) {
        wx.showToast({ title: '天数须为正整数', icon: 'none' });
        return;
      }
      const bonusBeans = parseNonNegInt(this.data.vfBonusBeans);
      const sortOrder = parseNonNegInt(this.data.vfSortOrder);
      if (bonusBeans === null || sortOrder === null) {
        wx.showToast({ title: '赠豆/排序须为非负整数', icon: 'none' });
        return;
      }
      const priceChanged = !!old && Math.round(Number(old.price) * 100) !== Math.round(price * 100);
      this.setData({ savingVip: true });
      try {
        await updateVipPlanAdmin(code, {
          price,
          name,
          days: daysRaw,
          bonusBeans,
          tag: this.data.vfTag.trim(),
          description: this.data.vfDescription.trim(),
          autoRenew: this.data.vfAutoRenew,
          enabled: this.data.vfEnabled,
          sortOrder,
        });
        wx.showToast({
          title: priceChanged ? '已触发新道具同步，约15分钟后生效' : '已保存',
          icon: 'none',
        });
        // 先解除 saving 标记，否则 load() 的保存中守卫会拦截本次刷新
        this.setData({ editingVipCode: '', savingVip: false });
        await this.load();
      } catch {
        /* request 已提示 */
      } finally {
        this.setData({ savingVip: false });
      }
    },

    // ===== 广告位 Banner =====
    onBannerInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'bnTitle' | 'bnLinkUrl' | 'bnSortOrder' | 'bnAppId';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    /** P0-29 跳转类型切换（picker）：PAGE / MINI_PROGRAM / H5 */
    onBannerTargetTypeChange(e: WechatMiniprogram.PickerChange) {
      const index = Number(e.detail.value) || 0;
      const option = BANNER_TARGET_TYPE_OPTIONS[index] ?? BANNER_TARGET_TYPE_OPTIONS[0]!;
      this.setData({ bnTargetType: option.value, bnTargetTypeIndex: index });
    },
    onBannerCommunityChange(e: WechatMiniprogram.PickerChange) {
      const bnCommunityIndex = Number(e.detail.value) || 0;
      this.setData({
        bnCommunityIndex,
        bnCommunityId: this.data.communities[bnCommunityIndex]?.id ?? '',
      });
    },
    /** 平台管理员切换投放范围：全部圈子 / 指定圈子 */
    onBannerScopeChange(e: WechatMiniprogram.TouchEvent) {
      const scope = e.currentTarget.dataset.scope as 'all' | 'pick';
      if (scope !== 'all' && scope !== 'pick') return;
      if (scope === this.data.bnScope) return;
      this.setData({ bnScope: scope });
    },
    /** 指定圈子多选：维护 id 数组与渲染 chips */
    onBannerTargetToggle(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      const ids = this.data.bnTargetIds.includes(id)
        ? this.data.bnTargetIds.filter((item) => item !== id)
        : [...this.data.bnTargetIds, id];
      this.setData({ bnTargetIds: ids });
      this.refreshBannerTargetChips();
    },
    refreshBannerTargetChips() {
      const selected = new Set(this.data.bnTargetIds);
      this.setData({
        bnTargetChips: this.data.communities.map((item) => ({ id: item.id, name: item.name, on: selected.has(item.id) })),
      });
    },
    async chooseBannerImage() {
      if (this.data.bnUploading) return;
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        success: (res) => {
          const file = res.tempFiles[0];
          if (!file) return;
          this.setData({ bnUploading: true });
          uploadImage(file.tempFilePath, 'banner')
            .then((url) => this.setData({ bnImageUrl: url }))
            .catch(() => {})
            .finally(() => this.setData({ bnUploading: false }));
        },
      });
    },
    async createBanner() {
      if (!this.data.bnTitle.trim() || !this.data.bnImageUrl) {
        wx.showToast({ title: '请填标题并上传图片', icon: 'none' });
        return;
      }
      // P0-29 小程序类型必须带 appId（服务端同口径 40025）
      if (this.data.bnTargetType === 'MINI_PROGRAM' && !this.data.bnAppId.trim()) {
        wx.showToast({ title: '小程序跳转必须填写 appId', icon: 'none' });
        return;
      }
      const access = getApp<AppInstance>().globalData.adminAccess;
      const platform = access?.isPlatform === true;
      const base = {
        title: this.data.bnTitle.trim(),
        imageUrl: this.data.bnImageUrl,
        linkUrl: this.data.bnLinkUrl.trim() || null,
        targetType: this.data.bnTargetType,
        appId: this.data.bnTargetType === 'MINI_PROGRAM' ? this.data.bnAppId.trim() : null,
        sortOrder: Number(this.data.bnSortOrder) || 0,
      };
      if (platform && this.data.bnScope === 'all') {
        // 全部圈子投放（含后续新建圈子）
        await createBannerAdmin({ ...base, allCommunities: true });
      } else if (platform) {
        // 指定圈子投放（可多选）
        if (this.data.bnTargetIds.length === 0) {
          wx.showToast({ title: '请至少选择一个圈子', icon: 'none' });
          return;
        }
        await createBannerAdmin({ ...base, communityIds: this.data.bnTargetIds });
      } else {
        // 圈子管理员维持单圈发布
        if (!this.data.bnCommunityId) {
          wx.showToast({ title: '请选圈子、填标题并上传图片', icon: 'none' });
          return;
        }
        await createBannerAdmin({ ...base, communityId: this.data.bnCommunityId });
      }
      wx.showToast({ title: '已创建', icon: 'success' });
      this.setData({
        bnTitle: '',
        bnImageUrl: '',
        bnLinkUrl: '',
        bnSortOrder: '',
        bnAppId: '',
        bnTargetType: 'PAGE',
        bnTargetTypeIndex: 0,
        bnTargetIds: [],
      });
      this.refreshBannerTargetChips();
      this.load();
    },
    async toggleBanner(e: WechatMiniprogram.TouchEvent) {
      const { id, enabled } = e.currentTarget.dataset as { id: string; enabled: boolean };
      await toggleBannerAdmin(id, !enabled);
      this.load();
    },
    startEditBanner(e: WechatMiniprogram.TouchEvent) {
      const { id, sort, link, target, appid } = e.currentTarget.dataset as {
        id: string;
        sort: number;
        link?: string | null;
        target?: string;
        appid?: string | null;
      };
      const targetType = (['PAGE', 'MINI_PROGRAM', 'H5'] as const).includes(target as BannerTargetTypeValue)
        ? (target as BannerTargetTypeValue)
        : 'PAGE';
      this.setData({
        editingBannerId: id,
        editingBannerSort: String(sort),
        editingBannerLink: link ?? '',
        editingBannerTargetType: targetType,
        editingBannerTargetTypeIndex: Math.max(0, BANNER_TARGET_TYPE_OPTIONS.findIndex((o) => o.value === targetType)),
        editingBannerAppId: appid ?? '',
      });
    },
    onEditBannerInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'editingBannerSort' | 'editingBannerLink' | 'editingBannerAppId';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    /** P0-29 编辑区跳转类型切换 */
    onEditBannerTargetTypeChange(e: WechatMiniprogram.PickerChange) {
      const index = Number(e.detail.value) || 0;
      const option = BANNER_TARGET_TYPE_OPTIONS[index] ?? BANNER_TARGET_TYPE_OPTIONS[0]!;
      this.setData({ editingBannerTargetType: option.value, editingBannerTargetTypeIndex: index });
    },
    async saveBanner() {
      if (!this.data.editingBannerId) return;
      if (this.data.editingBannerTargetType === 'MINI_PROGRAM' && !this.data.editingBannerAppId.trim()) {
        wx.showToast({ title: '小程序跳转必须填写 appId', icon: 'none' });
        return;
      }
      await updateBannerAdmin(this.data.editingBannerId, {
        sortOrder: Number(this.data.editingBannerSort) || 0,
        linkUrl: this.data.editingBannerLink || null,
        targetType: this.data.editingBannerTargetType,
        appId: this.data.editingBannerTargetType === 'MINI_PROGRAM' ? this.data.editingBannerAppId.trim() : null,
      });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.setData({
        editingBannerId: '',
        editingBannerSort: '',
        editingBannerLink: '',
        editingBannerTargetType: 'PAGE',
        editingBannerTargetTypeIndex: 0,
        editingBannerAppId: '',
      });
      this.load();
    },
    cancelEditBanner() {
      this.setData({
        editingBannerId: '',
        editingBannerSort: '',
        editingBannerLink: '',
        editingBannerTargetType: 'PAGE',
        editingBannerTargetTypeIndex: 0,
        editingBannerAppId: '',
      });
    },
    async deleteBanner(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      await deleteBannerAdmin(id);
      wx.showToast({ title: '已删除', icon: 'success' });
      this.load();
    },

    // ===== P0-28 版块体系管理（分区 + 版块树；交互参照 Banner 段） =====

    /** 新建版块的父版块可选项：当前选中分区下的顶级版块（首项「分区直属」= 无父版块） */
    refreshBoardParentOptions() {
      const group = this.data.boardGroups.find((g) => g.id === this.data.bdGroupId);
      const tops = (group?.boards ?? []).filter((b) => !b.parentId);
      const options = [
        { id: '', name: '分区直属（无父版块）' },
        ...tops.map((b) => ({ id: b.id, name: b.name })),
      ];
      this.setData({ bdParentOptions: options, bdParentIndex: 0 });
    },

    onBoardGroupInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'bgName' | 'bgSortOrder' | 'bdName' | 'bdIntro' | 'bdSortOrder' | 'bdLogo';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },

    // P23-02 新建版块 logo 上传（复用编辑版块 chooseBoardLogo 的 community 上传约定）
    chooseNewBoardLogo() {
      if (this.data.bdLogoUploading) return;
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        success: (res) => {
          const file = res.tempFiles[0];
          if (!file) return;
          this.setData({ bdLogoUploading: true });
          uploadImage(file.tempFilePath, 'community')
            .then((url) => this.setData({ bdLogo: url }))
            .catch(() => {})
            .finally(() => this.setData({ bdLogoUploading: false }));
        },
      });
    },

    async createBoardGroup() {
      if (!this.data.bgName.trim()) {
        wx.showToast({ title: '请填分区名', icon: 'none' });
        return;
      }
      await createBoardGroupAdmin({
        name: this.data.bgName.trim(),
        sortOrder: Number(this.data.bgSortOrder) || 0,
      });
      wx.showToast({ title: '已创建', icon: 'success' });
      this.setData({ bgName: '', bgSortOrder: '' });
      this.load();
    },

    async toggleBoardGroup(e: WechatMiniprogram.TouchEvent) {
      const { id, enabled } = e.currentTarget.dataset as { id: string; enabled: boolean };
      await toggleBoardGroupAdmin(id, !enabled);
      wx.showToast({ title: !enabled ? '已启用' : '已停用', icon: 'success' });
      this.load();
    },

    startEditBoardGroup(e: WechatMiniprogram.TouchEvent) {
      const item = e.currentTarget.dataset.group as AdminBoardGroupVo;
      this.setData({
        editingGroupId: item.id,
        editingGroupName: item.name,
        editingGroupIntro: item.intro ?? '',
        editingGroupSort: String(item.sortOrder),
      });
    },

    onEditBoardGroupInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'editingGroupName' | 'editingGroupIntro' | 'editingGroupSort';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },

    async saveBoardGroup() {
      if (!this.data.editingGroupId || !this.data.editingGroupName.trim()) return;
      await updateBoardGroupAdmin(this.data.editingGroupId, {
        name: this.data.editingGroupName.trim(),
        intro: this.data.editingGroupIntro.trim() || null,
        sortOrder: Number(this.data.editingGroupSort) || 0,
      });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.cancelEditBoardGroup();
      this.load();
    },

    cancelEditBoardGroup() {
      this.setData({ editingGroupId: '', editingGroupName: '', editingGroupIntro: '', editingGroupSort: '' });
    },

    /** 新建版块：切换目标分区（联动父版块 picker） */
    onBdGroupChange(e: WechatMiniprogram.PickerChange) {
      const bdGroupIndex = Number(e.detail.value) || 0;
      const bdGroupId = this.data.boardGroups[bdGroupIndex]?.id ?? '';
      this.setData({ bdGroupIndex, bdGroupId });
      this.refreshBoardParentOptions();
    },

    onBdParentChange(e: WechatMiniprogram.PickerChange) {
      this.setData({ bdParentIndex: Number(e.detail.value) || 0 });
    },

    async createBoard() {
      if (!this.data.bdName.trim()) {
        wx.showToast({ title: '请填版块名', icon: 'none' });
        return;
      }
      if (!this.data.bdGroupId) {
        wx.showToast({ title: '请先创建分区', icon: 'none' });
        return;
      }
      const parentOption = this.data.bdParentOptions[this.data.bdParentIndex];
      await createBoardAdmin({
        groupId: this.data.bdGroupId,
        parentId: parentOption && parentOption.id ? parentOption.id : null,
        name: this.data.bdName.trim(),
        intro: this.data.bdIntro.trim() || null,
        logo: this.data.bdLogo.trim() || null,
        sortOrder: Number(this.data.bdSortOrder) || 0,
      });
      wx.showToast({ title: '已创建', icon: 'success' });
      this.setData({ bdName: '', bdIntro: '', bdSortOrder: '', bdLogo: '', bdParentIndex: 0 });
      this.refreshBoardParentOptions();
      this.load();
    },

    async toggleBoard(e: WechatMiniprogram.TouchEvent) {
      const { id, enabled } = e.currentTarget.dataset as { id: string; enabled: boolean };
      await toggleBoardAdmin(id, !enabled);
      wx.showToast({ title: !enabled ? '已启用' : '已停用', icon: 'success' });
      this.load();
    },

    startEditBoard(e: WechatMiniprogram.TouchEvent) {
      const { board, groupid } = e.currentTarget.dataset as { board: AdminBoardNodeVo; groupid: string };
      if (!board) return;
      // 父版块可选项：同分区顶级版块（排除自己；有子版块的版块后端会拒绝挂父，前端先提示）
      const group = this.data.boardGroups.find((g) => g.id === groupid);
      const tops = (group?.boards ?? []).filter((b) => !b.parentId && b.id !== board.id);
      const options = [{ id: '', name: '分区直属（无父版块）' }, ...tops.map((b) => ({ id: b.id, name: b.name }))];
      const currentIndex = board.parentId
        ? options.findIndex((o) => o.id === board.parentId)
        : 0;
      this.setData({
        editingBoardId: board.id,
        editingBoardName: board.name,
        editingBoardIntro: board.intro ?? '',
        editingBoardLogo: board.logo ?? '',
        editingBoardSort: String(board.sortOrder),
        editingBoardParentOptions: options,
        editingBoardParentIndex: Math.max(0, currentIndex),
        editingBoardParentId: board.parentId ?? '',
      });
    },

    onEditBoardInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'editingBoardName' | 'editingBoardIntro' | 'editingBoardLogo' | 'editingBoardSort';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },

    // P21-04 版块 logo 上传（复用圈子 logo 的 community 上传约定；也可直接输入 URL）
    chooseBoardLogo() {
      if (this.data.editingBoardUploading) return;
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        success: (res) => {
          const file = res.tempFiles[0];
          if (!file) return;
          this.setData({ editingBoardUploading: true });
          uploadImage(file.tempFilePath, 'community')
            .then((url) => this.setData({ editingBoardLogo: url }))
            .finally(() => this.setData({ editingBoardUploading: false }));
        },
      });
    },

    onEditBoardParentChange(e: WechatMiniprogram.PickerChange) {
      const editingBoardParentIndex = Number(e.detail.value) || 0;
      const option = this.data.editingBoardParentOptions[editingBoardParentIndex];
      this.setData({ editingBoardParentIndex, editingBoardParentId: option?.id ?? '' });
    },

    async saveBoard() {
      if (!this.data.editingBoardId || !this.data.editingBoardName.trim()) return;
      await updateBoardAdmin(this.data.editingBoardId, {
        name: this.data.editingBoardName.trim(),
        intro: this.data.editingBoardIntro.trim() || null,
        logo: this.data.editingBoardLogo.trim() || null,
        sortOrder: Number(this.data.editingBoardSort) || 0,
        parentId: this.data.editingBoardParentId || null,
      });
      wx.showToast({ title: '已保存', icon: 'success' });
      this.cancelEditBoard();
      this.load();
    },

    cancelEditBoard() {
      this.setData({
        editingBoardId: '',
        editingBoardName: '',
        editingBoardIntro: '',
        editingBoardLogo: '',
        editingBoardSort: '',
        editingBoardParentOptions: [],
        editingBoardParentIndex: 0,
        editingBoardParentId: '',
      });
    },

    // ===== 圈子（Community）管理 =====
    onCommunitySearch(e: WechatMiniprogram.Input) {
      this.setData({ cmKeyword: e.detail.value });
    },
    async searchCommunities() {
      this.load();
    },
    switchCmStatus(e: WechatMiniprogram.TouchEvent) {
      const s = e.currentTarget.dataset.s as '' | 'PENDING' | 'ACTIVE' | 'DISABLED';
      this.setData({ cmStatus: s });
      this.load();
    },
    async toggleCommunity(e: WechatMiniprogram.TouchEvent) {
      const { id, disabled } = e.currentTarget.dataset as { id: string; disabled: boolean };
      if (disabled) await enableCommunityAdmin(id);
      else await disableCommunityAdmin(id);
      wx.showToast({ title: disabled ? '已启用' : '已禁用', icon: 'success' });
      this.load();
    },
    async deleteCommunity(e: WechatMiniprogram.TouchEvent) {
      const { id, name } = e.currentTarget.dataset as { id: string; name: string };
      const confirmed = await new Promise<boolean>((resolve) => {
        wx.showModal({
          title: '删除圈子',
          content: `确认删除已禁用圈子“${name}”吗？删除后不再展示。`,
          confirmText: '删除',
          confirmColor: '#e34d59',
          success: (res) => resolve(res.confirm),
          fail: () => resolve(false),
        });
      });
      if (!confirmed) return;
      await deleteCommunityAdmin(id);
      if (this.data.editingCommunityId === id) this.setData({ editingCommunityId: '' });
      wx.showToast({ title: '已删除', icon: 'success' });
      this.load();
    },
    startEditCommunity(e: WechatMiniprogram.TouchEvent) {
      const item = e.currentTarget.dataset.community as AdminCommunityVo;
      this.setData({
        editingCommunityId: item.id,
        editingCommunityName: item.name,
        editingCommunityDescription: item.description ?? '',
        editingCommunityLogo: item.logo ?? '',
        editingCommunityBackground: item.backgroundImage ?? '',
      });
    },
    onCommunityEditInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as 'editingCommunityName' | 'editingCommunityDescription';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    chooseCommunityImage(e: WechatMiniprogram.TouchEvent) {
      if (this.data.editingCommunityUploading) return;
      const field = e.currentTarget.dataset.field as 'editingCommunityLogo' | 'editingCommunityBackground';
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        success: (res) => {
          const file = res.tempFiles[0];
          if (!file) return;
          this.setData({ editingCommunityUploading: true });
          uploadImage(file.tempFilePath, 'community')
            .then((url) => this.setData({ [field]: url } as Record<string, string>))
            .finally(() => this.setData({ editingCommunityUploading: false }));
        },
      });
    },
    async saveCommunityProfile() {
      if (!this.data.editingCommunityId || !this.data.editingCommunityName.trim()) return;
      await updateCommunityAdmin(this.data.editingCommunityId, {
        name: this.data.editingCommunityName.trim(),
        description: this.data.editingCommunityDescription.trim(),
        logo: this.data.editingCommunityLogo,
        backgroundImage: this.data.editingCommunityBackground,
      });
      wx.showToast({ title: '圈子资料已保存', icon: 'success' });
      this.cancelEditCommunity();
      void this.load();
    },
    cancelEditCommunity() {
      this.setData({
        editingCommunityId: '',
        editingCommunityName: '',
        editingCommunityDescription: '',
        editingCommunityLogo: '',
        editingCommunityBackground: '',
      });
    },
    // P2-26 待审圈子：通过
    async approveCommunity(e: WechatMiniprogram.TouchEvent) {
      const { id, name } = e.currentTarget.dataset as { id: string; name: string };
      wx.showModal({
        title: '通过审核',
        content: `确定通过「${name}」的审核？`,
        success: async (r) => {
          if (!r.confirm) return;
          await approveCommunityAdmin(id);
          wx.showToast({ title: '已通过', icon: 'success' });
          this.load();
        },
      });
    },
    // P2-26 待审圈子：拒绝（弹原因输入框）
    rejectCommunity(e: WechatMiniprogram.TouchEvent) {
      const { id, name } = e.currentTarget.dataset as { id: string; name: string };
      // 小程序 showModal 不支持 textarea，改用多行 confirm + 提示用户跳转
      wx.showModal({
        title: `拒绝「${name}」`,
        content: '确定拒绝此圈子的审核？',
        editable: true,
        placeholderText: '拒绝理由（1-200 字，必填）',
        success: async (r) => {
          if (!r.confirm) return;
          const reason = (r.content || '').trim();
          if (reason.length < 1 || reason.length > 200) {
            wx.showToast({ title: '拒绝理由 1-200 字', icon: 'none' });
            return;
          }
          await rejectCommunityAdmin(id, reason);
          wx.showToast({ title: '已拒绝', icon: 'success' });
          this.load();
        },
      });
    },
    // 全局设置 - 兼职板块开关（与匿名内容开关同模式：写 KV 并同步小程序全局状态）
    async toggleJobModule(e: WechatMiniprogram.SwitchChange) {
      if (
        this.data.loading
        || !this.data.appSettingsLoaded
        || this.data.togglingAnonymousContent
        || this.data.togglingNeedReview
        || this.data.togglingMerchantReview
        || this.data.togglingJobModule
        || this.data.togglingSocialModule
        || this.data.togglingTutorSync
        || this.data.savingTutorSync || this.data.savingMpReleaseNotes
      ) return;
      const previous = this.data.jobModuleEnabled;
      const next = e.detail.value;
      this.setData({ jobModuleEnabled: next, togglingJobModule: true });
      try {
        await updateAppSetting('job.enabled', next);
        getApp<AppInstance>().setJobModuleVisibility(next);
        wx.showToast({ title: next ? '兼职板块已开启' : '兼职板块已关闭', icon: 'success' });
      } catch {
        this.setData({ jobModuleEnabled: previous });
      } finally {
        this.setData({ togglingJobModule: false });
      }
    },
    // 全局设置 - 交友模块开关（默认关闭；写 KV 并同步小程序全局状态，表白墙不受影响）
    async toggleSocialModule(e: WechatMiniprogram.SwitchChange) {
      if (
        this.data.loading
        || !this.data.appSettingsLoaded
        || this.data.togglingAnonymousContent
        || this.data.togglingNeedReview
        || this.data.togglingMerchantReview
        || this.data.togglingJobModule
        || this.data.togglingSocialModule
        || this.data.togglingTutorSync
        || this.data.savingTutorSync || this.data.savingMpReleaseNotes
        || this.data.togglingFestivalTheme || this.data.savingFestivalForced
        || this.data.savingModerationWords || this.data.savingTrendPinned
      ) return;
      const previous = this.data.socialModuleEnabled;
      const next = e.detail.value;
      this.setData({ socialModuleEnabled: next, togglingSocialModule: true });
      try {
        await updateAppSetting('social.enabled', next);
        getApp<AppInstance>().setSocialModuleVisibility(next);
        wx.showToast({ title: next ? '交友模块已开启' : '交友模块已关闭', icon: 'success' });
      } catch {
        this.setData({ socialModuleEnabled: previous });
      } finally {
        this.setData({ togglingSocialModule: false });
      }
    },
    async toggleAnonymousContent(e: WechatMiniprogram.SwitchChange) {
      if (
        this.data.loading
        || !this.data.appSettingsLoaded
        || this.data.togglingAnonymousContent
        || this.data.togglingNeedReview
        || this.data.togglingMerchantReview
        || this.data.togglingJobModule
        || this.data.togglingSocialModule
        || this.data.togglingTutorSync
        || this.data.savingTutorSync || this.data.savingMpReleaseNotes
      ) return;
      const previous = this.data.anonymousContentEnabled;
      const next = e.detail.value;
      this.setData({ anonymousContentEnabled: next, togglingAnonymousContent: true });
      try {
        await updateAppSetting('content.anonymous_enabled', next);
        getApp<AppInstance>().setAnonymousContentVisibility(next);
        wx.showToast({ title: next ? '匿名内容已展示' : '匿名内容已隐藏', icon: 'success' });
      } catch {
        this.setData({ anonymousContentEnabled: previous });
      } finally {
        this.setData({ togglingAnonymousContent: false });
      }
    },
    // P2-26 全局设置 - 建圈审核开关
    async toggleNeedReview(e: WechatMiniprogram.SwitchChange) {
      const next = e.detail.value;
      if (
        this.data.loading ||
        !this.data.appSettingsLoaded ||
        this.data.togglingAnonymousContent ||
        this.data.togglingNeedReview ||
        this.data.togglingMerchantReview ||
        this.data.togglingJobModule ||
        this.data.togglingSocialModule ||
        this.data.togglingTutorSync ||
        this.data.savingTutorSync ||
        this.data.savingMpReleaseNotes
      )
        return;
      this.setData({ togglingNeedReview: true });
      try {
        await updateAppSetting('community.need_review', next);
        wx.showToast({ title: next ? '已开启审核' : '已关闭审核', icon: 'success' });
        this.load();
      } catch {
        /* toast */
      } finally {
        this.setData({ togglingNeedReview: false });
      }
    },
    // 全局设置 - 商家入驻审核开关
    async toggleMerchantReview(e: WechatMiniprogram.SwitchChange) {
      const next = e.detail.value;
      if (
        this.data.loading ||
        !this.data.appSettingsLoaded ||
        this.data.togglingAnonymousContent ||
        this.data.togglingNeedReview ||
        this.data.togglingMerchantReview ||
        this.data.togglingJobModule ||
        this.data.togglingSocialModule ||
        this.data.togglingTutorSync ||
        this.data.savingTutorSync ||
        this.data.savingMpReleaseNotes
      ) return;
      const previous = this.data.merchantReviewEnabled;
      this.setData({ merchantReviewEnabled: next, togglingMerchantReview: true });
      try {
        await updateAppSetting('merchant.need_review', next);
        wx.showToast({ title: next ? '商家注册需审核' : '商家注册自动通过', icon: 'success' });
      } catch {
        this.setData({ merchantReviewEnabled: previous });
      } finally {
        this.setData({ togglingMerchantReview: false });
      }
    },
    onTutorSyncBatchSizeInput(e: WechatMiniprogram.Input) {
      this.setData({ tutorSyncBatchSize: e.detail.value });
    },
    async toggleTutorSync(e: WechatMiniprogram.SwitchChange) {
      if (
        this.data.loading ||
        !this.data.appSettingsLoaded ||
        this.data.togglingAnonymousContent ||
        this.data.togglingNeedReview ||
        this.data.togglingMerchantReview ||
        this.data.togglingJobModule ||
        this.data.togglingSocialModule ||
        this.data.togglingTutorSync ||
        this.data.savingTutorSync ||
        this.data.savingMpReleaseNotes
      )
        return;
      const previous = this.data.tutorSyncEnabled;
      const next = e.detail.value;
      this.setData({ tutorSyncEnabled: next, togglingTutorSync: true });
      try {
        await updateAppSetting('tutor_sync.enabled', next);
        wx.showToast({ title: next ? '自动同步已开启' : '自动同步已关闭', icon: 'success' });
      } catch {
        this.setData({ tutorSyncEnabled: previous });
      } finally {
        this.setData({ togglingTutorSync: false });
      }
    },
    async saveTutorSyncSettings() {
      if (
        this.data.loading ||
        !this.data.appSettingsLoaded ||
        this.data.togglingAnonymousContent ||
        this.data.togglingNeedReview ||
        this.data.togglingMerchantReview ||
        this.data.togglingJobModule ||
        this.data.togglingSocialModule ||
        this.data.togglingTutorSync ||
        this.data.savingTutorSync ||
        this.data.savingMpReleaseNotes
      )
        return;
      const batchSize = Number(this.data.tutorSyncBatchSize);
      if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 200) {
        wx.showToast({ title: '请输入 1-200 的整数', icon: 'none' });
        return;
      }
      const previousBatchSize = this.data.tutorSyncConfirmedBatchSize;
      this.setData({ savingTutorSync: true });
      try {
        await updateAppSetting('tutor_sync.max_demands', batchSize);
        wx.showToast({ title: '批次大小已保存', icon: 'success' });
        this.setData({
          tutorSyncBatchSize: String(batchSize),
          tutorSyncConfirmedBatchSize: String(batchSize),
        });
      } catch {
        this.setData({ tutorSyncBatchSize: previousBatchSize });
      } finally {
        this.setData({ savingTutorSync: false });
      }
    },
    // P2-79 版本更新说明：发版前填写本次更新内容，用户端「发现新版本」弹窗展示；留空保存=清空，弹窗回退通用文案
    onMpReleaseNotesInput(e: WechatMiniprogram.Input) {
      this.setData({ mpReleaseNotes: e.detail.value });
    },
    async saveMpReleaseNotes() {
      if (
        this.data.loading ||
        !this.data.appSettingsLoaded ||
        this.data.togglingAnonymousContent ||
        this.data.togglingNeedReview ||
        this.data.togglingMerchantReview ||
        this.data.togglingJobModule ||
        this.data.togglingSocialModule ||
        this.data.togglingTutorSync ||
        this.data.savingTutorSync ||
        this.data.savingMpReleaseNotes
      )
        return;
      const notes = this.data.mpReleaseNotes.trim();
      if (notes.length > 300) {
        wx.showToast({ title: '更新说明最多 300 字', icon: 'none' });
        return;
      }
      const previous = this.data.mpReleaseNotesConfirmed;
      this.setData({ savingMpReleaseNotes: true });
      try {
        await updateAppSetting('mp.release_notes', notes);
        wx.showToast({ title: notes ? '更新说明已保存' : '更新说明已清空', icon: 'success' });
        this.setData({
          mpReleaseNotes: notes,
          mpReleaseNotesConfirmed: notes,
        });
      } catch {
        this.setData({ mpReleaseNotes: previous });
      } finally {
        this.setData({ savingMpReleaseNotes: false });
      }
    },
    // ===== P21-05 内容安全词库（系统设置 → 内容安全词库）=====
    onBlockedWordsInput(e: WechatMiniprogram.Input) {
      this.setData({ blockedWords: e.detail.value });
    },
    onAllowedWordsInput(e: WechatMiniprogram.Input) {
      this.setData({ allowedWords: e.detail.value });
    },
    isModerationWordsBusy() {
      return Boolean(
        this.data.loading
        || !this.data.appSettingsLoaded
        || this.data.togglingAnonymousContent
        || this.data.togglingNeedReview
        || this.data.togglingMerchantReview
        || this.data.togglingJobModule
        || this.data.togglingSocialModule
        || this.data.togglingTutorSync
        || this.data.savingTutorSync
        || this.data.savingMpReleaseNotes
        || this.data.togglingFestivalTheme
        || this.data.savingFestivalForced
        || this.data.savingModerationWords,
      );
    },
    async saveModerationWords() {
      if (this.isModerationWordsBusy()) return;
      const blockedParsed = parseModerationWordInput(this.data.blockedWords, '屏蔽词');
      if (blockedParsed.error) {
        wx.showToast({ title: blockedParsed.error, icon: 'none' });
        return;
      }
      const allowedParsed = parseModerationWordInput(this.data.allowedWords, '白名单词');
      if (allowedParsed.error) {
        wx.showToast({ title: allowedParsed.error, icon: 'none' });
        return;
      }
      const blockedValue = blockedParsed.words.join('\n');
      const allowedValue = allowedParsed.words.join('\n');
      const previousBlocked = this.data.blockedWordsConfirmed;
      const previousAllowed = this.data.allowedWordsConfirmed;
      let failed = false;
      this.setData({ savingModerationWords: true });
      try {
        try {
          await updateAppSetting('moderation.blocked_words', blockedValue);
          this.setData({ blockedWords: blockedValue, blockedWordsConfirmed: blockedValue });
        } catch {
          failed = true;
          this.setData({ blockedWords: previousBlocked });
        }
        try {
          await updateAppSetting('moderation.allowed_words', allowedValue);
          this.setData({ allowedWords: allowedValue, allowedWordsConfirmed: allowedValue });
        } catch {
          failed = true;
          this.setData({ allowedWords: previousAllowed });
        }
        wx.showToast({
          title: failed ? '词库保存失败，请重试' : '词库已保存',
          icon: failed ? 'none' : 'success',
        });
      } finally {
        this.setData({ savingModerationWords: false });
      }
    },
    // ===== 节日主题（系统设置 → 节日主题）=====
    // 与其他设置项共用互斥守卫，避免加载/保存竞态覆盖乐观更新
    isFestivalSettingBusy() {
      return Boolean(
        this.data.loading
        || !this.data.appSettingsLoaded
        || this.data.togglingAnonymousContent
        || this.data.togglingNeedReview
        || this.data.togglingMerchantReview
        || this.data.togglingJobModule
        || this.data.togglingSocialModule
        || this.data.togglingTutorSync
        || this.data.savingTutorSync
        || this.data.savingMpReleaseNotes
        || this.data.togglingFestivalTheme
        || this.data.savingFestivalForced,
      );
    },
    // 开关「自动应用节日主题」：乐观更新 + 失败回滚，保存后同步小程序本地配置
    async toggleFestivalTheme(e: WechatMiniprogram.SwitchChange) {
      if (this.isFestivalSettingBusy()) return;
      const previous = this.data.festivalThemeEnabled;
      const next = e.detail.value;
      this.setData({ festivalThemeEnabled: next, togglingFestivalTheme: true });
      try {
        await updateAppSetting('theme.festival_enabled', next);
        getApp<AppInstance>().setFestivalThemeConfig({
          festivalThemeEnabled: next,
          forcedFestivalKey: this.data.festivalForcedKey,
        });
        wx.showToast({ title: next ? '节日主题已开启' : '节日主题已关闭', icon: 'success' });
      } catch {
        this.setData({ festivalThemeEnabled: previous });
      } finally {
        this.setData({ togglingFestivalTheme: false });
      }
    },
    // 强制指定节日：picker 变更先弹确认（说明强制不会节后自动恢复）；取消回滚 picker 显示
    onFestivalForcedChange(e: WechatMiniprogram.PickerChange) {
      if (this.isFestivalSettingBusy()) {
        this.setData({
          festivalForcedIndex: this.data.festivalForcedIndex,
          festivalForcedLabel: this.data.festivalForcedLabel,
        });
        return;
      }
      const index = Number(e.detail.value);
      if (!Number.isInteger(index) || index < 0 || index >= FESTIVAL_FORCED_OPTIONS.length) return;
      const next = FESTIVAL_FORCED_OPTIONS[index];
      if (!next) return;
      if (next.key === this.data.festivalForcedKey) {
        this.setData({
          festivalForcedIndex: this.data.festivalForcedIndex,
          festivalForcedLabel: this.data.festivalForcedLabel,
        });
        return;
      }
      const previousKey = this.data.festivalForcedKey;
      const previousIndex = this.data.festivalForcedIndex;
      const previousLabel = this.data.festivalForcedLabel;
      this.setData({ festivalForcedIndex: index, festivalForcedLabel: next.name });
      wx.showModal({
        title: next.key ? '强制指定节日主题' : '跟随日期自动',
        content: next.key
          ? `将强制所有用户端应用「${next.name}」主题，不会在节后自动恢复，需手动改回「跟随日期自动」。确定切换？`
          : '将改为跟随日期自动应用节日主题，确定切换？',
        confirmText: '确定',
        cancelText: '取消',
        success: (res) => {
          if (!res.confirm) {
            this.setData({
              festivalForcedIndex: previousIndex,
              festivalForcedLabel: previousLabel,
            });
            return;
          }
          void this.saveFestivalForced(next.key, next.name, previousKey, previousIndex, previousLabel);
        },
      });
    },
    async saveFestivalForced(
      nextKey: string,
      nextName: string,
      previousKey: string,
      previousIndex: number,
      previousLabel: string,
    ) {
      if (this.isFestivalSettingBusy()) {
        this.setData({
          festivalForcedKey: previousKey,
          festivalForcedIndex: previousIndex,
          festivalForcedLabel: previousLabel,
        });
        return;
      }
      this.setData({ festivalForcedKey: nextKey, savingFestivalForced: true });
      try {
        await updateAppSetting('theme.festival_forced_key', nextKey);
        getApp<AppInstance>().setFestivalThemeConfig({
          festivalThemeEnabled: this.data.festivalThemeEnabled,
          forcedFestivalKey: nextKey,
        });
        wx.showToast({ title: nextKey ? `已强制指定${nextName}` : '已跟随日期自动', icon: 'success' });
      } catch {
        this.setData({
          festivalForcedKey: previousKey,
          festivalForcedIndex: previousIndex,
          festivalForcedLabel: previousLabel,
        });
      } finally {
        this.setData({ savingFestivalForced: false });
      }
    },
    // ===== P25 趋势榜单运营置顶（系统设置 → hot.trend_pinned）=====
    onTrendPinnedInput(e: WechatMiniprogram.Input) {
      const field = e.currentTarget.dataset.field as
        | 'trendPinnedTopics'
        | 'trendPinnedActivities'
        | 'trendPinnedCommunities';
      this.setData({ [field]: e.detail.value } as Record<string, string>);
    },
    async saveTrendPinned() {
      if (this.data.loading || !this.data.appSettingsLoaded || this.data.savingTrendPinned) return;
      const topicsParsed = parseTrendPinnedIds(this.data.trendPinnedTopics, '话题');
      if (topicsParsed.error) {
        wx.showToast({ title: topicsParsed.error, icon: 'none' });
        return;
      }
      const activitiesParsed = parseTrendPinnedIds(this.data.trendPinnedActivities, '活动');
      if (activitiesParsed.error) {
        wx.showToast({ title: activitiesParsed.error, icon: 'none' });
        return;
      }
      const communitiesParsed = parseTrendPinnedIds(this.data.trendPinnedCommunities, '圈子');
      if (communitiesParsed.error) {
        wx.showToast({ title: communitiesParsed.error, icon: 'none' });
        return;
      }
      const previous = this.data.trendPinnedConfirmed;
      this.setData({ savingTrendPinned: true });
      try {
        await updateAppSetting('hot.trend_pinned', {
          topics: topicsParsed.ids,
          activities: activitiesParsed.ids,
          communities: communitiesParsed.ids,
        });
        const nextConfirmed = {
          topics: topicsParsed.ids.join('\n'),
          activities: activitiesParsed.ids.join('\n'),
          communities: communitiesParsed.ids.join('\n'),
        };
        wx.showToast({ title: '趋势置顶已保存', icon: 'success' });
        this.setData({
          trendPinnedTopics: nextConfirmed.topics,
          trendPinnedActivities: nextConfirmed.activities,
          trendPinnedCommunities: nextConfirmed.communities,
          trendPinnedConfirmed: nextConfirmed,
        });
      } catch {
        this.setData({
          trendPinnedTopics: previous.topics,
          trendPinnedActivities: previous.activities,
          trendPinnedCommunities: previous.communities,
        });
      } finally {
        this.setData({ savingTrendPinned: false });
      }
    },
  },
});
