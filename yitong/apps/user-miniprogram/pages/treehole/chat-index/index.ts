// P8 私聊会话列表（duoduo packagesChat/chatIndex）：树洞匿名 1v1 会话列表 + 设置入口
import type { AppInstance } from '../../../app';
import {
  hasAnonToken,
  getAnonymousToken,
  listAnonChatSessions,
  deleteAnonChatSession,
  startAnonAuthorChat,
  type AnonChatSessionVo,
} from '../../../services/treehole';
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

const SYNC_FAILED_TEXT = '同步失败，请稍后重试';

interface SessionItem extends AnonChatSessionVo {
  timeText: string;
  avatarUrl: string;
  avatarText: string;
  shortPeerId: string;
}

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    list: [] as SessionItem[],
    loading: true,
    opening: false,
    syncing: false,
    swipePeerId: '', // P24-06 左滑展开删除按钮的会话
    deleting: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  touchStartX: 0,
  touchStartY: 0,

  async onLoad() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    // P18-3 暗色主题 token：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const state = app.getThemeState();
      this.setData({ theme, themeColorName: state.themeColorName });
      app.syncThemeChrome();
    });
    if (!await requireAnonymousContentVisibility()) return;
    bindAnonymousContentPageGuard(this);
    if (!(await requireSocialModuleVisibility())) return;
    bindSocialModulePageGuard(this);
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        this.setData({ loading: false });
        return;
      }
    }
    await this.loadSessions();
  },

  async onShow() {
    if (!(await requireSocialModuleVisibility())) return;
    const app = getApp<AppInstance>();
    const state = app.getThemeState();
    this.setData({ theme: state.theme, themeColorName: state.themeColorName });
    if (!this.data.loading && (hasAnonToken() || this.data.list.length > 0)) {
      void this.loadSessions();
    }
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async loadSessions(): Promise<boolean> {
    try {
      const list = await listAnonChatSessions();
      this.setData({
        list: list.map((s) => {
          const avatar = s.peerAvatar || '';
          const isImg = /^(\/assets\/|https?:\/\/)/.test(avatar);
          return {
            ...s,
            timeText: formatTime(s.lastAt),
            avatarUrl: isImg ? avatar : '',
            avatarText: isImg ? '' : avatar || (s.peerNickname || '').slice(0, 1) || '匿',
            shortPeerId: s.peerId.slice(0, 10),
          };
        }),
        loading: false,
      });
      return true;
    } catch {
      this.setData({ loading: false });
      return false;
    }
  },

  async onPullDownRefresh() {
    await this.loadSessions();
    wx.stopPullDownRefresh();
  },

  // 空态「点此同步聊天记录」：复用现有会话列表接口重新拉取
  async onSyncSessions() {
    if (this.data.syncing) return;
    this.setData({ syncing: true });
    wx.showLoading({ title: '正在同步...', mask: true });
    try {
      const ok = await this.loadSessions();
      wx.hideLoading();
      if (ok) {
        wx.showToast({ title: '已同步聊天记录', icon: 'none' });
      } else {
        wx.showToast({ title: SYNC_FAILED_TEXT, icon: 'none' });
      }
    } catch {
      wx.hideLoading();
      wx.showToast({ title: SYNC_FAILED_TEXT, icon: 'none' });
    } finally {
      this.setData({ syncing: false });
    }
  },

  goSetting() {
    wx.navigateTo({ url: '/pages/treehole/chat-setting/index' });
  },

  // P24-06 左滑删除：记录起点，松手时按水平位移判断展开/收起（纵向滑动不触发）
  onTouchStart(e: WechatMiniprogram.TouchEvent) {
    const t = e.touches && e.touches[0];
    if (!t) return;
    this.touchStartX = t.clientX;
    this.touchStartY = t.clientY;
  },

  onTouchEnd(e: WechatMiniprogram.TouchEvent) {
    const peerId = String(e.currentTarget.dataset.peerId ?? '');
    const t = e.changedTouches && e.changedTouches[0];
    if (!peerId || !t) return;
    const dx = t.clientX - this.touchStartX;
    const dy = Math.abs(t.clientY - this.touchStartY);
    if (Math.abs(dx) < 12 || dy > Math.abs(dx)) return;
    if (dx < -30) {
      this.setData({ swipePeerId: peerId });
    } else if (dx > 30 && this.data.swipePeerId === peerId) {
      this.setData({ swipePeerId: '' });
    }
  },

  async onDeleteSession(e: WechatMiniprogram.TouchEvent) {
    const peerId = String(e.currentTarget.dataset.peerId ?? '');
    if (!peerId || this.data.deleting) return;
    wx.showModal({
      title: '删除聊天',
      content: '删除后该会话从列表移除，聊天记录不会删除',
      confirmColor: '#FA5051',
      success: async (r) => {
        if (!r.confirm) return;
        this.setData({ deleting: true });
        try {
          await deleteAnonChatSession(peerId);
          this.setData({
            swipePeerId: '',
            list: this.data.list.filter((it) => it.peerId !== peerId),
          });
          wx.showToast({ title: '已删除', icon: 'none' });
        } catch {
          /* anonRequest 已提示 */
        } finally {
          this.setData({ deleting: false });
        }
      },
    });
  },

  // 打开会话：用 view 意图只查 ACTIVE 匹配（不产生握手副作用）；无匹配也打开查看历史
  async openSession(e: WechatMiniprogram.TouchEvent) {
    if (this.data.opening) return;
    // 左滑已展开删除按钮时，点击行先收起，不进入会话
    if (this.data.swipePeerId) {
      this.setData({ swipePeerId: '' });
      return;
    }
    const peerId = String(e.currentTarget.dataset.peerId ?? '');
    if (!peerId) return;
    this.setData({ opening: true });
    wx.showLoading({ title: '正在进入聊天...', mask: true });
    try {
      const r = await startAnonAuthorChat(peerId, 'view');
      wx.hideLoading();
      if (r.matchId && r.peerAnonId) {
        wx.navigateTo({
          url: `/pages/treehole/chat/index?matchId=${encodeURIComponent(r.matchId)}&peerAnonId=${encodeURIComponent(r.peerAnonId)}`,
        });
      } else {
        wx.navigateTo({
          url: `/pages/treehole/chat/index?peerAnonId=${encodeURIComponent(peerId)}`,
        });
      }
    } catch {
      wx.hideLoading();
    } finally {
      this.setData({ opening: false });
    }
  },
});