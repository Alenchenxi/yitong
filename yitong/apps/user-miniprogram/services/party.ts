import { request } from './request';
import { toReportPayload, type ReportReasonPayload } from './report';

// P10 攒局前端 API（对齐后端 apps/server/src/modules/party/types.ts）

export interface PartyTagVo {
  id: number;
  name: string;
  color: string;
  badge: string;
  count: number;
}

export interface PartyConfigVo {
  publishCost: number;
  extraCost: number;
  refreshCost: number;
  earlyLeaveCost: number;
  leaveFreeHours: number;
}

export interface PartyMetaVo {
  tags: PartyTagVo[];
  config: PartyConfigVo;
}

export interface PartyBannerVo {
  title: string;
  imageUrl: string;
  detailUrl: string;
}

// P24-07 攒局级群聊形态（旧数据兼容字段，不再作为用户展示主口径）
export type PartyChatMode = 'DOT' | 'NUM';

// P24-07b 用户级攒局消息提示方式（对齐逆向「攒局通知形式」红点/数字/不显示）
export type PartyChatsForm = 'DOT' | 'NUM' | 'NONE';

export interface PartyCardVo {
  id: string;
  content: string;
  tagId: number;
  tagName: string;
  tagColor: string;
  badge: string;
  hostId: string;
  hostNickname: string;
  hostAvatarUrl: string | null;
  hostAvatarText: string;
  hostGender: string;
  hostGenderSymbol: string;
  genderFree: boolean;
  chatMode: PartyChatMode;
  total: number;
  male: number;
  female: number;
  memberCount: number;
  maleCount: number;
  femaleCount: number;
  missingTotal: number;
  missingMale: number;
  missingFemale: number;
  gathered: number;
  progress: number[];
  state: string;
  timeText: string;
  updatedAt: string;
  isHost: boolean;
  isIn: boolean;
}

export interface PartyProfileCardVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  gender: string;
  age: number | null;
  height: number | null;
  weight: number | null;
  hometown: string | null;
  mbti: string | null;
  signature: string | null;
  degree: number;
}

export interface PartySeatVo {
  seatNo: number;
  seatText: string;
  hasSeat: boolean;
  isHost: boolean;
  isMe: boolean;
  gender: 'male' | 'female' | 'any' | null;
  userId: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  avatarText: string;
  card: PartyProfileCardVo | null;
}

// P27 局内多条「补充」内容（对齐后端 PartySupplementVo；images 为旧视图兼容可选字段）
export interface PartySupplementVo {
  id: string;
  partyId?: string;
  authorId?: string;
  authorNickname?: string;
  authorAvatarUrl?: string | null;
  content: string;
  images?: string[];
  createdAt?: string;
  timeText?: string;
}

export interface PartyDetailVo {
  id: string;
  communityId: string | null;
  hostId: string;
  tagId: number;
  tagName: string;
  tagColor: string;
  badge: string;
  content: string;
  images: string[];
  supplements?: PartySupplementVo[];
  locationName: string | null;
  addressDetail: string | null;
  latitude: number | null;
  longitude: number | null;
  genderFree: boolean;
  chatMode: PartyChatMode;
  chatForm: PartyChatsForm;
  total: number;
  male: number;
  female: number;
  memberCount: number;
  maleCount: number;
  femaleCount: number;
  missingTotal: number;
  missingMale: number;
  missingFemale: number;
  state: string;
  publishCost: number;
  hasExtraCost: boolean;
  refreshCount: number;
  refreshedAt: string | null;
  startedAt: string | null;
  disbandedAt: string | null;
  createdAt: string;
  updatedAt: string;
  timeText: string;
  hostCard: PartyProfileCardVo;
  members: PartySeatVo[];
  isHost: boolean;
  isIn: boolean;
  mySeatNo: number | null;
  flags: {
    canJoin: boolean;
    canExit: boolean;
    canStart: boolean;
    canRefresh: boolean;
    canEdit: boolean;
    canDisband: boolean;
    canExpel: boolean;
    canChat: boolean;
    canReport: boolean;
  };
}

export interface PartyCommentVo {
  id: string;
  partyId: string;
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  avatarText: string;
  gender: string;
  isHost: boolean;
  isMine: boolean;
  content: string;
  image: string | null;
  rootId: string | null;
  replyNickname: string | null;
  replyContent: string | null;
  deleted: boolean;
  createdAt: string;
  timeText: string;
  replies: PartyCommentVo[];
}

