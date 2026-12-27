import { request } from './request';
import { toReportPayload, type ReportReasonPayload } from './report';

export type InteractGroup = 'comment' | 'like' | 'party';

export interface NotificationVo {
  id: string;
  type: string;
  title: string;
  content: string;
  targetType: string | null;
  targetId: string | null;
  extraId: string | null; // P1-01 附属定位 id（评论通知的 commentId）
  targetAnonymous: boolean;
  read: boolean;
  createdAt: string;
  // P21-06 发送者与目标缩略图（匿名来源头像恒空，仅匿名昵称；无数据为 null，前端占位兼容）
  avatarUrl?: string | null;
  nickname?: string | null;
  thumbUrl?: string | null;
  senderAnonymous?: boolean;
  interactGroup?: InteractGroup | null; // P9 互动消息分组
}

export interface NotificationListResult {
  list: NotificationVo[];
  total: number;
  unreadCount: number;
  page: number;
  pageSize: number;
}

export type NotificationCategory = 'apply' | 'system' | 'order' | 'interact';

export type UnreadCounts = Record<NotificationCategory, number>;

// P9 帖子动态（追踪/马住帖 + 追踪后新增评论数）
export interface TrackedPostVo {
  favoriteId: string;
  postId: string;
  content: string;
  image: string | null;
  targetAnonymous: boolean;
  commentCount: number;
  hasNew: boolean;
  lastCommentAt: string | null;
  trackedAt: string;
}

export interface TrackedPostListResult {
  list: TrackedPostVo[];
  total: number;
  page: number;
  pageSize: number;
}

export function listNotifications(
  unreadOnly = false,
  page = 1,
  category?: NotificationCategory,
) {
  const qs = `?unreadOnly=${unreadOnly ? 1 : 0}&page=${page}&pageSize=20${category ? `&category=${category}` : ''}`;
  return request<NotificationListResult>({ url: `/notifications${qs}` });
}

export function getUnreadCounts() {
  return request<UnreadCounts>({ url: '/notifications/unread-counts' });
}

export function listTrackedPosts(page = 1, pageSize = 50) {
  return request<TrackedPostListResult>({
    url: `/notifications/tracked-posts?page=${page}&pageSize=${pageSize}`,
  });
}

export function markNotificationRead(id: string) {
  return request({ url: `/notifications/${id}/read`, method: 'POST' });
}

export function markAllNotificationsRead(category?: NotificationCategory) {
  return request({
    url: `/notifications/read-all${category ? `?category=${category}` : ''}`,
    method: 'POST',
  });
}

// P26-W3 通知长按删除 / 举报（仅本人通知）
export function deleteNotification(id: string) {
  return request<{ deleted: boolean }>({ url: `/notifications/${encodeURIComponent(id)}`, method: 'DELETE' });
}

export function reportNotification(id: string, payload?: ReportReasonPayload) {
  return request<{ reported: boolean }>({
    url: `/notifications/${encodeURIComponent(id)}/report`,
    method: 'POST',
    data: toReportPayload(payload),
  });
}
