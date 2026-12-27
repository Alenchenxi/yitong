import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P24 W3 兼职招聘 UI/UX 逆向对齐静态契约 smoke：
// 卡片复用 / 筛选摘要 / 详情几何隔离底栏 / 报名与发布表单几何隔离 / 主题与无新增图片。
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));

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

function ruleBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `缺少样式规则 ${selector}`);
  return match[1];
}

const templates = [
  ['components/job-card/job-card.wxml'],
  ['pages/job/index.wxml'],
  ['pages/job/search/index.wxml'],
  ['pages/job/detail/index.wxml'],
  ['pages/job/apply/index.wxml'],
  ['pages/job/publish/index.wxml'],
  ['pages/job/post-create/index.wxml'],
  ['pages/job/my-applications/index.wxml'],
  ['pages/job/history/index.wxml'],
  ['pages/merchant/job-detail/index.wxml'],
];
for (const [rel] of templates) {
  const wxml = read(rel);
  assertBalancedWxml(rel, wxml);
  assertWxmlClean(rel, wxml);
}

// ===== 1. 岗位卡片：复用组件，且承载平台徽标/距离 =====
const jobCardWxml = read('components/job-card/job-card.wxml');
const jobCardWxss = read('components/job-card/job-card.wxss');
assert.match(jobCardWxml, /平台发布/, '卡片保留平台发布徽标');
assert.match(jobCardWxml, /job\.distance != null/, '卡片支持最近 tab 距离展示');
assert.match(jobCardWxml, /job-card-hover/, '卡片提供按压反馈');
assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(jobCardWxss), 'job-card wxss 不得硬编码 hex');

const jobIndexJson = JSON.parse(read('pages/job/index.json'));
assert.equal(jobIndexJson.usingComponents['job-card'], '/components/job-card/job-card', '兼职广场复用 job-card 组件');
assert.match(read('pages/job/index.wxml'), /<job-card\b/, '兼职广场列表使用 job-card');
assert.match(read('pages/job/index.wxml'), /applied-bar/, '兼职广场展示已应用筛选摘要');
assert.match(read('pages/job/index.wxml'), /clearAppliedFilter/, '筛选摘要支持一键清除');
const jobIndexTs = read('pages/job/index.ts');
assert.match(jobIndexTs, /filterSummary:/, 'TS 维护筛选摘要文案');
assert.match(jobIndexTs, /clearAppliedFilter\(\)/, 'TS 提供清除筛选方法');
assert.match(jobIndexTs, /skeletonItems:/, '首屏骨架数据在 TS 声明');

// ===== 2. 搜索页：筛选折叠 + 清空关键词 + 复用卡片 =====
const jobSearchJson = JSON.parse(read('pages/job/search/index.json'));
assert.equal(jobSearchJson.usingComponents['job-card'], '/components/job-card/job-card', '搜索页复用 job-card 组件');
const jobSearchWxml = read('pages/job/search/index.wxml');
const jobSearchTs = read('pages/job/search/index.ts');
assert.match(jobSearchWxml, /filterExpanded/, '搜索页筛选面板支持展开/收起');
assert.match(jobSearchWxml, /clearKeyword/, '搜索框支持一键清空关键词');
assert.match(jobSearchTs, /toggleFilter\(\)/, 'TS 提供筛选折叠切换');
assert.match(jobSearchTs, /clearKeyword\(\)/, 'TS 提供关键词清空');
assert.match(jobSearchTs, /filterExpanded: false/, '搜索后自动收起筛选区');

