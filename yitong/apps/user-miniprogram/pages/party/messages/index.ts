import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  listPartyMessages,
  readAllPartyMessages,
  readPartyMessages,
  updatePartyChatForm,
  type PartyChatsForm,
  type PartyMessageItemVo,
} from '../../../services/party';

// P24-07b 用户级攒局消息提示方式（对齐逆向「攒局通知形式」红点 / 数字 / 不显示）
const CHAT_FORM_OPTIONS: Array<{ value: PartyChatsForm; label: string; desc: string }> = [
  { value: 'DOT', label: '红点', desc: '有新消息时显示红点，不显示具体条数' },
  { value: 'NUM', label: '数字', desc: '按未读条数显示（默认）' },
  { value: 'NONE', label: '不显示', desc: '有新消息时不提示红点和条数' },
];

function normalizeChatForm(value: unknown): PartyChatsForm {
  return value === 'DOT' || value === 'NONE' ? value : 'NUM';
}

function chatFormLabelOf(form: PartyChatsForm): string {
  if (form === 'DOT') return '红点';
  if (form === 'NONE') return '不显示';
  return '数字';
}

Page({
  data: {
    ...themePageInitData(),
    list: [] as PartyMessageItemVo[],
    loading: false,
    loaded: false,
    hasUnread: false,
    chatForm: 'NUM' as PartyChatsForm,
    chatFormLabel: '数字',
    formOptions: CHAT_FORM_OPTIONS,
    showFormSheet: false,
    pendingForm: 'NUM' as PartyChatsForm,
    savingForm: false,
    refreshing: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.reload();
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.reload();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  async reload() {
    this.setData({ loading: true });
    try {
      const res = await listPartyMessages();
      const chatForm = normalizeChatForm(res.chatForm ?? res.list[0]?.chatMode);
      const list = (res.list ?? []).map((item) => ({ ...item, chatMode: chatForm }));
      const hasUnread = list.some((item) => item.unreadCount > 0);
      this.setData({
        list,
        hasUnread,
        chatForm,
        chatFormLabel: chatFormLabelOf(chatForm),
        loaded: true,
      });
    } catch {
      this.setData({ loaded: true });
    } finally {
      this.setData({ loading: false });
    }
  },

  onOpenFormSheet() {
    this.setData({
      showFormSheet: true,
      pendingForm: this.data.chatForm,
    });
  },

  onCloseFormSheet() {
    if (this.data.savingForm) return;
    this.setData({ showFormSheet: false });
  },

  onFormOptionTap(e: WechatMiniprogram.TouchEvent) {
    const value = normalizeChatForm(e.currentTarget.dataset.value);
    if (value === this.data.pendingForm) return;
    this.setData({ pendingForm: value });
  },

  async onSaveForm() {
    if (this.data.savingForm) return;
    const next = this.data.pendingForm;
    this.setData({ savingForm: true });
    try {
      const res = await updatePartyChatForm(next);
      const chatForm = normalizeChatForm(res.chatForm ?? next);
      this.setData({
        chatForm,
        chatFormLabel: chatFormLabelOf(chatForm),
        showFormSheet: false,
        list: this.data.list.map((item) => ({ ...item, chatMode: chatForm })),
      });
      wx.showToast({ title: '已保存', icon: 'success' });
    } catch {
      /* toast 由 request 处理 */
    } finally {
      this.setData({ savingForm: false });
    }
  },

  async onItemTap(e: WechatMiniprogram.TouchEvent) {
    const partyId = String(e.currentTarget.dataset.partyId ?? '');
    if (!partyId) return;
    try {
      await readPartyMessages(partyId);
    } catch {
      /* 忽略已读失败，不阻断跳转 */
    }
    wx.navigateTo({
      url: `/pages/party/detail/index?id=${encodeURIComponent(partyId)}&tab=private`,
    });
  },

  async onReadAll() {
    if (!this.data.hasUnread) return;
    try {
      await readAllPartyMessages();
      this.setData({
        list: this.data.list.map((item) => ({ ...item, unreadCount: 0 })),
        hasUnread: false,
      });
    } catch {
      /* toast */
    }
  },
});
