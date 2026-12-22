import type { AppInstance } from '../../app';
import {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  getUnreadCounts,
  type NotificationVo,
  type NotificationCategory,
  type UnreadCounts,
} from '../../services/notification';
import { requestJobApplySubscribe, requestJobStatusSubscribe } from '../../services/subscribe-message';
import { checkApplyReminder } from '../../services/merchant';
import { formatTime } from '../../utils/auth';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import { setNotificationUnreadTotal } from './unread-store';

// 顶部三张分类大卡（沿用现有 apply/system/order 三分法）
const CATEGORY_CARDS: Array<{ value: NotificationCategory; label: string; iconText: string }> = [
  { value: 'apply', label: '报名', iconText: '报' },
  { value: 'system', label: '系统', iconText: '系' },
  { value: 'order', label: '订单', iconText: '单' },
];

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  apply: '报名',
  system: '系统',
  order: '订单',
};

interface CategoryCard {
  value: NotificationCategory;
  label: string;
  iconText: string;
  badgeText: string;
}

// 现有 VO 无头像/昵称字段，允许未来下发可选字段；缺失时用分类占位
type NotificationWithSender = NotificationVo & {
  avatarUrl?: string | null;
  nickname?: string | null;
};

interface NotificationDisplayItem extends NotificationVo {
  timeText: string;
  avatarText: string;
  avatarUrl: string;
  nickname: string;
}

