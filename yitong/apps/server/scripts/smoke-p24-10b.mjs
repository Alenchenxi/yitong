/* eslint-disable no-console */
/**
 * P24-10 批次2（秘密校园评论互动：二级回复 / 图片 / 排序 / 软删 / 举报）静态契约 smoke。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p24-10b.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const miniRoot = path.resolve(here, '../../user-miniprogram');
const read = (root, rel) => readFileSync(path.join(root, rel), 'utf8');
const exists = (root, rel) => existsSync(path.join(root, rel));

// ===== 1. schema / migration / prisma client 生成产物 =====
const schema = read(serverRoot, 'prisma/schema.prisma');
const modelStart = schema.indexOf('model AnonComment {');
const modelEnd = schema.indexOf('\n}', modelStart);
const anonCommentModel = schema.slice(modelStart, modelEnd);
for (const field of ['parentId', 'replyToAnonId', 'images', 'deletedAt', 'PostId']) {
  if (field === 'PostId') continue;
  assert.match(anonCommentModel, new RegExp(`\\b${field}\\b`), `AnonComment 含 ${field}`);
}
assert.match(anonCommentModel, /@@map\("anon_comments"\)/, '保留 anon_comments 表名');
assert.match(anonCommentModel, /@@index\(\[postId, parentId, createdAt\]\)/, '顶层+回复查询索引');
// 匿名红线：AnonComment 模型不得出现真实用户字段
assert.doesNotMatch(anonCommentModel, /^\s*(userId|uid|openid|authorId)\s/m, 'AnonComment 0 真实 uid/openid');

const migration = read(serverRoot, 'prisma/migrations/20261227120000_p24_treehole_comments/migration.sql');
for (const col of ['parent_id', 'reply_to_anon_id', 'images', 'deleted_at']) {
  assert.match(migration, new RegExp(`"${col}"`), `迁移含 ${col}`);
}

// ===== 2. 后端接口 / 服务 =====
const controller = read(serverRoot, 'src/modules/treehole/treehole.controller.ts');
assert.match(controller, /@Post\('posts\/:id\/comments'\)/, '发布评论路由');
assert.match(controller, /@Get\('posts\/:id\/comments'\)/, '评论列表路由');
assert.match(controller, /@Get\('posts\/:id\/comments\/:commentId\/replies'\)/, '回复分页路由');
assert.match(controller, /@Delete\('comments\/:id'\)/, '删除评论路由');
assert.match(controller, /@Post\('comments\/:id\/report'\)/, '举报评论路由');
assert.match(controller, /this\.treehole\.createComment\(anonId, id, dto\)/, 'createComment 传完整 dto');
assert.match(controller, /q\.sort \?\? 'latest'/, '评论列表支持 sort，默认 latest 兼容旧行为');
assert.match(controller, /reportComment\(anonId, id, reason\)/, '举报评论经统一原因解析');

const service = read(serverRoot, 'src/modules/treehole/treehole.service.ts');
assert.match(service, /async createComment\(/, 'TreeholeService.createComment');
assert.match(service, /async listComments\(/, 'TreeholeService.listComments');
assert.match(service, /async listCommentReplies\(/, 'TreeholeService.listCommentReplies');
assert.match(service, /async deleteComment\(/, 'TreeholeService.deleteComment');
assert.match(service, /async reportComment\(/, 'TreeholeService.reportComment');
assert.match(service, /sort === 'hot'/, 'hot 排序：点赞优先');
assert.match(service, /parentId: null, deletedAt: null/, '父评论必须为未删顶层评论');
assert.match(service, /replyToAnonId = target\.anonId/, '回复对象记 anonId（0 uid）');
assert.match(service, /content: deleted \? '该评论已删除' : c\.content/, '软删占位文案');
assert.match(service, /deletedAt: new Date\(\)/, '评论删除写 deletedAt 软删');
assert.match(service, /targetType: 'anon-comment'/, '举报评论写入 anon-comment 举报记录');
assert.match(service, /checkImage\(url\)/, '评论图片逐张内容安全');
assert.match(service, /checkText\(content, ownerOpenid\)/, '评论文本内容安全带 openid');
assert.match(service, /moderationRecord\.findFirst\(\{[\s\S]*?targetType: 'anon-comment'[\s\S]*?status: 'PENDING'/, '重复举报拦截');
// 匿名红线：举报记录 reporterId 为 anonId，不写真实 uid/userId
const reportFn = service.slice(service.indexOf('async reportComment('), service.indexOf('async incrementViewCount'));
assert.doesNotMatch(reportFn, /\buserId\b|\buid\b/, 'reportComment 不落真实 uid');

const dto = read(serverRoot, 'src/modules/treehole/dto/create-anon-comment.dto.ts');
assert.match(dto, /images\?: string\[\]/, '评论图片入参');
assert.match(dto, /parentId\?: string/, '回复父评论入参');
assert.match(dto, /replyToId\?: string/, '回复目标入参');
assert.match(dto, /ArrayMaxSize\(9\)/, '评论图片 ≤9');

const types = read(serverRoot, 'src/modules/treehole/types.ts');
for (const field of ['images', 'parentId', 'replyToAnonId', 'replyToNickname', 'deleted', 'replies', 'replyCount']) {
  assert.match(types, new RegExp(`\\b${field}\\b`), `AnonCommentVo 含 ${field}`);
}
const commentVoBlock = types.slice(types.indexOf('export interface AnonCommentVo'));
assert.doesNotMatch(commentVoBlock, /^\s*(authorId|userId|uid|openid)\??:/m, 'AnonCommentVo 匿名红线');

// ===== 3. 管理端举报队列 =====
const admin = read(serverRoot, 'src/modules/admin/admin.service.ts');
assert.match(admin, /case 'anon-comment'/, '举报详情支持 anon-comment');
assert.match(admin, /byType\('anon-comment'\)/, '举报列表摘要支持 anon-comment');
assert.match(admin, /targetType === 'anon-comment' && dto\.takedown === true/, '举报成立可下架 anon-comment');
assert.match(admin, /tx\.anonComment\.updateMany\(\{[\s\S]*?deletedAt: new Date\(\)/, '管理端下架为软删占位');
assert.match(admin, /targetType === 'anon-comment'[\s\S]*?assertModerationTarget/, '非平台管理员按内容归属校验权限');
assert.match(admin, /notify anon comment takedown/, '下架通知匿名作者（经 AnonymousProfile 服务端解析）');

// ===== 4. 前端 services + 详情页 =====
const api = read(miniRoot, 'services/treehole.ts');
for (const fn of [
  'listAnonCommentReplies',
  'deleteAnonComment',
  'reportAnonComment',
]) {
  assert.match(api, new RegExp(`export function ${fn}`), `services/treehole 封装 ${fn}`);
}
assert.match(api, /sort: AnonCommentSort = 'latest'/, 'listAnonComments 支持排序参数');
assert.match(api, /opts\?: \{ images\?: string\[\]; parentId\?: string; replyToId\?: string \}/, 'createAnonComment 支持图片/回复');

const detailTs = read(miniRoot, 'pages/treehole/detail/index.ts');
const detailWxml = read(miniRoot, 'pages/treehole/detail/index.wxml');
const detailWxss = read(miniRoot, 'pages/treehole/detail/index.wxss');
assert.match(detailTs, /listAnonCommentReplies\(/, '详情加载回复分页');
assert.match(detailTs, /createAnonComment\(this\.data\.id, text, \{[\s\S]*?images: urls[\s\S]*?parentId: reply\?\.parentId/, '发布评论带图片与回复目标');
assert.match(detailTs, /uploadImages\(images, 'anon'\)/, '评论图片复用 anon 上传命名空间');
assert.match(detailTs, /deleteAnonComment\(id\)/, '详情删除评论调用');
assert.match(detailTs, /reportAnonComment\(pending\.commentId, e\.detail\)/, '详情举报评论调用');
assert.match(detailTs, /onSwitchSort\(/, '详情排序切换');
assert.match(detailTs, /chooseCommentImages\(/, '详情选择评论图片');
assert.match(detailTs, /MAX_COMMENT_IMAGES = 9/, '评论图片上限 9');
assert.match(detailTs, /previewCommentImage\(e: WechatMiniprogram\.TouchEvent\)/, '评论图片预览');
assert.match(detailTs, /onCommentLike\([\s\S]*?findComment\(id\)/, '评论点赞支持顶层/回复');
// 匿名红线：详情页不引入真实 authorId
assert.doesNotMatch(detailTs, /authorId/, '树洞详情不引入真实 authorId 字段');

assert.match(detailWxml, /catchtap="onSwitchSort"/, 'WXML 排序切换入口');
assert.match(detailWxml, /catchtap="onLoadReplies"/, 'WXML 展开回复入口');
assert.match(detailWxml, /catchtap="startReply"/, 'WXML 回复入口');
assert.match(detailWxml, /catchtap="onReportComment"/, 'WXML 举报评论入口');
assert.match(detailWxml, /catchtap="onDeleteComment"/, 'WXML 删除评论入口');
assert.match(detailWxml, /catchtap="chooseCommentImages"/, 'WXML 选择评论图片入口');
assert.match(detailWxml, /catchtap="previewCommentImage"/, 'WXML 评论图片预览');
assert.match(detailWxml, /c-deleted/, 'WXML 软删占位展示');
assert.match(detailWxml, /回复 \{\{r\.replyToName\}\}/, 'WXML 回复对象展示（P26 对齐逆向无 @ 前缀）');
assert.match(detailWxml, /class="bar" wx:if="\{\{post && !reportSheetVisible\}\}"/, '保留底栏显隐契约');
assert.match(detailWxml, /disabled="\{\{!commentText \|\| sendingComment\}\}"/, '保留发送按钮禁用逻辑');
assert.ok(!/position:\s*fixed/.test(detailWxss), '保持几何隔离骨架（无 fixed）');
assert.match(detailWxss, /\.c-images\s*\{[^}]*grid-template-columns:\s*repeat\(3, 1fr\)/s, '评论九宫格图片布局');
assert.match(detailWxss, /\.theme-dark/, '暗色主题适配');
// WXML 零方法调用 / 零数组对象字面量
assert.ok(!/\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(detailWxml), 'WXML 不得方法调用');
assert.ok(!detailWxml.includes('|| []') && !detailWxml.includes('|| {}'), 'WXML 不得数组/对象字面量');

// ===== 5. 单测存在 =====
assert.ok(exists(serverRoot, 'test/treehole/anon-comment-interactions.spec.ts'), '树洞评论互动单测存在');
assert.ok(exists(serverRoot, 'test/admin/anon-comment-report.spec.ts'), '管理端 anon-comment 举报单测存在');

console.log('smoke-p24-10b: ALL PASS');