export interface PartyChatMessageVo {
  id: string;
  fromId: string;
  content: string;
  type: 'text' | 'image' | 'system';
  createdAt: string;
  timeText: string;
  nickname: string;
  avatarUrl: string | null;
  avatarText: string;
  seatText: string;
  isMine: boolean;
  isHost: boolean;
}

export interface PartyMessageItemVo {
  partyId: string;
  // P24-07b 用户级提示方式（服务端按用户 partyChatsForm 下发）
  chatMode: PartyChatsForm;
  unreadCount: number;
  totalCount: number;
  lastAt: string;
  timeText: string;
  lastTitle: string;
  lastContent: string;
  targetText: string;
  thumbUrl: string | null;
}

export interface PartyMessagesResult {
  chatForm: PartyChatsForm;
  list: PartyMessageItemVo[];
}

export interface PartyListResult<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export function getPartyMeta() {
  return request<PartyMetaVo>({ url: '/parties/tags' });
}

export function getPartyBanner() {
  return request<PartyBannerVo>({ url: '/parties/banner' });
}

export function getPartyStats(communityId?: string) {
  const qs = communityId ? `?communityId=${encodeURIComponent(communityId)}` : '';
  return request<{ gatheredCount: number; partyCount: number }>({ url: `/parties/stats${qs}` });
}

export function listParties(params: {
  tagId?: number;
  free?: boolean;
  keyword?: string;
  gender?: number;
  page?: number;
  pageSize?: number;
  communityId?: string;
}) {
  const query: string[] = [];
  if (params.tagId && params.tagId > 0) query.push(`tagId=${params.tagId}`);
  if (params.free) query.push('free=1');
  if (params.keyword) query.push(`keyword=${encodeURIComponent(params.keyword)}`);
  if (params.gender) query.push(`gender=${params.gender}`);
  if (params.page) query.push(`page=${params.page}`);
  if (params.pageSize) query.push(`pageSize=${params.pageSize}`);
  if (params.communityId) query.push(`communityId=${encodeURIComponent(params.communityId)}`);
  return request<PartyListResult<PartyCardVo>>({
    url: `/parties${query.length ? `?${query.join('&')}` : ''}`,
  });
}

export function listJoinedParties(params: { tagId?: number; page?: number; pageSize?: number } = {}) {
  const query: string[] = [];
  if (params.tagId && params.tagId > 0) query.push(`tagId=${params.tagId}`);
  if (params.page) query.push(`page=${params.page}`);
  if (params.pageSize) query.push(`pageSize=${params.pageSize}`);
  return request<PartyListResult<PartyCardVo>>({
    url: `/parties/joined${query.length ? `?${query.join('&')}` : ''}`,
  });
}

export function getPartyDetail(id: string) {
  return request<PartyDetailVo>({ url: `/parties/${encodeURIComponent(id)}` });
}

export function createParty(data: {
  content: string;
  tagId: number;
  images?: string[];
  locationName?: string;
  addressDetail?: string;
  latitude?: number;
  longitude?: number;
  genderFree?: boolean;
  chatMode?: PartyChatMode;
  male?: number;
  female?: number;
  total?: number;
}) {
  return request<{ id: string; cost: number; balance: number | null }>({
    url: '/parties',
    method: 'POST',
    data: data as unknown as Record<string, unknown>,
  });
}

export function updateParty(
  id: string,
  data: {
    content?: string;
    images?: string[];
    locationName?: string;
    addressDetail?: string;
    latitude?: number;
    longitude?: number;
    genderFree?: boolean;
    chatMode?: PartyChatMode;
    male?: number;
    female?: number;
    total?: number;
  },
) {
  return request<{ id: string; cost: number; balance: number | null }>({
    url: `/parties/${encodeURIComponent(id)}`,
    method: 'PUT',
    data: data as unknown as Record<string, unknown>,
  });
}

export function joinParty(id: string, seatNo?: number) {
  return request<PartyDetailVo>({
    url: `/parties/${encodeURIComponent(id)}/join`,
    method: 'POST',
    data: seatNo === undefined ? {} : { seatNo },
  });
}

export function exitParty(id: string) {
  return request<{ exited: boolean; penalty: number; balance: number | null }>({
    url: `/parties/${encodeURIComponent(id)}/exit`,
    method: 'POST',
  });
}

