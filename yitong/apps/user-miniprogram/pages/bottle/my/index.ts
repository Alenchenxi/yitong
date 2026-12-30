import { bindThemePage, themePageInitData } from '../../../stores/theme';
import { formatTime } from '../../../utils/auth';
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
import { getAnonymousToken, hasAnonToken } from '../../../services/treehole';
import {
  channelLabel,
  deleteBottle,
  listBottleConversations,
  listMyBottles,
  type BottleConversationVo,
  type MyBottleItem,
} from '../../../services/bottle';

interface ConversationItem extends BottleConversationVo {
  timeText: string;
  avatarUrl: string;
  avatarText: string;
  previewText: string;
  genderIcon: string;
}

function genderIconOf(gender: string | null | undefined): string {
  if (gender === 'male') return '/assets/icons/ui-male.png';
  if (gender === 'female') return '/assets/icons/ui-female.png';
  return '';
}

interface BottleItem extends MyBottleItem {
  channelText: string;
  timeText: string;
  statusText: string;
  channelTip: string;
}

Page({
  data: {
    ...themePageInitData(),
    activeTab: 'conversations' as 'conversations' | 'bottles',
    conversations: [] as ConversationItem[],
    bottles: [] as BottleItem[],
    unreadTotal: 0,
    loading: true,
    loaded: false,
    refreshing: false,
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
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        this.setData({ loading: false, loaded: true });
        return;
      }
    }
    await this.loadData();
  },

  async loadData() {
    try {
      const [conv, mine] = await Promise.all([listBottleConversations(), listMyBottles()]);
      this.setData({
        conversations: (conv.list || []).map((item) => ({
          ...item,
          timeText: formatTime(item.lastAt),
          avatarUrl: /^\/assets\//.test(item.peerAvatar || '') ? item.peerAvatar || '' : '',
          avatarText: (item.peerNickname || '').slice(0, 1) || '匿',
          previewText: item.lastMessage || '收下了你的漂流瓶，打个招呼吧',
          genderIcon: genderIconOf(item.peerGender),
        })),
        unreadTotal: conv.unreadTotal || 0,
        bottles: (mine.list || []).map((item) => ({
          ...item,
          channelText: channelLabel(item.channel),
          timeText: formatTime(item.createdAt),
          statusText: item.status === 'TAKEDOWN' ? '已下架' : '漂流中',
          channelTip: item.keptCount > 0 ? `已被收下 ${item.keptCount} 次` : '等待有缘人捞起',
        })),
        loading: false,
        loaded: true,
      });
    } catch {
      this.setData({ loading: false, loaded: true });
    }
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.loadData();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as 'conversations' | 'bottles';
    if (tab === 'conversations' || tab === 'bottles') {
      this.setData({ activeTab: tab });
    }
  },

  openChat(e: WechatMiniprogram.TouchEvent) {
    const { peer, bottleId, nickname } = e.currentTarget.dataset as {
      peer: string;
      bottleId: string;
      nickname: string;
    };
    if (!peer) return;
    wx.navigateTo({
      url: `/pages/bottle/chat/index?peerAnonId=${encodeURIComponent(peer)}&bottleId=${encodeURIComponent(bottleId || '')}&nickname=${encodeURIComponent(nickname || '匿名同学')}`,
    });
  },

  openDetail(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (id) wx.navigateTo({ url: `/pages/bottle/detail/index?id=${encodeURIComponent(id)}` });
  },

  deleteMine(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.showModal({
      title: '删除瓶子',
      content: '确定要删除这个漂流瓶吗？',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await deleteBottle(id);
          wx.showToast({ title: '已删除', icon: 'none' });
          await this.loadData();
        } catch {
          /* anonRequest 已提示 */
        }
      },
    });
  },

  goHome() {
    wx.navigateTo({ url: '/pages/bottle/home/index' });
  },
});
