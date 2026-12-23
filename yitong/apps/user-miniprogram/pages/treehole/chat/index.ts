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
  passAnonChatApply,
  rejectAnonChatApply,
  getAnonChatPrologue,
  getAnonAuthor,
  type MatchResp,
} from '../../../services/treehole';
import { connectIm, onMessage, type WsMessage } from '../../../services/im';
import { uploadImage, uploadVoice } from '../../../services/upload';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';

// P0-27 私聊握手动作（后端 ChatMessage type='system' 的 content JSON action 字段）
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
  systemAction?: SystemAction | null; // P0-27 system 消息动作（APPLY/PASS_APPLY/REJECT）
  systemText?: string; // P0-27 system 消息展示文案
  handled?: boolean; // P0-27 APPLY 卡片已处理（同意/拒绝按钮消失）
  read?: boolean; // P0-27 自己这条消息已被对方读
  showReadTip?: boolean; // P0-27 仅最后一条自己的可读消息显示「已读」
}

const MAX_VOICE_SECONDS = 60;

// P0-27 解析 system 消息 content（后端 JSON.stringify({action})）
function parseSystemAction(content: string): SystemAction | null {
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

// P0-27 system 卡片文案（duoduo chatDetail 语义：APPLY 对方视角带操作，PASS_APPLY 双方一致）
function systemDisplayText(action: SystemAction | null, mine: boolean): string {
  if (action === 'APPLY') return mine ? '已发送私聊申请，等待对方处理' : '对方申请与你私聊';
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
    sending: false,
    // P1-18 语音消息
    voiceMode: false,
    recording: false,
    playingIdx: -1,
    // P0-27 私聊握手 / 已读回执 / 开场白
    prologues: [] as string[], // 批2阶段5：输入栏上方开场白浮层多条候选
    showPrologueSheet: false, // 批2阶段5：开场白浮层显隐
    prologueLoading: false, // 批2阶段5：开场白加载/换一批中
    peerNickname: '', // 批2阶段5：DIRECT 会话对方昵称（导航标题）
    peerReadAtMs: 0, // 对端读到自己的时间（ms；0=未读）
    applyHandling: false, // APPLY 卡片 同意/拒绝 处理中
    scrollAnchor: '', // 几何隔离骨架：scroll-view 滚动锚点（新消息落底）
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
    const hasResumeParams = Boolean(options.matchId || options.peerAnonId);
    const resumeTarget = this.parseResumeTarget(options);
    this.setData({ pageReady: true, restoring: hasResumeParams });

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
      await this.restoreMatch(resumeTarget.matchId, resumeTarget.peerAnonId);
    }
  },

  // 批2阶段5：DIRECT 直聊导航标题显示对方昵称（onLoad / onShow 都兜底刷新）
  onShow() {
    if (this.data.matched && this.data.matchKind === 'DIRECT') {
      this.applyDirectNavTitle();
    }
  },

  applyDirectNavTitle() {
    if (this.data.matchKind === 'DIRECT') {
      wx.setNavigationBarTitle({ title: this.data.peerNickname || '匿名聊天' });
    }
  },

  // 批2阶段5：拉取对方匿名昵称（DIRECT 会话标题用；失败兜底「匿名聊天」）
  async loadPeerNickname(peerAnonId: string) {
    try {
      const author = await getAnonAuthor(peerAnonId);
      if (this.data.peerAnonId !== peerAnonId) return;
      this.setData({ peerNickname: author.nickname });
      this.applyDirectNavTitle();
    } catch {
      if (this.data.peerAnonId === peerAnonId) this.applyDirectNavTitle();
    }
  },

  // 批2阶段5：开场白多条兼容解析（prologues 缺失时回退 [prologue]）
  async loadPrologue(peerAnonId: string, refresh = false) {
    if (!peerAnonId || this.data.prologueLoading) return;
    this.setData({ prologueLoading: true });
    try {
      const p = await getAnonChatPrologue(peerAnonId);
      if (this.data.peerAnonId !== peerAnonId) return;
      const list = Array.isArray(p.prologues)
        ? p.prologues.filter((s) => typeof s === 'string' && s.trim().length > 0)
        : p.prologue
          ? [p.prologue]
          : [];
      if (list.length > 0) {
        this.setData({ prologues: list, showPrologueSheet: true });
      } else if (!refresh) {
        this.setData({ prologues: [], showPrologueSheet: false });
      }
    } catch {
      // 拉取失败不展示浮层，不阻塞聊天
    } finally {
      if (this.data.peerAnonId === peerAnonId) this.setData({ prologueLoading: false });
    }
  },

  onRefreshPrologue() {
    if (this.data.prologueLoading) return;
    void this.loadPrologue(this.data.peerAnonId, true);
  },

  onClickPrologue(e: WechatMiniprogram.TouchEvent) {
    const content = e.currentTarget.dataset.content as string;
    if (!content) return;
    this.setData({ input: content, showPrologueSheet: false });
  },

  closePrologueSheet() {
    this.setData({ showPrologueSheet: false });
  },

  parseResumeTarget(options: { matchId?: string; peerAnonId?: string }) {
    try {
      const matchId = decodeURIComponent(options.matchId ?? '').trim();
      const peerAnonId = decodeURIComponent(options.peerAnonId ?? '').trim();
      return matchId && peerAnonId ? { matchId, peerAnonId } : null;
    } catch {
      return null;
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
    this.setData({
      matched: true,
      matchId: r.matchId ?? '',
      peerAnonId: r.peerAnonId,
      matchKind: r.matchKind ?? 'RANDOM',
      matchScore: r.matchScore ?? 0,
      matchedTags: r.matchedTags ?? [],
      peerTags: r.peerTags ?? [],
      expireAt: r.expireAt ?? '',
      expired: false,
      messages: [],
      peerReadAtMs: 0,
      prologues: [],
      showPrologueSheet: false,
      prologueLoading: false,
      peerNickname: '',
    });
    // 批2阶段5：DIRECT 会话导航标题显示对方昵称；RANDOM 复位默认标题
    if (this.data.matchKind === 'DIRECT') {
      wx.setNavigationBarTitle({ title: '匿名聊天' });
      void this.loadPeerNickname(r.peerAnonId);
    } else {
      wx.setNavigationBarTitle({ title: '随机匹配' });
    }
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
        if (m.msgType === 'system') {
          // P0-27 握手系统消息（APPLY / PASS_APPLY / REJECT）：居中系统卡片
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
        this.setData({ matched: false, matchId: '', peerAnonId: '', matchKind: 'RANDOM', messages: [], peerReadAtMs: 0, prologues: [], showPrologueSheet: false, peerNickname: '' });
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
        if (m.type === 'system') {
          // P0-27 握手/系统消息卡片（content 为 {action} JSON）
          const action = parseSystemAction(m.content);
          return {
            id: m.id,
            fromId: m.fromId,
            content: m.content,
            mine: m.fromId === me,
            type: 'system' as const,
            systemAction: action,
            systemText: systemDisplayText(action, m.fromId === me),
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
        !!m.createdAt &&
        new Date(m.createdAt).getTime() <= peerReadAtMs;
      return { ...m, read, showReadTip: false };
    });
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m && m.mine && !m.deleted && m.type !== 'system') {
        if (m.read) m.showReadTip = true;
        break;
      }
    }
    this.setData({ messages });
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ input: e.detail.value });
  },

  async send() {
    const c = this.data.input.trim();
    if (!c || !this.data.peerAnonId || this.data.sending) return;
    const peerAnonId = this.data.peerAnonId;
    this.setData({ sending: true });
    try {
      const m = await sendAnonMessage(peerAnonId, c);
      const messages = [
        ...this.data.messages,
        {
          fromId: getAnonId(),
          content: c,
          mine: true,
          type: 'text' as const,
          id: m.id,
          displayTime: formatMessageTime(m.createdAt),
          createdAt: m.createdAt,
        },
      ];
      this.setData({ messages, input: '', scrollAnchor: `msg-${messages.length - 1}` });
    } catch {
      wx.showToast({ title: '发送失败', icon: 'none' });
    } finally {
      this.setData({ sending: false });
    }
  },

  // P0-14 发送图片消息：选图 -> 上传(anon) -> 存 + WS 转发
  async sendImage() {
    if (!this.data.peerAnonId || this.data.sending) return;
    const peerAnonId = this.data.peerAnonId;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: async (res) => {
        const f = res.tempFiles[0];
        if (!f) return;
        this.setData({ sending: true });
        wx.showLoading({ title: '发送中...', mask: true });
        try {
          const url = await uploadImage(f.tempFilePath, 'anon');
          const m = await sendAnonMessage(peerAnonId, url, 'image');
          const messages = [
            ...this.data.messages,
            {
              fromId: getAnonId(),
              content: url,
              mine: true,
              type: 'image' as const,
              id: m.id,
              displayTime: formatMessageTime(m.createdAt),
              createdAt: m.createdAt,
            },
          ];
          this.setData({ messages, scrollAnchor: `msg-${messages.length - 1}` });
        } catch {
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

  // 切换语音/键盘输入模式
  toggleVoiceMode() {
    this.setData({ voiceMode: !this.data.voiceMode });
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

  // 上传语音 -> 存消息 -> WS 转发
  async sendVoice(tempFilePath: string, secs: number) {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId || this.data.sending) return;
    const duration = normalizeVoiceDuration(secs);
    this.setData({ sending: true });
    wx.showLoading({ title: '发送中...', mask: true });
    try {
      const url = await uploadVoice(tempFilePath);
      const m = await sendAnonMessage(peerAnonId, url, 'voice', duration);
      const messages = [
        ...this.data.messages,
        {
          fromId: getAnonId(),
          content: url,
          mine: true,
          type: 'voice' as const,
          duration,
          voiceWidth: getVoiceWidth(duration),
          id: m.id,
          displayTime: formatMessageTime(m.createdAt),
          createdAt: m.createdAt,
        },
      ];
      this.setData({ messages, scrollAnchor: `msg-${messages.length - 1}` });
    } catch {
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
    if (!msg || !msg.mine || msg.deleted || !msg.id) return;
    wx.showModal({
      title: '撤回消息',
      content: '确定撤回这条消息？',
      success: async (r) => {
        if (r.confirm && msg.id) {
          try {
            await revokeAnonChatMessage(this.data.matchId, msg.id);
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

  // ===== P0-27 私聊握手（APPLY 卡片操作）=====

  // 同意对方的私聊申请：后端落 PASS_APPLY + 建 DIRECT 匹配（双方会话解锁）
  async onAcceptApply() {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId || this.data.applyHandling) return;
    this.setData({ applyHandling: true });
    try {
      await passAnonChatApply(peerAnonId);
      this.markApplyHandled();
      this.appendLocalSystem('PASS_APPLY', true);
      wx.showToast({ title: '已同意私聊', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: (err as { message?: string })?.message ?? '操作失败', icon: 'none' });
    } finally {
      this.setData({ applyHandling: false });
    }
  },

  // 拒绝对方的私聊申请：后端落 REJECT（不建匹配，对方发送仍被拦）
  async onRejectApply() {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId || this.data.applyHandling) return;
    this.setData({ applyHandling: true });
    try {
      await rejectAnonChatApply(peerAnonId);
      this.markApplyHandled();
      this.appendLocalSystem('REJECT', true);
      wx.showToast({ title: '已拒绝私聊申请', icon: 'none' });
    } catch (err) {
      wx.showToast({ title: (err as { message?: string })?.message ?? '操作失败', icon: 'none' });
    } finally {
      this.setData({ applyHandling: false });
    }
  },

  // APPLY 卡片处理完（同意/拒绝）：按钮消失
  markApplyHandled() {
    this.setData({
      messages: this.data.messages.map((m) =>
        m.type === 'system' && m.systemAction === 'APPLY' && !m.mine ? { ...m, handled: true } : m,
      ),
    });
  },

  // 本地追加握手结果卡片（后端只把系统消息推给对端，自己这边补一条保持视图一致）
  appendLocalSystem(action: SystemAction, mine: boolean) {
    const createdAt = new Date().toISOString();
    const messages = [
      ...this.data.messages,
      {
        fromId: mine ? getAnonId() : this.data.peerAnonId,
        content: JSON.stringify({ action }),
        mine,
        type: 'system' as const,
        systemAction: action,
        systemText: systemDisplayText(action, mine),
        displayTime: formatMessageTime(createdAt),
        createdAt,
      },
    ];
    this.setData({ messages, scrollAnchor: `msg-${messages.length - 1}` });
  },
});
