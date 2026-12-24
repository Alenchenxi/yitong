import { request } from './request';

// P7 人品赞赏（对齐逆向 components/admireRP + packagesA/admireWall）：
// 预设 20/66/99/233 + 自定义金额；可赞帖子 / 评论；双向人品流水由服务端完成（ADMIRE / ADMIRE_INCOME）。
// 人民币赞赏（旧 RewardPlan/PostReward）已于 P7 下线，前端不再提供人民币赞赏入口。

export type AdmireTargetType = 'POST' | 'COMMENT';

// 逆向 components/admireRP 预设档位
export const ADMIRE_PRESETS: number[] = [20, 66, 99, 233];

// 人品概览（GET /points/summary；此处只取余额，供赞赏弹层「当前人品」展示）
export interface PointsSummaryVo {
  balance: number;
  makeupCards: number;
  checkinStreak: number;
  todayCheckedIn: boolean;
  todayEarned: number;
  dailyCap: number;
  remaining: number;
  capped: boolean;
}

// 赞赏者公开信息（无 phone/wechat）
export interface AdmireUserVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isMe: boolean;
}

// 人品赞赏结果：target 累计、赞赏人数、当前用户已赞态、赞赏后余额、幂等重放标记
export interface AdmireResultVo {
  targetType: AdmireTargetType;
  targetId: string;
  amount: number;
  total: number;
  count: number;
  admired: boolean;
  balance: number;
  already: boolean;
}

// 赞赏墙数据：avatarList 去重头像（空串=无头像），count=人数，total=累计人品
export interface AdmireWallVo {
  targetType: AdmireTargetType;
  targetId: string;
  avatarList: string[];
  count: number;
  total: number;
  admired: boolean;
}

export function getPointsSummary() {
  return request<PointsSummaryVo>({ url: '/points/summary' });
}

// 人品赞赏（帖子 / 评论）：requestId 为客户端幂等键（重复提交 / 网络重试复用同一值）
export function admireTarget(targetType: AdmireTargetType, targetId: string, amount: number, requestId: string) {
  return request<AdmireResultVo>({
    url: '/points/admire',
    method: 'POST',
    data: { targetType, targetId, amount, requestId },
  });
}

export function admirePost(postId: string, amount: number, requestId: string) {
  return admireTarget('POST', postId, amount, requestId);
}

export function admireComment(commentId: string, amount: number, requestId: string) {
  return admireTarget('COMMENT', commentId, amount, requestId);
}

// 独立赞赏墙数据（N 人已赞赏 / 共获得 X 人品赞赏 + 头像列表）
export function getAdmireWall(targetType: AdmireTargetType, targetId: string) {
  return request<AdmireWallVo>({
    url: `/points/admire/wall?targetType=${targetType}&targetId=${encodeURIComponent(targetId)}`,
  });
}