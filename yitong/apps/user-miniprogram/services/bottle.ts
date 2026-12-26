import { anonRequest, type ImCredential } from './treehole';
import { toReportPayload, type ReportReasonPayload } from './report';
import { uploadImage } from './upload';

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
