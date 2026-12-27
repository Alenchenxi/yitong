/**
 * P31 全量 UI/UX 复核修复（前端静态契约 smoke）：
 * - 我的收藏页真实卡片（类型筛选/搜索/空态/加载/取消收藏/路由；禁 WXML 方法调用/内部 id 裸露）
 * - my-posts 收藏 tab 使用真实卡片字段、移除服务端草稿 tab
 * - notifications-view 跳转：errand_order/errand、member_vip/member、profile、chat
 * - services/im.ts RealtimePushType + switch 补 errand_order（dispatch handleRealtimePush）
 * - 搜索收口：content-search 攒局引导跳攒局搜索；confession/post-create 入口改 content-search?keyword=
 * - 管理端：review 认证审核仅平台可见；profile 头像首字 TS 预计算
 * - 文案/入口：竞品残留清理、证件认证设置入口、秋波搜索完整暗号提示
 * 用法：node apps/user-miniprogram/scripts/smoke-p31-full-audit-fixes.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
    !/\.(indexOf|map|filter|slice|trim|join|includes|toFixed|split)\(/.test(src)
      && !src.includes('|| []')
      && !src.includes('|| {}'),
    `${name} WXML 不得包含方法调用/数组对象字面量`,
  );
  assert.doesNotMatch(src, /\{\{\s*\[/, `${name} WXML 不得包含数组字面量`);
  assert.doesNotMatch(src, /\{\{\s*\{/, `${name} WXML 不得包含对象字面量`);
}

// ===== 1. 我的收藏真实卡片 =====
const favTs = read('pages/favorites/index.ts');
const favWxml = read('pages/favorites/index.wxml');
const favWxss = read('pages/favorites/index.wxss');
assert.match(favTs, /listAllFavorites\(targetType, this\.data\.keyword\)/, '收藏页按类型 + 关键词拉真实卡片');
assert.match(favTs, /typeLabel: typeLabelOf\(item\.targetType\)/, '类型标签 TS 预计算');
assert.match(favTs, /timeText: formatTime\(item\.createdAt\)/, '收藏时间 TS 预计算');
assert.match(favTs, /type === 'anon_post' && this\.data\.anonymousContentEnabled[\s\S]*?\/pages\/treehole\/detail\/index\?id=/, '树洞收藏跳详情');
assert.match(favTs, /type === 'job_post' && this\.data\.jobModuleEnabled[\s\S]*?\/pages\/job\/detail\/index\?id=/, '兼职收藏跳详情');
assert.match(favTs, /type === 'post' \|\| type === 'post_track'[\s\S]*?\/pages\/post-detail\/index\?id=/, '表白墙收藏跳详情');
assert.match(favTs, /type === 'board_follow' && route[\s\S]*?wx\.navigateTo\(\{ url: route \}\)/, '版块关注跳版块页（后端 targetRoute）');
assert.match(favTs, /deleteFavorite\(id\)/, '取消收藏调 DELETE /favorites/:id');
assert.match(favTs, /this\.data\.items\.filter\(\(item\) => !item\.targetAnonymous\)/, '匿名内容关闭时过滤匿名收藏');
assert.match(favTs, /this\.data\.items\.filter\(\(item\) => item\.targetType !== 'job_post'\)/, '兼职关闭时过滤兼职收藏');
assert.match(favTs, /bindAnonymousContentVisibility\(this,/, '收藏页订阅匿名内容开关');
assert.match(favTs, /bindJobModuleVisibility\(this,/, '收藏页订阅兼职模块开关');
assert.match(favTs, /onKeywordInput[\s\S]*?onSearchConfirm[\s\S]*?onClearKeyword/, '收藏页支持搜索输入/确认/清除');
assert.match(favTs, /emptyText: hasKeyword \? '没有找到匹配的收藏' : '你还未收藏任何帖子'/, '收藏页空态区分搜索无结果（逆向文案）');
for (const field of ['item.typeLabel', 'item.authorName', 'item.timeText', 'item.title', 'item.summary', 'item.coverUrl']) {
  assert.ok(favWxml.includes(field), `收藏卡片渲染 ${field}`);
}
assert.ok(!/id:\s*\{\{\s*item\.targetId/.test(favWxml), '收藏页不得裸露内部 id 文本');
assert.match(favWxml, /wx:if="\{\{jobModuleEnabled\}\}"[^>]*data-tab="job_post"/, '兼职 tab 受模块开关控制');
assert.match(favWxml, /data-tab="board_follow"/, '收藏页提供版块关注 tab');
assert.match(favWxml, /catchtap="onUnfavorite"/, '收藏卡片取消收藏按钮阻止冒泡');
assert.match(favWxml, /bindtap="onCardTap"/, '收藏卡片点击跳目标详情/管理态勾选');
assert.match(favTs, /onCardTap[\s\S]*?this\.goTarget\(e\)/, '非管理态点击卡片走 goTarget');
assert.ok(!/#ff4d6d|#6b7fd7/i.test(favWxss), '收藏页不使用独立频道配色');
assert.ok(/var\(--yt-/.test(favWxss) && /\.theme-dark/.test(favWxss), '收藏页走主题变量并兼容暗色');
assertBalancedWxml('pages/favorites/index.wxml', favWxml);
assertWxmlClean('pages/favorites/index.wxml', favWxml);

// ===== 2. my-posts 收藏 tab + 移除草稿 tab =====
const myPostsTs = read('pages/my-posts/index.ts');
const myPostsWxml = read('pages/my-posts/index.wxml');
assert.match(myPostsTs, /favorites\.filter\(\(favorite\) => !favorite\.targetAnonymous\)/, 'my-posts 过滤匿名收藏');
assert.match(myPostsTs, /authorNickname: fav\.authorName/, 'my-posts 收藏使用真实作者/匿名昵称');
assert.match(myPostsTs, /content: fav\.title/, 'my-posts 收藏使用真实标题/摘要');
assert.match(myPostsTs, /images: fav\.coverUrl \? \[fav\.coverUrl\] : \[\]/, 'my-posts 收藏使用真实首图');
assert.ok(!myPostsTs.includes('收藏于') && !myPostsTs.includes("authorNickname: '—'"), 'my-posts 不再拼装收藏占位内容');
assert.ok(!myPostsTs.includes('listMyDrafts') && !myPostsTs.includes("'drafts'"), 'my-posts 移除服务端草稿 tab/请求');
assert.ok(!myPostsWxml.includes('data-tab="drafts"') && !myPostsWxml.includes('草稿'), 'my-posts WXML 移除草稿 tab');
assertBalancedWxml('pages/my-posts/index.wxml', myPostsWxml);
assertWxmlClean('pages/my-posts/index.wxml', myPostsWxml);

// ===== 3. 通知跳转补全 + IM errand_order 帧 =====
const notifTs = read('components/notifications-view/index.ts');
assert.match(notifTs, /targetType === 'errand_order' \|\| targetType === 'errand'[\s\S]*?\/pages\/errand\/detail\/index\?id=/, '通知点击 errand_order/errand 跳跑腿详情');
assert.match(notifTs, /targetType === 'member_vip' \|\| targetType === 'member'[\s\S]*?\/pages\/settings\/member\/index/, '会员通知跳会员中心');
assert.match(notifTs, /targetType === 'profile'[\s\S]*?\/pages\/account-security\/index/, 'profile 通知跳账号安全');
assert.match(notifTs, /targetType === 'chat'[\s\S]*?\/pages\/treehole\/chat-index\/index/, 'chat 通知跳私信列表');
const imTs = read('services/im.ts');
assert.match(imTs, /\| 'errand_order';/, 'RealtimePushType 增加 errand_order');
assert.match(imTs, /case 'errand_order':\s*handleRealtimePush\(m\);/, 'im switch 分发 errand_order 到 handleRealtimePush');
assert.match(imTs, /orderId: str\(m\.orderId\) \|\| str\(m\.targetId\)/, 'errand_order 帧归一化 orderId');
assert.match(imTs, /stateText: str\(m\.stateText\)/, 'errand_order 帧归一化 stateText');

// ===== 4. 搜索收口 =====
const searchTs = read('pages/content-search/index.ts');
const searchWxml = read('pages/content-search/index.wxml');
assert.ok(!searchTs.includes('攒局功能即将上线'), '内容搜索不再提示「攒局即将上线」');
assert.match(searchTs, /goPartySearch\(\)\s*\{[\s\S]*?\/pages\/party\/search\/index/, '攒局类型提供跳转攒局搜索');
assert.match(searchWxml, /type === 'party'[\s\S]*?goPartySearch/, '攒局 pending 空态展示跳转按钮');
const confessionTs = read('pages/confession/index.ts');
assert.match(confessionTs, /goSearch\(\)[\s\S]*?\/pages\/content-search\/index/, '表白墙搜索入口收口到 content-search');
assert.ok(!/confession-search\/index/.test(confessionTs), '表白墙不再从入口进入旧 confession-search');
const postCreateTs = read('pages/post-create/index.ts');
assert.match(postCreateTs, /onClickHotKeyword[\s\S]*?\/pages\/content-search\/index\?keyword=/, '发帖热词点击进 content-search 并带 keyword');
assertBalancedWxml('pages/content-search/index.wxml', searchWxml);
assertWxmlClean('pages/content-search/index.wxml', searchWxml);

// ===== 5. 管理端权限与头像首字 =====
const reviewTs = read('components/admin-panels/review/index.ts');
assert.match(reviewTs, /sub === 'credentials'\) return access\.isPlatform === true/, '认证审核子 tab 仅平台管理员可见');
assert.match(reviewTs, /if \(sub === 'credentials'\) \{[\s\S]*?!access\.isPlatform\) return/, '非平台预选 credentials 被忽略');
assert.match(reviewTs, /if \(this\.data\.isPlatformAdmin\) await this\.loadCredentials/, '非平台不请求证件认证队列');
assert.match(reviewTs, /if \(s === 'credentials' && !this\.data\.isPlatformAdmin\) return;/, 'switchSub 拦截非平台切认证子 tab');
const adminProfileTs = read('components/admin-panels/profile/index.ts');
const adminProfileWxml = read('components/admin-panels/profile/index.wxml');
assert.match(adminProfileTs, /avatarChar: nickname \? nickname\.slice\(0, 1\) : '管'/, '管理员头像首字 TS 预计算');
assert.ok(!adminProfileWxml.includes('slice('), 'admin profile WXML 不得调用 slice');
assert.match(adminProfileWxml, /\{\{avatarChar\}\}/, 'admin profile 渲染预计算 avatarChar');

// ===== 6. 品牌残留清理 =====
const postDetailWxml = read('pages/post-detail/index.wxml');
assert.ok(!postDetailWxml.includes('朵友'), '点赞墙不再出现「朵友」');
assert.match(postDetailWxml, /位同学为你点赞/, '点赞墙改为「同学」');
const referralTs = read('pages/referral/index.ts');
assert.ok(!referralTs.includes('找家教'), '邀请分享标题去除「找家教」');
const merchantProfileWxml = read('components/merchant-panels/profile/index.wxml');
assert.ok(!merchantProfileWxml.includes('培训机构') && !merchantProfileWxml.includes('教育培训'), '商家资料占位改中性文案');
const partyDetailTs = read('pages/party/detail/index.ts');
assert.ok(!/'朵'/.test(partyDetailTs), '攒局详情头像兜底不再含「朵」');
const themeStore = read('stores/theme.ts');
assert.ok(!themeStore.includes('朵朵粉'), '主题色名不再含「朵朵粉」');

// ===== 7. 证件认证入口 + 秋波搜索文案 =====
const settingsWxml = read('pages/settings/index.wxml');
const settingsTs = read('pages/settings/index.ts');
assert.match(settingsWxml, /bindtap="goCredential"[\s\S]*?学生证件认证/, '设置页提供学生证件认证入口');
assert.match(settingsTs, /goCredential\(\)\s*\{[\s\S]*?\/pages\/settings\/credential\/index/, '设置页证件认证跳转');
const qiuboSearchWxml = read('pages/bottle/qiubo/search/index.wxml');
assert.match(qiuboSearchWxml, /placeholder="请输入完整暗号：入学年-首字母-性别"/, '秋波搜索 placeholder 提示完整暗号格式');
assert.match(qiuboSearchWxml, /请输入完整暗号：入学年-首字母-性别（如 2024-ZSX-XJJ）/, '秋波搜索空态提示完整暗号格式');
assertBalancedWxml('pages/bottle/qiubo/search/index.wxml', qiuboSearchWxml);
assertWxmlClean('pages/bottle/qiubo/search/index.wxml', qiuboSearchWxml);
assertBalancedWxml('pages/settings/index.wxml', settingsWxml);
assertBalancedWxml('components/admin-panels/profile/index.wxml', adminProfileWxml);
assertBalancedWxml('components/merchant-panels/profile/index.wxml', merchantProfileWxml);

console.log('smoke-p31-full-audit-fixes: ok');
