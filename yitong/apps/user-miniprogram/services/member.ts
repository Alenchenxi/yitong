import { request } from './request';
import type { VirtualPayParams } from './payment';

// P24-06 会员体系：档位/状态/下单/购买记录/聊天 VIP 皮肤与装饰（真实登录态）

export interface MemberBenefitVo {
  key: string;
  title: string;
  desc: string;
}

export interface VipPlanVo {
  code: string;
  name: string;
  days: number;
  price: string;
  bonusBeans: number;
  tag: string | null;
  description: string | null;
  autoRenew: boolean;
}

export interface MemberPlansResp {
  list: VipPlanVo[];
  benefits: MemberBenefitVo[];
}

export interface ChatSkinCatalogItem {
  id: string;
  name: string;
  vipOnly: boolean;
}

export interface ChatDecoCatalogItem {
  id: string;
  name: string;
  symbol: string;
  vipOnly: boolean;
}

export interface ChatCosmeticsCatalog {
  skins: ChatSkinCatalogItem[];
  avatarFrames: ChatDecoCatalogItem[];
  bubbleDecos: ChatDecoCatalogItem[];
  titles: ChatDecoCatalogItem[];
}

export interface ChatCosmeticsRaw {
  skinId: string;
  avatarFrame: string;
  bubbleDeco: string;
  title: string;
}

export interface ChatCosmeticsVo {
  isVip: boolean;
  raw: ChatCosmeticsRaw;
  effective: ChatCosmeticsRaw;
  catalog: ChatCosmeticsCatalog;
}

export interface MemberCosmeticsResp extends ChatCosmeticsVo {}

export interface MemberStatusVo {
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  isVip: boolean;
  vipLevel: number;
  vipExpireAt: string | null;
  vipExpireDate: string | null;
  daysRemaining: number;
  expiringSoon: boolean;
  expired: boolean;
  renewTip: string;
  benefits: MemberBenefitVo[];
  cosmetics: {
    raw: ChatCosmeticsRaw;
    effective: ChatCosmeticsRaw;
    catalog: ChatCosmeticsCatalog;
  };
}

export interface MemberOrderVo {
  orderId: string;
  planCode: string | null;
  amount: string;
  status: 'PENDING' | 'PAID' | 'REFUNDING' | 'REFUNDED' | 'CLOSED';
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string;
}

export interface MemberOrderListResp {
  list: MemberOrderVo[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface MemberCreateOrderResp {
  orderId: string;
  amount: string;
  planCode: string;
  planName: string;
  days: number;
  bonusBeans: number;
  status: 'PENDING' | 'PAID' | 'REFUNDING' | 'REFUNDED' | 'CLOSED';
  virtualPayParams: VirtualPayParams | null;
  mock: boolean;
}

export function getMemberPlans() {
  return request<MemberPlansResp>({ url: '/member/plans' });
}

export function getMemberStatus() {
  return request<MemberStatusVo>({ url: '/member/status' });
}

export function createMemberOrder(planCode: string) {
  return request<MemberCreateOrderResp>({
    url: '/member/order',
    method: 'POST',
    data: { planCode },
  });
}

export function listMemberOrders(page = 1, pageSize = 10) {
  return request<MemberOrderListResp>({ url: `/member/orders?page=${page}&pageSize=${pageSize}` });
}

export function getMemberCosmetics() {
  return request<MemberCosmeticsResp>({ url: '/member/cosmetics' });
}

export function saveMemberCosmetics(payload: Partial<ChatCosmeticsRaw>) {
  return request<MemberCosmeticsResp>({
    url: '/member/cosmetics',
    method: 'POST',
    data: payload as Record<string, unknown>,
  });
}

// P25 会员连续包月/自动续费（委托代扣签约）
export interface MemberRenewRecordVo {
  id: string;
  planCode: string;
  amount: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'REFUNDED';
  attempt: number;
  scheduledFor: string;
  chargedAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface MemberAutoRenewStatusVo {
  enabled: boolean;
  status: 'NONE' | 'ACTIVE' | 'CANCELLED' | 'EXHAUSTED';
  planCode: string | null;
  planName: string | null;
  amount: string | null;
  days: number | null;
  bonusBeans: number | null;
  contractNo: string | null;
  signedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  nextChargeAt: string | null;
  nextChargeDate: string | null;
  retryCount: number;
  nextRetryAt: string | null;
  lastFailureReason: string | null;
  lastOrderId: string | null;
  mockMode: boolean;
  records: MemberRenewRecordVo[];
}

export interface MemberAutoRenewEnableResp {
  autoRenew: MemberAutoRenewStatusVo;
  orderId: string | null;
  charged: boolean;
  failureReason: string | null;
  mock: boolean;
}

export function getMemberAutoRenew() {
  return request<MemberAutoRenewStatusVo>({ url: '/member/auto-renew' });
}

export function enableMemberAutoRenew(planCode: string) {
  return request<MemberAutoRenewEnableResp>({
    url: '/member/auto-renew/enable',
    method: 'POST',
    data: { planCode },
  });
}

export function disableMemberAutoRenew(reason?: string) {
  return request<MemberAutoRenewStatusVo>({
    url: '/member/auto-renew/disable',
    method: 'POST',
    data: reason ? { reason } : {},
  });
}
