import type { AppInstance } from '../../app';
import {
  listAllFavorites,
  deleteFavorite,
  type FavoriteListTargetType,
  type FavoriteVo,
} from '../../services/favorite';
import { formatTime } from '../../utils/auth';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import {
  bindJobModuleVisibility,
  unbindJobModuleVisibility,
} from '../../utils/job-module';
import { bindThemePage, themePageInitData } from '../../stores/theme';

type TabKey = FavoriteListTargetType | 'all';

// P31 WXML 视图模型：展示字段全部在 TS 预计算，模板零方法调用
interface FavoriteView extends FavoriteVo {
  typeLabel: string;
  timeText: string;
  checked: boolean; // 管理态勾选
}

const TYPE_LABELS: Record<string, string> = {
  post: '表白墙',
  post_track: '表白墙',
  anon_post: '秘密校园',
  job_post: '兼职',
  board_follow: '版块',
};

function typeLabelOf(targetType: FavoriteListTargetType): string {
  return TYPE_LABELS[targetType] ?? '收藏';
}

function toViews(list: FavoriteVo[]): FavoriteView[] {
  return list.map((item) => ({
    ...item,
    typeLabel: typeLabelOf(item.targetType),
    timeText: formatTime(item.createdAt),
    checked: false,
  }));
}

function countChecked(items: FavoriteView[]): { selectedCount: number; allSelected: boolean } {
  const selectedCount = items.filter((item) => item.checked).length;
  return { selectedCount, allSelected: items.length > 0 && selectedCount === items.length };
}

