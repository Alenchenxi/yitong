import { request } from './request';
import { handleResponseAuth } from './auth-error';

// P22-04 校园跑腿 API（对齐后端 /api/v1/errand 与逆向 packagesPao）
export type ErrandType = 'ERRAND' | 'HELP';
export type ErrandCargoType = 'express' | 'takeout' | 'other';
export type ErrandState =
  | 'PENDING_PAY'
  | 'WAITING_TAKE'
  | 'WAITING_PICKUP'
  | 'DELIVERING'
  | 'WAITING_CONFIRM'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'CLOSE_AUDIT';

export interface ErrandCargo {
  type: ErrandCargoType;
  express?: { small?: { count?: number }; medium?: { count?: number }; large?: { count?: number } } | null;
  takeout?: { count?: number } | null;
  other?: { desc?: string } | null;
  weight?: number;
}

export interface ErrandDeliveryRequirement {
  gender?: number;
  upstairs?: number;
  elevator?: number;
  floors?: string;
}

export interface ErrandPrivateInfo {
  content?: string;
  images?: string[];
}

export interface ErrandAddressSnapshot {
  username: string;
  gender: number;
  phone: string;
  addressName: string;
  address: string;
  detail: string;
  latitude: number | null;
  longitude: number | null;
}

export interface ErrandPriceItem {
  key: string;
  name: string;
  value: string;
}

export interface ErrandPriceVo {
  type: ErrandType;
  distance: number;
  distanceKm: string;
  initPrice: string;
  cargoPrice: string;
  distancePrice: string;
  floorPrice: string;
  weightPrice: string;
  timePrice: string;
  bounty: string;
  totalPrice: string;
  totalFen: number;
  runnerIncomeFen: number;
  runnerIncome: string;
  priceList: ErrandPriceItem[];
  breakdown: {
    initPriceFen: number;
    cargoPriceFen: number;
    distancePriceFen: number;
    floorPriceFen: number;
    weightPriceFen: number;
    timePriceFen: number;
    bountyFen: number;
  };
}

export interface ErrandUserVo {
  id: string;
  nickname: string;
  avatarUrl: string | null;
}

export interface ErrandCardVo {
  id: string;
  orderNo: string;
  type: ErrandType;
  typeText: string;
  state: ErrandState;
  stateText: string;
  stateCode: number;
  isAuthor: boolean;
  isRunner: boolean;
  summary: string;
  cargo: ErrandCargo | null;
  deliveryRequirement: ErrandDeliveryRequirement | null;
  startPoint: ErrandAddressSnapshot | null;
  endPoint: ErrandAddressSnapshot | null;
  amount: string;
  bounty: string;
  author: ErrandUserVo;
  runner: ErrandUserVo | null;
  expireAt: string | null;
  createdAt: string;
  takenDownAt: string | null;
}

