import type { AppInstance } from '../../app';
import { request } from '../../services/request';
import type { UnreadCounts } from '../../services/notification';

// 消息未读总数共享状态：custom-tab-bar（消息 tab 角标）与 notifications-view（消息页阅读后校准）共用。
// 底栏每个 tab 页各有一个 custom-tab-bar 实例，实例侧用 WeakMap 持有退订句柄，这里只维护订阅者集合。
export type NotificationUnreadListener = (count: number) => void;

const listeners = new Set<NotificationUnreadListener>();
let cachedUnreadTotal = 0;
let refreshPromise: Promise<number> | null = null;
// 本地回写版本：消息页阅读后本地校准优先，防在途请求旧结果覆盖新值
let localWriteVersion = 0;

function notify(count: number): void {
  cachedUnreadTotal = count;
  for (const listener of listeners) listener(count);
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
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (safe === cachedUnreadTotal) return;
  localWriteVersion += 1;
  notify(safe);
}

/** 拉取现有未读计数接口（/notifications/unread-counts）求各分类总和；静默请求，未登录跳过 */
export function refreshNotificationUnreadTotal(): Promise<number> {
  if (refreshPromise) return refreshPromise;
  const app = getApp<AppInstance>();
  if (!app.globalData.token) {
    setNotificationUnreadTotal(0);
    return Promise.resolve(0);
  }
  const startVersion = localWriteVersion;
  const promise = request<UnreadCounts>({
    url: '/notifications/unread-counts',
    silent: true,
  })
    .then((counts) => {
      const total =
        (counts.apply ?? 0) + (counts.system ?? 0) + (counts.order ?? 0) + (counts.interact ?? 0);
      if (startVersion === localWriteVersion) setNotificationUnreadTotal(total);
      return cachedUnreadTotal;
    })
    .catch(() => cachedUnreadTotal)
    .finally(() => {
      if (refreshPromise === promise) refreshPromise = null;
    });
  refreshPromise = promise;
  return promise;
}
