// P7 独立赞赏墙页（对齐逆向 packagesA/admireWall）：
// 展示「N 人已赞赏」「共获得 X 人品赞赏」+ 赞赏者头像网格；无赞赏时展示「还没有人赞赏」。
// 路由：/pages/post-detail/admire-wall?targetType=POST|COMMENT&targetId=...
// 兼容逆向 targetId=postId|commentId 形态（未传 targetType 时自动识别）。
import type { AppInstance } from '../../app';
import { getAdmireWall, type AdmireTargetType } from '../../services/reward';

interface AvatarItem {
  url: string;
  text: string;
}

interface PageData {
  theme: 'light' | 'dark';
  themeColorName: string;
  themeColor: string;
  targetType: AdmireTargetType;
  targetId: string;
  avatarList: string[];
  avatarItems: AvatarItem[];
  count: number;
  total: number;
  countText: string;
  totalText: string;
  hasLoad: boolean;
  loading: boolean;
  loadFailed: boolean;
  emptyText: string;
}

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    targetType: 'POST' as AdmireTargetType,
    targetId: '',
    avatarList: [] as string[],
    avatarItems: [] as AvatarItem[],
    count: 0,
    total: 0,
    countText: '',
    totalText: '',
    hasLoad: false,
    loading: false,
    loadFailed: false,
    emptyText: '还没有人赞赏',
  } as PageData,

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { targetType?: string; targetId?: string }) {
    const app = getApp<AppInstance>();
    this.themeUnsubscribe = app.subscribeTheme((theme) => {
      const themeState = app.getThemeState();
      this.setData({ theme, themeColorName: themeState.themeColorName, themeColor: themeState.themeColor });
      app.syncThemeChrome();
    });
    const themeState = app.getThemeState();
    let targetType: AdmireTargetType = options?.targetType === 'COMMENT' ? 'COMMENT' : 'POST';
    let targetId = options?.targetId ? decodeURIComponent(options.targetId) : '';
    if (!options?.targetType && targetId.includes('|')) {
      const [postId, commentId] = targetId.split('|');
      targetType = commentId ? 'COMMENT' : 'POST';
      targetId = commentId || postId || '';
    }
    wx.setNavigationBarTitle({ title: '赞赏墙' });
    this.setData({
      theme: themeState.theme,
      themeColorName: themeState.themeColorName,
      themeColor: themeState.themeColor,
      targetType,
      targetId,
    });
    if (!app.requireAuth()) return;
    void this.loadWall();
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async loadWall() {
    if (!this.data.targetId) {
      this.setData({ hasLoad: true, loading: false, loadFailed: true, emptyText: '赞赏目标不存在' });
      return;
    }
    this.setData({ loading: true, loadFailed: false });
    try {
      const r = await getAdmireWall(this.data.targetType, this.data.targetId);
      const avatarList = r.avatarList ?? [];
      this.setData({
        avatarList,
        avatarItems: avatarList.map((url) => ({ url, text: '赞' })),
        count: r.count ?? 0,
        total: r.total ?? 0,
        countText: `${r.count ?? 0} 人已赞赏`,
        totalText: `共获得 ${r.total ?? 0} 校园豆赞赏`,
        hasLoad: true,
        loading: false,
        loadFailed: false,
        emptyText: '还没有人赞赏',
      });
    } catch {
      this.setData({
        hasLoad: true,
        loading: false,
        loadFailed: true,
        emptyText: '加载失败，点击重试',
      });
    }
  },

  retry() {
    if (this.data.loadFailed) void this.loadWall();
  },
});
