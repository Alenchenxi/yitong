import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P18-9 校园豆页对齐逆向（packagesMy/score + packagesA/scoreShop）静态契约 smoke
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const ts = read('pages/points/index.ts');
const wxml = read('pages/points/index.wxml');
const wxss = read('pages/points/index.wxss');
const json = JSON.parse(read('pages/points/index.json'));

// 1. 几何隔离骨架 + scroll-view 刷新/触底/锚点
assert.equal(json.enablePullDownRefresh, undefined, 'json 去掉 enablePullDownRefresh');
assert.ok(!json.enablePullDownRefresh, 'json 不再开启页面级下拉刷新');
assert.match(wxss, /\.page\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*height:\s*100vh/s, '.page 纵向 flex + 100vh');
assert.match(wxss, /\.page-body\s*\{[^}]*flex:\s*1/s, '.page-body flex:1 内滚');
assert.match(wxss, /\.page-body\s*\{[^}]*min-height:\s*0/s, '.page-body min-height:0');
assert.ok(!/position:\s*fixed/.test(wxss), '顶部面板普通布局（非 fixed）');
assert.match(wxml, /<scroll-view[^>]*class="page-body"[^>]*scroll-y/s, '内容收进 scroll-view.page-body');
assert.match(wxml, /refresher-enabled="\{\{true\}\}"/, 'scroll-view 开启 refresher');
assert.match(wxml, /refresher-triggered="\{\{refreshing\}\}"/, 'refresher 受控态');
assert.match(wxml, /bindrefresherrefresh="onRefresh"/, '下拉刷新走 scroll-view refresher');
assert.match(wxml, /bindscrolltolower="onScrollLower"/, '触底走 bindscrolltolower');
assert.match(wxml, /scroll-into-view="\{\{scrollIntoView\}\}"/, 'goTasks 走 scroll-into-view');
assert.ok(!/\bonReachBottom\s*\(|\bonPullDownRefresh\s*\(/.test(ts), 'TS 移除页面级 onReachBottom / onPullDownRefresh');
assert.ok(!/wx\.pageScrollTo\s*\(/.test(ts), 'TS 移除 wx.pageScrollTo');
assert.match(ts, /onScrollLower\([\s\S]*loadLedger\(false\)/, 'onScrollLower 自动加载下一屏');
assert.match(ts, /onRefresh\([\s\S]*refreshing:\s*true[\s\S]*reloadAll\(\)[\s\S]*refreshing:\s*false/, 'onRefresh 受控刷新');
assert.match(ts, /scrollIntoView:\s*'points-tasks'/, 'goTasks 定位 #points-tasks');
assert.match(wxml, /id="points-tasks"/, '任务列表锚点存在');

// 2. 顶部面板：主题色数字 58rpx 居中 + 校园豆 + 双 324×74rpx 胶囊 tab
assert.match(wxss, /\.score-text\s*\{[^}]*font-size:\s*58rpx/s, '余额数字 58rpx');
assert.match(wxss, /\.score-panel\s*\{[^}]*height:\s*332rpx[^}]*padding:\s*60rpx 40rpx 26rpx/s, '顶部面板对齐逆向：332rpx 高 + 60/26 内边距');
assert.match(wxss, /\.score-tip\s*\{[^}]*flex:\s*1/s, '校园豆标签撑满中部空间（对齐逆向 .score-tip flex:1）');
assert.match(wxss, /\.score-text\s*\{[^}]*color:\s*var\(--yt-primary\)/s, '数字使用主题色');
assert.match(wxss, /\.score-tip\s*\{[^}]*font-size:\s*22rpx/s, '校园豆 22rpx');
assert.match(wxml, /class="score-tip">校园豆</, '校园豆标签');
assert.match(wxss, /\.score-button\s*\{[^}]*width:\s*324rpx[^}]*height:\s*74rpx/s, 'tab 胶囊 324×74rpx');
assert.match(wxss, /\.score-button\s*\{[^}]*border-radius:\s*37rpx/s, 'tab 胶囊圆角');
assert.match(wxss, /\.score-button\s*\{[^}]*background:\s*var\(--color-bg-2\)[^}]*color:\s*var\(--color-text-disabled\)/s, '未激活 bg-2 + 禁用色文字');
assert.match(wxss, /\.score-button-active\s*\{[^}]*background:\s*var\(--yt-primary\)[^}]*color:\s*var\(--yt-text-main\)/s, '激活主题色填充 + 主文字');
assert.match(wxml, /class="score-button \{\{activeTab === 'record' \? 'score-button-active' : ''\}\}"[\s\S]*校园豆记录/, '校园豆记录 tab');
assert.match(wxml, /class="score-button \{\{activeTab === 'gain' \? 'score-button-active' : ''\}\}"[\s\S]*校园豆获得/, '校园豆获得 tab');
assert.match(ts, /activeTab:\s*'record' as ActiveTab/, 'activeTab 默认 record');
assert.match(ts, /switchTab\(/, 'tab 切换处理');
assert.ok(!/hero-top|hero-chip|hero-balance|hero-tip|hero-side/.test(wxml), '去掉面板今日已得/补签卡/已达上限提示');
assert.ok(!/\.hero\s*\{|linear-gradient\(135deg,\s*var\(--yt-primary-light\)/.test(wxss), '去渐变圆角面板');
const panelBlock = wxml.slice(wxml.indexOf('class="score-panel"'), wxml.indexOf('<scroll-view'));
assert.ok(panelBlock.includes('score-text') && panelBlock.includes('score-tip') && panelBlock.includes('score-tabs'), '顶部面板含数字/校园豆/tab');
assert.ok(!/todayEarned|makeupCards|summary\.capped/.test(panelBlock), '顶部面板不展示今日已得/补签卡/已达上限');

// 3. 记录 tab：描边卡 / +号 / 统一描述色 / 自动触底 / 失败重试 / LEDGER_MAX / 空态
assert.match(wxss, /\.ledger-card\s*\{[^}]*border:\s*12rpx solid var\(--color-border\)/s, '明细描边卡');
assert.match(wxss, /\.ledger-card\s*\{[^}]*border-radius:\s*22rpx/s, '描边卡圆角');
assert.ok(!/balanceText/.test(ts) && !/deltaClass/.test(ts), 'LedgerItemView 删除 balanceText / deltaClass');
assert.match(ts, /interface LedgerItemView\s*\{[^}]*id:\s*string;[^}]*title:\s*string;[^}]*timeText:\s*string;[^}]*deltaText:\s*string;[^}]*\}/s, 'LedgerItemView 精简为 4 字段');
assert.match(ts, /deltaText:\s*item\.delta >= 0 \? `\+\$\{item\.delta\}` : `\$\{item\.delta\}`/, 'delta>=0 带 + 号');
assert.match(wxss, /\.ledger-delta\s*\{[^}]*color:\s*var\(--color-text-desc\)/s, '收支统一描述色');
assert.ok(!/ledger-income|ledger-expense/.test(wxss), '移除收支分色类');
assert.match(ts, /ledgerLoadMoreFailed:\s*false/, '失败态字段');
assert.match(ts, /if \(reset\)[\s\S]*else \{[\s\S]*ledgerLoadMoreFailed:\s*true/, '仅追加失败才置重试态');
assert.match(wxml, /wx:if="\{\{ledgerLoadMoreFailed\}\}" bindtap="onLedgerMore">加载更多</, '失败才显示加载更多重试');
assert.match(wxml, /wx:elif="\{\{ledgerHasMore && !ledgerLimitReached\}\}" bindtap="onLedgerMore"/, '还有更多时提供可点击加载更多入口');
assert.match(ts, /onScrollLower\(\) \{[\s\S]*?activeTab !== 'record'[\s\S]*?loadLedger\(false\)/, '非记录 tab 触底不请求明细');
assert.match(ts, /LEDGER_MAX = 500/, 'LEDGER_MAX=500 保留');
assert.match(wxml, /ledgerLimitReached\}\}">\{\{ledgerLimitText\}\}/, '达上限显示截断文案');
assert.match(wxml, /<view class="ledger-end" wx:else>已加载全部<\/view>/, '未达上限显示已加载全部');
assert.match(wxml, /这里目前空空如也/, '空态文案');

// 4. 获得 tab：对齐逆向 score 长图的三段规则卡（获取途径表 / 备注 / 如何使用）
const gainStart = wxml.indexOf('wx:elif="{{activeTab === \'gain\'}}"');
const calendarStart = wxml.indexOf('id="points-calendar"');
const gainBlock = gainStart >= 0 && calendarStart > gainStart ? wxml.slice(gainStart, calendarStart) : '';
assert.ok(gainBlock.length > 0, '获得 tab 存在');
assert.ok(!/<image/.test(gainBlock), '获得 tab 规则卡使用 WXML 文本表格（不依赖静态图片）');
assert.ok(!/<image/.test(wxml), '页面不新增图片');
assert.ok(wxml.indexOf('id="points-tasks"') > gainStart, '任务列表在获得 tab 规则内容之后展示');
assert.match(gainBlock, /gain-card rules-card[\s\S]*校园豆获取途径[\s\S]*rules-row rules-head[\s\S]*获取途径[\s\S]*校园豆/, '获取途径表头');
assert.match(gainBlock, /gain-card notes-card[\s\S]*备注[\s\S]*gainNotes/, '备注卡');
assert.match(gainBlock, /gain-card usage-card[\s\S]*如何使用校园豆[\s\S]*gainUsageLines/, '使用说明卡');
assert.match(ts, /buildGainRules\(tasks\)/, '由 getPointsTasks 动态拼规则');
assert.match(ts, /daily:\s*tasks\.dailyTasks\.map\(\(t\) => toGainRuleView\('daily', t\)\)/, '每日任务规则取自 dailyTasks 标题/奖励');
assert.match(ts, /oneTime:\s*tasks\.oneTimeTasks\.map\(\(t\) => toGainRuleView\('once', t\)\)/, '一次性任务规则取自 oneTimeTasks');
assert.match(ts, /title:\s*t\.title[\s\S]*rewardText:\s*`\+\$\{t\.reward\}`/, '规则标题/奖励动态取值');
assert.match(ts, /每日校园豆获取上限 \$\{tasks\.dailyCap\}/, '每日上限取 tasks.dailyCap 不写死');
assert.match(ts, /连续签到每满 7 天额外 \+15/, '静态规则：连续 7 天 +15');
assert.match(ts, /连续签到每满 30 天赠送 1 张补签卡/, '静态规则：满 30 天赠补签卡');
assert.match(ts, /function buildGainNotes\(dailyCap: number\)/, '备注卡动态生成');
assert.match(ts, /const GAIN_USAGE_LINES/, '使用说明常量');
assert.match(wxml, /wx:for="\{\{gainDailyRules\}\}" wx:key="key"/, '每日规则渲染');
assert.match(wxml, /wx:for="\{\{gainOneTimeRules\}\}" wx:key="key"/, '一次性规则渲染');
assert.match(wxml, /wx:for="\{\{gainStaticRules\}\}" wx:key="key"/, '静态规则渲染');
assert.match(wxml, /wx:for="\{\{gainNotes\}\}" wx:key="key"/, '备注渲染');
assert.match(wxml, /wx:for="\{\{gainUsageLines\}\}" wx:key="key"/, '使用说明渲染');

// 5. 签到日历：TS 预计算 linkLeft/linkRight、可补描边+补角标、已补无角标、去✓、今日显示今
assert.match(ts, /interface CalendarCellView\s*\{[^}]*linkLeft:\s*boolean;[^}]*linkRight:\s*boolean;/s, 'CalendarCellView 含 linkLeft/linkRight');
assert.match(ts, /cell\.linkLeft = col !== 0 && !!prev && !prev\.blank && prev\.checkedIn/, '连接条左：列首不画');
assert.match(ts, /cell\.linkRight = col !== 6 && !!next && !next\.blank && next\.checkedIn/, '连接条右：列尾不画');
assert.match(ts, /dayText:\s*d\.isToday \? '今' : String\(Number\(d\.date\.slice\(8, 10\)\)\)/, '今日圆内显示「今」');
assert.ok(!/'✓'|'补'/.test(ts.slice(ts.indexOf('function buildCalendarCells'), ts.indexOf('function toTaskView'))), 'buildCalendarCells 不再产出 ✓/已补角标文字');
assert.match(ts, /canMakeup/, '可补日标记');
assert.match(wxml, /wx:if="\{\{item\.linkLeft\}\}" class="day-link day-link-left"/, '左连接条渲染');
assert.match(wxml, /wx:if="\{\{item\.linkRight\}\}" class="day-link day-link-right"/, '右连接条渲染');
assert.match(wxml, /wx:if="\{\{item\.canMakeup\}\}" class="day-badge">补</, '可补日右下「补」圆标');
assert.match(wxss, /\.cell-missed \.day-num\s*\{[^}]*border:\s*2rpx solid var\(--yt-primary\)/s, '可补日主题描边圆');
assert.match(wxss, /\.cell-makeup \.day-num\s*\{[^}]*background:\s*var\(--yt-primary-light\)/s, '已补签浅色填充');
assert.match(ts, /content:\s*'亡羊补牢 未为晚也'[\s\S]*?showCancel:\s*false/, '点已补签弹「亡羊补牢 未为晚也」无取消');
assert.match(wxml, /已连续签到[\s\S]*?sign-stat-num">\{\{summary\.checkinStreak\}\}[\s\S]*?本月已签[\s\S]*?sign-stat-num">\{\{calendarCheckedDays\}\}[\s\S]*?补签卡[\s\S]*?sign-stat-num">\{\{summary\.makeupCards\}\}/, '状态行三项');
assert.match(ts, /calendarCheckedDays:\s*cal\.checkedDays/, '本月已签取 calendar.checkedDays');
// 保留项
assert.match(wxml, /bindtap="doCheckin"[\s\S]*立即签到 \+5/, '保留立即签到');
assert.match(wxml, /bindtap="backToCurrentMonth">回到本月/, '保留回到本月');
assert.match(wxml, /calendar-legend/, '保留图例');
assert.match(wxml, /id="points-tasks"/, '保留任务列表');
assert.match(wxml, /low-balance/, '保留余额不足');
assert.match(ts, /title:\s*'补签卡不足'/, '补签卡不足弹窗保留');
assert.match(ts, /POINTS_INSUFFICIENT_CODE/, '81001 余额不足处理保留');
assert.match(ts, /reportShareTask\('miniprogram'\)/, '校园豆页分享上报保留');

// 6. 暗色覆写：实心圆/连接条/激活 tab -> --yt-primary-light 填充 + --color-text-base 文字
assert.match(wxss, /\.theme-dark \.cell-checked \.day-num\s*\{[^}]*background:\s*var\(--yt-primary-light\)[^}]*color:\s*var\(--color-text-base\)/s, '暗色实心圆覆写');
assert.match(wxss, /\.theme-dark \.day-link\s*\{[^}]*background:\s*var\(--yt-primary-light\)/s, '暗色连接条覆写');
assert.match(wxss, /\.theme-dark \.score-button-active\s*\{[^}]*background:\s*var\(--yt-primary-light\)[^}]*color:\s*var\(--color-text-base\)/s, '暗色激活 tab 覆写');
assert.match(wxss, /\.theme-dark \.day-badge\s*\{[^}]*background:\s*var\(--yt-primary-light\)[^}]*color:\s*var\(--color-text-base\)/s, '暗色补角标覆写');

