/* eslint-disable no-console */
/**
 * P6 详情互动对齐（timelineDetail）smoke：静态契约 + 可选运行时端到端。
 *
 * 静态覆盖（默认也跑，不依赖 server）：
 *   - schema/迁移：Comment.image、Comment.deletedAt；迁移目录 20261224150000_post_detail_interaction
 *   - DTO：评论排序 sort 三态 / 评论图片 / 置顶 DTO
 *   - 服务端：三种排序 orderBy；评论图片创建（checkImage + checkText openid）；软删占位；置顶（仅帖子作者+顶级评论+唯一置顶）；
 *     举报评论；马住 post_track（Favorite 扩展 kind，不混入收藏全部）；admin 举报队列支持 comment 目标
 *   - 控制器：comments/:id/top、comments/:id/report、DELETE comments/:id；listComments 透传 sort
 *   - 前端 service：CommentSort / CommentVo.image/deleted / listComments sort / createComment image /
 *     deleteComment / reportComment / setCommentTop / FavoriteTargetType post_track
 *   - 详情页：操作栏「分享/收藏/马住/赞赏/点赞」（赞赏占位保留旧入口）、评论排序+大字号、长按菜单
 *     （回复/复制/赞赏/举报/删除/置顶）、评论图片、LikeWall 头像网格「等 N 位朵友为你点赞」、
 *     几何隔离骨架保留、P3/P4/P1 既有能力保留、WXML 合规（无方法调用/数组对象字面量）
 *
 * 运行时覆盖（需本地 server 已起，dev mock；`--static` 跳过；会写测试数据，见末尾清理提示）：
 *   - 三种排序（hot/time_asc/time_desc）+ 置顶评论排最前
 *   - 非帖子作者置顶拒绝（10003）/ 回复置顶拒绝（20018）
 *   - 评论图片创建与回读；软删占位；举报评论；马住 post_track 与收藏隔离
 *
 * 用法：
 *   node apps/server/scripts/smoke-p6-post-detail-interaction.mjs            # 静态 + 运行时
 *   node apps/server/scripts/smoke-p6-post-detail-interaction.mjs --static   # 仅静态
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const repoRoot = path.resolve(here, '../../..'); // yitong
const miniRoot = path.join(repoRoot, 'apps/user-miniprogram');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

const [
  schemaPrisma,
  migrationSql,
  pinMigrationSql,
  commentsQueryDto,
  createCommentDto,
  confessionTypes,
  confessionService,
  confessionController,
  favoriteDto,
  favoriteService,
  adminService,
  serviceFront,
  favoriteFront,
  detailTs,
  detailWxml,
  detailWxss,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261224150000_post_detail_interaction/migration.sql'),
  read('apps/server/prisma/migrations/20261224160000_comment_pin_source/migration.sql'),
  read('apps/server/src/modules/confession/dto/comments-query.dto.ts'),
  read('apps/server/src/modules/confession/dto/create-comment.dto.ts'),
  read('apps/server/src/modules/confession/types.ts'),
  read('apps/server/src/modules/confession/confession.service.ts'),
  read('apps/server/src/modules/confession/confession.controller.ts'),
  read('apps/server/src/modules/favorite/dto/toggle-favorite.dto.ts'),
  read('apps/server/src/modules/favorite/favorite.service.ts'),
  read('apps/server/src/modules/admin/admin.service.ts'),
  read('apps/user-miniprogram/services/confession.ts'),
  read('apps/user-miniprogram/services/favorite.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.wxml'),
  read('apps/user-miniprogram/pages/post-detail/index.wxss'),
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
check('Comment.image 字段', /image\s+String\?/.test(schemaPrisma.split('model Comment {')[1]?.split('}')[0] ?? ''));
check('Comment.deletedAt 字段（deleted_at）', /deletedAt\s+DateTime\?\s+@map\("deleted_at"\)/.test(schemaPrisma));
check('迁移：ADD COLUMN image', /ALTER TABLE "comments" ADD COLUMN "image" TEXT/.test(migrationSql));
check('迁移：ADD COLUMN deleted_at', /ALTER TABLE "comments" ADD COLUMN "deleted_at" TIMESTAMP\(3\)/.test(migrationSql));
check('迁移：ADD COLUMN pin_source（返工）', /ALTER TABLE "comments" ADD COLUMN "pin_source" TEXT/.test(pinMigrationSql));

console.log('== 2. DTO ==');
check('评论排序枚举 hot/time_asc/time_desc', /COMMENT_SORTS = \['hot', 'time_asc', 'time_desc'\]/.test(commentsQueryDto) && /@IsIn\(COMMENT_SORTS\)/.test(commentsQueryDto));
check('CreateCommentDto.image 可选 + MaxLength', /@IsOptional\(\)[\s\S]*?@IsString\(\)[\s\S]*?@MaxLength\(2048\)[\s\S]*?image\?: string;/.test(createCommentDto));
check('CreateCommentDto 允许纯图片（content 不再强制 MinLength）', !createCommentDto.includes('MinLength'));
check('SetCommentTopDto.pinned 布尔', /class SetCommentTopDto[\s\S]*?@IsBoolean\(\)[\s\S]*?pinned!: boolean;/.test(createCommentDto));

console.log('== 3. 服务端：排序 / 图片 / 软删 / 置顶 / 举报 ==');
check('listComments 接收 sort（默认 hot）', /async listComments\([\s\S]*?sort: CommentSort = 'hot'/.test(confessionService));
check('三种排序 orderBy（time_asc / time_desc / hot 热度）', /sort === 'time_asc'[\s\S]*?createdAt: 'asc'[\s\S]*?sort === 'time_desc'[\s\S]*?createdAt: 'desc'[\s\S]*?likeCount: 'desc'/.test(confessionService));
check('createComment 空内容+无图拒绝 20004', /!dto\.content\.trim\(\) && !image[\s\S]*?20004/.test(confessionService));
check('createComment 评论图片走 checkImage（同步）/异步提交（开关开）', /if \(image && !asyncImageCheck\) \{[\s\S]*?checkImage\(image\)/.test(confessionService) && /submitMediaChecksForBiz/.test(confessionService));
check('createComment 评论文字走 checkText（带 openid）', /this\.moderation\.checkText\(dto\.content, openid\)/.test(confessionService));
check('createComment 写入 image', /data: \{ postId, authorId: uid, content: dto\.content, image, parentId, replyToUserId \}/.test(confessionService));
check('软删评论不可回复（deletedAt: null 过滤）', /where: \{ id: dto\.parentId, postId, deletedAt: null \}/.test(confessionService) && /where: \{ id: replyToId, postId, deletedAt: null \}/.test(confessionService));
check('toCommentVo 透出 image/deleted 并替换已删文案', /image: deleted \? null : \(comment\.image \?\? null\)/.test(confessionService) && /content: deleted \? '该评论已删除' : comment\.content/.test(confessionService) && /deleted,/.test(confessionService));
check('setCommentTop：仅顶级评论（20018）/ 仅帖子作者（10003）/ 唯一置顶事务 + 写 pinSource=manual', /async setCommentTop\(/.test(confessionService) && /20018[\s\S]*?只能置顶顶级评论/.test(confessionService) && /10003[\s\S]*?只有帖子作者可置顶评论/.test(confessionService) && /pinned: true, id: \{ not: commentId \}/.test(confessionService) && /pinSource: pinned \? 'manual' : null/.test(confessionService));
check('错误码 20016 不再出现在 confession（改用 20018）', !/BizException\(20016/.test(confessionService) && /BizException\(20018/.test(confessionService));
check('deleteComment：仅作者 + 软删 + 取消置顶', /async deleteComment\(/.test(confessionService) && /只有评论作者可删除/.test(confessionService) && /deletedAt: new Date\(\), pinned: false/.test(confessionService));
check('reportComment：targetType comment 写 ModerationRecord', /async reportComment\(/.test(confessionService) && /targetType: 'comment'/.test(confessionService));
check('返工：reportComment 过滤已删评论（deletedAt: null）', /where: \{ id: commentId, deletedAt: null \}/.test(confessionService));
check('返工：reportComment 拒绝自举报（20019）与重复 PENDING 举报（20020）', /20019[\s\S]*?不能举报自己的评论/.test(confessionService) && /20020[\s\S]*?已举报该评论/.test(confessionService) && /status: 'PENDING'[\s\S]*?existingReport/.test(confessionService));
check('返工：toggleCommentLike 过滤评论 deletedAt: null', /id: commentId,\s*deletedAt: null[^\n]*\n\s*post: \{/.test(confessionService));
check('返工：refreshHotPins 过滤 deletedAt + 跳过 manual 置顶帖 + 只改非 manual', /async refreshHotPins\(\)[\s\S]*?deletedAt: null[\s\S]*?pinSource: 'manual'[\s\S]*?deletedAt: null[\s\S]*?notManual[\s\S]*?pinSource: 'hot'/.test(confessionService) && /pinSource: null, pinned: false|pinned: false, pinSource: null/.test(confessionService));
check('返工：Comment.pinSource 字段 + 迁移', /pinSource\s+String\?\s+@map\("pin_source"\)/.test(schemaPrisma));
check('CommentVo 类型含 image/deleted', /image: string \| null;[\s\S]*?deleted: boolean;/.test(confessionTypes));

console.log('== 4. 控制器路由 ==');
check('listComments 透传 sort', /listComments\(uid, id, q\.page \?\? 1, q\.pageSize \?\? 20, q\.sort \?\? 'hot'\)/.test(confessionController));
check('POST comments/:id/top', /@Post\('comments\/:id\/top'\)/.test(confessionController));
check('POST comments/:id/report', /@Post\('comments\/:id\/report'\)/.test(confessionController));
check('DELETE comments/:id', /@Delete\('comments\/:id'\)/.test(confessionController));

console.log('== 5. 马住（Favorite 扩展 kind）==');
check('FAVORITE_TARGET_TYPES 含 post_track', /'post_track'\] as const/.test(favoriteDto));
check('马住存在性校验复用帖子', /case 'post':[\s\S]*?case 'post_track':/.test(favoriteService));
check('收藏「全部」排除 post_track', /where\.targetType = \{ notIn: \['post_track', 'board_follow'\] \}/.test(favoriteService));
check('admin 举报队列支持 comment 目标（摘要/详情/权限）', /case 'comment':/.test(adminService) && /byType\('comment'\)/.test(adminService) && /targetType === 'comment'/.test(adminService));
check('返工：resolveReport 评论下架事务分支（软删 + 幂等 count!==1 40004 + 通知评论作者）', /approved && record\.targetType === 'comment' && dto\.takedown === true/.test(adminService) && /data: \{ deletedAt: new Date\(\), pinned: false, pinSource: null \}/.test(adminService) && /评论已删除，请刷新后重试/.test(adminService) && /你的评论已被管理员删除/.test(adminService));

console.log('== 6. 前端 service ==');
check('CommentSort 类型', /export type CommentSort = 'hot' \| 'time_asc' \| 'time_desc'/.test(serviceFront));
check('CommentVo image/deleted', /image\?: string \| null;/.test(serviceFront) && /deleted\?: boolean;/.test(serviceFront));
check('listComments 带 sort 参数', /export function listComments\(postId: string, page = 1, pageSize = 20, sort: CommentSort = 'hot'\)/.test(serviceFront) && /\?page=\$\{page\}&pageSize=\$\{pageSize\}&sort=\$\{sort\}/.test(serviceFront));
check('createComment 支持 image', /opts\?: \{ parentId\?: string; replyToId\?: string; image\?: string \}/.test(serviceFront) && /image: opts\?\.image/.test(serviceFront));
check('deleteComment / reportComment / setCommentTop', ['deleteComment', 'reportComment', 'setCommentTop'].every((fn) => serviceFront.includes(`export function ${fn}(`)));
check('FavoriteTargetType 含 post_track', /'post' \| 'anon_post' \| 'job_post' \| 'post_track'/.test(favoriteFront));

console.log('== 7. 详情页（操作栏 / 排序 / 长按菜单 / 评论图片 / LikeWall） ==');
check('操作栏含分享/收藏/马住/赞赏/点赞', ['op-share', 'onFavorite', 'onTrack', 'openPostAdmire', 'onLike'].every((s) => detailWxml.includes(s)));
check('马住调 post_track（TS）', /toggleFavorite\(\{ targetType: 'post_track', targetId: p\.id \}\)/.test(detailTs));
check('赞赏入口已接入 P7 校园豆赞赏', detailWxml.includes('openPostAdmire') && detailTs.includes('admirePost('));
check('评论排序三种 + 切换重载（返工：请求成功后再一并更新文案与列表，序号防竞态）', detailTs.includes('热门排序') && detailTs.includes('时间正序') && detailTs.includes('时间倒序') && detailTs.includes('reloadComments(') && detailTs.includes('commentSortSeq') && /seq !== this\.commentSortSeq/.test(detailTs) && /commentSort: sort,\s*commentSortText: text/.test(detailTs) && !/setData\(\{ commentSort: chosen\.sort, commentSortText/.test(detailTs));
check('返工：已删顶级评论隐藏/禁用回复入口', /wx:if="\{\{!item\.deleted\}\}" data-parent-id="\{\{item\.id\}\}" data-reply-to-id/.test(detailWxml) && /parent && parent\.deleted/.test(detailTs));
check('返工：listComments hot 排序 id 兜底', /likeCount: 'desc'[\s\S]*?replies: \{ _count: 'desc' \}[\s\S]*?createdAt: 'desc'[\s\S]*?id: 'desc'/.test(confessionService));
check('评论排序切换调用 listComments 带 sort', /listComments\(this\.postId, 1, this\.data\.pageSize, this\.data\.commentSort\)/.test(detailTs));
check('大字号模式（长按排序 + CSS）', detailTs.includes('onLongPressSort') && detailWxml.includes('bigFont') && /\.comments\.big-font \.c-content \{ font-size: 34rpx/.test(detailWxss));
check('长按菜单六项（回复/复制/赞赏/举报/删除/置顶）', ['reply', 'copy', 'admire', 'report', 'delete', 'setTop'].every((k) => detailTs.includes(`{ key: '${k}', label:`) || detailTs.includes(`{ key: '${k}',`)));
check('长按事件绑定（评论 + 回复）', detailWxml.includes('catchlongpress="onCommentLongPress"') && detailWxml.includes('catchlongpress="onReplyLongPress"'));
check('删除仅本人评论（authorId 比对）+ 置顶仅帖子作者顶级评论', /comment\.authorId === myId/.test(detailTs) && /!parent && this\.data\.isAuthor/.test(detailTs));
check('评论置顶/删除/举报调服务端', detailTs.includes('setCommentTop(') && detailTs.includes('deleteComment(') && detailTs.includes('reportComment('));
check('评论图片：选图上传 + 预览 + 提交携带 image', detailTs.includes('chooseCommentImage') && detailTs.includes('uploadImage(file.tempFilePath') && detailTs.includes('previewCommentImage') && /image: image \|\| undefined/.test(detailTs));
check('评论图片 WXML 渲染（顶级 + 回复）', detailWxml.includes('class="c-image"') && detailWxml.includes('class="c-image reply-image"'));
check('LikeWall 头像网格 + 「等 N 位朵友为你点赞」', detailWxml.includes('like-wall-grid') && detailWxml.includes('等 {{post.likeCountText}} 位朵友为你点赞'));
check('LikeWall 网格样式存在', detailWxss.includes('.like-wall-grid') && detailWxss.includes('.like-wall-divider'));
check('评论头「共 N 条评论」+ 排序按钮', detailWxml.includes('共 {{post.commentCount}} 条评论') && detailWxml.includes('class="sort-btn"'));
check('评论软删占位展示（WXML）', detailWxml.includes('该评论已删除'));
check('保留 P3 关闭评论态 + 投票卡 + 几何隔离骨架', detailWxml.includes('作者已关闭评论') && detailWxml.includes('vote-card') && detailWxml.includes('class="page-body"') && /\.bar\s*\{[^}]*display: flex/.test(detailWxss) && !/\.bar\s*\{[^}]*position:\s*fixed/.test(detailWxss));
check('保留 P4 主题根类/订阅', detailWxml.includes('theme-{{theme}} theme-color-{{themeColorName}}') && detailTs.includes('subscribeTheme'));
check('保留 P1 回复分页/锚点/评论点赞', detailTs.includes('loadMoreReplies') && detailTs.includes('locateAnchor') && detailTs.includes('onCommentLike'));
check('保留 P0-31 点赞弹层 / P7 赞赏弹层互斥', /\{\{!singlePage && !likersVisible && !admireSheetVisible && !reportSheetVisible\}\}/.test(detailWxml));
check('详情页 WXML 无方法调用/数组对象字面量', !/\.(indexOf|map|filter|slice|trim|join)\(/.test(detailWxml) && !detailWxml.includes('|| []') && !detailWxml.includes('|| {}'));
check('P18-1 操作栏吸顶非 fixed（sticky/top:0/83rpx/translateZ + 右组 128rpx + 左间距 80rpx）', /\.operate-bar \{[\s\S]*?position: sticky;[\s\S]*?top: 0;[\s\S]*?height: 83rpx/.test(detailWxss) && /\.operate-bar \{[\s\S]*?transform: translateZ\(0\)/.test(detailWxss) && !/\.operate-bar \{[^}]*position:\s*fixed/.test(detailWxss) && /\.op-right \.op-item \{ width: 128rpx/.test(detailWxss) && /\.op-admire \{ margin-left: 80rpx; \}/.test(detailWxss));
check('P18-1 评论右侧竖排点赞盒（54rpx 图标/数字 0 不显示/赞赏同列）', detailWxml.includes('class="c-side"') && /class="like-box[\s\S]*?class="like-icon"[\s\S]*?item\.likeCount > 0[\s\S]*?c-admire/.test(detailWxml) && /\.like-icon \{[\s\S]*?width: 54rpx/.test(detailWxss));
check('P18-1 授权墙裁切容器（400rpx 裁切 + 250rpx 渐变层）', detailWxml.includes('class="comment-wrapper-hidden"') && detailWxml.includes('class="comment-wrapper-bottom"') && /\.comment-wrapper-hidden \{[\s\S]*?height: 400rpx;[\s\S]*?overflow: hidden/.test(detailWxss) && /\.comment-wrapper-bottom \{[\s\S]*?height: 250rpx/.test(detailWxss));
check('P18-1 点赞墙 7 列（68rpx/gap20/padding 60-77-50 + 默认最多 7 头像）', /\.like-wall \{[\s\S]*?padding: 60rpx 77rpx 50rpx/.test(detailWxss) && /\.like-wall-grid \{[\s\S]*?gap: 20rpx/.test(detailWxss) && /\.lw-avatar \{[\s\S]*?width: 68rpx;[\s\S]*?height: 68rpx/.test(detailWxss) && /index < 7/.test(detailWxml));
check('P18-1 操作栏箭头类名 / 楼主 / 千分位 TS 预计算（WXML 零方法调用）', detailTs.includes('buildLikeFields') && detailTs.includes('arrowClass') && detailTs.includes('isPostAuthor') && detailTs.includes('formatCount') && detailWxml.includes('post.arrowClass'));
check('P18-1 浏览并入帖头时间行 + 举报移入帖头右侧', /\{\{post\.timeText\}\} · 浏览 \{\{post\.viewCount\}\}/.test(detailWxml) && /class="header-right"[\s\S]*?report-link[\s\S]*?onReport/.test(detailWxml) && !detailWxml.includes('class="stats"'));
check('P18-1 赞赏弹层版式（预设 4 档一行 + 自定义 120rpx + 确认通栏）', /\.admire-preset \{[\s\S]*?width: 120rpx;/.test(detailWxss) && /\.admire-confirm-btn \{[\s\S]*?border-radius: 0/.test(detailWxss));


console.log(`\n静态断言结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  process.exitCode = 1;
  process.exit(1);
}

if (process.argv.includes('--static')) {
  console.log('（--static：跳过运行时 smoke）');
  process.exit(0);
}

// ===== 运行时端到端（需本地 server 已起，dev mock 模式） =====
const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, msg) {
  if (!cond) {
    console.error('  ✗ FAIL:', msg);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log('  ✓', msg);
}
async function login(code) {
  const r = await fetch(`${BASE}/auth/wx-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, role: 'user' }),
  });
  const j = await r.json();
  if (!r.ok || j.code !== 0) throw new Error(`login(${code}) failed: ${r.status} ${JSON.stringify(j)}`);
  return j.data;
}
async function call(method, p, token, body) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  return { status: r.status, body: j };
}

try {
  console.log(`\n== 8. 运行时 smoke（${BASE}）==`);
  const sfx = Date.now().toString(36).slice(-6);
  // 注意：mock code 前 8 位即 openid，多用户前 8 位必须不同
  const A = await login(`p6a-user-${sfx}`);
  const B = await login(`p6b-user-${sfx}`);
  const C = await login(`p6c-user-${sfx}`);
  const circles = await call('GET', '/circles', A.accessToken);
  assert(circles.body.code === 0, 'GET /circles');

  // A 发帖（B/C 评论）
  const postRes = await call('POST', `/circles/${circles.body.data[0].id}/posts`, A.accessToken, {
    content: `smoke p6 排序帖 ${sfx}`,
    boardId: 'bd_tg_qushi',
  });
  assert(postRes.body.code === 0, 'A 创建帖子');
  const postId = postRes.body.data.id;

  // B/C 共 3 条顶级评论（评论限流 5/min，3 条 OK；顺序 c1<c2<c3）
  const c1 = await call('POST', `/posts/${postId}/comments`, B.accessToken, { content: `p6-c1-${sfx}` });
  assert(c1.body.code === 0, 'B 评论 1');
  const c2 = await call('POST', `/posts/${postId}/comments`, B.accessToken, {
    content: `p6-c2-${sfx}`,
    image: 'https://example.com/p6-comment.jpg',
  });
  assert(c2.body.code === 0 && c2.body.data.image === 'https://example.com/p6-comment.jpg', 'B 评论 2（带图，回读 image）');
  const c3 = await call('POST', `/posts/${postId}/comments`, C.accessToken, { content: `p6-c3-${sfx}` });
  assert(c3.body.code === 0, 'C 评论 3');

  // 给 c1 点 2 个赞、c2 点 1 个赞 → hot 顺序 c1 > c2 > c3
  await call('POST', `/comments/${c1.body.data.id}/like`, B.accessToken);
  await call('POST', `/comments/${c1.body.data.id}/like`, C.accessToken);
  await call('POST', `/comments/${c2.body.data.id}/like`, C.accessToken);

  const sortIds = async (sort) => {
    const r = await call('GET', `/posts/${postId}/comments?page=1&pageSize=20&sort=${sort}`, B.accessToken);
    assert(r.body.code === 0, `listComments sort=${sort}`);
    return r.body.data.list.map((x) => x.id);
  };
  const hotIds = await sortIds('hot');
  assert(hotIds[0] === c1.body.data.id, 'hot 排序首条 = 点赞最多的 c1');
  const ascIds = await sortIds('time_asc');
  assert(
    ascIds.join(',') === [c1.body.data.id, c2.body.data.id, c3.body.data.id].join(','),
    'time_asc 正序 c1,c2,c3',
  );
  const descIds = await sortIds('time_desc');
  assert(
    descIds.join(',') === [c3.body.data.id, c2.body.data.id, c1.body.data.id].join(','),
    'time_desc 倒序 c3,c2,c1',
  );

  // 置顶：非作者 B 置顶 → 10003；回复置顶 → 20018；作者 A 置顶 c3 后三种排序 c3 均排最前
  const forbidden = await call('POST', `/comments/${c1.body.data.id}/top`, B.accessToken, { pinned: true });
  assert(forbidden.body.code === 10003, `非帖子作者置顶拒绝 10003（got ${forbidden.body.code}）`);
  const replyRes = await call('POST', `/posts/${postId}/comments`, B.accessToken, {
    content: `p6-r-${sfx}`,
    parentId: c1.body.data.id,
  });
  assert(replyRes.body.code === 0, 'B 回复 c1');
  const replyTop = await call('POST', `/comments/${replyRes.body.data.id}/top`, A.accessToken, { pinned: true });
  assert(replyTop.body.code === 20018, `回复置顶拒绝 20018（got ${replyTop.body.code}）`);
  const topRes = await call('POST', `/comments/${c3.body.data.id}/top`, A.accessToken, { pinned: true });
  assert(topRes.body.code === 0 && topRes.body.data.pinned === true, '作者 A 置顶 c3');
  for (const sort of ['hot', 'time_asc', 'time_desc']) {
    const ids = await sortIds(sort);
    assert(ids[0] === c3.body.data.id, `${sort} 排序置顶评论 c3 排最前`);
  }
  const untop = await call('POST', `/comments/${c3.body.data.id}/top`, A.accessToken, { pinned: false });
  assert(untop.body.code === 0 && untop.body.data.pinned === false, '作者 A 取消置顶 c3');

  // 举报评论 → 成功；自举报拒绝 20019；重复 PENDING 举报拒绝 20020；删除他人评论拒绝 10003；删除自己的评论 → 占位
  const report = await call('POST', `/comments/${c2.body.data.id}/report`, C.accessToken, { reason: 'smoke 举报' });
  assert(report.body.code === 0 && report.body.data.reported === true, '举报评论成功');
  const reportDup = await call('POST', `/comments/${c2.body.data.id}/report`, C.accessToken, { reason: 'smoke 重复举报' });
  assert(reportDup.body.code === 20020, `重复举报拒绝 20020（got ${reportDup.body.code}）`);
  const reportSelf = await call('POST', `/comments/${c2.body.data.id}/report`, B.accessToken, { reason: 'smoke 自举报' });
  assert(reportSelf.body.code === 20019, `举报自己的评论拒绝 20019（got ${reportSelf.body.code}）`);
  const delOther = await call('DELETE', `/comments/${c2.body.data.id}`, C.accessToken);
  assert(delOther.body.code === 10003, `删除他人评论拒绝 10003（got ${delOther.body.code}）`);
  const delOwn = await call('DELETE', `/comments/${c2.body.data.id}`, B.accessToken);
  assert(delOwn.body.code === 0 && delOwn.body.data.deleted === true, '删除自己的评论');
  const afterDel = await call('GET', `/posts/${postId}/comments?page=1&pageSize=20&sort=time_desc`, B.accessToken);
  const deletedOne = afterDel.body.data.list.find((x) => x.id === c2.body.data.id);
  assert(deletedOne && deletedOne.deleted === true && deletedOne.content === '该评论已删除' && deletedOne.image === null, '软删占位（deleted=true / 文案替换 / 图片清空）');
  const reportDeleted = await call('POST', `/comments/${c2.body.data.id}/report`, C.accessToken, { reason: 'smoke 已删举报' });
  assert(reportDeleted.body.code === 20005, `举报已删评论拒绝 20005（got ${reportDeleted.body.code}）`);
  const likeDeleted = await call('POST', `/comments/${c2.body.data.id}/like`, C.accessToken);
  assert(likeDeleted.body.code === 20005, `点赞已删评论拒绝 20005（got ${likeDeleted.body.code}）`);

  // 马住 post_track：toggle → true；check → true；收藏「全部」不混入；取消
  const trackOn = await call('POST', '/favorites', B.accessToken, { targetType: 'post_track', targetId: postId });
  assert(trackOn.body.code === 0 && trackOn.body.data.favorited === true, '马住 post_track toggle on');
  const trackCheck = await call('GET', `/favorites/check?targetType=post_track&targetId=${postId}`, B.accessToken);
  assert(trackCheck.body.code === 0 && trackCheck.body.data.favorited === true, '马住 check=true');
  const favAll = await call('GET', '/favorites?page=1&pageSize=50', B.accessToken);
  assert(favAll.body.code === 0 && !favAll.body.data.list.some((f) => f.targetType === 'post_track'), '收藏「全部」不混入马住');
  const trackOff = await call('POST', '/favorites', B.accessToken, { targetType: 'post_track', targetId: postId });
  assert(trackOff.body.code === 0 && trackOff.body.data.favorited === false, '取消马住');

  console.log('\n[P6 smoke] ALL PASSED');
  console.log('清理提示：本 smoke 写入的测试数据前缀为 smoke p6 / p6-*（用户 p6a/p6b/p6c-user-*、帖子、评论、回复、点赞、举报记录 moderation_records(comment)），测试后需按 AGENTS §10 清理。');
} catch (e) {
  console.error('\n[P6 smoke] STOPPED:', e.message);
  process.exit(1);
}