function formatBadge(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

function buildCategoryCards(unreadCounts: UnreadCounts): CategoryCard[] {
  return CATEGORY_CARDS.map((card) => ({
    ...card,
    badgeText: formatBadge(unreadCounts[card.value] ?? 0),
  }));
}

function isVisibleNotification(notification: NotificationVo): boolean {
  return !notification.targetAnonymous;
}

async function listVisibleNotifications(
  unreadOnly: boolean,
  category?: NotificationCategory,
  anonymousContentEnabled = false,
): Promise<NotificationVo[]> {
  if (anonymousContentEnabled) {
    return (await listNotifications(unreadOnly, 1, category)).list;
  }
  const notifications: NotificationVo[] = [];
  let page = 1;

  while (true) {
    const response = await listNotifications(unreadOnly, page, category);
    notifications.push(...response.list);
    if (
      response.list.length === 0
      || notifications.length >= response.total
      || response.list.length < response.pageSize
    ) {
      break;
    }
    page += 1;
  }

  return notifications.filter(isVisibleNotification);
}

// 消息列表共用视图：用户端独立页（pages/notifications 薄壳）+ 商家 shell notifications panel 共用
// 不用 pageLifetimes.show（商家 shell 内会刷隐藏 panel）；由宿主 onShow/onReady / onPanelShow 调 refresh()
// merchant_candidates 跳转事件化交宿主（用户端 navigateTo / 商家 panel switchtab 切 tab）
Component({
  options: {
    addGlobalClass: true,
  },

  data: {
    activeCategory: '' as '' | NotificationCategory,
    categoryCards: buildCategoryCards({ apply: 0, system: 0, order: 0 }),
    notifications: [] as NotificationDisplayItem[],
    unreadCount: 0,
    unreadCounts: { apply: 0, system: 0, order: 0 } as UnreadCounts,
    loading: false,
    isMerchant: false,
    anonymousContentEnabled: false,
  },

  lifetimes: {
    attached() {
      bindAnonymousContentVisibility(this, (enabled) => {
        const notifications = enabled
          ? this.data.notifications
          : this.data.notifications.filter(isVisibleNotification);
        this.setData({
          anonymousContentEnabled: enabled,
          ...(!enabled
            ? {
                notifications,
                unreadCount: notifications.filter((notification) => !notification.read).length,
              }
            : {}),
        });
      });
    },
    detached() {
      unbindAnonymousContentVisibility(this);
    },
  },

  methods: {
    /** 宿主调用刷新（用户端薄壳 onShow/onReady / 商家 panel onPanelShow） */
    async refresh() {
      const app = getApp<AppInstance>();
      if (!app.requireAuth()) return;
      const anonymousContentEnabled = await app.getAnonymousContentVisibility();
      const role = app.globalData.currentRole;
      this.setData({ isMerchant: role === 'MERCHANT', anonymousContentEnabled });
      // M4-02 报名处理提醒（懒检查）：商家进消息页先检查，超时未联系 PENDING 报名产生站内提醒
      if (role === 'MERCHANT') {
        try { await checkApplyReminder(); } catch { /* 不影响列表加载 */ }
      }
      await Promise.all([this.load(), this.loadUnreadCounts()]);
    },

    async load() {
      this.setData({ loading: true });
      try {
        if (this.data.anonymousContentEnabled) {
          const response = await listNotifications(
            false,
            1,
            this.data.activeCategory || undefined,
          );
          this.setData({
            notifications: response.list.map((notification) => this.toDisplayItem(notification)),
            unreadCount: response.unreadCount,
          });
          return;
        }
        const visibleNotifications = await listVisibleNotifications(
          false,
          this.data.activeCategory || undefined,
          false,
        );
        this.setData({
          notifications: visibleNotifications.map((notification) => this.toDisplayItem(notification)),
          unreadCount: visibleNotifications.filter((notification) => !notification.read).length,
        });
      } catch {
        /* toast */
      } finally {
        this.setData({ loading: false });
      }
    },

    toDisplayItem(notification: NotificationVo): NotificationDisplayItem {
      const category = this.categoryForType(notification.type);
      const label = CATEGORY_LABELS[category];
      const sender = notification as NotificationWithSender;
      const nickname = (sender.nickname ?? '').trim();
      return {
        ...notification,
        timeText: formatTime(notification.createdAt),
        avatarText: label.slice(0, 1),
        avatarUrl: sender.avatarUrl ?? '',
        nickname: nickname || `${label}通知`,
      };
    },

    applyUnreadCounts(counts: UnreadCounts) {
      this.setData({
        unreadCounts: counts,
        categoryCards: buildCategoryCards(counts),
      });
      setNotificationUnreadTotal(counts.apply + counts.system + counts.order);
    },

    async loadUnreadCounts() {
      try {
        if (this.data.anonymousContentEnabled) {
          this.applyUnreadCounts(await getUnreadCounts());
          return;
        }
        const entries = await Promise.all(
          CATEGORY_CARDS.map(async (card) => [
            card.value,
            (await listVisibleNotifications(true, card.value, false)).length,
          ] as const),
        );
        const counts = {
          apply: 0,
          system: 0,
          order: 0,
          ...Object.fromEntries(entries),
        } as UnreadCounts;
        this.applyUnreadCounts(counts);
      } catch {
        /* 忽略 */
      }
    },

    async onCategoryTap(e: WechatMiniprogram.TouchEvent) {
      const value = e.currentTarget.dataset.value as '' | NotificationCategory;
      if (value === this.data.activeCategory) return;
      this.setData({ activeCategory: value });
      await this.load();
    },

    async showAllCategories() {
      if (this.data.activeCategory === '') return;
      this.setData({ activeCategory: '' });
      await this.load();
    },

    async tapNotification(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      const item = this.data.notifications.find((n) => n.id === id);
      if (item && !item.read) {
        await markNotificationRead(id);
        const newUnread = Math.max(0, this.data.unreadCount - 1);
        const cat = this.categoryForType(item.type);
        const unreadCounts = {
          ...this.data.unreadCounts,
          [cat]: Math.max(0, this.data.unreadCounts[cat] - 1),
        } as UnreadCounts;
        this.setData({
          notifications: this.data.notifications.map((n) =>
            n.id === id ? { ...n, read: true } : n,
          ),
          unreadCount: newUnread,
          unreadCounts,
          categoryCards: buildCategoryCards(unreadCounts),
        });
        setNotificationUnreadTotal(unreadCounts.apply + unreadCounts.system + unreadCounts.order);
      }
      if (item?.targetType && item.targetId) {
        this.goTarget(item.targetType, item.targetId, item.extraId);
      }
    },

    categoryForType(type: string): NotificationCategory {
      if (['job_apply', 'job_accept', 'job_complete', 'job_reject', 'job_review_from_merchant', 'job_apply_reminder'].includes(type)) {
        return 'apply';
      }
      if (type === 'payment_paid') {
        return 'order';
      }
      return 'system';
    },

    goTarget(targetType: string, targetId: string, extraId?: string | null) {
      if (targetType === 'post') {
        const anchor = extraId ? `&commentId=${extraId}` : '';
        wx.navigateTo({ url: `/pages/post-detail/index?id=${targetId}${anchor}` });
      } else if (targetType === 'user') {
        wx.navigateTo({
          url: `/pages/user-profile/index?id=${encodeURIComponent(targetId)}`,
        });
      } else if (
        (targetType === 'anon_post' || targetType === 'anon-post')
        && this.data.anonymousContentEnabled
      ) {
        wx.navigateTo({ url: `/pages/treehole/detail/index?id=${targetId}` });
      } else if (targetType === 'job_post') {
        wx.navigateTo({ url: `/pages/job/detail/index?id=${targetId}` });
      } else if (targetType === 'application') {
        wx.navigateTo({ url: '/pages/job/my-applications/index' });
      } else if (targetType === 'merchant_candidates') {
        // candidates 非 tabBar 页，事件化交宿主：用户端薄壳 navigateTo / 商家 panel switchtab 切 tab
        this.triggerEvent('opencandidates');
      } else if (targetType === 'activity') {
        wx.navigateTo({ url: `/pages/activity/detail/index?id=${targetId}` });
      }
    },

    async readAll() {
      if (this.data.unreadCount === 0) return;
      await markAllNotificationsRead();
      const unreadCounts: UnreadCounts = { apply: 0, system: 0, order: 0 };
      this.setData({
        notifications: this.data.notifications.map((n) => ({ ...n, read: true })),
        unreadCount: 0,
        unreadCounts,
        categoryCards: buildCategoryCards(unreadCounts),
      });
      setNotificationUnreadTotal(0);
      wx.showToast({ title: '全部已读', icon: 'success' });
    },

    // M4-04 微信订阅授权入口
    async enableApplySubscribe() {
      const ok = await requestJobApplySubscribe();
      wx.showToast({
        title: ok ? '已开启报名提醒' : '授权未生效',
        icon: ok ? 'success' : 'none',
      });
    },

    async enableStatusSubscribe() {
      const ok = await requestJobStatusSubscribe();
      wx.showToast({
        title: ok ? '已开启状态提醒' : '授权未生效',
        icon: ok ? 'success' : 'none',
      });
    },
  },
});
