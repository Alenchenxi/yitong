// P8 私聊设置（duoduo packagesChat/chatSetting）：接受私聊方式 + 聊天皮肤入口 + 拉黑列表 + 同步/清空记录
import type { AppInstance } from '../../../app';
import {
  hasAnonToken,
  getAnonymousToken,
  getAnonChatSetting,
  setAnonChatSetting,
  listAnonBlocks,
  unblockAnon,
  clearAnonChatSessions,
  listAnonChatSessions,
  type ChatAcceptMode,
} from '../../../services/treehole';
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

interface MethodOption {
  name: string;
  status: ChatAcceptMode;
}

const METHOD_LIST: MethodOption[] = [
  { name: '需要通过申请', status: 0 },
  { name: '拒绝所有申请', status: -1 },
];

interface BlockItem {
  blockedAnonId: string;
  short: string;
}

Page({
  data: {
    ...themePageInitData(),
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    methods: METHOD_LIST,
    selectIndex: 0,
    saving: false,
    blocks: [] as BlockItem[],
    clearing: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  async onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.setData({ theme: app.globalData.theme });
    this.setData({ themeColorName: app.getThemeState().themeColorName });
    if (!await requireAnonymousContentVisibility()) return;
    bindAnonymousContentPageGuard(this);
    if (!(await requireSocialModuleVisibility())) return;
    bindSocialModulePageGuard(this);
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        return;
      }
    }
    await this.reload();
  },

  async onShow() {
    if (!(await requireSocialModuleVisibility())) return;
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    const state = app.getThemeState();
    this.setData({ theme: state.theme, themeColorName: state.themeColorName });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  // 重新拉取设置与拉黑列表；任一失败返回 false（供同步记录展示真实失败提示）
  async reload(): Promise<boolean> {
    let settingOk = true;
    try {
      const setting = await getAnonChatSetting();
      const idx = METHOD_LIST.findIndex((m) => m.status === setting.mode);
      this.setData({ selectIndex: idx >= 0 ? idx : 0 });
    } catch {
      settingOk = false;
    }
    const blocksOk = await this.loadBlocks();
    return settingOk && blocksOk;
  },

  async loadBlocks(): Promise<boolean> {
    try {
      const r = await listAnonBlocks();
      this.setData({
        blocks: r.list.map((b) => ({ blockedAnonId: b.blockedAnonId, short: b.blockedAnonId.slice(0, 10) })),
      });
      return true;
    } catch {
      return false;
    }
  },

  // 接受私聊方式切换（duoduo pickerChange → setChatApply）
  async onModeChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value);
    const option = METHOD_LIST[idx];
    if (!option || this.data.saving) return;
    this.setData({ saving: true });
    try {
      await setAnonChatSetting(option.status);
      this.setData({ selectIndex: idx });
      wx.showToast({ title: '已保存', icon: 'success' });
    } catch {
      /* anonRequest 已 toast */
    } finally {
      this.setData({ saving: false });
    }
  },

  goTheme() {
    wx.navigateTo({ url: '/pages/treehole/chat-theme/index' });
  },

  async unblock(e: WechatMiniprogram.TouchEvent) {
    const id = String(e.currentTarget.dataset.id ?? '');
    if (!id) return;
    try {
      await unblockAnon(id);
      await this.loadBlocks();
      wx.showToast({ title: '已取消屏蔽', icon: 'success' });
    } catch {
      /* toast */
    }
  },

  // 同步聊天记录：重新拉取会话设置、黑名单并刷新会话列表（duoduo recoverChatList 语义）
  // 失败分支展示真实失败提示，成功才提示成功
  async recoverChatList() {
    const reloaded = await this.reload();
    if (!reloaded) {
      wx.showToast({ title: '同步失败，请稍后重试', icon: 'none' });
      return;
    }
    try {
      await listAnonChatSessions();
    } catch {
      wx.showToast({ title: '同步失败，请稍后重试', icon: 'none' });
      return;
    }
    wx.showToast({ title: '同步成功', icon: 'success' });
  },

  // 清空我的私聊会话列表（duoduo clearChats）：需二次确认；只清列表不删消息
  onClickClearAll() {
    if (this.data.clearing) return;
    wx.showModal({
      title: '确认删除所有聊天记录?',
      content: '该操作会清除你的私聊会话列表，聊天记录不会删除',
      confirmColor: '#FA5051',
      success: async (r) => {
        if (!r.confirm) return;
        this.setData({ clearing: true });
        try {
          await clearAnonChatSessions();
          wx.showToast({ title: '删除成功', icon: 'success' });
        } catch {
          /* toast */
        } finally {
          this.setData({ clearing: false });
        }
      },
    });
  },
});