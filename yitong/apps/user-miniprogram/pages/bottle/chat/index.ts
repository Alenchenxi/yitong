import { bindThemePage, themePageInitData } from '../../../stores/theme';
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
import {
  blockAnon,
  getAnonymousToken,
  hasAnonToken,
  reportAnonChat,
} from '../../../services/treehole';
import {
  getBottleCard,
  getBottleImCredential,
  getBottleUnlockStatus,
  listBottleMessages,
  perpetuateBottleUnlock,
  readBottleChat,
  requestBottleUnlock,
  respondBottleUnlock,
  sendBottleMessage,
  uploadBottleImage,
  type BottleMessageVo,
  type BottleUnlockStatusResp,
} from '../../../services/bottle';
import { connectIm, onMessage, type WsMessage } from '../../../services/im';

interface MessageItem {
  id: string;
  fromId: string;
  content: string;
  mine: boolean;
  type: 'text' | 'image';
  deleted: boolean;
  timeText: string;
}

function toMessageItem(
  msg: Partial<BottleMessageVo> & { msgType?: string; ts?: number },
  peerAnonId: string,
): MessageItem | null {
  const rawType = typeof msg.msgType === 'string' && msg.msgType ? msg.msgType : String(msg.type || 'text');
  if (rawType === '3' || rawType === 'system') return null;
  const fromId = typeof msg.fromId === 'string' ? msg.fromId : '';
  const createdAt =
    typeof msg.createdAt === 'string'
      ? msg.createdAt
      : new Date(typeof msg.ts === 'number' ? msg.ts : Date.now()).toISOString();
  const d = new Date(createdAt);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return {
    id: typeof msg.id === 'string' && msg.id ? msg.id : `${fromId}_${createdAt}`,
    fromId,
    content: typeof msg.content === 'string' ? msg.content : '',
    mine: fromId !== peerAnonId,
    type: rawType === 'image' ? 'image' : 'text',
    deleted: msg.deleted === true,
    timeText: `${hh}:${mm}`,
  };
}

