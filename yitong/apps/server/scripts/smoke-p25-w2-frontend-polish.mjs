/* eslint-disable no-console */
/**
 * P25 W2 前台遗留补齐（静态契约 smoke，不依赖运行环境/数据库）：
 * 1) 商家岗位管理 UI（merchant-panels/jobs|post）逆向分区/骨架/空态/校验/底栏/主题
 * 2) 社团流水全屏竖向 swiper 版（pages/society/stream）
 * 3) 主页发帖带 societyId（homepage → post-create → createPost + 后端成员/管理员校验）
 * 4) 通知点击跳转 drift-bottle/bottle-chat/qiubo + REALTIME_PUSH_TYPE_MAP 补类型
 * 5) square.toAnonPostVo 透出 allowComment + 广场/树洞卡片关闭评论展示一致
 * 6) 匹配 expand 允许 EXPIRED 状态重试（后端校验兼容 + 前端失败态扩大入口保留）
 * 用法：node apps/server/scripts/smoke-p25-w2-frontend-polish.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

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
      if (top !== tag) throw new Error(`${name} WXML 标签不平衡：期望 </${top}> 实际 </${tag}>`);
    } else {
      stack.push(tag);
    }
  }
  if (stack.length) throw new Error(`${name} WXML 标签未闭合：${stack.join(',')}`);
}

function assertWxmlClean(name, src) {
  if (
    /\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(src)
    || src.includes('|| []')
    || src.includes('|| {}')
    || /\{\{\s*\[/.test(src)
    || /\{\{\s*\{/.test(src)
  ) {
    throw new Error(`${name} WXML 不得包含方法调用/数组对象字面量`);
  }
}

const [
  jobsTs,
  jobsWxml,
  jobsWxss,
  postTs,
  postWxml,
  postWxss,
  streamTs,
  streamWxml,
  streamWxss,
  streamJson,
  homepageTs,
  postCreateTs,
  postCreateWxml,
  confessionService,
  notificationsViewTs,
  notificationService,
  squareService,
  postCardTs,
  postCardWxml,
  treeholeIndexWxml,
  bottleMatchService,
  bottleMatchPageWxml,
  societyFrontendService,
] = await Promise.all([
  read('apps/user-miniprogram/components/merchant-panels/jobs/index.ts'),
  read('apps/user-miniprogram/components/merchant-panels/jobs/index.wxml'),
  read('apps/user-miniprogram/components/merchant-panels/jobs/index.wxss'),
  read('apps/user-miniprogram/components/merchant-panels/post/index.ts'),
  read('apps/user-miniprogram/components/merchant-panels/post/index.wxml'),
  read('apps/user-miniprogram/components/merchant-panels/post/index.wxss'),
  read('apps/user-miniprogram/pages/society/stream/index.ts'),
  read('apps/user-miniprogram/pages/society/stream/index.wxml'),
  read('apps/user-miniprogram/pages/society/stream/index.wxss'),
  read('apps/user-miniprogram/pages/society/stream/index.json'),
  read('apps/user-miniprogram/pages/society/homepage/index.ts'),
  read('apps/user-miniprogram/pages/post-create/index.ts'),
  read('apps/user-miniprogram/pages/post-create/index.wxml'),
  read('apps/server/src/modules/confession/confession.service.ts'),
  read('apps/user-miniprogram/components/notifications-view/index.ts'),
  read('apps/server/src/modules/notification/notification.service.ts'),
  read('apps/server/src/modules/square/square.service.ts'),
  read('apps/user-miniprogram/components/post-card/post-card.ts'),
  read('apps/user-miniprogram/components/post-card/post-card.wxml'),
  read('apps/user-miniprogram/pages/treehole/index.wxml'),
  read('apps/server/src/modules/drift-bottle/bottle-match.service.ts'),
  read('apps/user-miniprogram/pages/bottle/match/index.wxml'),
  read('apps/user-miniprogram/services/confession.ts'),
]);

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.error(`  ✗ ${name}`);
  }
}

console.log('== P25-W2 前台遗留补齐（静态） ==');

// 1) 商家岗位管理 UI
check(
  'merchant jobs：状态筛选/搜索/清除/骨架/空态/状态徽标/暗色主题 token',
  jobsTs.includes('STATUS_FILTERS') &&
    jobsTs.includes('skeletonItems') &&
    jobsTs.includes('hasActiveFilter') &&
    jobsTs.includes('clearFilters()') &&
    jobsTs.includes('clearKeyword()') &&
    jobsWxml.includes('skeleton-card') &&
    jobsWxml.includes('status-pill status-{{item.status}}') &&
    jobsWxml.includes('clearFilters') &&
    jobsWxml.includes('card-actions') &&
    /\.skeleton-card/.test(jobsWxss) &&
    /var\(--yt-card\)/.test(jobsWxss) &&
    /var\(--yt-bg\)/.test(jobsWxss) &&
    !/#[0-9a-fA-F]{3,6}\b/.test(jobsWxss),
);
check(
  'merchant post：几何隔离（定高 flex + scroll-view + 常驻底栏）/分区/步骤/校验/主题 token',
  postWxml.includes('class="step-head"') &&
    postWxml.includes('<scroll-view class="body-scroll"') &&
    postWxml.includes('class="action"') &&
    /\.page\s*\{[\s\S]*?height:\s*100vh/.test(postWxss) &&
    /\.page\s*\{[\s\S]*?display:\s*flex/.test(postWxss) &&
    !/position:\s*fixed/.test(postWxss) &&
    ['基本信息', '岗位分类', '工作安排', '职位描述'].every((s) => postWxml.includes(s)) &&
    postTs.includes('formError') &&
    postWxml.includes('footer-msg') &&
    postWxml.includes('bindchange="toggleUrgent"') &&
    postWxml.includes('bindchange="toggleOnline"') &&
    !/#[0-9a-fA-F]{3,6}\b/.test(postWxss),
);

// 2) 社团流水全屏 swiper
check(
  'society stream：竖向全屏 swiper / 沉浸叠层 / 安全区 / 分页预加载 / 空态 / 主题',
  streamTs.includes('getSocietyStream(') &&
    streamTs.includes('onSwiperChange') &&
    streamJson.includes('"navigationStyle": "custom"') &&
    /<swiper[\s\S]*?vertical="\{\{true\}\}"/.test(streamWxml) &&
    streamWxml.includes('<swiper-item') &&
    streamWxml.includes('stream-card') &&
    streamWxml.includes('card-media') &&
    streamWxml.includes('stream-bottom') &&
    streamWxml.includes('env(safe-area-inset-bottom)') &&
    streamWxml.includes('sort-chip') &&
    streamWxml.includes('bindtap="onChangeSort"') &&
    streamWxml.includes('bindtap="openPost"') &&
    streamWxml.includes('catchtap="openComment"') &&
    streamWxml.includes('暂无社团流水') &&
    /var\(--color-bg-1\)/.test(streamWxss) &&
    /\.card-media/.test(streamWxss) &&
    !/position:\s*fixed/.test(streamWxss) &&
    streamWxss.includes('height: 100vh'),
);

// 3) 社团主页发帖带 societyId
check(
  'homepage 发帖跳转带 societyId；post-create 接收并随 createPost 提交（编辑不带）/匿名互斥',
  homepageTs.includes('/pages/post-create/index?societyId=${encodeURIComponent(this.data.societyId)}') &&
    postCreateTs.includes('societyId?: string') &&
    postCreateTs.includes('societyId: this.data.societyId || undefined') &&
    postCreateTs.includes('societyId: options.editId ? \'\' : societyId') &&
    postCreateTs.includes('匿名帖不支持关联社团') &&
    postCreateWxml.includes('society-post-tip') &&
    societyFrontendService.includes('societyId?: string') &&
    /\.\.\.\(payload\.societyId \? \{ societyId: payload\.societyId \} : \{\}\)/.test(societyFrontendService),
);
check(
  '后端 createPost societyId 权限校验：平台管理员 / 本圈 OWNER|ADMIN / 社团成员（ADMIN 或 level>=0）',
  confessionService.includes('private async canPostToSociety(') &&
    confessionService.includes('canPostToSociety(uid, societyId, communityId)') &&
    confessionService.includes('仅社团管理员或成员可向该社团发帖') &&
    /role: \{ in: \[CommunityMemberRole\.OWNER, CommunityMemberRole\.ADMIN\] \}/.test(confessionService) &&
    /OR: \[\{ role: 'ADMIN' \}, \{ level: \{ gte: 0 \} \}\]/.test(confessionService) &&
    confessionService.includes('society.communityId !== communityId') &&
    confessionService.includes('tx.societyPost.create({ data: { societyId, postId: created.id } })'),
);

// 4) 通知点击跳转 + WS 映射
check(
  'notifications goTarget：drift-bottle（match→名片 / 其余→瓶子详情）、bottle-chat→瓶聊、qiubo→收到列表；匿名开关守卫',
  notificationsViewTs.includes("targetType === 'drift-bottle'") &&
    notificationsViewTs.includes("notificationType === 'bottle_match'") &&
    notificationsViewTs.includes('/pages/bottle/card/index?anonId=') &&
    notificationsViewTs.includes('/pages/bottle/detail/index?id=') &&
    notificationsViewTs.includes("targetType === 'bottle-chat'") &&
    notificationsViewTs.includes('/pages/bottle/chat/index?peerAnonId=') &&
    notificationsViewTs.includes("targetType === 'qiubo'") &&
    notificationsViewTs.includes('/pages/bottle/qiubo/received/index') &&
    (notificationsViewTs.match(/if \(!this\.data\.anonymousContentEnabled\) return;/g) ?? []).length >= 3,
);
check(
  'REALTIME_PUSH_TYPE_MAP：补 bottle_unlock_request / bottle_unlock_approved / qiubo_received → notify；保持 BOTTLE_RECEIVED 不映射',
  /bottle_unlock_request: 'notify'/.test(notificationService) &&
    /bottle_unlock_approved: 'notify'/.test(notificationService) &&
    /qiubo_received: 'notify'/.test(notificationService) &&
    !/BOTTLE_RECEIVED: 'notify'/.test(notificationService),
);

// 5) square allowComment + 卡片/详情一致
check(
  'square.toAnonPostVo 透出 allowComment；广场匿名卡与树洞列表卡片关闭评论展示一致',
  /allowComment\?: boolean;.*P24 开放评论/.test(squareService) &&
    /allowComment: p\.allowComment !== false/.test(squareService) &&
    postCardTs.includes('commentClosed') &&
    postCardTs.includes('isAnon && p.allowComment === false') &&
    postCardWxml.includes('评论已关闭') &&
    treeholeIndexWxml.includes("item.allowComment !== false") &&
    treeholeIndexWxml.includes('评论已关闭'),
);

// 6) 匹配 expand 允许 EXPIRED
check(
  'match expand 允许 EXPIRED 状态重试（后端 + 前端失败态扩大范围入口保留）',
  /record\.state !== BottleMatchState\.EXPIRED/.test(bottleMatchService) &&
    /expandScope\(\)/.test(await read('apps/user-miniprogram/pages/bottle/match/index.ts')) &&
    bottleMatchPageWxml.includes("flowPhase === 'failed'") &&
    bottleMatchPageWxml.includes('bindtap="expandScope"'),
);

// WXML 合规
for (const [name, wxml] of [
  ['merchant-panels/jobs', jobsWxml],
  ['merchant-panels/post', postWxml],
  ['pages/society/stream', streamWxml],
  ['components/post-card', postCardWxml],
]) {
  try {
    assertBalancedWxml(name, wxml);
    assertWxmlClean(name, wxml);
    check(`WXML 合规（平衡 + 无方法/字面量）：${name}`, true);
  } catch (e) {
    check(`WXML 合规（平衡 + 无方法/字面量）：${name}`, false);
    console.error(String(e));
  }
}

console.log(`\nP25-W2 静态 smoke：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
