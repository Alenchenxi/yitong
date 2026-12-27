import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P22-04 跑腿悬赏前端静态契约 smoke：分包路由/四件套/主题根/几何隔离/WXML 约束/接口对接/个人页入口
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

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

// 1. app.json 分包注册：pages/errand 路由精确集合
const appConfig = JSON.parse(read('app.json'));
const mainPages = appConfig.pages ?? [];
const subpackages = appConfig.subPackages ?? [];
const errandSub = subpackages.find((sub) => sub.root === 'pages/errand');
assert.ok(errandSub, 'app.json 必须注册 pages/errand 分包');
const expectedErrandPages = [
  'home/index',
  'publish/index',
  'detail/index',
  'mine/index',
  'runner/index',
  'address/index',
  'wallet/index',
];
assert.deepEqual([...errandSub.pages].sort(), [...expectedErrandPages].sort(), 'pages/errand 页面集合与计划一致');

const registered = [
  ...mainPages,
  ...subpackages.flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`)),
];
const registeredSet = new Set(registered);
assert.equal(registeredSet.size, registered.length, 'app.json 存在重复注册路由');
assert.equal(mainPages.length, 9, '主包保持 9 页');
assert.equal(subpackages.length, 39, '分包数 39（原 37 + 跑腿 1 + 漂流瓶 1）');
assert.equal(registered.length, 136, '路由总数 136（含 P24-03 漂流瓶完整版 +10、P24-06 会员中心 +1）');
for (const page of expectedErrandPages) {
  assert.ok(registeredSet.has(`pages/errand/${page}`), `缺少路由 pages/errand/${page}`);
}

// 2. 分包磁盘页面 <-> 注册双向匹配
for (const page of expectedErrandPages) {
  for (const ext of ['json', 'ts', 'wxml', 'wxss']) {
    const rel = `pages/errand/${page}.${ext}`;
    assert.ok(fs.existsSync(path.join(root, rel)), `缺少文件 ${rel}`);
  }
}
function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.wxml')) {
      out.push(path.relative(root, full).replace(/\\/g, '/').replace(/\.wxml$/, ''));
    }
  }
}
const diskErrandRoutes = [];
walk(path.join(root, 'pages/errand'), diskErrandRoutes);
assert.deepEqual(
  diskErrandRoutes.map((r) => r.replace(/^pages\/errand\//, '')).sort(),
  [...expectedErrandPages].sort(),
  'pages/errand 磁盘页面与注册一致',
);

// 3. 每页主题接入 + WXML 约束 + 无硬编码 hex / 无 fixed
const hexRe = /#[0-9a-fA-F]{3,6}\b/;
for (const page of expectedErrandPages) {
  const base = `pages/errand/${page}`;
  const wxml = read(`${base}.wxml`);
  const ts = read(`${base}.ts`);
  const wxss = read(`${base}.wxss`);
  const json = JSON.parse(read(`${base}.json`));
  assert.ok(json.navigationBarTitleText, `${base}.json 需要导航标题`);
  assert.match(
    wxml,
    /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"/,
    `${base} 根节点必须挂 page page-theme-root theme-{{theme}} theme-color-{{themeColorName}}`,
  );
  assert.match(ts, /themePageInitData\(\)/, `${base} 必须 themePageInitData()`);
  assert.match(ts, /bindThemePage\(this\)/, `${base} 必须 bindThemePage(this)`);
  assert.match(ts, /onUnload\(\)\s*\{[\s\S]*?themeUnsubscribe\?\.\(\)/, `${base} onUnload 必须退订主题`);
  assert.match(ts, /themeUnsubscribe:\s*null as \(\(\) => void\) \| null/, `${base} 必须声明 themeUnsubscribe`);
  assertWxmlClean(base, wxml);
  assertBalancedWxml(base, wxml);
  assert.ok(!hexRe.test(wxss), `${base}.wxss 不得硬编码 hex（走主题 token）`);
  assert.ok(!/position:\s*fixed/.test(wxss), `${base}.wxss 不得使用 position: fixed（几何隔离）`);
  assert.ok(!/color:\s*#[0-9a-fA-F]{3,6}/.test(ts), `${base}.ts 不得硬编码文字色 hex`);
  assert.ok(!/朵朵/.test(wxml) && !/朵朵/.test(ts) && !/朵朵/.test(wxss), `${base} 不得出现「朵朵」品牌`);
  // P32 取消不新增图片约束：空态/图标使用 assets/images、assets/icons 素材
  assert.ok(!/<image[^>]*src="\/?assets\/(?!icons\/|images\/)/.test(wxml), `${base} 仅引入 assets 下图标/插画素材`);
}

// 4. 几何隔离骨架（含底栏页：publish / detail / runner）
for (const page of ['publish/index', 'detail/index', 'runner/index']) {
  const base = `pages/errand/${page}`;
  const wxml = read(`${base}.wxml`);
  const wxss = read(`${base}.wxss`);
  assert.match(wxml, /<scroll-view class="page-body" scroll-y>/, `${base} 内容区必须收进 scroll-view.page-body`);
  assert.match(wxml, /<view[^>]*class="footer"/, `${base} 底栏必须为普通布局节点（非 fixed）`);
  assert.match(wxss, /\.page\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?height:\s*100vh;/, `${base} .page 必须纵向 flex + 100vh`);
  assert.match(wxss, /\.page-body\s*\{[\s\S]*?flex:\s*1;/, `${base} .page-body 必须 flex: 1`);
  assert.ok(!/position:\s*fixed/.test(wxss), `${base} 底栏不得 fixed`);
}

// 5. 分包无新增图片文件
for (const entry of fs.readdirSync(path.join(root, 'pages/errand'), { withFileTypes: true })) {
  if (entry.isFile()) {
    assert.ok(!/\.(png|jpe?g|webp|gif|svg)$/i.test(entry.name), `pages/errand 下不得新增图片：${entry.name}`);
  }
}

// 6. 服务层接口对接完整（覆盖 W3 后端契约）
const service = read('services/errand.ts');
for (const token of [
  '/errand/price',
  '/errand/hall',
  '/errand/mine',
  '/errand/active-count',
  '/errand/orders',
  '/pay',
  '/cancel',
  '/take',
  '/pickup',
  '/deliver',
  '/confirm',
  '/close',
  '/contact',
  '/errand/runner/agreement',
  '/errand/runner/me',
  '/errand/runner/apply',
  '/errand/runner/toggle',
  '/errand/addresses',
  '/default',
  '/errand/wallet',
  '/errand/wallet/logs',
  '/errand/wallet/withdraw',
  '/retry',
  '/refresh',
]) {
  assert.ok(service.includes(token), `services/errand.ts 缺少接口对接：${token}`);
}
assert.ok(!/朵朵/.test(service), 'services/errand.ts 不得出现「朵朵」品牌');
// B1：跑腿图片上传复用公共 upload（UploadType 增加 errand）
const uploadService = read('services/upload.ts');
assert.match(uploadService, /\|\s*'errand'/, 'services/upload.ts UploadType 需包含 errand');
assert.match(service, /uploadImage\(localPath, 'errand'\)/, 'uploadErrandImage 需复用公共 uploadImage(..., \'errand\')');
assert.ok(!/wx\.uploadFile/.test(service), 'services/errand.ts 不应再自带 wx.uploadFile 实现');

// 7. 各页对接关键接口
assert.match(read('pages/errand/publish/index.ts'), /quoteErrandPrice|createErrandOrder/, '发布页需对接计价与下单');
assert.match(read('pages/errand/publish/index.ts'), /wx\.requestPayment/, '发布页需兼容真实微信支付');
assert.match(read('pages/errand/detail/index.ts'), /getErrandOrder/, '详情页需拉取订单详情');
assert.match(read('pages/errand/detail/index.ts'), /takeErrandOrder/, '详情页需支持接单');
assert.match(read('pages/errand/detail/index.ts'), /pickUpErrandOrder/, '详情页需支持确认取货');
assert.match(read('pages/errand/detail/index.ts'), /deliverErrandOrder/, '详情页需支持确认送达');
assert.match(read('pages/errand/detail/index.ts'), /confirmErrandOrder/, '详情页需支持确认完成');
assert.match(read('pages/errand/detail/index.ts'), /closeErrandOrder/, '详情页需支持申请关闭');
assert.match(read('pages/errand/detail/index.ts'), /getErrandContact/, '详情页需支持联系对方');
assert.match(read('pages/errand/runner/index.ts'), /applyErrandRunner/, '跑者页需支持入驻申请');
assert.match(read('pages/errand/runner/index.ts'), /toggleErrandRunner/, '跑者页需支持接单开关');
assert.match(read('pages/errand/address/index.ts'), /selectAddress/, '地址页需支持 publish 选择回传');
// B2：默认地址不可直接取消（前端提示 + 表单锁默认）
const addressTs = read('pages/errand/address/index.ts');
const addressWxml = read('pages/errand/address/index.wxml');
assert.match(addressTs, /editingDefault/, '地址页需跟踪编辑中的默认地址状态');
assert.match(addressTs, /默认地址不可取消/, '地址页取消默认地址时需提示不可取消');
assert.match(addressWxml, /wx:if="\{\{editingDefault\}\}"[\s\S]*?default-tip/, '地址页编辑默认地址需展示提示');
// B4：详情页对空 remark 正常渲染（wx:if 守卫）
assert.match(read('pages/errand/detail/index.wxml'), /wx:if="\{\{order\.remark\}\}"/, '详情页需对空 remark 做条件渲染');
assert.match(read('pages/errand/wallet/index.ts'), /retryWithdrawErrand/, '钱包页需支持提现失败重试');
assert.match(read('pages/errand/wallet/index.ts'), /requestMerchantTransfer/, '钱包页需支持商家转账待确认收款（wx.requestMerchantTransfer）');
assert.match(read('pages/errand/wallet/index.ts'), /refreshWithdrawErrand/, '钱包页需支持待处理提现进度刷新');
assert.match(read('pages/errand/wallet/index.wxml'), /bindtap="refreshLog"/, '钱包页明细需提供刷新/去确认入口');

// 8. 个人页「校园跑腿」入口
const profileWxml = read('pages/profile/index.wxml');
const profileTs = read('pages/profile/index.ts');
assert.match(profileWxml, /bindtap="goErrand"[\s\S]*?校园跑腿/, '个人页需提供「校园跑腿」入口');
assert.match(profileTs, /goErrand\(\)\s*\{[\s\S]*?\/pages\/errand\/home\/index/, '个人页 goErrand 跳转跑腿大厅');

// 9. P26-W3：平台服务费 / 列表卡快捷操作 / 服务协议与联系客服
const detailWxml = read('pages/errand/detail/index.wxml');
const detailTs = read('pages/errand/detail/index.ts');
const homeWxml = read('pages/errand/home/index.wxml');
const homeTs = read('pages/errand/home/index.ts');
assert.match(service, /platformFeeRate\?: number/, 'services/errand.ts ErrandPriceVo 含 platformFeeRate');
assert.match(detailTs, /platformFeeText/, '详情页预计算平台服务费文案');
assert.match(detailWxml, /平台服务费[\s\S]*?\{\{platformFeeText\}\}/, '详情页展示「平台服务费 x%」行');
assert.match(detailWxml, /bindtap="toggleAgreement"[^>]*>服务协议/, '详情页提供服务协议入口');
assert.match(detailWxml, /bindtap="goSupport">联系客服/, '详情页提供联系客服入口');
assert.match(detailTs, /goSupport\(\)\s*\{[\s\S]*?\/pages\/feedback\/index/, '联系客服复用意见反馈工单入口');
// P30：跑腿「我的」页补齐服务协议 / 联系客服入口（复用同一协议文案与反馈工单）
const mineWxml = read('pages/errand/mine/index.wxml');
const mineTs = read('pages/errand/mine/index.ts');
assert.match(mineWxml, /bindtap="toggleAgreement"[^>]*>服务协议/, '我的跑腿页提供服务协议入口');
assert.match(mineWxml, /bindtap="goSupport">联系客服/, '我的跑腿页提供联系客服入口');
assert.match(mineTs, /ERRAND_AGREEMENT_SECTIONS[\s\S]*?ERRAND_AGREEMENT_TITLE/, '我的跑腿页复用统一协议文案');
assert.match(mineTs, /goSupport\(\)\s*\{[\s\S]*?\/pages\/feedback\/index/, '我的跑腿页联系客服复用意见反馈工单入口');
assert.match(homeWxml, /catchtap="onQuickTake"/, '列表卡提供快捷接单（catchtap 阻止冒泡）');
assert.match(homeWxml, /catchtap="onQuickView"/, '列表卡提供快捷查看（catchtap 阻止冒泡）');
assert.match(homeTs, /showTake:\s*!card\.isAuthor && !card\.isRunner && card\.state === 'WAITING_TAKE'/, '列表卡按角色/状态展示接单快捷操作');
assert.match(homeTs, /async doQuickTake\(id: string\)/, '快捷接单调用 takeErrandOrder');
assert.match(homeTs, /takeErrandOrder\(id\)/, '快捷接单复用接单接口');

console.log('smoke-p22-errand-frontend: ALL PASS');
