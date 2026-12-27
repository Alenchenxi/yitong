// P25-04 mediaCheckAsync 异步审核业务类型清单与中文标签（复用 MediaCheckTask.bizType，不改 schema）。
// - post / anon_post：P23-06 发帖待审（PENDING → APPROVED/REJECTED）
// - 其余类型：P25-04 先发后审（内容创建后异步提交，RISKY 回调按 bizType 自动隐藏/下架）
export const MEDIA_CHECK_BIZ_TYPES = [
  'post',
  'anon_post',
  'post_edit',
  'anon_post_edit',
  'post_comment',
  'anon_comment',
  'party',
  'party_comment',
  'activity',
  'activity_enrollment',
  'community',
  'errand_order',
  'chat_message',
  'user_profile',
  'drift_bottle',
  'credential',
] as const;

export type MediaCheckBizType = (typeof MEDIA_CHECK_BIZ_TYPES)[number];

export const MEDIA_CHECK_BIZ_TYPE_LABELS: Readonly<Record<string, string>> = {
  post: '表白墙帖子',
  anon_post: '秘密校园帖子',
  post_edit: '表白墙帖子编辑',
  anon_post_edit: '秘密校园帖子编辑',
  post_comment: '表白墙评论',
  anon_comment: '秘密校园评论',
  party: '攒局',
  party_comment: '攒局评论',
  activity: '活动',
  activity_enrollment: '活动报名',
  community: '圈子',
  errand_order: '跑腿订单',
  chat_message: '聊天消息',
  user_profile: '用户资料',
  drift_bottle: '漂流瓶',
  credential: '学生证件认证',
};
