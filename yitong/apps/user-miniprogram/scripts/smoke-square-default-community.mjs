import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 广场默认圈子按 ID 选择：不再按名称匹配，也不再用前端常量覆盖服务端圈子名称。
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const square = readFileSync(resolve(root, 'pages/square/index.ts'), 'utf8');
const communityService = readFileSync(resolve(root, 'services/community.ts'), 'utf8');

assert.match(square, /const WZU_COMMUNITY_ID = 'cm_wzu_wall';/u, '广场必须按固定圈子 ID 选择默认圈子');
assert.doesNotMatch(square, /WZU_COMMUNITY_NAME|brandCommunity|FEATURED_COMMUNITY_NAME|listCommunities/u, '广场不得再按名称匹配或覆盖圈子名称');
assert.match(square, /if \(c && c\.id === WZU_COMMUNITY_ID\)/u, '当前圈子按 ID 命中默认圈子时直接使用服务端对象');
assert.match(
  square,
  /acceptCommunityInvite\(WZU_COMMUNITY_ID, \{ silent: true, silentBizCodes: \[80012\] \}\)/u,
  '未命中默认圈子时按 ID 静默自动加入（80012 视为成功）',
);
assert.match(square, /getCommunity\(WZU_COMMUNITY_ID, \{ silent: true \}\)/u, '自动加入后按 ID 读取默认圈子详情');
assert.match(square, /this\.setData\(\{ community: c \}\)/u, '命中时直接展示服务端返回的圈子数据');
assert.match(square, /this\.setData\(\{ community: full \}\)/u, '自动加入后直接展示服务端返回的圈子数据');
assert.match(square, /const title = community\.name;/u, '海报标题直接使用服务端圈子名称');
assert.doesNotMatch(square, /温州大学校园墙-' \+/u, '海报标题不得再拼写死前缀');
assert.match(communityService, /FEATURED_COMMUNITY_NAME/u, '其他页面的圈子品牌过滤保持不动');

console.log('square default community smoke: ok');
