/* eslint-disable no-console */
/**
 * P24-07 / P24-07b 攒局消息提示方式（用户级 dot / num / none，旧攒局级 chatMode 保留兼容）
 * 静态契约 smoke（不依赖 server / 不连库）。
 *
 * 覆盖：
 *   - schema：PartyChatsForm 枚举（DOT/NUM/NONE 每行一个）+ User.partyChatsForm 默认 NUM + 手写迁移；
 *     旧 PartyChatMode 枚举与 Party.chatMode 字段保留兼容
 *   - 后端：用户设置 GET/PUT /parties/chat-form 白名单校验、读写；detail 返回用户级 chatForm；
 *     listMessages 按用户级提示方式下发（不再以旧 Party.chatMode 作为展示口径）；旧 Create/Update chatMode 兼容
 *   - 前端：services/party.ts 类型与接口；发布页移除攒局级 dot/num 选择；详情页 pill/提示按用户 chatForm；
 *     消息页按用户 chatForm 显示 DOT 红点 / NUM 条数 / NONE 不提示 + 提示方式设置入口与保存；
 *     首页消息角标按用户 chatForm；保留 P18-06 几何隔离/主题/WXML 合规与既有 smoke-p18-party 关键断言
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
  legacyMigrationSql,
  migrationSql,
  constantsTs,
  dtoTs,
  typesTs,
  serviceTs,
  controllerTs,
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
  indexTs,
  indexWxml,
  indexWxss,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261227090000_p24_party_chat_mode/migration.sql'),
  read('apps/server/prisma/migrations/20261227140000_p24_party_user_form/migration.sql'),
  read('apps/server/src/modules/party/party.constants.ts'),
  read('apps/server/src/modules/party/dto.ts'),
  read('apps/server/src/modules/party/types.ts'),
  read('apps/server/src/modules/party/party.service.ts'),
  read('apps/server/src/modules/party/party.controller.ts'),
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
  read('apps/user-miniprogram/pages/party/index.ts'),
  read('apps/user-miniprogram/pages/party/index.wxml'),
  read('apps/user-miniprogram/pages/party/index.wxss'),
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
const enumValues = (block) => block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(',');
const wxmlClean = (w) =>
  !/\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(w) && !w.includes('|| []') && !w.includes('|| {}');

console.log('== 1. Schema / 迁移 ==');
check(
  'schema：旧 PartyChatMode 枚举 DOT/NUM 保留且每行一个',
  enumValues(enumBlock('PartyChatMode')) === 'DOT,NUM',
);
check(
  'schema：旧 Party.chatMode 默认 NUM + chat_mode 列保留兼容',
  /chatMode\s+PartyChatMode\s+@default\(NUM\)\s+@map\("chat_mode"\)/.test(modelBlock('Party')),
);
check(
  'schema：PartyChatsForm 枚举 DOT/NUM/NONE 且每行一个',
  enumValues(enumBlock('PartyChatsForm')) === 'DOT,NUM,NONE',
);
check(
  'schema：User.partyChatsForm 默认 NUM + party_chats_form 列',
  /partyChatsForm\s+PartyChatsForm\s+@default\(NUM\)\s+@map\("party_chats_form"\)/.test(modelBlock('User')),
);
check(
  '旧迁移：仍创建 PartyChatMode 枚举 + parties 增 chat_mode（兼容历史）',
  legacyMigrationSql.includes("CREATE TYPE \"PartyChatMode\" AS ENUM ('DOT', 'NUM')") &&
    /ALTER TABLE "parties" ADD COLUMN "chat_mode" "PartyChatMode" NOT NULL DEFAULT 'NUM'/.test(legacyMigrationSql),
);
check(
  '新迁移：创建 PartyChatsForm 枚举 + users 增 party_chats_form（NOT NULL DEFAULT NUM）',
  migrationSql.includes("CREATE TYPE \"PartyChatsForm\" AS ENUM ('DOT', 'NUM', 'NONE')") &&
    /ALTER TABLE "users" ADD COLUMN "party_chats_form" "PartyChatsForm" NOT NULL DEFAULT 'NUM'/.test(migrationSql),
);
check(
  '常量：PARTY_CHATS_FORMS DOT/NUM/NONE + 默认 NUM + 非法值错误码 72018；旧 CHAT_MODES 保留',
  /PARTY_CHATS_FORMS = \['DOT', 'NUM', 'NONE'\] as const/.test(constantsTs) &&
    /PARTY_DEFAULT_CHATS_FORM: PartyChatsFormValue = 'NUM'/.test(constantsTs) &&
    /CHAT_FORM_INVALID: \[72018,/.test(constantsTs) &&
    /PARTY_CHAT_MODES = \['DOT', 'NUM'\] as const/.test(constantsTs) &&
    /PARTY_DEFAULT_CHAT_MODE: PartyChatModeValue = 'NUM'/.test(constantsTs),
);

console.log('== 2. 后端 DTO / Service / Controller / VO ==');
check(
  'DTO：UpdatePartyChatFormDto 白名单 IsIn(PARTY_CHATS_FORMS) chatForm!；旧 Create/Update chatMode 可选保留',
  /@IsIn\(PARTY_CHATS_FORMS\)\s*\n\s*chatForm!: PartyChatsFormValue/.test(dtoTs) &&
    (dtoTs.match(/@IsIn\(PARTY_CHAT_MODES\)\s*\n\s*chatMode\?: PartyChatModeValue/g) ?? []).length === 2,
);
check(
  '旧攒局级 chatMode 兼容：create 默认 NUM / update 未传保持原值',
  /chatMode: dto\.chatMode \?\? PARTY_DEFAULT_CHAT_MODE/.test(serviceTs) &&
    /chatMode: dto\.chatMode \?\? party\.chatMode/.test(serviceTs),
);
check(
  '用户设置服务：getChatForm / updateChatForm（白名单 72018、更新 User.partyChatsForm）/ getChatFormValue 缺省回落',
  /async getChatForm\(uid: string\)/.test(serviceTs) &&
    /async updateChatForm\(uid: string, chatForm: PartyChatsFormValue\)/.test(serviceTs) &&
    /PARTY_CHATS_FORMS\.includes\(chatForm\)/.test(serviceTs) &&
    /PARTY_ERR\.CHAT_FORM_INVALID/.test(serviceTs) &&
    /data: \{ partyChatsForm: chatForm \}/.test(serviceTs) &&
    /private async getChatFormValue\(uid: string\)/.test(serviceTs) &&
    /user\?\.partyChatsForm \?\? PARTY_DEFAULT_CHATS_FORM/.test(serviceTs),
);
check(
  '控制器：GET/PUT /parties/chat-form 静态路由注册且先于 :id 动态段',
  /@Get\('chat-form'\)/.test(controllerTs) &&
    /@Put\('chat-form'\)/.test(controllerTs) &&
    /UpdatePartyChatFormDto/.test(controllerTs) &&
    controllerTs.indexOf("@Get('chat-form')") < controllerTs.indexOf("@Get(':id')") &&
    controllerTs.indexOf("@Put('chat-form')") < controllerTs.indexOf("@Put(':id')"),
);
check(
  'detail：返回用户级 chatForm（旧 Party.chatMode 仍映射兼容）',
  /const chatForm = await this\.getChatFormValue\(uid\)/.test(serviceTs) &&
    /return this\.toDetail\(party, uid, chatForm\)/.test(serviceTs) &&
    /private toDetail\(party: PartyWithRelations, uid: string, chatForm: PartyChatsFormValue/.test(serviceTs) &&
    /chatMode: party\.chatMode,\s*\n\s*chatForm,/.test(serviceTs) &&
    (serviceTs.match(/chatMode: party\.chatMode/g) ?? []).length >= 2,
);
check(
  'listMessages：按用户级 chatForm 下发（不再查 Party.chatMode）并返回顶层 chatForm',
  /async listMessages\(uid: string\): Promise<PartyMessagesResult>/.test(serviceTs) &&
    /const chatForm = await this\.getChatFormValue\(uid\)/.test(serviceTs) &&
    /chatMode: chatForm,/.test(serviceTs) &&
    /return \{ chatForm, list \};/.test(serviceTs) &&
    !/select: \{ id: true, chatMode: true \}/.test(serviceTs),
);
check(
  'VO：PartyChatsForm 类型 / PartyDetailVo.chatForm / PartyMessageItemVo.chatMode: PartyChatsForm / PartyMessagesResult',
  /export type PartyChatsForm = 'DOT' \| 'NUM' \| 'NONE'/.test(typesTs) &&
    /PartyDetailVo[\s\S]*?chatMode: 'DOT' \| 'NUM';[\s\S]*?chatForm: PartyChatsForm;/.test(typesTs) &&
    /PartyMessageItemVo[\s\S]*?chatMode: PartyChatsForm;/.test(typesTs) &&
    /interface PartyMessagesResult[\s\S]*?chatForm: PartyChatsForm;[\s\S]*?list: PartyMessageItemVo\[\]/.test(typesTs),
);

console.log('== 3. 前端 services / 发布 / 详情 / 消息 / 首页 ==');
check(
  'services/party.ts：PartyChatsForm 类型 + chatForm 字段 + 用户设置接口 GET/PUT /parties/chat-form',
  /export type PartyChatsForm = 'DOT' \| 'NUM' \| 'NONE'/.test(partyApiTs) &&
    /export type PartyChatMode = 'DOT' \| 'NUM'/.test(partyApiTs) &&
    /PartyDetailVo[\s\S]*?chatForm: PartyChatsForm;/.test(partyApiTs) &&
    /PartyMessageItemVo[\s\S]*?chatMode: PartyChatsForm;/.test(partyApiTs) &&
    /interface PartyMessagesResult[\s\S]*?chatForm: PartyChatsForm;/.test(partyApiTs) &&
    /export function getPartyChatForm\(\)[\s\S]*?url: '\/parties\/chat-form'/.test(partyApiTs) &&
    /export function updatePartyChatForm\(chatForm: PartyChatsForm\)[\s\S]*?url: '\/parties\/chat-form'[\s\S]*?method: 'PUT'[\s\S]*?data: \{ chatForm \}/.test(partyApiTs) &&
    /listPartyMessages\(\) \{\s*\n\s*return request<PartyMessagesResult>/.test(partyApiTs),
);
check(
  '发布页：移除攒局级 dot/num 选择（不再提交 chatMode / 无 CHAT_MODE_OPTIONS / 无去重提示表单）',
  !/CHAT_MODE_OPTIONS/.test(publishTs) &&
    !/onChatModeTap/.test(publishTs) &&
    !/\bchatMode\b\s*:/.test(publishTs) &&
    !/群聊形态/.test(publishWxml) &&
    !/onChatModeTap/.test(publishWxml) &&
    !/chat-mode-option/.test(publishWxml) &&
    !/chat-mode-option/.test(publishWxss) &&
    !/chatMode/.test(publishWxml),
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
  '详情页：pill 与私聊区提示按用户 detail.chatForm（dot 红点 / num 数字 / none 不提示）',
  /detail\.chatForm === 'DOT'/.test(detailTs) &&
    /chatForm === 'NONE' \? '群聊·不提示'/.test(detailTs) &&
    /不提示：有新消息时不显示红点和条数/.test(detailTs) &&
    /chatModeText/.test(detailTs) &&
    /chatModeHint/.test(detailTs) &&
    /chat-mode-pill-dot/.test(detailWxml) &&
    /chat-mode-pill-none/.test(detailWxml) &&
    /chat-mode-pill-num/.test(detailWxml) &&
    /chat-mode-banner-dot/.test(detailWxml) &&
    /chat-mode-banner-none/.test(detailWxml) &&
    /chat-mode-banner-num/.test(detailWxml) &&
    /chat-mode-badge-dot/.test(detailWxml) &&
    /chat-mode-badge-num/.test(detailWxml) &&
    /chat-mode-badge-none/.test(detailWxml) &&
    /chat-mode-pill-none/.test(detailWxss) &&
    /chat-mode-banner-none/.test(detailWxss) &&
    /chat-mode-badge-none/.test(detailWxss) &&
    /chat-mode-banner-dot/.test(detailWxss) &&
    /chat-mode-banner-num/.test(detailWxss) &&
    !/detail\.chatMode === 'DOT'/.test(detailWxml),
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
  '消息页：按用户 chatForm 展示（DOT 红点 / NUM 攒局新增 N 条 / NONE 不提示且无未读高亮）',
  /chatForm === 'DOT'/.test(messagesWxml) &&
    /msg-dot/.test(messagesWxml) &&
    /msg-dot/.test(messagesWxss) &&
    /攒局新增/.test(messagesWxml) &&
    /msg-num/.test(messagesWxml) &&
    /暂无新消息/.test(messagesWxml) &&
    /不提示新消息/.test(messagesWxml) &&
    /chatForm !== 'NONE'/.test(messagesWxml) &&
    /msg-item-unread/.test(messagesWxml) &&
    /#FFFACD|FFFACD/i.test(messagesWxss) &&
    /tab=private/.test(messagesTs),
);
check(
  '消息页：提示方式设置入口（dot/num/none 单选 + 保存接口 + 主题/暗色）',
  /CHAT_FORM_OPTIONS/.test(messagesTs) &&
    /value: 'DOT'/.test(messagesTs) &&
    /value: 'NUM'/.test(messagesTs) &&
    /value: 'NONE'/.test(messagesTs) &&
    /updatePartyChatForm/.test(messagesTs) &&
    /onOpenFormSheet/.test(messagesTs) &&
    /onSaveForm/.test(messagesTs) &&
    /res\.chatForm/.test(messagesTs) &&
    /form-entry/.test(messagesWxml) &&
    /showFormSheet/.test(messagesWxml) &&
    /form-option/.test(messagesWxml) &&
    /onSaveForm/.test(messagesWxml) &&
    /form-sheet/.test(messagesWxss) &&
    /theme-dark \.form-option-on/.test(messagesWxss),
);
check(
  '首页消息角标：按用户 chatForm（NUM 数字 / DOT 红点 / NONE 不提示）',
  /msgForm/.test(indexTs) &&
    /msgHasDot/.test(indexTs) &&
    /res\.chatForm/.test(indexTs) &&
    /form === 'NUM' \? count : 0/.test(indexTs) &&
    /form === 'DOT' && count > 0/.test(indexTs) &&
    /msg-badge-dot/.test(indexWxml) &&
    /msg-badge-dot/.test(indexWxss),
);
check(
  '主题根类与 WXML 合规：发布/详情/消息/首页',
  [publishWxml, detailWxml, messagesWxml, indexWxml].every((w) => /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/.test(w)) &&
    [publishWxml, detailWxml, messagesWxml, indexWxml].every(wxmlClean),
);

console.log('== 4. 单测覆盖 ==');
check(
  'party.service.spec：用户级默认/读写/非法值 + detail chatForm + listMessages 用户级优先 + 旧 chatMode 兼容',
  /P24-07b 用户级提示方式：默认 NUM、读写 DOT\/NUM\/NONE、非法值拒绝/.test(serviceSpec) &&
    /P24-07b DTO：UpdatePartyChatFormDto 仅接受 DOT\/NUM\/NONE 白名单/.test(serviceSpec) &&
    /P24-07b detail：返回用户级 chatForm/.test(serviceSpec) &&
    /service\.updateChatForm\('u1', 'ALL' as never\), 72018/.test(serviceSpec) &&
    /expect\(res\.chatForm\)\.toBe\('DOT'\)/.test(serviceSpec) &&
    /expect\(resNone\.chatForm\)\.toBe\('NONE'\)/.test(serviceSpec) &&
    /expect\(resDefault\.chatForm\)\.toBe\('NUM'\)/.test(serviceSpec) &&
    /expect\(prisma\.party\.findMany\)\.not\.toHaveBeenCalled\(\)/.test(serviceSpec) &&
    /P24-07 create：群聊形态默认 NUM/.test(serviceSpec),
);

console.log(`\n静态断言结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  process.exitCode = 1;
  process.exit(1);
}
console.log('smoke-p24-07-party-chat-mode: ALL PASS');
