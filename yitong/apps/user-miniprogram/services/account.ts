import { request } from './request';

export interface AccountHobby {
  type: number;
  name: string;
  tagName: string;
  value: string[];
}

export interface AccountVo {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  gender: string | null;
  birthday: string | null;
  phone: string | null;
  phoneBound: boolean;
  wechat: string | null;
  introduction: string | null; // P0-26 个人介绍/签名
  photos: string[];            // P0-26 相册（COS/MinIO URL）
  tags: string[];               // P0-26 个性标签
  // P12 资料卡 / usersetting
  school: string | null;
  schoolName: string;
  signature: string | null;
  mbti: string | null;
  height: number | null;
  weight: number | null;
  hometown: string | null;
  hobbies: AccountHobby[];
  numberId: number;
  showInfo: boolean;
  showVipBadge: boolean;
  numberIdDisplay: boolean;
  vipLevel: number;
  isVip: boolean;
  sincerity: number;
}

export interface UsersettingVo {
  avatarUrl: string | null;
  nickname: string;
  school: string;
  phoneBound: boolean;
  numberId: number;
  showInfo: boolean;
  showVipBadge: boolean;
  numberIdDisplay: boolean;
  vipLevel: number;
  isVip: boolean;
}

export function getAccount() {
  return request<AccountVo>({ url: '/auth/account' });
}

export function updateAccount(data: {
  nickname?: string;
  avatarUrl?: string;
  gender?: string;
  birthday?: string;
  phone?: string;
  wechat?: string;
  introduction?: string;
  photos?: string[];
  tags?: string[];
  school?: string;
  signature?: string;
  mbti?: string;
  height?: number | null;
  weight?: number | null;
  hometown?: string;
  hobbies?: Array<{ type: number; value: string[] }>;
  showInfo?: boolean;
  showVipBadge?: boolean;
  numberIdDisplay?: boolean;
}) {
  return request<AccountVo>({ url: '/auth/account', method: 'PUT', data });
}

// P12 usersetting 个人设置
export function getUsersetting() {
  return request<UsersettingVo>({ url: '/auth/usersetting' });
}

export function updateUsersetting(data: {
  showInfo?: boolean;
  showVipBadge?: boolean;
  numberIdDisplay?: boolean;
}) {
  return request<UsersettingVo>({ url: '/auth/usersetting', method: 'PUT', data });
}

export function deleteAccount() {
  return request<{ deleted: boolean }>({ url: '/auth/account', method: 'DELETE' });
}
