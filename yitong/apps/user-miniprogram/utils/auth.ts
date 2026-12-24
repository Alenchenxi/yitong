// 登录态管理：角色选择登录 / 静默切换角色 / storage 持久化

export interface UserInfo {
  id: string;
  openid?: string; // P14 分享来源参数 shareFrom=openid（登录 / /auth/me 返回本人 openid）
  nickname: string;
  avatarUrl: string | null;
  introduction?: string | null; // P0-26 个人介绍/签名（/auth/me 返回；我的 tab 介绍行直读）
  roles: string[]; // 拥有的角色集合
  adminTypeName?: string | null; // 管理员类型名（平台管理员/圈子管理员等；无 ADMIN 角色或未绑定时为空）
  // P12 资料主页 / 主题 VIP 判定（vipLevel + isVip 与 stores/theme.ts 兼容）
  numberId?: number;
  school?: string | null;
  gender?: string | null;
  birthday?: string | null;
  signature?: string | null;
  vipLevel?: number;
  isVip?: boolean;
}

// 身份卡徽章按管理权限显示（用户端「我的」页与管理端「我的」panel 共用同一口径）：
// 拥有 ADMIN 角色显示具体管理员类型名（平台管理员/圈子管理员等），
// 没有管理权限才是「普通用户」；类型名缺失（未绑定 AdminUser 的历史脏数据）时回落「管理员」
export function profileRoleText(myRoles: string[], adminTypeName?: string | null): string {
  if (!myRoles.includes('ADMIN')) return '普通用户';
  return adminTypeName || '管理员';
}

interface LoginResp {
  accessToken: string;
  refreshToken: string;
  user: UserInfo;
  role: string; // 当前角色
}

const STORAGE_KEY = 'yitong_auth';
// 主动退出登录标记：仅 logout() 写入，是进入/停留角色选择页的唯一合法条件
const MANUAL_LOGOUT_KEY = 'yt_manual_logout';

export function isManualLogout(): boolean {
  try {
    return !!wx.getStorageSync(MANUAL_LOGOUT_KEY);
  } catch {
    return false;
  }
}

export function markManualLogout(): void {
  try {
    wx.setStorageSync(MANUAL_LOGOUT_KEY, '1');
  } catch {
    // 容错：storage 写入失败不阻断退出
  }
}

export function clearManualLogout(): void {
  try {
    wx.removeStorageSync(MANUAL_LOGOUT_KEY);
  } catch {
    // 容错：storage 清理失败不阻断登录
  }
}

interface AppLike {
  globalData: {
    token: string;
    refreshToken: string;
    user: UserInfo | null;
    currentRole: string;
    apiBase: string;
    anonToken: string;  // CR-001 树洞匿名 token（x-anon-token header）
    anonId: string;     // CR-001 当前 anonId
  };
}

// 从 storage 恢复登录态；返回是否有 token
export function restoreAuth(app: AppLike): boolean {
  const cached = wx.getStorageSync(STORAGE_KEY) as {
    token: string;
    refreshToken: string;
    user: UserInfo;
    currentRole: string;
  } | '';
  if (cached && cached.token) {
    app.globalData.token = cached.token;
    app.globalData.refreshToken = cached.refreshToken;
    app.globalData.user = cached.user;
    app.globalData.currentRole = cached.currentRole;
    // CR-001: 恢复匿名 token（如果持久化过）
    if ((cached as any).anonToken) app.globalData.anonToken = (cached as any).anonToken;
    if ((cached as any).anonId) app.globalData.anonId = (cached as any).anonId;
    return true;
  }
  return false;
}

function persist(app: AppLike, data: LoginResp) {
  // 任意角色登录/切换成功即视为重新建立会话，清除主动退出标记
  clearManualLogout();
  app.globalData.token = data.accessToken;
  app.globalData.refreshToken = data.refreshToken;
  app.globalData.user = data.user;
  app.globalData.currentRole = data.role;
  wx.setStorageSync(STORAGE_KEY, {
    token: data.accessToken,
    refreshToken: data.refreshToken,
    user: data.user,
    currentRole: data.role,
    anonToken: (wx.getStorageSync(STORAGE_KEY) as any)?.anonToken || '',
    anonId: (wx.getStorageSync(STORAGE_KEY) as any)?.anonId || '',
  });
}

