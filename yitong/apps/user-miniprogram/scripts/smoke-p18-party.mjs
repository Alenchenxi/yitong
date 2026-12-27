import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P18-6 攒局 UI/UX 对齐逆向静态契约 smoke
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const cardTs = read('components/party-card/index.ts');
const cardWxml = read('components/party-card/index.wxml');
const cardWxss = read('components/party-card/index.wxss');
const idxWxml = read('pages/party/index.wxml');
const idxTs = read('pages/party/index.ts');
const idxWxss = read('pages/party/index.wxss');
const detailWxml = read('pages/party/detail/index.wxml');
const detailWxss = read('pages/party/detail/index.wxss');
const detailTs = read('pages/party/detail/index.ts');
const publishWxml = read('pages/party/publish/index.wxml');
const publishWxss = read('pages/party/publish/index.wxss');
const msgWxml = read('pages/party/messages/index.wxml');
const msgWxss = read('pages/party/messages/index.wxss');

// 横卡 + 94rpx 文字徽章 + 细进度条 + 局长名可点
assert.match(cardWxss, /94rpx/, 'PartyCard 使用 94rpx 徽章');
assert.match(cardWxml, /party\.progress/, 'PartyCard 保留进度字段');
assert.match(cardWxml, /catchtap="onHostTap"/, 'PartyCard 局长名可点且阻止冒泡');
assert.match(cardTs, /hosttap/, 'PartyCard 派发 hosttap 事件');
assert.ok(!/<image[^>]*badge|badge[^>]*<image/.test(cardWxml), 'PartyCard 徽章不新增图片');

// 首页：翻牌 + 双入口 + sticky 筛选 + 悬浮搜索 + 保留消息入口
assert.match(idxWxml, /gathered/, '首页保留已攒人数');
assert.match(idxWxml, /goJoinList/, '首页保留我加入的局入口');
assert.match(idxWxml, /goPublish/, '首页保留发起攒局入口');
assert.match(idxWxml, /goMessages/, '首页保留消息入口');
assert.match(idxWxml, /goSearch/, '首页保留悬浮搜索入口');
assert.match(idxWxss, /position:\s*sticky/, '首页筛选条吸顶');
assert.match(idxTs, /onHostTap|pages\/party\/detail\/index\?id=/, '首页局长名跳详情');

// 详情：横滑席位卡/mini 条/下拉菜单/贴顶标签/单行输入/蓝气泡/自动开局长卡
assert.match(detailWxml, /showMini/, '详情 START 折叠 mini 条');
assert.match(detailWxml, /onMore/, '详情保留更多入口');
assert.match(detailWxml, /showOperation/, '详情操作区使用下拉菜单');
assert.match(detailWxml, /<input/, '详情输入栏改为单行 input');
assert.match(detailWxss, /position:\s*sticky/, '详情标签贴顶');
assert.match(detailWxss, /height:\s*100vh/, '详情保留 100vh 几何隔离');
assert.ok(!/class="page-body"[^>]*style="[^"]*fixed/.test(detailWxml), '详情底栏不 fixed');
assert.match(detailTs, /pendingHostCard/, '详情支持 hostCard=1 自动打开局长卡');
assert.match(detailTs, /openCard\(detail\.hostCard, 0\)/, '自动打开局长卡复用 openCard');
// P26-W3：多条「补充」内容流前端兼容 + 擦亮弹窗
assert.match(detailTs, /interface PartyContentBlock[\s\S]*?isSupplement: boolean;/, '详情定义多条内容块视图');
assert.match(detailTs, /\(detail\.supplements \?\? \[\]\)\.forEach/, '详情兼容展示 supplements 多条补充');
assert.match(detailWxml, /wx:for="\{\{contentBlocks\}\}"[\s\S]*?supplement-time[\s\S]*?补充/, '详情渲染多条内容与「补充」标注');
assert.match(detailWxml, /wx:if="\{\{showRefreshModal\}\}"/, '擦亮改为页内弹窗');
assert.match(detailWxml, /bindtap="confirmRefresh"[\s\S]*?config\.refreshCost[\s\S]*?校园豆/, '擦亮弹窗保留校园豆消耗');
assert.match(detailTs, /confirmRefresh\(\)[\s\S]*?refreshParty\(this\.data\.id\)/, '确认擦亮调用 refreshParty');

// 发布：色条 chip + 单按钮
assert.match(publishWxml, /bottom-bar/, '发布保留 bottom-bar');
assert.match(publishWxml, /costText/, '发布保留校园豆消耗文案');
assert.match(publishWxml, /tag-text-dark/, '发布浅色主题 chip 使用深色文字');
assert.ok(!/取消/.test(publishWxml), '发布页去除取消按钮');

// 消息：未读黄底 + 新文案
assert.match(msgWxml, /攒局新增/, '消息页新增 N 条文案');
assert.match(msgWxml, /暂无新消息/, '消息页空态暂无新消息');
assert.match(msgWxss, /#FFFACD|FFFACD/i, '消息未读黄底');

for (const [name, wxml] of [['card', cardWxml], ['index', idxWxml], ['detail', detailWxml], ['publish', publishWxml], ['messages', msgWxml]]) {
  assert.ok(!/\.(indexOf|map|filter|slice|trim|join)\(/.test(wxml) && !wxml.includes('|| []') && !wxml.includes('|| {}'), `${name} WXML 不得包含方法调用/数组对象字面量`);
}

console.log('smoke-p18-party: ALL PASS');
