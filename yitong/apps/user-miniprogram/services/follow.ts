import { request } from './request';
import type { PageResult, PostVo } from './confession';
import type { AccountHobby } from './account';
import { toReportPayload, type ReportReasonPayload } from './report';

export function toggleFollow(userId: string) {
  return request<{ following: boolean }>({ url: `/users/${userId}/follow`, method: 'POST' });
}

export function checkFollowing(userId: string) {
  return request<{ following: boolean }>({ url: `/users/${userId}/following` });
}

export interface ProfileAchievement {
  key: string;
  name: string;
  emoji: string;
}

// 最近访客：仅本人视角返回 userId/nickname；他人视角只返回 avatarUrl
export interface ProfileVisitor {
  userId?: string;
  nickname?: string;
  avatarUrl: string | null;
}

export interface UserProfileVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  introduction: string | null; // P0-26 个人介绍
  photos: string[];            // P0-26 相册
  tags: string[];              // P0-26 个性标签
  // P12 资料主页
  school: string;
  signature: string | null;
  hobbies: AccountHobby[];
  sincerity: number;
  gender: string | null;
  age: number | null;
  mbti: string | null;
  height: number | null;
  weight: number | null;
  hometown: string | null;
  numberId: string;
  numberIdVisible: boolean;
  popularity: number;
  vipLevel: number;
  isVip: boolean;
  vipBadgeVisible: boolean;
  showInfo: boolean;
  achievements: ProfileAchievement[];
  recentVisitors: ProfileVisitor[];
  recentVisitorCount: number;
  blocked: boolean;
  blockedByMe: boolean;
  blockedMe: boolean;
  isSelf: boolean;
  following: boolean;
  followerCount: number;
  followingCount: number;
  postCount: number;
  posts: PageResult<PostVo>;
}

export function getUserProfile(userId: string, page = 1, pageSize = 20) {
  return request<UserProfileVo>({
    url: `/users/${encodeURIComponent(userId)}/profile?page=${page}&pageSize=${pageSize}`,
  });
}

// P12 最近访客
export interface MyVisitorItem {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  lastVisitAt: string;
  visitCount: number;
  accessible: boolean;
  isIncognito: boolean;
  btnText: string;
}
export interface MyVisitorResult {
  list: MyVisitorItem[];
  total: number;
  page: number;
  pageSize: number;
}

export function myVisitors(page = 1, pageSize = 20) {
  return request<MyVisitorResult>({
    url: `/users/me/visitors?page=${page}&pageSize=${pageSize}`,
  });
}

// P21-06 隐身访问开关（访问他人主页时以「神秘访客」展示）
export interface VisitIncognitoState {
  visitIncognito: boolean;
}

export function getVisitIncognito() {
  return request<VisitIncognitoState>({ url: '/users/me/visit-incognito' });
}

export function setVisitIncognito(enabled: boolean) {
  return request<VisitIncognitoState>({
    url: '/users/me/visit-incognito',
    method: 'PUT',
    data: { enabled },
  });
}

// P12 拉黑
export function blockUser(userId: string) {
  return request<{ blocked: boolean }>({
    url: `/users/${encodeURIComponent(userId)}/block`,
    method: 'POST',
  });
}

export function unblockUser(userId: string) {
  return request<{ blocked: boolean }>({
    url: `/users/${encodeURIComponent(userId)}/block`,
    method: 'DELETE',
  });
}

// P13 举报用户
export function reportUser(userId: string, payload?: ReportReasonPayload) {
  return request<{ reported: boolean }>({
    url: `/users/${encodeURIComponent(userId)}/report`,
    method: 'POST',
    data: toReportPayload(payload),
  });
}

export interface BlockedUserItem {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  blockedAt: string;
}
export interface BlockListResult {
  list: BlockedUserItem[];
  total: number;
  page: number;
  pageSize: number;
}

export function myBlocks(page = 1, pageSize = 30) {
  return request<BlockListResult>({
    url: `/users/me/blocks?page=${page}&pageSize=${pageSize}`,
  });
}

// P1-09 关注/粉丝列表项
export interface FollowUserItem {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  followedAt: string;
}
export interface FollowListResult {
  list: FollowUserItem[];
  total: number;
  page: number;
  pageSize: number;
}

// P1-09 我的关注列表
export function myFollowing(page = 1, pageSize = 30) {
  return request<FollowListResult>({ url: `/users/me/following?page=${page}&pageSize=${pageSize}` });
}
// P1-09 我的粉丝列表
export function myFollowers(page = 1, pageSize = 30) {
  return request<FollowListResult>({ url: `/users/me/followers?page=${page}&pageSize=${pageSize}` });
}
