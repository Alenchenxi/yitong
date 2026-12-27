import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P18-7 社团 UI/UX 对齐逆向静态契约 smoke
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const textUtil = read('utils/society-text.ts');
const listWxml = read('components/society-list/index.wxml');
const listTs = read('components/society-list/index.ts');
const indexWxml = read('pages/society/index/index.wxml');
const indexWxss = read('pages/society/index/index.wxss');
const leaderWxml = read('pages/society/leaderboard/index.wxml');
const leaderWxss = read('pages/society/leaderboard/index.wxss');
const leaderTs = read('pages/society/leaderboard/index.ts');
const searchWxml = read('pages/society/search/index.wxml');
const searchTs = read('pages/society/search/index.ts');
const homeJson = read('pages/society/homepage/index.json');
const homeWxml = read('pages/society/homepage/index.wxml');
const homeWxss = read('pages/society/homepage/index.wxss');
const homeTs = read('pages/society/homepage/index.ts');

// S1 society-list + society-text
assert.match(textUtil, /export function/, '新增 society-text 分段纯函数');
assert.match(listTs, /keyword/, 'society-list 支持 keyword');
assert.match(listTs, /showSlogan/, 'society-list 支持 showSlogan');
assert.match(listWxml, /nameParts/, 'society-list 支持 nameParts 高亮分段');

// S2 首页
assert.match(indexWxml, /<swiper/, '首页榜单使用 swiper');
assert.match(indexWxml, /nextMargin|next-margin/, '首页榜单 swiper nextMargin');
assert.match(indexWxss, /position:\s*sticky/, '首页分类 chips 吸顶');
assert.match(indexWxss, /rotate/, '换一换旋转动画');
assert.ok(!/\.score|分数/.test(indexWxml), '首页榜单不展示分数');

// S3 榜单
assert.match(leaderWxml, /podium|领奖台|podium-/, '榜单领奖台');
assert.match(leaderWxss, /transform/, '榜单 tab 滑块过渡');
assert.match(leaderTs, /pageScrollTo/, '榜单底部固定条滚动定位');

// S4 搜索
assert.match(searchWxml, /bindconfirm/, '搜索按确认触发');
assert.ok(!/debounce|setTimeout/.test(searchTs), '搜索去除防抖');
assert.match(searchWxml, /keyword/, '搜索传 keyword 高亮');
assert.match(searchWxml, /showSlogan/, 'onlyTracked 关闭口号');

// S5 主页
assert.match(homeJson, /"navigationStyle"\s*:\s*"custom"/, '社团主页自定义导航');
assert.match(homeTs, /showShareMenu/, '主页开启右上角分享菜单');
assert.match(homeWxml, /搜索社团帖子/, '主页导航包含搜索社团帖子输入');
assert.match(homeWxml, /open-type="share"|nav-share/, '主页导航包含分享按钮（对齐逆向）');
assert.match(homeWxml, /nav-back/, '主页自定义导航返回');
assert.match(homeWxss, /position:\s*fixed/, '主页封面 fixed 固定');
assert.match(homeWxss, /position:\s*sticky/, '主页排序 chips 吸顶');
assert.match(homeTs, /focus=1/, '评论点击跳详情带 focus');
assert.match(homeWxml, /album|相册/, '主页相册 tab/3 列');

for (const [name, wxml] of [['index', indexWxml], ['leaderboard', leaderWxml], ['search', searchWxml], ['homepage', homeWxml], ['society-list', listWxml]]) {
  assert.ok(!/\.(indexOf|map|filter|slice|trim|join)\(/.test(wxml) && !wxml.includes('|| []') && !wxml.includes('|| {}'), `${name} WXML 不得包含方法调用/数组对象字面量`);
}

console.log('smoke-p18-society: ALL PASS');
