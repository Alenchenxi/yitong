import {
  loginWithRole as loginWithRoleUtil,
  switchRole as switchRoleUtil,
  restoreAuth,
  clearAuth,
  clearManualLogout,
  isManualLogout,
  markManualLogout,
  type UserInfo,
} from './utils/auth';
import { getAnonymousToken } from './services/treehole';
import {
  fetchAnonymousContentVisibility,
  persistAnonymousContentVisibility,
  readAnonymousContentVisibilityCache,
  fetchJobModuleVisibility,
  persistJobModuleVisibility,
  readJobModuleVisibilityCache,
  fetchSocialModuleVisibility,
  persistSocialModuleVisibility,
  readSocialModuleVisibilityCache,
  fetchMpReleaseNotes,
  persistMpReleaseNotes,
  fetchFestivalThemeConfig,
  persistFestivalThemeConfig,
  readFestivalThemeConfigCache,
  type FestivalThemeConfig,
} from './services/app-config';
import { getAdminAccess, type AdminAccessVo } from './services/admin';
import { onSubscriptionWord, onRealtimePush, type RealtimePushPayload } from './services/im';
import { refreshUpdateModalLogs, setupUpdateManager } from './utils/update';
import { isSinglePageMode } from './utils/single-page';
import {
  advanceDailyRandomIfNeeded,
  applyThemeChrome,
  buildThemeState,
  getThemeIndex,
  getThemeOption,
  isVipUser,
  readThemePrefs,
  resolveFestivalSignature,
  resolveSystemTheme,
  startRandomTheme,
  writeThemePrefs,
  type ThemeMode,
  type ThemeSettingType,
  type ThemeState,
} from './stores/theme';

// 按小程序运行环境自动选 apiBase：develop=开发者工具(连本机 dev)，trial/release=体验/正式版(连生产)
// FORCE_PRODUCTION 开关：true=开发者工具(develop)也强制连生产 yitongjiajiao.cn（本地不跑 server 调试真数据用）；
//   false=自动切换（develop→localhost:3000，trial/release→生产）。上线联调完记得翻回 false。
const FORCE_PRODUCTION = false;
const __envVersion = wx.getAccountInfoSync().miniProgram.envVersion;
const PROD_API_BASE = 'https://yitongjiajiao.cn/api/v1';
const apiBase = FORCE_PRODUCTION
  ? PROD_API_BASE
  : __envVersion === 'develop'
    ? 'http://localhost:3000/api/v1'
    : PROD_API_BASE;
const cachedAnonymousContentEnabled = readAnonymousContentVisibilityCache();
const cachedJobModuleEnabled = readJobModuleVisibilityCache();
const cachedSocialModuleEnabled = readSocialModuleVisibilityCache();
const ANONYMOUS_CONTENT_RETRY_DELAYS_MS = [250, 750] as const;
const ADMIN_ACCESS_STORAGE_KEY = 'yitong_admin_access';
const cachedAdminAccess = wx.getStorageSync(ADMIN_ACCESS_STORAGE_KEY) as AdminAccessVo | '';
const ROLE_SELECT_PATH = '/pages/role-select/index';
// 主题系统（duoduo 对齐）：9 纯色（每日随机）+ 个性/VIP + 亮/暗（手动/跟随微信），
// 状态与持久化见 stores/theme.ts；这里维护 globalData 缓存与订阅广播。
const DEFAULT_FESTIVAL_THEME_CONFIG: FestivalThemeConfig = {
  festivalThemeEnabled: true,
  forcedFestivalKey: '',
};

function normalizeLocalFestivalConfig(config: unknown): FestivalThemeConfig {
  if (!config || typeof config !== 'object') return { ...DEFAULT_FESTIVAL_THEME_CONFIG };
  const record = config as { festivalThemeEnabled?: unknown; forcedFestivalKey?: unknown };
  return {
    festivalThemeEnabled: record.festivalThemeEnabled !== false,
    forcedFestivalKey: typeof record.forcedFestivalKey === 'string' ? record.forcedFestivalKey.trim() : '',
  };
}

function readFestivalConfigCacheSafe(): FestivalThemeConfig {
  try {
    return normalizeLocalFestivalConfig(readFestivalThemeConfigCache());
  } catch {
    return { ...DEFAULT_FESTIVAL_THEME_CONFIG };
  }
}

function festivalResolutionSignature(config: FestivalThemeConfig): string {
  try {
    return resolveFestivalSignature(config, new Date());
  } catch {
    return `raw:${config.festivalThemeEnabled ? '1' : '0'}:${config.forcedFestivalKey}`;
  }
}

const cachedFestivalThemeConfig = readFestivalConfigCacheSafe();
const initialThemeState = buildThemeState(
  readThemePrefs(),
  resolveSystemTheme(),
  null,
  new Date(),
  cachedFestivalThemeConfig,
);
// 关键词订阅命中弹窗：已读游标 + 已弹 postId 去重（本地 Storage，避免重复弹窗/多订阅词命中同一帖弹多次）
const SUBSCRIBE_LAST_READ_KEY = 'subscribe_last_read_sns_id';
const SUBSCRIBE_NOTIFIED_KEY = 'subscribe_notified_post_ids';
// P24-02 实时推送全局提示去重窗口（同帧短时重复只提示一次，避免多端/重推骚扰）
const REALTIME_PUSH_DEDUP_WINDOW_MS = 8000;
const recentRealtimePush = new Map<string, number>();

