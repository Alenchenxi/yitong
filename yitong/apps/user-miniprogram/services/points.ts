import { request } from './request';

// P1 人品积分前端 API（对齐后端 apps/server/src/modules/points/points.controller.ts）
// 余额/签到/补签/任务/明细；人品赞赏与攒局扣分分别走 services/reward.ts 与 services/party.ts。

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

export interface CheckinResultVo {
  checkedIn: true;
  alreadyCheckedIn: boolean;
  awarded: boolean;
  amount: number;
  baseAmount: number;
  bonusAmount: number;
  capped: boolean;
  message?: string;
  balance: number;
  streakDay: number;
  makeupCardAwarded: boolean;
  makeupCards: number;
}

export interface CheckinCalendarDayVo {
  date: string;
  checkedIn: boolean;
  isMakeup: boolean;
  reward: number;
  isToday: boolean;
}

export interface CheckinCalendarVo {
  month: string;
  days: CheckinCalendarDayVo[];
  checkedDays: number;
  todayCheckedIn: boolean;
  checkinStreak: number;
  makeupCards: number;
}

export interface MakeupResultVo {
  date: string;
  reward: 0;
  balance: number;
  makeupCards: number;
  checkinStreak: number;
}

export interface PointsTaskVo {
  code: string;
  title: string;
  reward: number;
  progress: number;
  target: number;
  completed: boolean;
}

export interface PointsTasksResultVo {
  dailyCap: number;
  todayEarned: number;
  remaining: number;
  capped: boolean;
  dailyTasks: PointsTaskVo[];
  oneTimeTasks: PointsTaskVo[];
}

export interface PointLedgerVo {
  id: string;
  source: string;
  delta: number;
  balanceAfter: number;
  bizType: string | null;
  bizId: string | null;
  remark: string | null;
  createdAt: string;
}

export interface PointLedgerPageVo {
  list: PointLedgerVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PointAwardResultVo {
  awarded: boolean;
  already: boolean;
  amount: number;
  capped: boolean;
  message?: string;
  balance: number;
}

// 人品来源中文标签（流水 remark 为空时兜底展示）
export const POINT_SOURCE_LABELS: Record<string, string> = {
  INITIAL: '新用户初始校园豆',
  CHECKIN: '每日签到',
  CHECKIN_STREAK_BONUS: '连续签到奖励',
  COMMENT: '评论奖励',
  SHARE: '分享奖励',
  BROWSE: '浏览帖子奖励',
  POST: '发帖奖励',
  VOTE: '投票奖励',
  PROFILE: '完善个人资料',
  FIRST_POST: '首次发帖奖励',
  POST_REVOKE: '帖子下架扣回',
  ADMIRE: '校园豆赞赏',
  ADMIRE_INCOME: '收到校园豆赞赏',
  PARTY: '攒局消耗',
  ADJUST: '校园豆调整',
};

export const POINTS_INSUFFICIENT_CODE = 81001;

export function getPointsSummary() {
  return request<PointsSummaryVo>({ url: '/points/summary' });
}

export function checkinPoints() {
  return request<CheckinResultVo>({
    url: '/points/checkin',
    method: 'POST',
    silentBizCodes: [POINTS_INSUFFICIENT_CODE],
  });
}

export function getCheckinCalendar(month?: string) {
  const qs = month ? `?month=${encodeURIComponent(month)}` : '';
  return request<CheckinCalendarVo>({ url: `/points/checkin/calendar${qs}` });
}

export function makeupCheckin(date: string) {
  return request<MakeupResultVo>({
    url: '/points/checkin/makeup',
    method: 'POST',
    data: { date },
    silentBizCodes: [POINTS_INSUFFICIENT_CODE],
  });
}

export function getPointsTasks() {
  return request<PointsTasksResultVo>({ url: '/points/tasks' });
}

// 分享任务上报：分享成功后调用（每日首次 +5）；静默失败不影响分享主流程
export function reportShareTask(kind: 'post' | 'miniprogram' = 'post', postId?: string) {
  const data: Record<string, unknown> = { kind };
  if (postId) data.postId = postId;
  return request<PointAwardResultVo>({
    url: '/points/tasks/share',
    method: 'POST',
    data,
    silent: true,
  });
}

export function getPointLedger(cursor?: string, limit = 20) {
  const parts: string[] = [`limit=${limit}`];
  if (cursor) parts.push(`cursor=${encodeURIComponent(cursor)}`);
  return request<PointLedgerPageVo>({ url: `/points/ledger?${parts.join('&')}` });
}