Page({
  data: {
    ...themePageInitData(),
    tab: 'all' as TabKey,
    keyword: '',
    items: [] as FavoriteView[],
    total: 0,
    loading: false,
    emptyText: '你还未收藏任何帖子',
    anonymousContentEnabled: false,
    jobModuleEnabled: false,
    manageMode: false, // 管理态（右上管理按钮 → 卡片勾选 + 底部批量操作栏）
    selectedCount: 0,
    allSelected: false,
    batchRemoving: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentVisibility(this, (enabled) => {
      this.updateAnonymousContentVisibility(enabled);
    });
    bindJobModuleVisibility(this, (enabled) => {
      this.updateJobModuleVisibility(enabled);
    });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindJobModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  updateAnonymousContentVisibility(enabled: boolean) {
    const tab = !enabled && this.data.tab === 'anon_post' ? 'all' : this.data.tab;
    const items = enabled
      ? this.data.items
      : this.data.items.filter((item) => !item.targetAnonymous);
    this.setData({
      anonymousContentEnabled: enabled,
      tab,
      items,
      ...countChecked(items),
      ...(!enabled ? { total: items.length } : {}),
    });
    if (this.data.tab !== tab) this.reload();
  },

  updateJobModuleVisibility(enabled: boolean) {
    const tab = !enabled && this.data.tab === 'job_post' ? 'all' as TabKey : this.data.tab;
    const items = enabled
      ? this.data.items
      : this.data.items.filter((item) => item.targetType !== 'job_post');
    this.setData({
      jobModuleEnabled: enabled,
      tab,
      items,
      ...countChecked(items),
      ...(!enabled ? { total: items.length } : {}),
    });
    if (this.data.tab !== tab) this.reload();
  },

  async onShow() {
    if (!this.themeUnsubscribe) this.themeUnsubscribe = bindThemePage(this);
    const app = getApp<AppInstance>();
    if (!app.requireAuth()) return;
    const anonymousContentEnabled = await app.getAnonymousContentVisibility();
    this.updateAnonymousContentVisibility(anonymousContentEnabled);
    const jobModuleEnabled = await app.getJobModuleVisibility();
    this.updateJobModuleVisibility(jobModuleEnabled);
    this.reload();
  },

  switchTab(e: WechatMiniprogram.TouchEvent) {
    const t = (e.currentTarget.dataset.tab as TabKey) ?? 'all';
    if (t === this.data.tab) return;
    this.setData({ tab: t });
    this.reload();
  },

  onKeywordInput(e: WechatMiniprogram.Input) {
    this.setData({ keyword: e.detail.value || '' });
  },

  onSearchConfirm() {
    this.reload();
  },

  onClearKeyword() {
    this.setData({ keyword: '' });
    this.reload();
  },

  async reload() {
    this.setData({ loading: true });
    try {
      const targetType = this.data.tab === 'all' ? undefined : (this.data.tab as FavoriteListTargetType);
      const favorites = await listAllFavorites(targetType, this.data.keyword);
      const visibleItems = favorites.filter((item) =>
        (this.data.anonymousContentEnabled || !item.targetAnonymous)
        && (this.data.jobModuleEnabled || item.targetType !== 'job_post'));
      const views = toViews(visibleItems);
      const hasKeyword = this.data.keyword.trim().length > 0;
      this.setData({
        items: views,
        total: views.length,
        emptyText: hasKeyword ? '没有找到匹配的收藏' : '你还未收藏任何帖子',
        selectedCount: 0,
        allSelected: false,
      });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  async onUnfavorite(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    try {
      await deleteFavorite(id);
      wx.showToast({ title: '已取消收藏', icon: 'success' });
      this.reload();
    } catch {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  // ===== 管理态：右上管理按钮 / 卡片勾选 / 底部全选 + 批量取消收藏 =====

  onToggleManage() {
    const next = !this.data.manageMode;
    const items = next
      ? this.data.items
      : this.data.items.map((item) => (item.checked ? { ...item, checked: false } : item));
    this.setData({
      manageMode: next,
      items,
      selectedCount: 0,
      allSelected: false,
    });
  },

  onCardTap(e: WechatMiniprogram.TouchEvent) {
    if (this.data.manageMode) {
      const favId = e.currentTarget.dataset.favId as string;
      this.toggleChecked(favId);
      return;
    }
    this.goTarget(e);
  },

  toggleChecked(favId: string) {
    if (!favId) return;
    const index = this.data.items.findIndex((item) => item.id === favId);
    if (index < 0) return;
    const items = this.data.items.map((item, i) =>
      i === index ? { ...item, checked: !item.checked } : item,
    );
    this.setData({ items, ...countChecked(items) });
  },

  onToggleSelectAll() {
    if (this.data.items.length === 0) return;
    const next = !this.data.allSelected;
    const items = this.data.items.map((item) =>
      item.checked === next ? item : { ...item, checked: next },
    );
    this.setData({ items, ...countChecked(items) });
  },

  onBatchRemove() {
    if (this.data.batchRemoving) return;
    const targets = this.data.items.filter((item) => item.checked);
    if (targets.length === 0) {
      wx.showToast({ title: '请先选择要取消收藏的内容', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '取消收藏',
      content: `确定取消收藏选中的 ${targets.length} 个内容吗？`,
      success: (res) => {
        if (res.confirm) void this.doBatchRemove(targets.map((item) => item.id));
      },
    });
  },

  async doBatchRemove(ids: string[]) {
    this.setData({ batchRemoving: true });
    let ok = 0;
    let fail = 0;
    for (const id of ids) {
      try {
        await deleteFavorite(id);
        ok += 1;
      } catch {
        fail += 1;
      }
    }
    this.setData({
      batchRemoving: false,
      manageMode: false,
      selectedCount: 0,
      allSelected: false,
    });
    if (fail === 0) {
      wx.showToast({ title: `已取消 ${ok} 条收藏`, icon: 'success' });
    } else if (ok === 0) {
      wx.showToast({ title: '操作失败', icon: 'none' });
    } else {
      wx.showToast({ title: `已取消 ${ok} 条，${fail} 条失败`, icon: 'none' });
    }
    await this.reload();
  },

  // 跳转到对应目标详情（按 targetType 路由；树洞/兼职受对应平台开关控制）
  goTarget(e: WechatMiniprogram.TouchEvent) {
    const { type, id, route } = e.currentTarget.dataset as {
      type: FavoriteListTargetType;
      id: string;
      route?: string;
    };
    if (!id) return;
    if (type === 'post' || type === 'post_track') {
      wx.navigateTo({ url: `/pages/post-detail/index?id=${encodeURIComponent(id)}` });
    } else if (type === 'job_post' && this.data.jobModuleEnabled) {
      wx.navigateTo({ url: `/pages/job/detail/index?id=${encodeURIComponent(id)}` });
    } else if (type === 'anon_post' && this.data.anonymousContentEnabled) {
      wx.navigateTo({ url: `/pages/treehole/detail/index?id=${encodeURIComponent(id)}` });
    } else if (type === 'board_follow' && route) {
      wx.navigateTo({ url: route });
    }
  },

  // 暴露供 wxml 使用的辅助函数（保留兼容；卡片展示使用预计算字段）
  typeLabel(t: FavoriteListTargetType): string {
    return typeLabelOf(t);
  },
});
