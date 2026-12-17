import { request } from './request';

export interface AccountVo {
  id: string;
  nickname: string;
  avatarUrl: string | null;
  gender: string | null;
  birthday: string | null;
  phone: string | null;
  wechat: string | null;
  introduction: string | null; // P0-26 个人介绍/签名
  photos: string[];            // P0-26 相册（COS/MinIO URL）
  tags: string[];               // P0-26 个性标签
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
}) {
  return request<AccountVo>({ url: '/auth/account', method: 'PUT', data });
}

export function deleteAccount() {
  return request<{ deleted: boolean }>({ url: '/auth/account', method: 'DELETE' });
}
