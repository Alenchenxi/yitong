import type { AppInstance } from '../../../app';
import {
  listBoardGroups,
  getBoardGroupBoards,
  type BoardGroupVo,
  type BoardVo,
  type SubBoardVo,
} from '../../../services/board';

// P0-28 版块分类页（duoduo pages/classify/classify 版式）：
// 顶部分区切换 + 版块宫格（名称/介绍/帖子数 + 介绍入口弹窗）；
// 分区与版块全部由服务端下发，前端不写死；点击版块进入版块页。
Page({
  data: {
    theme: 'light' as 'light' | 'dark', // P0-25 主题骨架：根节点 theme-{{theme}} 驱动 --color-* 变量
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    groups: [] as BoardGroupVo[],
    activeGroupId: '',
    groupIntro: '' as string | null, // 当前分区介绍（分区条下方一行）
    boards: [] as BoardVo[],
    loading: false,
    loadFailed: false,
    // 版块介绍弹窗（duoduo classify 无此弹窗，本任务需求：版块名旁介绍入口）
    introVisible: false,
    introBoard: { id: '', name: '', intro: '', postCount: 0, hasChildren: false, childrenText: '' },
  },

  themeUnsubscribe: null as (() => void) | null,
  _groupRequestSeq: 0,

  onLoad() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    // P0-25 主题骨架：跟随全局主题（切主题广播实时刷新）
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });
    void this.loadGroups();
  },

  onUnload() {
    // P0-25 主题订阅解绑
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  onPullDownRefresh() {
    void this.loadGroups().finally(() => wx.stopPullDownRefresh());
  },

  async loadGroups() {
    this.setData({ loading: true, loadFailed: false });
    try {
      const groups = await listBoardGroups();
      if (groups.length === 0) {
        this.setData({ groups, boards: [], activeGroupId: '', groupIntro: '', loading: false });
        return;
      }
      const activeGroupId = groups.some((g) => g.id === this.data.activeGroupId)
        ? this.data.activeGroupId
        : groups[0]!.id;
      this.setData({ groups, activeGroupId, loading: false });
      await this.loadBoards(activeGroupId);
    } catch {
      this.setData({ loading: false, loadFailed: true });
    }
  },

  async loadBoards(groupId: string) {
    const app = getApp<AppInstance>();
    const communityId = app.globalData.activeCommunityId || undefined;
    const seq = ++this._groupRequestSeq;
    this.setData({ loading: true, loadFailed: false });
    try {
      const res = await getBoardGroupBoards(groupId, communityId);
      // 分区切换竞态守卫：只提交最新请求的结果
      if (seq !== this._groupRequestSeq) return;
      this.setData({ boards: res.boards, groupIntro: res.group.intro, loading: false });
    } catch {
      if (seq !== this._groupRequestSeq) return;
      this.setData({ loading: false, loadFailed: true, boards: [] });
    }
  },

  onSwitchGroup(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id || id === this.data.activeGroupId) return;
    this.setData({ activeGroupId: id, boards: [], groupIntro: '' });
    void this.loadBoards(id);
  },

  onTapBoard(e: WechatMiniprogram.TouchEvent) {
    const { id, name } = e.currentTarget.dataset as { id: string; name: string };
    if (!id) return;
    wx.navigateTo({ url: `/pages/board/board/index?boardId=${id}&boardName=${encodeURIComponent(name)}` });
  },

  onTapSubBoard(e: WechatMiniprogram.TouchEvent) {
    const { id, name } = e.currentTarget.dataset as { id: string; name: string };
    if (!id) return;
    wx.navigateTo({ url: `/pages/board/board/index?boardId=${id}&boardName=${encodeURIComponent(name)}` });
  },

  /** 介绍入口（catchtap 防冒泡到版块点击） */
  showBoardIntro(e: WechatMiniprogram.TouchEvent) {
    const board = e.currentTarget.dataset.board as BoardVo;
    if (!board) return;
    const childrenText = (board.children || [])
      .map((c: SubBoardVo) => c.name)
      .join(' / ');
    this.setData({
      introVisible: true,
      introBoard: {
        id: board.id,
        name: board.name,
        intro: board.intro || '暂无介绍',
        postCount: board.postCount,
        hasChildren: board.children && board.children.length > 0,
        childrenText,
      },
    });
  },

  hideBoardIntro() {
    this.setData({ introVisible: false });
  },

  /** 弹窗遮罩点击关闭（内容区 catchtap 防穿透） */
  noop() {
    // catchtap 占位：阻止冒泡
  },

  goIntroBoard() {
    const board = this.data.introBoard;
    if (!board.id) return;
    this.setData({ introVisible: false });
    wx.navigateTo({
      url: `/pages/board/board/index?boardId=${board.id}&boardName=${encodeURIComponent(board.name)}`,
    });
  },
});