function currentTopPage(): { route: string; id: string } {
  try {
    const pages = getCurrentPages();
    const page = pages[pages.length - 1] as unknown as
      | { route?: string; options?: Record<string, string> }
      | undefined;
    return { route: page?.route ?? '', id: page?.options?.id ?? '' };
  } catch {
    return { route: '', id: '' };
  }
}

function realtimePushDedupKey(p: RealtimePushPayload): string {
  if (p.notificationId) return `${p.type}:${p.notificationId}`;
  if (p.messageId) return `${p.type}:${p.messageId}`;
  if (p.postId) return `${p.type}:${p.postId}`;
  if (p.activityId) return `${p.type}:${p.activityId}:${p.kind}`;
  if (p.targetId || p.extraId) return `${p.type}:${p.targetId}:${p.extraId}`;
  return '';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchAnonymousContentVisibilityWithRetry(): Promise<boolean> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchAnonymousContentVisibility();
    } catch (error) {
      const retryDelay = ANONYMOUS_CONTENT_RETRY_DELAYS_MS[attempt];
      if (retryDelay === undefined) throw error;
      await delay(retryDelay);
    }
  }
}

async function fetchJobModuleVisibilityWithRetry(): Promise<boolean> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchJobModuleVisibility();
    } catch (error) {
      const retryDelay = ANONYMOUS_CONTENT_RETRY_DELAYS_MS[attempt];
      if (retryDelay === undefined) throw error;
      await delay(retryDelay);
    }
  }
}

async function fetchSocialModuleVisibilityWithRetry(): Promise<boolean> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchSocialModuleVisibility();
    } catch (error) {
      const retryDelay = ANONYMOUS_CONTENT_RETRY_DELAYS_MS[attempt];
      if (retryDelay === undefined) throw error;
      await delay(retryDelay);
    }
  }
}

