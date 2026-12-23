// 登录失效统一处理：服务端鉴权失败（10001/10002）时清本地登录态；
// 仅用户主动退出（isManualLogout）时回角色选择页，否则自动静默以 user 重新登录并回广场
// 设计：所有"用 user access token"调用的入口都应接入（含 request.ts 统一封装、upload.ts、im.ts 内部 request、treehole.getAnonymousToken）
// 范围：10001 未登录/用户不存在 + 10002 登录已过期/token 无效
// 不在范围：10003 无权限（角色被撤销/越权，不算"用户失效"）、10005 账号封禁（重新登录也会被拒）
// 不在范围：anonRequest（树洞匿名 token，与 user 鉴权解耦，独立错误码段 3xxxx）

import type { AppInstance } from '../app';
import { clearAuth, isManualLogout } from '../utils/auth';

// 与 app.ts logout() 保持一致
const ROLE_SELECT_PATH = '/pages/role-select/index';

function isOnRoleSelect(): boolean {
  try {
    const pages = getCurrentPages();
    if (!pages || pages.length === 0) return false;
    const cur = pages[pages.length - 1];
    return !!cur?.route && cur.route.includes('role-select');
  } catch (e) {
    return false;
  }
}

// failedToken：发起该请求时使用的 token；传入时若当前已是新会话则忽略迟到的失效响应
export function handleAuthExpired(failedToken?: string) {
  let app: AppInstance | undefined;
  try {
    app = getApp<AppInstance>();
  } catch (e) {
    return;
  }
  if (!app) return;
  if (failedToken !== undefined && app.globalData.token && app.globalData.token !== failedToken) {
    return;
  }
  try {
    clearAuth(app as any);
  } catch (e) {
    // 容错：清 storage 失败也不阻断后续处理
  }
  if (isManualLogout()) {
    if (!isOnRoleSelect()) {
      wx.reLaunch({ url: ROLE_SELECT_PATH });
    }
    return;
  }
  // 非主动退出：不跳角色选择页，交给 app 自动静默以 user 重新登录（全程静默，并发去重由 app 管理）
  if (typeof app.ensureUserLogin === 'function') {
    void app.ensureUserLogin({ silent: true });
  }
}

export function isAuthExpiredCode(code: number): boolean {
  return code === 10001 || code === 10002;
}

// 便捷封装：传入响应体，若命中鉴权失效则触发清态 + 自动用户重登
export function handleResponseAuth(body: { code?: number } | null | undefined, failedToken?: string) {
  if (body && typeof body.code === 'number' && isAuthExpiredCode(body.code)) {
    handleAuthExpired(failedToken);
  }
}