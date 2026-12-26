import fs from 'node:fs';
import path from 'node:path';

/**
 * P22 W2 闲置交易（纯信息发布、线下交易）静态契约 smoke（不起 server、不碰库）：
 * - 后端：Post.tradeStatus（ON_SALE/SOLD）+ 迁移 20261226130000_p22_secondhand_trade_status、
 *         POST /posts/:id/trade-status（仅作者/仅闲置分区/非法状态校验）、PostVo 透出 tradeStatus/isTrade、
 *         createPost 默认在售 + editPost 切版块联动清空/置在售、板坯/管理端详情透出
 * - 前端：post-card/版块瀑布流/搜索结果/闲置卡片展示「已售出」置灰标记；帖子详情作者操作区切换；
 *         我的发帖「闲置」tab 轻量管理；主题 token/暗色、零新增图片、WXML 零方法零字面量
 *
 * 用法：node apps/server/scripts/smoke-p22-secondhand.mjs
 */

const root = path.resolve(import.meta.dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
let passed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
  console.log(`  PASS ${message}`);
}

function balanceWxmlError(src) {
  const noComments = src.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(noComments)) !== null) {
    const [, closing, tag, , selfClose] = m;
    if (selfClose === '/') continue;
    if (closing === '/') {
      const top = stack.pop();
      if (top !== tag) return `标签不平衡：期望 </${top}> 实际 </${tag}>`;
    } else {
      stack.push(tag);
    }
  }
  return stack.length === 0 ? '' : `标签未闭合：${stack.join(',')}`;
}

function wxmlCleanError(src) {
  const methodCall = /\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(src);
  if (methodCall || src.includes('|| []') || src.includes('|| {}')) {
    return 'WXML 不得包含方法调用/数组对象字面量';
  }
  return '';
}

// ===== 读取契约文件 =====
const schema = read('apps/server/prisma/schema.prisma');
const migrationSql = read(
  'apps/server/prisma/migrations/20261226130000_p22_secondhand_trade_status/migration.sql',
);
const tradeConst = read('apps/server/src/modules/confession/trade.ts');
const tradeDto = read('apps/server/src/modules/confession/dto/trade-status.dto.ts');
const confessionTypes = read('apps/server/src/modules/confession/types.ts');
const confessionService = read('apps/server/src/modules/confession/confession.service.ts');
const confessionController = read('apps/server/src/modules/confession/confession.controller.ts');
const boardService = read('apps/server/src/modules/board/board.service.ts');
const adminService = read('apps/server/src/modules/admin/admin.service.ts');
const searchService = read('apps/server/src/modules/search/search.service.ts');
const jestSpec = read('apps/server/test/confession/trade-status.spec.ts');

const svcConfession = read('apps/user-miniprogram/services/confession.ts');
const svcAdmin = read('apps/user-miniprogram/services/admin.ts');
const postCardTs = read('apps/user-miniprogram/components/post-card/post-card.ts');
const postCardWxml = read('apps/user-miniprogram/components/post-card/post-card.wxml');
const postCardWxss = read('apps/user-miniprogram/components/post-card/post-card.wxss');
const boardPageTs = read('apps/user-miniprogram/pages/board/board/index.ts');
const boardPageWxml = read('apps/user-miniprogram/pages/board/board/index.wxml');
const boardPageWxss = read('apps/user-miniprogram/pages/board/board/index.wxss');
const searchTs = read('apps/user-miniprogram/pages/content-search/index.ts');
const searchWxml = read('apps/user-miniprogram/pages/content-search/index.wxml');
const searchWxss = read('apps/user-miniprogram/pages/content-search/index.wxss');
const detailTs = read('apps/user-miniprogram/pages/post-detail/index.ts');
const detailWxml = read('apps/user-miniprogram/pages/post-detail/index.wxml');
const detailWxss = read('apps/user-miniprogram/pages/post-detail/index.wxss');
const myPostsTs = read('apps/user-miniprogram/pages/my-posts/index.ts');
const myPostsWxml = read('apps/user-miniprogram/pages/my-posts/index.wxml');
const myPostsWxss = read('apps/user-miniprogram/pages/my-posts/index.wxss');
const reviewPanelTs = read('apps/user-miniprogram/components/admin-panels/review/index.ts');