// 7. WXML 合规：无方法调用/数组对象字面量；标签平衡
for (const [name, src] of [['points', wxml]]) {
  assert.ok(
    !/\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(src) && !src.includes('|| []') && !src.includes('|| {}'),
    `${name} WXML 不得包含方法调用/数组对象字面量`,
  );
}
const noComments = wxml.replace(/<!--[\s\S]*?-->/g, '');
const stack = [];
const tagRe = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
let m;
while ((m = tagRe.exec(noComments)) !== null) {
  const [, closing, tag, , selfClose] = m;
  if (selfClose === '/') continue;
  if (closing === '/') {
    const top = stack.pop();
    assert.equal(top, tag, `WXML 标签不平衡：期望 </${top}> 实际 </${tag}>`);
  } else {
    stack.push(tag);
  }
}
assert.deepEqual(stack, [], `WXML 标签未闭合：${stack.join(',')}`);
assert.ok(wxml.includes('theme-{{theme}} theme-color-{{themeColorName}}'), '主题根类保留');

const orderIdx = ['ledger-card', 'low-balance', 'rules-card', 'notes-card', 'usage-card', 'calendar-card', 'tasks-card'].map((k) => wxml.indexOf(k));
assert.ok(orderIdx.every((n) => n >= 0), '顺序区块均存在（记录 / 获得规则卡 / 日历 / 任务）');
assert.ok(orderIdx[0] < orderIdx[1] && orderIdx[1] < orderIdx[2], '记录 tab 在获得 tab 之前，低余额提示移入获得 tab');
assert.ok(orderIdx[2] < orderIdx[3] && orderIdx[3] < orderIdx[4], '获得 tab 依次为获取途径 / 备注 / 如何使用');
assert.ok(orderIdx[4] < orderIdx[5] && orderIdx[5] < orderIdx[6], '签到日历在任务卡前且均在获得 tab 内');
assert.match(ts, /goTasks\(\)\s*\{[\s\S]*activeTab !== 'gain'[\s\S]*setData\(\{ activeTab: 'gain' \}/, 'goTasks 切换到获得 tab 后定位任务');

console.log('smoke-p18-points: ALL PASS');
