import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P23-04 校园漂流瓶前端静态契约 smoke：
// 分包路由/四件套/主题根/暗色/几何隔离/WXML 约束/无新增图片/服务层接口对接/入口/水波动画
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

// 1. app.json 分包注册：pages/bottle 精确路由集合
const appConfig = JSON.parse(read('app.json'));
const mainPages = appConfig.pages ?? [];
const subpackages = appConfig.subPackages ?? [];
const bottleSub = subpackages.find((sub) => sub.root === 'pages/bottle');
assert.ok(bottleSub, 'app.json 必须注册 pages/bottle 分包');
const expectedPages = [
  'home/index',
  'my/index',
  'detail/index',
  'chat/index',
  'match/index',
  'card/index',
  'before-match/index',
  'fly-group/index',
  'account/index',
  'recharge-history/index',
  'qiubo/index',
  'qiubo/send/index',
  'qiubo/received/index',
  'qiubo/guess/index',
  'qiubo/search/index',
  'qiubo/leaderboard/index',
];
assert.deepEqual([...bottleSub.pages].sort(), [...expectedPages].sort(), 'pages/bottle 页面集合与计划一致');

const registered = [
  ...mainPages,
  ...subpackages.flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`)),
];
const registeredSet = new Set(registered);
assert.equal(registeredSet.size, registered.length, 'app.json 存在重复注册路由');
assert.equal(mainPages.length, 9, '主包保持 9 页');
assert.equal(subpackages.length, 39, '分包数 39（P23-04 漂流瓶 +1）');
assert.equal(registered.length, 136, '路由总数 136（含 P24-03 漂流瓶完整版 +10、P24-06 会员中心 +1）');

// 2. 分包磁盘页面 <-> 注册双向匹配 + 四件套齐全
for (const page of expectedPages) {
  for (const ext of ['json', 'ts', 'wxml', 'wxss']) {
    const rel = `pages/bottle/${page}.${ext}`;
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
const diskRoutes = [];
walk(path.join(root, 'pages/bottle'), diskRoutes);
assert.deepEqual(
  diskRoutes.map((r) => r.replace(/^pages\/bottle\//, '')).sort(),
  [...expectedPages].sort(),
  'pages/bottle 磁盘页面与注册一致',
);

// 3. 主题接入 / WXML 约束 / 无硬编码 hex / 无 fixed / 无新增图片 / 无品牌串
const hexRe = /#[0-9a-fA-F]{3,6}\b/;
for (const page of expectedPages) {
  const base = `pages/bottle/${page}`;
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

// 4. 瓶聊几何隔离骨架（底栏含 input，强制 flex + scroll-view + 非 fixed footer）
{
  const wxml = read('pages/bottle/chat/index.wxml');
  const wxss = read('pages/bottle/chat/index.wxss');
  assert.match(wxml, /<scroll-view class="page-body" scroll-y/, 'chat 内容区必须收进 scroll-view.page-body');
  assert.match(wxml, /<view class="footer">/, 'chat 底栏必须为普通布局节点（非 fixed）');
  assert.match(
    wxss,
    /\.page\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?height:\s*100vh;/,
    'chat .page 必须纵向 flex + 100vh',
  );
  assert.match(wxss, /\.page-body\s*\{[\s\S]*?flex:\s*1;/, 'chat .page-body 必须 flex: 1');
  assert.ok(!/position:\s*fixed/.test(wxss), 'chat 不得使用 fixed');
}

// 5. 首页水面 CSS 动画（无新增图片）
{
  const homeWxss = read('pages/bottle/home/index.wxss');
  assert.match(homeWxss, /@keyframes wave-move/, '首页水面必须有 wave 动画');
  assert.match(homeWxss, /@keyframes bottle-sway/, '首页漂流瓶必须有漂浮动画');
  assert.match(read('pages/bottle/home/index.wxml'), /class="wave wave-1/, '首页必须渲染水波动画层');
  // P32 取消不新增图片约束：首页插画/快捷图标使用 assets 素材
  assert.ok(!/<image[^>]*src="\/?assets\/(?!icons\/|images\/)/.test(read('pages/bottle/home/index.wxml')), '首页仅引用 assets 下图标/插画素材');
}

// 6. 分包无新增图片文件
for (const entry of fs.readdirSync(path.join(root, 'pages/bottle'), { withFileTypes: true })) {
  if (entry.isFile()) {
    assert.ok(!/\.(png|jpe?g|webp|gif|svg)$/i.test(entry.name), `pages/bottle 下不得新增图片：${entry.name}`);
  }
}

// 7. 服务层接口对接完整
const service = read('services/bottle.ts');
for (const token of [
  '/drift-bottle/profile',
  '/drift-bottle/card/',
  '/drift-bottle/bottles',
  '/drift-bottle/pick',
  '/return',
  '/keep',
  '/report',
  '/drift-bottle/mine',
  '/drift-bottle/conversations',
  '/drift-bottle/im-credential',
  '/drift-bottle/chats/',
  '/messages',
  '/read',
  '/drift-bottle/match/pool',
  '/drift-bottle/match',
  '/chat',
  "uploadImage(localPath, 'bottle')",
]) {
  assert.ok(service.includes(token), `services/bottle.ts 缺少接口对接：${token}`);
}
assert.ok(!/朵朵/.test(service), 'services/bottle.ts 不得出现「朵朵」品牌');
assert.ok(service.includes('BOTTLE_CHANNELS'), 'services/bottle.ts 需导出频道定义');
assert.ok(service.includes('channelLabel') && service.includes('genderText'), 'services/bottle.ts 需提供频道/性别展示辅助');

// 8. 各页对接关键接口
assert.match(read('pages/bottle/home/index.ts'), /createBottle\(|pickBottle\(/, 'home 需对接扔/捞');
assert.match(read('pages/bottle/home/index.ts'), /keepBottle\(|returnBottle\(|reportBottle\(/, 'home 需支持收下/扔回/举报');
assert.match(read('pages/bottle/my/index.ts'), /listBottleConversations\(|listMyBottles\(/, 'my 需对接会话与我扔的瓶子');
assert.match(read('pages/bottle/my/index.ts'), /deleteBottle\(/, 'my 需支持删除瓶子');
assert.match(read('pages/bottle/detail/index.ts'), /getBottleDetail\(/, 'detail 需拉取瓶纸详情');
assert.match(read('pages/bottle/chat/index.ts'), /sendBottleMessage\(|listBottleMessages\(|readBottleChat\(/, 'chat 需对接瓶聊收发');
assert.match(read('pages/bottle/chat/index.ts'), /connectIm\(|onMessage\(/, 'chat 需接入 WS 实时推送');
assert.match(read('pages/bottle/chat/index.ts'), /uploadBottleImage\(/, 'chat 需支持图片消息');
assert.match(read('pages/bottle/chat/index.ts'), /blockAnon\(|reportAnonChat\(/, 'chat 需支持举报/拉黑');
assert.match(read('pages/bottle/match/index.ts'), /setMatchPool\(|matchBottleCard\(|openMatchChat\(/, 'match 需对接匹配池/匹配卡/开聊');
assert.match(read('pages/bottle/card/index.ts'), /getBottleCard\(|getBottleProfile\(/, 'card 需对接匿名片卡');

// 9. 入口：树洞 + 个人页（最小接入）
const treeholeWxml = read('pages/treehole/index.wxml');
const treeholeTs = read('pages/treehole/index.ts');
assert.match(treeholeWxml, /bindtap="goBottle"[\s\S]*?漂流瓶/, '树洞首页需提供漂流瓶入口');
assert.match(treeholeTs, /goBottle\(\)\s*\{[\s\S]*?\/pages\/bottle\/home\/index/, '树洞 goBottle 跳转漂流瓶首页');
assert.match(treeholeWxml, /bindtap="goBottleMatch"/, '树洞首页需提供匹配池入口');
assert.match(treeholeTs, /goBottleMatch\(\)\s*\{[\s\S]*?\/pages\/bottle\/match\/index/, '树洞 goBottleMatch 跳转匹配池');
const profileWxml = read('pages/profile/index.wxml');
const profileTs = read('pages/profile/index.ts');
assert.match(profileWxml, /bindtap="goBottle"[\s\S]*?校园漂流瓶/, '个人页需提供校园漂流瓶入口');
assert.match(profileTs, /goBottle\(\)\s*\{[\s\S]*?\/pages\/bottle\/home\/index/, '个人页 goBottle 跳转漂流瓶首页');

console.log('smoke-p23-04-frontend: ALL PASS');
