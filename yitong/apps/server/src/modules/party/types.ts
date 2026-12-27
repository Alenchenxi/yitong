// P10 攒局模块对外 VO（前端 services/party.ts 同构）

// P24-07b 用户级攒局消息提示方式（dot 红点 / num 数字 / none 不显示）
export type PartyChatsForm = 'DOT' | 'NUM' | 'NONE';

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

export interface PartyBannerVo {
  title: string;
  imageUrl: string;
  detailUrl: string;
}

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
  chatMode: 'DOT' | 'NUM';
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
  // 进度条色块状态：0 男已满 1 女已满 2 男空位 3 女空位 4 不限性别已满 5 不限性别空位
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

// P27 攒局多条「补充」内容（旧 Party.content 保留为首条主内容；supplements 按时间正序）
export interface PartySupplementVo {
  id: string;
  partyId: string;
  authorId: string;
  authorNickname: string;
  authorAvatarUrl: string | null;
  content: string;
  createdAt: string;
  timeText: string;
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
  supplements: PartySupplementVo[];
  locationName: string | null;
  addressDetail: string | null;
  latitude: number | null;
  longitude: number | null;
  genderFree: boolean;
  chatMode: 'DOT' | 'NUM';
  // P24-07b 用户级提示方式（详情展示主口径；旧 chatMode 仅保留兼容）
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
  // P24-07b 用户级提示方式（替代旧 Party.chatMode 作为消息展示主口径）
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

export interface PartyChatFormVo {
  chatForm: PartyChatsForm;
}

export interface PartyListResult<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}
