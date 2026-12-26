import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  blockAnon,
  getAnonymousToken,
  hasAnonToken,
  reportAnonChat,
} from '../../../services/treehole';
import {
  getBottleImCredential,
  listBottleMessages,
  readBottleChat,
  sendBottleMessage,
  uploadBottleImage,
  type BottleMessageVo,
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
    peerAvatar: '🌙',
    messages: [] as MessageItem[],
    inputValue: '',
    sending: false,
    loading: true,
    scrollAnchor: '',
    reportSheetVisible: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  imUnsubscribe: null as (() => void) | null,

  onLoad(options: { peerAnonId?: string; bottleId?: string; nickname?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    this.setData({
      peerAnonId: options.peerAnonId ? decodeURIComponent(options.peerAnonId) : '',
      bottleId: options.bottleId ? decodeURIComponent(options.bottleId) : '',
      peerNickname: options.nickname ? decodeURIComponent(options.nickname) : '匿名同学',
    });
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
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
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    this.imUnsubscribe?.();
    this.imUnsubscribe = null;
  },

  async initChat() {
    await this.loadHistory();
    this.setupWs();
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
