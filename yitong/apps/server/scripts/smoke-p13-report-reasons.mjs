/* eslint-disable no-console */
/**
 * P13 举报改造 静态契约 smoke（不起 server、不碰库）：
 *   - 后端：AppConfig report.reasons 配置 + 公开/管理端接口 + 各举报入口解析 reasonId/customReason
 *   - 覆盖目标：帖子/评论/树洞帖/树洞群/兼职岗位/商家/报名/用户/匿名私聊消息
 *   - 兼容：旧 reason 自由文本仍可用；ModerationRecord 落库与管理端队列不破坏
 *   - 前端：统一 report-sheet 弹层（单选内置 + 「其他」自定义输入），替换既有自由输入弹窗；管理端原因增删
 *
 * 用法：node apps/server/scripts/smoke-p13-report-reasons.mjs
 */
import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const repoRoot = path.resolve(serverRoot, '../..');
const miniRoot = path.resolve(repoRoot, 'apps/user-miniprogram');
const read = (p) => readFile(path.resolve(repoRoot, p), 'utf8');
const exists = (p) => access(path.resolve(repoRoot, p)).then(() => true, () => false);

let passed = 0;
let failed = 0;
function check(name, cond) {
  if (cond) {
    passed++;
    console.log('  ✓', name);
  } else {
    failed++;
    console.error('  ✗', name);
  }
}

const [
  reasonsTs,
  reportDtoTs,
  configService,
  configController,
  adminController,
  adminService,
  confessionController,
  jobController,
  treeholeController,
  treeholeService,
  followController,
  followService,
  reportService,
  confessionServiceFront,
  jobServiceFront,
  treeholeServiceFront,
  followServiceFront,
  reportSheetTs,
  reportSheetWxml,
  reportSheetJson,
  appJson,
  postDetailTs,
  postDetailWxml,
  anonDetailTs,
  anonDetailWxml,
  jobDetailTs,
  jobDetailWxml,
  myAppsTs,
  myAppsWxml,
  userProfileTs,
  userProfileWxml,
  chatTs,
  chatWxml,
  reviewTs,
  reviewWxml,
  adminServiceFront,
] = await Promise.all([
  read('apps/server/src/modules/app-config/report-reasons.ts'),
  read('apps/server/src/common/dto/report.dto.ts'),
  read('apps/server/src/modules/app-config/app-config.service.ts'),
  read('apps/server/src/modules/app-config/app-config.controller.ts'),
  read('apps/server/src/modules/admin/admin.controller.ts'),
  read('apps/server/src/modules/admin/admin.service.ts'),
  read('apps/server/src/modules/confession/confession.controller.ts'),
  read('apps/server/src/modules/job/job.controller.ts'),
  read('apps/server/src/modules/treehole/treehole.controller.ts'),
  read('apps/server/src/modules/treehole/treehole.service.ts'),
  read('apps/server/src/modules/follow/follow.controller.ts'),
  read('apps/server/src/modules/follow/follow.service.ts'),
  read('apps/user-miniprogram/services/report.ts'),
  read('apps/user-miniprogram/services/confession.ts'),
  read('apps/user-miniprogram/services/job.ts'),
  read('apps/user-miniprogram/services/treehole.ts'),
  read('apps/user-miniprogram/services/follow.ts'),
  read('apps/user-miniprogram/components/report-sheet/index.ts'),
  read('apps/user-miniprogram/components/report-sheet/index.wxml'),
  read('apps/user-miniprogram/components/report-sheet/index.json'),
  read('apps/user-miniprogram/app.json'),
  read('apps/user-miniprogram/pages/post-detail/index.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.wxml'),
  read('apps/user-miniprogram/pages/treehole/detail/index.ts'),
  read('apps/user-miniprogram/pages/treehole/detail/index.wxml'),
  read('apps/user-miniprogram/pages/job/detail/index.ts'),
  read('apps/user-miniprogram/pages/job/detail/index.wxml'),
  read('apps/user-miniprogram/pages/job/my-applications/index.ts'),
  read('apps/user-miniprogram/pages/job/my-applications/index.wxml'),
  read('apps/user-miniprogram/pages/user-profile/index.ts'),
  read('apps/user-miniprogram/pages/user-profile/index.wxml'),
  read('apps/user-miniprogram/pages/treehole/chat/index.ts'),
  read('apps/user-miniprogram/pages/treehole/chat/index.wxml'),
  read('apps/user-miniprogram/components/admin-panels/review/index.ts'),
  read('apps/user-miniprogram/components/admin-panels/review/index.wxml'),
  read('apps/user-miniprogram/services/admin.ts'),
]);

const [reportSheetWxss, confessionService, jobService] = await Promise.all([
  read('apps/user-miniprogram/components/report-sheet/index.wxss'),
  read('apps/server/src/modules/confession/confession.service.ts'),
  read('apps/server/src/modules/job/job.service.ts'),
]);

