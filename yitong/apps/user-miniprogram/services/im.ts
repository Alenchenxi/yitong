// IM manager: wx.connectSocket -> ChatGateway with login handshake, heartbeat,
// exponential reconnect, and a small pending-send queue.

import { handleResponseAuth } from './auth-error';

export interface ImCredential {
  loginUserId: string;
  loginToken: string;
  wsUrl: string;
}

export interface MessageVo {
  id: string;
  fromId: string;
  toId: string;
  content: string;
  createdAt: string;
}

export interface SessionVo {
  peerId: string;
  lastMessage: string;
  lastAt: string;
}

export interface WsMessage {
  type: string;
  fromId?: string;
  toId?: string;
  roomId?: string;
  content?: string;
  msgType?: string; // P0-14 消息内容类型 text / image；P1-18 + voice
  duration?: number; // P1-18 语音时长（秒），仅 msgType=voice
  ts?: number;
  reason?: string;
  id?: string; // P2-11 群消息真实 DB id（后端广播带，撤回匹配用）
  messageId?: string; // P2-11 撤回广播带
  peerId?: string; // 未读推送带：会话对方
  unreadCount?: number; // 未读推送带：当前未读数（前端可显示红点）
  readAt?: string; // P0-27 已读回执推送带：对方（peerId）读到的时间（展示「已读」标记）
  [k: string]: unknown;
}

interface AppLike {
  globalData: { token: string; apiBase: string };
}

type PendingFrame = Record<string, unknown>;
type ImStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed';

const HEARTBEAT_MS = 20_000;
const MAX_RECONNECT_MS = 30_000;
const MAX_PENDING = 50;

let socket: WechatMiniprogram.SocketTask | null = null;
let cred: ImCredential | null = null;
let status: ImStatus = 'idle';
let loggedIn = false;
let manualClose = false;
let suppressCloseReconnect = false;
let reconnectAttempts = 0;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pendingFrames: PendingFrame[] = [];
let onMessageCb: ((m: WsMessage) => void) | null = null;
let onRoomMessageCb: ((m: WsMessage) => void) | null = null;
let onEventCb: ((m: WsMessage) => void) | null = null;
let onSubscriptionWordCb: ((p: SubscriptionWordPayload) => void) | null = null;

// 关键词订阅命中推送（后端帧：{ type:'subscription_word', content:{ snsId, postId, keyword } }）
export interface SubscriptionWordPayload {
  snsId: string;
  postId: string;
  keyword: string;
}

export function onSubscriptionWord(cb: (p: SubscriptionWordPayload) => void) {
  onSubscriptionWordCb = cb;
  return () => {
    if (onSubscriptionWordCb === cb) onSubscriptionWordCb = null;
  };
}

// P24-02 实时推送帧（新帖/新闲置/评论/点赞/赞赏/攒局/攒局私聊/通用通知/活动通知；P31 补跑腿订单）
// 后端帧只带展示与跳转定位字段，不含真实 uid；匿名来源 actorAvatarUrl 恒为空
export type RealtimePushType =
  | 'new_post'
  | 'new_trade'
  | 'comment'
  | 'like'
  | 'reward'
  | 'party'
  | 'party_chat'
  | 'notify'
  | 'activity_notify'
  | 'errand_order';

export interface RealtimePushPayload {
  type: RealtimePushType;
  notificationId: string;
  title: string;
  content: string;
  targetType: string;
  targetId: string;
  extraId: string;
  postId: string;
  commentId: string;
  partyId: string;
  messageId: string;
  activityId: string;
  activityTitle: string;
  kind: string;
  interactGroup: string;
  actorNickname: string;
  actorAvatarUrl: string;
  thumbUrl: string;
  senderAnonymous: boolean;
  // P31 跑腿订单专用帧字段（errand.service.pushOrder）
  orderId: string;
  orderNo: string;
  state: string;
  stateText: string;
  ts: number;
}

let onRealtimePushCb: ((p: RealtimePushPayload) => void) | null = null;

export function onRealtimePush(cb: (p: RealtimePushPayload) => void) {
  onRealtimePushCb = cb;
  return () => {
    if (onRealtimePushCb === cb) onRealtimePushCb = null;
  };
}

export function onMessage(cb: (m: WsMessage) => void) {
  onMessageCb = cb;
  return () => {
    if (onMessageCb === cb) onMessageCb = null;
  };
}
export function onRoomMessage(cb: (m: WsMessage) => void) {
  onRoomMessageCb = cb;
}
export function onWsEvent(cb: (m: WsMessage) => void) {
  onEventCb = cb;
}
export function isLoggedIn() {
  return loggedIn;
}
export function getImStatus() {
  return status;
}

