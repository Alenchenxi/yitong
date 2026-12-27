import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P24-03 漂流瓶完整版前端静态契约 smoke（不依赖运行环境）：
// 路由/四件套/主题根与暗色/WXML 约束/无硬编码 hex/无 fixed/无新增图片/接口对接/页面能力/掉马解冻/路由计数同步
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
  for (const mustache of src.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    assert.ok(!mustache[1].includes('<'), `${name} WXML 插值内不得出现 < 符号`);
  }
}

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

// 1. 路由注册与磁盘一致
const appConfig = JSON.parse(read('app.json'));
const mainPages = appConfig.pages ?? [];
const subpackages = appConfig.subPackages ?? [];
const bottleSub = subpackages.find((sub) => sub.root === 'pages/bottle');
assert.ok(bottleSub, 'app.json 必须注册 pages/bottle 分包');
assert.deepEqual([...bottleSub.pages].sort(), [...expectedPages].sort(), 'pages/bottle 页面集合与 P24-03 计划一致');
const registered = [...mainPages, ...subpackages.flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`))];
assert.equal(new Set(registered).size, registered.length, 'app.json 存在重复注册路由');
assert.equal(mainPages.length, 9, '主包保持 9 页');
assert.equal(subpackages.length, 39, '分包数保持 39（新增页面落在既有 bottle 分包）');
assert.equal(registered.length, 136, '路由总数 136（P24-03 +10）');

for (const page of expectedPages) {
  for (const ext of ['json', 'ts', 'wxml', 'wxss']) {
    const rel = `pages/bottle/${page}.${ext}`;
    assert.ok(fs.existsSync(path.join(root, rel)), `缺少文件 ${rel}`);
  }
}

// 2. 主题接入 / WXML 约束 / 无硬编码 hex / 无 fixed / 无新增图片 / 无品牌串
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

// 3. 分包下无新增图片文件（递归）
function collectFiles(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, out);
    else out.push(full);
  }
}
const bottleFiles = [];
collectFiles(path.join(root, 'pages/bottle'), bottleFiles);
for (const file of bottleFiles) {
  assert.ok(!/\.(png|jpe?g|webp|gif|svg)$/i.test(file), `pages/bottle 下不得新增图片：${file}`);
}

// 4. 服务层契约（JWT 钱包/充值/秋波 + anon 匹配/飞行/掉马）
const service = read('services/bottle.ts');
for (const token of [
  '/drift-bottle/wallet/account',
  '/drift-bottle/wallet/packages',
  '/drift-bottle/wallet/recharge-history',
  '/drift-bottle/wallet/tasks',
  '/drift-bottle/wallet/tasks/claim',
  '/payments/bottle-recharge',
  '/payments/mock-pay/',
  '/sync',
  '/drift-bottle/match/config',
  '/drift-bottle/match/before',
  '/drift-bottle/match/init',
  '/drift-bottle/match/start',
  '/drift-bottle/match/state/',
  '/drift-bottle/match/abort',
  '/drift-bottle/match/expand',
  '/drift-bottle/match/chat',
  '/drift-bottle/fly/status',
  '/drift-bottle/fly/schools',
  '/drift-bottle/fly/exchange',
  '/drift-bottle/qiubo/config',
  '/drift-bottle/qiubo/code',
  '/drift-bottle/qiubo/code/mine',
  '/drift-bottle/qiubo/search',
  '/drift-bottle/qiubo/send',
  '/withdraw',
  '/drift-bottle/qiubo/received',
  '/drift-bottle/qiubo/unread',
  '/drift-bottle/qiubo/read',
  '/drift-bottle/qiubo/guess',
  '/drift-bottle/qiubo/applaud',
  '/drift-bottle/qiubo/leaderboard/types',
  '/drift-bottle/qiubo/leaderboard',
  '/drift-bottle/qiubo/statistics',
  '/drift-bottle/qiubo/records',
  '/drift-bottle/qiubo/report',
  '/unlock',
  '/unlock/request',
  '/unlock/respond',
  '/perpetuate',
]) {
  assert.ok(service.includes(token), `services/bottle.ts 缺少接口对接：${token}`);
}
assert.ok(service.includes('VirtualPayParams'), 'services/bottle.ts 需对接虚拟支付参数类型');

// 5. 首页：免费领 crush / 秋波 / 钱包 / 飞行卡 / 未读角标
{
  const wxml = read('pages/bottle/home/index.wxml');
  const ts = read('pages/bottle/home/index.ts');
  assert.match(wxml, /免费领 crush/, 'home 需有免费领 crush banner');
  assert.match(wxml, /bindtap="goBeforeMatch"/, 'home banner 跳 before-match');
  assert.match(wxml, /bindtap="goQiubo"/, 'home 需秋波入口');
  assert.match(wxml, /bindtap="goAccount"/, 'home 需钱包/账户入口');
  assert.match(wxml, /bindtap="goFly"/, 'home 需飞行卡入口');
  assert.match(wxml, /qiuboUnread > 0/, 'home 需秋波未读角标');
  assert.match(wxml, /unreadTotal > 0/, 'home 需瓶聊未读角标');
  assert.match(ts, /getQiuboUnread\(/, 'home 需拉取秋波未读');
}

// 6. before-match 页
{
  const wxml = read('pages/bottle/before-match/index.wxml');
  const ts = read('pages/bottle/before-match/index.ts');
  assert.match(ts, /beforeBottleMatch\(/, 'before-match 需对接 match/before');
  assert.match(ts, /freeChance/, 'before-match 需展示今日免费次数');
  assert.match(ts, /heidouCost/, 'before-match 需展示扣豆消耗');
  assert.match(ts, /flyCards/, 'before-match 需展示飞行卡');
  assert.match(ts, /\/pages\/bottle\/match\/index\?flow=1&gender=/, 'before-match 需带条件跳 match 页');
  assert.match(wxml, /ok|开始快问快答|match/, 'before-match 需渲染开始按钮');
}

// 7. match 页：快问快答 5s / 状态轮询 1s / expand / 失败卡 / abort onHide / 开聊 + 保留匹配池
{
  const ts = read('pages/bottle/match/index.ts');
  const wxml = read('pages/bottle/match/index.wxml');
  for (const token of [
    'getBottleMatchConfig(',
    'initBottleMatch(',
    'startBottleMatch(',
    'getBottleMatchState(',
    'abortBottleMatch(',
    'expandBottleMatch(',
    'createBottleMatchChat(',
    'setMatchPool(',
    'matchBottleCard(',
    'openMatchChat(',
  ]) {
    assert.ok(ts.includes(token), `match 页缺少流程对接：${token}`);
  }
  assert.match(ts, /setInterval\([\s\S]*?1000\)/, 'match 页必须每秒轮询匹配状态');
  assert.match(ts, /onHide\(\)\s*\{[\s\S]*?(cancelFlow|abort)/, 'match 页 onHide 必须 abort 搜索中的匹配');
  assert.match(ts, /countdown/, 'match 页必须实现快问快答倒计时');
  assert.match(wxml, /flowPhase === 'exam'/, 'match 页需渲染快问快答');
  assert.match(wxml, /flowPhase === 'searching'/, 'match 页需渲染匹配中');
  assert.match(wxml, /flowPhase === 'matched'/, 'match 页需渲染配对卡');
  assert.match(wxml, /flowPhase === 'failed'/, 'match 页需渲染失败卡');
  assert.match(wxml, /bindtap="expandScope"/, 'match 页需提供扩大范围入口');
  assert.match(wxml, /bindtap="openFlowChat"/, 'match 页配对卡需开聊入口');
  assert.match(wxml, /bindtap="togglePool"/, 'match 页保留匹配池开关');
}

// 8. fly-group 页
{
  const ts = read('pages/bottle/fly-group/index.ts');
  const wxml = read('pages/bottle/fly-group/index.wxml');
  assert.match(ts, /getFlyStatus\(/, 'fly-group 需拉取可飞学校与条件');
  assert.match(ts, /exchangeFlyCards\(/, 'fly-group 需对接豆兑换飞行卡');
  assert.match(wxml, /可飞学校/, 'fly-group 需展示可飞学校');
  assert.match(wxml, /飞行卡/, 'fly-group 需展示飞行卡余额');
  assert.match(wxml, /兑换/, 'fly-group 需展示兑换入口');
}

// 9. account 页：余额/套餐/充值（mock + virtualPay + mock-pay）/历史/任务/协议客服/iOS 屏蔽
{
  const ts = read('pages/bottle/account/index.ts');
  const wxml = read('pages/bottle/account/index.wxml');
  for (const token of [
    'getBottleAccount(',
    'createBottleRechargeOrder(',
    'mockPayBottleOrder(',
    'syncBottleOrder(',
    'claimBottleTask(',
    'requestVirtualPay(',
  ]) {
    assert.ok(ts.includes(token), `account 页缺少对接：${token}`);
  }
  assert.match(ts, /getDeviceInfo|getSystemInfoSync/, 'account 页需识别 iOS 平台');
  assert.match(ts, /ios/i, 'account 页需 iOS 充值屏蔽提示');
  assert.match(wxml, /beanPerm/, 'account 需展示永久豆');
  assert.match(wxml, /beanTemp/, 'account 需展示临时豆');
  assert.match(wxml, /flyCard/, 'account 需展示飞行卡');
  assert.match(wxml, /充值套餐/, 'account 需展示充值套餐');
  assert.match(wxml, /任务奖励/, 'account 需展示任务列表');
  assert.match(wxml, /bindtap="goHistory"/, 'account 需有充值历史入口');
  assert.match(wxml, /协议说明/, 'account 需展示协议文案');
  assert.match(wxml, /联系客服/, 'account 需展示客服信息');
}

// 10. recharge-history 页
{
  const ts = read('pages/bottle/recharge-history/index.ts');
  assert.match(ts, /getBottleRechargeHistory\(/, 'recharge-history 需对接充值历史');
  assert.match(ts, /nextCursor/, 'recharge-history 需支持游标分页');
}

// 11. 秋波页组
{
  const idxTs = read('pages/bottle/qiubo/index.ts');
  const idxWxml = read('pages/bottle/qiubo/index.wxml');
  for (const token of [
    'getQiuboConfig(',
    'getMyQiuboCode(',
    'getQiuboStatistics(',
    'getQiuboUnread(',
    'setQiuboCode(',
  ]) {
    assert.ok(idxTs.includes(token), `qiubo 首页缺少对接：${token}`);
  }
  assert.match(idxWxml, /我的暗号/, 'qiubo 需展示我的暗号');
  assert.match(idxWxml, /goReceived/, 'qiubo 需收到入口与未读角标');
  assert.match(idxWxml, /goGuess/, 'qiubo 需猜码入口');
  assert.match(idxWxml, /goSearch/, 'qiubo 需搜索入口');
  assert.match(idxWxml, /goLeaderboard/, 'qiubo 需排行榜入口');
  assert.match(idxWxml, /statsItems/, 'qiubo 需统计展示');

  const sendTs = read('pages/bottle/qiubo/send/index.ts');
  assert.match(sendTs, /sendQiubo\(/, '秋波发送页需对接 qiubo/send');
  const recTs = read('pages/bottle/qiubo/received/index.ts');
  assert.match(recTs, /listQiuboReceived\(/, '秋波信箱需对接收到列表');
  assert.match(recTs, /markQiuboRead\(/, '秋波信箱需标记已读');
  assert.match(recTs, /withdrawQiubo\(/, '秋波信箱需支持撤回');
  assert.match(recTs, /reportQiubo\(/, '秋波信箱需支持举报');
  const guessTs = read('pages/bottle/qiubo/guess/index.ts');
  assert.match(guessTs, /guessQiubo\(/, '猜码页需对接 qiubo/guess');
  const searchTs = read('pages/bottle/qiubo/search/index.ts');
  assert.match(searchTs, /searchQiubo\(/, '搜索页需对接 qiubo/search');
  assert.match(searchTs, /applaudQiubo\(/, '搜索页需支持鼓掌');
  const boardTs = read('pages/bottle/qiubo/leaderboard/index.ts');
  assert.match(boardTs, /getQiuboLeaderboard\(/, '排行榜页需对接 leaderboard');
  assert.match(boardTs, /getQiuboLeaderboardTypes\(/, '排行榜页需对接 leaderboard/types');
  assert.match(boardTs, /getQiuboStatistics\(/, '排行榜页需展示数据统计');
}

// 12. 掉马 / 解冻接入瓶聊（含 24h / 1h 冷却提示），且保留瓶聊几何隔离
{
  const ts = read('pages/bottle/chat/index.ts');
  const wxml = read('pages/bottle/chat/index.wxml');
  const wxss = read('pages/bottle/chat/index.wxss');
  for (const token of [
    'getBottleUnlockStatus(',
    'requestBottleUnlock(',
    'respondBottleUnlock(',
    'perpetuateBottleUnlock(',
  ]) {
    assert.ok(ts.includes(token), `chat 页缺少掉马解冻对接：${token}`);
  }
  assert.match(wxml, /unlock-panel/, 'chat 需渲染掉马解冻面板');
  assert.match(wxml, /bindtap="requestUnlock"/, 'chat 需请求解锁入口');
  assert.match(wxml, /bindtap="onRespondUnlock"/, 'chat 需同意/拒绝解锁入口');
  assert.match(wxml, /bindtap="perpetuateUnlock"/, 'chat 需付费永久解冻入口');
  assert.match(ts, /1 小时/, 'chat 需 1 小时冷却提示');
  assert.match(ts, /解锁真实身份/, 'chat 需 24 小时解锁有效期提示');
  assert.match(wxml, /<scroll-view class="page-body" scroll-y/, 'chat 保留几何隔离内容区');
  assert.match(wxss, /\.page\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?height:\s*100vh;/, 'chat 保持纵向 flex 骨架');
  assert.ok(!/position:\s*fixed/.test(wxss), 'chat 不引入 fixed');
}

// 13. 入口：树洞 / 个人页新增秋波与校园豆入口
{
  const treeholeWxml = read('pages/treehole/index.wxml');
  const treeholeTs = read('pages/treehole/index.ts');
  assert.match(treeholeWxml, /bindtap="goQiubo"[\s\S]*?秋波暗号/, '树洞需有秋波暗号入口');
  assert.match(treeholeTs, /goQiubo\(\)\s*\{[\s\S]*?\/pages\/bottle\/qiubo\/index/, '树洞 goQiubo 跳秋波暗号');
  assert.match(treeholeWxml, /bindtap="goBottleAccount"/, '树洞需有校园豆入口');
  const profileWxml = read('pages/profile/index.wxml');
  const profileTs = read('pages/profile/index.ts');
  assert.match(profileWxml, /bindtap="goQiubo"[\s\S]*?秋波暗号/, '个人页需有秋波暗号入口');
  assert.match(profileWxml, /bindtap="goBottleAccount"[\s\S]*?校园豆账户/, '个人页需有校园豆账户入口');
  assert.match(profileTs, /goQiubo\(\)\s*\{[\s\S]*?\/pages\/bottle\/qiubo\/index/, '个人页 goQiubo 跳转秋波');
  assert.match(profileTs, /goBottleAccount\(\)\s*\{[\s\S]*?\/pages\/bottle\/account\/index/, '个人页 goBottleAccount 跳转账户');
}

// 14. P26 逆向对齐：秋波搜索隐私 / 双向暗号 / 首页补齐 / 捞瓶门槛 / 快问快答二选一
{
  const searchTs = read('pages/bottle/qiubo/search/index.ts');
  const searchWxml = read('pages/bottle/qiubo/search/index.wxml');
  assert.ok(!/nickname|school|mbti|avatarText/.test(searchTs), 'P26 秋波搜索页不得展示昵称/头像/学校/MBTI');
  assert.match(searchWxml, /共收获|countText/, 'P26 搜索结果显示收获秋波数');
  assert.match(searchWxml, /openPoster|海报分享/, 'P26 搜索结果提供海报分享入口');
  assert.match(searchTs, /onShareAppMessage/, 'P26 搜索页支持分享');

  const sendTs = read('pages/bottle/qiubo/send/index.ts');
  const sendWxml = read('pages/bottle/qiubo/send/index.wxml');
  assert.match(sendTs, /toCode/, 'P26 发送页对接 TO 暗号');
  assert.match(sendTs, /fromCode/, 'P26 发送页对接 FROM 暗号');
  assert.match(sendTs, /getMyQiuboCode\(/, 'P26 发送页带入我的暗号');
  assert.match(sendWxml, /TO|toCode/, 'P26 发送页展示 TO 暗号');
  assert.match(sendWxml, /FROM|fromCode/, 'P26 发送页展示 FROM 暗号');
  assert.match(sendWxml, /互送了秋波 匹配成功/, 'P26 发送页匹配成功提示');

  const recWxml = read('pages/bottle/qiubo/received/index.wxml');
  const recTs = read('pages/bottle/qiubo/received/index.ts');
  assert.match(recWxml, /fromCode/, 'P26 秋波信箱展示 FROM 暗号');
  assert.match(recWxml, /toCode/, 'P26 秋波信箱展示 TO 暗号');
  assert.match(recWxml, /匹配成功/, 'P26 秋波信箱展示匹配提示');
  assert.match(recTs, /matched/, 'P26 秋波信箱处理匹配标记');

  const homeWxml = read('pages/bottle/home/index.wxml');
  const homeTs = read('pages/bottle/home/index.ts');
  assert.match(homeWxml, /我的标签/, 'P26 首页补我的标签');
  assert.match(homeWxml, /诚意度/, 'P26 首页补诚意度');
  assert.match(homeWxml, /FAQ/, 'P26 首页补 FAQ');
  assert.match(homeWxml, /证件认证/, 'P26 首页补证件认证说明入口');
  assert.match(homeTs, /getBottleTasks\(/, 'P26 首页任务复用既有任务接口');
  assert.match(homeWxml, /至少先扔一个瓶子/, 'P26 首页捞瓶前置门槛提示');
  assert.match(homeTs, /ruleModalVisible|hasThrown/, 'P26 首页捞瓶门槛交互');

  const matchWxml = read('pages/bottle/match/index.wxml');
  assert.match(matchWxml, /还是/, 'P26 快问快答二选一「还是」式');
}

console.log('smoke-p24-03-frontend: ALL PASS');
