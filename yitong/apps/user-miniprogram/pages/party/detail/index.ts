import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  connectIm,
  getImToken,
  joinRoom,
  leaveRoom,
  onRoomMessage,
  type WsMessage,
} from '../../../services/im';
import {
  createPartyComment,
  createPartySupplement,
  deletePartyComment,
  deletePartySupplement,
  disbandParty,
  exitParty,
  expelPartyMember,
  getPartyDetail,
  getPartyMeta,
  joinParty,
  listPartyChat,
  listPartyComments,
  refreshParty,
  reportParty,
  sendPartyChat,
  startParty,
  updatePartySupplement,
  type PartyChatMessageVo,
  type PartyCommentVo,
  type PartyConfigVo,
  type PartyDetailVo,
  type PartyProfileCardVo,
  type PartySeatVo,
} from '../../../services/party';
import { uploadImage } from '../../../services/upload';
import { getSharePosterQrcode } from '../../../services/confession';
import { reportShareTask } from '../../../services/points';
import {
  drawPartyPoster,
  planPartyPosterHeight,
  resolvePosterCanvas,
  resolvePosterPalette,
  resolvePosterQrFile,
  showPosterActionSheet,
  type PartyPosterInput,
  type PosterHost,
} from '../../../utils/poster';
import type { ReportSheetInstance, ReportSubmitDetail } from '../../../services/report';

interface CardDisplay extends PartyProfileCardVo {
  avatarText: string;
  genderSymbol: string;
}

interface AtItem {
  userId: string;
  nickname: string;
  seatText: string;
  avatarUrl: string | null;
  avatarText: string;
}

// P27 局内多条内容流：首条为发起内容，后续为局长/管理员发布的「补充」（含作者/时间/可管理标记）
interface PartyContentBlock {
  key: string;
  content: string;
  images: string[];
  timeText: string;
  isSupplement: boolean;
  supplementId: string;
  authorNickname: string;
  authorAvatarUrl: string | null;
  hasAvatar: boolean;
  authorAvatarText: string;
  canManage: boolean;
}

const MAX_SUPPLEMENT_LEN = 500;
const MAX_SUPPLEMENTS = 20;

function isPlatformAdmin(): boolean {
  try {
    const app = getApp<AppInstance>();
    return app.globalData.adminAccess?.isPlatform === true;
  } catch {
    return false;
  }
}

const DEFAULT_CONFIG: PartyConfigVo = {
  publishCost: 10,
  extraCost: 20,
  refreshCost: 50,
  earlyLeaveCost: 100,
  leaveFreeHours: 24,
};

function errCodeOf(e: unknown): number {
  if (e && typeof e === 'object' && 'code' in e) {
    const code = (e as { code?: unknown }).code;
    return typeof code === 'number' ? code : 0;
  }
  return 0;
}

function avatarTextOf(name: string | null | undefined): string {
  const t = (name ?? '').trim();
  return t ? t.slice(0, 1) : '朵';
}

function genderSymbolOf(gender: string | null | undefined): string {
  if (gender === 'male') return '♂';
  if (gender === 'female') return '♀';
  return '';
}

// P24-04 小程序码 scene：y=<partyId>（兼容 id/partyId），URL 解码后取值
function parsePartyScene(scene?: string): string {
  if (!scene) return '';
  let raw = scene;
  try {
    raw = decodeURIComponent(scene);
  } catch {
    raw = scene;
  }
  const match = /^(?:y|id|partyId)=([A-Za-z0-9_-]{1,28})$/.exec(raw);
  return match ? match[1] ?? '' : '';
}

function buildPartyPosterInput(d: PartyDetailVo, stateText: string): PartyPosterInput {
  return {
    content: d.content,
    images: d.images ?? [],
    tagName: d.tagName,
    locationName: d.locationName,
    memberCount: d.memberCount,
    total: d.total,
    hostName: d.hostCard?.nickname ?? '',
    hostAvatarUrl: d.hostCard?.avatarUrl ?? null,
    stateText: stateText || '',
  };
}

