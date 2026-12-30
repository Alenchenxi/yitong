import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

// 启动/登录会话永不落角色选择页 smoke：静态断言 + 行为模拟（token 过期 / 缓存商家角色 / 首次无 token / 主动 logout 后重启）
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const ROLE_SELECT = '/pages/role-select/index';
const SQUARE = '/pages/square/index';

// ---------- 静态断言 ----------
const appConfig = JSON.parse(read('app.json'));
assert.equal(appConfig.pages[0], 'pages/square/index', '入口页必须是广场而非角色选择页');
assert.ok(appConfig.pages.includes('pages/role-select/index'), '角色选择页仍需注册（主动退出使用）');

const appSource = read('app.ts');
assert.match(appSource, /logout\(\)\s*\{[\s\S]*?markManualLogout\(\)/, 'logout 必须写入主动退出标记');
assert.match(appSource, /requireAuth\(\): boolean \{[\s\S]*?isManualLogout\(\)[\s\S]*?ensureUserLogin\(\)/, 'requireAuth 无 token 时非主动退出走自动登录');
assert.match(appSource, /ensureUserLogin\(options\?: \{ silent\?: boolean \}\): Promise<boolean>/, 'app 需暴露 ensureUserLogin');
assert.match(appSource, /loginWithRole\('user', referralCode, silent \|\| attempt > 0, cancelled\)/, '自动登录静默模式需覆盖首次尝试');
assert.match(appSource, /backoff = \[500, 1500, 3000, 5000\]/, '自动登录失败退避序列');

const authErrorSource = read('services/auth-error.ts');
assert.match(authErrorSource, /isManualLogout\(\)/, 'auth-error 需区分主动退出');
assert.match(authErrorSource, /ensureUserLogin\(\{ silent: true \}\)/, 'auth-error 非主动退出需触发静默自动用户登录');
assert.doesNotMatch(authErrorSource, /reloginScheduled/, 'auth-error 不得保留永久一次性锁');

const roleSelectSource = read('pages/role-select/index.ts');
assert.match(roleSelectSource, /if \(!isManualLogout\(\)\)/, 'role-select 必须有主动退出守卫');
assert.match(roleSelectSource, /clearManualLogout\(\)/, 'role-select 登录成功需清退出标记');

const referralSource = read('pages/referral/index.ts');
assert.doesNotMatch(referralSource, /role-select/, '邀请分享不得指向角色选择页');

// ---------- 行为模拟 ----------
const compiled = (path) => ts.transpileModule(read(path), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const MODULES = {
  'app': compiled('app.ts'),
  'utils/auth': compiled('utils/auth.ts'),
  'services/auth-error': compiled('services/auth-error.ts'),
  'services/request': compiled('services/request.ts'),
  'stores/theme': compiled('stores/theme.ts'),
  'stores/festival-theme': compiled('stores/festival-theme.ts'),
  'pages/role-select/index': compiled('pages/role-select/index.ts'),
};

const STUBS = {
  'services/treehole': { getAnonymousToken: async () => {} },
  'services/im': { onSubscriptionWord: () => () => {}, onRealtimePush: () => () => {} },
  'services/app-config': {
    readAnonymousContentVisibilityCache: () => false,
    persistAnonymousContentVisibility: () => {},
    fetchAnonymousContentVisibility: async () => false,
    readJobModuleVisibilityCache: () => false,
    persistJobModuleVisibility: () => {},
    fetchJobModuleVisibility: async () => false,
    readSocialModuleVisibilityCache: () => false,
    persistSocialModuleVisibility: () => {},
    fetchSocialModuleVisibility: async () => false,
    fetchMpReleaseNotes: async () => [],
    persistMpReleaseNotes: () => {},
    fetchFestivalThemeConfig: async () => ({ festivalThemeEnabled: true, forcedFestivalKey: '' }),
    persistFestivalThemeConfig: () => {},
    readFestivalThemeConfigCache: () => ({ festivalThemeEnabled: true, forcedFestivalKey: '' }),
  },
  'services/admin': { getAdminAccess: async () => null },
  'utils/update': { refreshUpdateModalLogs: () => {}, setupUpdateManager: () => {} },
  'utils/single-page': { isSinglePageMode: () => false },
  'utils/anonymous-content': {
    bindAnonymousContentVisibility: (owner, listener) => { listener(false); },
    unbindAnonymousContentVisibility: () => {},
  },
  'utils/job-module': {
    bindJobModuleVisibility: (owner, listener) => { listener(false); },
    unbindJobModuleVisibility: () => {},
  },
};

function resolveId(fromId, rel) {
  const dir = posix.dirname(fromId);
  return posix.normalize(posix.join(dir, rel));
}

function createRuntime({ initialStorage = {}, launchQuery = {}, requestHandler, loginHandler, holdLoginRequest = false } = {}) {
  const storage = new Map(Object.entries(initialStorage));
  const state = {
    app: null,
    page: null,
    pages: [],
    reLaunch: [],
    toasts: [],
    requests: [],
    loginCount: 0,
    heldLoginRequest: null,
  };
  const wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
    getStorageSync: (key) => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key, value) => { storage.set(key, value); },
    removeStorageSync: (key) => { storage.delete(key); },
    reLaunch: (opts) => { state.reLaunch.push(opts.url); opts.complete?.(); },
    showToast: (opts) => { state.toasts.push(opts.title); },
    getLaunchOptionsSync: () => ({ query: launchQuery }),
    login: (opts) => {
      state.loginCount += 1;
      if (loginHandler) loginHandler(opts, state);
      else opts.success({ code: 'mock-code' });
    },
    request: (opts) => {
      state.requests.push({ url: opts.url, method: opts.method, data: opts.data, header: opts.header });
      if (holdLoginRequest && opts.url.endsWith('/auth/wx-login')) {
        state.heldLoginRequest = opts;
        return;
      }
      const result = requestHandler ? requestHandler(opts, state) : { code: 0, data: {} };
      opts.success({ data: result });
    },
  };

  const cache = {};
  const load = (id) => {
    if (id in cache) return cache[id];
    if (id in STUBS) {
      cache[id] = STUBS[id];
      return cache[id];
    }
    const source = MODULES[id];
    assert.ok(source, `unexpected module: ${id}`);
    const mod = { exports: {} };
    const ctx = {
      console, Promise, setTimeout, clearTimeout, JSON, Date, Math, Object, Array, Error, RegExp,
      wx,
      getApp: () => state.app,
      getCurrentPages: () => state.pages,
      App: (cfg) => { state.app = cfg; },
      Page: (cfg) => { state.page = cfg; },
      module: mod,
      exports: mod.exports,
      require: (rel) => load(resolveId(id, rel)),
    };
    vm.runInNewContext(source, ctx, { filename: id });
    cache[id] = mod.exports;
    return cache[id];
  };

  return { state, storage, wx, load };
}

const flush = async (times = 6) => {
  for (let i = 0; i < times; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
  }
};

const AUTH_OK = (token, role = 'USER') => ({
  code: 0,
  data: {
    accessToken: token,
    refreshToken: `${token}-refresh`,
    user: { id: 'u1', nickname: '测试', avatarUrl: null, roles: [role] },
    role,
  },
});

const noRoleSelect = (state, label) => {
  assert.ok(
    !state.reLaunch.includes(ROLE_SELECT),
    `${label}: 不得跳转角色选择页（实际 ${JSON.stringify(state.reLaunch)}）`,
  );
};

// 场景 1：首次无 token → 自动以 user 登录并进广场（启动参数邀请码自动登录后即清空）
{
  const rt = createRuntime({
    launchQuery: { referralCode: 'REF123' },
    requestHandler: (opts) => {
      if (opts.url.endsWith('/auth/wx-login')) return AUTH_OK('first-token');
      return { code: 0, data: {} };
    },
  });
  rt.load('app');
  rt.state.app.onLaunch();
  await flush();
  assert.equal(rt.state.loginCount, 1, '首次无 token 应自动发起微信登录');
  const loginReq = rt.state.requests.find((r) => r.url.endsWith('/auth/wx-login'));
  assert.ok(loginReq, '必须调用 /auth/wx-login');
  assert.equal(loginReq.data.role, 'user', '自动登录角色必须是 user');
  assert.equal(loginReq.data.referralCode, 'REF123', '首次自动登录应携带启动参数邀请码');
  assert.equal(rt.state.app.globalData.pendingReferralCode, '', '登录完成后邀请码必须清空');
  assert.equal(rt.state.app.globalData.token, 'first-token');
  assert.equal(rt.state.app.globalData.loginReady, true);
  noRoleSelect(rt.state, '首次无 token');
  assert.equal(rt.state.reLaunch.at(-1), SQUARE, '登录成功后进广场');
  assert.equal(rt.storage.get('yt_manual_logout'), undefined);
}

// 场景 2：token 过期（接口返回 10002 → 清态 + 自动重登回广场，不跳角色选择页）
{
  const rt = createRuntime({
    initialStorage: {
      yitong_auth: {
        token: 'expired-token',
        refreshToken: 'expired-refresh',
        user: { id: 'u1', nickname: '测试', avatarUrl: null, roles: ['USER'] },
        currentRole: 'USER',
      },
    },
    requestHandler: (opts) => {
      if (opts.url.endsWith('/auth/wx-login')) return AUTH_OK('fresh-token');
      if (opts.url.endsWith('/user/me')) return { code: 10002, message: '登录已过期' };
      return { code: 0, data: {} };
    },
  });
  rt.load('app');
  rt.state.app.onLaunch();
  await flush();
  assert.equal(rt.state.app.globalData.token, 'expired-token');
  noRoleSelect(rt.state, 'token 未过期启动');
  rt.state.reLaunch.length = 0;

  const request = rt.load('services/request').request;
  await assert.rejects(request({ url: '/user/me' }));
  await flush();
  assert.equal(rt.state.app.globalData.token, 'fresh-token', '10002 后应自动静默重登并写入新 token');
  noRoleSelect(rt.state, 'token 过期');
  assert.equal(rt.state.reLaunch.at(-1), SQUARE, '重登成功后回广场');

  // 迟到的旧 token 失效响应不得清掉新会话
  const authError = rt.load('services/auth-error');
  authError.handleResponseAuth({ code: 10002 }, 'expired-token');
  await flush();
  assert.equal(rt.state.app.globalData.token, 'fresh-token', '旧 token 迟到失效响应应被忽略');
}

// 场景 3：缓存角色为商家/管理 → 启动切回 user 并进广场
{
  const rt = createRuntime({
    initialStorage: {
      yitong_auth: {
        token: 'merchant-token',
        refreshToken: 'merchant-refresh',
        user: { id: 'u1', nickname: '商家', avatarUrl: null, roles: ['USER', 'MERCHANT'] },
        currentRole: 'MERCHANT',
      },
    },
    launchQuery: { referralCode: 'OLDREF' },
    requestHandler: (opts) => {
      if (opts.url.endsWith('/auth/switch-role')) return AUTH_OK('user-token', 'USER');
      return { code: 0, data: {} };
    },
  });
  rt.load('app');
  rt.state.app.onLaunch();
  await flush();
  assert.equal(rt.state.app.globalData.pendingReferralCode, '', '已登录恢复态不得保留启动参数邀请码');
  const switchReq = rt.state.requests.find((r) => r.url.endsWith('/auth/switch-role'));
  assert.ok(switchReq, '缓存角色非 user 时需尽力切换回 user');
  assert.equal(switchReq.data.role, 'user');
  assert.equal(rt.state.app.globalData.currentRole, 'USER');
  noRoleSelect(rt.state, '缓存商家角色');
  assert.equal(rt.state.reLaunch.at(-1), SQUARE, '切回 user 后进广场');

  // 切换失败不阻断：仍进广场，不落角色选择页
  const rtFail = createRuntime({
    initialStorage: {
      yitong_auth: {
        token: 'admin-token',
        refreshToken: 'admin-refresh',
        user: { id: 'u1', nickname: '管理员', avatarUrl: null, roles: ['USER', 'ADMIN'] },
        currentRole: 'ADMIN',
      },
    },
    requestHandler: (opts) => {
      if (opts.url.endsWith('/auth/switch-role')) return { code: 500, message: '切换失败' };
      return { code: 0, data: {} };
    },
  });
  rtFail.load('app');
  rtFail.state.app.onLaunch();
  await flush();
  noRoleSelect(rtFail.state, '缓存管理角色切换失败');
  assert.equal(rtFail.state.reLaunch.at(-1), SQUARE, '切换失败仍进广场');
}

// 场景 4：主动 logout → 角色选择页；重启后仍停留在角色选择页且不自动登录
{
  const rt = createRuntime({
    initialStorage: {
      yitong_auth: {
        token: 'user-token',
        refreshToken: 'user-refresh',
        user: { id: 'u1', nickname: '测试', avatarUrl: null, roles: ['USER'] },
        currentRole: 'USER',
      },
    },
    requestHandler: (opts) => {
      if (opts.url.endsWith('/auth/wx-login')) return AUTH_OK('should-not-login');
      return { code: 0, data: {} };
    },
  });
  rt.load('app');
  rt.state.app.onLaunch();
  await flush();
  rt.state.reLaunch.length = 0;
  rt.state.app.logout();
  assert.ok(rt.storage.get('yt_manual_logout'), 'logout 必须写入主动退出标记');
  assert.equal(rt.state.reLaunch.at(-1), ROLE_SELECT, '主动退出跳角色选择页');

  // 重启：沿用 storage，无 token + 退出标记
  const restarted = createRuntime({
    initialStorage: Object.fromEntries(rt.storage.entries()),
    requestHandler: () => ({ code: 0, data: {} }),
  });
  restarted.load('app');
  restarted.state.app.onLaunch();
  await flush();
  assert.equal(restarted.state.reLaunch.at(-1), ROLE_SELECT, '主动退出后重启停留在角色选择页');
  assert.equal(restarted.state.loginCount, 0, '主动退出后不得自动登录');
  assert.equal(restarted.state.app.requireAuth(), false);
  assert.equal(restarted.state.loginCount, 0, 'requireAuth 也不得在主动退出态触发自动登录');
  assert.equal(restarted.state.reLaunch.at(-1), ROLE_SELECT);

  // 角色选择页守卫：无标记误入 → 回广场；有标记 → 停留
  const withMarker = createRuntime({
    initialStorage: { yt_manual_logout: '1' },
  });
  withMarker.load('app');
  withMarker.state.app.globalData.anonymousContentEnabled = false;
  withMarker.load('pages/role-select/index');
  const pageConfig = withMarker.state.page;
  const makePage = () => ({
    ...pageConfig,
    data: { ...pageConfig.data },
    setData(patch) { Object.assign(this.data, patch); },
  });
  withMarker.state.reLaunch.length = 0;
  const stayingPage = makePage();
  await stayingPage.onLoad({});
  assert.equal(withMarker.state.reLaunch.length, 0, '主动退出标记存在时角色选择页应停留');

  const misrouted = createRuntime({ requestHandler: () => ({ code: 0, data: {} }) });
  misrouted.load('pages/role-select/index');
  const misPageConfig = misrouted.state.page;
  misrouted.state.app = {
    globalData: {},
    getAnonymousContentVisibility: async () => false,
    getJobModuleVisibility: async () => false,
    loginWithRole: async () => {},
    routeToRoleHome: () => {},
    subscribeThemeState: (listener) => {
      listener({
        theme: 'light',
        onDark: false,
        themeColorName: 'yellow',
        themeColor: '#F9C801',
        rootBackgroundColor: '#F6F7FB',
      });
      return () => {};
    },
  };
  const misPage = {
    ...misPageConfig,
    data: { ...misPageConfig.data },
    setData(patch) { Object.assign(this.data, patch); },
  };
  await misPage.onLoad({});
  misPage.onShow();
  assert.equal(misrouted.state.reLaunch.at(-1), SQUARE, '无退出标记误入角色选择页必须回广场');
  assert.equal(
    misrouted.state.reLaunch.filter((url) => url === SQUARE).length,
    1,
    'onLoad+onShow 同时触发守卫时只允许一次 reLaunch 广场',
  );

  // onShow 先于 onLoad 触发时同样只跳一次
  const misroutedShowFirst = createRuntime({ requestHandler: () => ({ code: 0, data: {} }) });
  misroutedShowFirst.load('pages/role-select/index');
  misroutedShowFirst.state.app = misrouted.state.app;
  const showFirstConfig = misroutedShowFirst.state.page;
  const showFirstPage = {
    ...showFirstConfig,
    data: { ...showFirstConfig.data },
    setData(patch) { Object.assign(this.data, patch); },
  };
  showFirstPage.onShow();
  await showFirstPage.onLoad({});
  assert.equal(
    misroutedShowFirst.state.reLaunch.filter((url) => url === SQUARE).length,
    1,
    'onShow 先触发守卫时 onLoad 不得重复 reLaunch',
  );
}

// 场景 5：自动登录在途时用户主动 logout → 迟到登录响应必须丢弃，停留角色选择页
{
  const rt = createRuntime({ holdLoginRequest: true });
  rt.load('app');
  rt.state.app.onLaunch();
  await flush();
  assert.equal(rt.state.loginCount, 1, '自动登录应已发起');
  assert.ok(rt.state.heldLoginRequest, '登录请求应处于在途状态');

  rt.state.app.logout();
  assert.ok(rt.storage.get('yt_manual_logout'), 'logout 写入退出标记');
  assert.equal(rt.state.reLaunch.at(-1), ROLE_SELECT, 'logout 跳角色选择页');

  // 迟到的登录成功响应到达
  rt.state.heldLoginRequest.success({ data: AUTH_OK('late-token') });
  await flush();
  assert.equal(rt.state.app.globalData.token, '', '迟到登录 token 不得写入 globalData');
  assert.equal(rt.state.app.globalData.loginReady, false, '迟到登录不得置 loginReady');
  assert.ok(rt.storage.get('yt_manual_logout'), '主动退出标记必须保留');
  assert.equal(rt.storage.get('yitong_auth'), undefined, '迟到登录不得持久化 auth');
  assert.ok(
    !rt.state.reLaunch.includes(SQUARE),
    `迟到登录不得把用户带回广场（实际 ${JSON.stringify(rt.state.reLaunch)}）`,
  );
  assert.equal(rt.state.reLaunch.at(-1), ROLE_SELECT, '最终停留在角色选择页');
  assert.equal(rt.state.loginCount, 1, '主动退出后不得继续重试自动登录');
}

console.log('auto user entry smoke: ok');