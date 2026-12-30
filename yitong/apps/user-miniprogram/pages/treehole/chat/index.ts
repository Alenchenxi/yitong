import type { AppInstance } from '../../../app';
import {
  hasAnonToken,
  getAnonymousToken,
  matchAnon,
  resumeAnonMatch,
  skipAnonMatch,
  getAnonId,
  sendAnonMessage,
  listAnonMessages,
  revokeAnonChatMessage,
  readAnonChat,
  blockAnon,
  reportAnonChat,
  getAnonChatPrologue,
  getAnonAuthor,
  getAnonProfile,
  startAnonAuthorChat,
  type MatchResp,
} from '../../../services/treehole';
import { connectIm, onMessage, type WsMessage } from '../../../services/im';
import { uploadImage, uploadVoice } from '../../../services/upload';
import { getChatSkinId, getLocalCosmetics, resolveEffectiveCosmetics, findVipTitle } from '../../../utils/chat-theme';
import { getMemberCosmetics } from '../../../services/member';
import { isVipUser } from '../../../stores/theme';
import type { ReportSheetInstance, ReportSubmitDetail } from '../../../services/report';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../utils/social-module';

// P8 私聊握手动作（duoduo TYPE=3 系统消息：content=`ACTION|||<anonId>`，APPLY / PASS_APPLY，无 REJECT）。
// REJECT 仅保留用于历史旧消息文案渲染兼容，不再生成/提供按钮。
type SystemAction = 'APPLY' | 'PASS_APPLY' | 'REJECT';

interface Msg {
  fromId: string;
  content: string;
  mine: boolean;
  type: 'text' | 'image' | 'voice' | 'system';
  duration?: number; // P1-18 语音时长（秒）
  voiceWidth?: number; // P2-36 语音气泡宽度（vw，18-50）
  displayTime: string; // P2-36 服务端消息时间
  id?: string; // 服务端消息 id（撤回匹配用，含 HTTP 返回值；远端 WS 推送的消息会带 id）
  deleted?: boolean; // 撤回标记
  createdAt?: string; // P0-27 原始 ISO 时间（已读判断用）
  systemAction?: SystemAction | null; // system 消息动作（APPLY/PASS_APPLY；REJECT 仅旧消息）
  systemText?: string; // system 消息展示文案
  needWarn?: boolean; // duoduo chatDetail：对方 APPLY / 可疑系统消息显示举报提醒
  read?: boolean; // P0-27 自己这条消息已被对方读
  showReadTip?: boolean; // P0-27 仅最后一条自己的可读消息显示「已读」
  sending?: boolean; // P18-3 乐观发送中（duoduo item.isPost）
  sendFailed?: boolean; // P18-3 乐观发送失败（duoduo item.postFail）
  localKey?: string; // P18-3 本地乐观消息键（服务端返回后回填 id）
}

const MAX_VOICE_SECONDS = 60;

// 解析 TYPE=3 系统消息：
// 1) 逆向新协议 content = `ACTION|||<anonId>`（旧数据 `ACTION|||openid` 只取首段兼容）
// 2) 旧版 JSON content = {"action":"APPLY|PASS_APPLY|REJECT"}（历史消息兼容）
function parseSystemAction(content: string): SystemAction | null {
  if (!content) return null;
  if (content.includes('|||')) {
    const action = content.split('|||')[0];
    if (action === 'APPLY' || action === 'PASS_APPLY') return action;
    return null;
  }
  try {
    const parsed = JSON.parse(content) as { action?: unknown };
    if (parsed.action === 'APPLY' || parsed.action === 'PASS_APPLY' || parsed.action === 'REJECT') {
      return parsed.action as SystemAction;
    }
    return null;
  } catch {
    return null;
  }
}

// TYPE=3 系统消息展示文案（无同意/拒绝按钮；APPLY 回复即同意）
function systemDisplayText(action: SystemAction | null, mine: boolean): string {
  if (action === 'APPLY') return mine ? '已发送私聊申请，等待对方回复' : '对方申请与你私聊，回复即可开始聊天';
  if (action === 'PASS_APPLY') return '已同意私聊，可以开始聊天了';
  if (action === 'REJECT') return mine ? '你已拒绝对方的私聊申请' : '对方拒绝了你的私聊申请';
  return '系统消息';
}

function formatMessageTime(value?: string | number) {
  if (value === undefined || value === '') return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const now = new Date();
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  const time = `${hour}:${minute}`;
  if (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  ) {
    return time;
  }
  const monthDay = `${date.getMonth() + 1}月${date.getDate()}日`;
  return `${monthDay} ${time}`;
}

function normalizeVoiceDuration(duration?: number) {
  const rounded = Math.round(duration ?? 1);
  return Math.min(MAX_VOICE_SECONDS, Math.max(1, rounded));
}

function getVoiceWidth(duration?: number) {
  const seconds = normalizeVoiceDuration(duration);
  return Math.round((18 + ((seconds - 1) / (MAX_VOICE_SECONDS - 1)) * 32) * 10) / 10;
}

// P18-3 自定义导航尺寸：状态栏高度 + 胶囊按钮避让（duoduo chatDetail navigation-bar）
function computeNavLayout() {
  let statusBarHeight = 0;
  let screenWidth = 0;
  try {
    const info = wx.getWindowInfo();
    statusBarHeight = info.statusBarHeight ?? 0;
    screenWidth = info.screenWidth ?? 0;
  } catch {
    statusBarHeight = 0;
  }
  let navHeight = 44;
  let navRight = 12;
  try {
    const menu = wx.getMenuButtonBoundingClientRect();
    if (menu && menu.left > 0 && menu.top >= statusBarHeight && menu.width > 0 && menu.height > 0) {
      navHeight = Math.max(40, (menu.top - statusBarHeight) * 2 + menu.height);
      navRight = screenWidth > 0 ? Math.max(12, screenWidth - menu.left + 8) : 12;
    }
  } catch {
    // 开发者工具个别版本此 API 抛错时走默认导航尺寸
  }
  return { navTop: statusBarHeight, navHeight, navRight };
}

