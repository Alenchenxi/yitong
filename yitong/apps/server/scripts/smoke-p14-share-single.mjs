/* eslint-disable no-console */
/**
 * P14 分享单页模式 + 分享计数 smoke：静态契约 + 可选运行时端到端。
 *
 * 逆向依据：reverse/out/duoduo/ utils/timelineHandle.js（timelineOnShareAppMessage 带 snsId+shareFrom=openid、
 * timelineAddShareTimes → onTimelineShare）与 pages/playground/timelineDetail（scene 1154 isSinglePage、
 * hideComment = !session && comments.length >= 3、toLogin）。
 *
 * 静态覆盖（默认也跑，不依赖 server）：
 *   - schema/迁移：Post.shareCount 字段 + 20261224180000_post_share_count
 *   - 后端：GET /posts/:id/share @Public 公开单页（visibility 过滤 + 脱敏 authorId/userId）；
 *     POST /posts/:id/share 需登录分享计数；auth toUserVo 返回 openid
 *   - 前端 service：getSharePost/countPostShare/buildPostSharePath/Query（snsId+shareFrom=openid）
 *   - 详情页：id||snsId 兼容、单页 loadShare、hideComment≥3 授权墙、toLogin 单页提示、
 *     隐藏评论底栏、onShareAppMessage/onShareTimeline 带 snsId+shareFrom 并计数
 *   - 帖子卡分享入口（confession 4 页）同步 snsId+shareFrom 与计数
 *   - WXML 合规（无方法调用/数组对象字面量）
 *
 * 运行时覆盖（需本地 server 已起，dev mock；`--static` 跳过；会写测试数据，见末尾清理提示）：
 *   - 未登录 GET /posts/:id/share 返回公开正文 + 脱敏（authorId='' / 评论 authorId=''）
 *   - 分享计数 POST /posts/:id/share（需登录）自增并返回 shareCount/shareTimesIncrement
 *   - 私密帖/已删帖公开单页 20003；未登录分享计数 401/10001
 *   - 3 条评论后公开单页返回 comments.length >= 3（前端据此展示授权墙）
 *
 * 用法：
 *   node apps/server/scripts/smoke-p14-share-single.mjs            # 静态 + 运行时
 *   node apps/server/scripts/smoke-p14-share-single.mjs --static   # 仅静态
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..'); // yitong
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

const [
  schemaPrisma,
  migrationSql,
  confessionService,
  confessionController,
  authService,
  serviceFront,
  detailTs,
  detailWxml,
  detailWxss,
  appTs,
  authUtil,
  confessionListTs,
  activityDetailTs,
  todayHitTs,
  topicDetailTs,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261224180000_post_share_count/migration.sql'),
  read('apps/server/src/modules/confession/confession.service.ts'),
  read('apps/server/src/modules/confession/confession.controller.ts'),
  read('apps/server/src/modules/auth/auth.service.ts'),
  read('apps/user-miniprogram/services/confession.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.wxml'),
  read('apps/user-miniprogram/pages/post-detail/index.wxss'),
  read('apps/user-miniprogram/app.ts'),
  read('apps/user-miniprogram/utils/auth.ts'),
  read('apps/user-miniprogram/pages/confession/index.ts'),
  read('apps/user-miniprogram/pages/confession/activity-detail/index.ts'),
  read('apps/user-miniprogram/pages/confession/today-hit/index.ts'),
  read('apps/user-miniprogram/pages/confession/topic-detail/index.ts'),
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

console.log('== 1. schema / 迁移 ==');
check('Post.shareCount 字段（share_count 默认 0）', /shareCount\s+Int\s+@default\(0\)\s+@map\("share_count"\)/.test(schemaPrisma));
check('迁移：ADD COLUMN share_count NOT NULL DEFAULT 0', /ALTER TABLE "posts" ADD COLUMN "share_count" INTEGER NOT NULL DEFAULT 0/.test(migrationSql));

console.log('== 2. 后端：公开单页 + 分享计数 ==');
check('控制器 import Public', /import \{ Public \} from '\.\.\/auth\/public\.decorator'/.test(confessionController));
check('GET posts/:id/share 标记 @Public', /@Public\(\)\s*@Get\('posts\/:id\/share'\)\s*async getSharePost/.test(confessionController));
check('POST posts/:id/share 需登录（无 @Public）', /@Post\('posts\/:id\/share'\)\s*async sharePost/.test(confessionController) && !/@Public\(\)\s*@Post\('posts\/:id\/share'\)/.test(confessionController));
check('getSharePost 复用 visibility + APPROVED + PUBLIC + 未删', /async getSharePost\([\s\S]*?deletedAt: null,\s*status: PostStatus\.APPROVED,\s*visibility: 'PUBLIC',\s*AND: \[this\.publicationPolicy\.postVisibilityFilter\(''\)\]/.test(confessionService));
check('getSharePost 不存在/非公开抛 20003', /async getSharePost\([\s\S]*?if \(!post\) throw new BizException\(20003/.test(confessionService));
check('getSharePost 脱敏：authorId 置空 / 评论 authorId 置空 / 点赞赞赏者 userId 置空 / isAuthor=false', /authorId: '', \/\/ 公开单页不暴露作者真实 uid/.test(confessionService) && /authorId: '',\s*liked: false,\s*admired: false,\s*replies:[\s\S]*?authorId: ''/.test(confessionService) && /recentLikers: recentLikers\.map\(\(l\) => \(\{ \.\.\.l, userId: '', isMe: false \}\)\)/.test(confessionService) && /recentAdmirers: admireDetail\.recentAdmirers\.map\(\(a\) => \(\{ \.\.\.a, userId: '', isMe: false \}\)\)/.test(confessionService) && /isAuthor: false,/.test(confessionService));
check('incrementShareCount 仅公开已审核未删帖 updateMany increment 1', /async incrementShareCount\([\s\S]*?deletedAt: null,\s*status: PostStatus\.APPROVED,\s*visibility: 'PUBLIC',[\s\S]*?data: \{ shareCount: \{ increment: 1 \} \}/.test(confessionService));
check('incrementShareCount 返回 shareCount + shareTimesIncrement', /return \{ shareCount: row\?\.shareCount \?\? 1, shareTimesIncrement: 1 \}/.test(confessionService));
check('分享计数接口限流 10/min（@Throttle）', /@Throttle\(\{ default: \{ ttl: 60_000, limit: 10 \} \}\)[^\n]*\n\s*@Post\('posts\/:id\/share'\)/.test(confessionController));
check('toPostVo 透出 shareCount', /likeCount: post\.likeCount,\s*shareCount: post\.shareCount/.test(confessionService));
check('PostVo 类型含 shareCount', /shareCount: number;/.test(await read('apps/server/src/modules/confession/types.ts')));
check('auth toUserVo 返回 openid（shareFrom=openid 来源）', /openid: user\.openid, \/\/ P14 分享来源参数/.test(authService));

console.log('== 3. 前端 service ==');
check('PostVo 含 shareCount', /shareCount\?: number;/.test(serviceFront));
check('getSharePost 调 GET /posts/:id/share（免登录 silent）', /export function getSharePost\(id: string, shareFrom\?: string\)[\s\S]*?\/posts\/\$\{id\}\/share\$\{qs\}[\s\S]*?silent: true/.test(serviceFront));
check('countPostShare 调 POST /posts/:id/share', /export function countPostShare\(id: string\)[\s\S]*?method: 'POST', silent: true/.test(serviceFront));
check('buildPostSharePath/Query 带 snsId + shareFrom=openid', /buildPostSharePath[\s\S]*?snsId=\$\{encodeURIComponent\(postId\)\}&shareFrom=\$\{encodeURIComponent\(getShareFromOpenid\(\)\)\}/.test(serviceFront) && /buildPostShareQuery[\s\S]*?snsId=\$\{encodeURIComponent\(postId\)\}&shareFrom=\$\{encodeURIComponent\(getShareFromOpenid\(\)\)\}/.test(serviceFront));
check('getShareFromOpenid 读 globalData.user.openid', /getShareFromOpenid[\s\S]*?globalData\?\.user\?\.openid/.test(serviceFront));
check('UserInfo 含 openid', /openid\?: string;/.test(authUtil));
check('app.ts 旧缓存补拉 openid', /refreshOpenidIfMissing/.test(appTs) && /\/auth\/me/.test(appTs));
check('app.ts 单页模式跳过自动登录/落地广场', /isSinglePageMode\(\)[\s\S]*?loginReady = true;\s*return;/.test(appTs));

console.log('== 4. 详情页：分享参数 / 单页正文 / 授权墙 / 计数 ==');
check('onLoad 兼容 id 与 snsId', /const postId = options\?\.id \|\| options\?\.snsId \|\| ''/.test(detailTs));
check('单页 scene 1154 走 loadShare 拉正文（不直接 return 兜底）', /if \(isSinglePageMode\(\)\) \{[\s\S]*?void this\.loadShare\(\)/.test(detailTs));
check('loadShare 调 getSharePost + hideComment 评论≥3', /const resp = await getSharePost\(this\.postId, this\.shareFrom\)/.test(detailTs) && /hideComment: comments\.length >= 3/.test(detailTs));
check('toLogin 单页模式提示前往小程序', /toLogin\(\) \{[\s\S]*?guardSinglePage\(\)/.test(detailTs) && /请点击右下角“前往小程序”使用完整服务/.test(detailTs));
check('onShow 单页跳过鉴权', /async onShow\(\) \{\s*if \(this\.data\.singlePage\) return;/.test(detailTs));
check('onShareAppMessage 用 buildPostSharePath + addShareTimes', /onShareAppMessage\(\) \{[\s\S]*?void this\.addShareTimes\(\);[\s\S]*?path: buildPostSharePath\(this\.postId\)/.test(detailTs));
check('onShareTimeline 用 buildPostShareQuery + addShareTimes', /onShareTimeline\(\) \{[\s\S]*?void this\.addShareTimes\(\);[\s\S]*?query: buildPostShareQuery\(this\.postId\)/.test(detailTs));
check('addShareTimes 调 countPostShare 并更新 shareActionText', /const r = await countPostShare\(this\.postId\)/.test(detailTs) && /shareActionText: buildShareActionText\(r\.shareCount\)/.test(detailTs));
check('单页交互守卫 guardSinglePage', /guardSinglePage\(\): boolean/.test(detailTs));
check('单页加载失败 loadError 状态 + 重试按钮重调 loadShare', /loadError: true/.test(detailTs) && /retryLoadShare\(\) \{[\s\S]*?void this\.loadShare\(\)/.test(detailTs) && /wx:if="\{\{loadError && !post\}\}"[\s\S]*?bindtap="retryLoadShare"/.test(detailWxml));
check('WXML 授权墙文案「查看全部评论须授权登录」', detailWxml.includes('查看全部评论须授权登录'));
check('WXML 授权墙 wx:if=hideComment + catchtap=toLogin', /wx:if="\{\{hideComment\}\}"[\s\S]*?catchtap="toLogin"/.test(detailWxml));
check('WXML 评论列表 hideComment 时隐藏', /<block wx:if="\{\{!hideComment\}\}">/.test(detailWxml));
check('WXML 单页隐藏评论输入底栏', /class="bar" wx:if="\{\{!singlePage && !likersVisible && !admireSheetVisible && !reportSheetVisible\}\}"/.test(detailWxml));
check('WXML 分享按钮显示分享数（shareActionText）', detailWxml.includes('{{post.shareActionText}}'));
check('WXSS 授权墙按钮样式（主题变量）', /\.comment-login-btn[\s\S]*?var\(--yt-primary/.test(detailWxss));
check('保留 P6/P7 既有能力（排序/长按/点赞墙/人品赞赏/几何隔离）', ['onClickSort', 'onLongPressSort', 'onCommentLongPress', 'openPostAdmire', 'like-wall', 'admire-wall', 'page-body'].every((s) => detailWxml.includes(s) || detailTs.includes(s)));
check('P18-1 授权墙外层 400rpx 裁切 + 底部 250rpx 渐变层胶囊按钮', detailWxml.includes('class="comment-wrapper-hidden"') && detailWxml.includes('class="comment-wrapper-bottom"') && /\.comment-wrapper-hidden \{[\s\S]*?height: 400rpx;[\s\S]*?overflow: hidden/.test(detailWxss) && /\.comment-wrapper-bottom \{[\s\S]*?height: 250rpx;[\s\S]*?linear-gradient/.test(detailWxss) && /\.comment-login-btn \{[\s\S]*?border-radius: 999rpx/.test(detailWxss));

console.log('== 5. 帖子卡分享入口同步 ==');
for (const [name, src] of [
  ['confession/index', confessionListTs],
  ['confession/activity-detail', activityDetailTs],
  ['confession/today-hit', todayHitTs],
  ['confession/topic-detail', topicDetailTs],
]) {
  const shareFn = src.match(/onShareAppMessage\([\s\S]*?\n  \},/)?.[0] ?? '';
  check(`${name}：帖子分享走 buildPostSharePath + countPostShare`, src.includes('buildPostSharePath(id)') && src.includes('countPostShare(id)') && !shareFn.includes('post-detail/index?id=${id}'));
}

console.log('== 6. WXML 合规 ==');
const mustache = [...detailWxml.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((m) => m[1]);
check('WXML 表达式无方法调用（.indexOf/.map/.filter）', !mustache.some((e) => /\.(indexOf|map|filter|includes|join)\(/.test(e)));
check('WXML 表达式无数组/对象字面量（|| [] / { }）', !mustache.some((e) => /\|\|\s*\[/.test(e) || /\{\s*\}/.test(e)));

if (!process.argv.includes('--static')) {
  const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function call(method, p, token, body) {
    const r = await fetch(`${BASE}${p}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let j;
    try {
      j = await r.json();
    } catch {
      j = { _raw: '' };
    }
    return { status: r.status, body: j };
  }
  async function login(code) {
    const r = await call('POST', '/auth/wx-login', null, { code, role: 'user' });
    if (r.body.code !== 0) throw new Error(`login(${code}) failed: ${JSON.stringify(r.body).slice(0, 200)}`);
    return r.body.data;
  }

  try {
    console.log(`\n== 7. 运行时 smoke（${BASE}）==`);
    const sfx = Date.now().toString(36).slice(-6);
    // mock code 前 8 位即 openid，多用户前 8 位必须不同
    const A = await login(`p14a-user-${sfx}`);
    const B = await login(`p14b-user-${sfx}`);
    assertTrue(typeof A.user?.openid === 'string' && A.user.openid.length > 0, '登录返回本人 openid（shareFrom 来源）');

    const circles = await call('GET', '/circles', A.accessToken);
    assertTrue(circles.body.code === 0 && circles.body.data.length > 0, 'GET /circles');
    const circleId = circles.body.data[0].id;

    // 圈子门禁（写路径 getActiveCommunityId，未加入抛 80014）：A/B 先加入默认圈子 cm_default
    for (const [label, user] of [
      ['A', A],
      ['B', B],
    ]) {
      const joinRes = await call('POST', '/community/cm_default/join', user.accessToken, {});
      assertTrue(joinRes.body.code === 0, `${label} 加入默认圈子 cm_default（否则写路径 80014）`);
    }

    const pubRes = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
      content: `smoke p14 分享单页正文 ${sfx}`,
      boardId: 'bd_tg_qushi',
    });
    assertTrue(pubRes.body.code === 0, 'A 发公开帖');
    const postId = pubRes.body.data.id;

    // 未登录公开单页：返回正文 + 脱敏
    const shareGet = await call('GET', `/posts/${postId}/share`);
    assertTrue(shareGet.body.code === 0, '未登录 GET /posts/:id/share 成功');
    assertTrue(shareGet.body.data.post?.content === `smoke p14 分享单页正文 ${sfx}`, '公开单页返回正文');
    assertTrue(shareGet.body.data.post?.authorId === '', '公开单页 authorId 脱敏为空');
    assertTrue(Array.isArray(shareGet.body.data.comments), '公开单页返回 comments 数组');

    // 分享计数：未登录拒绝；登录后自增
    const anonShare = await call('POST', `/posts/${postId}/share`);
    assertTrue(anonShare.body.code === 10001 || anonShare.status === 401, `未登录分享计数拒绝（got ${anonShare.body.code}/${anonShare.status}）`);
    const before = shareGet.body.data.post.shareCount ?? 0;
    const sharePost = await call('POST', `/posts/${postId}/share`, B.accessToken);
    assertTrue(sharePost.body.code === 0, 'B POST /posts/:id/share 成功');
    assertTrue(sharePost.body.data.shareTimesIncrement === 1 && sharePost.body.data.shareCount === before + 1, `分享计数 +1（before=${before} after=${sharePost.body.data?.shareCount}）`);
    const shareGet2 = await call('GET', `/posts/${postId}/share`);
    assertTrue(shareGet2.body.data.post.shareCount === before + 1, '公开单页回读 shareCount 已更新');

    // 3 条评论后公开单页 comments.length >= 3（前端据此显示授权墙）
    for (let i = 1; i <= 3; i += 1) {
      const c = await call('POST', `/posts/${postId}/comments`, B.accessToken, { content: `smoke p14 评论 ${i} ${sfx}` });
      assertTrue(c.body.code === 0, `B 评论 ${i}`);
      await sleep(50);
    }
    const shareGet3 = await call('GET', `/posts/${postId}/share`);
    const pubComments = shareGet3.body.data.comments ?? [];
    assertTrue(pubComments.length >= 3, `公开单页 comments.length=${pubComments.length} >= 3`);
    assertTrue(pubComments.every((c) => c.authorId === ''), '公开单页评论 authorId 脱敏为空');

    // 回复也需脱敏（replies[].authorId === ''）
    const rootCommentId = pubComments[0]?.id;
    assertTrue(!!rootCommentId, '公开单页顶级评论含 id');
    const replyRes = await call('POST', `/posts/${postId}/comments`, A.accessToken, {
      content: `smoke p14 回复 ${sfx}`,
      parentId: rootCommentId,
    });
    assertTrue(replyRes.body.code === 0, 'A 回复 B 的评论');
    const shareGet4 = await call('GET', `/posts/${postId}/share`);
    const replyComments = shareGet4.body.data.comments ?? [];
    const rootWithReplies = replyComments.find((c) => c.id === rootCommentId);
    const replies = rootWithReplies?.replies ?? [];
    assertTrue(replies.length > 0, '公开单页评论 replies 非空');
    assertTrue(replies.every((r) => r.authorId === '' && r.liked === false && r.admired === false), '公开单页 replies[].authorId 脱敏为空');

    // 私密帖不可通过公开单页读取
    const privRes = await call('POST', `/circles/${circleId}/posts`, A.accessToken, {
      content: `smoke p14 私密帖 ${sfx}`,
      boardId: 'bd_tg_qushi',
      visibility: 'PRIVATE',
    });
    assertTrue(privRes.body.code === 0, 'A 发私密帖');
    const privGet = await call('GET', `/posts/${privRes.body.data.id}/share`);
    assertTrue(privGet.body.code === 20003, `私密帖公开单页拒绝 20003（got ${privGet.body.code}）`);
    const privShare = await call('POST', `/posts/${privRes.body.data.id}/share`, B.accessToken);
    assertTrue(privShare.body.code === 20003, `私密帖分享计数拒绝 20003（got ${privShare.body.code}）`);

    // 非 ACTIVE 圈子的公开帖也不可经公开单页读取（visibility 规则含 community.status=ACTIVE）
    const DB = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/yitong';
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient({ datasources: { db: { url: DB } } });
    const disabledCommunityId = `cm_p14_disabled_${sfx}`;
    const disabledPostId = `post_p14_disabled_${sfx}`;
    try {
      await prisma.community.create({
        data: { id: disabledCommunityId, name: `P14 smoke 禁用圈 ${sfx}`, status: 'DISABLED' },
      });
      await prisma.post.create({
        data: {
          id: disabledPostId,
          circleId,
          communityId: disabledCommunityId,
          authorId: A.user.id,
          content: `smoke p14 非活跃圈帖 ${sfx}`,
          images: [],
          status: 'APPROVED',
          visibility: 'PUBLIC',
        },
      });
      const disGet = await call('GET', `/posts/${disabledPostId}/share`);
      assertTrue(disGet.body.code === 20003, `非 ACTIVE 圈帖公开单页拒绝 20003（got ${disGet.body.code}）`);
      const disShare = await call('POST', `/posts/${disabledPostId}/share`, B.accessToken);
      assertTrue(disShare.body.code === 20003, `非 ACTIVE 圈帖分享计数拒绝 20003（got ${disShare.body.code}）`);
    } finally {
      await prisma.post.deleteMany({ where: { id: disabledPostId } });
      await prisma.community.deleteMany({ where: { id: disabledCommunityId } });
      await prisma.$disconnect();
    }

    // 删除后公开单页 20003
    const delRes = await call('DELETE', `/posts/${postId}`, A.accessToken);
    assertTrue(delRes.body.code === 0, 'A 软删帖子');
    const delGet = await call('GET', `/posts/${postId}/share`);
    assertTrue(delGet.body.code === 20003, `已删帖公开单页拒绝 20003（got ${delGet.body.code}）`);

    console.log('\n[P14 smoke] ALL PASSED');
    console.log(
      `清理提示：本 smoke 写入测试数据前缀 smoke p14 / p14a-user / p14b-user（用户、默认圈成员行、帖子、评论、回复、删除/私密帖），测试后需按 AGENTS §10 清理并自验证。postId=${postId} privatePostId=${privRes.body.data.id} sfx=${sfx}`,
    );
  } catch (e) {
    console.error('\n[P14 smoke] STOPPED:', e.message);
    process.exit(1);
  }
}

function assertTrue(cond, msg, extra = '') {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${msg}`);
  } else {
    fail += 1;
    console.error(`  ✗ FAIL: ${msg}${extra ? ` | ${extra}` : ''}`);
  }
}

console.log(`\n[P14 smoke] 静态检查: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