console.log('== 1. 后端：举报原因配置（AppConfig，无 schema 变更）==');
check('AppConfig key report.reasons', /REPORT_REASONS_KEY = 'report\.reasons'/.test(reasonsTs));
check(
  '内置 6 项：广告引流/辱骂骚扰/色情低俗/违法诈骗/人身攻击/其他',
  ['广告引流', '辱骂骚扰', '色情低俗', '违法诈骗', '人身攻击', '其他'].every((x) => reasonsTs.includes(`'${x}'`)),
);
check('「其他」固定保留（ensureCustomReason）', /ensureCustomReason/.test(reasonsTs) && /REPORT_CUSTOM_REASON_LABEL = '其他'/.test(reasonsTs));
check('DTO 扩展 reasonId/customReason 且保留 reason 兼容', /reasonId\?: string/.test(reportDtoTs) && /customReason\?: string/.test(reportDtoTs) && /reason\?: string/.test(reportDtoTs));
check('AppConfigService.getReportReasons + resolveReportReason', /async getReportReasons/.test(configService) && /async resolveReportReason/.test(configService));
check('公开接口 GET /app-config/report-reasons @Public', /@Get\('report-reasons'\)/.test(configController) && /@Public\(\)\s*\n\s*async getReportReasons/.test(configController));
check('管理端 GET/PUT /admin/report-reasons（REPORT_MANAGE）', /@Get\('report-reasons'\)[\s\S]*?REPORT_MANAGE[\s\S]*?@Put\('report-reasons'\)/.test(adminController));
check('AdminService 读写 report.reasons 并校验', /async getReportReasons/.test(adminService) && /async updateReportReasons/.test(adminService) && /validateReportReasonsInput/.test(adminService));

console.log('== 2. 后端：各举报入口解析原因（保留旧 reason 与原有落库）==');
check('表白墙帖子/评论举报解析原因', (confessionController.match(/resolveReportReason\(dto\)/g) || []).length >= 2);
check('兼职岗位/商家/报名举报解析原因', (jobController.match(/resolveReportReason\(dto\)/g) || []).length >= 3);
check('树洞帖/群/私聊举报解析原因', (treeholeController.match(/resolveReportReason\(dto\)/g) || []).length >= 3);
check('用户举报 POST /users/:id/report + reportUser(targetType=user)', /@Post\(':id\/report'\)/.test(followController) && /targetType: 'user'/.test(followService));
check('私聊消息举报 POST /treehole/chats/:peerAnonId/report + reportChat(targetType=anon-chat)', /@Post\('chats\/:peerAnonId\/report'\)/.test(treeholeController) && /async reportChat/.test(treeholeService) && /targetType: 'anon-chat'/.test(treeholeService));
check('管理端队列摘要/详情支持 user 与 anon-chat', /case 'user':/.test(adminService) && /case 'anon-chat':/.test(adminService) && /byType\('user'\)/.test(adminService) && /byType\('anon-chat'\)/.test(adminService));
check('既有 ModerationRecord 写入路径保留', /moderationRecord\.create/.test(treeholeService) && /moderationRecord\.create/.test(followService) && /moderationRecord\.create/.test(adminService));

