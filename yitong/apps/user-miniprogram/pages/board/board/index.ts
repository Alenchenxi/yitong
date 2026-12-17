import type { AppInstance } from '../../../app';
import { getBoardDetail, type BoardDetailVo } from '../../../services/board';

// P0-28 版块页骨架（duoduo pages/classify/board 版式，本任务只做骨架）：
// 展示版块名 / 介绍 / 返回，帖子列表为后续任务实现，本页只放占位区域，
// 不另造列表接口。页面根节点 theme-{{theme}}，样式只用 --color-* 变量。
Page({
  data: {
    theme: 'light' as 'light' | 'dark', // P0-25 主题骨架
    boardId: '',
    boardName: '版块',
    board: null as BoardDetailVo | null,
    loading: false,
    loadFailed: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { boardId?: string; boardName?: string }) {
    const boardId = options.boardId || '';
    const boardName = decodeURIComponent(options.boardName || '版块');
    this.setData({ boardId, boardName });
    wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: boardName });
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    // P0-25 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => this.setData({ theme }));
    if (boardId) void this.loadDetail();
  },

  onUnload() {
    // P0-25 主题订阅解绑
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async loadDetail() {
    if (!this.data.boardId) return;
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    this.setData({ loading: true, loadFailed: false });
    try {
      const board = await getBoardDetail(this.data.boardId, communityId);
      this.setData({ board, boardName: board.name, loading: false });
      wx.setNavigationBarTitle && wx.setNavigationBarTitle({ title: board.name });
    } catch {
      this.setData({ loading: false, loadFailed: true });
    }
  },

  retryLoad() {
    void this.loadDetail();
  },

  goBack() {
    wx.navigateBack({
      fail: () => wx.reLaunch({ url: '/pages/square/index' }), // 无上级页面时兜底回广场
    });
  },

  /** 子版块 chip：本页内原位切换（replace 语义用 redirectTo 重进本页） */
  goSubBoard(e: WechatMiniprogram.TouchEvent) {
    const { id, name } = e.currentTarget.dataset as { id: string; name: string };
    if (!id) return;
    wx.redirectTo({
      url: `/pages/board/board/index?boardId=${id}&boardName=${encodeURIComponent(name)}`,
    });
  },
});