// 角色选择登录：wx.login -> /auth/wx-login { code, role, referralCode? }
// referralCode 仅首次新用户注册生效（分享拉新落地）
export function loginWithRole(
  role: 'user' | 'merchant' | 'admin',
  app: AppLike,
  referralCode?: string,
  silent = false,
  isCancelled?: () => boolean,
): Promise<void> {
  return new Promise((resolve, reject) => {
    wx.login({
      success: async (lr) => {
        if (!lr.code) {
          if (!silent) wx.showToast({ title: '微信登录失败', icon: 'none' });
          reject(new Error('no code'));
          return;
        }
        try {
          const data = await post<LoginResp>(app, '/auth/wx-login', { code: lr.code, role, referralCode }, false, silent);
          // 在途期间已主动退出/会话代次变更：丢弃结果，不持久化（不清退出标记、不写 token）
          if (isCancelled?.()) {
            const error = new Error('login cancelled') as Error & { code: number };
            error.code = -1;
            reject(error);
            return;
          }
          persist(app, data);
          resolve();
        } catch (e) {
          reject(e);
        }
      },
      fail: (err) => reject(err),
    });
  });
}

// 静默切换角色：POST /auth/switch-role { role }（需当前 token）
export function switchRole(
  role: 'user' | 'merchant' | 'admin',
  app: AppLike,
): Promise<void> {
  return post<LoginResp>(app, '/auth/switch-role', { role }, true).then((data) => {
    persist(app, data);
  });
}

export function clearAuth(app: AppLike) {
  app.globalData.token = '';
  app.globalData.refreshToken = '';
  app.globalData.user = null;
  app.globalData.currentRole = '';
  app.globalData.anonToken = '';
  app.globalData.anonId = '';
  wx.removeStorageSync(STORAGE_KEY);
}

// 账号资料更新后同步登录缓存（globalData.user + storage.user），
// 让「我的」页 / 各端 profile panel 等直接读缓存的展示点立即生效
export function updateCachedUser(
  app: AppLike,
  patch: Partial<Pick<UserInfo, 'nickname' | 'avatarUrl' | 'introduction' | 'school' | 'signature'>>,
): void {
  if (!app.globalData.user) return;
  app.globalData.user = { ...app.globalData.user, ...patch };
  const cached = wx.getStorageSync(STORAGE_KEY) || {};
  (cached as any).user = app.globalData.user;
  wx.setStorageSync(STORAGE_KEY, cached);
}

// CR-001: 持久化 anonToken（token 签发后调用，保持 storage 同步）
export function persistAnonToken(app: AppLike, anonToken: string, anonId: string) {
  app.globalData.anonToken = anonToken;
  app.globalData.anonId = anonId;
  const cached = wx.getStorageSync(STORAGE_KEY) || {};
  (cached as any).anonToken = anonToken;
  (cached as any).anonId = anonId;
  wx.setStorageSync(STORAGE_KEY, cached);
}

// 相对时间：今天 HH:mm，昨天，更早 YYYY-MM-DD
export function formatTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const yest = new Date(now.getTime() - 86400000);
  const isYest =
    d.getFullYear() === yest.getFullYear() &&
    d.getMonth() === yest.getMonth() &&
    d.getDate() === yest.getDate();
  const pad = (n: number) => n.toString().padStart(2, '0');
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (isYest) return `昨天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 内部 POST：返回 data；auth=true 带 Bearer
function post<T>(app: AppLike, url: string, body: unknown, auth: boolean, silent = false): Promise<T> {
  return new Promise((resolve, reject) => {
    const header: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth && app.globalData.token) header.Authorization = `Bearer ${app.globalData.token}`;
    wx.request({
      url: `${app.globalData.apiBase}${url}`,
      method: 'POST',
      data: body as WechatMiniprogram.IAnyObject,
      header,
      success: (r) => {
        const b = r.data as { code: number; data?: T; message?: string };
        if (b.code === 0 && b.data !== undefined) {
          resolve(b.data as T);
        } else {
          if (!silent) wx.showToast({ title: b.message ?? '请求失败', icon: 'none' });
          const error = new Error(b.message ?? 'failed') as Error & { code: number };
          error.code = b.code;
          reject(error);
        }
      },
      fail: () => {
        if (!silent) wx.showToast({ title: '网络异常', icon: 'none' });
        reject(new Error('network'));
      },
    });
  });
}
