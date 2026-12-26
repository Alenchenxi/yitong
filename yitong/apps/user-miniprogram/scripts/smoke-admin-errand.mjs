import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// P22-04 管理端跑腿 panel 静态契约 smoke：
// 权限可见性(errand.manage) / 后端接口与审计 / services 封装 / 订单详情弹层(root-portal+lockscroll+主题) / WXML 约束
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const serverRoot = resolve(root, '../server');
const readServer = (path) => readFileSync(resolve(serverRoot, path), 'utf8');

function assertBalancedWxml(name, src) {
  const noComments = src.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(noComments)) !== null) {
    const [, closing, tag, , selfClose] = m;
    if (selfClose === '/') continue;
    if (closing === '/') {
      const top = stack.pop();
      assert.equal(top, tag, `${name} WXML 标签不平衡：期望 </${top}> 实际 </${tag}>`);
    } else {
      stack.push(tag);
    }
  }
  assert.deepEqual(stack, [], `${name} WXML 标签未闭合：${stack.join(',')}`);
}

function assertWxmlClean(name, src) {
  assert.ok(
    !/\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(src)
      && !src.includes('|| []')
      && !src.includes('|| {}'),
    `${name} WXML 不得包含方法调用/数组对象字面量`,
  );
  assert.doesNotMatch(src, /\{\{\s*\[/, `${name} WXML 不得包含数组字面量`);
  assert.doesNotMatch(src, /\{\{\s*\{/, `${name} WXML 不得包含对象字面量`);
}

// 1. 后端契约（只读校验，后端已就绪）
const controller = readServer('src/modules/errand/errand-admin.controller.ts');
assert.match(controller, /@Controller\('admin\/errand'\)/);
assert.match(controller, /RequireAdminPermission\(ADMIN_PERMISSIONS\.ERRAND_MANAGE\)/);
for (const route of [
  "@Get('orders')",
  "@Get('orders/:id')",
  "@Post('orders/:id/takedown')",
  "@Post('orders/:id/close-review')",
  "@Get('runners')",
  "@Post('runners/:id/review')",
  "@Get('pricing')",
  "@Put('pricing')",
]) {
  assert.ok(controller.includes(route), `errand-admin 控制器缺少路由：${route}`);
}
const adminService = readServer('src/modules/errand/errand-admin.service.ts');
for (const action of [
  'errand.order.takedown',
  'errand.order.close_review',
  'errand.runner.review',
  'errand.pricing.update',
]) {
  assert.ok(adminService.includes(`'${action}'`), `errand-admin 缺少审计动作：${action}`);
}
assert.match(readServer('src/modules/admin/admin-permissions.ts'), /ERRAND_MANAGE:\s*'errand\.manage'/);
// B3：订单类型筛选（后端 DTO 白名单 + 服务 where.type + 前端 type 参数）
const errandDto = readServer('src/modules/errand/errand.dto.ts');
assert.match(
  errandDto,
  /class ListAdminErrandOrdersDto[\s\S]*?@IsIn\(\['ERRAND', 'HELP'\]\)[\s\S]*?type\?: 'ERRAND' \| 'HELP'/,
  'ListAdminErrandOrdersDto 需支持 type 白名单筛选',
);
assert.match(
  adminService,
  /if \(query\.type\) where\.type = query\.type === 'HELP' \? ErrandType\.HELP : ErrandType\.ERRAND/,
  'errand-admin listOrders 需按 type 过滤',
);

// 2. services/admin.ts 封装与类型
const adminServiceTs = read('services/admin.ts');
for (const fn of [
  'listErrandOrdersAdmin',
  'getErrandOrderAdmin',
  'takedownErrandOrderAdmin',
  'reviewErrandCloseAdmin',
  'listErrandRunnersAdmin',
  'reviewErrandRunnerAdmin',
  'getErrandPricingAdmin',
  'updateErrandPricingAdmin',
]) {
  assert.match(adminServiceTs, new RegExp(`export function ${fn}\\(`), `services/admin.ts 缺少函数：${fn}`);
}
for (const token of [
  'export interface AdminErrandOrderVo',
  'export interface AdminErrandRunnerVo',
  'export interface AdminErrandPricingRules',
  'export interface AdminErrandOrderActionResult',
  'refundStatus',
  'refundDetailStatus',
  '/admin/errand/orders',
  '/takedown',
  '/close-review',
  '/admin/errand/runners',
  '/review',
  '/admin/errand/pricing',
  "method: 'PUT'",
]) {
  assert.ok(adminServiceTs.includes(token), `services/admin.ts 缺少跑腿管理契约：${token}`);
}
assert.ok(!/朵朵/.test(adminServiceTs), 'services/admin.ts 不得出现「朵朵」品牌');

// 3. 管理 shell tab 注册与权限可见性（平台管理员默认 + errand.manage 可见）
const adminPageTs = read('pages/admin/index.ts');
const tabsBlock = adminPageTs.slice(adminPageTs.indexOf('const ADMIN_TABS'), adminPageTs.indexOf('type AdminTab'));
const errandTab = tabsBlock.match(/\{ key: 'errand'[^}]*\}/);
assert.ok(errandTab, 'ADMIN_TABS 必须注册 key=errand tab');
assert.match(errandTab[0], /label: '跑腿'/, '跑腿 tab 文案必须为「跑腿」');
for (const m of errandTab[0].matchAll(/'(\/assets\/tabbar\/[^']+)'/g)) {
  assert.ok(existsSync(resolve(root, m[1].slice(1))), `跑腿 tab 图标不存在：${m[1]}`);
}
assert.match(adminPageTs, /const TAB_KEYS = \[[^\]]*'errand'/, 'TAB_KEYS 必须包含 errand');
const visibleBlock = adminPageTs.slice(
  adminPageTs.indexOf('function visibleTabs'),
  adminPageTs.indexOf('interface PanelParams'),
);
assert.match(
  visibleBlock,
  /tab\.key === 'errand'\)\s*return can\(access, 'errand\.manage'\)/,
  '跑腿 tab 可见性必须校验 errand.manage（平台管理员经 can + isPlatform 默认可见）',
);
assert.match(adminPageTs, /errand:\s*\{\}/, 'tabParams 必须为 errand 提供默认空对象');

const adminPageJson = JSON.parse(read('pages/admin/index.json'));
assert.equal(
  adminPageJson.usingComponents['errand-panel'],
  '/components/admin-panels/errand/index',
  'pages/admin/index.json 必须注册 errand-panel',
);
const adminPageWxml = read('pages/admin/index.wxml');
assert.match(adminPageWxml, /<errand-panel/, 'admin shell 必须渲染 errand-panel');
assert.match(adminPageWxml, /id="panel-errand"/, 'errand-panel 必须带 id=panel-errand');
assert.match(adminPageWxml, /params="\{\{tabParams\.errand\}\}"/, 'errand-panel 必须注入 tabParams.errand');
assert.match(
  adminPageWxml,
  /<errand-panel[\s\S]*?bind:lockscroll="onPanelLockScroll"/,
  'errand-panel 必须绑定 lockscroll 锁外层滚动',
);
assertBalancedWxml('pages/admin/index.wxml', adminPageWxml);
assertWxmlClean('pages/admin/index.wxml', adminPageWxml);

// 4. 跑腿 panel 四件套与主题/锁滚动接入
const base = 'components/admin-panels/errand/index';
for (const ext of ['json', 'ts', 'wxml', 'wxss']) {
  assert.ok(existsSync(resolve(root, `${base}.${ext}`)), `缺少 ${base}.${ext}`);
}
assert.equal(JSON.parse(read(`${base}.json`)).component, true, 'errand panel 必须是自定义组件');
const panelTs = read(`${base}.ts`);
const panelWxml = read(`${base}.wxml`);
const panelWxss = read(`${base}.wxss`);

assert.match(panelTs, /themePageInitData\(\)/, 'panel 必须 themePageInitData()');
assert.match(panelTs, /new WeakMap<object, \(\) => void>\(\)/, 'panel 必须按 WeakMap 订阅主题');
assert.match(panelTs, /bindThemePage\(this\)/, 'panel 必须 bindThemePage(this)');
assert.match(panelTs, /attached\(\)[\s\S]*?themeUnsubscribers\.set/, 'attached 必须订阅主题');
assert.match(panelTs, /detached\(\)[\s\S]*?themeUnsubscribers\.delete/, 'detached 必须退订主题');
assert.match(
  panelTs,
  /this\.triggerEvent\('lockscroll', \{ locked: true \}\)/,
  '打开订单详情弹层必须 lockscroll=true',
);
assert.match(panelTs, /detached\(\)[\s\S]*?this\.triggerEvent\('lockscroll', \{ locked: false \}\)/, 'detached 必须解锁滚动');
assert.match(panelTs, /permissions\.includes\('errand\.manage'\)/, 'panel 必须校验 errand.manage 权限');
// B3：管理端订单类型筛选 UI + 分页重置
assert.match(panelTs, /ORDER_TYPE_OPTIONS[\s\S]*?label: '全部类型'[\s\S]*?label: '跑腿'[\s\S]*?label: '代办'/, 'panel 需提供类型筛选选项（全部类型/跑腿/代办）');
assert.match(panelTs, /switchOrderType\(e:[\s\S]*?setData\(\{ orderType: type \}\)[\s\S]*?loadOrders\(true\)/, '切换订单类型需重置分页重新加载');
assert.match(panelTs, /listErrandOrdersAdmin\(\{[\s\S]*?type: this\.data\.orderType \|\| undefined/, 'loadOrders 需透传 type');
assert.match(panelWxml, /wx:for="\{\{orderTypeOptions\}\}"[\s\S]*?bindtap="switchOrderType"/, 'panel WXML 需渲染类型筛选');
assert.match(read('services/admin.ts'), /if \(query\.type\) params\.push\(`type=\$\{encodeURIComponent\(query\.type\)\}`\)/, 'services/admin.ts 需透传 type 查询参数');
for (const fn of [
  'listErrandOrdersAdmin',
  'getErrandOrderAdmin',
  'takedownErrandOrderAdmin',
  'reviewErrandCloseAdmin',
  'listErrandRunnersAdmin',
  'reviewErrandRunnerAdmin',
  'getErrandPricingAdmin',
  'updateErrandPricingAdmin',
]) {
  assert.match(panelTs, new RegExp(`${fn}\\(`), `errand panel 未对接接口：${fn}`);
}
assert.match(panelTs, /editable: true[\s\S]*?placeholderText: '下架原因/, '平台下架必须输入原因');
assert.match(panelTs, /请填写下架原因/, '平台下架原因必填校验缺失');
assert.match(panelTs, /noop\(\) \{\}/, 'panel 需提供 noop 阻止触摸穿透');
assert.match(panelTs, /关单通过|approveCloseTap\(\)/, '缺少关单通过入口');
assert.match(panelTs, /rejectCloseTap\(\)/, '缺少关单驳回入口');
assert.match(panelTs, /validatePricingFields/, '计价配置必须做保存前校验');
assert.match(panelTs, /DEFAULT_ERRAND_PRICING/, '计价配置必须支持恢复默认');
assert.match(panelTs, /恢复默认计价/, '恢复默认需有确认弹窗');
for (const label of ['基础服务费', '免费配送距离', '平台费率', '特殊时段费', '免费重量']) {
  assert.ok(panelTs.includes(label), `计价配置缺少字段：${label}`);
}
for (const copy of ['已下架并退款', '退款处理中', '已通过并退款']) {
  assert.ok(panelTs.includes(copy), `下架/关单审核缺少结果提示：${copy}`);
}
assert.ok(!/朵朵/.test(panelTs), 'errand panel 不得出现「朵朵」品牌');

// 5. WXML 约束 + root-portal 弹层主题类
assertBalancedWxml(base, panelWxml);
assertWxmlClean(base, panelWxml);
assert.match(panelWxml, /<view class="adm-page">/, 'errand panel 根节点必须是 adm-page');
assert.match(panelWxml, /<root-portal wx:if="\{\{orderDetailView\}\}">/, '订单详情必须走 root-portal 弹层');
assert.match(
  panelWxml,
  /<view class="adm-dialog theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}">/,
  'root-portal 弹层必须挂主题类',
);
assert.match(panelWxml, /class="adm-dialog-mask" catchtouchmove="noop" bindtap="closeOrderDetail"/, '弹层蒙层需关闭+阻止穿透滚动');
assert.match(panelWxml, /class="adm-dialog-panel" catchtouchmove="noop"/, '弹层面板需阻止穿透滚动');
assert.match(panelWxml, /bindtap="previewOrderImage"/, '详情照片需支持预览');
assert.ok(!/<image[^>]*src="\/?assets\//.test(panelWxml), 'errand panel 不得引入新增图片资源');
for (const copy of [
  '跑腿订单详情',
  '关单通过',
  '关单驳回',
  '关单审核',
  '查看',
  '下架',
  '恢复默认',
  '保存计价配置',
  '通过',
  '驳回',
  '停用',
  '启用',
  'bindtap="retryLoad"',
]) {
  assert.ok(panelWxml.includes(copy), `errand panel WXML 缺少关键文案：${copy}`);
}
assert.match(panelWxml, /wx:if="\{\{loadError\}\}"[\s\S]*retryLoad/, '列表需提供加载失败重试态');
for (const field of [
  '取送地址',
  '联系方式',
  '费用与计价',
  '服务端计价明细',
  '物品与配送要求',
  '时间与结算',
  '关单与下架记录',
  '发单人',
  '跑者',
  '计价配置',
  '跑者资格',
]) {
  assert.ok(panelTs.includes(field), `订单详情/跑腿管理缺少关键字段：${field}`);
}

// 6. WXSS：弹层布局约束 + 主题变量 + 无硬编码 hex / 标签选择器
assert.match(panelWxss, /\.adm-dialog\.theme-dark\s*\{[^}]*--yt-primary-dark:\s*var\(--yt-text-main\)/, '暗色弹层必须重设 primary-dark');
const panelRule = panelWxss.match(/\.adm-dialog-panel\s*\{([^}]*)\}/);
assert.ok(panelRule, '缺少 .adm-dialog-panel 样式');
assert.match(panelRule[1], /box-sizing\s*:\s*border-box/, '弹窗宽高必须包含 padding');
assert.match(panelRule[1], /overflow\s*:\s*hidden/, '弹窗内容必须裁切在面板边界内');
const listRule = panelWxss.match(/\.adm-dialog-list\s*\{([^}]*)\}/);
assert.ok(listRule, '缺少 .adm-dialog-list 样式');
assert.match(listRule[1], /min-height\s*:\s*0/, '弹层列表必须允许在 flex 容器内收缩');
assert.match(panelWxss, /\.adm-dialog-footer\s*\{[^}]*flex-shrink:\s*0/, '弹层底部按钮区不得被压缩');
assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(panelWxss), 'errand panel wxss 不得硬编码 hex（走主题 token）');
const cssNoComments = panelWxss.replace(/\/\*[\s\S]*?\*\//g, '');
for (const match of cssNoComments.matchAll(/([^{}]+)\{/g)) {
  const selectors = match[1].trim();
  if (selectors.startsWith('@') || selectors === ':host') continue;
  assert.doesNotMatch(
    selectors,
    /(^|[ >+~,])(?:view|text|image|button|input|textarea|scroll-view|swiper|swiper-item)(?=[:.#\[\s>,+~]|$)/,
    'errand panel wxss 不得使用标签选择器',
  );
  assert.doesNotMatch(selectors, /(^|[\s>+~,])#[\w-]+/, 'errand panel wxss 不得使用 ID 选择器');
  assert.doesNotMatch(selectors, /\[[^\]]+\]/, 'errand panel wxss 不得使用属性选择器');
}

console.log('smoke-admin-errand: ALL PASS');
