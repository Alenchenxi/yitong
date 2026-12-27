/* eslint-disable no-console */
/**
 * P24 树洞开放评论 + 匿名帖校园豆赞赏（allowComment / 匿名赞赏）静态契约 smoke。
 * 纯静态断言：不起 server、不连库、不碰 .env。
 *
 * 用法：node apps/server/scripts/smoke-p24-treehole-extra.mjs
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

// ===== 1. schema + migration =====
const schema = read(serverRoot, 'prisma/schema.prisma');
const anonPostBlock = schema.slice(
  schema.indexOf('model AnonymousPost {'),
  schema.indexOf('\n}', schema.indexOf('model AnonymousPost {')) + 2,
);
assert.match(anonPostBlock, /allowComment\s+Boolean\s+@default\(true\)\s+@map\("allow_comment"\)/, 'AnonymousPost.allowComment 默认 true');
assert.match(anonPostBlock, /rewards\s+AnonPostReward\[\]/, 'AnonymousPost 关联 AnonPostReward');
const rewardModelStart = schema.indexOf('model AnonPostReward {');
assert.ok(rewardModelStart > 0, '新增 AnonPostReward 模型');
const rewardBlock = schema.slice(rewardModelStart, schema.indexOf('\n}', rewardModelStart) + 2);
assert.match(rewardBlock, /payerAnonId\s+String/, 'AnonPostReward 仅存 payerAnonId');
assert.match(rewardBlock, /@@unique\(\[postId, payerAnonId, requestId\]\)/, 'AnonPostReward 幂等唯一键');
assert.doesNotMatch(rewardBlock, /^\s*(userId|payerUid|openid)\s+\w+/im, 'AnonPostReward 不落真实 uid/openid');
assert.ok(
  exists(serverRoot, 'prisma/migrations/20261227130000_p24_treehole_extra/migration.sql'),
  '迁移 20261227130000_p24_treehole_extra 存在',
);
const migration = read(serverRoot, 'prisma/migrations/20261227130000_p24_treehole_extra/migration.sql');
assert.match(migration, /ADD COLUMN\s+"allow_comment" BOOLEAN NOT NULL DEFAULT true/, '迁移新增 allow_comment 默认 true');
assert.match(migration, /CREATE TABLE "anon_post_rewards"/, '迁移创建 anon_post_rewards');
assert.doesNotMatch(migration, /^\s*"user_id"|^\s*"openid"/im, '匿名赞赏表无真实 uid/openid 列');

// ===== 2. 后端：开放评论 + 匿名赞赏接口/服务 =====
const dto = read(serverRoot, 'src/modules/treehole/dto/create-anon-post.dto.ts');
assert.match(dto, /@IsBoolean\(\)\s*\n\s*allowComment\?: boolean/, '发帖 DTO 支持 allowComment');
const admireDto = read(serverRoot, 'src/modules/treehole/dto/admire-anon-post.dto.ts');
assert.match(admireDto, /@IsInt\(\)[\s\S]*@Min\(1\)[\s\S]*@Max\(999999\)/, '赞赏 DTO 金额整数范围校验');
assert.match(admireDto, /requestId\?: string/, '赞赏 DTO 支持幂等 requestId');

const controller = read(serverRoot, 'src/modules/treehole/treehole.controller.ts');
assert.match(controller, /@Get\('posts\/:id\/admire'\)[\s\S]*getAnonPostAdmireInfo/, '新增 GET posts/:id/admire');
assert.match(controller, /@Post\('posts\/:id\/admire'\)[\s\S]*admireAnonPost/, '新增 POST posts/:id/admire');

const service = read(serverRoot, 'src/modules/treehole/treehole.service.ts');
assert.match(service, /allowComment: dto\.allowComment !== false/, 'createPost 默认 allowComment=true');
assert.match(service, /if \(post\.allowComment === false\) \{[\s\S]*30004,[\s\S]*作者已关闭评论/, 'createComment 拦截 allowComment=false');
assert.match(service, /allowComment: p\.allowComment !== false/, 'toVo 透出 allowComment（存量默认 true）');
assert.match(service, /async getAnonPostAdmireInfo\(/, 'getAnonPostAdmireInfo 实现');
assert.match(service, /async admireAnonPost\(/, 'admireAnonPost 实现');
assert.match(service, /PointSource\.ADMIRE,[\s\S]*PointSource\.ADMIRE_INCOME/, '复用 ADMIRE/ADMIRE_INCOME 双向流水');
assert.match(service, /ADMIRE_BIZ_TYPE\.ANON_POST/, '流水 bizType=admire_anon_post');
assert.match(service, /payerProfile\.userId === ownerProfile\.userId\)[\s\S]*81006/, '禁自赏（含同真实账号多匿名身份）');
assert.match(service, /admire_anon:\$\{payerProfile\.userId\}:\$\{post\.id\}:\$\{rid\}/, '幂等键含 user+post+requestId');
assert.match(service, /data: \{ postId: post\.id, payerAnonId: anonId, amount: paidAmount, requestId: rid \}/, '匿名赞赏记录仅写 anonId');
assert.match(service, /actorAnonymous: true,[\s\S]*actorNickname: payerProfile\.nickname/, '通知作者走匿名来源');
assert.match(service, /loadAdmirableAnonPost[\s\S]*status: PostStatus\.APPROVED[\s\S]*40001/, '赞赏目标同详情可见性校验');
const rewardCreateSlice = service.slice(service.indexOf('anonPostReward.create'), service.indexOf('anonPostReward.create') + 300);
assert.doesNotMatch(rewardCreateSlice, /(userId|openid)\s*:/, '写 AnonPostReward 不携带真实 uid/openid');

const constants = read(serverRoot, 'src/modules/points/points.constants.ts');
assert.match(constants, /ANON_POST: 'admire_anon_post'/, 'points 常量新增 ANON_POST bizType');
const pointsService = read(serverRoot, 'src/modules/points/points.service.ts');
assert.match(pointsService, /async getBalance\(uid: string\)/, 'getBalance 公开供幂等重放查询当前余额');

const adminService = read(serverRoot, 'src/modules/admin/admin.service.ts');
assert.match(adminService, /allowComment: p\.allowComment !== false/, '管理端匿名帖列表透出 allowComment');
assert.match(adminService, /anonPostReward\.groupBy\(\{ by: \['payerAnonId'\]/, '管理端匿名帖详情统计赞赏人数（匿名）');
assert.match(adminService, /rewardCount,[\s\S]*rewardTotal,/, '管理端匿名帖详情透出 rewardCount/rewardTotal');

// ===== 3. 小程序前端：发帖开关 + 详情赞赏/关闭评论 + 匿名红线/主题 =====
const treeholeService = read(miniRoot, 'services/treehole.ts');
assert.match(treeholeService, /allowComment\?: boolean; \/\/ P24 开放评论/, '前端 VO 支持 allowComment');
assert.match(treeholeService, /export function getAnonPostAdmireInfo/, 'services/treehole 封装赞赏信息');
assert.match(treeholeService, /export function admireAnonPost/, 'services/treehole 封装提交赞赏');

const postTs = read(miniRoot, 'pages/treehole/post/index.ts');
const postWxml = read(miniRoot, 'pages/treehole/post/index.wxml');
const postWxss = read(miniRoot, 'pages/treehole/post/index.wxss');
assert.match(postTs, /allowComment: true/, '发帖页默认允许评论');
assert.match(postTs, /onAllowCommentChange\(e: WechatMiniprogram\.SwitchChange\)/, '发帖页开关处理');
assert.match(postTs, /allowComment: draft\.allowComment !== false/, '编辑模式回填 allowComment（旧帖默认 true）');
assert.match(postTs, /allowComment: this\.data\.allowComment,/, '提交携带 allowComment');
assert.match(postWxml, /<switch checked="\{\{allowComment\}\}" bindchange="onAllowCommentChange" color="\{\{themeColor\}\}" \/>/, '发帖页允许评论开关');
assert.match(postWxss, /\.comment-row\s*\{[^}]*justify-content:\s*space-between/, '开关行样式');

const detailTs = read(miniRoot, 'pages/treehole/detail/index.ts');
const detailWxml = read(miniRoot, 'pages/treehole/detail/index.wxml');
const detailWxss = read(miniRoot, 'pages/treehole/detail/index.wxss');
assert.match(detailTs, /commentEnabled: post\.allowComment !== false/, '详情按 allowComment 控制评论区');
assert.match(detailTs, /if \(!this\.data\.commentEnabled\) \{[\s\S]*作者已关闭评论/, '关闭评论时前端拦截');
assert.match(detailTs, /openAdmireSheet\(\)/, '赞赏入口弹层逻辑');
assert.match(detailTs, /confirmAdmire\(\)[\s\S]*admireAnonPost\(this\.data\.id, amount, this\.admireRequestId\)/, '赞赏提交复用幂等 requestId');
assert.match(detailTs, /openAdmireWall\(\)/, '赞赏名单面板逻辑');
assert.match(detailTs, /ADMIRE_PRESETS = \[20, 66, 99, 233\]/, '赞赏预设档位对齐 P7');
assert.match(detailTs, /import \{ reportShareTask \} from '\.\.\/\.\.\/\.\.\/services\/points';/, '保留 share-report smoke 精确 import');
assert.doesNotMatch(detailTs, /authorId/, '树洞详情不引入真实 authorId');
assert.doesNotMatch(detailTs, /\.userId\b|\.openid\b/, '树洞详情响应/展示不读取真实 uid/openid');
assert.doesNotMatch(detailWxml, /userId|openid/, '树洞详情模板不展示真实 uid/openid');

assert.match(detailWxml, /wx:if="\{\{!commentEnabled\}\}"[^>]*>作者已关闭评论/, '关闭评论提示');
assert.match(detailWxml, /wx:if="\{\{commentEnabled\}\}"[^>]*catchtap="startReply"/, '关闭评论隐藏回复按钮');
assert.match(detailWxml, /class="admire \{\{admired \? 'active' : ''\}\}"[^>]*catchtap="openAdmireSheet"/, '详情赞赏入口');
assert.match(detailWxml, /class="admire-strip" wx:if="\{\{admireCount > 0\}\}" catchtap="openAdmireWall"/, '赞赏名单条入口');
assert.match(detailWxml, /class="admire-panel" wx:if="\{\{post && admireSheetVisible && !reportSheetVisible\}\}"/, '赞赏操作面板（普通布局底部）');
assert.match(detailWxml, /class="admire-wall-panel" wx:if="\{\{post && admireWallVisible && !reportSheetVisible\}\}"/, '赞赏名单面板');
assert.match(detailWxml, /class="admire-preset [^"]*" wx:for="\{\{admirePresets\}\}"/, '赞赏预设档位渲染');
assert.match(detailWxml, /class="admirer" wx:for="\{\{admirers\}\}"/, '赞赏名单渲染');
assert.match(detailWxml, /\{\{admireSummaryText\}\}/, '无方法调用，赞赏汇总文案预计算');
assert.ok(!/<image[^>]*src="[^"]*\.(png|jpe?g|gif|webp|svg)/i.test(detailWxml), '不新增图片资源');

// 几何隔离：不引入 position: fixed；底栏仍在 scroll-view 之外
assert.ok(!/position:\s*fixed/.test(detailWxss), '详情样式不得新增 position: fixed');
assert.ok(!/position:\s*fixed/.test(detailWxml), '详情模板不得内联 fixed');
assert.ok(detailWxml.indexOf('class="bar"') > detailWxml.indexOf('</scroll-view>'), '评论底栏保持在 scroll-view 之外');
assert.match(detailWxss, /\.admire-panel,\s*\.admire-wall-panel\s*\{[^}]*flex-shrink:\s*0/s, '赞赏面板 flex-shrink:0 普通布局');
assert.ok(!/#ff4d6d|#6b7fd7/i.test(detailWxss), '树洞详情不使用负向频道配色');
assert.match(detailWxss, /var\(--yt-primary\)/, '赞赏按钮复用平台主题色 token');
assert.match(detailWxss, /\.theme-dark \.admire/, '赞赏样式暗色覆写');

// 渲染健壮性：模拟赞赏结果文案/金额（纯函数契约）
assert.match(detailTs, /function buildAdmireActionText\(total: number, admired: boolean\)/, '赞赏按钮文案预计算');
assert.match(detailTs, /function buildAdmireSummaryText\(count: number, total: number\)/, '赞赏汇总文案预计算');
assert.match(detailTs, /admireBalanceText: `当前校园豆：\$\{balance\}`/, '赞赏面板展示当前校园豆余额');

for (const [name, src] of [
  ['pages/treehole/detail/index.wxml', detailWxml],
  ['pages/treehole/post/index.wxml', postWxml],
]) {
  assertBalancedWxml(name, src);
  assertWxmlClean(name, src);
}

console.log('smoke-p24-treehole-extra: ALL PASS');
