import { anonRequest, type ImCredential } from './treehole';
import { toReportPayload, type ReportReasonPayload } from './report';
import { uploadImage } from './upload';
import { request } from './request';
import type { VirtualPayParams } from './payment';

// P23-04 校园漂流瓶 + 匹配池 用户端接口封装（anonToken 鉴权，匿名红线：仅 anonId，无真实 uid）

export type BottleChannel = 1 | 2 | 3;

export interface BottleChannelOption {
  value: BottleChannel;
  label: string;
  tip: string;
}

// 频道对齐逆向：1=海（全国大学生） 2=河（同圈） 3=湖（同校）
export const BOTTLE_CHANNELS: BottleChannelOption[] = [
  { value: 1, label: '海', tip: '全国大学生都可以捞到' },
  { value: 2, label: '河', tip: '同圈大学生可以捞到' },
  { value: 3, label: '湖', tip: '同校大学生可以捞到' },
];

export interface BottleCardVo {
  anonId: string;
  nickname: string;
  avatar: string | null;
  gender: string | null;
  school: string | null;
  mbti: string | null;
  tags: string[];
  personalityTags: string[];
  interestTags: string[];
  moodState: string | null;
}

export interface BottleVo {
  id: string;
  channel: number;
  content: string;
  imageUrl: string | null;
  status: string;
  createdAt: string;
}

export interface BottlePickResp {
  picked: boolean;
  bottle: BottleVo;
  author: BottleCardVo | null;
  pickedAt: string;
}

export interface BottleDetailVo extends BottleVo {
  author: BottleCardVo | null;
  isOwner: boolean;
  pick: { id: string; action: string } | null;
  keptCount: number;
}

export interface MyBottleItem extends BottleVo {
  keptCount: number;
}

export interface BottleConversationVo {
  peerAnonId: string;
  peerNickname: string;
  peerAvatar: string | null;
  peerGender?: string | null;
  bottleId: string;
  bottleContent: string;
  bottleImage: string | null;
  bottleStatus: string;
  lastMessage: string;
  lastAt: string;
  unreadCount: number;
}

export interface BottleLimits {
  dailyThrowLimit: number;
  dailyPickLimit: number;
  throwRemaining: number;
  pickRemaining: number;
}

export interface BottleProfileResp {
  card: BottleCardVo;
  isInPool: boolean;
  hasThrown?: boolean;
  limits: BottleLimits;
}

export interface BottleMatchQuery {
  gender?: 'male' | 'female';
  school?: string;
  mbti?: string;
  tag?: string;
}

export interface BottleMatchResp {
  matched: boolean;
  card: BottleCardVo;
  matchedTags: string[];
  matchScore: number;
}

export interface BottleMatchChatResp {
  peerAnonId: string;
  imCredential: ImCredential;
  card: BottleCardVo | null;
}

export interface BottleMessageVo {
  id: string;
  fromId: string;
  toId: string | null;
  content: string;
  type: string;
  duration: number | null;
  groupId: string | null;
  deleted: boolean;
  createdAt: string;
}

export interface BottleMessageListResult {
  list: BottleMessageVo[];
  nextCursor: string | null;
  hasMore: boolean;
  peerReadAt: string | null;
}

export function channelLabel(channel: number): string {
  const hit = BOTTLE_CHANNELS.find((item) => item.value === channel);
  return hit ? hit.label : '海';
}

export function genderText(gender: string | null | undefined): string {
  if (gender === 'male') return '男';
  if (gender === 'female') return '女';
  return '';
}

export function uploadBottleImage(localPath: string): Promise<string> {
  return uploadImage(localPath, 'bottle');
}

export function getBottleProfile(): Promise<BottleProfileResp> {
  return anonRequest({ url: '/drift-bottle/profile', method: 'GET' });
}

export function getBottleCard(anonId: string): Promise<BottleCardVo> {
  return anonRequest({ url: `/drift-bottle/card/${encodeURIComponent(anonId)}`, method: 'GET' });
}

export function createBottle(data: {
  content: string;
  channel: BottleChannel;
  imageUrl?: string;
}): Promise<BottleVo> {
  return anonRequest({ url: '/drift-bottle/bottles', method: 'POST', data });
}

