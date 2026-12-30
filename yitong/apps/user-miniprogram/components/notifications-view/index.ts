import type { AppInstance } from '../../app';
import {
  deleteNotification,
  listNotifications,
  listTrackedPosts,
  markNotificationRead,
  markAllNotificationsRead,
  getUnreadCounts,
  reportNotification,
  type NotificationVo,
  type NotificationCategory,
  type UnreadCounts,
  type InteractGroup,
} from '../../services/notification';
import type { ReportSheetInstance, ReportSubmitDetail } from '../../services/report';
import { toggleFavorite } from '../../services/favorite';
import { requestJobApplySubscribe, requestJobStatusSubscribe } from '../../services/subscribe-message';
import { checkApplyReminder } from '../../services/merchant';
import { formatTime } from '../../utils/auth';
import {
  bindAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../utils/anonymous-content';
import {
  bindSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../utils/social-module';
import { setNotificationUnreadTotal, setChatUnreadTotal, refreshChatUnreadTotal } from './unread-store';
import {
  isTrackMarkedRead,
  markTrackRead,
  markTracksRead,
  trackReadMarker,
} from './track-read-store';

// 顶部四张分类大卡（P9：保留 apply/system/order，新增 interact 互动消息；P18-4：108rpx 图标块）
const CATEGORY_CARDS: Array<{
  value: NotificationCategory;
  label: string;
  iconText: string;
  iconClass: string;
}> = [
  { value: 'apply', label: '报名', iconText: '报', iconClass: 'entry-icon-apply' },
  { value: 'system', label: '系统', iconText: '系', iconClass: 'entry-icon-system' },
  { value: 'order', label: '订单', iconText: '单', iconClass: 'entry-icon-order' },
  { value: 'interact', label: '互动', iconText: '动', iconClass: 'entry-icon-interact' },
];

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  apply: '报名',
  system: '系统',
  order: '订单',
  interact: '互动',
};

// P9 互动消息分组（对齐逆向：评论 / 赞·赞赏 / 攒局消息 + 帖子动态）
type InteractTabValue = 'comment' | 'like' | 'party' | 'track';

const INTERACT_TABS: Array<{
  value: InteractTabValue;
  label: string;
  iconText: string;
  iconClass: string;
}> = [
  { value: 'comment', label: '评论', iconText: '评', iconClass: 'entry-icon-comment' },
  { value: 'like', label: '赞·赞赏', iconText: '赞', iconClass: 'entry-icon-like' },
  { value: 'party', label: '攒局消息', iconText: '局', iconClass: 'entry-icon-party' },
  { value: 'track', label: '帖子动态', iconText: '帖', iconClass: 'entry-icon-track' },
];

const INTERACT_TAB_LABELS: Record<InteractTabValue, string> = {
  comment: '评论',
  like: '赞·赞赏',
  party: '攒局消息',
  track: '帖子动态',
};

const INTERACT_EMPTY_TEXTS: Record<InteractTabValue, string> = {
  comment: '- 暂无评论 -',
  like: '- 暂无赞·赞赏 -',
  party: '- 暂无攒局消息 -',
  track: '- 暂无追踪的帖子 -',
};

const LIST_EMPTY_TEXT = '- 暂无消息 -';

const INTERACT_AVATAR_TEXTS: Record<InteractGroup, string> = {
  comment: '评',
  like: '赞',
  party: '局',
};

const INTERACT_GROUP_LABELS: Record<InteractGroup, string> = {
  comment: '评论',
  like: '赞·赞赏',
  party: '攒局消息',
};

type BadgeKind = 'none' | 'dot' | 'number';

interface CategoryCard {
  value: NotificationCategory;
  label: string;
  iconText: string;
  iconClass: string;
  badgeKind: BadgeKind;
  badgeText: string;
}

interface InteractTab {
  value: InteractTabValue;
  label: string;
  iconText: string;
  iconClass: string;
  badgeKind: BadgeKind;
  badgeText: string;
}

// P21-06 通知 VO 已下发发送者头像/昵称/目标缩略图（匿名来源头像恒空）；缺失时用分类占位
interface NotificationDisplayItem extends NotificationVo {
  timeText: string;
  avatarText: string;
  avatarUrl: string;
  nickname: string;
  thumbUrl: string;
  senderAnonymous: boolean;
  summaryText: string;
}

interface TrackedPostDisplayItem {
  favoriteId: string;
  postId: string;
  content: string;
  image: string | null;
  targetAnonymous: boolean;
  hasNew: boolean;
  marker: string;
  timeText: string;
  countText: string;
}

function formatBadge(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

function buildSummaryText(title: string, content: string): string {
  const titleText = (title ?? '').trim();
  const contentText = (content ?? '').trim();
  if (titleText && contentText) return `${titleText}：${contentText}`;
  return titleText || contentText;
}

function buildCategoryCards(unreadCounts: UnreadCounts): CategoryCard[] {
  return CATEGORY_CARDS.map((card) => ({
    ...card,
    badgeKind: 'number' as BadgeKind,
    badgeText: formatBadge(unreadCounts[card.value] ?? 0),
  }));
}

function sumUnreadCounts(counts: UnreadCounts): number {
  return CATEGORY_CARDS.reduce((sum, card) => sum + (counts[card.value] ?? 0), 0);
}

function emptyUnreadCounts(): UnreadCounts {
  return { apply: 0, system: 0, order: 0, interact: 0 };
}

// 兼容未下发 interactGroup 的旧接口：按 type 兜底推断分组
function interactGroupForType(type: string): InteractGroup | null {
  if (type.indexOf('party_') === 0) return 'party';
  if (['post_comment', 'comment_reply', 'comment_mention'].indexOf(type) >= 0) return 'comment';
  if (['post_like', 'comment_like', 'post_reward', 'comment_reward'].indexOf(type) >= 0) return 'like';
  return null;
}

function groupOfNotification(n: NotificationVo): InteractGroup {
  return n.interactGroup ?? interactGroupForType(n.type) ?? 'comment';
}

function buildInteractTabs(
  items: NotificationVo[],
  activeTab: InteractTabValue,
  trackedNewCount: number,
): InteractTab[] {
  return INTERACT_TABS.map((tab) => {
    if (tab.value === 'track') {
      // 帖子动态：圆点角标（badgeText 仅作是否显示的真值，具体个数不展示）
      return {
        ...tab,
        badgeKind: 'dot' as BadgeKind,
        badgeText: formatBadge(trackedNewCount),
      };
    }
    const count = items.filter((n) => !n.read && groupOfNotification(n) === tab.value).length;
    return { ...tab, badgeKind: 'number' as BadgeKind, badgeText: formatBadge(count) };
  });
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
    categoryCards: buildCategoryCards(emptyUnreadCounts()),
    notifications: [] as NotificationDisplayItem[],
    interactNotifications: [] as NotificationDisplayItem[],
    interactTab: 'comment' as InteractTabValue,
    interactTabLabel: INTERACT_TAB_LABELS.comment,
    interactEmptyText: INTERACT_EMPTY_TEXTS.comment,
    interactTabs: buildInteractTabs([], 'comment', 0),
    interactUnread: 0,
    trackedPosts: [] as TrackedPostDisplayItem[],
    trackedLoading: false,
    unreadCount: 0,
    unreadCounts: emptyUnreadCounts(),
    chatUnread: 0,
    chatBadgeText: '',
    loading: false,
    isMerchant: false,
    isDark: false,
    anonymousContentEnabled: false,
    socialEnabled: false,
    readAllEnabled: false,
    emptyText: LIST_EMPTY_TEXT,
    pendingReportId: '',
  },

  lifetimes: {
    attached() {
      bindAnonymousContentVisibility(this, (enabled) => {
        const notifications = enabled
          ? this.data.notifications
          : this.data.notifications.filter(isVisibleNotification);
        const interactNotifications = enabled
          ? this.data.interactNotifications
          : this.data.interactNotifications.filter(isVisibleNotification);
        const trackedPosts = enabled
          ? this.data.trackedPosts
          : this.data.trackedPosts.filter((post) => !post.targetAnonymous);
        const filteredUnread = notifications.filter((notification) => !notification.read).length;
        this.setData({
          anonymousContentEnabled: enabled,
          ...(!enabled
            ? {
                notifications,
                interactNotifications,
                trackedPosts,
                unreadCount: filteredUnread,
                readAllEnabled: this.data.activeCategory === 'interact'
                  ? (this.data.interactTab === 'track'
                    ? trackedPosts.some((post) => post.hasNew)
                    : interactNotifications.some((notification) => !notification.read))
                  : filteredUnread > 0,
              }
            : {}),
        });
        if (this.data.activeCategory === 'interact') {
          this.applyInteractView(interactNotifications, trackedPosts);
        }
      });
      bindSocialModuleVisibility(this, (enabled) => {
        this.setData({ socialEnabled: enabled });
        if (!enabled) this.applyChatUnread(0);
      });
    },
    detached() {
      unbindAnonymousContentVisibility(this);
      unbindSocialModuleVisibility(this);
    },
  },

  methods: {
    /** 宿主调用刷新（用户端薄壳 onShow/onReady / 商家 panel onPanelShow） */
    async refresh() {
      const app = getApp<AppInstance>();
      if (!app.requireAuth()) return;
      const anonymousContentEnabled = await app.getAnonymousContentVisibility();
      const socialEnabled = await app.getSocialModuleVisibility();
      const role = app.globalData.currentRole;
      const themeState = app.getThemeState();
      this.setData({
        isMerchant: role === 'MERCHANT',
        anonymousContentEnabled,
        socialEnabled,
        isDark: themeState.theme === 'dark',
      });
      // M4-02 报名处理提醒（懒检查）：商家进消息页先检查，超时未联系 PENDING 报名产生站内提醒
      if (role === 'MERCHANT') {
        try { await checkApplyReminder(); } catch { /* 不影响列表加载 */ }
      }
      await Promise.all([
        this.load(),
        this.loadUnreadCounts(),
        socialEnabled ? this.loadChatUnread() : Promise.resolve(),
      ]);
      if (!socialEnabled) this.applyChatUnread(0);
    },

    // P21-06 私聊未读汇总：仅有 anonToken 时才请求 /treehole/chats（无 token 不新建身份）
    async loadChatUnread() {
      if (!this.data.socialEnabled) {
        this.applyChatUnread(0);
        return;
      }
      try {
        const count = await refreshChatUnreadTotal();
        this.applyChatUnread(this.data.socialEnabled ? count : 0);
      } catch {
        /* 静默失败不影响消息列表 */
      }
    },

    applyChatUnread(count: number) {
      const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
      setChatUnreadTotal(safe);
      this.setData({ chatUnread: safe, chatBadgeText: formatBadge(safe) });
    },

    async load() {
      this.setData({ loading: true });
      try {
        if (this.data.activeCategory === 'interact') {
          await this.loadInteract();
          return;
        }
        if (this.data.anonymousContentEnabled) {
          const response = await listNotifications(
            false,
            1,
            this.data.activeCategory || undefined,
          );
          this.setData({
            notifications: response.list.map((notification) => this.toDisplayItem(notification)),
            unreadCount: response.unreadCount,
            readAllEnabled: response.unreadCount > 0,
          });
          return;
        }
        const visibleNotifications = await listVisibleNotifications(
          false,
          this.data.activeCategory || undefined,
          false,
        );
        const visibleUnread = visibleNotifications.filter((notification) => !notification.read).length;
        this.setData({
          notifications: visibleNotifications.map((notification) => this.toDisplayItem(notification)),
          unreadCount: visibleUnread,
          readAllEnabled: visibleUnread > 0,
        });
      } catch {
        /* toast */
      } finally {
        this.setData({ loading: false });
      }
    },

    // P9 互动消息：拉取评论/赞·赞赏/攒局消息，再按当前分组筛选
    async loadInteract() {
      try {
        const all = await listVisibleNotifications(false, 'interact', this.data.anonymousContentEnabled);
        const items = all.map((notification) => this.toDisplayItem(notification));
        this.setData({ interactNotifications: items });
        this.applyInteractView(items);
        if (this.data.interactTab === 'track') {
          await this.loadTrackedPosts();
        }
      } catch {
        /* toast */
      } finally {
        this.setData({ loading: false });
      }
    },

    // 根据互动消息全集 + 当前分组刷新可见列表 / 未读数 / 分组角标
    applyInteractView(
      items?: NotificationDisplayItem[],
      trackedPosts?: TrackedPostDisplayItem[],
    ) {
      const all = items ?? this.data.interactNotifications;
      const tracked = trackedPosts ?? this.data.trackedPosts;
      const tab = this.data.interactTab;
      const unread = all.filter((notification) => !notification.read).length;
      const visible = tab === 'track'
        ? []
        : all.filter((notification) => groupOfNotification(notification) === tab);
      const trackedNewCount = tracked.filter((post) => post.hasNew).length;
      const readAllEnabled = tab === 'track' ? trackedNewCount > 0 : unread > 0;
      this.setData({
        notifications: visible,
        interactUnread: unread,
        unreadCount: unread,
        readAllEnabled,
        interactTabs: buildInteractTabs(all, tab, trackedNewCount),
        interactTabLabel: INTERACT_TAB_LABELS[tab],
        interactEmptyText: INTERACT_EMPTY_TEXTS[tab],
      });
    },

    async loadTrackedPosts() {
      this.setData({ trackedLoading: true });
      try {
        const response = await listTrackedPosts(1, 50);
        const trackedPosts: TrackedPostDisplayItem[] = response.list
          .filter((post) => this.data.anonymousContentEnabled || !post.targetAnonymous)
          .map((post) => {
            const marker = trackReadMarker(post.lastCommentAt, post.trackedAt);
            const hasNew = post.hasNew && !isTrackMarkedRead(post.postId, marker);
            return {
              favoriteId: post.favoriteId,
              postId: post.postId,
              content: post.content,
              image: post.image,
              targetAnonymous: post.targetAnonymous,
              hasNew,
              marker,
              timeText: formatTime(post.lastCommentAt || post.trackedAt),
              countText: post.commentCount > 0
                ? `新增 ${post.commentCount} 条评论`
                : '暂无新评论',
            };
          });
        this.setData({ trackedPosts });
        this.applyInteractView(undefined, trackedPosts);
      } catch {
        /* 忽略 */
      } finally {
        this.setData({ trackedLoading: false });
      }
    },

    toDisplayItem(notification: NotificationVo): NotificationDisplayItem {
      const category = this.categoryForType(notification.type);
      const label = CATEGORY_LABELS[category];
      const group = category === 'interact' ? groupOfNotification(notification) : null;
      const senderAnonymous = !!notification.senderAnonymous;
      const rawNickname = (notification.nickname ?? '').trim();
      const fallbackNickname = senderAnonymous
        ? '匿名同学'
        : (group ? `${INTERACT_GROUP_LABELS[group]}通知` : `${label}通知`);
      return {
        ...notification,
        timeText: formatTime(notification.createdAt),
        avatarText: group ? INTERACT_AVATAR_TEXTS[group] : label.slice(0, 1),
        // 匿名来源头像恒为空，前端走首字占位
        avatarUrl: senderAnonymous ? '' : (notification.avatarUrl ?? ''),
        nickname: rawNickname || fallbackNickname,
        thumbUrl: notification.thumbUrl ?? '',
        senderAnonymous,
        summaryText: buildSummaryText(notification.title, notification.content),
      };
    },

    applyUnreadCounts(counts: UnreadCounts) {
      this.setData({
        unreadCounts: counts,
        categoryCards: buildCategoryCards(counts),
      });
      setNotificationUnreadTotal(sumUnreadCounts(counts));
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
          ...emptyUnreadCounts(),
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

    async onInteractTabTap(e: WechatMiniprogram.TouchEvent) {
      const value = e.currentTarget.dataset.value as InteractTabValue;
      if (value === this.data.interactTab) return;
      this.setData({ interactTab: value });
      this.applyInteractView();
      if (value === 'track') await this.loadTrackedPosts();
    },

    async tapNotification(e: WechatMiniprogram.TouchEvent) {
      const id = e.currentTarget.dataset.id as string;
      const item = this.data.notifications.find((n) => n.id === id);
      if (item && !item.read) {
        await markNotificationRead(id);
        const cat = this.categoryForType(item.type);
        const newUnread = Math.max(0, this.data.unreadCount - 1);
        const unreadCounts = {
          ...this.data.unreadCounts,
          [cat]: Math.max(0, (this.data.unreadCounts[cat] ?? 0) - 1),
        } as UnreadCounts;
        const notifications = this.data.notifications.map((n) =>
          n.id === id ? { ...n, read: true } : n,
        );
        const interactNotifications = this.data.interactNotifications.map((n) =>
          n.id === id ? { ...n, read: true } : n,
        );
        this.setData({
          notifications,
          interactNotifications,
          unreadCount: newUnread,
          unreadCounts,
          categoryCards: buildCategoryCards(unreadCounts),
        });
        if (this.data.activeCategory !== 'interact') {
          this.setData({ readAllEnabled: newUnread > 0 });
        }
        // 返工（P1-1）：仅互动视图下重算互动分组；「全部」视图必须保持原列表与 unreadCount-1
        if (this.data.activeCategory === 'interact') this.applyInteractView(interactNotifications);
        setNotificationUnreadTotal(sumUnreadCounts(unreadCounts));
      }
      if (item?.targetType && item.targetId) {
        this.goTarget(item.targetType, item.targetId, item.extraId, item.type);
      }
    },

    // P26-W3 通知长按操作：举报（复用 report-sheet / 最小接口）与删除（DELETE /notifications/:id）；拉黑按拍板不做
    onNotificationLongPress(e: WechatMiniprogram.TouchEvent) {
      const id = String(e.currentTarget.dataset.id ?? '');
      if (!id) return;
      const item = this.data.notifications.find((n) => n.id === id);
      if (!item) return;
      wx.showActionSheet({
        itemList: ['举报', '删除'],
        success: (res) => {
          if (res.tapIndex === 0) this.openNotificationReport(item);
          else if (res.tapIndex === 1) this.confirmDeleteNotification(item);
        },
      });
    },

    openNotificationReport(item: NotificationDisplayItem) {
      this.setData({ pendingReportId: item.id });
      const sheet = this.selectComponent('#notificationReportSheet') as unknown as ReportSheetInstance | null;
      if (sheet) void sheet.open({ title: '举报消息' });
    },

    onNotificationReportSubmit(e: WechatMiniprogram.CustomEvent<ReportSubmitDetail>) {
      const id = this.data.pendingReportId;
      if (!id) return;
      reportNotification(id, e.detail)
        .then(() => wx.showToast({ title: '举报成功', icon: 'none' }))
        .catch(() => undefined)
        .finally(() => this.setData({ pendingReportId: '' }));
    },

    confirmDeleteNotification(item: NotificationDisplayItem) {
      wx.showModal({
        title: '删除通知',
        content: '删除后不可恢复，确认删除该通知？',
        confirmText: '删除',
        confirmColor: '#FA5051',
        success: (r) => {
          if (r.confirm) void this.doDeleteNotification(item.id);
        },
      });
    },

    async doDeleteNotification(id: string) {
      try {
        await deleteNotification(id);
        wx.showToast({ title: '已删除', icon: 'success' });
        await Promise.all([this.load(), this.loadUnreadCounts()]);
      } catch {
        /* request 已 toast */
      }
    },

    categoryForType(type: string): NotificationCategory {
      if (['job_apply', 'job_accept', 'job_complete', 'job_reject', 'job_review_from_merchant', 'job_apply_reminder'].includes(type)) {
        return 'apply';
      }
      if (type === 'payment_paid') {
        return 'order';
      }
      if (interactGroupForType(type)) {
        return 'interact';
      }
      return 'system';
    },

    goTarget(targetType: string, targetId: string, extraId?: string | null, notificationType?: string) {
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
        // P27 树洞评论赞赏等带 extraId=commentId：透传定位参数；缺失时回落纯详情
        const anchor = extraId ? `&commentId=${encodeURIComponent(extraId)}` : '';
        wx.navigateTo({ url: `/pages/treehole/detail/index?id=${targetId}${anchor}` });
      } else if (targetType === 'credential' || notificationType === 'credential_approved' || notificationType === 'credential_rejected') {
        // P27 学生证件认证审核结果 → 认证页查看状态/驳回原因
        wx.navigateTo({ url: '/pages/settings/credential/index' });
      } else if (targetType === 'job_post') {
        wx.navigateTo({ url: `/pages/job/detail/index?id=${targetId}` });
      } else if (targetType === 'application') {
        wx.navigateTo({ url: '/pages/job/my-applications/index' });
      } else if (targetType === 'merchant_candidates') {
        // candidates 非 tabBar 页，事件化交宿主：用户端薄壳 navigateTo / 商家 panel switchtab 切 tab
        this.triggerEvent('opencandidates');
      } else if (targetType === 'activity') {
        wx.navigateTo({ url: `/pages/activity/detail/index?id=${targetId}` });
      } else if (targetType === 'community') {
        // P2-26 圈子审核结果（community_approved / community_rejected）：进「我的圈子」对应 tab
        const tab = notificationType === 'community_rejected' ? 'rejected' : 'joined';
        wx.navigateTo({ url: `/pages/community/mine/index?tab=${tab}` });
      } else if (targetType === 'party' || targetType === 'party_message') {
        // P9 预留攒局消息跳转（P10 攒局详情页接入）
        wx.navigateTo({ url: `/pages/party/detail/index?id=${targetId}` });
      } else if (targetType === 'drift-bottle') {
        // P25-W2 漂流瓶：匿名内容/交友模块关闭时不跳转；bottle_match=对端 anonId → 名片，其余=瓶子 id → 详情
        if (!this.data.anonymousContentEnabled) return;
        if (!this.data.socialEnabled) {
          wx.showToast({ title: '交友模块已关闭', icon: 'none' });
          return;
        }
        if (notificationType === 'bottle_match') {
          wx.navigateTo({ url: `/pages/bottle/card/index?anonId=${encodeURIComponent(targetId)}` });
        } else {
          wx.navigateTo({ url: `/pages/bottle/detail/index?id=${encodeURIComponent(targetId)}` });
        }
      } else if (targetType === 'bottle-chat') {
        // P25-W2 瓶聊/掉马解冻通知：targetId=对端 anonId → 瓶聊会话
        if (!this.data.anonymousContentEnabled) return;
        if (!this.data.socialEnabled) {
          wx.showToast({ title: '交友模块已关闭', icon: 'none' });
          return;
        }
        wx.navigateTo({ url: `/pages/bottle/chat/index?peerAnonId=${encodeURIComponent(targetId)}` });
      } else if (targetType === 'qiubo') {
        // P25-W2 秋波暗号收到通知：进入「收到的秋波」列表
        if (!this.data.anonymousContentEnabled) return;
        if (!this.data.socialEnabled) {
          wx.showToast({ title: '交友模块已关闭', icon: 'none' });
          return;
        }
        wx.navigateTo({ url: '/pages/bottle/qiubo/received/index' });
      } else if (targetType === 'errand_order' || targetType === 'errand') {
        // P31 跑腿订单通知（errand.service targetType=errand_order；媒体审核 targetType=errand）→ 订单详情
        wx.navigateTo({ url: `/pages/errand/detail/index?id=${encodeURIComponent(targetId)}` });
      } else if (targetType === 'member_vip' || targetType === 'member') {
        // P31 会员购买/到期/自动续费通知 → 会员中心
        wx.navigateTo({ url: '/pages/settings/member/index' });
      } else if (targetType === 'profile') {
        // P31 个人资料图片审核通知 → 账号安全/资料页
        wx.navigateTo({ url: '/pages/account-security/index' });
      } else if (targetType === 'chat') {
        // P31 聊天消息审核撤回通知 → 私信会话列表
        if (!this.data.socialEnabled) {
          wx.showToast({ title: '交友模块已关闭', icon: 'none' });
          return;
        }
        wx.navigateTo({ url: '/pages/treehole/chat-index/index' });
      }
    },

    // P18-4 非商家静态私聊入口（无角标）
    openChatIndex() {
      if (!this.data.socialEnabled) return;
      wx.navigateTo({ url: '/pages/treehole/chat-index/index' });
    },

    // P9 帖子动态：点击进入帖子详情；P18-4 先写本地已读（不调服务端，避免清其他分类未读）
    onTrackedPostTap(e: WechatMiniprogram.TouchEvent) {
      const postId = e.currentTarget.dataset.postId as string;
      if (!postId) return;
      this.markTrackedPostRead(postId);
      wx.navigateTo({ url: `/pages/post-detail/index?id=${postId}` });
    },

    markTrackedPostRead(postId: string) {
      const target = this.data.trackedPosts.find((post) => post.postId === postId);
      if (!target || !target.hasNew) return;
      markTrackRead(target.postId, target.marker);
      const trackedPosts = this.data.trackedPosts.map((post) =>
        post.postId === postId ? { ...post, hasNew: false } : post,
      );
      this.setData({ trackedPosts });
      this.applyInteractView(undefined, trackedPosts);
    },

    // P18-4 帖子动态「全部已读」：仅写本地 track-read-store，不调服务端全部已读
    readAllTracked() {
      const unreadPosts = this.data.trackedPosts.filter((post) => post.hasNew);
      if (unreadPosts.length === 0) return;
      markTracksRead(unreadPosts.map((post) => ({ postId: post.postId, marker: post.marker })));
      const trackedPosts = this.data.trackedPosts.map((post) =>
        post.hasNew ? { ...post, hasNew: false } : post,
      );
      this.setData({ trackedPosts });
      this.applyInteractView(undefined, trackedPosts);
      wx.showToast({ title: '全部已读', icon: 'success' });
    },

    // P9 帖子动态：长按 / 点击取消追踪（复用 P6 马住 post_track）
    onTrackedPostLongPress(e: WechatMiniprogram.TouchEvent) {
      const postId = e.currentTarget.dataset.postId as string;
      this.confirmUntrack(postId);
    },

    onUntrackTap(e: WechatMiniprogram.TouchEvent) {
      const postId = e.currentTarget.dataset.postId as string;
      this.confirmUntrack(postId);
    },

    confirmUntrack(postId: string) {
      if (!postId) return;
      wx.showModal({
        title: '取消追踪',
        content: '取消追踪后会清除该消息，确认取消追踪么？\n注：该条提醒只会出现一次！',
        confirmText: '确定',
        cancelText: '取消',
        success: async (res) => {
          if (!res.confirm) return;
          try {
            await toggleFavorite({ targetType: 'post_track', targetId: postId });
            const trackedPosts = this.data.trackedPosts.filter((post) => post.postId !== postId);
            this.setData({ trackedPosts });
            this.applyInteractView(undefined, trackedPosts);
            wx.showToast({ title: '已取消追踪', icon: 'success' });
          } catch {
            /* toast 已弹 */
          }
        },
      });
    },

    async readAll() {
      if (this.data.activeCategory === 'interact' && this.data.interactTab === 'track') {
        this.readAllTracked();
        return;
      }
      const category = this.data.activeCategory || undefined;
      const hasUnread = category
        ? (this.data.unreadCounts[category] ?? 0) > 0
        : this.data.unreadCount > 0;
      if (!hasUnread) return;
      await markAllNotificationsRead(category);
      if (!category) {
        const unreadCounts: UnreadCounts = emptyUnreadCounts();
        const notifications = this.data.notifications.map((n) => ({ ...n, read: true }));
        const interactNotifications = this.data.interactNotifications.map((n) => ({ ...n, read: true }));
        this.setData({
          notifications,
          interactNotifications,
          unreadCount: 0,
          unreadCounts,
          categoryCards: buildCategoryCards(unreadCounts),
          readAllEnabled: false,
        });
        setNotificationUnreadTotal(0);
      } else {
        const unreadCounts = {
          ...this.data.unreadCounts,
          [category]: 0,
        } as UnreadCounts;
        const notifications = this.data.notifications.map((n) => ({ ...n, read: true }));
        this.setData({
          notifications,
          unreadCount: 0,
          unreadCounts,
          categoryCards: buildCategoryCards(unreadCounts),
          readAllEnabled: false,
        });
        if (category === 'interact') {
          const interactNotifications = this.data.interactNotifications.map((n) => ({ ...n, read: true }));
          this.setData({ interactNotifications });
          this.applyInteractView(interactNotifications);
        }
        setNotificationUnreadTotal(sumUnreadCounts(unreadCounts));
      }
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
