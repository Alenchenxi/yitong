/* eslint-disable no-console */
/**
 * P18-8 举报弹层 UI/UX 对齐 静态契约 smoke（不起 server、不碰库）：
 *   - 参照 duoduo 逆向：components/DuoReport、packagesA/reportPage、pages/message 聊天举报弹层
 *   - 组件：标题 34rpx 居中 + 下边框 + header padding 20rpx；CSS 绘制关闭图标（无新图、点击区 ≥64rpx）
 *   - 提示语「请选择被举报内容违反的《社区规范》条目」+ 提示图标点击 wx.showModal（确认「了解」，中性，无 AI/奖励）
 *   - 选项 28rpx、上下 24rpx、分割线左缩进、单选圈 36rpx 选中实心主色 + 白内点、选中文字保留深色
 *   - 底部单条通栏「提交举报」88rpx / 圆角 44rpx / 字号 32rpx / 未选 opacity 0.4 点击无动作；无「取消」按钮
 *   - 保留 P13 契约：其他自定义 textarea、visibilitychange、submit {reasonId, customReason}、open({title})
 *   - 7 个宿主 toast：举报类统一「举报成功」icon none，报名投诉「投诉成功」icon none
 *
 * 用法：node apps/server/scripts/smoke-p18-report-sheet.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const repoRoot = path.resolve(serverRoot, '../..');
const read = (p) => readFile(path.resolve(repoRoot, p), 'utf8');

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
  sheetWxml,
  sheetWxss,
  sheetTs,
  postDetailTs,
  anonDetailTs,
  chatTs,
  jobDetailTs,
  myAppsTs,
  userProfileTs,
  partyDetailTs,
  reportServiceFront,
] = await Promise.all([
  read('apps/user-miniprogram/components/report-sheet/index.wxml'),
  read('apps/user-miniprogram/components/report-sheet/index.wxss'),
  read('apps/user-miniprogram/components/report-sheet/index.ts'),
  read('apps/user-miniprogram/pages/post-detail/index.ts'),
  read('apps/user-miniprogram/pages/treehole/detail/index.ts'),
  read('apps/user-miniprogram/pages/treehole/chat/index.ts'),
  read('apps/user-miniprogram/pages/job/detail/index.ts'),
  read('apps/user-miniprogram/pages/job/my-applications/index.ts'),
  read('apps/user-miniprogram/pages/user-profile/index.ts'),
  read('apps/user-miniprogram/pages/party/detail/index.ts'),
  read('apps/user-miniprogram/services/report.ts'),
]);

console.log('== 1. 头部：标题居中 / 下边框 / CSS 关闭图标 ==');
check('标题 34rpx 居中', /\.report-title\s*\{[^}]*font-size:\s*34rpx/.test(sheetWxss) && /\.report-title\s*\{[^}]*text-align:\s*center/.test(sheetWxss));
check('头部 padding 20rpx + 下边框 1rpx', /\.report-head\s*\{[^}]*padding:\s*20rpx/.test(sheetWxss) && /\.report-head\s*\{[^}]*border-bottom:\s*1rpx solid/.test(sheetWxss));
check('关闭按钮为 CSS 图标（无图片标签/远程 URL）', /\.report-close-icon::before/.test(sheetWxss) && /\.report-close-icon::after/.test(sheetWxss) && !/<image/.test(sheetWxml) && !/https?:\/\//.test(sheetWxml + sheetWxss));
check('关闭点击区 ≥ 64rpx', /\.report-close\s*\{[^}]*width:\s*64rpx/.test(sheetWxss) && /\.report-close\s*\{[^}]*height:\s*64rpx/.test(sheetWxss));

console.log('== 2. 提示语与《社区规范》说明弹窗 ==');
check('提示语精确为《社区规范》条目', sheetWxml.includes('请选择被举报内容违反的《社区规范》条目'));
check('提示图标可点击且触发 onTip', /report-tip-btn[^>]*catchtap="onTip"/.test(sheetWxml) && /onTip\s*\(\)\s*\{/.test(sheetTs));
check('提示图标点击 wx.showModal，确认「了解」且无取消', /wx\.showModal\(\{[\s\S]*?confirmText:\s*'了解'[\s\S]*?showCancel:\s*false/.test(sheetTs));
check('说明文案中性：无 AI / 奖励 / 人品值 / 校园豆', !/AI|人工智能|奖励|人品|校园豆|有奖/.test(sheetTs + sheetWxml));

console.log('== 3. 选项与单选圈 ==');
check('选项字号 28rpx、上下内边距 24rpx', /\.report-option-text\s*\{[^}]*font-size:\s*28rpx/.test(sheetWxss) && /\.report-option\s*\{[^}]*padding:\s*24rpx/.test(sheetWxss));
check('分割线左缩进', /\.report-option::after\s*\{[^}]*left:\s*60rpx/.test(sheetWxss));
check('单选圈 36rpx，选中实心主色 + 白内点', /\.report-radio\s*\{[^}]*width:\s*36rpx/.test(sheetWxss) && /\.report-radio\.on\s*\{[^}]*background:\s*var\(--yt-primary/.test(sheetWxss) && /\.report-radio-dot\s*\{[^}]*background:\s*#ffffff/.test(sheetWxss));
check('选中选项文字保留深色可读（不随主色）', /\.report-option\.on \.report-option-text\s*\{[^}]*color:\s*var\(--color-text-base/.test(sheetWxss));

console.log('== 4. 底部单条通栏「提交举报」==');
check('去掉「取消」按钮与 report-cancel 样式', !/取消/.test(sheetWxml) && !/report-cancel/.test(sheetWxml + sheetWxss) && !/report-actions/.test(sheetWxml + sheetWxss));
check('提交按钮 88rpx / 圆角 44rpx / 字号 32rpx', /\.report-submit\s*\{[^}]*height:\s*88rpx/.test(sheetWxss) && /\.report-submit\s*\{[^}]*border-radius:\s*44rpx/.test(sheetWxss) && /\.report-submit\s*\{[^}]*font-size:\s*32rpx/.test(sheetWxss));
check('未选 opacity 0.4', /\.report-submit\.disabled\s*\{[^}]*opacity:\s*0\.4/.test(sheetWxss));
check('未选点击无动作（不弹 toast、直接返回）', /onConfirm\(\)\s*\{[\s\S]*?if \(selectedIndex < 0\) return;/.test(sheetTs) && !/请选择举报原因/.test(sheetTs));
check('按钮文字用 var(--yt-text-main) 适配暗色', /\.report-submit\s*\{[^}]*color:\s*var\(--yt-text-main/.test(sheetWxss));
check('遮罩沿用 --color-mask', /\.report-mask\s*\{[^}]*background:\s*var\(--color-mask/.test(sheetWxss));
check('WXSS 无 #157CFF / 无远程图片', !/#157cff/i.test(sheetWxss + sheetWxml) && !/url\(/.test(sheetWxss));

console.log('== 5. 保留 P13 契约与 WXML 合规 ==');
check('「其他」自定义输入框保持 wx:if / 160rpx / 200 字 / onCustomInput', /wx:if="\{\{isOther\}\}"/.test(sheetWxml) && /height:\s*160rpx/.test(sheetWxss) && !/auto-height/.test(sheetWxml) && /maxlength="200"/.test(sheetWxml) && /bindinput="onCustomInput"/.test(sheetWxml));
check('空值 toast 保留', /请填写具体举报原因/.test(sheetTs) && /最多 200 字/.test(sheetTs));
check('open({title}) / selectedIndex / isOther / submit {reasonId, customReason} 保留', /async open\(options\?: \{ title\?: string \}\)/.test(sheetTs) && /selectedIndex/.test(sheetTs) && /isOther/.test(sheetTs) && /triggerEvent\('submit'/.test(sheetTs) && /reasonId/.test(sheetTs) && /customReason/.test(sheetTs));
check('visibilitychange 事件保留（open/close 各一次）', (sheetTs.match(/triggerEvent\('visibilitychange'/g) || []).length >= 2);
check('fetchReportReasons 拉取与自定义常量保留', /fetchReportReasons/.test(sheetTs) && /REPORT_CUSTOM_REASON_LABEL/.test(sheetTs) && /FALLBACK_REPORT_REASONS/.test(reportServiceFront));
check('WXML 无方法调用 / 数组对象字面量', !/\.(indexOf|map|filter|includes|slice|join)\(/.test(sheetWxml) && !/\|\|\s*(\[\]|\{\})/.test(sheetWxml) && !/\{\{[^}]*\[\s*[^\]]*\]/.test(sheetWxml));
check('WXML 标签平衡（view/text/scroll-view/textarea）', (() => {
  for (const tag of ['view', 'text', 'scroll-view', 'textarea']) {
    const opens = (sheetWxml.match(new RegExp(`<${tag}(?=[\\s>])`, 'g')) || []).length;
    const selfCloses = (sheetWxml.match(new RegExp(`<${tag}(?=[\\s>])[^>]*/>`, 'g')) || []).length;
    const closes = (sheetWxml.match(new RegExp(`</${tag}>`, 'g')) || []).length;
    if (opens - selfCloses !== closes) return false;
  }
  return true;
})());
check('不新增「完整举报有奖」/ 奖励文案', !/完整举报有奖|有奖|奖励|人品值|校园豆/.test(sheetWxml + sheetWxss + sheetTs));

console.log('== 6. 7 个宿主 toast 统一 ==');
const hosts = [
  ['post-detail', postDetailTs],
  ['treehole/detail', anonDetailTs],
  ['treehole/chat', chatTs],
  ['job/detail', jobDetailTs],
  ['job/my-applications', myAppsTs],
  ['user-profile', userProfileTs],
  ['party/detail', partyDetailTs],
];
for (const [name, src] of hosts) {
  const isComplaintOnly = name === 'job/my-applications';
  const expected = isComplaintOnly ? "wx.showToast({ title: '投诉成功', icon: 'none' })" : "wx.showToast({ title: '举报成功', icon: 'none' })";
  check(`${name} toast 文案与 icon none 统一`, src.includes(expected));
  check(`${name} 不再使用旧 toast 文案 / success 图标`, !/已举报，平台将核实|已投诉，平台将核实/.test(src) && !/wx\.showToast\(\{ title: '[^']*', icon: 'success' \}\)/.test(src.match(/onReportSheetSubmit[\s\S]*?\n  \},?/)?.[0] || ''));
}
check('job/detail 岗位/商家=举报成功、报名投诉=投诉成功', (jobDetailTs.match(/title: '举报成功', icon: 'none'/g) || []).length >= 2 && /reportApplication[\s\S]*?title: '投诉成功', icon: 'none'/.test(jobDetailTs));

console.log(`\nP18-8 report-sheet static smoke: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