Page({
  data: {
    ...themePageInitData(),
    id: '',
    myUid: '',
    detail: null as PartyDetailVo | null,
    config: DEFAULT_CONFIG,
    comments: [] as PartyCommentVo[],
    chatMessages: [] as PartyChatMessageVo[],
    chatCursor: null as string | null,
    chatHasMore: false,
    chatLoading: false,
    commentsLoading: false,
    tab: 'public' as 'public' | 'private',
    stateText: '',
    hostAvatarText: '朵',
    hostGenderSymbol: '',
    joinGuideText: '',
    exitGuideText: '',
    refreshTip: '',
    contentBlocks: [] as PartyContentBlock[],
    canManageSupplements: false,
    supplementCount: 0,
    supplementLimit: MAX_SUPPLEMENTS,
    supplementMaxLen: MAX_SUPPLEMENT_LEN,
    supplementLimitReached: false,
    showSupplementModal: false,
    supplementModalMode: 'create' as 'create' | 'edit',
    supplementTargetId: '',
    supplementContent: '',
    supplementLen: 0,
    supplementSubmitting: false,
    showRefreshModal: false,
    refreshModalBusy: false,
    sendPlaceholder: '在此输入公开讨论内容',
    chatModeText: '群聊·数字提醒',
    chatModeHint: '数字提醒：新消息按未读条数展示',
    inputValue: '',
    inputFocus: false,
    sending: false,
    replyRootId: '',
    replyUserId: '',
    replyNickname: '',
    replyContent: '',
    replyImagePath: '',
    atNickname: '',
    showAtList: false,
    atList: [] as AtItem[],
    showPersonalCard: false,
    cardInfo: null as CardDisplay | null,
    cardSeatNo: -1,
    cardCanExpel: false,
    scrollInto: '',
    selectedSeatNo: -1,
    showMini: false,
    showOperation: false,
    reportSheetVisible: false, // P13：举报弹层打开时隐藏底部原生输入区
    posterCanvasWidth: 375, // P24-04 攒局分享海报离屏画布
    posterCanvasHeight: 500,
  },

  themeUnsubscribe: null as (() => void) | null,
  destroyed: false,
  realtimeReady: false,
  pollTimer: 0 as unknown as number,
  wsHandler: null as ((m: WsMessage) => void) | null,
  pendingHostCard: false,
  posterBusy: false,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    // P24-04 小程序码扫描进入时 scene 为 y=<partyId>（URL 编码），与 id/partyId 兼容
    const id = query.id || query.partyId || parsePartyScene(query.scene) || '';
    const tab = query.tab === 'private' ? 'private' : 'public';
    this.pendingHostCard = query.hostCard === '1';
    this.setData({ id, tab });
  },

  onUnload() {
    this.destroyed = true;
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    this.teardownRealtime();
  },

  onHide() {
    this.stopPolling();
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    this.setData({ myUid: app.globalData.user?.id ?? '' });
    if (this.data.showPersonalCard) this.closeCard();
    if (this.data.showOperation || this.data.showAtList) {
      this.setData({ showOperation: false, showAtList: false });
    }
    if (!this.data.id) return;
    await this.reloadDetail();
  },

  async reloadDetail() {
    try {
      const [detail, meta] = await Promise.all([
        getPartyDetail(this.data.id),
        getPartyMeta().catch(() => ({ tags: [], config: DEFAULT_CONFIG })),
      ]);
      this.applyDetail(detail, meta.config);
      await this.loadComments();
      // P18-6：列表页点局长名 → 详情加载完成后自动打开局长资料卡
      if (this.pendingHostCard) {
        this.pendingHostCard = false;
        if (detail.hostCard) this.openCard(detail.hostCard, 0);
      }
      if (detail.isIn && detail.state !== 'DISBANDED') {
        this.setupRealtime();
        if (this.data.tab === 'private') await this.loadChat(true);
        this.startPolling();
      }
    } catch (e) {
      if (errCodeOf(e) === 72001) {
        setTimeout(() => wx.navigateBack(), 900);
      }
    }
  },

  applyDetail(detail: PartyDetailVo, config: PartyConfigVo) {
    const stateText = detail.state === 'OPEN' ? '进行中' : detail.state === 'START' ? '已开始' : '已解散';
    const atList: AtItem[] = detail.members
      .filter((m) => m.hasSeat && !m.isMe && m.userId)
      .map((m) => ({
        userId: m.userId as string,
        nickname: m.nickname ?? '局内成员',
        seatText: m.seatText,
        avatarUrl: m.avatarUrl,
        avatarText: m.avatarText,
      }));
    const joinGuideText = `● 确认入局则代表你与局长和其他成员建立契约，请慎重！\n● 入局状态及个人资料仅对局长和其他组员开放\n● 入局后可以进行局内私聊\n● 入局后${config.leaveFreeHours}小时内退局，将会扣除${config.earlyLeaveCost}校园豆`;
    const exitGuideText = `● 入局${config.leaveFreeHours}小时内退局将自动扣除${config.earlyLeaveCost}校园豆\n● 多次恶意退局可能会受到封禁\n● 局内成员在线下活动有违规违法等行为可以保留证据进行举报`;
    const refreshTip = `继续擦亮将消耗 ${config.refreshCost} 校园豆，每日最多擦亮三次（当前第 ${detail.refreshCount + 1} 次）`;
    const supplementTotal = (detail.supplements ?? []).length;
    const canManageSupplements =
      detail.state !== 'DISBANDED' && (detail.isHost === true || isPlatformAdmin());
    const contentBlocks: PartyContentBlock[] = [
      {
        key: 'main',
        content: detail.content ?? '',
        images: detail.images ?? [],
        timeText: '',
        isSupplement: false,
        supplementId: '',
        authorNickname: '',
        authorAvatarUrl: null,
        hasAvatar: false,
        authorAvatarText: '',
        canManage: false,
      },
    ];
    (detail.supplements ?? []).forEach((sup, index) => {
      const supContent = sup.content ?? '';
      const supImages = sup.images ?? [];
      if (!supContent.trim() && supImages.length === 0) return;
      const authorNickname = sup.authorNickname || '局长';
      contentBlocks.push({
        key: sup.id || `supplement-${index}`,
        content: supContent,
        images: supImages,
        timeText: sup.timeText || '',
        isSupplement: true,
        supplementId: sup.id || '',
        authorNickname,
        authorAvatarUrl: sup.authorAvatarUrl ?? null,
        hasAvatar: !!sup.authorAvatarUrl,
        authorAvatarText: avatarTextOf(authorNickname),
        canManage: canManageSupplements,
      });
    });
    const tab = this.data.tab === 'private' && !detail.isIn ? 'public' : this.data.tab;
    // P24-07b 详情形态提示按用户级 chatForm 展示（旧 detail.chatMode 仅兼容）
    const chatForm = detail.chatForm === 'DOT' ? 'DOT' : detail.chatForm === 'NONE' ? 'NONE' : 'NUM';
    this.setData({
      detail,
      config,
      stateText,
      atList,
      joinGuideText,
      exitGuideText,
      refreshTip,
      contentBlocks,
      canManageSupplements,
      supplementCount: supplementTotal,
      supplementLimitReached: supplementTotal >= MAX_SUPPLEMENTS,
      hostAvatarText: avatarTextOf(detail.hostCard.nickname),
      hostGenderSymbol: genderSymbolOf(detail.hostCard.gender),
      chatModeText:
        chatForm === 'DOT' ? '群聊·红点提醒' : chatForm === 'NONE' ? '群聊·不提示' : '群聊·数字提醒',
      chatModeHint:
        chatForm === 'DOT'
          ? '红点提醒：有新消息时显示红点，不显示具体条数'
          : chatForm === 'NONE'
            ? '不提示：有新消息时不显示红点和条数'
            : '数字提醒：新消息按未读条数展示',
      tab,
      sendPlaceholder: this.placeholderFor(tab),
      showMini: detail.state === 'START',
    });
    if (!detail.isIn || detail.state === 'DISBANDED') {
      this.teardownRealtime();
    }
  },

  placeholderFor(tab: 'public' | 'private'): string {
    if (tab === 'private') return '在此输入局内私聊内容';
    return this.data.replyNickname ? `回复 @${this.data.replyNickname}` : '在此输入公开讨论内容';
  },

  // ===== 局内私聊实时 + 轮询兜底 =====

  async setupRealtime() {
    if (this.realtimeReady || !this.data.id) return;
    this.realtimeReady = true;
    const app = getApp<AppInstance>();
    try {
      const cred = await getImToken(app);
      await connectIm(cred);
      joinRoom(`group:party-${this.data.id}`);
      const handler = (m: WsMessage) => {
        if (m.type !== 'room-msg' || m.roomId !== `group:party-${this.data.id}` || !m.fromId) return;
        this.appendIncomingMessage(m);
      };
      this.wsHandler = handler;
      onRoomMessage(handler);
    } catch {
      /* WS 失败不影响 HTTP 轮询 */
    }
  },

  appendIncomingMessage(m: WsMessage) {
    if (this.destroyed || !m.fromId) return;
    const msgId = m.id ?? `ws_${m.ts ?? Date.now()}_${m.fromId}`;
    if (this.data.chatMessages.some((item) => item.id === msgId)) return;
    const seat = this.data.detail?.members.find((s) => s.userId === m.fromId);
    const msgType = m.msgType === 'image' ? 'image' : m.msgType === 'system' ? 'system' : 'text';
    const createdAt = m.ts ? new Date(m.ts).toISOString() : new Date().toISOString();
    const isMine = m.fromId === this.data.myUid;
    const message: PartyChatMessageVo = {
      id: msgId,
      fromId: m.fromId,
      content: m.content ?? '',
      type: msgType,
      createdAt,
      timeText: '刚刚',
      nickname: isMine ? '我' : (seat?.nickname ?? '局内成员'),
      avatarUrl: isMine ? null : (seat?.avatarUrl ?? null),
      avatarText: seat?.avatarText ?? avatarTextOf(seat?.nickname),
      seatText: seat?.seatText ?? '',
      isMine,
      isHost: this.data.detail?.hostId === m.fromId,
    };
    this.setData({
      chatMessages: [...this.data.chatMessages, message],
      scrollInto: `msg-${msgId}`,
    });
  },

  teardownRealtime() {
    this.stopPolling();
    if (this.realtimeReady && this.data.id) {
      leaveRoom(`group:party-${this.data.id}`);
    }
    this.realtimeReady = false;
    this.wsHandler = null;
  },

  startPolling() {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      if (this.data.tab === 'private' && this.data.detail?.isIn) void this.pollLatestChat();
    }, 4000) as unknown as number;
  },

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = 0;
    }
  },

  async pollLatestChat() {
    try {
      const res = await listPartyChat(this.data.id);
      const map = new Map<string, PartyChatMessageVo>();
      for (const m of this.data.chatMessages) map.set(m.id, m);
      for (const m of res.list) map.set(m.id, m);
      const merged = [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const last = merged[merged.length - 1];
      const prevLast = this.data.chatMessages[this.data.chatMessages.length - 1];
      const hasNew = !!last && (!prevLast || last.id !== prevLast.id);
      this.setData({
        chatMessages: merged,
        ...(hasNew ? { scrollInto: `msg-${last.id}` } : {}),
      });
    } catch {
      /* 轮询静默 */
    }
  },

  async loadChat(reset: boolean) {
    if (!this.data.id || this.data.chatLoading) return;
    this.setData({ chatLoading: true });
    try {
      const res = await listPartyChat(this.data.id, reset ? undefined : (this.data.chatCursor ?? undefined));
      let messages: PartyChatMessageVo[];
      if (reset) {
        messages = res.list;
      } else {
        const existingIds = new Set(this.data.chatMessages.map((m) => m.id));
        messages = [...res.list.filter((m) => !existingIds.has(m.id)), ...this.data.chatMessages];
      }
      const last = messages[messages.length - 1];
      this.setData({
        chatMessages: messages,
        chatCursor: res.nextCursor,
        chatHasMore: res.hasMore,
        ...(reset && last ? { scrollInto: `msg-${last.id}` } : {}),
      });
    } catch {
      /* toast */
    } finally {
      this.setData({ chatLoading: false });
    }
  },

  onChatScrollTop() {
    if (this.data.tab === 'private' && this.data.chatHasMore && !this.data.chatLoading) {
      void this.loadChat(false);
    }
  },

  // ===== 公开讨论 =====

  async loadComments() {
    if (!this.data.id) return;
    this.setData({ commentsLoading: true });
    try {
      const comments = await listPartyComments(this.data.id);
      this.setData({ comments });
    } catch {
      /* toast */
    } finally {
      this.setData({ commentsLoading: false });
    }
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = String(e.currentTarget.dataset.tab) === 'private' ? 'private' : 'public';
    if (tab === this.data.tab) return;
    if (tab === 'private' && !this.data.detail?.isIn) {
      wx.showToast({ title: '入局后可参与局内私聊', icon: 'none' });
      return;
    }
    this.setData({
      tab,
      sendPlaceholder: this.placeholderFor(tab),
      showAtList: false,
      replyRootId: '',
      replyUserId: '',
      replyNickname: '',
      replyContent: '',
    });
    if (tab === 'private') {
      void this.loadChat(true);
      this.startPolling();
    } else {
      this.stopPolling();
    }
  },

  onCommentTap(e: WechatMiniprogram.TouchEvent) {
    const type = String(e.currentTarget.dataset.commentType ?? 'first');
    const firstIndex = Number(e.currentTarget.dataset.firstIndex);
    const secondIndex = Number(e.currentTarget.dataset.secondIndex);
    const roots = this.data.comments;
    let target: PartyCommentVo | null = null;
    if (type === 'first') target = roots[firstIndex] ?? null;
    else {
      const root = roots[firstIndex];
      target = root?.replies?.[secondIndex] ?? null;
    }
    if (!target || target.deleted) return;
    const items = ['回复', '复制'];
    if (target.isMine) items.push('删除');
    wx.showActionSheet({
      itemList: items,
      success: (res) => {
        const action = items[res.tapIndex];
        if (action === '复制') {
          wx.setClipboardData({
            data: target!.content,
            success: () => wx.showToast({ title: '文本已复制', icon: 'none' }),
          });
        } else if (action === '删除') {
          wx.showModal({
            title: '删除评论',
            content: '确认删除这条评论？',
            success: (modal) => {
              if (!modal.confirm) return;
              void deletePartyComment(this.data.id, target!.id).then(() => {
                wx.showToast({ title: '删除成功', icon: 'none' });
                void this.loadComments();
              }).catch(() => undefined);
            },
          });
        } else if (action === '回复') {
          this.startReply(target);
        }
      },
    });
  },

  startReply(target: PartyCommentVo) {
    this.stopPolling();
    const rootId = target.rootId || target.id;
    this.setData({
      replyRootId: rootId,
      replyUserId: target.userId,
      replyNickname: target.nickname,
      replyContent: target.content,
      inputFocus: true,
      tab: 'public',
      sendPlaceholder: `回复 @${target.nickname}`,
      showAtList: false,
    });
  },

  clearReply() {
    this.setData({
      replyRootId: '',
      replyUserId: '',
      replyNickname: '',
      replyContent: '',
      sendPlaceholder: this.placeholderFor(this.data.tab),
    });
  },

  onPreviewCommentImage(e: WechatMiniprogram.TouchEvent) {
    const url = String(e.currentTarget.dataset.url ?? '');
    if (url) wx.previewImage({ current: url, urls: [url] });
  },

  // ===== 成员席位 / 资料卡 =====

  onSeatTap(e: WechatMiniprogram.TouchEvent) {
    const seatNo = Number(e.currentTarget.dataset.seat);
    const detail = this.data.detail;
    if (!detail) return;
    const seat = detail.members[seatNo];
    if (!seat) return;
    if (seat.hasSeat) {
      if (!detail.isIn && seatNo !== 0) return;
      const card = seat.card ?? (seatNo === 0 ? detail.hostCard : null);
      if (!card) return;
      this.openCard(card, seatNo);
      return;
    }
    if (!detail.flags.canJoin) {
      const tip = detail.missingTotal <= 0 ? '该局人已满' : detail.isIn ? '已在局中' : '当前不可加入';
      wx.showToast({ title: tip, icon: 'none' });
      return;
    }
    this.proceedJoin(seatNo);
  },

  onHostTap() {
    const detail = this.data.detail;
    if (!detail) return;
    this.openCard(detail.hostCard, 0);
  },

  openCard(card: PartyProfileCardVo, seatNo: number) {
    const detail = this.data.detail;
    const display: CardDisplay = {
      ...card,
      avatarText: avatarTextOf(card.nickname),
      genderSymbol: genderSymbolOf(card.gender),
    };
    this.setData({
      showPersonalCard: true,
      showOperation: false,
      showAtList: false,
      cardInfo: display,
      cardSeatNo: seatNo,
      cardCanExpel: !!detail && detail.isHost && seatNo !== 0,
    });
  },

  toggleMiniView() {
    this.setData({ showMini: !this.data.showMini });
  },

  closeCard() {
    this.setData({ showPersonalCard: false, cardInfo: null, cardSeatNo: -1, cardCanExpel: false });
  },

  noop() {
    /* 阻止点击卡片内容关闭弹层 */
  },

  toFullProfile() {
    const card = this.data.cardInfo;
    if (!card) return;
    this.closeCard();
    wx.navigateTo({ url: `/pages/user-profile/index?id=${encodeURIComponent(card.userId)}` });
  },

  expelFromCard() {
    const seatNo = this.data.cardSeatNo;
    if (seatNo <= 0) return;
    wx.showModal({
      title: '踢出成员',
      content: '确认将该成员移出攒局？',
      success: (res) => {
        if (!res.confirm) return;
        void expelPartyMember(this.data.id, seatNo).then(() => {
          wx.showToast({ title: '成功踢人', icon: 'none' });
          this.closeCard();
          void this.reloadDetail();
        }).catch(() => undefined);
      },
    });
  },

  // ===== 入局 / 退局 / 擦亮 / 开始 / 解散 =====

  onJoin(e: WechatMiniprogram.TouchEvent) {
    const seatRaw = e.currentTarget.dataset.seat;
    const seatNo = seatRaw !== undefined && seatRaw !== '' ? Number(seatRaw) : undefined;
    this.proceedJoin(seatNo);
  },

  proceedJoin(seatNo?: number) {
    const detail = this.data.detail;
    if (!detail) return;
    if (detail.missingTotal <= 0) {
      wx.showToast({ title: '该局人已满', icon: 'none' });
      return;
    }
    if (detail.isIn || detail.isHost) {
      wx.showToast({ title: '已在局中', icon: 'none' });
      return;
    }
    const app = getApp<AppInstance>();
    const userGender = app.globalData.user?.gender;
    if (userGender !== 'male' && userGender !== 'female') {
      this.promptCompleteProfile();
      return;
    }
    wx.showModal({
      title: '入局须知',
      content: this.data.joinGuideText,
      confirmText: '确认入局',
      cancelText: '手滑了',
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ selectedSeatNo: seatNo ?? -1 });
        void joinParty(this.data.id, seatNo).then((next) => {
          wx.showToast({ title: '加入成功', icon: 'success' });
          this.applyDetail(next, this.data.config);
          this.setupRealtime();
          if (this.data.tab === 'private') void this.loadChat(true);
          this.startPolling();
        }).catch((err) => {
          if (errCodeOf(err) === 72009) this.promptCompleteProfile();
          else if (errCodeOf(err) === 72014) void this.reloadDetail();
        });
      },
    });
  },

  promptCompleteProfile() {
    wx.showModal({
      title: '完善个人资料',
      content: '入局前需要完善个人资料（性别必填）',
      confirmText: '完善资料',
      cancelText: '放弃',
      success: (res) => {
        if (res.confirm) wx.navigateTo({ url: '/pages/profile/card/index' });
      },
    });
  },

  onExit() {
    wx.showModal({
      title: '退局须知',
      content: this.data.exitGuideText,
      confirmText: '确认退局',
      cancelText: '手滑了',
      success: (res) => {
        if (!res.confirm) return;
        void exitParty(this.data.id).then((result) => {
          const tip = result.penalty > 0 ? `退局成功，扣除 ${result.penalty} 校园豆` : '退局成功';
          wx.showToast({ title: tip, icon: 'none' });
          void this.reloadDetail();
        }).catch(() => undefined);
      },
    });
  },

  onRefresh() {
    const detail = this.data.detail;
    if (!detail) return;
    this.setData({ showOperation: false, showAtList: false });
    if (detail.refreshCount >= 3) {
      wx.showToast({ title: '最多擦亮三次', icon: 'none' });
      return;
    }
    // P26-W3 对齐逆向：擦亮改为弹窗选择（保留校园豆消耗，不引入视频/人品替代）
    this.setData({ showRefreshModal: true });
  },

  closeRefreshModal() {
    if (this.data.refreshModalBusy) return;
    this.setData({ showRefreshModal: false });
  },

  confirmRefresh() {
    if (this.data.refreshModalBusy) return;
    this.setData({ refreshModalBusy: true });
    void refreshParty(this.data.id)
      .then(() => {
        this.setData({ showRefreshModal: false });
        wx.showToast({ title: '擦亮成功', icon: 'success' });
        void this.reloadDetail();
      })
      .catch(() => undefined)
      .finally(() => {
        this.setData({ refreshModalBusy: false });
      });
  },

  // ===== P27 局内多条「补充」内容（发布/编辑/删除仅局长/管理员）=====

  openSupplementModal() {
    const detail = this.data.detail;
    if (!detail || detail.state === 'DISBANDED' || !this.data.canManageSupplements) return;
    if (this.data.supplementCount >= MAX_SUPPLEMENTS) {
      wx.showToast({ title: '补充条数已达上限', icon: 'none' });
      return;
    }
    this.setData({
      showSupplementModal: true,
      supplementModalMode: 'create',
      supplementTargetId: '',
      supplementContent: '',
      supplementLen: 0,
      supplementSubmitting: false,
      showOperation: false,
      showAtList: false,
    });
  },

  onEditSupplement(e: WechatMiniprogram.TouchEvent) {
    const supplementId = String(e.currentTarget.dataset.id ?? '');
    if (!supplementId || !this.data.canManageSupplements) return;
    const sup = (this.data.detail?.supplements ?? []).find((item) => item.id === supplementId);
    if (!sup) return;
    const content = sup.content ?? '';
    this.setData({
      showSupplementModal: true,
      supplementModalMode: 'edit',
      supplementTargetId: supplementId,
      supplementContent: content,
      supplementLen: content.length,
      supplementSubmitting: false,
      showOperation: false,
      showAtList: false,
    });
  },

  onSupplementInput(e: WechatMiniprogram.Input) {
    const value = String(e.detail.value ?? '').slice(0, MAX_SUPPLEMENT_LEN);
    this.setData({ supplementContent: value, supplementLen: value.length });
    return value;
  },

  closeSupplementModal() {
    if (this.data.supplementSubmitting) return;
    this.setData({
      showSupplementModal: false,
      supplementModalMode: 'create',
      supplementTargetId: '',
      supplementContent: '',
      supplementLen: 0,
    });
  },

  async submitSupplement() {
    if (this.data.supplementSubmitting) return;
    const content = this.data.supplementContent.trim();
    if (!content) {
      wx.showToast({ title: '请填写补充内容', icon: 'none' });
      return;
    }
    if (content.length > MAX_SUPPLEMENT_LEN) {
      wx.showToast({ title: `补充内容最多 ${MAX_SUPPLEMENT_LEN} 字`, icon: 'none' });
      return;
    }
    const isEdit = this.data.supplementModalMode === 'edit';
    if (!isEdit && this.data.supplementCount >= MAX_SUPPLEMENTS) {
      wx.showToast({ title: '补充条数已达上限', icon: 'none' });
      return;
    }
    if (isEdit && !this.data.supplementTargetId) return;
    this.setData({ supplementSubmitting: true });
    try {
      if (isEdit) {
        await updatePartySupplement(this.data.id, this.data.supplementTargetId, content);
        wx.showToast({ title: '补充已更新', icon: 'success' });
      } else {
        await createPartySupplement(this.data.id, content);
        wx.showToast({ title: '补充已发布', icon: 'success' });
      }
      this.setData({
        showSupplementModal: false,
        supplementModalMode: 'create',
        supplementTargetId: '',
        supplementContent: '',
        supplementLen: 0,
        supplementSubmitting: false,
      });
      await this.reloadDetail();
    } catch {
      /* 失败 toast 已由 request 处理，保留弹层内容便于修改重试 */
      this.setData({ supplementSubmitting: false });
    }
  },

  onDeleteSupplement(e: WechatMiniprogram.TouchEvent) {
    const supplementId = String(e.currentTarget.dataset.id ?? '');
    if (!supplementId || !this.data.canManageSupplements) return;
    wx.showModal({
      title: '删除补充',
      content: '确认删除这条补充内容？删除后不可恢复。',
      confirmText: '删除',
      success: (res) => {
        if (!res.confirm) return;
        void deletePartySupplement(this.data.id, supplementId)
          .then(() => {
            wx.showToast({ title: '已删除', icon: 'none' });
            return this.reloadDetail();
          })
          .catch(() => undefined);
      },
    });
  },

  onStart() {
    wx.showModal({
      title: '开始攒局',
      content: '确认开始攒局？开始后将不再接受新成员入局。',
      confirmText: '确认开始',
      success: (res) => {
        if (!res.confirm) return;
        void startParty(this.data.id).then(() => {
          wx.showToast({ title: '开始成功', icon: 'success' });
          void this.reloadDetail();
        }).catch(() => undefined);
      },
    });
  },

  onDisband() {
    wx.showModal({
      title: '解散攒局',
      content: '确认解散该攒局？解散后不可恢复。',
      confirmText: '确认解散',
      success: (res) => {
        if (!res.confirm) return;
        void disbandParty(this.data.id).then(() => {
          wx.showToast({ title: '解散成功', icon: 'none' });
          setTimeout(() => {
            if (getCurrentPages().length > 1) wx.navigateBack();
            else wx.switchTab({ url: '/pages/party/index' });
          }, 600);
        }).catch(() => undefined);
      },
    });
  },

  onMore() {
    const detail = this.data.detail;
    if (!detail) return;
    const next = !this.data.showOperation;
    if (next) {
      const hasAction = detail.flags.canEdit || detail.flags.canDisband || !detail.isHost;
      if (!hasAction) {
        wx.showToast({ title: '暂无可执行操作', icon: 'none' });
        return;
      }
    }
    this.setData({
      showOperation: next,
      ...(next ? { showAtList: false } : {}),
    });
  },

  hideOperation() {
    if (this.data.showOperation) this.setData({ showOperation: false });
  },

  onOperateItem(e: WechatMiniprogram.TouchEvent) {
    const action = String(e.currentTarget.dataset.action ?? '');
    this.setData({ showOperation: false });
    if (action === 'edit') {
      wx.navigateTo({ url: `/pages/party/publish/index?model=update&id=${encodeURIComponent(this.data.id)}` });
    } else if (action === 'disband') {
      this.onDisband();
    } else if (action === 'report') {
      this.onReport();
    }
  },

  onReport() {
    this.setData({ showOperation: false, showAtList: false });
    const sheet = this.selectComponent('#reportSheet') as unknown as ReportSheetInstance | null;
    if (sheet) void sheet.open({ title: '举报' });
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: e.detail.visible === true });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<ReportSubmitDetail>) {
    try {
      await reportParty(this.data.id, e.detail);
      wx.showToast({ title: '举报成功', icon: 'none' });
    } catch {
      /* toast */
    }
  },

  onOpenLocation() {
    const detail = this.data.detail;
    if (!detail || detail.latitude === null || detail.longitude === null) return;
    wx.openLocation({
      latitude: detail.latitude,
      longitude: detail.longitude,
      name: detail.locationName ?? '',
      address: detail.addressDetail ?? '',
    });
  },

  onPreviewImage(e: WechatMiniprogram.TouchEvent) {
    const detail = this.data.detail;
    if (!detail) return;
    const url = String(e.currentTarget.dataset.url ?? '');
    wx.previewImage({ current: url, urls: detail.images });
  },

  onPreviewChatImage(e: WechatMiniprogram.TouchEvent) {
    const url = String(e.currentTarget.dataset.url ?? '');
    const urls = this.data.chatMessages.filter((m) => m.type === 'image').map((m) => m.content);
    wx.previewImage({ current: url, urls: urls.length ? urls : [url] });
  },

  // ===== 输入 / 发送 =====

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ inputValue: e.detail.value });
  },

  onAtTap() {
    if (this.data.atNickname) {
      this.setData({ atNickname: '', sendPlaceholder: this.placeholderFor(this.data.tab) });
      return;
    }
    const next = !this.data.showAtList;
    this.setData({
      showAtList: next,
      ...(next ? { showOperation: false } : {}),
    });
  },

  onAtSelect(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const item = this.data.atList[index];
    if (!item) return;
    this.setData({
      atNickname: item.nickname,
      showAtList: false,
    });
  },

  onHideAt() {
    this.setData({ showAtList: false });
  },

  async onChooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: (res) => {
        const file = res.tempFiles[0];
        if (file) this.setData({ replyImagePath: file.tempFilePath });
      },
    });
    if (this.data.showAtList) this.setData({ showAtList: false });
  },

  onPreviewReplyImage() {
    const path = this.data.replyImagePath;
    if (path) wx.previewImage({ current: path, urls: [path] });
  },

  onDeleteReplyImage() {
    this.setData({ replyImagePath: '' });
  },

  async onSend() {
    if (this.data.sending) return;
    if (this.data.detail?.state === 'DISBANDED') return;
    if (this.data.tab === 'private') await this.sendPrivate();
    else await this.sendPublic();
  },

  async sendPublic() {
    const content = this.data.inputValue.trim();
    const imagePath = this.data.replyImagePath;
    if (!content && !imagePath) {
      wx.showToast({ title: '评论不能为空！', icon: 'none' });
      return;
    }
    this.setData({ sending: true });
    wx.showLoading({ title: '回复中', mask: true });
    try {
      let image = '';
      if (imagePath) image = await uploadImage(imagePath, 'party');
      await createPartyComment(this.data.id, {
        content,
        ...(image ? { image } : {}),
        ...(this.data.replyRootId
          ? {
              rootId: this.data.replyRootId,
              replyUserId: this.data.replyUserId,
              replyNickname: this.data.replyNickname,
              replyContent: this.data.replyContent,
            }
          : {}),
      });
      wx.hideLoading();
      wx.showToast({ title: '评论成功', icon: 'none' });
      this.setData({
        inputValue: '',
        inputFocus: false,
        replyImagePath: '',
        replyRootId: '',
        replyUserId: '',
        replyNickname: '',
        replyContent: '',
        sendPlaceholder: this.placeholderFor('public'),
      });
      await this.loadComments();
    } catch {
      wx.hideLoading();
    } finally {
      this.setData({ sending: false });
    }
  },

  async sendPrivate() {
    let content = this.data.inputValue.trim();
    const imagePath = this.data.replyImagePath;
    if (!content && !imagePath) {
      wx.showToast({ title: '评论不能为空！', icon: 'none' });
      return;
    }
    const atNickname = this.data.atNickname;
    if (content && atNickname) content = `@${atNickname} ${content}`;
    this.setData({ sending: true, showAtList: false });
    try {
      let image = '';
      if (imagePath) image = await uploadImage(imagePath, 'party');
      if (content) await sendPartyChat(this.data.id, content, 'text');
      if (image) await sendPartyChat(this.data.id, image, 'image');
      this.setData({
        inputValue: '',
        inputFocus: false,
        replyImagePath: '',
        atNickname: '',
      });
      await this.loadChat(true);
    } catch {
      /* toast */
    } finally {
      this.setData({ sending: false });
    }
  },

  // ===== 分享 =====

  // P24-04 攒局长图海报：文字/图片/主题/地点/人数/局长/品牌/小程序码
  async onOpenPoster() {
    const d = this.data.detail;
    if (!d || this.posterBusy) return;
    this.posterBusy = true;
    wx.showLoading({ title: '海报生成中', mask: true });
    let mockHint = '';
    try {
      const qr = await getSharePosterQrcode('party', this.data.id).catch(() => null);
      if (qr?.mock) mockHint = qr.hint || '开发环境未配置小程序码，已用搜索引导替代';
      const qrPath = await resolvePosterQrFile(`party-${d.id}`, qr);
      const palette = resolvePosterPalette(this.data.themeColor, this.data.onDark);
      const input = buildPartyPosterInput(d, this.data.stateText);
      const size = resolvePosterCanvas(planPartyPosterHeight(input));
      await new Promise<void>((resolve) => {
        this.setData({ posterCanvasWidth: size.width, posterCanvasHeight: size.height }, () => resolve());
      });
      const path = await drawPartyPoster(
        {
          canvasId: 'partyPoster',
          host: this as unknown as PosterHost,
          width: size.width,
          height: size.height,
          palette,
          qrPath,
        },
        input,
      );
      wx.hideLoading();
      if (mockHint) wx.showToast({ title: mockHint, icon: 'none' });
      showPosterActionSheet(path, { saveOnly: true });
    } catch {
      wx.hideLoading();
      wx.showToast({ title: '海报生成失败，请重试', icon: 'none' });
    } finally {
      this.posterBusy = false;
    }
  },

  onShareAppMessage() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const detail = this.data.detail;
    const content = detail?.content ?? '攒局';
    return {
      title: content.slice(0, 30),
      path: `/pages/party/detail/index?id=${encodeURIComponent(this.data.id)}`,
      imageUrl: detail?.images?.[0] ?? undefined,
    };
  },

  onShareTimeline() {
    void reportShareTask('miniprogram').catch(() => undefined);
    const detail = this.data.detail;
    return {
      title: (detail?.content ?? '攒局').slice(0, 30),
      query: `id=${encodeURIComponent(this.data.id)}`,
      imageUrl: detail?.images?.[0] ?? undefined,
    };
  },
});
