import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P18-5 资料/个人主页对齐逆向：静态契约 smoke
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const homeJson = read('pages/user-profile/index.json');
const homeWxml = read('pages/user-profile/index.wxml');
const homeWxss = read('pages/user-profile/index.wxss');
const homeTs = read('pages/user-profile/index.ts');
const accountWxml = read('pages/settings/account/index.wxml');
const accountTs = read('pages/settings/account/index.ts');
const cardWxml = read('pages/profile/card/index.wxml');
const cardWxss = read('pages/profile/card/index.wxss');
const cardTs = read('pages/profile/card/index.ts');
const hobbyWxml = read('pages/profile/card/hobby/index.wxml');
const visitorsWxml = read('pages/profile/visitors/index.wxml');
const visitorsTs = read('pages/profile/visitors/index.ts');

assert.match(homeJson, /"navigationStyle"\s*:\s*"custom"/, '个人主页使用自定义导航');
assert.match(homeTs, /getNavigationLayout/, '个人主页导航复用共享胶囊避让工具');
assert.match(homeWxss, /filter:\s*blur\(/, '个人主页头部使用模糊头像背景');
assert.match(homeWxml, /查看完整资料/, '他人视角提供查看完整资料入口');
assert.match(homeWxml, /历史发帖/, '动态区标题对齐历史发帖');
assert.match(homeWxml, /item\.type === 7 \? item\.name : '喜欢的' \+ item\.tagName/, '完整资料第 7 类爱好显示日常爱好');
assert.match(homeWxml, /openMore/, '本人更多操作使用页内浮层入口');
assert.match(homeTs, /doBlock/, '拉黑能力保留');
assert.match(homeWxml, /visitor-bar/, '最近访客头部保留');
assert.match(homeWxml, /vip-badge/, 'VIP 条件保留字面');
assert.match(homeWxss, /theme-|--color-/, '个人主页接入主题 token');

assert.match(accountWxml, /ID 可用于赠送会员/, '展示 ID 说明文案对齐');
assert.ok(!/校园认证|切换账号/.test(accountWxml), '个人设置不出现校园认证/切换账号');
assert.match(accountWxml, /个人资料卡片/, '保留修改个人资料卡片入口');
assert.match(accountWxml, /最近访客|介绍|标签|相册/, '保留既有入口');

assert.match(cardWxml, /step/, '资料卡使用同页分步');
assert.match(cardWxml, /完善资料/, '资料卡第一步大标题');
assert.match(cardWxml, /maxlength="140"/, '签名仍保留 140 上限');
assert.match(cardWxss, /linear-gradient/, '诚意度使用渐变条');
assert.ok(!/position:\s*fixed/.test(cardWxss), '资料卡不使用 fixed');
assert.match(cardTs, /上一步|prevStep/, '资料卡支持返回上一步');
assert.match(hobbyWxml, /已填/, '爱好页每类显示已填数量');

assert.match(visitorsWxml, /item\.btnText/, '访客按钮文案取 btnText');
assert.match(visitorsTs, /查看主页/, '访客按钮空值回退查看主页');
assert.match(visitorsWxml, /isIncognito/, '访客页支持隐身态');
assert.match(visitorsWxml, /accessible/, '访客页支持不可访问态');

for (const [name, wxml] of [['home', homeWxml], ['account', accountWxml], ['card', cardWxml], ['hobby', hobbyWxml], ['visitors', visitorsWxml]]) {
  assert.ok(!/\.(indexOf|map|filter|slice|trim|join)\(/.test(wxml) && !wxml.includes('|| []') && !wxml.includes('|| {}'), `${name} WXML 不得包含方法调用/数组对象字面量`);
}

console.log('smoke-p18-profile: ALL PASS');
