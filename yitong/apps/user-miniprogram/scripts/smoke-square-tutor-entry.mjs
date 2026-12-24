import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 广场「家教」块：位于圈子头卡与主 tab 之间，点击外部跳转家教小程序。
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const template = readFileSync(resolve(root, 'pages/square/index.wxml'), 'utf8');
const styles = readFileSync(resolve(root, 'pages/square/index.wxss'), 'utf8');
const script = readFileSync(resolve(root, 'pages/square/index.ts'), 'utf8');

assert.match(
  template,
  /class="community-header[\s\S]*<\/view>\s*<!-- 家教入口[\s\S]*?class="tutor-entry"[\s\S]*?bindtap="goTutorMiniProgram"[\s\S]*?class="main-tabs"/u,
  '广场家教块必须位于圈子头卡与主 tab 之间并绑定 goTutorMiniProgram',
);
assert.match(template, /class="tutor-entry[\s\S]*aria-role="button"[\s\S]*aria-label="[^"]+"/u, '家教块必须带无障碍按钮属性');
assert.match(template, /class="tutor-entry-glyph">教<\/text>/u, '家教块必须显示「教」图标');
assert.match(template, /class="tutor-entry-title">家教<\/view>/u, '家教块必须显示「家教」标题');
assert.match(template, /找家教 \/ 做家教，点击进入家教小程序/u, '家教块必须显示说明文案');

assert.match(styles, /\.tutor-entry\s*\{[\s\S]*?background\s*:\s*#ffffff[\s\S]*?border-radius/u, '家教块必须为白底圆角卡片');
assert.match(styles, /\.tutor-entry-icon\s*\{[\s\S]*?border-radius[\s\S]*?rgba\(249,\s*200,\s*1/u, '家教块图标需以主色 #F9C801 点缀');
assert.match(styles, /\.tutor-entry-arrow\s*\{/u, '家教块必须包含右箭头样式');
{
  const tutorStyle = styles.match(/\.tutor-entry\s*\{[\s\S]*?\}/u)?.[0] ?? '';
  assert.doesNotMatch(tutorStyle, /position\s*:\s*fixed/u, '家教块不得使用 fixed 定位');
}

assert.match(script, /const TUTOR_MINI_PROGRAM_APPID\s*=\s*'wx360d1d10e789017a'/u, '广场必须声明家教小程序 AppID');
assert.match(script, /goTutorMiniProgram\(\)\s*\{[\s\S]*?_tutorTapAt[\s\S]*?wx\.showLoading\([\s\S]*?wx\.navigateToMiniProgram\([\s\S]*?appId:\s*TUTOR_MINI_PROGRAM_APPID[\s\S]*?wx\.hideLoading\(\)/u, 'goTutorMiniProgram 必须节流并跳转家教小程序');
assert.match(script, /_tutorTapAt:\s*0/u, '必须初始化家教跳转节流字段');

console.log('square tutor entry smoke: ok');