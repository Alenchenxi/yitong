import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// P23-02 管理端运营 panel：热搜词商业标记 / 新建版块 logo / 活动专题与话题编辑 + 关联帖子
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const serverRoot = resolve(root, '../server');
const readServer = (path) => readFileSync(resolve(serverRoot, path), 'utf8');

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
}

// ===== 后端契约为已有接口，不改后端 =====
const controller = readServer('src/modules/admin/admin.controller.ts');
for (const pattern of [
  /@Get\('hot-searches'\)/,
  /@Put\('hot-searches\/:id\/business'\)/,
  /@Put\('activity-topics\/:id'\)/,
  /@Post\('activity-topics\/:id\/posts'\)/,
  /@Delete\('activity-topics\/:id\/posts\/:postId'\)/,
  /@Put\('topics\/:id'\)/,
  /@Post\('posts\/:id\/topic'\)/,
]) {
  assert.match(controller, pattern, `后端缺少管理接口：${pattern}`);
}
// P25：关联帖子查看改走管理端列表接口（含草稿/各状态，分页+搜索），不再依赖前台只读接口
assert.match(controller, /@Get\('activity-topics\/:id\/posts'\)/, '活动专题关联帖子管理端列表接口');
assert.match(controller, /@Get\('topics\/:id\/posts'\)/, '话题关联帖子管理端列表接口');
const confessionController = readServer('src/modules/confession/confession.controller.ts');
assert.match(confessionController, /@Get\('activity-topics\/:id'\)/, '前台专题详情保留');