export function connectIm(c: ImCredential): Promise<void> {
  cred = c;
  manualClose = false;
  clearReconnectTimer();
  closeActiveSocket(true);
  status = reconnectAttempts > 0 ? 'reconnecting' : 'connecting';
  loggedIn = false;
  emitEvent({ type: 'status', status });

  return new Promise((resolve, reject) => {
    let settled = false;
    socket = wx.connectSocket({ url: c.wsUrl });
    socket.onOpen(() => {
      sendImmediate({ type: 'login', loginUserId: c.loginUserId, loginToken: c.loginToken }, false);
      startHeartbeat();
    });
    socket.onMessage((data) => {
      let m: WsMessage;
      try {
        m = JSON.parse(data.data as string) as WsMessage;
      } catch {
        return;
      }
      if (m.type === 'login_ok' && !settled) {
        settled = true;
        resolve();
      }
      if (m.type === 'login_failed' && !settled) {
        settled = true;
        reject(new Error(String(m.reason ?? 'login_failed')));
      }
      handleMessage(m);
    });
    socket.onClose(() => {
      cleanupConnection();
      if (suppressCloseReconnect) {
        suppressCloseReconnect = false;
        return;
      }
      if (!manualClose) scheduleReconnect();
    });
    socket.onError((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
      if (!manualClose) scheduleReconnect();
    });
  });
}

function handleMessage(m: WsMessage) {
  switch (m.type) {
    case 'login_ok':
      loggedIn = true;
      status = 'connected';
      reconnectAttempts = 0;
      emitEvent(m);
      emitEvent({ type: 'status', status });
      flushPendingFrames();
      break;
    case 'login_failed':
      loggedIn = false;
      emitEvent(m);
      closeActiveSocket(false);
      scheduleReconnect();
      break;
    case 'msg':
    case 'msg-revoke':
    case 'unread-update':
    case 'read-update': // P0-27 已读回执：对方读到我的消息，聊天页据此显示「已读」
    case 'job-message':
    case 'job-interview-updated':
    case 'job-interview-cancelled':
      onMessageCb?.(m);
      break;
    case 'subscription_word': {
      // 订阅关键词命中：content 可能是对象（网关直发）或 JSON 字符串，统一解析后回调全局弹窗 handler
      const raw = m.content as unknown;
      let obj: Record<string, unknown> | null = null;
      if (raw && typeof raw === 'object') {
        obj = raw as Record<string, unknown>;
      } else if (typeof raw === 'string') {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') obj = parsed as Record<string, unknown>;
        } catch {
          /* 非法载荷忽略 */
        }
      }
      const snsId = obj && typeof obj.snsId === 'string' ? obj.snsId : '';
      const postId = obj && typeof obj.postId === 'string' ? obj.postId : snsId;
      const keyword = obj && typeof obj.keyword === 'string' ? obj.keyword : '';
      if (postId) onSubscriptionWordCb?.({ snsId: snsId || postId, postId, keyword });
      break;
    }
    case 'room-msg':
    case 'room-revoke':
      onRoomMessageCb?.(m);
      break;
    case 'new_post':
    case 'new_trade':
    case 'comment':
    case 'like':
    case 'reward':
    case 'party':
    case 'party_chat':
    case 'notify':
    case 'activity_notify':
    case 'errand_order':
      handleRealtimePush(m);
      break;
    case 'joined':
    case 'join_failed':
    case 'left':
    case 'room_event':
    case 'msg_sent':
    case 'msg_failed':
    case 'pong':
      emitEvent(m);
      break;
  }
}

// P24-02 实时推送帧归一化：容错缺省字段，统一交给 app.ts 全局提示
function handleRealtimePush(m: WsMessage) {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const type = str(m.type) as RealtimePushType;
  if (!type) return;
  const payload: RealtimePushPayload = {
    type,
    notificationId: str(m.notificationId) || str(m.id),
    title: str(m.title) || str(m.activityTitle) || str(m.stateText),
    content: str(m.content),
    targetType: str(m.targetType),
    targetId: str(m.targetId),
    extraId: str(m.extraId),
    postId: str(m.postId),
    commentId: str(m.commentId) || str(m.extraId),
    partyId: str(m.partyId),
    messageId: str(m.messageId) || str(m.extraId),
    activityId: str(m.activityId),
    activityTitle: str(m.activityTitle),
    kind: str(m.kind),
    interactGroup: str(m.interactGroup),
    actorNickname: str(m.actorNickname),
    actorAvatarUrl: str(m.actorAvatarUrl),
    thumbUrl: str(m.thumbUrl),
    senderAnonymous: m.senderAnonymous === true,
    orderId: str(m.orderId) || str(m.targetId),
    orderNo: str(m.orderNo),
    state: str(m.state),
    stateText: str(m.stateText),
    ts: typeof m.ts === 'number' ? m.ts : Date.now(),
  };
  onRealtimePushCb?.(payload);
}

