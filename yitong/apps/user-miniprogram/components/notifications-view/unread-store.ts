import type { AppInstance } from '../../app';
import { request } from '../../services/request';
import { fetchAnonChatUnreadTotal } from '../../services/treehole';
import type { UnreadCounts } from '../../services/notification';

// 消息未读总数共享状态：custom-tab-bar（消息 tab 角标）与 notifications-view（消息页阅读后校准）共用。
// 底栏每个 tab 页各有一个 custom-tab-bar 实例，实例侧用 WeakMap 持有退订句柄，这里只维护订阅者集合。
// P21-06：总数 = 站内通知未读 + 树洞私聊未读（私聊仅在已有 anonToken 时汇总，无 token 不新建身份）。
export type NotificationUnreadListener = (count: number) => void;

const listeners = new Set<NotificationUnreadListener>();
let notificationUnreadTotal = 0;
let chatUnreadTotal = 0;
let cachedUnreadTotal = 0;
let refreshPromise: Promise<number> | null = null;
let chatRefreshPromise: Promise<number> | null = null;
// 本地回写版本：消息页阅读后本地校准优先，防在途请求旧结果覆盖新值
let localWriteVersion = 0;

function normalizeCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

function notify(count: number): void {
  cachedUnreadTotal = count;
  for (const listener of listeners) listener(count);
}

function recomputeTotal(): void {
  const total = notificationUnreadTotal + chatUnreadTotal;
  if (total !== cachedUnreadTotal) notify(total);
}

export function getNotificationUnreadTotal(): number {
  return cachedUnreadTotal;
}

/** 订阅未读总数变化（立即回放当前缓存值）；返回退订函数 */
export function subscribeNotificationUnread(listener: NotificationUnreadListener): () => void {
  listeners.add(listener);
  listener(cachedUnreadTotal);
  return () => {
    listeners.delete(listener);
  };
}

/** 消息页拿到最新未读总数后直接回写（含匿名内容关闭后的过滤口径） */
export function setNotificationUnreadTotal(count: number): void {
  const safe = normalizeCount(count);
  if (safe === notificationUnreadTotal) return;
  localWriteVersion += 1;
  notificationUnreadTotal = safe;
  recomputeTotal();
}

/** 私聊未读汇总回写（与站内通知未读相加进总角标） */
export function setChatUnreadTotal(count: number): void {
  const safe = normalizeCount(count);
  if (safe === chatUnreadTotal) return;
  chatUnreadTotal = safe;
  recomputeTotal();
}

export function getChatUnreadTotal(): number {
  return chatUnreadTotal;
}

/** 静默刷新私聊未读汇总：无登录/无 anonToken 时为 0，不新建匿名身份 */
export function refreshChatUnreadTotal(): Promise<number> {
  if (chatRefreshPromise) return chatRefreshPromise;
  const app = getApp<AppInstance>();
  if (!app.globalData.token) {
    setChatUnreadTotal(0);
    return Promise.resolve(0);
  }
  // 交友模块关闭时不统计私聊未读（消息 tab 角标不包含已隐藏的私聊）
  if (app.globalData.socialModuleEnabled !== true) {
    setChatUnreadTotal(0);
    return Promise.resolve(0);
  }
  const promise = fetchAnonChatUnreadTotal()
    .then((count) => {
      // 在途请求返回时复查开关：关闭后旧结果不得把私聊未读写回角标
      setChatUnreadTotal(app.globalData.socialModuleEnabled === true ? count : 0);
      return chatUnreadTotal;
    })
    .catch(() => chatUnreadTotal)
    .finally(() => {
      if (chatRefreshPromise === promise) chatRefreshPromise = null;
    });
  chatRefreshPromise = promise;
  return promise;
}

/** 拉取现有未读计数接口（/notifications/unread-counts）求各分类总和 + 私聊未读；静默请求，未登录跳过 */
export function refreshNotificationUnreadTotal(): Promise<number> {
  if (refreshPromise) return refreshPromise;
  const app = getApp<AppInstance>();
  if (!app.globalData.token) {
    setNotificationUnreadTotal(0);
    setChatUnreadTotal(0);
    return Promise.resolve(0);
  }
  const startVersion = localWriteVersion;
  const countsPromise = request<UnreadCounts>({
    url: '/notifications/unread-counts',
    silent: true,
  }).catch(() => null);
  const promise = Promise.all([countsPromise, refreshChatUnreadTotal()])
    .then(([counts]) => {
      if (counts && startVersion === localWriteVersion) {
        notificationUnreadTotal = normalizeCount(
          (counts.apply ?? 0) + (counts.system ?? 0) + (counts.order ?? 0) + (counts.interact ?? 0),
        );
        recomputeTotal();
      }
      return cachedUnreadTotal;
    })
    .catch(() => cachedUnreadTotal)
    .finally(() => {
      if (refreshPromise === promise) refreshPromise = null;
    });
  refreshPromise = promise;
  return promise;
}
