import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P26-W3 前端静态契约 smoke（社团流水 / 跑腿 / 攒局 / 海报 / 通知 / 会员 / 私聊设置）
const root = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(root, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const readRepo = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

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

// 1. 社团流水：顶部进度 + 点赞/赞赏，无造假踩按钮
const streamTs = read('pages/society/stream/index.ts');
const streamWxml = read('pages/society/stream/index.wxml');
assert.match(streamWxml, /class="progress-pill"[^>]*>\{\{positionText\}\}/, '流水顶部显示当前/总数进度');
assert.match(streamWxml, /catchtap="onLikeTap"/, '流水补齐点赞操作');
assert.match(streamTs, /toggleLike\(item\.id\)/, '点赞复用 toggleLike');
assert.match(streamWxml, /catchtap="openAdmireSheet"/, '流水补齐赞赏操作');
assert.match(streamTs, /admirePost\(targetId, amount, requestId\)/, '赞赏复用 admirePost');
assert.match(streamTs, /getPointsSummary\(\)/, '赞赏读取校园豆余额');
assert.match(streamWxml, /catchtap="onHateTap"/, 'P27 流水补齐踩按钮');
assert.match(streamTs, /toggleHate\(item\.id\)/, 'P27 踩复用 POST /posts/:id/hate');

// 2. 跑腿：详情服务费/协议/客服 + 列表卡快捷操作
const errandDetailTs = read('pages/errand/detail/index.ts');
const errandDetailWxml = read('pages/errand/detail/index.wxml');
const errandDetailWxss = read('pages/errand/detail/index.wxss');
const errandHomeTs = read('pages/errand/home/index.ts');
const errandHomeWxml = read('pages/errand/home/index.wxml');
assert.match(read('services/errand.ts'), /platformFeeRate\?: number/, 'ErrandPriceVo 含平台服务费率');
assert.match(errandDetailTs, /platformFeeText/, '详情预计算平台服务费文案');
assert.match(errandDetailWxml, /平台服务费[\s\S]*?\{\{platformFeeText\}\}/, '详情展示平台服务费行');
assert.match(errandDetailWxml, /bindtap="toggleAgreement"[^>]*>服务协议/, '详情有服务协议入口');
assert.match(errandDetailWxml, /bindtap="goSupport">联系客服/, '详情有联系客服入口');
assert.match(errandDetailTs, /wx\.navigateTo\(\{ url: '\/pages\/feedback\/index' \}\)/, '联系客服复用意见反馈工单');
assert.ok(!/position:\s*fixed/.test(errandDetailWxss), '跑腿详情保持几何隔离无 fixed');
assert.match(errandHomeWxml, /catchtap="onQuickTake"/, '跑腿列表卡快捷接单');
assert.match(errandHomeWxml, /catchtap="onQuickView"/, '跑腿列表卡快捷查看');
assert.match(errandHomeTs, /showTake:\s*!card\.isAuthor && !card\.isRunner && card\.state === 'WAITING_TAKE'/, '快捷接单按角色/状态展示');
assert.match(errandHomeTs, /takeErrandOrder\(id\)/, '快捷接单调用接单接口');

// 3. 攒局：多条补充内容流兼容 + 擦亮弹窗
const partyTs = read('pages/party/detail/index.ts');
const partyWxml = read('pages/party/detail/index.wxml');
const partyService = read('services/party.ts');
assert.match(partyService, /export interface PartySupplementVo[\s\S]*?content: string;/, '攒局 VO 预留 supplements 字段');
assert.match(partyTs, /detail\.supplements \?\? \[\]/, '详情兼容后端 supplements');
assert.match(partyTs, /isSupplement: true/, '补充内容带补充标记');
assert.match(partyWxml, /wx:for="\{\{contentBlocks\}\}"[\s\S]*?supplement-time[\s\S]*?补充/, '渲染多条内容/补充时间');
assert.match(partyWxml, /wx:if="\{\{showRefreshModal\}\}"/, '擦亮使用弹窗选择');
assert.match(partyWxml, /confirmRefresh[\s\S]*?config\.refreshCost[\s\S]*?校园豆/, '擦亮弹窗保留校园豆消耗');
assert.ok(!/观看视频|消耗50人品/.test(partyWxml), '擦亮不引入视频/人品替代（不造假）');

// 4. 海报：2 图缩略 + 共 N 图 + 水印 + 围观/投票数 + 保存为主 + 入口入操作菜单
const posterTs = read('utils/poster.ts');
const postDetailTs = read('pages/post-detail/index.ts');
const postDetailWxml = read('pages/post-detail/index.wxml');
assert.match(posterTs, /input\.images\.slice\(0, 2\)/, '海报最多 2 图缩略');
assert.match(posterTs, /共 \$\{input\.images\.length\} 图/, '多图第 2 张叠加共 N 图遮罩');
assert.match(posterTs, /postWatermarkText\(\)/, '海报增加校名水印');
assert.match(posterTs, /return '温州大学'/, '水印文案为温州大学');
assert.match(posterTs, /statsText/, '海报输入含围观/投票数');
assert.match(postDetailTs, /statsText: p\.vote[\s\S]*?人投票[\s\S]*?人围观/, 'post-detail 生成围观/投票数');
assert.match(posterTs, /options\?\.saveOnly[\s\S]*?savePosterToAlbum\(path\)/, '帖子海报操作精简为保存');
assert.match(postDetailTs, /showPosterActionSheet\(path, \{ saveOnly: true \}\)/, 'post-detail 调用保存为主');
assert.ok(!/class="poster-link"/.test(postDetailWxml), '帖子头旧海报入口已移除');
assert.match(postDetailWxml, /class="op-item op-more"[^>]*bindtap="onOpenMoreMenu"/, '海报入口迁入操作栏更多菜单');
assert.match(postDetailTs, /onOpenMoreMenu\(\)[\s\S]*?生成海报[\s\S]*?onOpenPoster\(\)/, '更多菜单提供生成海报');
assert.match(postDetailTs, /getSharePosterQrcode\('post', p\.id\)/, '保留小程序码能力');
assert.match(postDetailTs, /authorAvatarUrl: p\.isAnonymous \? null : p\.authorAvatarUrl/, '保留匿名安全');

// 5. 通知：四分类 + 互动 3 类数字角标（既有）、长按举报/删除
const nvTs = read('components/notifications-view/index.ts');
const nvWxml = read('components/notifications-view/index.wxml');
const nvJson = JSON.parse(read('components/notifications-view/index.json'));
const notificationService = read('services/notification.ts');
assert.match(nvTs, /badgeKind: 'number' as BadgeKind/, '分类数字角标既有能力保留');
assert.match(nvTs, /badgeText: formatBadge\(unreadCounts\[card\.value\] \?\? 0\)/, '四分类数字角标按未读数展示');
assert.match(nvTs, /badgeKind: 'number' as BadgeKind, badgeText: formatBadge\(count\)/, '互动 3 类（评论/赞·赞赏/攒局）数字角标');
assert.match(nvWxml, /bindlongpress="onNotificationLongPress"/, '通知列表支持长按');
assert.match(nvTs, /itemList: \['举报', '删除'\]/, '长按菜单含举报/删除（拉黑不做）');
assert.ok(!/拉黑/.test(nvWxml) && !/itemList: \[[^\]]*拉黑/.test(nvTs), '通知长按不引入拉黑');
assert.equal(nvJson.usingComponents?.['report-sheet'], '/components/report-sheet/index', '通知组件复用 report-sheet');
assert.match(nvWxml, /<report-sheet id="notificationReportSheet"/, '挂载举报原因弹层');
assert.match(nvTs, /reportNotification\(id, e\.detail\)/, '举报调用最小接口');
assert.match(nvTs, /deleteNotification\(id\)/, '删除调用删除通知接口');
assert.match(notificationService, /method: 'DELETE'[\s\S]*?notifications|notifications\/\$\{encodeURIComponent\(id\)\}`[\s\S]*?DELETE/, '前端 DELETE 通知接口');
assert.match(notificationService, /\/notifications\/\$\{encodeURIComponent\(id\)\}\/report/, '前端举报通知接口');
const notificationController = readRepo('apps/server/src/modules/notification/notification.controller.ts');
const notificationServer = readRepo('apps/server/src/modules/notification/notification.service.ts');
assert.match(notificationController, /@Delete\(':id'\)/, '后端 DELETE /notifications/:id');
assert.match(notificationController, /@Post\(':id\/report'\)/, '后端 POST /notifications/:id/report');
assert.match(notificationServer, /removeNotification\(userId: string, id: string\)/, '后端删除通知仅本人');
assert.match(notificationServer, /targetType: 'notification'/, '举报通知落 ModerationRecord');

// 6. 会员：常见问题/权益详情；私聊设置：接受私聊方式/清空记录入口既有能力
const memberTs = read('pages/settings/member/index.ts');
const memberWxml = read('pages/settings/member/index.wxml');
assert.match(memberTs, /const MEMBER_FAQS/, '会员页静态常见问题数据');
assert.match(memberWxml, /常见问题/, '会员页展示常见问题');
assert.match(memberWxml, /bindtap="toggleFaq"/, '常见问题可折叠展开');
assert.match(memberWxml, /openBenefitsDetail[\s\S]*?权益详情/, '会员页权益详情入口');
assert.match(memberWxml, /wx:if="\{\{benefitsDetailVisible\}\}"/, '权益详情弹层');
assert.match(memberWxml, /不包含任何额外付费权益/, '权益详情不新增付费权益说明');
const chatSettingTs = read('pages/treehole/chat-setting/index.ts');
const chatSettingWxml = read('pages/treehole/chat-setting/index.wxml');
assert.match(chatSettingWxml, /接受私聊方式/, '私聊设置保留接受私聊方式');
assert.match(chatSettingWxml, /bindtap="onClickClearAll"/, '私聊设置保留清空记录入口');
assert.match(chatSettingTs, /setAnonChatSetting\(option\.status\)/, '私聊设置复用现有接口');

// 7. WXML 合规（修改过的文件）
for (const [name, wxml] of [
  ['society/stream', streamWxml],
  ['errand/detail', errandDetailWxml],
  ['errand/home', errandHomeWxml],
  ['party/detail', partyWxml],
  ['post-detail', postDetailWxml],
  ['notifications-view', nvWxml],
  ['settings/member', memberWxml],
]) {
  assertWxmlClean(name, wxml);
  assertBalancedWxml(name, wxml);
}

console.log('smoke-p26-w3-frontend: ALL PASS');
