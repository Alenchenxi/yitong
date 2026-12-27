/* eslint-disable no-console */
/**
 * P26 W2 静态契约 smoke：树洞评论级赞赏 + 评论头/三态排序 + 岗位详情企业信息卡/主按钮态 + job-card + 报名授权手机号。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p26-treehole-job-ui.mjs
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

// ===== 1. schema / migration / prisma client =====
const schema = read(serverRoot, 'prisma/schema.prisma');
const modelStart = schema.indexOf('model AnonCommentReward {');
assert.ok(modelStart > 0, 'schema 含 AnonCommentReward model');
const modelBlock = schema.slice(modelStart, schema.indexOf('\n}', modelStart));
for (const field of ['commentId', 'payerAnonId', 'amount', 'requestId', 'createdAt']) {
  assert.match(modelBlock, new RegExp(`\\b${field}\\b`), `AnonCommentReward 含 ${field}`);
}
assert.match(modelBlock, /@@map\("anon_comment_rewards"\)/, '表名 anon_comment_rewards');
assert.match(modelBlock, /@@unique\(\[commentId, payerAnonId, requestId\]\)/, '幂等唯一键');
assert.doesNotMatch(modelBlock, /^\s*(userId|uid|openid|authorId)\s/m, 'AnonCommentReward 匿名红线：0 真实 uid/openid');

const migrationRel = 'prisma/migrations/20261227160000_p26_comment_reward/migration.sql';
assert.ok(exists(serverRoot, migrationRel), 'P26 迁移目录存在');
const migration = read(serverRoot, migrationRel);
assert.match(migration, /CREATE TABLE "anon_comment_rewards"/, '迁移建表 anon_comment_rewards');
assert.match(migration, /ON DELETE CASCADE/, '迁移外键级联删除');
const prismaClientDts = path.resolve(
  serverRoot,
  '../../node_modules/.pnpm/@prisma+client@5.22.0_prisma@5.22.0/node_modules/.prisma/client/index.d.ts',
);
if (existsSync(prismaClientDts)) {
  assert.ok(readFileSync(prismaClientDts, 'utf8').includes('anonCommentReward'), 'prisma client 已重新生成含 AnonCommentReward');
}

// ===== 2. 后端接口 / 服务 / 匿名红线 =====
const controller = read(serverRoot, 'src/modules/treehole/treehole.controller.ts');
assert.match(controller, /@Get\('comments\/:id\/admire'\)/, 'GET /treehole/comments/:id/admire');
assert.match(controller, /@Post\('comments\/:id\/admire'\)/, 'POST /treehole/comments/:id/admire');
assert.match(controller, /getAnonCommentAdmireInfo\(anonId, id\)/, 'controller 调 getAnonCommentAdmireInfo');
assert.match(controller, /admireAnonComment\(anonId, id, dto\.amount, dto\.requestId\)/, 'controller 调 admireAnonComment');

const service = read(serverRoot, 'src/modules/treehole/treehole.service.ts');
assert.match(service, /async getAnonCommentAdmireInfo\(/, 'TreeholeService.getAnonCommentAdmireInfo');
assert.match(service, /async admireAnonComment\(/, 'TreeholeService.admireAnonComment');
assert.match(service, /ADMIRE_BIZ_TYPE\.ANON_COMMENT/, '评论赞赏流水 bizType=ANON_COMMENT');
assert.match(service, /admire_anon_comment:/, '评论赞赏幂等键独立命名空间');
assert.match(service, /不能给自己赞赏/, '禁自赏 81006');
assert.match(service, /ADMIRE_INSUFFICIENT_MESSAGE/, '余额不足 81001 文案');
assert.match(service, /actorAnonymous: true/, '评论赞赏通知匿名来源');
assert.match(service, /NotificationType\.COMMENT_REWARD/, '评论赞赏通知类型 comment_reward');
const commentRewardFn = service.slice(
  service.indexOf('async admireAnonComment('),
  service.indexOf('private async getAnonCommentAdmireStats('),
);
assert.match(
  commentRewardFn,
  /anonCommentReward\.create\(\{\s*data: \{ commentId: comment\.id, payerAnonId: anonId, amount: paidAmount, requestId: rid \}/,
  'AnonCommentReward 落库仅 commentId/payerAnonId(anonId)/amount/requestId',
);
assert.match(service, /sort === 'time_asc'/, 'P26 评论排序支持 time_asc');
assert.match(service, /sort: 'hot' \| 'latest' \| 'time_asc' \| 'time_desc' = 'latest'/, '后端三态排序 + latest 兼容');

const dto = read(serverRoot, 'src/modules/treehole/dto/anon-comments-query.dto.ts');
assert.match(dto, /ANON_COMMENT_SORTS = \['hot', 'latest', 'time_asc', 'time_desc'\]/, 'DTO 接受三态 + latest');
const commentDto = read(serverRoot, 'src/modules/treehole/dto/admire-anon-comment.dto.ts');
assert.match(commentDto, /class AdmireAnonCommentDto/, 'AdmireAnonCommentDto 存在');
assert.match(commentDto, /@Max\(999999\)/, '金额上限 999999');

const types = read(serverRoot, 'src/modules/treehole/types.ts');
assert.match(types, /AnonCommentAdmireInfoVo/, 'AnonCommentAdmireInfoVo 类型');
assert.match(types, /AnonCommentAdmireResultVo/, 'AnonCommentAdmireResultVo 类型');
const commentVoBlock = types.slice(types.indexOf('export interface AnonCommentVo'));
for (const field of ['admireCount', 'admireTotal', 'admired']) {
  assert.match(commentVoBlock, new RegExp(`\\b${field}\\b`), `AnonCommentVo 含 ${field}`);
}
assert.doesNotMatch(commentVoBlock, /^\s*(authorId|userId|uid|openid)\??:/m, 'AnonCommentVo 匿名红线');

const pointsConst = read(serverRoot, 'src/modules/points/points.constants.ts');
assert.match(pointsConst, /ANON_COMMENT: 'admire_anon_comment'/, 'points 常量新增 ANON_COMMENT');

const spec = read(serverRoot, 'test/treehole/anon-post-extra.spec.ts');
assert.match(spec, /P26 树洞匿名评论赞赏/, '单测覆盖 P26 评论赞赏');
for (const keyword of ['幂等', '余额不足', '禁止自赏', 'comment_reward', 'time_asc']) {
  assert.ok(spec.includes(keyword), `单测覆盖 ${keyword}`);
}

// ===== 3. 小程序服务层 =====
const api = read(miniRoot, 'services/treehole.ts');
assert.match(api, /export function getAnonCommentAdmireInfo/, 'services/treehole 封装 getAnonCommentAdmireInfo');
assert.match(api, /export function admireAnonComment/, 'services/treehole 封装 admireAnonComment');
assert.match(api, /\/treehole\/comments\/\$\{encodeURIComponent\(commentId\)\}\/admire/, '评论赞赏接口路径');
assert.match(api, /admireCount: number;/, 'AnonCommentVo 含 admireCount');
assert.match(api, /AnonCommentSort = 'hot' \| 'latest' \| 'time_asc' \| 'time_desc'/, '前端排序类型三态');

// ===== 4. 树洞详情：评论头/三态排序/评论赞赏 UI =====
const thTs = read(miniRoot, 'pages/treehole/detail/index.ts');
const thWxml = read(miniRoot, 'pages/treehole/detail/index.wxml');
const thWxss = read(miniRoot, 'pages/treehole/detail/index.wxss');
assert.match(thTs, /openCommentAdmire\(/, '树洞详情评论赞赏入口');
assert.match(thTs, /confirmCommentAdmire\(/, '树洞详情评论赞赏确认');
assert.match(thTs, /openCommentAdmireWall\(/, '树洞详情评论赞赏名单');
assert.match(thTs, /admireAnonComment\(commentId, amount, this\.commentAdmireRequestId\)/, '评论赞赏调用服务层+幂等键');
assert.match(thTs, /getAnonCommentAdmireInfo\(commentId\)/, '评论赞赏信息拉取');
assert.match(thTs, /sort !== 'hot' && sort !== 'time_asc' && sort !== 'time_desc'/, '排序切换三态校验');
assert.doesNotMatch(thTs, /authorId/, '树洞详情不引入真实 authorId');
assert.match(thWxml, /共 \{\{post\.commentCount\}\} 条评论/, '树洞评论头 共 N 条评论');
assert.match(thWxml, /data-sort="hot"[\s\S]*?热门[\s\S]*?data-sort="time_asc"[\s\S]*?正序[\s\S]*?data-sort="time_desc"[\s\S]*?倒序/, '树洞排序三态 热门/正序/倒序');
assert.match(thWxml, /catchtap="openCommentAdmire"/, '评论行赞赏按钮');
assert.match(thWxml, /catchtap="openCommentAdmireWall"/, '评论行赞赏名单入口');
assert.match(thWxml, /commentAdmireSheetVisible/, '评论赞赏弹层');
assert.match(thWxml, /commentAdmireWallVisible/, '评论赞赏名单面板');
assert.match(thWxml, /回复: \{\{reply\.nickname\}\}/, '回复条文案对齐 回复: 昵称');
assert.match(thWxml, /placeholder="\{\{reply \? '回复: ' \+ reply\.nickname : '写下你的评论…'\}\}"/, '输入占位对齐 回复: 昵称');
assert.match(thWxml, /展开 ' \+ item\.replyCount \+ ' 条回复/, '展开回复文案对齐');
assert.match(thWxml, /回复 \{\{r\.replyToName\}\}/, '回复对象展示对齐（无 @）');
assert.match(thWxss, /\.c-admire-strip/, '评论赞赏数/名单条样式');
assert.match(thWxss, /\.theme-dark[^{]*\.c-admire/, '评论赞赏暗色样式');
assert.ok(!/position:\s*fixed/.test(thWxss), '树洞详情保持几何隔离（无 fixed）');
assert.match(thWxml, /class="admire-panel" wx:if="\{\{post && commentAdmireSheetVisible && !reportSheetVisible\}\}"/, '评论赞赏面板避让举报弹层');
assert.match(thWxml, /!admireSheetVisible && !admireWallVisible && !commentAdmireSheetVisible && !commentAdmireWallVisible/, '评论赞赏面板打开时隐藏底栏');
for (const [name, src] of [
  ['pages/treehole/detail/index.wxml', thWxml],
  ['pages/treehole/detail/index.wxss', thWxss],
]) {
  assert.doesNotMatch(src, /\.(png|jpe?g|gif|webp|svg)/i, `${name} 不得新增图片`);
}

// ===== 5. 表白墙 post-detail 评论头/三态/文案 =====
const pdWxml = read(miniRoot, 'pages/post-detail/index.wxml');
assert.match(pdWxml, /共 \{\{post\.commentCount\}\} 条评论/, '表白墙评论头 共 N 条评论');
assert.match(pdWxml, /回复: \{\{reply\.nickname\}\}/, '表白墙回复条文案对齐');
assert.match(pdWxml, /placeholder="\{\{reply \? '回复: ' \+ reply\.nickname :/, '表白墙输入占位对齐');
assert.match(pdWxml, /展开 ' \+ item\.replyCount \+ ' 条回复/, '表白墙展开回复文案对齐');
const pdTs = read(miniRoot, 'pages/post-detail/index.ts');
for (const sort of ["sort: 'hot'", "sort: 'time_asc'", "sort: 'time_desc'", "label: '热门排序'", "label: '时间正序'", "label: '时间倒序'"]) {
  assert.ok(pdTs.includes(sort), `表白墙三态排序 ${sort}`);
}

// ===== 6. 岗位详情：企业信息卡 + 底部主按钮态 =====
const jobDetailTs = read(miniRoot, 'pages/job/detail/index.ts');
const jobDetailWxml = read(miniRoot, 'pages/job/detail/index.wxml');
const jobDetailWxss = read(miniRoot, 'pages/job/detail/index.wxss');
assert.match(jobDetailWxml, /company-card/, '岗位详情企业信息卡');
assert.match(jobDetailWxml, /company-logo-ph/, '企业 logo 字符占位');
assert.match(jobDetailWxml, /<map[\s\S]*markers="\{\{mapMarkers\}\}"/, '企业信息地图（现有坐标）');
assert.match(jobDetailWxml, /otherJobs\.length > 0/, '其他在招岗位按数据展示');
assert.match(jobDetailTs, /listJobPosts\(\{ merchantId: post\.merchantId \}\)/, 'P27 其他在招岗位按 merchantId 查询');
assert.match(jobDetailTs, /openLocation\(\)/, '地图点击打开定位');
assert.match(jobDetailTs, /companyInitial:/, '企业 logo 字符占位计算');
assert.match(jobDetailWxml, /post\.myApplication\.conversationId \? '聊一聊' : '已投递'/, '底部主按钮 聊一聊/已投递 状态');
assert.match(jobDetailWxml, /: '立即报名'/, '底部主按钮 立即报名');
assert.match(jobDetailWxml, /请联系发布方报名/, 'CONTACT_ONLY 联系提示保留');
assert.match(jobDetailWxml, /bindtap="apply"/, '主按钮仍走 apply（job/chat 跳转）');
assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(jobDetailWxss), 'job/detail wxss 不得硬编码 hex');
assert.ok(!/position:\s*fixed/.test(jobDetailWxss.match(/\.bottom-bar\s*\{[^}]*\}/)?.[0] ?? ''), '底部操作栏保持几何隔离');

// ===== 7. job-card：logo/作者头像/城市/标签 =====
const cardTs = read(miniRoot, 'components/job-card/job-card.ts');
const cardWxml = read(miniRoot, 'components/job-card/job-card.wxml');
const cardWxss = read(miniRoot, 'components/job-card/job-card.wxss');
assert.match(cardWxml, /logo-ph/, 'job-card logo 字符占位');
assert.match(cardWxml, /meta\.logoUrl/, 'job-card 有 logo 用图');
assert.match(cardWxml, /author-avatar/, 'job-card 作者头像');
assert.match(cardWxml, /author-avatar-ph/, 'job-card 作者头像字符占位');
assert.match(cardWxml, /meta\.cityText/, 'job-card 城市');
assert.match(cardWxml, /bd-settlement|meta\.settlementLabel/, 'job-card 标签');
assert.match(cardWxml, /job\.distance != null/, 'job-card 距离展示保留');
assert.match(cardWxml, /平台发布/, 'job-card 平台发布保留');
assert.match(cardTs, /JOB_CATEGORY_LABELS|SETTLEMENT_LABELS/, 'job-card 复用现有分类/结算标签');
assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(cardWxss), 'job-card wxss 不得硬编码 hex');

// ===== 8. job/apply：授权查看手机号 =====
const applyTs = read(miniRoot, 'pages/job/apply/index.ts');
const applyWxml = read(miniRoot, 'pages/job/apply/index.wxml');
assert.match(applyWxml, /授权查看手机号/, '报名页授权查看手机号勾选');
assert.match(applyWxml, /bindtap="togglePhoneAuthorized"/, '授权勾选交互');
assert.match(applyTs, /phoneAuthorized: false/, '授权状态默认未勾选');
assert.match(applyTs, /if \(!this\.data\.phoneAuthorized\)/, '未勾选授权禁止提交');
assert.match(applyTs, /togglePhoneAuthorized\(\)/, '授权切换方法');
const applyCall = applyTs.slice(applyTs.indexOf('applyJob(this.data.postId'), applyTs.indexOf('const refreshedPost'));
assert.match(applyCall, /phoneAuth: this\.data\.phoneAuthorized/, 'P27 报名提交携带 phoneAuth（对应授权勾选）');

// ===== 9. 前端 services/job 展示字段补齐 =====
const jobService = read(miniRoot, 'services/job.ts');
assert.match(jobService, /locationCity\?: string \| null;/, 'JobPostVo 补 locationCity 展示字段');
assert.match(jobService, /locationLng\?: number \| null;/, 'JobPostVo 补 locationLng 展示字段');

// ===== 10. WXML 平衡/洁净 =====
for (const [name, src] of [
  ['pages/treehole/detail/index.wxml', thWxml],
  ['pages/post-detail/index.wxml', pdWxml],
  ['pages/job/detail/index.wxml', jobDetailWxml],
  ['components/job-card/job-card.wxml', cardWxml],
  ['pages/job/apply/index.wxml', applyWxml],
]) {
  assertBalancedWxml(name, src);
  assertWxmlClean(name, src);
}

console.log('smoke-p26-treehole-job-ui: ALL PASS');
