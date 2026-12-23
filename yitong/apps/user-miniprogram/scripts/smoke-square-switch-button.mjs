import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 广场已隐藏圈子切换/菜单入口：仅保留搜索框，不得残留切换按钮与菜单弹层。
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const template = readFileSync(resolve(root, 'pages/square/index.wxml'), 'utf8');

assert.match(template, /class="search-box"[\s\S]*bindtap="goSearch"/u, '广场必须保留搜索框入口');
assert.doesNotMatch(template, /class="circle-switch"/u, '广场不得展示圈子切换按钮');
assert.doesNotMatch(template, /goSwitch/u, '广场不得保留切换圈子事件处理');
assert.doesNotMatch(template, /showCommunityMenu|hideCommunityMenu/u, '广场不得保留圈子菜单事件处理');
assert.doesNotMatch(template, /class="menu-mask"|class="menu-sheet"/u, '广场不得保留圈子菜单弹层');
assert.doesNotMatch(template, /goCommunityList/u, '广场不得保留圈子列表入口');
assert.doesNotMatch(template, />切换</u, '广场不得展示“切换”文字按钮');
console.log('square switch button smoke: ok');