Page({
  data: {
    ...themePageInitData(),
    peerAnonId: '',
    bottleId: '',
    peerNickname: '匿名同学',
    peerAvatar: '',
    peerGenderIcon: '',
    peerSchool: '',
    peerTags: [] as string[],
    messages: [] as MessageItem[],
    inputValue: '',
    sending: false,
    loading: true,
    scrollAnchor: '',
    reportSheetVisible: false,
    // P24-03 掉马 / 解冻
    unlockPanelVisible: false,
    unlockLoaded: false,
    unlockBusy: false,
    unlocked: false,
    unlockState: 'NONE',
    unlockStateText: '双方仍以匿名身份聊天',
    pendingByMe: false,
    pendingFromPeer: false,
    canRequest: false,
    cooldownText: '',
    costBeans: 100,
    unlockDurationHours: 24,
    expireText: '',
    peerRealName: '',
    peerRealAvatar: '',
    peerRealMeta: '',
    peerRealSignature: '',
  },

  themeUnsubscribe: null as (() => void) | null,
  imUnsubscribe: null as (() => void) | null,

  onLoad(options: { peerAnonId?: string; bottleId?: string; nickname?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    this.setData({
      peerAnonId: options.peerAnonId ? decodeURIComponent(options.peerAnonId) : '',
      bottleId: options.bottleId ? decodeURIComponent(options.bottleId) : '',
      peerNickname: options.nickname ? decodeURIComponent(options.nickname) : '匿名同学',
    });
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await requireSocialModuleVisibility())) return;
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        this.setData({ loading: false });
        return;
      }
    }
    if (!this.data.peerAnonId) {
      this.setData({ loading: false });
      return;
    }
    await this.initChat();
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    this.imUnsubscribe?.();
    this.imUnsubscribe = null;
  },

  async initChat() {
    await Promise.all([this.loadHistory(), this.loadPeerCard()]);
    this.setupWs();
    await this.loadUnlockStatus();
  },

  // 顶栏匿名资料卡：性别/学校/标签（服务端匿名片派生，不含真实 uid）
  async loadPeerCard() {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId) return;
    try {
      const card = await getBottleCard(peerAnonId);
      const gender = card.gender === 'male' ? '/assets/icons/ui-male.png' : card.gender === 'female' ? '/assets/icons/ui-female.png' : '';
      this.setData({
        peerNickname: card.nickname || this.data.peerNickname,
        peerGenderIcon: gender,
        peerSchool: card.school || '',
        peerTags: (card.tags || []).slice(0, 4),
      });
    } catch {
      /* 匿名卡加载失败不影响聊天 */
    }
  },

  async loadUnlockStatus() {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId) return;
    try {
      const resp = await getBottleUnlockStatus(peerAnonId);
      this.applyUnlock(resp);
    } catch {
      this.setData({ unlockLoaded: true });
    }
  },

  applyUnlock(resp: BottleUnlockStatusResp) {
    const now = Date.now();
    let cooldownText = '';
    if (!resp.unlocked && !resp.canRequest && resp.cooldownUntil) {
      const end = new Date(resp.cooldownUntil).getTime();
      const mins = Math.max(1, Math.ceil((end - now) / 60000));
      cooldownText = `请求冷却中，约 ${mins} 分钟后可再次发起（冷却 1 小时）`;
    }
    let unlockStateText = '双方仍以匿名身份聊天';
    if (resp.unlocked) {
      unlockStateText = '已解锁真实身份，仅对话双方可见';
    } else if (resp.pendingFromPeer) {
      unlockStateText = '对方请求与你解锁真实身份，是否同意？';
    } else if (resp.pendingByMe) {
      unlockStateText = '已发送解锁请求，等待对方同意';
    } else if (resp.state === 'REJECTED') {
      unlockStateText = '对方拒绝了上次解锁请求';
    } else if (resp.state === 'EXPIRED') {
      unlockStateText = `上次解锁已过期（有效期 ${resp.unlockDurationHours} 小时）`;
    }
    let expireText = '';
    if (resp.unlocked) {
      expireText = resp.expireAt
        ? `有效期至 ${this.formatDateTime(resp.expireAt)}（${resp.unlockDurationHours} 小时）`
        : '已永久解锁';
    }
    const peer = resp.peer;
    const genderLabel = peer && peer.gender === 'male' ? '男' : peer && peer.gender === 'female' ? '女' : '';
    const metaParts: string[] = [];
    if (peer && peer.school) metaParts.push(peer.school);
    if (peer && peer.mbti) metaParts.push(peer.mbti);
    if (genderLabel) metaParts.push(genderLabel);
    this.setData({
      unlockLoaded: true,
      unlocked: !!resp.unlocked,
      unlockState: resp.state,
      unlockStateText,
      pendingByMe: !!resp.pendingByMe,
      pendingFromPeer: !!resp.pendingFromPeer,
      canRequest: !!resp.canRequest,
      cooldownText,
      costBeans: resp.costBeans || 100,
      unlockDurationHours: resp.unlockDurationHours || 24,
      expireText,
      peerRealName: peer ? peer.nickname : '',
      peerRealAvatar: peer && peer.avatarUrl ? peer.avatarUrl : '',
      peerRealMeta: metaParts.join(' · '),
      peerRealSignature: peer && peer.signature ? peer.signature : '',
    });
  },

  formatDateTime(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },

  toggleUnlockPanel() {
    this.setData({ unlockPanelVisible: !this.data.unlockPanelVisible });
    if (!this.data.unlockPanelVisible) void this.loadUnlockStatus();
  },

  async requestUnlock() {
    if (this.data.unlockBusy || !this.data.canRequest) return;
    this.setData({ unlockBusy: true });
    try {
      const resp = await requestBottleUnlock(this.data.peerAnonId);
      this.applyUnlock(resp);
      wx.showToast({ title: '已发送解锁请求，等待对方同意', icon: 'none' });
    } catch {
      /* anonRequest 已提示 */
      await this.loadUnlockStatus();
    } finally {
      this.setData({ unlockBusy: false });
    }
  },

  async onRespondUnlock(e: WechatMiniprogram.TouchEvent) {
    if (this.data.unlockBusy) return;
    const accept = e.currentTarget.dataset.accept === '1';
    this.setData({ unlockBusy: true });
    try {
      const resp = await respondBottleUnlock(this.data.peerAnonId, accept);
      this.applyUnlock(resp);
      wx.showToast({
        title: accept ? `已同意解锁，有效期 ${this.data.unlockDurationHours} 小时` : '已拒绝解锁请求',
        icon: 'none',
      });
    } catch {
      /* anonRequest 已提示 */
    } finally {
      this.setData({ unlockBusy: false });
    }
  },

  perpetuateUnlock() {
    if (this.data.unlockBusy || this.data.unlocked) return;
    wx.showModal({
      title: '永久解锁真实身份',
      content: `将消耗 ${this.data.costBeans} 校园豆永久解锁双方真实资料，仅对话双方可见，确认继续吗？`,
      confirmText: '确认解锁',
      success: async (res) => {
        if (!res.confirm) return;
        this.setData({ unlockBusy: true });
        const requestId = `pu_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
        try {
          const resp = await perpetuateBottleUnlock(this.data.peerAnonId, requestId);
          this.applyUnlock(resp);
          wx.showToast({ title: '已永久解锁真实身份', icon: 'none' });
        } catch {
          /* anonRequest 已提示（余额不足等） */
        } finally {
          this.setData({ unlockBusy: false });
        }
      },
    });
  },

  setupWs() {
    this.imUnsubscribe?.();
    this.imUnsubscribe = onMessage((m: WsMessage) => {
      if (m.fromId !== this.data.peerAnonId) return;
      if (m.type === 'msg') {
        const item = toMessageItem(m, this.data.peerAnonId);
        if (!item) return;
        this.appendMessage(item);
        readBottleChat(this.data.peerAnonId).catch(() => {});
      } else if (m.type === 'msg-revoke' && m.messageId) {
        const mid = m.messageId;
        this.setData({
          messages: this.data.messages.map((msg) =>
            msg.id === mid ? { ...msg, deleted: true, content: '[已撤回]' } : msg,
          ),
        });
      }
    });
    getBottleImCredential()
      .then((cred) => connectIm(cred))
      .catch(() => {
        /* WS 失败靠历史拉取兜底 */
      });
  },

  async loadHistory() {
    try {
      const resp = await listBottleMessages(this.data.peerAnonId);
      const list: MessageItem[] = [];
      for (const msg of resp.list || []) {
        const item = toMessageItem(msg, this.data.peerAnonId);
        if (item) list.push(item);
      }
      this.setData({ messages: list, loading: false });
      if (list.length > 0) {
        this.setData({ scrollAnchor: `msg-${list.length - 1}` });
      }
      readBottleChat(this.data.peerAnonId).catch(() => {});
    } catch {
      this.setData({ loading: false });
    }
  },

  appendMessage(item: MessageItem) {
    if (this.data.messages.some((m) => m.id === item.id)) return;
    const messages = [...this.data.messages, item];
    this.setData({ messages, scrollAnchor: `msg-${messages.length - 1}` });
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ inputValue: e.detail.value || '' });
  },

  async sendText() {
    if (this.data.sending) return;
    const content = this.data.inputValue.trim();
    if (!content) return;
    this.setData({ sending: true });
    try {
      const msg = await sendBottleMessage(this.data.peerAnonId, content, 'text');
      const item = toMessageItem(msg, this.data.peerAnonId);
      if (item) this.appendMessage(item);
      this.setData({ inputValue: '' });
    } catch {
      /* anonRequest 已提示 */
    } finally {
      this.setData({ sending: false });
    }
  },

  chooseImage() {
    if (this.data.sending) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: async (res) => {
        const file = res.tempFiles[0];
        if (!file) return;
        this.setData({ sending: true });
        try {
          const url = await uploadBottleImage(file.tempFilePath);
          const msg = await sendBottleMessage(this.data.peerAnonId, url, 'image');
          const item = toMessageItem(msg, this.data.peerAnonId);
          if (item) this.appendMessage(item);
        } catch {
          /* 上传/发送失败已提示 */
        } finally {
          this.setData({ sending: false });
        }
      },
    });
  },

  previewImage(e: WechatMiniprogram.TouchEvent) {
    const url = e.currentTarget.dataset.url as string;
    if (url) wx.previewImage({ current: url, urls: [url] });
  },

  openReport() {
    const sheet = this.selectComponent('#reportSheet') as {
      open?: (options?: { title?: string }) => void;
    } | null;
    sheet?.open?.({ title: '举报用户' });
  },

  onReportSheetVisibility(e: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
    this.setData({ reportSheetVisible: !!e.detail.visible });
  },

  async onReportSheetSubmit(e: WechatMiniprogram.CustomEvent<{ reasonId?: string; customReason?: string }>) {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId) return;
    try {
      await reportAnonChat(peerAnonId, e.detail);
      wx.showToast({ title: '举报成功', icon: 'none' });
    } catch {
      /* anonRequest 已提示 */
    }
  },

  blockPeer() {
    const peerAnonId = this.data.peerAnonId;
    if (!peerAnonId) return;
    wx.showModal({
      title: '屏蔽对方',
      content: '屏蔽后将互相看不到内容、不再匹配、不能聊天。',
      confirmText: '屏蔽',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await blockAnon(peerAnonId);
          wx.showToast({ title: '已屏蔽', icon: 'none' });
          setTimeout(() => wx.navigateBack(), 500);
        } catch {
          /* anonRequest 已提示 */
        }
      },
    });
  },
});