// ===== 1. 数据模型与迁移 =====
assert(
  /enum TradeStatus \{\s*ON_SALE\s+SOLD\s*\}/.test(schema),
  'schema 新增 enum TradeStatus（ON_SALE / SOLD，值每行一个）',
);
assert(
  /tradeStatus\s+TradeStatus\?\s+@map\("trade_status"\)/.test(schema),
  'Post 新增可选 tradeStatus 字段（trade_status 列，可空兼容存量帖）',
);
assert(schema.includes('@@index([boardId, tradeStatus])'), 'Post 增加 (boardId, tradeStatus) 组合索引');
assert(
  fs.existsSync(
    path.join(root, 'apps/server/prisma/migrations/20261226130000_p22_secondhand_trade_status'),
  ),
  '迁移目录 20261226130000_p22_secondhand_trade_status 存在',
);
assert(
  /CREATE TYPE "TradeStatus" AS ENUM \('ON_SALE', 'SOLD'\);/.test(migrationSql),
  '迁移 SQL 创建 TradeStatus 枚举',
);
assert(
  /ALTER TABLE "posts" ADD COLUMN "trade_status" "TradeStatus";/.test(migrationSql),
  '迁移 SQL posts 增加可空 trade_status 列（无 NOT NULL，存量兼容）',
);
assert(
  /CREATE INDEX "posts_board_id_trade_status_idx" ON "posts"\("board_id", "trade_status"\);/.test(
    migrationSql,
  ),
  '迁移 SQL 创建 (board_id, trade_status) 索引',
);

// ===== 2. 后端常量 / DTO / 接口 =====
assert(
  tradeConst.includes("export const TRADE_GROUP_ID = 'bg_xianzhi'"),
  '闲置交易分区常量 bg_xianzhi 抽到 confession/trade.ts 共用',
);
assert(
  tradeDto.includes("TRADE_STATUS_VALUES = ['ON_SALE', 'SOLD'] as const") &&
    tradeDto.includes('@IsIn(TRADE_STATUS_VALUES)'),
  'UpdateTradeStatusDto 仅接受 ON_SALE / SOLD（非法值 400）',
);
assert(
  /@Post\('posts\/:id\/trade-status'\)/.test(confessionController) &&
    confessionController.includes('updateTradeStatus(uid, id, dto)'),
  '控制器新增 POST /posts/:id/trade-status',
);
assert(
  confessionService.includes('async updateTradeStatus(') &&
    confessionService.includes("post.authorId !== uid") &&
    confessionService.includes('只有作者可操作'),
  '服务层仅作者可切换交易状态（非作者 403）',
);
assert(
  confessionService.includes("post.board?.groupId !== TRADE_GROUP_ID") &&
    confessionService.includes('仅闲置交易版块的帖子支持标记交易状态'),
  '服务层仅闲置交易分区帖子可标记（非交易帖拒绝）',
);
assert(
  confessionService.includes('20022') && confessionService.includes('交易状态无效'),
  '服务层兜底拒绝非法交易状态（20022）',
);
assert(
  confessionService.includes('data: { tradeStatus: status }'),
  'updateTradeStatus 仅更新 tradeStatus 列（不刷 updatedAt / 不触发排序）',
);
assert(
  confessionService.includes('tradeStatus: selectedBoard.groupId === TRADE_GROUP_ID ? TradeStatus.ON_SALE : null'),
  'createPost：闲置分区帖子默认 ON_SALE，非闲置分区 null',
);
assert(
  confessionService.includes('tradeStatus: tradeStatusForUpdate') &&
    confessionService.includes('finalGroupId !== TRADE_GROUP_ID'),
  'editPost：切换版块时联动清空/置在售 tradeStatus（防残留）',
);
assert(
  confessionTypes.includes('tradeStatus?: TradeStatusVo | null') &&
    confessionTypes.includes('isTrade?: boolean'),
  'PostVo 类型透出 tradeStatus / isTrade（可选，兼容存量调用方）',
);
assert(
  confessionService.includes('tradeStatus: post.tradeStatus ?? null') &&
    confessionService.includes('isTrade: post.board?.groupId === TRADE_GROUP_ID'),
  'confession.toPostVo 透出 tradeStatus + isTrade（列表/详情/搜索结果/我的帖子同源）',
);
assert(
  confessionService.includes('board: { select: { id: true, name: true, groupId: true } }'),
  'postInclude 加载版块 groupId 用于判定闲置交易分区',
);
assert(
  boardService.includes('tradeStatus: post.tradeStatus ?? null') &&
    boardService.includes('isTrade: post.board?.groupId === TRADE_GROUP_ID') &&
    boardService.includes('board: { select: { id: true, name: true, groupId: true } }'),
  'board 版块帖子流 VO 透出 tradeStatus / isTrade（瀑布流数据源）',
);
assert(
  searchService.includes('trade: { tradeOnly: true }'),
  '搜索 trade 类型筛选保留（仍走闲置交易分区）',
);
assert(
  adminService.includes('tradeStatus: true') &&
    adminService.includes('tradeStatus: post.tradeStatus ?? null'),
  '管理端审核详情透出 tradeStatus（不破坏审核流）',
);
assert(
  jestSpec.includes('P22 W2 闲置交易') &&
    jestSpec.includes('10003') &&
    jestSpec.includes('20021') &&
    jestSpec.includes('20022'),
  '单测覆盖作者权限/非交易帖/非法状态/不存在',
);