function emitEvent(m: WsMessage) {
  onEventCb?.(m);
}

function enqueueOrSend(obj: PendingFrame) {
  if (loggedIn) {
    sendImmediate(obj);
    return;
  }
  pendingFrames.push(obj);
  if (pendingFrames.length > MAX_PENDING) pendingFrames = pendingFrames.slice(-MAX_PENDING);
}

function flushPendingFrames() {
  const frames = pendingFrames;
  pendingFrames = [];
  for (const frame of frames) sendImmediate(frame);
}

function sendImmediate(obj: PendingFrame, queueOnFail = true) {
  socket?.send({ data: JSON.stringify(obj), fail: () => {
    if (queueOnFail) queueFrame(obj);
  } });
}

function queueFrame(obj: PendingFrame) {
  pendingFrames.push(obj);
  if (pendingFrames.length > MAX_PENDING) pendingFrames = pendingFrames.slice(-MAX_PENDING);
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (loggedIn) sendImmediate({ type: 'ping' }, false);
  }, HEARTBEAT_MS);
}
function stopHeartbeat() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
}

function scheduleReconnect() {
  if (!cred || manualClose) return;
  clearReconnectTimer();
  status = 'reconnecting';
  loggedIn = false;
  stopHeartbeat();
  emitEvent({ type: 'status', status });
  reconnectAttempts += 1;
  const delay = Math.min(MAX_RECONNECT_MS, 1000 * 2 ** Math.min(5, reconnectAttempts - 1));
  reconnectTimer = setTimeout(() => {
    if (cred && !manualClose) connectIm(cred).catch(() => scheduleReconnect());
  }, delay);
}

function clearReconnectTimer() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
}

function cleanupConnection() {
  stopHeartbeat();
  loggedIn = false;
  socket = null;
}

function closeActiveSocket(suppressReconnect: boolean) {
  stopHeartbeat();
  loggedIn = false;
  const current = socket;
  socket = null;
  if (current) {
    suppressCloseReconnect = suppressReconnect;
    current.close({});
  }
}

export function closeIm() {
  manualClose = true;
  clearReconnectTimer();
  closeActiveSocket(true);
  cred = null;
  pendingFrames = [];
  status = 'closed';
  emitEvent({ type: 'status', status });
}

export async function sendIm(
  app: AppLike,
  peerId: string,
  content: string,
): Promise<MessageVo> {
  const msg = await request<MessageVo>(app, '/chat/messages', { peerId, content }, 'POST');
  enqueueOrSend({ type: 'msg', toId: peerId, content });
  return msg;
}

export function joinRoom(roomId: string) {
  enqueueOrSend({ type: 'join', roomId });
}
export function leaveRoom(roomId: string) {
  enqueueOrSend({ type: 'leave', roomId });
}
export function sendRoomMessage(roomId: string, content: string, msgType?: string) {
  enqueueOrSend({ type: 'room-msg', roomId, content, msgType });
}

export function sendWsMessage(toId: string, content: string, msgType?: string, duration?: number) {
  enqueueOrSend({ type: 'msg', toId, content, msgType, duration });
}

export function getImToken(app: AppLike): Promise<ImCredential> {
  return request(app, '/chat/token', undefined, 'POST');
}
export function listMessages(
  app: AppLike,
  peerId: string,
  cursor?: string,
): Promise<{ list: MessageVo[]; nextCursor: string | null; hasMore: boolean }> {
  const qs = `?peerId=${encodeURIComponent(peerId)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  return request(app, `/chat/messages${qs}`, undefined, 'GET');
}
export function listSessions(app: AppLike): Promise<SessionVo[]> {
  return request(app, '/chat/sessions', undefined, 'GET');
}

function request<T>(
  app: AppLike,
  url: string,
  data: unknown,
  method: 'GET' | 'POST',
): Promise<T> {
  const requestToken = app.globalData.token;
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${app.globalData.apiBase}${url}`,
      method,
      data: data as WechatMiniprogram.IAnyObject | undefined,
      header: {
        'Content-Type': 'application/json',
        Authorization: app.globalData.token ? `Bearer ${app.globalData.token}` : '',
      },
      success: (r) => {
        const b = r.data as { code: number; data?: T; message?: string };
        if (b.code === 0 && b.data !== undefined) {
          resolve(b.data as T);
        } else {
          wx.showToast({ title: b.message ?? '请求失败', icon: 'none' });
          handleResponseAuth(b, requestToken);
          reject(new Error(b.message ?? 'fail'));
        }
      },
      fail: () => {
        wx.showToast({ title: '网络异常', icon: 'none' });
        reject(new Error('network'));
      },
    });
  });
}