const CHAT_EMOJIS = [
  '😀', '😄', '😂', '😊', '😍', '😘', '😜', '🤔',
  '😭', '😡', '😳', '🙄', '😴', '🥺', '😎', '🤗',
  '👍', '👎', '👏', '🙏', '💪', '🤝', '❤️', '💔',
  '🎉', '🌙', '☀️', '🌈', '🌸', '🔥', '✨', '🍀',
];

Page({
  data: {
    theme: 'light' as 'light' | 'dark', // P0-25 主题骨架：根节点 theme-{{theme}} 驱动 --color-* 变量
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    pageReady: false,
    matching: false,
    restoring: false,
    matched: false,
    matchId: '',
    peerAnonId: '',
    matchKind: 'RANDOM' as 'RANDOM' | 'DIRECT',
    matchScore: 0,
    matchedTags: [] as string[],
    peerTags: [] as string[],
    expireAt: '',
    remainingText: '',
    expired: false,
    messages: [] as Msg[],
    input: '',
    inputLines: 1, // P18-3 textarea 行数（随行数增高，最多 5 行）
    inputFocus: false, // P18-3 textarea 焦点（切面板时失焦收起键盘）
    sending: false,
    // P1-18 语音消息
    voiceMode: false,
    recording: false,
    playingIdx: -1,
    // P18-3 输入栏模式与面板（duoduo chatDetail chat-input-container）
    barMode: 'input' as 'input' | 'voice' | 'emoji' | 'more',
    keyboardHeight: 0, // 键盘高度（px；adjust-position=false 时给底栏补 padding）
    emojis: CHAT_EMOJIS, // 文字 emoji 面板（不新增图片资源）
    // P18-3 自定义导航 / 头像 / 匹配度条收起
    navTop: 0,
    navHeight: 44,
    navRight: 12,
    navTitle: '随机匹配',
    peerAvatar: '',
    myAvatar: '',
    matchInfoCollapsed: false,
    // P0-27 私聊握手 / 已读回执 / 开场白
    prologues: [] as string[], // P8：一次展示 2 条开场白
    allPrologues: [] as string[], // P8：全部候选池（换一批轮转用）
    prologueIndex: 0, // P8：当前批次起始下标
    showPrologueSheet: false, // 开场白浮层显隐
    prologueLoading: false, // 开场白加载/换一批中
    peerNickname: '', // DIRECT 会话对方昵称（导航标题）
    peerReadAtMs: 0, // 对端读到自己的时间（ms；0=未读）
    chatSkin: getChatSkinId(), // P8/P24-06 聊天气泡皮肤（本地存储/后端同步，非会员会员皮肤回落默认）
    avatarFrame: 'frame-none', // P24-06 VIP 头像框
    bubbleDeco: 'deco-none', // P24-06 VIP 气泡装饰
    vipTitleText: '', // P24-06 VIP 聊天称号
    scrollAnchor: '', // 几何隔离骨架：scroll-view 滚动锚点（新消息落底）
    reportSheetVisible: false, // P13 返工：举报弹层打开时隐藏底部原生输入栏
  },

  countdownTimer: null as ReturnType<typeof setInterval> | null,
  recorder: null as WechatMiniprogram.RecorderManager | null,
  recordingId: 0,
  activeRecordingId: null as number | null,
  recordStopRequested: false,
  recordShouldCancel: false,
  recordResultConsumed: false,
  audioCtx: null as WechatMiniprogram.InnerAudioContext | null,
  themeUnsubscribe: null as (() => void) | null,
  imMessageUnsubscribe: null as (() => void) | null,

  async onLoad(options: { matchId?: string; peerAnonId?: string }) {
    this.applyDirectNavTitle();
    const navLayout = computeNavLayout();
    const hasResumeParams = Boolean(options.matchId || options.peerAnonId);
    const resumeTarget = this.parseResumeTarget(options);
    this.setData({ ...navLayout, pageReady: true, restoring: hasResumeParams });

    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    // P0-25 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });
    if (!await requireAnonymousContentVisibility()) return;
    bindAnonymousContentPageGuard(this);
    if (!(await requireSocialModuleVisibility())) return;
    bindSocialModulePageGuard(this);
    void this.loadMyAvatar();
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        if (hasResumeParams) this.handleRestoreFailure('暂时无法恢复对话');
        return;
      }
    }
    this.initRecorder();
    if (hasResumeParams && !resumeTarget) {
      this.handleRestoreFailure();
      return;
    }
    if (resumeTarget) {
      if (resumeTarget.matchId) {
        await this.restoreMatch(resumeTarget.matchId, resumeTarget.peerAnonId);
      } else {
        // P8 会话列表入口：仅有 peerAnonId 时走作者直聊协议解析（chat/passed/pending）
        await this.openDirectChat(resumeTarget.peerAnonId);
      }
    }
  },

  // DIRECT 直聊导航标题显示对方昵称（onLoad / onShow 都兜底刷新）+ P8/P24-06 皮肤与装饰同步
  async onShow() {
    if (!(await requireSocialModuleVisibility())) return;
    if (this.data.matched && this.data.matchKind === 'DIRECT') {
      this.applyDirectNavTitle();
    }
    void this.refreshCosmetics();
  },

  // P24-06 会员聊天装扮：登录态拉后端（按会员状态回落），未登录/失败用本地缓存
  async refreshCosmetics() {
    const app = getApp<AppInstance>();
    if (app.globalData.token) {
      try {
        const resp = await getMemberCosmetics();
        this.applyCosmetics(resp.isVip, resp.effective);
        return;
      } catch {
        /* 回落本地缓存 */
      }
    }
    const isVip = isVipUser(app.globalData.user);
    this.applyCosmetics(isVip, resolveEffectiveCosmetics(getLocalCosmetics(), isVip));
  },

  applyCosmetics(
    _isVip: boolean,
    effective: { skinId: string; avatarFrame: string; bubbleDeco: string; title: string },
  ) {
    const titleText = findVipTitle(effective.title)?.symbol || '';
    this.setData({
      chatSkin: effective.skinId,
      avatarFrame: effective.avatarFrame || 'frame-none',
      bubbleDeco: effective.bubbleDeco || 'deco-none',
      vipTitleText: titleText,
    });
  },

  applyDirectNavTitle() {
    const fallback = this.data.matchKind === 'DIRECT' ? '匿名聊天' : '随机匹配';
    this.setData({ navTitle: this.data.peerNickname || fallback });
    if (this.data.matchKind === 'DIRECT') {
      wx.setNavigationBarTitle({ title: this.data.peerNickname || '匿名聊天' });
    }
  },

  // P18-3 自定义导航返回：无上一页时回秘密校园首页
  goBack() {
    if (getCurrentPages().length > 1) {
      wx.navigateBack();
    } else {
      wx.redirectTo({ url: '/pages/treehole/index' });
    }
  },

  // P18-3 匹配度条收起/展开（duoduo toggleMatchInfo）
  toggleMatchInfo() {
    this.setData({ matchInfoCollapsed: !this.data.matchInfoCollapsed });
  },

  // P18-3 自己匿名头像（消息行头像，duoduo myUserInfo.avatar）
  async loadMyAvatar() {
    try {
      const profile = await getAnonProfile();
      const avatar = profile.avatar || '';
      if (/^(\/assets\/|https?:)/.test(avatar)) this.setData({ myAvatar: avatar });
    } catch {
      // 拉取失败用占位头像
    }
  },

  // 批2阶段5：拉取对方匿名昵称/头像（导航标题与消息头像；失败兜底默认文案/占位）
  async loadPeerNickname(peerAnonId: string) {
    try {
      const author = await getAnonAuthor(peerAnonId);
      if (this.data.peerAnonId !== peerAnonId) return;
      const avatar = author.avatar || '';
      this.setData({ peerNickname: author.nickname, peerAvatar: /^(\/assets\/|https?:)/.test(avatar) ? avatar : '' });
      this.applyDirectNavTitle();
    } catch {
      if (this.data.peerAnonId === peerAnonId) this.applyDirectNavTitle();
    }
  },

  // P8 开场白（duoduo getChatPrologue 语义）：一次展示 2 条 + 换一批轮转 + 点击追加到输入框
  async loadPrologue(peerAnonId: string, refresh = false) {
    if (!peerAnonId || this.data.prologueLoading) return;
    this.setData({ prologueLoading: true });
    try {
      const p = await getAnonChatPrologue(peerAnonId);
      if (this.data.peerAnonId !== peerAnonId) return;
      const pool = Array.isArray(p.prologues)
        ? p.prologues.filter((s) => typeof s === 'string' && s.trim().length > 0)
        : p.prologue
          ? [p.prologue]
          : [];
      if (pool.length > 0) {
        if (refresh && this.data.allPrologues.length > 0) {
          // 换一批：在当前候选池里按 2 条步进轮转（duoduo randomSocialPrologue）
          const next = (this.data.prologueIndex + 2) % this.data.allPrologues.length;
          this.setData({ prologueIndex: next, prologues: this.pickPrologues(this.data.allPrologues, next), showPrologueSheet: true });
          return;
        }
        this.setData({
          allPrologues: pool,
          prologueIndex: 0,
          prologues: this.pickPrologues(pool, 0),
          showPrologueSheet: true,
        });
      } else if (!refresh) {
        this.setData({ prologues: [], allPrologues: [], showPrologueSheet: false });
      }
    } catch {
      // 拉取失败不展示浮层，不阻塞聊天
    } finally {
      if (this.data.peerAnonId === peerAnonId) this.setData({ prologueLoading: false });
    }
  },

  pickPrologues(pool: string[], start: number): string[] {
    if (pool.length === 0) return [];
    const a = pool[start % pool.length];
    const b = pool[(start + 1) % pool.length];
    return [a, b].filter((x): x is string => typeof x === 'string');
  },

  onRefreshPrologue() {
    if (this.data.prologueLoading) return;
    if (this.data.allPrologues.length > 0) {
      const next = (this.data.prologueIndex + 2) % this.data.allPrologues.length;
      this.setData({ prologueIndex: next, prologues: this.pickPrologues(this.data.allPrologues, next) });
      return;
    }
    void this.loadPrologue(this.data.peerAnonId, true);
  },

  // duoduo onClickPrologue：点击开场白追加到输入框（不替换已有内容）
  onClickPrologue(e: WechatMiniprogram.TouchEvent) {
    const content = e.currentTarget.dataset.content as string;
    if (!content) return;
    this.setData({ input: this.data.input + content });
  },

  closePrologueSheet() {
    this.setData({ showPrologueSheet: false });
  },

  parseResumeTarget(options: { matchId?: string; peerAnonId?: string }) {
    try {
      const matchId = decodeURIComponent(options.matchId ?? '').trim();
      const peerAnonId = decodeURIComponent(options.peerAnonId ?? '').trim();
      if (!peerAnonId) return null;
      return { matchId, peerAnonId };
    } catch {
      return null;
    }
  },

  // P8 会话列表入口：无 matchId 时用 view 意图打开（只查 ACTIVE 匹配，不产生握手副作用）
  async openDirectChat(peerAnonId: string) {
    wx.showLoading({ title: '正在进入聊天...', mask: true });
    try {
      const r = await startAnonAuthorChat(peerAnonId, 'view');
      if (!r.imCredential || !r.peerAnonId) throw new Error('会话不可用');
      await this.applyMatch(r);
      this.setData({ restoring: false });
      wx.hideLoading();
    } catch {
      wx.hideLoading();
      this.handleRestoreFailure('暂时无法打开对话');
    }
  },

  async restoreMatch(matchId: string, peerAnonId: string) {
    wx.showLoading({ title: '正在恢复对话...', mask: true });
    try {
      const result = await resumeAnonMatch(matchId);
      if (
        result.waiting ||
        result.matchId !== matchId ||
        result.peerAnonId !== peerAnonId ||
        !result.imCredential
      ) {
        throw new Error('匹配记录不一致');
      }
      await this.applyMatch(result);
      this.setData({ restoring: false });
      wx.hideLoading();
    } catch {
      wx.hideLoading();
      this.handleRestoreFailure();
    }
  },

  handleRestoreFailure(title = '该匹配已结束') {
    wx.showToast({ title, icon: 'none' });
    setTimeout(() => {
      if (getCurrentPages().length > 1) {
        wx.navigateBack();
      } else {
        wx.redirectTo({ url: '/pages/treehole/matches/index' });
      }
    }, 600);
  },

  async startMatch() {
    if (this.data.matching) return;
    this.setData({ matching: true });
    wx.showLoading({ title: '正在为您匹配...', mask: true });
    try {
      // waiting 时轮询重试（单用户测试或对方尚未入队时，自己会先入队等待）
      let r: MatchResp = await matchAnon();
      let retries = 0;
      while (r.waiting && retries < 5) {
        await new Promise((res) => setTimeout(res, 3000));
        r = await matchAnon();
        retries += 1;
      }
      if (r.waiting) {
        wx.showToast({ title: '暂无可用对象，稍后再试', icon: 'none' });
      } else if (r.imCredential && r.peerAnonId) {
        await this.applyMatch(r);
        wx.showToast({ title: '匹配成功', icon: 'success' });
      }
    } catch {
      /* toast */
    } finally {
      this.setData({ matching: false });
      wx.hideLoading();
    }
  },

  // P1-16 应用匹配结果（startMatch / skipPeer 共用）
  async applyMatch(r: MatchResp) {
    if (!r.imCredential || !r.peerAnonId) return;
    const matchKind = r.matchKind ?? 'RANDOM';
    this.setData({
      matched: true,
      matchId: r.matchId ?? '',
      peerAnonId: r.peerAnonId,
      matchKind,
      matchScore: r.matchScore ?? 0,
      matchedTags: r.matchedTags ?? [],
      peerTags: r.peerTags ?? [],
      expireAt: r.expireAt ?? '',
      expired: false,
      messages: [],
      peerReadAtMs: 0,
      prologues: [],
      allPrologues: [],
      prologueIndex: 0,
      showPrologueSheet: false,
      prologueLoading: false,
      peerNickname: '',
      peerAvatar: '',
      matchInfoCollapsed: false,
      barMode: 'input' as const,
      voiceMode: false,
      keyboardHeight: 0,
      inputFocus: false,
      navTitle: matchKind === 'DIRECT' ? '匿名聊天' : '随机匹配',
    });
    // 批2阶段5：DIRECT 会话导航标题显示对方昵称；RANDOM 复位默认标题
    if (matchKind === 'DIRECT') {
      wx.setNavigationBarTitle({ title: '匿名聊天' });
    } else {
      wx.setNavigationBarTitle({ title: '随机匹配' });
    }
    // P18-3 两种匹配都拉取对方昵称/头像（自定义导航中昵称 + 消息行头像）
    void this.loadPeerNickname(r.peerAnonId);
    this.startCountdown(r.expireAt ?? '');
    // 进入 1v1 聊天：清零对方会话未读（fire-and-forget，失败不阻塞）
    // P0-27 起后端同时落已读回执（对端 peerReadAt + WS 'read-update'）
    readAnonChat(r.peerAnonId).catch(() => {});
    // 批2阶段5：开场白多条浮层（拉取失败不展示，不阻塞聊天）
    void this.loadPrologue(r.peerAnonId);
    // 先退订上一次注册的监听，避免重新匹配时残留旧回调
    this.imMessageUnsubscribe?.();
    this.imMessageUnsubscribe = onMessage((m: WsMessage) => {
      if (m.type === 'msg' && m.fromId === this.data.peerAnonId) {
        if (m.msgType === 'system' || m.msgType === '3') {
          // P8 握手系统消息（TYPE=3：APPLY / PASS_APPLY）：居中系统提示，无同意/拒绝按钮
          const action = parseSystemAction(m.content ?? '');
          const createdAt = new Date(typeof m.ts === 'number' ? m.ts : Date.now()).toISOString();
          const messages = [
            ...this.data.messages,
            {
              fromId: m.fromId!,
              content: m.content ?? '',
              mine: false,
              type: 'system' as const,
              systemAction: action,
              systemText: systemDisplayText(action, false),
              needWarn: action === 'APPLY',
              displayTime: formatMessageTime(createdAt),
              createdAt,
              id: typeof m.id === 'string' ? m.id : undefined,
            },
          ];
          this.setData({ messages, scrollAnchor: `msg-${messages.length - 1}` });
        } else {
          const messages = [
            ...this.data.messages,
            {
              fromId: m.fromId!,
              content: m.content!,
              mine: false,
              type: m.msgType === 'image' ? ('image' as const) : m.msgType === 'voice' ? ('voice' as const) : ('text' as const),
              duration: m.msgType === 'voice' ? m.duration : undefined,
              voiceWidth: m.msgType === 'voice' ? getVoiceWidth(m.duration) : undefined,
              displayTime:
                typeof m.ts === 'number' && Number.isFinite(m.ts)
                  ? formatMessageTime(m.ts)
                  : '',
              createdAt:
                typeof m.ts === 'number' && Number.isFinite(m.ts)
                  ? new Date(m.ts).toISOString()
                  : undefined,
              id: typeof m.id === 'string' ? m.id : undefined,
            },
          ];
          this.setData({ messages, scrollAnchor: `msg-${messages.length - 1}` });
        }
        // P0-27 会话在前台即视为已读：收到消息即上报已读回执（fire-and-forget）
        readAnonChat(this.data.peerAnonId).catch(() => {});
      } else if (m.type === 'msg-revoke' && m.fromId === this.data.peerAnonId && m.messageId) {
        // 1v1 撤回实时同步：对方撤回消息时按 messageId 标记本地消息为已撤回
        const mid = m.messageId;
        this.setData({
          messages: this.data.messages.map((msg) =>
            msg.id === mid ? { ...msg, deleted: true, content: '[已撤回]' } : msg,
          ),
        });
      } else if (m.type === 'read-update' && m.peerId === this.data.peerAnonId && m.readAt) {
        // P0-27 已读回执：对端读到我的消息，刷新「已读」标记
        const readMs = new Date(m.readAt).getTime();
        if (Number.isFinite(readMs) && readMs > this.data.peerReadAtMs) {
          this.setData({ peerReadAtMs: readMs });
          this.applyReadState();
        }
      }
    });
    await connectIm(r.imCredential);
    await this.loadHistory();
  },

  // P1-17 限时聊天倒计时
  startCountdown(expireAtIso: string) {
    this.clearCountdown();
    if (!expireAtIso) return;
    const tick = () => {
      const remain = new Date(expireAtIso).getTime() - Date.now();
      if (remain <= 0) {
        this.setData({ remainingText: '已过期', expired: true });
        this.clearCountdown();
        wx.showToast({ title: '聊天已过期', icon: 'none' });
        return;
      }
      const h = Math.floor(remain / 3600000);
      const m = Math.floor((remain % 3600000) / 60000);
      const s = Math.floor((remain % 60000) / 1000);
      this.setData({
        remainingText: h > 0 ? `${h}时${m}分` : `${m}分${s}秒`,
      });
    };
    tick();
    this.countdownTimer = setInterval(tick, 1000);
  },

  clearCountdown() {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.clearCountdown();
    // P0-25 主题订阅解绑
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    // IM 消息监听退订
    this.imMessageUnsubscribe?.();
    this.imMessageUnsubscribe = null;
    // P1-18 停止录音/播放，释放资源
    if (this.activeRecordingId !== null) {
      this.recordShouldCancel = true;
      this.recordStopRequested = true;
      this.recorder?.stop();
    }
    if (this.audioCtx) {
      this.audioCtx.destroy();
      this.audioCtx = null;
    }
  },

  // P1-16 跳过/不喜欢当前匹配 + 重新匹配
  async skipPeer() {
    if (this.data.matching || !this.data.matchId) return;
    this.setData({ matching: true });
    wx.showLoading({ title: '正在为您重新匹配...', mask: true });
    try {
      let r: MatchResp = await skipAnonMatch(this.data.matchId);
      let retries = 0;
      while (r.waiting && retries < 5) {
        await new Promise((res) => setTimeout(res, 3000));
        r = await matchAnon();
        retries += 1;
      }
      if (r.waiting) {
        // 无新对象，回到未匹配状态
        this.setData({ matched: false, matchId: '', peerAnonId: '', matchKind: 'RANDOM', messages: [], peerReadAtMs: 0, prologues: [], allPrologues: [], prologueIndex: 0, showPrologueSheet: false, peerNickname: '', peerAvatar: '', navTitle: '随机匹配', matchInfoCollapsed: false, barMode: 'input' as const });
        wx.setNavigationBarTitle({ title: '随机匹配' });
        wx.showToast({ title: '暂无更多对象', icon: 'none' });
      } else {
        await this.applyMatch(r);
        wx.showToast({ title: '已为你匹配新对象', icon: 'success' });
      }
    } catch {
      wx.showToast({ title: '操作失败', icon: 'none' });
    } finally {
      this.setData({ matching: false });
      wx.hideLoading();
    }
  },

  // P0-14 历史拉取（含图片类型；P1-18 含语音类型+时长；P0-27 含 system 握手消息与已读回执）
  async loadHistory() {
    try {
      const resp = await listAnonMessages(this.data.peerAnonId);
      const me = getAnonId();
      const history: Msg[] = resp.list.map((m) => {
        if (m.type === 'system' || m.type === '3') {
          // P8 握手/系统消息（TYPE=3：新协议 `ACTION|||<anonId>`；旧消息 JSON/REJECT 渲染兼容）
          const action = parseSystemAction(m.content);
          const mine = m.fromId === me;
          return {
            id: m.id,
            fromId: m.fromId,
            content: m.content,
            mine,
            type: 'system' as const,
            systemAction: action,
            systemText: systemDisplayText(action, mine),
            needWarn: action === 'APPLY' && !mine,
            displayTime: formatMessageTime(m.createdAt),
            createdAt: m.createdAt,
          };
        }
        return {
          id: m.id,
          fromId: m.fromId,
          content: m.deleted ? '[已撤回]' : m.content,
          mine: m.fromId === me,
          type: m.type === 'image' ? ('image' as const) : m.type === 'voice' ? ('voice' as const) : ('text' as const),
          duration: m.type === 'voice' ? (m.duration ?? undefined) : undefined,
          voiceWidth: m.type === 'voice' ? getVoiceWidth(m.duration ?? undefined) : undefined,
          displayTime: formatMessageTime(m.createdAt),
          deleted: m.deleted,
          createdAt: m.createdAt,
        };
      });
      // P0-27 已读回执：历史响应带对端读到的最新时间
      const peerReadAtMs = resp.peerReadAt ? new Date(resp.peerReadAt).getTime() : 0;
      this.setData({
        messages: [...history, ...this.data.messages],
        peerReadAtMs: Number.isFinite(peerReadAtMs) ? peerReadAtMs : 0,
      });
      this.applyReadState();
      if (this.data.messages.length > 0) {
        this.setData({ scrollAnchor: `msg-${this.data.messages.length - 1}` });
      }
    } catch {
      /* ignore */
    }
  },

  // P0-27 依据 peerReadAtMs 重算各消息已读态：「已读」只标在自己最后一条可读消息上
  applyReadState() {
    const peerReadAtMs = this.data.peerReadAtMs;
    const messages = this.data.messages.map((m) => {
      const read =
        peerReadAtMs > 0 &&
        m.mine &&
        !m.deleted &&
        m.type !== 'system' &&
        !m.sending &&
        !m.sendFailed &&
        !!m.createdAt &&
        new Date(m.createdAt).getTime() <= peerReadAtMs;
      return { ...m, read, showReadTip: false };
    });
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m && m.mine && !m.deleted && m.type !== 'system' && !m.sending && !m.sendFailed) {
        if (m.read) m.showReadTip = true;
        break;
      }
    }
    this.setData({ messages });
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ input: e.detail.value });
  },

  // P18-3 textarea 行数变化（随行数增高，最多 5 行）
  onLineChange(e: WechatMiniprogram.CustomEvent<{ lineCount: number }>) {
    const raw = Number(e.detail?.lineCount ?? 1);
    const count = Math.min(5, Math.max(1, Number.isFinite(raw) ? raw : 1));
    if (count !== this.data.inputLines) this.setData({ inputLines: count });
  },

  // P18-3 键盘高度（adjust-position=false 时由底栏 padding-bottom 让位）
  onKeyboardHeight(e: WechatMiniprogram.CustomEvent<{ height: number }>) {
    const raw = Number(e.detail?.height ?? 0);
    const height = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    if (height !== this.data.keyboardHeight) this.setData({ keyboardHeight: height });
  },

  onInputFocus() {
    if (this.data.barMode !== 'input' || this.data.voiceMode) {
      this.setData({ barMode: 'input', voiceMode: false });
    }
    if (!this.data.inputFocus) this.setData({ inputFocus: true });
  },

  onInputBlur() {
    if (this.data.inputFocus) this.setData({ inputFocus: false });
  },

  // P18-3 表情面板（文字 emoji 列表，点击追加到输入框）
  toggleEmoji() {
    if (this.data.barMode === 'emoji') {
      this.setData({ barMode: 'input', inputFocus: true, keyboardHeight: 0 });
      return;
    }
    this.setData({ barMode: 'emoji', voiceMode: false, inputFocus: false, keyboardHeight: 0 });
  },

  onTapEmoji(e: WechatMiniprogram.TouchEvent) {
    const emoji = e.currentTarget.dataset.emoji as string;
    if (!emoji) return;
    this.setData({ input: this.data.input + emoji });
  },

  // P18-3 「+」更多面板（图片/拍摄，与键盘/表情/语音互斥）
  toggleMore() {
    if (this.data.barMode === 'more') {
      this.setData({ barMode: 'input', inputFocus: true, keyboardHeight: 0 });
      return;
    }
    this.setData({ barMode: 'more', voiceMode: false, inputFocus: false, keyboardHeight: 0 });
  },

  // P18-3 乐观发送：先本地插入「发送中」气泡，服务端返回后回填 id/时间
  appendOutgoingMessage(content: string, type: 'text' | 'image' | 'voice', extra?: Partial<Msg>): string {
    const localKey = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const createdAt = new Date().toISOString();
    const messages = [
      ...this.data.messages,
      {
        fromId: getAnonId(),
        content,
        mine: true,
        type,
        localKey,
        sending: true,
        displayTime: formatMessageTime(createdAt),
        createdAt,
        ...extra,
      } as Msg,
    ];
    this.setData({ messages, scrollAnchor: `msg-${messages.length - 1}` });
    return localKey;
  },

  settleOutgoingMessage(localKey: string, id: string, createdAt: string, content?: string, peerAnonId?: string) {
    if (peerAnonId && this.data.peerAnonId !== peerAnonId) return;
    const autoConsent = this.buildAutoConsentIfNeeded();
    const settled = this.data.messages.map((msg) =>
      msg.localKey === localKey
        ? {
            ...msg,
            id,
            content: content ?? msg.content,
            createdAt,
            displayTime: formatMessageTime(createdAt),
            sending: false,
            sendFailed: false,
          }
        : msg,
    );
    let messages = settled;
    if (autoConsent.length > 0) {
      const idx = settled.findIndex((msg) => msg.localKey === localKey);
      messages =
        idx >= 0
          ? [...settled.slice(0, idx), ...autoConsent, ...settled.slice(idx)]
          : [...settled, ...autoConsent];
    }
    this.setData({ messages, scrollAnchor: `msg-${messages.length - 1}` });
    this.applyReadState();
  },

  failOutgoingMessage(localKey: string) {
    this.setData({
      messages: this.data.messages.map((msg) =>
        msg.localKey === localKey ? { ...msg, sending: false, sendFailed: true } : msg,
      ),
    });
  },

  async send() {
    const c = this.data.input.trim();
    if (!c || !this.data.peerAnonId || this.data.sending) return;
    const peerAnonId = this.data.peerAnonId;
    this.setData({ sending: true, input: '', inputLines: 1 });
    const localKey = this.appendOutgoingMessage(c, 'text');
    try {
      const m = await sendAnonMessage(peerAnonId, c);
      this.settleOutgoingMessage(localKey, m.id, m.createdAt, undefined, peerAnonId);
    } catch {
      this.failOutgoingMessage(localKey);
      // P18-3 返工：发送失败且输入框仍为空时回填原文，避免弱网丢内容
      if (!this.data.input && this.data.peerAnonId === peerAnonId) {
        this.setData({ input: c, inputLines: Math.min(5, Math.max(1, c.split('\n').length)) });
      }
      wx.showToast({ title: '发送失败', icon: 'none' });
    } finally {
      this.setData({ sending: false });
    }
  },

  // P18-3 返工：失败文本消息点击重发（不要求用户重新输入）
  async retryFailedMessage(e: WechatMiniprogram.TouchEvent) {
    const localKey = e.currentTarget.dataset.key as string | undefined;
    if (!localKey || !this.data.peerAnonId || this.data.sending) return;
    const msg = this.data.messages.find((m) => m.localKey === localKey && m.sendFailed && m.type === 'text');
    if (!msg) return;
    const peerAnonId = this.data.peerAnonId;
    this.setData({
      sending: true,
      messages: this.data.messages.map((m) =>
        m.localKey === localKey ? { ...m, sending: true, sendFailed: false } : m,
      ),
    });
    try {
      const m = await sendAnonMessage(peerAnonId, msg.content);
      this.settleOutgoingMessage(localKey, m.id, m.createdAt, undefined, peerAnonId);
    } catch {
      this.failOutgoingMessage(localKey);
      wx.showToast({ title: '发送失败', icon: 'none' });
    } finally {
      this.setData({ sending: false });
    }
  },

  // P0-14 发送图片消息：选图 -> 上传(anon) -> 存 + WS 转发（P18-3 支持更多面板 sourceType）
  async sendImage(e?: WechatMiniprogram.TouchEvent | string) {
    if (!this.data.peerAnonId || this.data.sending) return;
    let sourceType: Array<'album' | 'camera'> = ['album', 'camera'];
    const rawSource = typeof e === 'string' ? e : (e?.currentTarget?.dataset?.sourceType as string | undefined);
    if (rawSource === 'album' || rawSource === 'camera') sourceType = [rawSource];
    const peerAnonId = this.data.peerAnonId;
    this.setData({ barMode: 'input', inputFocus: false });
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType,
      success: async (res) => {
        const f = res.tempFiles[0];
        if (!f) return;
        this.setData({ sending: true });
        wx.showLoading({ title: '发送中...', mask: true });
        const localKey = this.appendOutgoingMessage(f.tempFilePath, 'image');
        try {
          const url = await uploadImage(f.tempFilePath, 'anon');
          const m = await sendAnonMessage(peerAnonId, url, 'image');
          this.settleOutgoingMessage(localKey, m.id, m.createdAt, url, peerAnonId);
        } catch {
          this.failOutgoingMessage(localKey);
          wx.showToast({ title: '发送失败', icon: 'none' });
        } finally {
          wx.hideLoading();
          this.setData({ sending: false });
        }
      },
    });
  },

  previewImage(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string;
    if (url) wx.previewImage({ urls: [url] });
  },

  // ===== P1-18 语音消息 =====

  // 初始化录音管理器（单例；手动松开或满 60 秒都统一由 onStop 消费一次）
  initRecorder() {
    if (this.recorder) return;
    const recorder = wx.getRecorderManager();
    recorder.onStop((res) => {
      if (this.activeRecordingId === null || this.recordResultConsumed) return;
      this.recordResultConsumed = true;
      const shouldCancel = this.recordShouldCancel;
      this.activeRecordingId = null;
      this.recordStopRequested = false;
      this.recordShouldCancel = false;
      this.setData({ recording: false });
      if (shouldCancel) return;
      const rawSeconds = Math.round(res.duration / 1000);
      if (!res.tempFilePath || rawSeconds < 1) {
        wx.showToast({ title: '说话时间太短', icon: 'none' });
        return;
      }
      const secs = normalizeVoiceDuration(rawSeconds);
      void this.sendVoice(res.tempFilePath, secs);
    });
    recorder.onError(() => {
      this.activeRecordingId = null;
      this.recordStopRequested = false;
      this.recordShouldCancel = false;
      this.recordResultConsumed = true;
      this.setData({ recording: false });
      wx.showToast({ title: '录音失败，请检查麦克风权限', icon: 'none' });
    });
    this.recorder = recorder;
  },

  // 切换语音/键盘输入模式（P18-3 与表情/更多面板互斥）
  toggleVoiceMode() {
    if (this.data.barMode === 'voice') {
      this.setData({ voiceMode: false, barMode: 'input', inputFocus: true, keyboardHeight: 0 });
      return;
    }
    this.setData({ voiceMode: true, barMode: 'voice', inputFocus: false, keyboardHeight: 0 });
  },

  // 按住开始录音（最长 60s，mp3）
  startRecord() {
    if (
      this.data.expired ||
      this.data.sending ||
      this.data.recording ||
      this.activeRecordingId !== null
    ) {
      return;
    }
    if (!this.recorder) this.initRecorder();
    const recorder = this.recorder;
    if (!recorder) {
      wx.showToast({ title: '录音初始化失败', icon: 'none' });
      return;
    }
    this.recordingId += 1;
    this.activeRecordingId = this.recordingId;
    this.recordStopRequested = false;
    this.recordShouldCancel = false;
    this.recordResultConsumed = false;
    this.setData({ recording: true });
    recorder.start({
      duration: MAX_VOICE_SECONDS * 1000,
      format: 'mp3',
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
    });
  },

  // 松开发送
  stopRecord() {
    if (this.activeRecordingId === null || this.recordStopRequested) return;
    this.recordStopRequested = true;
    this.recorder?.stop();
  },

  // 上滑取消（松手在按钮外）
  cancelRecord() {
    if (this.activeRecordingId === null) return;
    this.recordShouldCancel = true;
    if (!this.recordStopRequested) {
      this.recordStopRequested = true;
      this.recorder?.stop();
    }
  },

  // 上传语音 -> 存消息 -> WS 转发（P18-3 乐观「发送中/发送失败」状态）
  async sendVoice(tempFilePath: string, secs: number) {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId || this.data.sending) return;
    const duration = normalizeVoiceDuration(secs);
    this.setData({ sending: true });
    wx.showLoading({ title: '发送中...', mask: true });
    const localKey = this.appendOutgoingMessage(tempFilePath, 'voice', {
      duration,
      voiceWidth: getVoiceWidth(duration),
    });
    try {
      const url = await uploadVoice(tempFilePath);
      const m = await sendAnonMessage(peerAnonId, url, 'voice', duration);
      this.settleOutgoingMessage(localKey, m.id, m.createdAt, url, peerAnonId);
    } catch {
      this.failOutgoingMessage(localKey);
      wx.showToast({ title: '发送失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ sending: false });
    }
  },

  // 播放语音（InnerAudioContext 单例，再点同一条停止）
  playVoice(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string;
    const idx = Number(e.currentTarget.dataset.idx);
    if (!url) return;
    if (this.audioCtx && this.data.playingIdx === idx) {
      this.audioCtx.stop();
      this.audioCtx.destroy();
      this.audioCtx = null;
      this.setData({ playingIdx: -1 });
      return;
    }
    if (this.audioCtx) {
      this.audioCtx.destroy();
      this.audioCtx = null;
    }
    const ctx = wx.createInnerAudioContext();
    ctx.src = url;
    ctx.onEnded(() => {
      this.setData({ playingIdx: -1 });
      ctx.destroy();
      if (this.audioCtx === ctx) this.audioCtx = null;
    });
    ctx.onError(() => {
      this.setData({ playingIdx: -1 });
      ctx.destroy();
      if (this.audioCtx === ctx) this.audioCtx = null;
      wx.showToast({ title: '播放失败', icon: 'none' });
    });
    this.audioCtx = ctx;
    this.setData({ playingIdx: idx });
    ctx.play();
  },

  // 1v1 撤回：长按自己消息弹确认（实时同步由后端 chat.service.revokeMessage 1v1 forward 完成，对方收 msg-revoke 自动标记）
  onMsgLongPress(e: WechatMiniprogram.TouchEvent) {
    const idx = Number(e.currentTarget.dataset.idx);
    const msg = this.data.messages[idx];
    if (!msg || !msg.mine || msg.deleted || !msg.id || msg.sending || msg.sendFailed) return;
    wx.showModal({
      title: '撤回消息',
      content: '确定撤回这条消息？',
      success: async (r) => {
        if (r.confirm && msg.id) {
          try {
            await revokeAnonChatMessage(this.data.matchId || this.data.peerAnonId, msg.id);
            this.setData({
              messages: this.data.messages.map((m) =>
                m.id === msg.id ? { ...m, deleted: true, content: '[已撤回]' } : m,
              ),
            });
          } catch (err) {
            // 显示后端具体消息（如 40004「只能撤回 X 分钟内的消息」），便于前端解释原因
            wx.showToast({ title: (err as { message?: string })?.message ?? '撤回失败', icon: 'none' });
          }
        }
      },
    });
  },

  // P0-16 拉黑对方：屏蔽后互相隔离（广场/匹配/聊天），拉黑即离场
  blockPeer() {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId) return;
    wx.showModal({
      title: '屏蔽对方',
      content: '屏蔽后将互相看不到帖子、不再匹配、不能聊天。',
      confirmText: '屏蔽',
      confirmColor: '#E63946',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await blockAnon(peerAnonId);
          wx.showToast({ title: '已屏蔽', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 600);
        } catch {
          /* toast */
        }
      },
    });
  },

  // ===== P8 私聊握手（duoduo TYPE=3：无同意/拒绝按钮，直接回复即自动同意）=====

  // P13 举报提醒（duoduo needWarn）+ 对方消息长按举报：统一举报原因弹层
  openReportSheet(title: string) {
    if (!this.data.peerAnonId) return;
    const sheet = this.selectComponent('#reportSheet') as unknown as ReportSheetInstance | null;
    if (sheet) void sheet.open({ title });
  },

  onReportUser() {
    this.openReportSheet('举报用户');
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: e.detail.visible === true });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<ReportSubmitDetail>) {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId) return;
    try {
      await reportAnonChat(peerAnonId, e.detail);
      wx.showToast({ title: '举报成功', icon: 'none' });
    } catch {
      /* toast */
    }
  },

  // 构造本地系统提示（不落库）：自己视角补齐服务端自动落库的 PASS_APPLY
  buildLocalSystem(action: SystemAction, mine: boolean): Msg {
    const createdAt = new Date().toISOString();
    return {
      fromId: mine ? getAnonId() : this.data.peerAnonId,
      content: `${action}|||`,
      mine,
      type: 'system' as const,
      systemAction: action,
      systemText: systemDisplayText(action, mine),
      displayTime: formatMessageTime(createdAt),
      createdAt,
    };
  },

  // 若最近一条握手是「对端 APPLY 待处理」，本次发送会触发服务端自动 PASS_APPLY；
  // 本地补一条自己视角的系统提示保持视图一致。
  buildAutoConsentIfNeeded(): Msg[] {
    const msgs = this.data.messages;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (!m || m.type !== 'system') continue;
      if (m.systemAction === 'APPLY' && !m.mine) return [this.buildLocalSystem('PASS_APPLY', true)];
      return [];
    }
    return [];
  },
});