export interface ErrandOrderVo {
  id: string;
  orderNo: string;
  type: ErrandType;
  typeText: string;
  state: ErrandState;
  stateText: string;
  stateCode: number;
  isAuthor: boolean;
  isRunner: boolean;
  isRelated: boolean;
  author: ErrandUserVo;
  runner: ErrandUserVo | null;
  cargo: ErrandCargo | null;
  deliveryRequirement: ErrandDeliveryRequirement | null;
  startPoint: ErrandAddressSnapshot | null;
  endPoint: ErrandAddressSnapshot | null;
  remark: string | null;
  privateInfo: ErrandPrivateInfo | null;
  pricing: ErrandPriceVo | null;
  amount: string;
  bounty: string;
  runnerIncome: string | null;
  summary: string;
  expiredHour: number;
  expireAt: string | null;
  paidAt: string | null;
  takenAt: string | null;
  pickUpImage: string | null;
  pickUpTime: string | null;
  deliveryImage: string | null;
  deliveryTime: string | null;
  finishTime: string | null;
  cancelTime: string | null;
  cancelReason: string | null;
  closeReason: string | null;
  closeImage: string | null;
  closeReviewNote: string | null;
  settled: boolean;
  paymentOrderId: string | null;
  takenDownAt: string | null;
  takenDownReason: string | null;
  contactAvailable: boolean;
  canPay: boolean;
  canCancel: boolean;
  canTake: boolean;
  canPickUp: boolean;
  canDeliver: boolean;
  canConfirm: boolean;
  canClose: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ErrandWxPayParams {
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: 'RSA';
  paySign: string;
}

export interface ErrandPaymentVo {
  paymentOrderId: string | null;
  mockPaid: boolean;
  wxPayParams: ErrandWxPayParams | null;
  alreadyPaid?: boolean;
}

export interface ErrandCreateResult {
  order: ErrandOrderVo;
  payment: ErrandPaymentVo;
}

export interface ErrandContactVo {
  role: 'author' | 'runner';
  name: string;
  phone: string | null;
}

export interface ErrandRunnerAgreementVo {
  version: string;
  title: string;
  content: string;
}

export interface ErrandRunnerVo {
  isRunner: boolean;
  hasApplied: boolean;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED' | null;
  enabled: boolean;
  realName: string | null;
  phone: string | null;
  studentNo: string | null;
  agreementVersion: string | null;
  currentAgreementVersion: string;
  agreementOutdated: boolean;
  agreedAt: string | null;
  reviewNote: string | null;
}

export interface ErrandAddressVo {
  id: string;
  username: string;
  gender: number;
  phone: string;
  addressName: string;
  address: string;
  detail: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ErrandWalletVo {
  balance: string;
  totalIncome: string;
  withdrawMin: string;
}

export interface ErrandWalletLogVo {
  id: string;
  type: string;
  status: string;
  amount: string;
  balanceAfter: string;
  title: string;
  detail: string | null;
  refType: string | null;
  refId: string | null;
  canRetry: boolean;
  needConfirm: boolean;
  createdAt: string;
}

export interface ErrandLogPage {
  list: ErrandWalletLogVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ErrandWithdrawResult extends ErrandWalletVo {
  log: ErrandWalletLogVo;
  needConfirm?: boolean;
  packageInfo?: string | null;
  mchId?: string | null;
  appId?: string | null;
}

export interface ErrandRetryResult {
  log: ErrandWalletLogVo;
  alreadySucceeded: boolean;
  needConfirm?: boolean;
  packageInfo?: string | null;
  mchId?: string | null;
  appId?: string | null;
}

export interface ErrandWithdrawRefreshResult {
  log: ErrandWalletLogVo;
  needConfirm?: boolean;
  packageInfo?: string | null;
  mchId?: string | null;
  appId?: string | null;
}

export interface ErrandActiveCountVo {
  authorActive: { total: number; byState: Record<string, number> };
  takenActive: { total: number; byState: Record<string, number> };
  totalActive: number;
}

// type 而非 interface：对象字面量类型才有隐式索引签名，可直接作为 request body
export type ErrandCargoPayload = {
  type: ErrandCargoType;
  express?: { small?: { count?: number }; medium?: { count?: number }; large?: { count?: number } };
  takeout?: { count?: number };
  other?: { desc?: string };
  weight?: number;
};

export type ErrandQuotePayload = {
  type?: ErrandType;
  cargo?: ErrandCargoPayload;
  deliveryRequirement?: ErrandDeliveryRequirement;
  startAddressId?: string;
  endAddressId?: string;
  bounty?: number;
};

export type ErrandCreatePayload = {
  type: ErrandType;
  cargo?: ErrandCargoPayload;
  deliveryRequirement?: ErrandDeliveryRequirement;
  startAddressId?: string;
  endAddressId?: string;
  bounty?: number;
  remark?: string;
  privateInfo?: ErrandPrivateInfo;
  expiredHour?: number;
};

export type ErrandAddressPayload = {
  username: string;
  gender?: number;
  phone: string;
  addressName: string;
  address: string;
  detail?: string;
  latitude?: number;
  longitude?: number;
  isDefault?: boolean;
};

export type ErrandRunnerApplyPayload = {
  realName: string;
  phone: string;
  studentNo?: string;
  agreementVersion: string;
};

function buildQuery(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  Object.keys(params).forEach((key) => {
    const value = params[key];
    if (value !== undefined && value !== null && value !== '') {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  });
  return parts.length ? `?${parts.join('&')}` : '';
}

// ===== 计价 =====

export function quoteErrandPrice(payload: ErrandQuotePayload, silent = true): Promise<ErrandPriceVo> {
  return request<ErrandPriceVo>({ url: '/errand/price', method: 'POST', data: payload, silent });
}

// ===== 任务大厅 / 我的 =====

export function listErrandHall(params: {
  type?: ErrandType;
  keyword?: string;
  cursor?: string;
  limit?: number;
}): Promise<{ list: ErrandCardVo[]; nextCursor: string | null; hasMore: boolean }> {
  return request({
    url: `/errand/hall${buildQuery({
      type: params.type,
      keyword: params.keyword,
      cursor: params.cursor,
      limit: params.limit,
    })}`,
  });
}

export function listMyErrand(params: {
  identity?: 'author' | 'taker';
  state?: ErrandState | '';
  cursor?: string;
  limit?: number;
}): Promise<{ list: ErrandCardVo[]; nextCursor: string | null; hasMore: boolean }> {
  return request({
    url: `/errand/mine${buildQuery({
      identity: params.identity,
      state: params.state,
      cursor: params.cursor,
      limit: params.limit,
    })}`,
  });
}

export function getErrandActiveCount(): Promise<ErrandActiveCountVo> {
  return request<ErrandActiveCountVo>({ url: '/errand/active-count', silent: true });
}

// ===== 订单 =====

export function createErrandOrder(payload: ErrandCreatePayload): Promise<ErrandCreateResult> {
  return request<ErrandCreateResult>({ url: '/errand/orders', method: 'POST', data: payload });
}

export function getErrandOrder(id: string): Promise<ErrandOrderVo> {
  return request<ErrandOrderVo>({ url: `/errand/orders/${encodeURIComponent(id)}` });
}

export function payErrandOrder(id: string): Promise<{ order: ErrandOrderVo; payment: ErrandPaymentVo }> {
  return request({
    url: `/errand/orders/${encodeURIComponent(id)}/pay`,
    method: 'POST',
  });
}

export interface ErrandPaymentSyncVo {
  orderId: string;
  status: string;
  message?: string;
}

// 真实微信支付成功后对账（与 pages/payment 一致，调 POST /payments/:orderId/sync）
export function syncErrandPayment(paymentOrderId: string): Promise<ErrandPaymentSyncVo> {
  return request<ErrandPaymentSyncVo>({
    url: `/payments/${encodeURIComponent(paymentOrderId)}/sync`,
    method: 'POST',
    silent: true,
    timeout: 6000,
  });
}

export function cancelErrandOrder(id: string, reason?: string): Promise<ErrandOrderVo> {
  return request<ErrandOrderVo>({
    url: `/errand/orders/${encodeURIComponent(id)}/cancel`,
    method: 'POST',
    data: reason ? { reason } : {},
  });
}

// 接单前置条件（未入驻/停用/协议过期）由调用方引导去跑者入驻页，避免请求层先弹 toast
export function takeErrandOrder(id: string): Promise<ErrandOrderVo> {
  return request<ErrandOrderVo>({
    url: `/errand/orders/${encodeURIComponent(id)}/take`,
    method: 'POST',
    silentBizCodes: [73004, 73013, 73014],
  });
}

export function pickUpErrandOrder(id: string, image: string): Promise<ErrandOrderVo> {
  return request<ErrandOrderVo>({
    url: `/errand/orders/${encodeURIComponent(id)}/pickup`,
    method: 'POST',
    data: { image },
  });
}

export function deliverErrandOrder(id: string, image: string): Promise<ErrandOrderVo> {
  return request<ErrandOrderVo>({
    url: `/errand/orders/${encodeURIComponent(id)}/deliver`,
    method: 'POST',
    data: { image },
  });
}

export function confirmErrandOrder(id: string): Promise<ErrandOrderVo> {
  return request<ErrandOrderVo>({
    url: `/errand/orders/${encodeURIComponent(id)}/confirm`,
    method: 'POST',
  });
}

export function closeErrandOrder(id: string, reason: string, image?: string): Promise<ErrandOrderVo> {
  const data: Record<string, unknown> = { reason };
  if (image) data.image = image;
  return request<ErrandOrderVo>({
    url: `/errand/orders/${encodeURIComponent(id)}/close`,
    method: 'POST',
    data,
  });
}

export function getErrandContact(id: string): Promise<ErrandContactVo> {
  return request<ErrandContactVo>({ url: `/errand/orders/${encodeURIComponent(id)}/contact` });
}

// ===== 跑者入驻 =====

export function getRunnerAgreement(): Promise<ErrandRunnerAgreementVo> {
  return request<ErrandRunnerAgreementVo>({ url: '/errand/runner/agreement' });
}

export function getRunnerMe(): Promise<ErrandRunnerVo> {
  return request<ErrandRunnerVo>({ url: '/errand/runner/me', silent: true });
}

export function applyErrandRunner(payload: ErrandRunnerApplyPayload): Promise<ErrandRunnerVo> {
  return request<ErrandRunnerVo>({ url: '/errand/runner/apply', method: 'POST', data: payload });
}

export function toggleErrandRunner(enabled: boolean): Promise<ErrandRunnerVo> {
  return request<ErrandRunnerVo>({
    url: '/errand/runner/toggle',
    method: 'PUT',
    data: { enabled },
  });
}

// ===== 地址簿 =====

export function listErrandAddresses(): Promise<ErrandAddressVo[]> {
  return request<ErrandAddressVo[]>({ url: '/errand/addresses' });
}

export function createErrandAddress(payload: ErrandAddressPayload): Promise<ErrandAddressVo> {
  return request<ErrandAddressVo>({ url: '/errand/addresses', method: 'POST', data: payload });
}

export function updateErrandAddress(
  id: string,
  payload: Partial<ErrandAddressPayload>,
): Promise<ErrandAddressVo> {
  return request<ErrandAddressVo>({
    url: `/errand/addresses/${encodeURIComponent(id)}`,
    method: 'PUT',
    data: payload,
  });
}

export function setDefaultErrandAddress(id: string): Promise<ErrandAddressVo> {
  return request<ErrandAddressVo>({
    url: `/errand/addresses/${encodeURIComponent(id)}/default`,
    method: 'PUT',
  });
}

export function removeErrandAddress(id: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>({
    url: `/errand/addresses/${encodeURIComponent(id)}`,
    method: 'DELETE',
  });
}

// ===== 钱包 =====

export function getErrandWallet(): Promise<ErrandWalletVo> {
  return request<ErrandWalletVo>({ url: '/errand/wallet' });
}

export function listErrandWalletLogs(params: {
  cursor?: string;
  limit?: number;
  type?: string;
}): Promise<ErrandLogPage> {
  return request({
    url: `/errand/wallet/logs${buildQuery({
      cursor: params.cursor,
      limit: params.limit,
      type: params.type,
    })}`,
  });
}

export function withdrawErrand(amount: string): Promise<ErrandWithdrawResult> {
  return request<ErrandWithdrawResult>({
    url: '/errand/wallet/withdraw',
    method: 'POST',
    data: { amount },
  });
}

export function retryWithdrawErrand(logId: string): Promise<ErrandRetryResult> {
  return request<ErrandRetryResult>({
    url: `/errand/wallet/withdraw/${encodeURIComponent(logId)}/retry`,
    method: 'POST',
  });
}

// 刷新待处理提现进度（真实商家转账 WAIT_USER_CONFIRM 时重新下发 packageInfo 供 wx.requestMerchantTransfer）
export function refreshWithdrawErrand(logId: string): Promise<ErrandWithdrawRefreshResult> {
  return request<ErrandWithdrawRefreshResult>({
    url: `/errand/wallet/withdraw/${encodeURIComponent(logId)}/refresh`,
    method: 'POST',
    silent: true,
  });
}

// ===== 图片上传（type=errand；与 services/upload.ts 同契约，避免改动未授权文件） =====

export function uploadErrandImage(localPath: string): Promise<string> {
  const app = getApp<{ globalData: { apiBase: string; token: string } }>();
  const requestToken = app.globalData.token;
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: `${app.globalData.apiBase}/uploads?type=errand`,
      filePath: localPath,
      name: 'file',
      header: {
        Authorization: requestToken ? `Bearer ${requestToken}` : '',
      },
      success: (res) => {
        try {
          const body = JSON.parse(res.data) as {
            code: number;
            data?: { url: string };
            message?: string;
          };
          if (body.code === 0 && body.data?.url) {
            resolve(body.data.url);
          } else {
            wx.showToast({ title: body.message ?? '上传失败', icon: 'none' });
            handleResponseAuth(body, requestToken);
            reject(body);
          }
        } catch {
          wx.showToast({ title: '上传失败', icon: 'none' });
          reject(new Error('parse error'));
        }
      },
      fail: () => {
        wx.showToast({ title: '上传失败，请重试', icon: 'none' });
        reject(new Error('network error'));
      },
    });
  });
}

// ===== 展示辅助 =====

export function formatErrandTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => `${n}`.padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatMoneyText(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '0.00';
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

export function errMsg(e: unknown, fallback = '操作失败'): string {
  const msg = (e as { message?: string } | null)?.message;
  return msg || fallback;
}

export function errCode(e: unknown): number {
  const code = (e as { code?: number } | null)?.code;
  return typeof code === 'number' ? code : 0;
}