export function pickBottle(channel?: BottleChannel): Promise<BottlePickResp> {
  return anonRequest({
    url: '/drift-bottle/pick',
    method: 'POST',
    data: channel ? { channel } : {},
  });
}

export function getBottleDetail(id: string): Promise<BottleDetailVo> {
  return anonRequest({ url: `/drift-bottle/bottles/${encodeURIComponent(id)}`, method: 'GET' });
}

export function deleteBottle(id: string): Promise<{ deleted: boolean }> {
  return anonRequest({ url: `/drift-bottle/bottles/${encodeURIComponent(id)}`, method: 'DELETE' });
}

export function returnBottle(id: string): Promise<{ action: string }> {
  return anonRequest({ url: `/drift-bottle/bottles/${encodeURIComponent(id)}/return`, method: 'POST' });
}

export function keepBottle(id: string): Promise<{ peerAnonId: string; bottleId: string; imCredential: ImCredential }> {
  return anonRequest({ url: `/drift-bottle/bottles/${encodeURIComponent(id)}/keep`, method: 'POST' });
}

export function reportBottle(
  id: string,
  payload?: ReportReasonPayload,
): Promise<{ reported: boolean }> {
  return anonRequest({
    url: `/drift-bottle/bottles/${encodeURIComponent(id)}/report`,
    method: 'POST',
    data: toReportPayload(payload),
  });
}

export function listMyBottles(): Promise<{ list: MyBottleItem[]; total: number }> {
  return anonRequest({ url: '/drift-bottle/mine', method: 'GET' });
}

export function listBottleConversations(): Promise<{
  list: BottleConversationVo[];
  unreadTotal: number;
}> {
  return anonRequest({ url: '/drift-bottle/conversations', method: 'GET' });
}

export function getBottleImCredential(): Promise<ImCredential> {
  return anonRequest({ url: '/drift-bottle/im-credential', method: 'GET' });
}

export function sendBottleMessage(
  peerAnonId: string,
  content: string,
  type: 'text' | 'image' = 'text',
): Promise<BottleMessageVo> {
  return anonRequest({
    url: `/drift-bottle/chats/${encodeURIComponent(peerAnonId)}/messages`,
    method: 'POST',
    data: { content, type },
  });
}

export function listBottleMessages(
  peerAnonId: string,
  cursor?: string,
  limit = 50,
): Promise<BottleMessageListResult> {
  const params = [`limit=${limit}`];
  if (cursor) params.push(`cursor=${encodeURIComponent(cursor)}`);
  return anonRequest({
    url: `/drift-bottle/chats/${encodeURIComponent(peerAnonId)}/messages?${params.join('&')}`,
    method: 'GET',
  });
}

export function readBottleChat(peerAnonId: string): Promise<{ readAt: string }> {
  return anonRequest({
    url: `/drift-bottle/chats/${encodeURIComponent(peerAnonId)}/read`,
    method: 'POST',
  });
}

export function setMatchPool(isInPool: boolean): Promise<{ isInPool: boolean; card: BottleCardVo }> {
  return anonRequest({
    url: '/drift-bottle/match/pool',
    method: 'POST',
    data: { isInPool },
  });
}

export function matchBottleCard(query: BottleMatchQuery): Promise<BottleMatchResp> {
  return anonRequest({ url: '/drift-bottle/match', method: 'POST', data: query });
}

export function openMatchChat(targetAnonId: string): Promise<BottleMatchChatResp> {
  return anonRequest({
    url: `/drift-bottle/match/${encodeURIComponent(targetAnonId)}/chat`,
    method: 'POST',
  });
}

// ===== P24-03 漂流瓶完整版：钱包 / 充值 / 匹配状态机 / 飞行卡 / 秋波暗号 / 掉马解冻 =====

export interface BottleWalletVo {
  beanPerm: number;
  beanTemp: number;
  beanTotal: number;
  tempExpireAt: string | null;
  flyCard: number;
}

export interface BottlePackageVo {
  code: string;
  name: string;
  kind: 'BEAN' | 'FLY_CARD' | 'VIP' | string;
  price: string;
  beans: number;
  tempBeans: number;
  flyCards: number;
  vipDays: number;
  bonusBeans: number;
  totalBeans: number;
  sortOrder: number;
}

