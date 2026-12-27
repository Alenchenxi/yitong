import type { AppInstance } from '../../../app';
import { getBoardLeaderboard, type BoardLeaderboardItemVo } from '../../../services/board';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

// P24-10 版块贡献榜：近 N 天按版块（缺省全站）聚合发帖/评论/获赞 Top 用户；
// 匿名帖聚合为「匿名同学」伪条目（服务端 0 真实 uid），版式参考社团榜 + 平台统一主题。
type LeaderboardItemView = BoardLeaderboardItemVo & {
  medal: string;
  hasAvatar: boolean;
  avatarText: string;
  podiumClass: string; // 领奖台样式类：first / second / third（非前三为空）
};

const MEDALS: Record<number, string> = { 1: '/assets/icons/ui-medal-1.png', 2: '/assets/icons/ui-medal-2.png', 3: '/assets/icons/ui-medal-3.png' };
const PODIUM_CLASS: Record<number, string> = { 1: 'first', 2: 'second', 3: 'third' };

function toItemView(item: BoardLeaderboardItemVo): LeaderboardItemView {
  const nickname = item.nickname || (item.anonymous ? '匿名同学' : '校园用户');
  return {
    ...item,
    nickname,
    medal: MEDALS[item.rank] ?? '',
    hasAvatar: !!item.avatarUrl,
    avatarText: nickname.slice(0, 1) || '?',
    podiumClass: PODIUM_CLASS[item.rank] ?? '',
  };
}

Page({
  data: {
    ...themePageInitData(),
    boardId: '',
    boardName: '',
    days: 7,
    list: [] as LeaderboardItemView[],
    top3: [] as LeaderboardItemView[], // 领奖台顺序：亚军 / 冠军 / 季军
    restList: [] as LeaderboardItemView[], // 第 4 名起
    me: null as LeaderboardItemView | null,
    loading: false,
    loaded: false,
    refreshing: false, // P29 scroll-view 下拉刷新受控态
  },

  themeUnsubscribe: null as (() => void) | null,
  reqSeq: 0,
  destroyed: false,

  onLoad(query: Record<string, string | undefined>) {
    this.themeUnsubscribe = bindThemePage(this);
    let boardName = '';
    try {
      boardName = query.boardName ? decodeURIComponent(query.boardName) : '';
    } catch {
      boardName = query.boardName ?? '';
    }
    this.setData({ boardId: query.boardId ?? '', boardName });
  },

  onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    getApp<AppInstance>().syncThemeChrome();
    void this.load();
  },

  onUnload() {
    this.destroyed = true;
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  switchDays(e: WechatMiniprogram.TouchEvent) {
    const days = Number(e.currentTarget.dataset.days);
    if (days !== 7 && days !== 30) return;
    if (days === this.data.days) return;
    this.setData({ days });
    void this.load();
  },

  // P29 scroll-view 下拉刷新（页面级 onPullDownRefresh 已移除，json 不再启用）
  async onRefresh() {
    if (this.data.refreshing) return;
    this.setData({ refreshing: true });
    try {
      await this.load();
    } finally {
      this.setData({ refreshing: false });
    }
  },

  async load() {
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) {
      this.setData({ loading: false, loaded: true });
      wx.stopPullDownRefresh();
      return;
    }
    const seq = ++this.reqSeq;
    const days = this.data.days;
    this.setData({ loading: true });
    try {
      const res = await getBoardLeaderboard({
        boardId: this.data.boardId || undefined,
        days,
        limit: 50,
        communityId: app.globalData.activeCommunityId || undefined,
      });
      if (this.destroyed || seq !== this.reqSeq) return;
      const list = res.list.map(toItemView);
      const byRank = new Map(list.map((item) => [item.rank, item] as const));
      // 领奖台顺序：亚军(2) / 冠军(1) / 季军(3)，缺失的档位跳过
      const top3 = [byRank.get(2), byRank.get(1), byRank.get(3)].filter(
        (item): item is LeaderboardItemView => !!item,
      );
      const restList = list.filter((item) => item.rank > 3);
      this.setData({
        boardName: this.data.boardName || res.boardName,
        list,
        top3,
        restList,
        me: res.me ? toItemView(res.me) : null,
        loaded: true,
      });
    } catch {
      if (!this.destroyed && seq === this.reqSeq) this.setData({ loaded: true });
    } finally {
      if (!this.destroyed && seq === this.reqSeq) this.setData({ loading: false });
      wx.stopPullDownRefresh();
    }
  },
});
