import type { AppInstance } from '../app';
import { isSinglePageMode } from './single-page';

// 用户端交友模块开关守卫：与 utils/anonymous-content.ts 同构，
// 变量与防重入标志完全独立，不共享匿名内容守卫的状态。
const visibilityUnsubscribers = new WeakMap<object, () => void>();
let socialModuleExitPending = false;

export function bindSocialModuleVisibility(
  owner: object,
  listener: (enabled: boolean) => void,
): void {
  visibilityUnsubscribers.get(owner)?.();
  const unsubscribe = getApp<AppInstance>().subscribeSocialModuleVisibility(listener);
  visibilityUnsubscribers.set(owner, unsubscribe);
}

export function unbindSocialModuleVisibility(owner: object): void {
  visibilityUnsubscribers.get(owner)?.();
  visibilityUnsubscribers.delete(owner);
}

function exitSocialModulePage(): void {
  if (socialModuleExitPending) return;
  socialModuleExitPending = true;
  wx.switchTab({
    url: '/pages/square/index',
    complete: () => {
      socialModuleExitPending = false;
    },
  });
}

// 页面级守卫：交友模块关闭时退出当前交友页（单页模式跳过，避免平台禁用跳转报错）。
export function bindSocialModulePageGuard(owner: object): void {
  bindSocialModuleVisibility(owner, (enabled) => {
    if (isSinglePageMode()) return;
    if (!enabled) exitSocialModulePage();
  });
}

// 页面主动检查：先 requireAuth；交友模块关闭时退出并返回 false。
export async function requireSocialModuleVisibility(): Promise<boolean> {
  if (isSinglePageMode()) return true;
  const app = getApp<AppInstance>();
  if (!app.requireAuth()) return false;
  if (await app.getSocialModuleVisibility()) return true;
  exitSocialModulePage();
  return false;
}