// ===== services/admin.ts：已有封装核对 + 新增封装 =====
const adminService = read('services/admin.ts');
assert.match(adminService, /export interface AdminHotSearchVo[\s\S]*?isBusiness: boolean/);
assert.match(adminService, /export function listHotSearchesAdmin\(keyword\?: string\)/);
assert.match(adminService, /export function updateHotSearchBusinessAdmin\(id: string, isBusiness: boolean\)/);
assert.match(adminService, /\/admin\/hot-searches\/\$\{id\}\/business/);
assert.match(adminService, /export function updateActivityTopicAdmin\(/);
assert.match(adminService, /url: `\/admin\/activity-topics\/\$\{id\}`, method: 'PUT'/);
assert.match(adminService, /export function addActivityTopicPostAdmin\(/);
assert.match(adminService, /url: `\/admin\/activity-topics\/\$\{id\}\/posts`/);
assert.match(adminService, /export function removeActivityTopicPostAdmin\(/);
assert.match(adminService, /url: `\/admin\/activity-topics\/\$\{id\}\/posts\/\$\{postId\}`,?[\s\S]{0,40}?method: 'DELETE'/);
assert.match(adminService, /export function listActivityTopicPostsAdmin\(/);
assert.match(adminService, /url: `\/admin\/activity-topics\/\$\{id\}\/posts\?page=\$\{page\}&pageSize=\$\{pageSize\}/);
assert.match(adminService, /export function updateTopicAdmin\(/);
assert.match(adminService, /url: `\/admin\/topics\/\$\{id\}`, method: 'PUT'/);
assert.match(adminService, /export function setPostTopicAdmin\(/);
assert.match(adminService, /url: `\/admin\/posts\/\$\{postId\}\/topic`,?[\s\S]{0,40}?method: 'POST'/);
assert.match(adminService, /export function listTopicPostsAdmin\(/);
assert.match(adminService, /url: `\/admin\/topics\/\$\{id\}\/posts\?page=\$\{page\}&pageSize=\$\{pageSize\}/);

// ===== ops/index.ts：结构与方法 =====
const ops = read('components/admin-panels/ops/index.ts');
assert.match(ops, /hot: '热搜词'/);
assert.match(ops, /^\s*'hot',$/m);
assert.match(ops, /sub === 'hot' && this\.data\.hotTogglingId/);
assert.match(ops, /sub === 'hot'\)[\s\S]*?listHotSearchesAdmin\(keyword \|\| undefined\)/);
assert.match(ops, /onHotSearchInput\(e: WechatMiniprogram\.Input\)/);
assert.match(ops, /searchHotSearches\(\)/);
assert.match(ops, /toggleHotSearchBusiness\(e: WechatMiniprogram\.SwitchChange\)/);
assert.match(ops, /if \(!id \|\| this\.data\.loading \|\| this\.data\.hotTogglingId\) return;/);
assert.match(ops, /updateHotSearchBusinessAdmin\(id, next\)/);
assert.ok((ops.match(/\[`hotSearches\[\$\{index\}\]\.isBusiness`\]/g) ?? []).length >= 2, '热搜开关需乐观更新 + 失败回滚');

// 新建版块 logo：上传 + 输入 + 提交带 logo + 创建后重置
const createBoardBlock = ops.slice(ops.indexOf('async createBoard()'), ops.indexOf('async toggleBoard('));
assert.match(createBoardBlock, /logo: this\.data\.bdLogo\.trim\(\) \|\| null/);
assert.match(createBoardBlock, /bdLogo: ''/);
assert.match(ops, /chooseNewBoardLogo\(\)[\s\S]*?uploadImage\(file\.tempFilePath, 'community'\)[\s\S]*?bdLogo: url/);
assert.match(ops, /bdLogo: '' as string|bdLogo: '',/);
assert.match(ops, /'bgName' \| 'bgSortOrder' \| 'bdName' \| 'bdIntro' \| 'bdSortOrder' \| 'bdLogo'/);

// 活动专题编辑 + 关联帖子
assert.match(ops, /toggleActStatus\(e: WechatMiniprogram\.TouchEvent\)/);
assert.match(ops, /startEditAct\(e: WechatMiniprogram\.TouchEvent\)/);
assert.match(ops, /chooseActCover\(\)[\s\S]*?uploadImage\(file\.tempFilePath, 'activity'\)/);
assert.match(ops, /saveAct\(\)[\s\S]*?updateActivityTopicAdmin/);
assert.match(ops, /toggleActLinks\(e: WechatMiniprogram\.TouchEvent\)/);
assert.match(ops, /addActLinkPost\(\)[\s\S]*?addActivityTopicPostAdmin\(topicId, postId, sortOrder\)/);
assert.match(ops, /removeActLinkPost\(e: WechatMiniprogram\.TouchEvent\)[\s\S]*?removeActivityTopicPostAdmin/);
assert.match(ops, /listActivityTopicPostsAdmin\(item\.id, page, 20, this\.data\.actLinkKeyword\)/);
assert.match(ops, /loadMoreActLinks\(\)/);
assert.match(ops, /searchActLinks\(\)/);

// 话题编辑 + 关联帖子
assert.match(ops, /toggleTopicStatus\(e: WechatMiniprogram\.TouchEvent\)/);
assert.match(ops, /startEditTopic\(e: WechatMiniprogram\.TouchEvent\)/);
assert.match(ops, /chooseTopicCover\(\)[\s\S]*?uploadImage\(file\.tempFilePath, 'activity'\)/);
assert.match(ops, /saveTopic\(\)[\s\S]*?updateTopicAdmin/);
assert.match(ops, /toggleTopicLinks\(e: WechatMiniprogram\.TouchEvent\)/);
assert.match(ops, /addTopicLinkPost\(\)[\s\S]*?setPostTopicAdmin\(postId, topicId\)/);
assert.match(ops, /removeTopicLinkPost\(e: WechatMiniprogram\.TouchEvent\)[\s\S]*?setPostTopicAdmin\(postId, null\)/);
assert.match(ops, /listTopicPostsAdmin\(item\.id, page, 20, this\.data\.topicLinkKeyword\)/);
assert.match(ops, /loadMoreTopicLinks\(\)/);
assert.match(ops, /searchTopicLinks\(\)/);

// 既有功能保持
for (const method of [
  'createAnn', 'toggleAnn', 'deleteAnn',
  'createAct', 'deleteAct',
  'createTopic', 'deleteTopic',
  'createTag', 'toggleTag', 'saveTag', 'deleteTag',
  'toggleJobFeature', 'savePrice', 'saveBoostPrice',
  'createBanner', 'toggleBanner', 'saveBanner', 'deleteBanner',
  'createBoardGroup', 'createBoard', 'toggleBoard', 'saveBoard',
  'toggleCommunity', 'saveCommunityProfile', 'approveCommunity', 'rejectCommunity',
  'toggleAnonymousContent', 'toggleJobModule', 'toggleNeedReview', 'toggleMerchantReview',
  'toggleFestivalTheme', 'saveFestivalForced', 'saveModerationWords',
]) {
  assert.ok(ops.includes(`${method}(`), `ops 既有方法丢失：${method}`);
}

// ===== ops/index.wxml =====
const wxml = read('components/admin-panels/ops/index.wxml');
assertBalancedWxml('components/admin-panels/ops/index.wxml', wxml);
assertWxmlClean('components/admin-panels/ops/index.wxml', wxml);
for (const sub of ['announce', 'activity', 'topic', 'tags', 'jobs', 'pricing', 'boost', 'banner', 'board', 'community', 'hot', 'settings']) {
  assert.ok(wxml.includes(`sub === '${sub}'`), `缺少 sub-tab 模板块：${sub}`);
}

// 热搜词
const hotBlock = wxml.slice(wxml.indexOf("sub === 'hot'"), wxml.indexOf("sub === 'settings'"));
assert.match(hotBlock, /wx:for="\{\{hotSearches\}\}"/);
assert.match(hotBlock, /bindinput="onHotSearchInput"/);
assert.match(hotBlock, /bindconfirm="searchHotSearches"/);
assert.match(hotBlock, /bindchange="toggleHotSearchBusiness"/);
assert.match(hotBlock, /hotTogglingId !== ''/);
assert.match(hotBlock, /\{\{item\.keyword\}\}/);
assert.match(hotBlock, /\{\{item\.isBusiness\}\}/);
assert.match(hotBlock, /暂无热搜词/);

// 新建版块表单带 logo（位于 createBoard 按钮之前）
const boardBlock = wxml.slice(wxml.indexOf("sub === 'board'"), wxml.indexOf("sub === 'community'"));
const createBoardForm = boardBlock.slice(0, boardBlock.indexOf('bindtap="createBoard"'));
assert.match(createBoardForm, /bindtap="chooseNewBoardLogo"/);
assert.match(createBoardForm, /data-field="bdLogo"/);
assert.match(createBoardForm, /class="adm-board-logo-thumb"/);
const editBoardBlock = boardBlock.slice(boardBlock.indexOf('editingBoardId'));
assert.match(editBoardBlock, /bindtap="chooseBoardLogo"/, '编辑版块 logo 上传保持');

// 活动专题：启停/编辑/关联帖子
const actBlock = wxml.slice(wxml.indexOf("sub === 'activity'"), wxml.indexOf("sub === 'topic'"));
for (const binding of [
  'bindtap="toggleActStatus"', 'bindtap="startEditAct"', 'bindtap="toggleActLinks"',
  'bindtap="saveAct"', 'bindtap="cancelEditAct"', 'bindtap="chooseActCover"',
  'bindchange="onEditActStatusChange"', 'bindinput="onEditActInput"',
  'bindtap="addActLinkPost"', 'bindtap="removeActLinkPost"', 'bindtap="closeActLinks"',
]) {
  assert.ok(actBlock.includes(binding), `活动专题缺少交互：${binding}`);
}
for (const field of ['editingActTitle', 'editingActDesc', 'editingActCover', 'editingActSort']) {
  assert.ok(actBlock.includes(`data-field="${field}"`) || actBlock.includes(`{{${field}}}`), `活动专题编辑缺少字段：${field}`);
}
assert.match(actBlock, /actStatusOptions\[editingActStatusIndex\]\.label/);
assert.match(actBlock, /wx:for="\{\{actLinkPosts\}\}"/);
assert.match(actBlock, /含草稿\/待审\/已拒绝\/已删除/);
assert.match(actBlock, /bindtap="searchActLinks"/);
assert.match(actBlock, /bindtap="loadMoreActLinks"/);

// 话题：启停/编辑/关联帖子
const topicBlock = wxml.slice(wxml.indexOf("sub === 'topic'"), wxml.indexOf("sub === 'tags'"));
for (const binding of [
  'bindtap="toggleTopicStatus"', 'bindtap="startEditTopic"', 'bindtap="toggleTopicLinks"',
  'bindtap="saveTopic"', 'bindtap="cancelEditTopic"', 'bindtap="chooseTopicCover"',
  'bindchange="onEditTopicStatusChange"', 'bindinput="onEditTopicInput"',
  'bindinput="onTopicNewPostInput"', 'bindtap="addTopicLinkPost"',
  'bindtap="removeTopicLinkPost"', 'bindtap="loadMoreTopicLinks"', 'bindtap="closeTopicLinks"',
]) {
  assert.ok(topicBlock.includes(binding), `话题缺少交互：${binding}`);
}
for (const field of ['editingTopicName', 'editingTopicDesc', 'editingTopicCover', 'editingTopicSort']) {
  assert.ok(topicBlock.includes(`data-field="${field}"`) || topicBlock.includes(`{{${field}}}`), `话题编辑缺少字段：${field}`);
}
assert.match(topicBlock, /topicStatusOptions\[editingTopicStatusIndex\]\.label/);
assert.match(topicBlock, /wx:for="\{\{topicLinkPosts\}\}"/);
assert.match(topicBlock, /topicLinkPosts\.length < topicLinkTotal/);
assert.match(topicBlock, /含草稿\/待审\/已拒绝\/已删除/);
assert.match(topicBlock, /bindtap="searchTopicLinks"/);

// ===== ops/index.wxss：主题 token =====
const wxss = read('components/admin-panels/ops/index.wxss');
assert.match(wxss, /\.adm-hot-tag[\s\S]*?var\(--yt-primary-light\)[\s\S]*?var\(--yt-primary-dark\)/);
assert.match(wxss, /\.adm-link-item[\s\S]*?var\(--yt-bg\)[\s\S]*?var\(--yt-border\)/);

console.log('admin ops P23-02 smoke: ok');