export function expelPartyMember(id: string, seatNo: number) {
  return request<{ expelled: boolean }>({
    url: `/parties/${encodeURIComponent(id)}/expel`,
    method: 'POST',
    data: { seatNo },
  });
}

export function startParty(id: string) {
  return request<{ started: boolean }>({
    url: `/parties/${encodeURIComponent(id)}/start`,
    method: 'POST',
  });
}

export function disbandParty(id: string) {
  return request<{ disbanded: boolean }>({
    url: `/parties/${encodeURIComponent(id)}/disband`,
    method: 'POST',
  });
}

export function refreshParty(id: string) {
  return request<{ refreshCount: number; refreshedAt: string; cost: number; balance: number | null }>({
    url: `/parties/${encodeURIComponent(id)}/refresh`,
    method: 'POST',
  });
}

// P27 局内多条补充内容：列表 / 发布 / 编辑 / 删除（≤500 字，条数/频率由服务端兜底）
export function listPartySupplements(id: string) {
  return request<PartySupplementVo[]>({ url: `/parties/${encodeURIComponent(id)}/supplements` });
}

export function createPartySupplement(id: string, content: string) {
  return request<PartySupplementVo>({
    url: `/parties/${encodeURIComponent(id)}/supplements`,
    method: 'POST',
    data: { content },
  });
}

export function updatePartySupplement(id: string, supplementId: string, content: string) {
  return request<PartySupplementVo>({
    url: `/parties/${encodeURIComponent(id)}/supplements/${encodeURIComponent(supplementId)}`,
    method: 'PUT',
    data: { content },
  });
}

export function deletePartySupplement(id: string, supplementId: string) {
  return request<{ deleted: boolean }>({
    url: `/parties/${encodeURIComponent(id)}/supplements/${encodeURIComponent(supplementId)}`,
    method: 'DELETE',
  });
}

export function reportParty(id: string, payload?: ReportReasonPayload) {
  // P13 统一举报入参：reasonId/customReason（后端 party 举报已复用公共 ReportDto 并解析原因）
  return request<{ reported: boolean }>({
    url: `/parties/${encodeURIComponent(id)}/report`,
    method: 'POST',
    data: toReportPayload(payload),
  });
}

export function listPartyComments(id: string) {
  return request<PartyCommentVo[]>({ url: `/parties/${encodeURIComponent(id)}/comments` });
}

export function createPartyComment(
  id: string,
  data: {
    content?: string;
    image?: string;
    rootId?: string;
    replyUserId?: string;
    replyNickname?: string;
    replyContent?: string;
  },
) {
  return request<PartyCommentVo>({
    url: `/parties/${encodeURIComponent(id)}/comments`,
    method: 'POST',
    data: data as unknown as Record<string, unknown>,
  });
}

export function deletePartyComment(id: string, commentId: string) {
  return request<{ deleted: boolean }>({
    url: `/parties/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`,
    method: 'DELETE',
  });
}

export function listPartyChat(id: string, cursor?: string) {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return request<{ list: PartyChatMessageVo[]; nextCursor: string | null; hasMore: boolean }>({
    url: `/parties/${encodeURIComponent(id)}/chat/messages${qs}`,
  });
}

export function sendPartyChat(id: string, content: string, type: 'text' | 'image' = 'text') {
  return request<PartyChatMessageVo>({
    url: `/parties/${encodeURIComponent(id)}/chat/messages`,
    method: 'POST',
    data: { content, type },
  });
}

export function listPartyMessages() {
  return request<PartyMessagesResult>({ url: '/parties/messages' });
}

// P24-07b 用户级攒局消息提示方式（DOT 红点 / NUM 数字 / NONE 不显示）
export function getPartyChatForm() {
  return request<{ chatForm: PartyChatsForm }>({ url: '/parties/chat-form' });
}

export function updatePartyChatForm(chatForm: PartyChatsForm) {
  return request<{ chatForm: PartyChatsForm }>({
    url: '/parties/chat-form',
    method: 'PUT',
    data: { chatForm },
  });
}

export function readAllPartyMessages() {
  return request<{ updated: number }>({ url: '/parties/messages/read-all', method: 'POST' });
}

export function readPartyMessages(partyId: string) {
  return request<{ updated: number }>({
    url: `/parties/messages/${encodeURIComponent(partyId)}/read`,
    method: 'POST',
  });
}
