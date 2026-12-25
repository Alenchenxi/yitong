import type { AppInstance } from '../../../app';
import { listReleaseTopics, type BoardVo, type SubBoardVo } from '../../../services/board';

// P3 发帖器版块/话题选择页（duoduo pages/release/selectTopic 形态）：
// 分区彩色分组头 + 版块网格；选中版块后通过 eventChannel 回传发帖页（父版块有子版块时按 duoduo 默认选中第一个子版块）。
// 数据来自 GET /board/topics（全部分区 + 启用版块 + 子版块，前端不写死）；根节点 theme-{{theme}}。
interface TopicGroupView {
  id: string;
  name: string;
  color: string;
  boards: BoardVo[];
}

export interface TopicSelection {
  groupId: string;
  groupName: string;
  topicId: string;
  topicName: string;
  topicIntro: string;
  subBoardId: string;
  subBoardName: string;
  subBoards: SubBoardVo[];
}

// 分区头色板（duoduo topic group color；平台主色打头，按分区下标循环）
const GROUP_COLORS = ['#F9C801', '#4E8CFF', '#FF7A45', '#36CFC9', '#9254DE', '#52C41A'];

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    groups: [] as TopicGroupView[],
    loading: false,
    loadFailed: false,
    selectedTopicId: '',
    selectedSubId: '',
  },

  themeUnsubscribe: null as (() => void) | null,
  _loadSeq: 0,
  _selecting: false, // 防连点：点选后延迟约 500ms 返回期间忽略重复点击
  navTimer: null as ReturnType<typeof setTimeout> | null,

  onLoad(options: { topicId?: string; subId?: string }) {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    this.setData({
      selectedTopicId: options.topicId || '',
      selectedSubId: options.subId || '',
    });
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const state = app.getThemeState();
      this.setData({ theme, themeColorName: state.themeColorName, themeColor: state.themeColor });
      app.syncThemeChrome();
    });
    void this.loadTopics();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
    if (this.navTimer) {
      clearTimeout(this.navTimer);
      this.navTimer = null;
    }
  },

  onPullDownRefresh() {
    void this.loadTopics().finally(() => wx.stopPullDownRefresh());
  },

  async loadTopics() {
    const seq = ++this._loadSeq;
    this.setData({ loading: true, loadFailed: false });
    try {
      const list = await listReleaseTopics();
      if (seq !== this._loadSeq) return;
      const groups: TopicGroupView[] = list
        .filter((g) => g.boards.length > 0)
        .map((g, i) => ({
          id: g.group.id,
          name: g.group.name,
          color: GROUP_COLORS[i % GROUP_COLORS.length] ?? '#F9C801',
          boards: g.boards,
        }));
      this.setData({ groups, loading: false });
    } catch {
      if (seq !== this._loadSeq) return;
      this.setData({ loading: false, loadFailed: true, groups: [] });
    }
  },

  retryLoad() {
    void this.loadTopics();
  },

  /** 选择版块：有子版块时默认选中第一个子版块（duoduo DuoRelease.checkTopicFromSelectPage 同口径）；点选后延迟约 500ms 返回 */
  onTapTopic(e: WechatMiniprogram.TouchEvent) {
    const { topic, group } = e.currentTarget.dataset as { topic?: BoardVo; group?: TopicGroupView };
    if (!topic?.id || !group || this._selecting) return;
    this._selecting = true;
    const subBoards = topic.children ?? [];
    const firstSub = subBoards[0];
    const selection: TopicSelection = {
      groupId: group.id,
      groupName: group.name,
      topicId: topic.id,
      topicName: topic.name,
      topicIntro: topic.intro ?? '',
      subBoardId: firstSub?.id ?? '',
      subBoardName: firstSub?.name ?? '',
      subBoards,
    };
    this.setData({ selectedTopicId: topic.id, selectedSubId: firstSub?.id ?? '' });
    const channel = (
      this as unknown as {
        getOpenerEventChannel?: () => { emit?: (name: string, data: TopicSelection) => void };
      }
    ).getOpenerEventChannel?.();
    channel?.emit?.('selectTopic', selection);
    // duoduo selectTopic：setTimeout 500ms 后 navigateBack，先呈现选中态
    this.navTimer = setTimeout(() => {
      this.navTimer = null;
      wx.navigateBack();
    }, 500);
  },
});
