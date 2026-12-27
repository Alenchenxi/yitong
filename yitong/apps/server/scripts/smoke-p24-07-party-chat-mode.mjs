/* eslint-disable no-console */
/**
 * P24-07 攒局群聊形态（dot / num）静态契约 smoke（不依赖 server / 不连库）。
 *
 * 覆盖：
 *   - schema：PartyChatMode 枚举（DOT/NUM 每行一个）+ Party.chatMode 默认 NUM + 手写迁移
 *   - 后端：Create/Update DTO 可选校验、create 默认 NUM / update 可改、卡片/详情/攒局消息列表返回 chatMode
 *   - 前端：services/party.ts 类型与传参；发布页 dot/num 说明与选择；详情页形态 pill/提示；消息页 dot 红点 vs num 数字
 *   - 保留 P18-06 几何隔离/主题/WXML 合规与既有 smoke-p18-party 关键断言
 *
 * 用法：node apps/server/scripts/smoke-p24-07-party-chat-mode.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

const [
  schemaPrisma,
  migrationSql,
  constantsTs,
  dtoTs,
  typesTs,
  serviceTs,
  serviceSpec,
  partyApiTs,
  publishTs,
  publishWxml,
  publishWxss,
  detailTs,
  detailWxml,
  detailWxss,
  messagesWxml,
  messagesTs,
  messagesWxss,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261227090000_p24_party_chat_mode/migration.sql'),
  read('apps/server/src/modules/party/party.constants.ts'),
  read('apps/server/src/modules/party/dto.ts'),
  read('apps/server/src/modules/party/types.ts'),
  read('apps/server/src/modules/party/party.service.ts'),
  read('apps/server/test/party/party.service.spec.ts'),
  read('apps/user-miniprogram/services/party.ts'),
  read('apps/user-miniprogram/pages/party/publish/index.ts'),
  read('apps/user-miniprogram/pages/party/publish/index.wxml'),
  read('apps/user-miniprogram/pages/party/publish/index.wxss'),
  read('apps/user-miniprogram/pages/party/detail/index.ts'),
  read('apps/user-miniprogram/pages/party/detail/index.wxml'),
  read('apps/user-miniprogram/pages/party/detail/index.wxss'),
  read('apps/user-miniprogram/pages/party/messages/index.wxml'),
  read('apps/user-miniprogram/pages/party/messages/index.ts'),
  read('apps/user-miniprogram/pages/party/messages/index.wxss'),
]);

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.error(`  ✗ ${name}`);
  }
}
const modelBlock = (name) => {
  const m = schemaPrisma.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`));
  return m ? m[0] : '';
};
const enumBlock = (name) => {
  const m = schemaPrisma.match(new RegExp(`enum ${name} \\{([\\s\\S]*?)\\n\\}`));
  return m ? m[1] : '';
};
const wxmlClean = (w) =>
  !/\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(w) && !w.includes('|| []') && !w.includes('|| {}');

console.log('== 1. Schema / 迁移 ==');
const chatModeEnum = enumBlock('PartyChatMode');
check(
  'schema：PartyChatMode 枚举 DOT/NUM 且每行一个',
  chatModeEnum.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(',') === 'DOT,NUM',
);
check(
  'schema：Party.chatMode 默认 NUM + chat_mode 列',
  /chatMode\s+PartyChatMode\s+@default\(NUM\)\s+@map\("chat_mode"\)/.test(modelBlock('Party')),
);
check(
  '迁移：创建 PartyChatMode 枚举 + parties 增 chat_mode（NOT NULL DEFAULT NUM）',
  migrationSql.includes("CREATE TYPE \"PartyChatMode\" AS ENUM ('DOT', 'NUM')") &&
    /ALTER TABLE "parties" ADD COLUMN "chat_mode" "PartyChatMode" NOT NULL DEFAULT 'NUM'/.test(migrationSql),
);
check(
  '常量：PARTY_CHAT_MODES DOT/NUM + 默认 NUM',
  /PARTY_CHAT_MODES = \['DOT', 'NUM'\] as const/.test(constantsTs) &&
    /PARTY_DEFAULT_CHAT_MODE: PartyChatModeValue = 'NUM'/.test(constantsTs),
);

console.log('== 2. 后端 DTO / Service / VO ==');
check(
  'DTO：CreatePartyDto 与 UpdatePartyDto 可选 chatMode + IsIn(PARTY_CHAT_MODES)',
  (dtoTs.match(/@IsIn\(PARTY_CHAT_MODES\)\s*\n\s*chatMode\?: PartyChatModeValue/g) ?? []).length === 2,
);
check(
  'create：落库 chatMode 默认 NUM（未传取 PARTY_DEFAULT_CHAT_MODE）',
  /chatMode: dto\.chatMode \?\? PARTY_DEFAULT_CHAT_MODE/.test(serviceTs),
);
check(
  'update：可改 chatMode（未传保持原值）',
  /chatMode: dto\.chatMode \?\? party\.chatMode/.test(serviceTs),
);
check(
  'VO：PartyCardVo / PartyDetailVo 返回 chatMode',
  /PartyCardVo[\s\S]*?chatMode: 'DOT' \| 'NUM'/.test(typesTs) &&
    /PartyDetailVo[\s\S]*?chatMode: 'DOT' \| 'NUM'/.test(typesTs),
);
check(
  'toCard / toDetail 均映射 chatMode',
  (serviceTs.match(/chatMode: party\.chatMode/g) ?? []).length >= 2,
);
check(
  'listMessages：按局查 chatMode 并返回（缺省回退 NUM）',
  /select: \{ id: true, chatMode: true \}/.test(serviceTs) &&
    /chatMode: chatModeMap\.get\(g\.partyId\) \?\? PARTY_DEFAULT_CHAT_MODE/.test(serviceTs) &&
    /PartyMessageItemVo[\s\S]*?chatMode: 'DOT' \| 'NUM'/.test(typesTs),
);

console.log('== 3. 前端 services / 发布 / 详情 / 消息 ==');
check(
  'services/party.ts：PartyChatMode 类型 + 卡片/详情/消息字段 + create/update 入参',
  /export type PartyChatMode = 'DOT' \| 'NUM'/.test(partyApiTs) &&
    (partyApiTs.match(/chatMode: PartyChatMode;/g) ?? []).length >= 3 &&
    (partyApiTs.match(/chatMode\?: PartyChatMode;/g) ?? []).length >= 2,
);
check(
  '发布/编辑页：dot/num 说明与选择（CHAT_MODE_OPTIONS / onChatModeTap / 提交 chatMode / 回填）',
  /CHAT_MODE_OPTIONS/.test(publishTs) &&
    /红点提醒/.test(publishTs) &&
    /数字提醒/.test(publishTs) &&
    /onChatModeTap/.test(publishTs) &&
    /chatMode: this\.data\.chatMode/.test(publishTs) &&
    /chatMode: detail\.chatMode === 'DOT' \? 'DOT' : 'NUM'/.test(publishTs) &&
    /onChatModeTap/.test(publishWxml) &&
    /chat-mode-option/.test(publishWxml) &&
    /chat-mode-desc/.test(publishWxml),
);
check(
  '发布页：保留 P18-06 断言（bottom-bar / costText / tag-text-dark / 无取消）',
  /bottom-bar/.test(publishWxml) &&
    /costText/.test(publishWxml) &&
    /tag-text-dark/.test(publishWxml) &&
    !/取消/.test(publishWxml) &&
    /height:\s*100vh/.test(publishWxss) &&
    !/\.bottom-bar\s*\{[^}]*position:\s*fixed/.test(publishWxss),
);
check(
  '详情页：展示群聊形态 pill + 私聊区形态提示（dot 红点 / num 数字徽标）',
  /chatModeText/.test(detailTs) &&
    /chatModeHint/.test(detailTs) &&
    /chat-mode-pill/.test(detailWxml) &&
    /chat-mode-banner/.test(detailWxml) &&
    /chat-mode-badge-dot/.test(detailWxml) &&
    /chat-mode-badge-num/.test(detailWxml) &&
    /chat-mode-banner-dot/.test(detailWxss) &&
    /chat-mode-banner-num/.test(detailWxss),
);
check(
  '详情页：保留 P18-06 断言（几何隔离/贴顶/单行 input/下拉菜单/mini 条）',
  /showMini/.test(detailWxml) &&
    /onMore/.test(detailWxml) &&
    /showOperation/.test(detailWxml) &&
    /<input/.test(detailWxml) &&
    /position:\s*sticky/.test(detailWxss) &&
    /height:\s*100vh/.test(detailWxss) &&
    /class="page-body"/.test(detailWxml) &&
    /class="input-area"/.test(detailWxml) &&
    !/\.input-area\s*\{[^}]*position:\s*fixed/.test(detailWxss),
);
check(
  '消息页：按 chatMode 展示（DOT 红点「有新消息」vs NUM「攒局新增 N 条消息」）',
  /item\.chatMode === 'DOT'/.test(messagesWxml) &&
    /msg-dot/.test(messagesWxml) &&
    /msg-dot/.test(messagesWxss) &&
    /攒局新增/.test(messagesWxml) &&
    /msg-num/.test(messagesWxml) &&
    /暂无新消息/.test(messagesWxml) &&
    /msg-item-unread/.test(messagesWxml) &&
    /#FFFACD|FFFACD/i.test(messagesWxss) &&
    /tab=private/.test(messagesTs),
);
check(
  '主题根类与 WXML 合规：发布/详情/消息',
  [publishWxml, detailWxml, messagesWxml].every((w) => /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/.test(w)) &&
    [publishWxml, detailWxml, messagesWxml].every(wxmlClean),
);

console.log('== 4. 单测覆盖 ==');
check(
  'party.service.spec：chatMode 默认/可设/编辑更新 + 详情/列表/攒局消息返回断言',
  /P24-07 create：群聊形态默认 NUM/.test(serviceSpec) &&
    /chatMode: 'DOT'/.test(serviceSpec) &&
    /chatMode: 'NUM'/.test(serviceSpec) &&
    /select: \{ id: true, chatMode: true \}/.test(serviceSpec) &&
    /chatMode: 'DOT', unreadCount/.test(serviceSpec),
);

console.log(`\n静态断言结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  process.exitCode = 1;
  process.exit(1);
}
console.log('smoke-p24-07-party-chat-mode: ALL PASS');