export interface BottleTaskVo {
  code: string;
  name: string;
  description: string;
  rewardBeans: number;
  period: 'once' | 'daily';
  done: boolean;
  claimed: boolean;
  claimable: boolean;
}

export interface BottleWalletLogVo {
  id: string;
  asset: 'BEAN' | 'FLY_CARD' | string;
  delta: number;
  balanceAfter: number;
  source: string;
  remark: string | null;
  orderId: string | null;
  createdAt: string;
}

export interface BottleRechargeHistoryResp {
  list: BottleWalletLogVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface BottleCustomerServiceVo {
  name: string;
  wechat: string;
  workTime: string;
  note: string;
}

export interface BottleAgreementVo {
  rechargeTitle: string;
  rechargeContent: string;
  privacyTitle: string;
  privacyContent: string;
}

export interface BottleAccountResp {
  wallet: BottleWalletVo;
  isVip: boolean;
  vipLevel: number;
  vipExpireAt: string | null;
  packages: BottlePackageVo[];
  rechargeHistory: BottleRechargeHistoryResp;
  tasks: BottleTaskVo[];
  customerService: BottleCustomerServiceVo;
  agreement: BottleAgreementVo;
}

export interface BottleRechargeOrderResp {
  orderId: string;
  amount: string;
  packageCode: string;
  packageName: string;
  status: string;
  virtualPayParams: VirtualPayParams | null;
  mock: boolean;
}

export interface BottleMatchExamOption {
  key: string;
  label: string;
}

export interface BottleMatchExam {
  id: string;
  question: string;
  options: BottleMatchExamOption[];
  seconds: number;
}

export interface BottleMatchConfig {
  exams: BottleMatchExam[];
  questionDurationSec: number;
  dailyFree: number;
  freeChance: number;
  heidouCost: number;
  isVip: boolean;
  beanBalance: number;
  flyCards: number;
  expandCost: { flyCard: number; beans: number };
  searchTtlSec: number;
  filters: { gender: string | null; targetGroupId: string | null };
}

export interface BottleMatchRecordVo {
  recordId: string;
  state: string;
  gender: string | null;
  targetGroupId: string | null;
  expanded: boolean;
  usedFree: boolean;
  costBeans: number;
  peerAnonId: string | null;
  expiresAt: string | null;
  createdAt: string;
  freeChance?: number;
  beanBalance?: number;
}

export interface BottleMatchStateVo extends BottleMatchRecordVo {
  peer: BottleCardVo | null;
}

export interface BottleMatchExpandResp extends BottleMatchStateVo {
  usedAsset: 'FLY_CARD' | 'BEAN';
  wallet: BottleWalletVo;
}

export interface BottleMatchFlowChatResp {
  recordId: string;
  peerAnonId: string;
  imCredential: ImCredential;
  card: BottleCardVo | null;
}

export interface BottleFlyRequirement {
  key: string;
  label: string;
  met: boolean;
}

export interface BottleFlyStatusResp {
  mySchool: string | null;
  canFly: boolean;
  requirements: BottleFlyRequirement[];
  schools: string[];
  wallet: BottleWalletVo;
  exchangeCostBeans: number;
}

export interface BottleFlyExchangeResp {
  exchanged: boolean;
  count: number;
  costBeans: number;
  flyCards: number;
  wallet: BottleWalletVo;
}

export interface QiuboLeaderboardTypeVo {
  key: string;
  name: string;
  description: string;
}

export interface QiuboConfigResp {
  codeFormat: string;
  monthlyFreeSend: number;
  extraSendCostBeans: number;
  freeGuessDaily: number;
  guessCostBeans: number;
  applaudDailyLimit: number;
  maxContentLength: number;
  leaderboardTypes: QiuboLeaderboardTypeVo[];
}

export interface QiuboPosterVo {
  title: string;
  code: string;
  lines: string[];
}

export interface QiuboMyCodeResp {
  hasCode: boolean;
  code?: string | null;
  enrollYear?: number;
  initials?: string;
  genderTag?: string;
  guessCount?: number;
  applaudCount?: number;
  sendCount?: number;
  card: BottleCardVo | null;
  poster?: QiuboPosterVo;
  unreadCount: number;
}

// P26 搜索隐私脱敏：不再返回匿名卡/昵称/头像/学校/MBTI
export interface QiuboSearchItem {
  code: string;
  enrollYear?: number;
  genderTag?: string;
  count: number;
  applaudCount: number;
  guessCount: number;
  sendCount: number;
  applauded?: boolean;
  poster: QiuboPosterVo;
}

export interface QiuboReceivedItem {
  id: string;
  content: string;
  status: string;
  createdAt: string;
  fromCode?: string | null;
  toCode?: string | null;
  matched?: boolean;
  from: BottleCardVo | null;
}

export interface QiuboLeaderboardItem {
  rank: number;
  code: string;
  enrollYear: number;
  genderTag: string;
  applaudCount: number;
  guessCount: number;
  sendCount: number;
  card: BottleCardVo | null;
}

export interface QiuboStatistics {
  allCount: number;
  matchCount: number;
  guessCount: number;
  sendCount: number;
  applaudCount: number;
}

export interface QiuboRecordsResp {
  guesses: Array<{ id: string; code: string; matched: boolean; createdAt: string }>;
  sent: Array<{
    id: string;
    content: string;
    status: string;
    createdAt: string;
    fromCode?: string | null;
    toCode?: string | null;
    matched?: boolean;
  }>;
}

export interface BottleUnlockPeerProfile {
  nickname: string;
  avatarUrl: string | null;
  gender: string | null;
  school: string | null;
  mbti: string | null;
  signature: string | null;
}

export interface BottleUnlockStatusResp {
  state: 'NONE' | 'PENDING' | 'APPROVED' | 'EXPIRED' | 'REJECTED';
  unlocked: boolean;
  unlockedAt: string | null;
  expireAt: string | null;
  pending: boolean;
  pendingByMe: boolean;
  pendingFromPeer: boolean;
  canRequest: boolean;
  cooldownUntil: string | null;
  costBeans: number;
  unlockDurationHours: number;
  peer: BottleUnlockPeerProfile | null;
  charged?: boolean;
  wallet?: BottleWalletVo;
}

// ----- 钱包 / 账号页（JWT）-----
export function getBottleAccount(): Promise<BottleAccountResp> {
  return request<BottleAccountResp>({ url: '/drift-bottle/wallet/account', method: 'GET' });
}

export function getBottlePackages(): Promise<{ list: BottlePackageVo[] }> {
  return request<{ list: BottlePackageVo[] }>({ url: '/drift-bottle/wallet/packages', method: 'GET' });
}

export function getBottleRechargeHistory(cursor?: string, limit = 20): Promise<BottleRechargeHistoryResp> {
  const params = [`limit=${limit}`];
  if (cursor) params.push(`cursor=${encodeURIComponent(cursor)}`);
  return request<BottleRechargeHistoryResp>({
    url: `/drift-bottle/wallet/recharge-history?${params.join('&')}`,
    method: 'GET',
  });
}

export function getBottleTasks(): Promise<{ list: BottleTaskVo[] }> {
  return request<{ list: BottleTaskVo[] }>({ url: '/drift-bottle/wallet/tasks', method: 'GET' });
}

export function claimBottleTask(taskCode: string): Promise<{
  taskCode: string;
  rewardBeans: number;
  claimed: boolean;
  wallet: BottleWalletVo;
}> {
  return request({
    url: '/drift-bottle/wallet/tasks/claim',
    method: 'POST',
    data: { taskCode },
  });
}

export function createBottleRechargeOrder(packageCode: string): Promise<BottleRechargeOrderResp> {
  return request<BottleRechargeOrderResp>({
    url: '/payments/bottle-recharge',
    method: 'POST',
    data: { packageCode },
  });
}

export function mockPayBottleOrder(orderId: string): Promise<{ orderId?: string; status?: string }> {
  return request({ url: `/payments/mock-pay/${encodeURIComponent(orderId)}`, method: 'POST' });
}

export function syncBottleOrder(orderId: string): Promise<{ status: string; message?: string }> {
  return request({
    url: `/payments/${encodeURIComponent(orderId)}/sync`,
    method: 'POST',
  });
}

// ----- 匹配状态机 / 飞行卡（匿名态）-----
export function getBottleMatchConfig(query?: {
  gender?: 'male' | 'female';
  targetGroupId?: string;
}): Promise<BottleMatchConfig> {
  const params: string[] = [];
  if (query?.gender) params.push(`gender=${encodeURIComponent(query.gender)}`);
  if (query?.targetGroupId) params.push(`targetGroupId=${encodeURIComponent(query.targetGroupId)}`);
  const qs = params.length > 0 ? `?${params.join('&')}` : '';
  return anonRequest({ url: `/drift-bottle/match/config${qs}`, method: 'GET' });
}

export function beforeBottleMatch(query?: {
  gender?: 'male' | 'female';
  targetGroupId?: string;
}): Promise<BottleMatchConfig> {
  return anonRequest({ url: '/drift-bottle/match/before', method: 'POST', data: query ?? {} });
}

export function initBottleMatch(data: {
  answers: Record<string, string>;
  gender?: 'male' | 'female';
  targetGroupId?: string;
  requestId?: string;
}): Promise<BottleMatchRecordVo> {
  return anonRequest({ url: '/drift-bottle/match/init', method: 'POST', data });
}

export function startBottleMatch(recordId: string): Promise<BottleMatchStateVo> {
  return anonRequest({ url: '/drift-bottle/match/start', method: 'POST', data: { recordId } });
}

export function getBottleMatchState(recordId: string): Promise<BottleMatchStateVo> {
  return anonRequest({
    url: `/drift-bottle/match/state/${encodeURIComponent(recordId)}`,
    method: 'GET',
  });
}

export function abortBottleMatch(recordId: string): Promise<BottleMatchStateVo> {
  return anonRequest({ url: '/drift-bottle/match/abort', method: 'POST', data: { recordId } });
}

export function expandBottleMatch(recordId: string, requestId?: string): Promise<BottleMatchExpandResp> {
  return anonRequest({
    url: '/drift-bottle/match/expand',
    method: 'POST',
    data: requestId ? { recordId, requestId } : { recordId },
  });
}

export function createBottleMatchChat(recordId: string): Promise<BottleMatchFlowChatResp> {
  return anonRequest({ url: '/drift-bottle/match/chat', method: 'POST', data: { recordId } });
}

export function getFlyStatus(): Promise<BottleFlyStatusResp> {
  return anonRequest({ url: '/drift-bottle/fly/status', method: 'GET' });
}

export function getFlySchools(): Promise<{
  schools: string[];
  mySchool: string | null;
  canFly: boolean;
  requirements: BottleFlyRequirement[];
}> {
  return anonRequest({ url: '/drift-bottle/fly/schools', method: 'GET' });
}

export function exchangeFlyCards(count: number, requestId?: string): Promise<BottleFlyExchangeResp> {
  return anonRequest({
    url: '/drift-bottle/fly/exchange',
    method: 'POST',
    data: requestId ? { count, requestId } : { count },
  });
}

// ----- 秋波暗号（JWT）-----
export function getQiuboConfig(): Promise<QiuboConfigResp> {
  return request<QiuboConfigResp>({ url: '/drift-bottle/qiubo/config', method: 'GET' });
}

export function setQiuboCode(enrollYear: number, initials: string): Promise<QiuboMyCodeResp> {
  return request({
    url: '/drift-bottle/qiubo/code',
    method: 'POST',
    data: { enrollYear, initials },
  });
}

export function getMyQiuboCode(): Promise<QiuboMyCodeResp> {
  return request<QiuboMyCodeResp>({ url: '/drift-bottle/qiubo/code/mine', method: 'GET' });
}

export function searchQiubo(keyword: string): Promise<{ list: QiuboSearchItem[]; total: number }> {
  return request({
    url: `/drift-bottle/qiubo/search?keyword=${encodeURIComponent(keyword)}`,
    method: 'GET',
  });
}

// P26 双向暗号：TO 对方暗号 + FROM 我的暗号；content 可选（旧契约兼容）
export function sendQiubo(data: {
  toCode: string;
  fromCode?: string;
  content?: string;
  requestId?: string;
}): Promise<{
  id: string;
  code: string;
  toCode: string;
  fromCode: string;
  matched: boolean;
  content: string;
  status: string;
  usedFree: boolean;
  costBeans: number;
  duplicate: boolean;
  createdAt: string;
}> {
  return request({ url: '/drift-bottle/qiubo/send', method: 'POST', data });
}

export function withdrawQiubo(messageId: string): Promise<{ id: string; status: string }> {
  return request({
    url: `/drift-bottle/qiubo/messages/${encodeURIComponent(messageId)}/withdraw`,
    method: 'POST',
  });
}

export function listQiuboReceived(): Promise<{ list: QiuboReceivedItem[]; unreadCount: number }> {
  return request({ url: '/drift-bottle/qiubo/received', method: 'GET' });
}

export function getQiuboUnread(): Promise<{ unreadCount: number }> {
  return request<{ unreadCount: number }>({ url: '/drift-bottle/qiubo/unread', method: 'GET', silent: true });
}

export function markQiuboRead(): Promise<{ updated: number }> {
  return request({ url: '/drift-bottle/qiubo/read', method: 'POST' });
}

export function guessQiubo(code: string): Promise<{
  matched: boolean;
  code: string;
  card?: BottleCardVo | null;
  guessCount?: number;
  usedFree: boolean;
  costBeans: number;
}> {
  return request({ url: '/drift-bottle/qiubo/guess', method: 'POST', data: { code } });
}

export function applaudQiubo(code: string): Promise<{
  applauded: boolean;
  already: boolean;
  applaudCount: number;
}> {
  return request({ url: '/drift-bottle/qiubo/applaud', method: 'POST', data: { code } });
}

export function getQiuboLeaderboardTypes(): Promise<{ types: QiuboLeaderboardTypeVo[] }> {
  return request({ url: '/drift-bottle/qiubo/leaderboard/types', method: 'GET' });
}

export function getQiuboLeaderboard(
  type: string,
  limit = 20,
): Promise<{ type: string; list: QiuboLeaderboardItem[] }> {
  return request({
    url: `/drift-bottle/qiubo/leaderboard?type=${encodeURIComponent(type)}&limit=${limit}`,
    method: 'GET',
  });
}

export function getQiuboStatistics(): Promise<QiuboStatistics> {
  return request<QiuboStatistics>({ url: '/drift-bottle/qiubo/statistics', method: 'GET' });
}

export function getQiuboRecords(): Promise<QiuboRecordsResp> {
  return request<QiuboRecordsResp>({ url: '/drift-bottle/qiubo/records', method: 'GET' });
}

export function reportQiubo(messageId: string, reason?: string): Promise<{ reported: boolean }> {
  return request({
    url: '/drift-bottle/qiubo/report',
    method: 'POST',
    data: reason ? { messageId, reason } : { messageId },
  });
}

// ----- 掉马 / 解冻（匿名态）-----
export function getBottleUnlockStatus(peerAnonId: string): Promise<BottleUnlockStatusResp> {
  return anonRequest({
    url: `/drift-bottle/chats/${encodeURIComponent(peerAnonId)}/unlock`,
    method: 'GET',
  });
}

export function requestBottleUnlock(peerAnonId: string): Promise<BottleUnlockStatusResp> {
  return anonRequest({
    url: `/drift-bottle/chats/${encodeURIComponent(peerAnonId)}/unlock/request`,
    method: 'POST',
  });
}

export function respondBottleUnlock(
  peerAnonId: string,
  accept: boolean,
): Promise<BottleUnlockStatusResp> {
  return anonRequest({
    url: `/drift-bottle/chats/${encodeURIComponent(peerAnonId)}/unlock/respond`,
    method: 'POST',
    data: { accept },
  });
}

export function perpetuateBottleUnlock(
  peerAnonId: string,
  requestId?: string,
): Promise<BottleUnlockStatusResp> {
  return anonRequest({
    url: `/drift-bottle/chats/${encodeURIComponent(peerAnonId)}/perpetuate`,
    method: 'POST',
    data: requestId ? { requestId } : {},
  });
}