// ===== 3. 详情页：几何隔离骨架 + 底部操作栏 =====
const detailWxml = read('pages/job/detail/index.wxml');
const detailWxss = read('pages/job/detail/index.wxss');
assert.match(detailWxml, /page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, '详情页主题根类保留');
assert.match(detailWxml, /<scroll-view class="detail-scroll"/, '详情内容收进 scroll-view');
assert.match(detailWxml, /class="bottom-bar"/, '详情页底部操作栏普通布局常驻');
assert.ok(!/position:\s*fixed/.test(ruleBlock(detailWxss, '.bottom-bar')), '详情底栏不得使用 fixed');
assert.match(ruleBlock(detailWxss, '.page'), /height:\s*100vh/, '详情页根容器定高');
assert.match(ruleBlock(detailWxss, '.page'), /display:\s*flex/, '详情页纵向 flex 几何隔离');
assert.match(detailWxml, /post\.myApplication \? \(post\.myApplication\.conversationId \? '聊一聊' : '已投递'\) : '立即报名'/, 'P26 详情报名按钮按状态显示 聊一聊/已投递/立即报名');
assert.match(detailWxml, /请联系发布方报名/, 'CONTACT_ONLY 状态保留');
assert.match(detailWxml, /bindtap="onFavorite"/, '详情保留收藏');
assert.match(detailWxml, /open-type="share"/, '详情保留分享');
assert.match(detailWxml, /bindtap="onReport"/, '详情保留举报');
assert.match(detailWxml, /<report-sheet/, '详情页统一举报弹层保留');
assert.match(detailWxml, /reviewAppId && !reportSheetVisible/, '商家评价弹层避让举报弹层');
assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(detailWxss), 'job/detail wxss 不得硬编码 hex');
assert.match(detailWxss, /\.page-theme-root\.theme-dark/, '详情页暗色 primary-dark 覆写保留');

// ===== 4. 报名页：几何隔离表单 + 多行回答 + 简历完整度 =====
const applyWxml = read('pages/job/apply/index.wxml');
const applyWxss = read('pages/job/apply/index.wxss');
assert.match(applyWxml, /class="apply-shell"/, '报名表单使用几何隔离外壳');
assert.match(applyWxml, /<scroll-view class="apply-body"/, '报名表单内容收进 scroll-view');
assert.match(applyWxml, /class="apply-footer"/, '提交按钮普通布局常驻底部');
assert.ok(!/position:\s*fixed/.test(ruleBlock(applyWxss, '.apply-footer')), '报名提交栏不得使用 fixed');
assert.match(ruleBlock(applyWxss, '.apply-shell'), /height:\s*100vh/, '报名外壳定高');
assert.match(applyWxml, /<textarea[\s\S]*class="q-input"/, '报名问题使用多行输入');
assert.match(applyWxml, /resume\.completeness/, '报名页展示简历完整度');
assert.match(applyWxml, /success-contact[\s\S]*post\.contactPhone[\s\S]*post\.contactWechat/, '报名成功页联系方式保留');

// ===== 5. 发布向导 / 详情填写：几何隔离 + 步骤条 =====
const publishWxml = read('pages/job/publish/index.wxml');
const publishWxss = read('pages/job/publish/index.wxss');
assert.match(publishWxml, /step-head/, '发布向导展示步骤条');
assert.match(publishWxml, /wx:if="\{\{selectedKey === 'CUSTOM'\}\}"/, '自定义岗位类型输入保留');
assert.match(publishWxml, /placeholder="输入岗位类型"/, '自定义岗位类型占位保留');
assert.match(publishWxml, /bindinput="onCustomCategoryInput"/, '自定义岗位类型输入绑定保留');
assert.match(publishWxml, /<scroll-view class="body-scroll"/, '发布向导内容收进 scroll-view');
assert.ok(!/position:\s*fixed/.test(ruleBlock(publishWxss, '.action')), '发布向导底栏不得使用 fixed');
assert.match(ruleBlock(publishWxss, '.container'), /height:\s*100vh/, '发布向导外壳定高');