console.log('== 3. 前端：统一举报弹层（单选内置 + 其他自定义）==');
check('report-sheet 组件文件存在', await exists('apps/user-miniprogram/components/report-sheet/index.ts') && (await exists('apps/user-miniprogram/components/report-sheet/index.wxml')) && (await exists('apps/user-miniprogram/components/report-sheet/index.wxss')) && /"component": true/.test(reportSheetJson));
check('app.json 全局注册 report-sheet', /"report-sheet": "\/components\/report-sheet\/index"/.test(appJson));
check('弹层拉取后台原因并回退内置列表', /fetchReportReasons/.test(reportService) && /app-config\/report-reasons/.test(reportService) && /FALLBACK_REPORT_REASONS/.test(reportService));
check('弹层单选 + 「其他」展示自定义输入 + submit 事件', /selectedIndex/.test(reportSheetTs) && /isOther/.test(reportSheetTs) && /triggerEvent\('submit'/.test(reportSheetTs) && /onCustomInput/.test(reportSheetWxml) && /wx:if="\{\{isOther\}\}"/.test(reportSheetWxml));
check('前端 service 统一发送 reasonId/customReason', /toReportPayload/.test(reportService) && /toReportPayload\(payload\)/.test(confessionServiceFront) && /toReportPayload\(payload\)/.test(jobServiceFront) && /toReportPayload\(payload\)/.test(treeholeServiceFront) && /toReportPayload\(payload\)/.test(followServiceFront));
check('新增 reportUser / reportAnonChat', /export function reportUser/.test(followServiceFront) && /export function reportAnonChat/.test(treeholeServiceFront));
check('post-detail 帖子/评论举报改用弹层', /<report-sheet/.test(postDetailWxml) && /#reportSheet/.test(postDetailTs) && /openReportSheet\('举报评论'/.test(postDetailTs) && /openReportSheet\('举报'/.test(postDetailTs));
check('treehole detail 举报改用弹层', /<report-sheet/.test(anonDetailWxml) && /openReportSheet|sheet\.open/.test(anonDetailTs));
check('job detail 岗位/商家/报名投诉改用弹层', /<report-sheet/.test(jobDetailWxml) && /openReportSheet\('举报岗位'/.test(jobDetailTs) && /openReportSheet\('举报商家'/.test(jobDetailTs) && /openReportSheet\('投诉该报名'/.test(jobDetailTs));
check('my-applications 投诉商家改用弹层', /<report-sheet/.test(myAppsWxml) && /openReportSheet|sheet\.open/.test(myAppsTs));
check('user-profile 新增举报用户入口 + 弹层', /<report-sheet/.test(userProfileWxml) && /openReportSheet\('举报用户'|'举报'/.test(userProfileTs) && /reportUser\(/.test(userProfileTs));
check('treehole chat 举报入口改走弹层（保留 needWarn 链接）', /<report-sheet/.test(chatWxml) && /openReportSheet/.test(chatTs) && /onReportUser/.test(chatTs) && /reportAnonChat\(/.test(chatTs));
check('旧自由输入举报弹窗已移除', !/选填：举报原因|选填：投诉原因/.test(postDetailTs + anonDetailTs + jobDetailTs + myAppsTs));
check('弹层 WXML 无方法调用/数组对象字面量', !/\.(indexOf|map|filter|includes)\(/.test(reportSheetWxml) && !/\|\|\s*\[\]/.test(reportSheetWxml));

console.log('== 4. 管理端：举报原因增删 ==');
check('admin service 接口封装', /getReportReasonsAdmin/.test(adminServiceFront) && /updateReportReasonsAdmin/.test(adminServiceFront) && /admin\/report-reasons/.test(adminServiceFront));
check('review 面板拉取/新增/删除原因', /loadReportReasons/.test(reviewTs) && /addReportReason/.test(reviewTs) && /deleteReportReason/.test(reviewTs));
check('review 面板 UI 含原因 chips + 新增输入', /举报原因配置/.test(reviewWxml) && /reportReasons/.test(reviewWxml) && /onNewReportReasonInput/.test(reviewWxml));
check('review 面板类型映射补 user / anon-chat', /user: '用户'/.test(reviewTs) && /'anon-chat': '匿名私聊'/.test(reviewTs));

console.log('== 5. 返工：原生层级隔离 / 内容安全 / 权限审计 / 文案 ==');
check('report-sheet open/close 派发 visibilitychange 事件', (reportSheetTs.match(/triggerEvent\('visibilitychange'/g) || []).length >= 2);
check('report-sheet textarea 去掉 auto-height 且固定 160rpx 可滚', !/auto-height/.test(reportSheetWxml) && /height: 160rpx/.test(reportSheetWxss));
check(
  '6 个宿主页均监听 visibilitychange 并以 wx:if 隐藏原生输入区',
  [postDetailWxml, anonDetailWxml, chatWxml, jobDetailWxml, myAppsWxml, userProfileWxml].every((w) => w.includes('bind:visibilitychange="onReportSheetVisibility"'))
  && /!reportSheetVisible/.test(postDetailWxml)
  && /post && !reportSheetVisible/.test(anonDetailWxml)
  && /!reportSheetVisible/.test(chatWxml)
  && /reviewAppId && !reportSheetVisible/.test(jobDetailWxml)
  && /reviewAppId && !reportSheetVisible/.test(myAppsWxml)
  && [postDetailTs, anonDetailTs, chatTs, jobDetailTs, myAppsTs, userProfileTs].every((s) => /reportSheetVisible/.test(s) && /onReportSheetVisibility/.test(s)),
);
check(
  'report-sheet 移入 chat / user-profile 的 theme 根节点内',
  /<\/block>\s*<!-- P13[\s\S]*?<report-sheet[^>]*\/>\s*<\/view>\s*<!-- P2-81/.test(chatWxml)
  && /<\/block>\s*<\/block>\s*<!-- P13[\s\S]*?<report-sheet[^>]*\/>\s*<\/view>\s*<!-- P2-81/.test(userProfileWxml),
);
check(
  '用户/表白墙/兼职举报原因落库前 checkText 且先取 user.openid',
  /moderation\.checkText\(finalReason, reporter\?\.openid\)/.test(confessionService)
  && /moderation\.checkText\(finalReason, reporter\?\.openid\)/.test(jobService)
  && /reportPost[\s\S]*?moderation\.checkText/.test(confessionService)
  && /reportComment[\s\S]*?moderation\.checkText/.test(confessionService)
  && /reportMerchant[\s\S]*?checkReportReason/.test(jobService)
  && /checkText\(finalReason, reporter\?\.openid\)/.test(followService),
);
check('admin report-reasons 仅平台管理员 + 更新审计', /assertPlatform\(access\)/.test(adminService) && /audit\(access, 'report_reasons\.update'/.test(adminService) && /adminAccess!/.test(adminController));
check('admin user/anon-chat 处理弹窗不再提示输入下架', /REPORT_TAKEDOWN_TARGET_TYPES/.test(reviewTs) && /仅记录处理结论/.test(reviewTs) && /canTakedown/.test(reviewTs));

console.log(`\nP13 static smoke: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