App({
  globalData: {
    token: '',
    refreshToken: '',
    user: null as UserInfo | null,
    currentRole: '',
    apiBase,
    loginReady: false,
    anonymousContentEnabled: cachedAnonymousContentEnabled,
    jobModuleEnabled: cachedJobModuleEnabled,
    socialModuleEnabled: cachedSocialModuleEnabled,
    adminAccess: cachedAdminAccess || null,
    anonToken: '', // CR-001 树洞匿名 token
    anonId: '',    // CR-001 当前 anonId
    activeCommunityId: '', // 圈子：当前圈子 id（广场头卡/作用域；切换后更新）
    joinGate: false, // 圈子：加入页门闩（其它社区页仍读写）
    activityArrivalsShown: false, // 活动上新弹窗：冷启动门闩（内存态，冷启动自动复位）
    theme: initialThemeState.theme, // 解析后的亮/暗：'light' | 'dark'，Storage 持久化
    onDark: initialThemeState.onDark,
    themeColorName: initialThemeState.themeColorName, // 当前主题色 classPrefix（默认 yellow；节日期间为 festival-<palette>）
    themeColor: initialThemeState.themeColor, // 当前生效主题色（暗色模式取 darkColor；节日期间取节日浅/暗变体）
    themeColorText: initialThemeState.themeColorText,
    rootBackgroundColor: initialThemeState.rootBackgroundColor,
    settingThemeType: initialThemeState.settingThemeType, // 'manual' | 'system'
    settingThemeManualValue: initialThemeState.settingThemeManualValue,
    randomThemeFlag: initialThemeState.randomThemeFlag,
    festivalActive: initialThemeState.festivalActive, // 节日主题覆盖层是否生效
    festivalKey: initialThemeState.festivalKey,
    festivalName: initialThemeState.festivalName,
    festivalEndText: initialThemeState.festivalEndText,
    festivalForced: initialThemeState.festivalForced === true, // 强制指定节日（不自动到期）
    festivalThemeConfig: cachedFestivalThemeConfig, // 管理端下发的节日主题远程配置
    userThemeColorName: initialThemeState.userThemeColorName, // 用户原主题色（节日覆盖前，节后恢复）
    userThemeColorText: initialThemeState.userThemeColorText,
    pendingReferralCode: '', // 分享落地携带的邀请码，自动登录时使用（仅新用户首次注册生效）
  },

  onLaunch() {
    this.initThemeSystem();
    // P2-78 版本更新监听：新包下载完成后弹窗，确认即 applyUpdate 以新包重启（等效重新进入）
    setupUpdateManager();
    // 关键词订阅命中推送（WS subscription_word）→ 原版弹窗提醒；确认跳帖子详情
    onSubscriptionWord((payload) => {
      const notifiedRaw = wx.getStorageSync(SUBSCRIBE_NOTIFIED_KEY) as unknown;
      const notified: string[] = Array.isArray(notifiedRaw) ? (notifiedRaw as string[]) : [];
      const lastRead = (wx.getStorageSync(SUBSCRIBE_LAST_READ_KEY) as string | '') || '';
      if (notified.includes(payload.postId) || (lastRead && lastRead === payload.postId)) return;
      // 收到帧即先落库去重（同帖多帧/并发弹窗只弹一次，避免闭包旧数组竞态）
      wx.setStorageSync(SUBSCRIBE_NOTIFIED_KEY, [...notified, payload.postId].slice(-50));
      wx.showModal({
        title: '订阅通知',
        content: '你订阅的关键词有新帖了，点击查看！',
        confirmText: '查看',
        cancelText: '忽略',
        success: (res) => {
          wx.setStorageSync(SUBSCRIBE_LAST_READ_KEY, payload.postId);
          if (res.confirm) {
            wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(payload.postId)}` });
          }
        },
      });
    });
    // P24-02 实时推送（新帖/新闲置/评论/点赞/赞赏/攒局/攒局私聊/通用通知/活动通知）→ 全局提示
    onRealtimePush((payload) => this.handleRealtimePush(payload));
    // P14 朋友圈单页模式（scene 1154）：未登录只读上下文，跳过自动登录/落地广场（避免单页被路由走或误建登录态）
    if (isSinglePageMode()) {
      this.globalData.loginReady = true;
      return;
    }
    // 仅用户主动退出登录后才允许停留在角色选择页
    if (isManualLogout()) {
      wx.reLaunch({ url: ROLE_SELECT_PATH });
      return;
    }
    this.captureLaunchReferralCode();
    // 从 storage 恢复登录态；用户端不再按上次角色进商家/管理端，统一以 user 身份进广场
    if (restoreAuth(this)) {
      // 已登录态：清掉启动参数携带的邀请码，避免后续自动重登误用旧码
      this.globalData.pendingReferralCode = '';
      this.globalData.loginReady = true;
      void this.refreshOpenidIfMissing();
      void this.enterUserHomeAfterRestore();
      return;
    }
    // 无缓存 token（首次进入/被清态）→ 自动以 user 身份登录直进广场，失败带退避重试
    void this.ensureUserLogin();
  },

  onShow(options) {
    void this.refreshAnonymousContentVisibility();
    void this.refreshJobModuleVisibility();
    void this.refreshSocialModuleVisibility();
    void this.refreshMpReleaseNotes();
    void this.refreshFestivalThemeConfig();
    // 跨天回到小程序时推进「每日随机」主题
    this.refreshThemeState(true);
    if (this.globalData.currentRole === 'admin' && this.globalData.token) {
      void this.refreshAdminAccess();
    }
  },

  // P24-02 实时推送全局提示：新帖/新闲置/活动通知弹窗可跳详情；互动/攒局/通用通知轻 toast；
  // 同帧短时去重、当前已在目标详情页时不重复打扰；不改变任何现有聊天/订阅帧行为。
  handleRealtimePush(payload: RealtimePushPayload) {
    if (!payload?.type) return;
    const now = Date.now();
    for (const [key, at] of recentRealtimePush) {
      if (now - at > REALTIME_PUSH_DEDUP_WINDOW_MS) recentRealtimePush.delete(key);
    }
    const dedupKey = realtimePushDedupKey(payload);
    if (dedupKey) {
      const last = recentRealtimePush.get(dedupKey);
      if (last !== undefined && now - last < REALTIME_PUSH_DEDUP_WINDOW_MS) return;
      recentRealtimePush.set(dedupKey, now);
    }
    const top = currentTopPage();
    const title = (payload.title || '').trim();
    const content = (payload.content || '').trim();
    if (payload.type === 'new_post' || payload.type === 'new_trade') {
      if (!payload.postId) return;
      if (top.route === 'pages/post-detail/index' && top.id === payload.postId) return;
      wx.showModal({
        title: title || (payload.type === 'new_trade' ? '闲置上新' : '新帖提醒'),
        content: content || '你关注的人发布了新内容，点击查看',
        confirmText: '查看',
        cancelText: '忽略',
        success: (res) => {
          if (res.confirm) {
            wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(payload.postId)}` });
          }
        },
      });
      return;
    }
    if (payload.type === 'activity_notify') {
      if (!payload.activityId) return;
      if (top.route === 'pages/activity/detail/index' && top.id === payload.activityId) return;
      wx.showModal({
        title: title || '活动通知',
        content: content || '你关注的活动有更新',
        confirmText: '查看',
        cancelText: '忽略',
        success: (res) => {
          if (res.confirm) {
            wx.navigateTo({ url: `/pages/activity/detail/index?id=${encodeURIComponent(payload.activityId)}` });
          }
        },
      });
      return;
    }
    if (payload.type === 'party_chat') {
      // 正在该攒局局内聊天页：room-msg 已实时渲染，不再重复提示
      if (top.route === 'pages/party/detail/index' && top.id === payload.partyId) return;
    }
    const toastTitle = title || content || '你有新消息';
    wx.showToast({
      title: toastTitle.length > 20 ? `${toastTitle.slice(0, 20)}…` : toastTitle,
      icon: 'none',
      duration: 2500,
    });
  },

  // P2-79 拉取版本更新说明并落 storage（utils/update 弹窗读缓存拼接）；
  // 尽力而为：失败静默，弹窗回退通用文案
  async refreshMpReleaseNotes(): Promise<void> {
    try {
      const notes = await fetchMpReleaseNotes();
      persistMpReleaseNotes(notes);
      // P2-82 弹窗可能在拉取完成前已弹出（onUpdateReady 早于本拉取、缓存空回退通用文案）：
      // 仍显示中则原位刷新更新项，已「稍后」关闭则忽略
      refreshUpdateModalLogs(notes);
    } catch {
      // 网络失败保留上次缓存
    }
  },

  // 启动参数里的分享邀请码（新用户自动以 user 登录时携带）
  captureLaunchReferralCode() {
    try {
      const options = wx.getLaunchOptionsSync?.();
      const query = options?.query as Record<string, string | undefined> | undefined;
      let referralCode = query?.referralCode;
      // P24-04 邀请海报小程序码：scene=r=<code>（可能 URL 编码）
      if (!referralCode && typeof query?.scene === 'string' && query.scene) {
        let decoded = query.scene;
        try { decoded = decodeURIComponent(query.scene); } catch { /* 保留原始 */ }
        for (const part of decoded.split('&')) {
          const idx = part.indexOf('=');
          if (idx > 0 && part.slice(0, idx) === 'r') referralCode = part.slice(idx + 1);
        }
      }
      if (typeof referralCode === 'string' && referralCode) {
        this.globalData.pendingReferralCode = referralCode;
      }
    } catch {
      // 拿不到启动参数不影响登录
    }
  },

  // P14：旧缓存登录态可能不含 openid（分享 shareFrom=openid 需要），静默补拉 /auth/me 回填并落 storage
  async refreshOpenidIfMissing(): Promise<void> {
    if (!this.globalData.token || this.globalData.user?.openid) return;
    try {
      const body = await new Promise<{ code?: number; data?: { openid?: string } }>((resolve) => {
        wx.request({
          url: `${this.globalData.apiBase}/auth/me`,
          method: 'GET',
          header: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.globalData.token}`,
          },
          success: (res) => resolve((res.data ?? {}) as { code?: number; data?: { openid?: string } }),
          fail: () => resolve({ code: -1 }),
        });
      });
      const openid = body.code === 0 ? body.data?.openid : '';
      if (!openid || !this.globalData.user) return;
      this.globalData.user.openid = openid;
      const cached = wx.getStorageSync('yitong_auth') as { user?: { openid?: string } } | '';
      if (cached && cached.user) {
        cached.user.openid = openid;
        wx.setStorageSync('yitong_auth', cached);
      }
    } catch {
      // 静默失败：分享时 shareFrom 兜底空串，不影响分享主流程
    }
  },

  // 有缓存 token 启动：用户端统一落地广场；缓存角色为商家/管理时尽力切回 user（失败不阻断）
  async enterUserHomeAfterRestore() {    if (this.globalData.currentRole.toLowerCase() !== 'user') {
      try {
        await this.switchRole('user');
      } catch {
        // 切换失败不阻断，仍按用户端进入广场（后续鉴权失效会走自动重登）
      }
    }
    this.globalData.loginReady = true;
    this.routeToRoleHome('user');
  },

  // 自动用户登录（同一时刻只有一个在途 Promise；失败按退避重试，直到成功或主动退出）
  // silent: true 时全程静默（鉴权失效触发的自动重登不弹 toast）
  ensureUserLogin(options?: { silent?: boolean }): Promise<boolean> {
    if (this._autoLoginPromise) return this._autoLoginPromise;
    const silent = options?.silent === true;
    const promise = this.runAutoUserLogin(silent).finally(() => {
      if (this._autoLoginPromise === promise) this._autoLoginPromise = null;
    });
    this._autoLoginPromise = promise;
    return promise;
  },

  async runAutoUserLogin(silent = false): Promise<boolean> {
    const epoch = this._authEpoch;
    const cancelled = () => epoch !== this._authEpoch || isManualLogout();
    const backoff = [500, 1500, 3000, 5000] as const;
    let attempt = 0;
    for (;;) {
      if (cancelled()) return false;
      try {
        const referralCode = this.globalData.pendingReferralCode || undefined;
        // 静默模式（鉴权失效重登）全程不弹提示；否则首次失败由 loginWithRole 弹提示，重试保持静默
        await this.loginWithRole('user', referralCode, silent || attempt > 0, cancelled);
        // 在途期间用户主动退出/会话代次变化：丢弃本次结果，保持退出态，不再路由
        if (cancelled()) return false;
        this.globalData.pendingReferralCode = '';
        clearManualLogout();
        this.routeToRoleHome('user');
        return true;
      } catch {
        if (cancelled()) return false;
        const wait = backoff[attempt] ?? 5000;
        attempt += 1;
        await delay(wait);
      }
    }
  },

  // 按角色跳转对应端首页：user 表白墙(tabBar) / merchant 招聘列表(商家首页) / admin 管理端
  // onLaunch 恢复登录态（currentRole 为后端 Role 枚举大写）+ role-select 登录成功（传小写 role）共用此逻辑，统一 toLowerCase 兼容
  routeToRoleHome(role: string) {
    const r = role.toLowerCase();
    if (r === 'merchant') {
      wx.reLaunch({ url: '/pages/merchant/index' });
    } else if (r === 'admin') {
      wx.reLaunch({ url: '/pages/admin/index' });
    } else {
      // user 落地广场(tabBar 左一)：reLaunch 与 merchant/admin 统一，规避 onLaunch 阶段 switchTab 偶发失效
      wx.reLaunch({ url: '/pages/square/index' });
    }
  },

  async loginWithRole(
    role: 'user' | 'merchant' | 'admin',
    referralCode?: string,
    silent = false,
    isCancelled?: () => boolean,
  ) {
    await loginWithRoleUtil(role, this, referralCode, silent, isCancelled);
    // 登录完成即消费掉待用邀请码，避免后续自动重登复用旧码
    this.globalData.pendingReferralCode = '';
    // 用户信息就绪后重算主题（VIP 字段变化时回退/恢复 VIP 皮肤）
    this.refreshThemeState();
    this.globalData.loginReady = true;
    if (role === 'user' && await this.getAnonymousContentVisibility()) {
      getAnonymousToken().catch(() => {});
    }
    // 当前圈子统一由广场 onShow 拉取；避免登录预加载与邀请切换并发时旧响应回写。
  },

  async switchRole(role: 'user' | 'merchant' | 'admin') {
    await switchRoleUtil(role, this);
    this.refreshThemeState();
    if (role === 'user' && await this.getAnonymousContentVisibility()) {
      getAnonymousToken().catch(() => {});
    }
  },

  setAnonymousContentVisibility(enabled: boolean) {
    this._anonymousContentRefreshVersion += 1;
    this.applyAnonymousContentVisibility(enabled);
  },

  applyAnonymousContentVisibility(enabled: boolean) {
    this.globalData.anonymousContentEnabled = enabled;
    persistAnonymousContentVisibility(enabled);
    for (const listener of this._anonymousContentListeners) listener(enabled);
  },

  applyAnonymousContentRefresh(refreshVersion: number, enabled: boolean) {
    if (refreshVersion !== this._anonymousContentRefreshVersion) {
      return this.globalData.anonymousContentEnabled;
    }
    this.applyAnonymousContentVisibility(enabled);
    return enabled;
  },

  refreshAnonymousContentVisibility(): Promise<boolean> {
    if (this._anonymousContentRefreshPromise) {
      return this._anonymousContentRefreshPromise;
    }

    const refreshVersion = this._anonymousContentRefreshVersion + 1;
    this._anonymousContentRefreshVersion = refreshVersion;
    const refreshPromise = fetchAnonymousContentVisibilityWithRetry()
      .then((enabled) => this.applyAnonymousContentRefresh(refreshVersion, enabled))
      .catch(() => this.applyAnonymousContentRefresh(refreshVersion, false))
      .finally(() => {
        if (this._anonymousContentRefreshPromise === refreshPromise) {
          this._anonymousContentRefreshPromise = null;
        }
      });
    this._anonymousContentRefreshPromise = refreshPromise;
    return refreshPromise;
  },

  getAnonymousContentVisibility(): Promise<boolean> {
    return this._anonymousContentRefreshPromise
      ?? Promise.resolve(this.globalData.anonymousContentEnabled);
  },

  // 用户端兼职板块开关：与匿名内容开关同一套「启动/回前台同步 + storage 缓存 + fail closed」通道
  setJobModuleVisibility(enabled: boolean) {
    this._jobModuleRefreshVersion += 1;
    this.applyJobModuleVisibility(enabled);
  },

  applyJobModuleVisibility(enabled: boolean) {
    this.globalData.jobModuleEnabled = enabled;
    persistJobModuleVisibility(enabled);
    for (const listener of this._jobModuleListeners) listener(enabled);
  },

  applyJobModuleRefresh(refreshVersion: number, enabled: boolean) {
    if (refreshVersion !== this._jobModuleRefreshVersion) {
      return this.globalData.jobModuleEnabled;
    }
    this.applyJobModuleVisibility(enabled);
    return enabled;
  },

  refreshJobModuleVisibility(): Promise<boolean> {
    if (this._jobModuleRefreshPromise) {
      return this._jobModuleRefreshPromise;
    }

    const refreshVersion = this._jobModuleRefreshVersion + 1;
    this._jobModuleRefreshVersion = refreshVersion;
    const refreshPromise = fetchJobModuleVisibilityWithRetry()
      .then((enabled) => this.applyJobModuleRefresh(refreshVersion, enabled))
      .catch(() => this.applyJobModuleRefresh(refreshVersion, false))
      .finally(() => {
        if (this._jobModuleRefreshPromise === refreshPromise) {
          this._jobModuleRefreshPromise = null;
        }
      });
    this._jobModuleRefreshPromise = refreshPromise;
    return refreshPromise;
  },

  getJobModuleVisibility(): Promise<boolean> {
    return this._jobModuleRefreshPromise
      ?? Promise.resolve(this.globalData.jobModuleEnabled);
  },

  subscribeJobModuleVisibility(listener: (enabled: boolean) => void) {
    this._jobModuleListeners.push(listener);
    listener(this.globalData.jobModuleEnabled);
    return () => {
      this._jobModuleListeners = this._jobModuleListeners
        .filter((candidate) => candidate !== listener);
    };
  },

  // 用户端交友模块开关：与兼职板块开关同一套「启动/回前台同步 + storage 缓存 + fail closed」通道
  setSocialModuleVisibility(enabled: boolean) {
    this._socialModuleRefreshVersion += 1;
    this.applySocialModuleVisibility(enabled);
  },

  applySocialModuleVisibility(enabled: boolean) {
    this.globalData.socialModuleEnabled = enabled;
    persistSocialModuleVisibility(enabled);
    for (const listener of this._socialModuleListeners) listener(enabled);
  },

  applySocialModuleRefresh(refreshVersion: number, enabled: boolean) {
    if (refreshVersion !== this._socialModuleRefreshVersion) {
      return this.globalData.socialModuleEnabled;
    }
    this.applySocialModuleVisibility(enabled);
    return enabled;
  },

  refreshSocialModuleVisibility(): Promise<boolean> {
    if (this._socialModuleRefreshPromise) {
      return this._socialModuleRefreshPromise;
    }

    const refreshVersion = this._socialModuleRefreshVersion + 1;
    this._socialModuleRefreshVersion = refreshVersion;
    const refreshPromise = fetchSocialModuleVisibilityWithRetry()
      .then((enabled) => this.applySocialModuleRefresh(refreshVersion, enabled))
      .catch(() => this.applySocialModuleRefresh(refreshVersion, false))
      .finally(() => {
        if (this._socialModuleRefreshPromise === refreshPromise) {
          this._socialModuleRefreshPromise = null;
        }
      });
    this._socialModuleRefreshPromise = refreshPromise;
    return refreshPromise;
  },

  getSocialModuleVisibility(): Promise<boolean> {
    return this._socialModuleRefreshPromise
      ?? Promise.resolve(this.globalData.socialModuleEnabled);
  },

  subscribeSocialModuleVisibility(listener: (enabled: boolean) => void) {
    this._socialModuleListeners.push(listener);
    listener(this.globalData.socialModuleEnabled);
    return () => {
      this._socialModuleListeners = this._socialModuleListeners
        .filter((candidate) => candidate !== listener);
    };
  },

  // 节日主题远程配置：onShow 拉取（并发去重 + version 防旧响应回写）；成功且生效结果变化才重算主题；
  // 失败保留缓存/默认配置，不阻塞启动与页面。
  refreshFestivalThemeConfig(): Promise<FestivalThemeConfig> {
    if (this._festivalThemeConfigRefreshPromise) {
      return this._festivalThemeConfigRefreshPromise;
    }
    const refreshVersion = this._festivalThemeConfigRefreshVersion + 1;
    this._festivalThemeConfigRefreshVersion = refreshVersion;
    const refreshPromise = (async () => {
      try {
        const config = normalizeLocalFestivalConfig(await fetchFestivalThemeConfig());
        return this.applyFestivalThemeConfigRefresh(refreshVersion, config);
      } catch {
        return this.globalData.festivalThemeConfig;
      }
    })().finally(() => {
      if (this._festivalThemeConfigRefreshPromise === refreshPromise) {
        this._festivalThemeConfigRefreshPromise = null;
      }
    });
    this._festivalThemeConfigRefreshPromise = refreshPromise;
    return refreshPromise;
  },

  applyFestivalThemeConfigRefresh(refreshVersion: number, config: FestivalThemeConfig): FestivalThemeConfig {
    if (refreshVersion !== this._festivalThemeConfigRefreshVersion) {
      return this.globalData.festivalThemeConfig;
    }
    return this.applyFestivalThemeConfig(config);
  },

  applyFestivalThemeConfig(config: FestivalThemeConfig): FestivalThemeConfig {
    const normalized = normalizeLocalFestivalConfig(config);
    const previous = this.globalData.festivalThemeConfig;
    const changed = festivalResolutionSignature(previous) !== festivalResolutionSignature(normalized);
    this.globalData.festivalThemeConfig = normalized;
    try {
      persistFestivalThemeConfig(normalized);
    } catch {
      // 容错：Storage 写入失败不阻断
    }
    if (changed) this.refreshThemeState();
    return normalized;
  },

  // 管理端保存节日主题设置后调用：立即同步本地配置（version +1 使在途请求结果失效）
  setFestivalThemeConfig(config: FestivalThemeConfig) {
    this._festivalThemeConfigRefreshVersion += 1;
    this._festivalThemeConfigRefreshPromise = null;
    this.applyFestivalThemeConfig(config);
  },

  refreshAdminAccess(): Promise<AdminAccessVo | null> {
    if (this._adminAccessRefreshPromise) return this._adminAccessRefreshPromise;
    const promise = getAdminAccess()
      .then((access) => {
        this.globalData.adminAccess = access;
        wx.setStorageSync(ADMIN_ACCESS_STORAGE_KEY, access);
        return access;
      })
      .catch(() => {
        this.globalData.adminAccess = null;
        wx.removeStorageSync(ADMIN_ACCESS_STORAGE_KEY);
        return null;
      })
      .finally(() => {
        if (this._adminAccessRefreshPromise === promise) {
          this._adminAccessRefreshPromise = null;
        }
      });
    this._adminAccessRefreshPromise = promise;
    return promise;
  },

  subscribeAnonymousContentVisibility(listener: (enabled: boolean) => void) {
    this._anonymousContentListeners.push(listener);
    listener(this.globalData.anonymousContentEnabled);
    return () => {
      this._anonymousContentListeners = this._anonymousContentListeners
        .filter((candidate) => candidate !== listener);
    };
  },

  logout() {
    // 会话代次 +1：让在途自动登录结果失效（迟到响应不得覆盖主动退出）
    this._authEpoch += 1;
    // 唯一进入角色选择页的合法入口：先写主动退出标记
    markManualLogout();
    clearAuth(this);
    this.globalData.adminAccess = null;
    wx.removeStorageSync(ADMIN_ACCESS_STORAGE_KEY);
    this.globalData.loginReady = false;
    wx.reLaunch({ url: ROLE_SELECT_PATH });
  },

  // ===== 主题系统（stores/theme.ts 持久化，globalData 缓存 + 订阅广播）=====

  // 启动初始化：监听系统深色切换（仅「跟随微信」生效）+ 首次解析主题（含跨天每日随机）
  initThemeSystem() {
    try {
      if (typeof wx.onThemeChange === 'function') {
        wx.onThemeChange((res) => {
          if (this.globalData.settingThemeType !== 'system') return;
          const systemTheme: ThemeMode = res.theme === 'dark' ? 'dark' : 'light';
          this.applyResolvedSystemTheme(systemTheme);
        });
      }
    } catch {
      // 低版本基础库无 onThemeChange，不阻断启动
    }
    this.refreshThemeState(true);
  },

  getThemeState(): ThemeState {
    const baseColorName = this.globalData.festivalActive
      ? this.globalData.userThemeColorName
      : this.globalData.themeColorName;
    return {
      theme: this.globalData.theme,
      onDark: this.globalData.onDark,
      themeColorName: this.globalData.themeColorName,
      themeColor: this.globalData.themeColor,
      themeColorText: this.globalData.themeColorText,
      themeIndex: getThemeIndex(baseColorName),
      rootBackgroundColor: this.globalData.rootBackgroundColor,
      settingThemeType: this.globalData.settingThemeType,
      settingThemeManualValue: this.globalData.settingThemeManualValue,
      randomThemeFlag: this.globalData.randomThemeFlag,
      isVip: isVipUser(this.globalData.user),
      festivalActive: this.globalData.festivalActive,
      festivalKey: this.globalData.festivalKey,
      festivalName: this.globalData.festivalName,
      festivalEndText: this.globalData.festivalEndText,
      festivalForced: this.globalData.festivalForced === true,
      userThemeColorName: this.globalData.userThemeColorName,
      userThemeColorText: this.globalData.userThemeColorText,
    };
  },

  // 从 Storage 重算主题状态并广播；checkDailyRandom=true 时同时推进「每日随机」跨天轮换；
  // buildThemeState 每次按当前日期重新解析节日覆盖层（跨天 onShow 调用即自动进入/退出节日主题）
  refreshThemeState(checkDailyRandom = false): ThemeState {
    const prefs = readThemePrefs();
    let colorName = prefs.colorName;
    if (prefs.randomFlag && checkDailyRandom) {
      const picked = advanceDailyRandomIfNeeded();
      if (picked && getThemeOption(picked)) colorName = picked;
    }
    const state = buildThemeState(
      { ...prefs, colorName },
      resolveSystemTheme(),
      this.globalData.user,
      new Date(),
      this.globalData.festivalThemeConfig,
    );
    // 持久化只写用户原选择 / 每日随机算出的 colorName；VIP 皮肤回退仅影响运行时，不落盘覆盖用户选择
    writeThemePrefs({
      settingType: prefs.settingType,
      manualValue: prefs.manualValue,
      colorName,
      randomFlag: prefs.randomFlag,
    });
    this.applyThemeState(state);
    return state;
  },

  // 跟随系统模式下仅按系统明暗重算（不重跑每日随机）
  applyResolvedSystemTheme(systemTheme: ThemeMode) {
    const prefs = readThemePrefs();
    const state = buildThemeState(
      prefs,
      systemTheme,
      this.globalData.user,
      new Date(),
      this.globalData.festivalThemeConfig,
    );
    this.applyThemeState(state);
  },

  applyThemeState(state: ThemeState) {
    this.globalData.theme = state.theme;
    this.globalData.onDark = state.onDark;
    this.globalData.themeColorName = state.themeColorName;
    this.globalData.themeColor = state.themeColor;
    this.globalData.themeColorText = state.themeColorText || '';
    this.globalData.rootBackgroundColor = state.rootBackgroundColor;
    this.globalData.settingThemeType = state.settingThemeType;
    this.globalData.settingThemeManualValue = state.settingThemeManualValue;
    this.globalData.randomThemeFlag = state.randomThemeFlag;
    this.globalData.festivalActive = state.festivalActive === true;
    this.globalData.festivalKey = state.festivalKey || '';
    this.globalData.festivalName = state.festivalName || '';
    this.globalData.festivalEndText = state.festivalEndText || '';
    this.globalData.festivalForced = state.festivalForced === true;
    this.globalData.userThemeColorName = state.userThemeColorName || state.themeColorName;
    this.globalData.userThemeColorText = state.userThemeColorText || state.themeColorText || '';
    try {
      wx.setStorageSync('yt_theme', state.theme);
    } catch {
      // 容错：Storage 失败不阻断切换
    }
    for (const listener of this._themeListeners) listener(state.theme);
    for (const listener of this._themeStateListeners) listener(state);
    applyThemeChrome(state);
  },

  // 供页面 onShow 调用：同步当前页导航栏/窗口背景
  syncThemeChrome() {
    applyThemeChrome(this.getThemeState());
  },

  // 亮/暗模式：手动选择浅色/深色（同时切为手动模式）
  setTheme(theme: 'light' | 'dark') {
    this.setThemeManual(theme);
  },

  setThemeManual(theme: ThemeMode) {
    if (theme !== 'light' && theme !== 'dark') return;
    const prefs = readThemePrefs();
    writeThemePrefs({ ...prefs, settingType: 'manual', manualValue: theme });
    this.refreshThemeState();
  },

  // 切换方式：手动 / 跟随微信（duoduo generalsettings setThemeType）
  setThemeSettingType(settingType: ThemeSettingType) {
    if (settingType !== 'manual' && settingType !== 'system') return;
    const prefs = readThemePrefs();
    writeThemePrefs({
      ...prefs,
      settingType,
      manualValue: settingType === 'manual' ? this.globalData.theme : prefs.manualValue,
    });
    this.refreshThemeState();
  },

  // 选择主题色（纯色 / 个性）：成功返回 true；VIP 皮肤未授权返回 false
  selectThemeColor(name: string): boolean {
    const option = getThemeOption(name);
    if (!option) return false;
    if (option.vip && !isVipUser(this.globalData.user)) return false;
    const prefs = readThemePrefs();
    writeThemePrefs({ ...prefs, colorName: name, randomFlag: false });
    this.refreshThemeState();
    return true;
  },

  // 开启「每日随机」：重洗纯色池并立即应用第 1 个
  selectRandomTheme(): string {
    const picked = startRandomTheme();
    const prefs = readThemePrefs();
    writeThemePrefs({ ...prefs, colorName: picked, randomFlag: true });
    this.refreshThemeState();
    return picked;
  },

  // 兼容旧订阅：任何主题状态变化（明暗/主题色/随机）都会回调当前 light/dark
  subscribeTheme(listener: (theme: 'light' | 'dark') => void) {
    this._themeListeners.push(listener);
    listener(this.globalData.theme);
    return () => {
      this._themeListeners = this._themeListeners
        .filter((candidate) => candidate !== listener);
    };
  },

  subscribeThemeState(listener: (state: ThemeState) => void) {
    this._themeStateListeners.push(listener);
    listener(this.getThemeState());
    return () => {
      this._themeStateListeners = this._themeStateListeners
        .filter((candidate) => candidate !== listener);
    };
  },

  // 页面调用：有 token 返回 true；无 token 时主动退出回角色选择页，否则触发自动用户登录并返回 false
  requireAuth(): boolean {
    if (this.globalData.token) return true;
    if (isManualLogout()) {
      wx.reLaunch({ url: ROLE_SELECT_PATH });
      return false;
    }
    void this.ensureUserLogin();
    return false;
  },

  _anonymousContentRefreshPromise: null as Promise<boolean> | null,
  _anonymousContentRefreshVersion: 0,
  _anonymousContentListeners: [] as Array<(enabled: boolean) => void>,
  _jobModuleRefreshPromise: null as Promise<boolean> | null,
  _jobModuleRefreshVersion: 0,
  _jobModuleListeners: [] as Array<(enabled: boolean) => void>,
  _socialModuleRefreshPromise: null as Promise<boolean> | null,
  _socialModuleRefreshVersion: 0,
  _socialModuleListeners: [] as Array<(enabled: boolean) => void>,
  _festivalThemeConfigRefreshPromise: null as Promise<FestivalThemeConfig> | null,
  _festivalThemeConfigRefreshVersion: 0,
  _adminAccessRefreshPromise: null as Promise<AdminAccessVo | null> | null,
  _themeListeners: [] as Array<(theme: 'light' | 'dark') => void>,
  _themeStateListeners: [] as Array<(state: ThemeState) => void>,
  _autoLoginPromise: null as Promise<boolean> | null,
  _authEpoch: 0,
});

export type AppInstance = WechatMiniprogram.App.Instance<{
  globalData: {
    token: string;
    refreshToken: string;
    user: UserInfo | null;
    currentRole: string;
    apiBase: string;
    anonToken: string;
    anonId: string;
    activeCommunityId: string;
    joinGate: boolean;
    loginReady: boolean;
    anonymousContentEnabled: boolean;
    jobModuleEnabled: boolean;
    socialModuleEnabled: boolean;
    adminAccess: AdminAccessVo | null;
    activityArrivalsShown: boolean; // 活动上新弹窗：每次冷启动最多展示一次
    theme: 'light' | 'dark'; // 解析后的亮/暗：Storage 持久化
    onDark: boolean;
    themeColorName: string;
    themeColor: string;
    themeColorText: string;
    rootBackgroundColor: string;
    settingThemeType: ThemeSettingType;
    settingThemeManualValue: ThemeMode;
    randomThemeFlag: boolean;
    festivalActive: boolean;
    festivalKey: string;
    festivalName: string;
    festivalEndText: string;
    festivalForced: boolean;
    festivalThemeConfig: FestivalThemeConfig;
    userThemeColorName: string;
    userThemeColorText: string;
    pendingReferralCode: string;
  };
  loginWithRole: (role: 'user' | 'merchant' | 'admin', referralCode?: string, silent?: boolean, isCancelled?: () => boolean) => Promise<void>;
  switchRole: (role: 'user' | 'merchant' | 'admin') => Promise<void>;
  logout: () => void;
  requireAuth: () => boolean;
  ensureUserLogin: (options?: { silent?: boolean }) => Promise<boolean>;
  routeToRoleHome: (role: string) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  setThemeManual: (theme: ThemeMode) => void;
  setThemeSettingType: (settingType: ThemeSettingType) => void;
  selectThemeColor: (name: string) => boolean;
  selectRandomTheme: () => string;
  getThemeState: () => ThemeState;
  refreshThemeState: (checkDailyRandom?: boolean) => ThemeState;
  initThemeSystem: () => void;
  syncThemeChrome: () => void;
  subscribeTheme: (listener: (theme: 'light' | 'dark') => void) => () => void;
  subscribeThemeState: (listener: (state: ThemeState) => void) => () => void;
  setAnonymousContentVisibility: (enabled: boolean) => void;
  refreshAnonymousContentVisibility: () => Promise<boolean>;
  getAnonymousContentVisibility: () => Promise<boolean>;
  subscribeAnonymousContentVisibility: (listener: (enabled: boolean) => void) => () => void;
  setJobModuleVisibility: (enabled: boolean) => void;
  refreshJobModuleVisibility: () => Promise<boolean>;
  getJobModuleVisibility: () => Promise<boolean>;
  subscribeJobModuleVisibility: (listener: (enabled: boolean) => void) => () => void;
  setSocialModuleVisibility: (enabled: boolean) => void;
  refreshSocialModuleVisibility: () => Promise<boolean>;
  getSocialModuleVisibility: () => Promise<boolean>;
  subscribeSocialModuleVisibility: (listener: (enabled: boolean) => void) => () => void;
  refreshFestivalThemeConfig: () => Promise<FestivalThemeConfig>;
  setFestivalThemeConfig: (config: FestivalThemeConfig) => void;
  refreshAdminAccess: () => Promise<AdminAccessVo | null>;
}>;
