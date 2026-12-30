import { bindThemePage, themePageInitData } from '../../../../stores/theme';
import { formatTime } from '../../../../utils/auth';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../../utils/anonymous-content';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../../utils/social-module';
import {
  getQiuboRecords,
  listQiuboReceived,
  markQiuboRead,
  reportQiubo,
  withdrawQiubo,
  type QiuboReceivedItem,
  type QiuboRecordsResp,
} from '../../../../services/bottle';

interface ReceivedView {
  id: string;
  content: string;
  status: string;
  statusText: string;
  timeText: string;
  fromCode: string;
  toCode: string;
  matched: boolean;
  guessed: boolean;
}

interface SentView {
  id: string;
  content: string;
  status: string;
  statusText: string;
  timeText: string;
  fromCode: string;
  toCode: string;
  matched: boolean;
  canWithdraw: boolean;
}

function statusLabel(status: string): string {
  if (status === 'ACTIVE') return '未读';
  if (status === 'READ') return '已读';
  if (status === 'WITHDRAWN') return '已撤回';
  return status;
}

function toReceivedView(item: QiuboReceivedItem, markedRead: boolean, guessed: boolean): ReceivedView {
  const status = markedRead && item.status === 'ACTIVE' ? 'READ' : item.status;
  return {
    id: item.id,
    content: item.content || '',
    status,
    statusText: statusLabel(status),
    timeText: formatTime(item.createdAt),
    fromCode: item.fromCode || '',
    toCode: item.toCode || '',
    matched: !!item.matched,
    guessed,
  };
}

function toSentView(item: QiuboRecordsResp['sent'][number]): SentView {
  return {
    id: item.id,
    content: item.content || '',
    status: item.status,
    statusText: statusLabel(item.status),
    timeText: formatTime(item.createdAt),
    fromCode: item.fromCode || '',
    toCode: item.toCode || '',
    matched: !!item.matched,
    canWithdraw: item.status === 'ACTIVE' || item.status === 'READ',
  };
}

Page({
  data: {
    ...themePageInitData(),
    received: [] as ReceivedView[],
    sent: [] as SentView[],
    unreadCount: 0,
    tab: 'received' as 'received' | 'sent',
    loading: true,
    loaded: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await requireSocialModuleVisibility())) return;
    await this.loadData();
  },

  async loadData() {
    try {
      const resp = await listQiuboReceived();
      const records = await getRecordsSafe();
      const guessedCodes = new Set(
        (records.guesses || []).filter((g) => g.matched).map((g) => g.code),
      );
      const shouldMark = (resp.unreadCount || 0) > 0;
      const list = (resp.list || []).map((item) =>
        toReceivedView(item, shouldMark, guessedCodes.has(item.fromCode || '')),
      );
      this.setData({
        received: list,
        unreadCount: resp.unreadCount || 0,
        sent: (records.sent || []).map(toSentView),
        loading: false,
        loaded: true,
      });
      if (shouldMark) {
        try {
          await markQiuboRead();
          this.setData({ unreadCount: 0 });
        } catch {
          /* 标记已读失败不阻塞列表 */
        }
      }
    } catch {
      this.setData({ loading: false, loaded: true });
    }
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as 'received' | 'sent';
    if (!tab || tab === this.data.tab) return;
    this.setData({ tab });
  },

  async withdraw(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.showModal({
      title: '撤回秋波',
      content: '撤回后对方将看不到这条秋波，确认撤回吗？',
      confirmText: '撤回',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await withdrawQiubo(id);
          wx.showToast({ title: '已撤回', icon: 'none' });
          await this.loadData();
        } catch {
          /* request 已提示 */
        }
      },
    });
  },

  report(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.showModal({
      title: '举报秋波',
      content: '举报该条秋波内容存在违规或骚扰？',
      confirmText: '举报',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await reportQiubo(id, '用户举报秋波消息');
          wx.showToast({ title: '举报成功', icon: 'none' });
        } catch {
          /* request 已提示 */
        }
      },
    });
  },

  goSend() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/send/index' });
  },

  goGuess() {
    wx.navigateTo({ url: '/pages/bottle/qiubo/guess/index' });
  },

  onGuessTap(e: WechatMiniprogram.TouchEvent) {
    const code = String(e.currentTarget.dataset.code ?? '');
    if (!code) return;
    if (e.currentTarget.dataset.matched === '1') {
      wx.showToast({ title: '已互送秋波，匹配成功', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: `/pages/bottle/qiubo/guess/index?code=${encodeURIComponent(code)}` });
  },

  goBack() {
    wx.navigateBack();
  },
});

async function getRecordsSafe(): Promise<QiuboRecordsResp> {
  try {
    return await getQiuboRecords();
  } catch {
    return { guesses: [], sent: [] };
  }
}
