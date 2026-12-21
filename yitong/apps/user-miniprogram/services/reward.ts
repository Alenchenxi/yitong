import { request } from './request';
import type { WxPayParams } from './payment';

// P0-32 帖子赞赏：档位 + 下单 + 赞赏者列表
// 红线：金额一律服务端按 RewardPlan 算，前端只传 planCode（下单 DTO 只有 planCode，无 amount 字段）

export interface RewardPlanVo {
  code: string; // REWARD_1 / REWARD_5 / REWARD_10
  name: string;
  price: string; // 元（字符串避免精度问题）
}

// 赞赏下单结果：dev mock 直接完成时 wxPayParams=null；生产带 wxPayParams 原样透传 wx.requestPayment
export interface RewardOrderVo {
  orderId: string;
  amount: string;
  status: 'PENDING' | 'PAID' | 'REFUNDING' | 'REFUNDED' | 'CLOSED';
  postId: string;
  wxPayParams: WxPayParams | null;
}

// P0-32 赞赏者公开信息（实名/匿名帖均返回公开头像昵称 + isMe 高亮标识，无 phone/wechat）
export interface RecentRewarderVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isMe: boolean;
}

// P0-32 赞赏用户列表分页结果（游标 = 赞赏时间倒序；形态与点赞墙 likers 一致）
export interface PostRewardersResult {
  list: RecentRewarderVo[];
  total: number;
  nextCursor: string | null;
  hasMore: boolean;
}

// 启用中的赞赏档位（详情页赞赏弹层展示）
export function listRewardPlans(postId: string) {
  return request<RewardPlanVo[]>({ url: `/posts/${postId}/reward-plans` });
}

// 赞赏下单（body 只有 planCode；5/min 限流；金额服务端算）
export function createPostReward(postId: string, planCode: string) {
  return request<RewardOrderVo>({ url: `/posts/${postId}/reward`, method: 'POST', data: { planCode } });
}

// 赞赏用户列表（游标分页，赞赏时间倒序）
export function listPostRewarders(postId: string, cursor?: string, limit = 20) {
  const qs = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  return request<PostRewardersResult>({ url: `/posts/${postId}/rewarders${qs}` });
}