const postCreateWxml = read('pages/job/post-create/index.wxml');
const postCreateWxss = read('pages/job/post-create/index.wxss');
const postCreateTs = read('pages/job/post-create/index.ts');
assert.match(postCreateWxml, /<scroll-view class="body-scroll"/, '职位表单内容收进 scroll-view');
assert.ok(!/position:\s*fixed/.test(ruleBlock(postCreateWxss, '.action')), '职位表单底栏不得使用 fixed');
assert.match(ruleBlock(postCreateWxss, '.container'), /height:\s*100vh/, '职位表单外壳定高');
assert.equal(
  (postCreateWxml.match(/bindinput="onFieldInput"/g) ?? []).length,
  6,
  '职位表单保留标题/薪资/描述/微信/人数/要求 6 个字段输入绑定',
);
assert.match(postCreateWxml, /bindchange="onPickCommunity"/, '发布圈子选择保留');
assert.match(postCreateWxml, /bindtap="onChooseLocation"|bindtap="onChangeLocation"/, '工作地点重选保留');
assert.match(postCreateTs, /selectedKey === 'CUSTOM' \? this\.data\.customCategory\.trim\(\) : undefined/, '自定义岗位类型提交契约保留');

// ===== 6. 我的报名 / 浏览历史 / 商家详情 =====
const myAppsWxml = read('pages/job/my-applications/index.wxml');
assert.match(myAppsWxml, /summary-count/, '我的报名展示数量摘要');
assert.match(myAppsWxml, /<report-sheet/, '我的报名统一举报弹层保留');
assert.match(myAppsWxml, /reviewAppId && !reportSheetVisible/, '我的报名评价弹层避让举报弹层');
assert.match(myAppsWxml, /bindtap="confirmCancel"/, '取消报名入口保留');

const historyWxml = read('pages/job/history/index.wxml');
assert.match(historyWxml, /fmt\.dateTime\(item\.viewedAt\)/, '浏览历史展示浏览时间');
assert.match(historyWxml, /list-count/, '浏览历史展示总数');
for (const ext of ['wxml', 'wxss', 'ts', 'json']) {
  const src = read(`pages/job/history/index.${ext}`);
  // P32 取消不新增图片约束：允许引用 assets/icons、assets/images 图标/插画
  const stripped = src.replace(/\/assets\/(?:icons|images)\/[\w.-]+\.(?:png|jpe?g|gif|webp|svg)/gi, '');
  assert.doesNotMatch(stripped, /\.(png|jpe?g|gif|webp|svg)/i, `pages/job/history/index.${ext} 不得引用 assets 以外的图片`);
}
const historyWxss = read('pages/job/history/index.wxss');
assert.match(historyWxss, /\.page-theme-root\.theme-dark/, '浏览历史暗色 primary-dark 覆写');

const merchantDetailWxml = read('pages/merchant/job-detail/index.wxml');
const merchantDetailWxss = read('pages/merchant/job-detail/index.wxss');
assert.match(merchantDetailWxml, /status-pill/, '商家职位详情状态徽标使用 pill');
assert.match(merchantDetailWxml, /post\.urgent/, '商家职位详情展示急招徽标');
assert.match(merchantDetailWxml, /post\.online/, '商家职位详情展示可线上徽标');
assert.match(merchantDetailWxss, /\.status-pill\.status-PUBLISHED/, '商家职位详情状态色样式存在');

// ===== 7. 暗色覆写与既有增强保留 =====
for (const rel of ['pages/job/search/index.wxss', 'pages/job/apply/index.wxss']) {
  assert.match(read(rel), /\.page-theme-root\.theme-dark/, `${rel} 暗色 primary-dark 覆写`);
}
assert.match(jobIndexTs, /bindJobModulePageGuard\(this\)/, '兼职广场模块守卫保留');
assert.match(detailWxml, /平台发布/, '详情页平台发布徽标保留');
assert.match(detailWxml, /资质已认证/, '详情页商家认证标识保留');
assert.match(detailWxml, /兼职安全提示/, '详情页安全提示保留');
assert.ok(exists('pages/merchant/job-detail/index.wxml'), '商家职位详情页存在');

console.log('smoke-p24-job-ui: all passed');