// ===== 3. 前端服务层 =====
assert(
  svcConfession.includes("tradeStatus?: 'ON_SALE' | 'SOLD' | null") &&
    svcConfession.includes('isTrade?: boolean'),
  '小程序 PostVo 类型补充 tradeStatus / isTrade',
);
assert(
  svcConfession.includes("url: `/posts/${postId}/trade-status`") &&
    svcConfession.includes("method: 'POST'") &&
    svcConfession.includes('updatePostTradeStatus'),
  '小程序新增 updatePostTradeStatus 调用 POST /posts/:id/trade-status',
);
assert(svcAdmin.includes('tradeStatus:') && svcAdmin.includes('AdminPostDetailVo'), '管理端详情类型补 tradeStatus');
assert(
  reviewPanelTs.includes('TRADE_STATUS_TEXT') &&
    reviewPanelTs.includes("appendDetailRow(rows, '交易状态'"),
  '管理端审核面板展示交易状态（仅非空时）',
);

// ===== 4. post-card：已售出标记 + 置灰 =====
assert(detailTypesCheckPostCard(), 'post-card 已售出');
function detailTypesCheckPostCard() {
  return (
    postCardTs.includes("tradeStatus?: 'ON_SALE' | 'SOLD' | null") &&
    postCardTs.includes("isSold: p.tradeStatus === 'SOLD'") &&
    postCardTs.includes('isSold: false')
  );
}
assert(/isSold\s*\?\s*'card-sold'/.test(postCardWxml), 'post-card 已售出卡片加 card-sold 类');
assert(postCardWxml.includes('badge badge-sold') && postCardWxml.includes('>已售出<'), 'post-card 展示「已售出」角标');
assert(
  /\.badge-sold\s*\{[^}]*var\(--yt-disabled-bg/.test(postCardWxss) &&
    /\.card-sold\s+\.img/.test(postCardWxss),
  'post-card 已售出角标走主题 token 且媒体/正文置灰（兼容暗色）',
);
assert(!/<image[^>]*sold/i.test(postCardWxml), 'post-card 已售出不新增图片');

// ===== 5. 版块瀑布流（闲置双列）=====
assert(
  boardPageTs.includes('isSold: boolean') &&
    boardPageTs.includes("isSold: post.tradeStatus === 'SOLD'"),
  '版块瀑布流视图预计算 isSold',
);
assert(
  boardPageWxml.includes("item.isSold ? 'waterfall-item-sold' : ''") &&
    boardPageWxml.includes('waterfall-sold-badge') &&
    boardPageWxml.includes('>已售出<'),
  '版块瀑布流展示「已售出」标记并置灰',
);
assert(
  /\.waterfall-sold-badge\s*\{[^}]*var\(--yt-card\)/.test(boardPageWxss) &&
    /\.waterfall-item-sold\s+\.waterfall-cover/.test(boardPageWxss),
  '瀑布流已售出样式走主题 token + 置灰',
);

// ===== 6. 搜索结果 / 闲置卡片 =====
assert(
  searchTs.includes('isSold: boolean') && searchTs.includes("isSold: post.tradeStatus === 'SOLD'"),
  '搜索结果视图预计算 isSold',
);
assert(
  searchWxml.includes("item.isSold ? 'trade-card-sold' : ''") &&
    searchWxml.includes('trade-sold-badge') &&
    searchWxml.includes('>已售出<'),
  '闲置两列图卡展示「已售出」标记与置灰',
);
assert(searchWxml.includes('wx:if="{{item.isSold}}" class="sold-tag">已售出</text>'), '帖子搜索结果展示已售出标签');
assert(
  /\.trade-sold-badge\s*\{[^}]*var\(--yt-text-sub\)/.test(searchWxss) &&
    /\.trade-card-sold\s+\.trade-cover/.test(searchWxss) &&
    /\.sold-tag\s*\{[^}]*var\(--yt-disabled-bg\)/.test(searchWxss),
  '搜索已售出样式走主题 token + 置灰',
);

// ===== 7. 帖子详情 =====
assert(
  detailTs.includes('updatePostTradeStatus') &&
    detailTs.includes('onToggleTradeStatus') &&
    detailTs.includes('doUpdateTradeStatus') &&
    detailTs.includes("tradeStatus === 'SOLD'") &&
    detailTs.includes('isTrade: p.isTrade === true'),
  '帖子详情接入交易状态切换（仅闲置帖作者可见）',
);
assert(
  detailTs.includes("if (!p || !p.isTrade || this.data.tradeStatusUpdating) return;"),
  '详情切换前校验 isTrade 与防重复提交',
);
assert(
  /<text class="tag tag-sold">已售出<\/text>/.test(detailWxml) &&
    detailWxml.includes("post.isSold ? 'detail-card-sold' : ''"),
  '帖子详情展示「已售出」标记并置灰正文/媒体',
);
assert(
  /wx:if="\{\{post\.isTrade\}\}"[^>]*bindtap="onToggleTradeStatus"/.test(detailWxml.replace(/\s+/g, ' ')),
  '帖子详情作者操作区仅在闲置帖显示 标记已售出/重新上架',
);
assert(
  /\.tag-sold\s*\{[^}]*var\(--yt-disabled-bg\)/.test(detailWxss) &&
    /\.detail-card-sold\s+\.content/.test(detailWxss),
  '详情已售出样式走主题 token + 置灰',
);
assert(
  (detailWxml.match(/class="tag tag-sold">已售出</g) || []).length === 1,
  '详情已售出标记仅一处，避免重复渲染',
);

// ===== 8. 我的发帖：闲置 tab + 状态切换 =====
assert(
  myPostsTs.includes("'trade'") &&
    myPostsTs.includes("activeTab === 'trade'") &&
    myPostsTs.includes('post.isTrade === true'),
  '我的发帖新增「闲置」tab（复用 listMyPosts，按 isTrade 筛选）',
);
assert(
  myPostsTs.includes('onToggleTrade') && myPostsTs.includes('updatePostTradeStatus'),
  '我的闲置支持标记已售出 / 重新上架',
);
assert(
  myPostsWxml.includes('data-tab="trade"') &&
    myPostsWxml.includes('>闲置</text>') &&
    myPostsWxml.includes('badge badge-sold') &&
    myPostsWxml.includes('badge badge-onsale') &&
    myPostsWxml.includes('catchtap="onToggleTrade"'),
  '我的闲置展示 已售出/在售 状态与切换按钮',
);
assert(
  /\.badge-sold\s*\{[^}]*var\(--yt-disabled-bg\)/.test(myPostsWxss) &&
    /\.badge-onsale\s*\{[^}]*var\(--yt-primary-light\)/.test(myPostsWxss),
  '我的闲置状态标签走主题 token',
);

// ===== 9. WXML 结构与规范（零方法/零字面量、标签平衡）=====
for (const [name, src] of [
  ['components/post-card', postCardWxml],
  ['pages/board/board', boardPageWxml],
  ['pages/content-search', searchWxml],
  ['pages/post-detail', detailWxml],
  ['pages/my-posts', myPostsWxml],
]) {
  const balanceErr = balanceWxmlError(src);
  assert(!balanceErr, `${name} WXML 标签平衡${balanceErr ? `（${balanceErr}）` : ''}`);
  const cleanErr = wxmlCleanError(src);
  assert(!cleanErr, `${name} WXML 零方法调用/零数组对象字面量${cleanErr ? `（${cleanErr}）` : ''}`);
}

// ===== 10. 无新增图片 / data URI =====
for (const [name, src] of [
  ['post-card', postCardWxss + postCardTs],
  ['board', boardPageWxss + boardPageTs],
  ['content-search', searchWxss + searchTs],
  ['post-detail 脚本', detailTs],
  ['my-posts', myPostsWxss + myPostsTs],
]) {
  assert(!/data:image|base64/i.test(src), `${name} 不得新增 data URI/base64 贴图`);
}
// post-detail.wxss 存量操作栏图标已有 mask-image data URI：只校验本次新增的已售出样式块不含 data URI
const detailSoldBlock = detailWxss.match(
  /\/\* P22 W2 闲置交易：已售出标记[\s\S]*?(?=\n\/\*|\n\.peizhen-card)/,
);
assert(!!detailSoldBlock && !/data:image|base64/i.test(detailSoldBlock[0]), 'post-detail 新增已售出样式不含 data URI');
assert(
  !/\.(png|jpg|jpeg|webp|gif)/i.test(
    [postCardWxml, boardPageWxml, searchWxml, detailWxml, myPostsWxml].join('\n'),
  ),
  '本次改动不新增图片资源引用',
);

// ===== 11. 暗色主题兼容（已售出样式均走主题 CSS 变量）=====
const soldSelectors = ['badge-sold', 'waterfall-sold-badge', 'trade-sold-badge', 'sold-tag', 'tag-sold', 'badge-onsale'];
const soldStyleFiles = [
  ['post-card', postCardWxss],
  ['board', boardPageWxss],
  ['content-search', searchWxss],
  ['post-detail', detailWxss],
  ['my-posts', myPostsWxss],
];
for (const [name, css] of soldStyleFiles) {
  const hasSoldSelector = soldSelectors.some((sel) => css.includes(`.${sel}`));
  if (hasSoldSelector) {
    assert(/var\(--yt-/.test(css), `${name} 已售出样式使用主题变量（--yt-*，兼容暗色）`);
    const bad = new RegExp(`\\.(${soldSelectors.join('|')})\\s*\\{[^}]*background:\\s*#`).test(css);
    assert(!bad, `${name} 已售出标签不得硬编码 # 背景色（须用主题 token 兼容暗色）`);
  }
}

console.log(`\nP22 W2 闲置交易 smoke 全部通过（${passed} 项）`);
