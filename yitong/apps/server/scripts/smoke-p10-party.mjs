/* eslint-disable no-console */
/**
 * P10 攒局全套 smoke：静态契约 + 可选运行时端到端。
 *
 * 静态覆盖（默认也跑，不依赖 server）：
 *   - 后端：Party/PartyMember/PartyComment 模型（独立于 Activity）+ 手写迁移 + User 关系；
 *     party 模块 constants/dto/service/controller/module；app.module 注册；
 *     校园豆扣减走 points.debit(source=PARTY, 幂等键, 不透支)；内容安全 checkText/checkImage 先取 openid；
 *     入局行锁/选座/性别；退局 24h 扣分上限=余额；擦亮 50/最多三次；公开讨论+删除；局内私聊复用 ChatService groupId=party-<id>；
 *     通知 type=party_ 前缀；非成员资料卡脱敏；举报写 ModerationRecord；admin AppConfig 白名单 party.* 配置；
 *     ChatGateway 可加入 party- 房间校验成员关系
 *   - 前端：services/party.ts；components/party-card；pages/party/{index,search,join-list,publish,detail,messages,banner}；
 *     app.json 注册；主题根类；publish/detail 几何隔离（scroll-view 内容 + 常规底栏，非 fixed）；
 *     WXML 无方法调用/数组对象字面量；种子测试单测存在
 *
 * 运行时覆盖（需本地 server 已起，dev mock；`--static` 跳过；测试数据 cleanup 自验证）：
 *   - 发布（扣校园豆）→ 列表/搜索/详情 → 加入（自动选座，不扣校园豆）→ 擦亮（扣 50）→ 公开评论 → 局内私聊 → 攒局消息
 *   - 24h 内退局按余额扣分（不透支）→ 开始 → 解散
 *
 * 用法：
 *   node apps/server/scripts/smoke-p10-party.mjs            # 静态 + 运行时
 *   node apps/server/scripts/smoke-p10-party.mjs --static   # 仅静态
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
  partyConstants,
  partyService,
  partyController,
  partyModule,
  partyDto,
  appModule,
  adminService,
  chatGateway,
  uploadService,
  appJson,
  partyServiceTs,
  partyUtilsTs,
  cardWxml,
  indexWxml,
  indexTs,
  searchWxml,
  joinListWxml,
  publishWxml,
  publishTs,
  publishWxss,
  detailWxml,
  detailTs,
  detailWxss,
  messagesWxml,
  bannerWxml,
  partySpec,
  gatewaySpec,
  thisSmoke,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261225100000_party_system/migration.sql'),
  read('apps/server/src/modules/party/party.constants.ts'),
  read('apps/server/src/modules/party/party.service.ts'),
  read('apps/server/src/modules/party/party.controller.ts'),
  read('apps/server/src/modules/party/party.module.ts'),
  read('apps/server/src/modules/party/dto.ts'),
  read('apps/server/src/app.module.ts'),
  read('apps/server/src/modules/admin/admin.service.ts'),
  read('apps/server/src/modules/chat/chat.gateway.ts'),
  read('apps/server/src/modules/upload/upload.service.ts'),
  read('apps/user-miniprogram/app.json'),
  read('apps/user-miniprogram/services/party.ts'),
  read('apps/user-miniprogram/utils/party.ts'),
  read('apps/user-miniprogram/components/party-card/index.wxml'),
  read('apps/user-miniprogram/pages/party/index.wxml'),
  read('apps/user-miniprogram/pages/party/index.ts'),
  read('apps/user-miniprogram/pages/party/search/index.wxml'),
  read('apps/user-miniprogram/pages/party/join-list/index.wxml'),
  read('apps/user-miniprogram/pages/party/publish/index.wxml'),
  read('apps/user-miniprogram/pages/party/publish/index.ts'),
  read('apps/user-miniprogram/pages/party/publish/index.wxss'),
  read('apps/user-miniprogram/pages/party/detail/index.wxml'),
  read('apps/user-miniprogram/pages/party/detail/index.ts'),
  read('apps/user-miniprogram/pages/party/detail/index.wxss'),
  read('apps/user-miniprogram/pages/party/messages/index.wxml'),
  read('apps/user-miniprogram/pages/party/banner/index.wxml'),
  read('apps/server/test/party/party.service.spec.ts'),
  read('apps/server/test/party/chat-gateway-party.spec.ts'),
  read('apps/server/scripts/smoke-p10-party.mjs'),
]);

const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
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

console.log('== 1. 后端：Schema / 迁移（攒局独立于 Activity）==');
const partyModel = modelBlock('Party');
const memberModel = modelBlock('PartyMember');
const commentModel = modelBlock('PartyComment');
check('schema：Party / PartyMember / PartyComment 模型存在', !!partyModel && !!memberModel && !!commentModel);
check('schema：Party 独立模型（无 activityId，含 tag/host/席位计数/状态/校园豆消耗/擦亮）', !/activityId/.test(partyModel) && /hostId\s+String/.test(partyModel) && /tagId\s+Int/.test(partyModel) && /genderFree\s+Boolean/.test(partyModel) && /memberCount\s+Int/.test(partyModel) && /maleCount\s+Int/.test(partyModel) && /femaleCount\s+Int/.test(partyModel) && /state\s+PartyState/.test(partyModel) && /publishCost\s+Int/.test(partyModel) && /hasExtraCost\s+Boolean/.test(partyModel) && /refreshCount\s+Int/.test(partyModel));
check('schema：PartyMember 唯一(partyId,userId) + 席位/状态/加入时间', /@@unique\(\[partyId, userId\]\)/.test(memberModel) && /seatNo\s+Int/.test(memberModel) && /status\s+PartyMemberStatus/.test(memberModel) && /joinedAt\s+DateTime/.test(memberModel) && /leftAt\s+DateTime\?/.test(memberModel));
check('schema：PartyComment 支持图片/根评论/回复快照/软删', /rootId\s+String\?/.test(commentModel) && /image\s+String\?/.test(commentModel) && /replyNickname\s+String\?/.test(commentModel) && /deletedAt\s+DateTime\?/.test(commentModel));
check('schema：枚举值每行一个（PartyState/PartyMemberStatus/PartyMemberRole）', ['PartyState', 'PartyMemberStatus', 'PartyMemberRole'].every((e) => {
  const m = schemaPrisma.match(new RegExp(`enum ${e} \\{([\\s\\S]*?)\\n\\}`));
  if (!m) return false;
  const lines = m[1].split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length >= 2 && lines.every((l) => /^[A-Z]+$/.test(l));
}));
check('schema：User 反向关系 hostedParties/partyMembers/partyComments', /hostedParties\s+Party\[\]/.test(schemaPrisma) && /partyMembers\s+PartyMember\[\]/.test(schemaPrisma) && /partyComments\s+PartyComment\[\]/.test(schemaPrisma));
check('迁移：三张表 + 枚举 + 唯一索引 + 外键 CASCADE', ['parties', 'party_members', 'party_comments'].every((t) => migrationSql.includes(`CREATE TABLE "${t}"`)) && migrationSql.includes('CREATE TYPE "PartyState"') && migrationSql.includes('CREATE TYPE "PartyMemberStatus"') && migrationSql.includes('CREATE TYPE "PartyMemberRole"') && migrationSql.includes('UNIQUE INDEX "party_members_party_id_user_id_key"') && (migrationSql.match(/ON DELETE CASCADE/g) ?? []).length === 5);

console.log('== 2. 后端：模块 / 常量 / 规则 ==');
check('app.module 注册 PartyModule；模块导出 PartyService', /PartyModule/.test(appModule) && /@Module\(/.test(partyModule) && /PartyController/.test(partyModule) && /exports: \[PartyService\]/.test(partyModule));
check('默认配置：发布 10 / 加价 20 / 擦亮 50 / 24h内退局 100 / 免责 24h（AppConfig party.* 可配置）', /publishCost: 10/.test(partyConstants) && /extraCost: 20/.test(partyConstants) && /refreshCost: 50/.test(partyConstants) && /earlyLeaveCost: 100/.test(partyConstants) && /leaveFreeHours: 24/.test(partyConstants) && /'party\.publish_cost'/.test(partyConstants) && /'party\.refresh_cost'/.test(partyConstants) && /'party\.early_leave_cost'/.test(partyConstants));
check('admin 白名单接入 party.* 配置（含数值范围校验 + Banner 字符串）', /PARTY_CONFIG_KEYS\.PUBLISH_COST/.test(adminService) && /PARTY_NUMERIC_DEFAULTS/.test(adminService) && /BANNER_URL/.test(adminService) && /PARTY_BANNER_TITLE_MAX_LEN/.test(adminService));
check('免费加价标签：拼车/拼单/运动/旅行；默认人数男2女2/不限4；总人数 2~12', /PARTY_FREE_COST_TAGS.*拼车.*拼单.*运动.*旅行/.test(partyConstants) && /PARTY_DEFAULT_MALE = 2/.test(partyConstants) && /PARTY_DEFAULT_FEMALE = 2/.test(partyConstants) && /PARTY_DEFAULT_FREE_TOTAL = 4/.test(partyConstants) && /PARTY_MAX_TOTAL = 12/.test(partyConstants));
check('错误码段 72001-72017（未占用 81xxx 校园豆段；含 72017 被踢不可复活）', ['72001', '72002', '72003', '72004', '72005', '72006', '72007', '72008', '72009', '72010', '72011', '72012', '72013', '72014', '72015', '72016', '72017'].every((c) => partyConstants.includes(c) || partyService.includes(c)));
check('内容安全：create/update/comment 先取 user.openid 再 checkText，图片 checkImage；含 locationName/addressDetail/replyContent', /moderation\.checkText\(content, user\.openid\)/.test(partyService) && /moderation\.checkImage\(url\)/.test(partyService) && /checkText\(nextContent, user\?\.openid\)/.test(partyService) && /checkText\(locationName, user\.openid\)/.test(partyService) && /checkText\(addressDetail, user\.openid\)/.test(partyService) && /checkText\(nextLocationName, user\?\.openid\)/.test(partyService) && /checkText\(nextAddressDetail, user\?\.openid\)/.test(partyService) && /checkText\(replyContent, user\.openid\)/.test(partyService) && /moderation\.checkImage\(image\)/.test(partyService));
check('校园豆扣减：发布/加价/擦亮/退局全部走 points.debit(source=PARTY) + 幂等键；不透支（退局取 min(余额, 100)）', /source: PointSource\.PARTY/.test(partyService) && /idempotencyKey: `party:create:\$\{created\.id\}`/.test(partyService) && /idempotencyKey: `party:extra:\$\{party\.id\}`/.test(partyService) && /idempotencyKey: `party:refresh:\$\{id\}:\$\{nextCount\}`/.test(partyService) && /idempotencyKey: `party:leave:\$\{id\}:\$\{uid\}`/.test(partyService) && !/party:leave:\$\{id\}:\$\{uid\}:\$\{Date\.now\(\)\}/.test(partyService) && /Math\.min\(summary\.balance, cfg\.earlyLeaveCost\)/.test(partyService) && /POINTS_ERR\.INSUFFICIENT/.test(partyService));
check('发布扣分失败回滚攒局；余额预检不足抛 81001', /party\.delete\(\{ where: \{ id: created\.id \} \}\)/.test(partyService) && /summary\.balance < cost/.test(partyService));
check('入局：FOR UPDATE 锁局行 + 按性别选座 + 性别不符 72006 + 满员 72004 + 已在局中 72005 + 被踢 72017 不可复活', /SELECT "id" FROM "parties" WHERE "id" = \$\{id\} FOR UPDATE/.test(partyService) && /computeSeatGenders/.test(partyService) && /PARTY_ERR\.SEAT_INVALID/.test(partyService) && /PARTY_ERR\.FULL/.test(partyService) && /PARTY_ERR\.ALREADY_IN/.test(partyService) && /existing\?\.status === PartyMemberStatus\.KICKED/.test(partyService) && /PARTY_ERR\.KICKED/.test(partyService));
check('退局：局长不可退（72008）、非成员 72007、超出免责期不扣分；并发防线 updateMany where ACTIVE count!==1 抛 72007', /PARTY_ERR\.HOST_CANNOT_LEAVE/.test(partyService) && /PARTY_ERR\.NOT_MEMBER/.test(partyService) && /withinFreeWindow/.test(partyService) && /cfg\.leaveFreeHours \* 3600_000/.test(partyService) && /partyMember\.updateMany\(\{\s*where: \{ id: member\.id, status: PartyMemberStatus\.ACTIVE \}/.test(partyService) && /if \(changed\.count !== 1\) throw new BizException\(\.\.\.PARTY_ERR\.NOT_MEMBER\)/.test(partyService));
check('踢人：事务内重查成员 + updateMany where ACTIVE count===0 抛 72015（并发双踢/退踢防线）', /async expel\(/.test(partyService) && /tx\.partyMember\.findFirst\(\{\s*where: \{\s*partyId: id,\s*seatNo,\s*status: PartyMemberStatus\.ACTIVE/.test(partyService) && /tx\.partyMember\.updateMany\(\{\s*where: \{ id: member\.id, status: PartyMemberStatus\.ACTIVE \}/.test(partyService) && /if \(changed\.count !== 1\) throw new BizException\(\.\.\.PARTY_ERR\.EXPEL_INVALID\)/.test(partyService));
check('擦亮：仅局长、最多三次（72010）、事务内 FOR UPDATE + 条件 updateMany 累加（防并发超 3 次与多扣分）', /PARTY_ERR\.REFRESH_LIMIT/.test(partyService) && /PARTY_MAX_REFRESH_TIMES = 3/.test(partyConstants) && /refreshCount: \{ increment: 1 \}, refreshedAt: now/.test(partyService) && /party\.findUnique\(\{\s*where: \{ id \},\s*select: \{ id: true, hostId: true, state: true, refreshCount: true \}/.test(partyService) && /where: \{ id, state: PartyState\.OPEN, refreshCount: party\.refreshCount \}/.test(partyService) && /idempotencyKey: `party:refresh_refund:/.test(partyService));
check('修改：仅局长+OPEN；人数不得少于已在局内；加价仅一次（hasExtraCost）', /PARTY_ERR\.NO_PERMISSION/.test(partyService) && /party\.hasExtraCost/.test(partyService) && /activeMale/.test(partyService) && /activeFemale/.test(partyService));
check('公开讨论：回复二级评论解析根评论/被回复人；删除仅本人（软删清内容）', /replyUserId && dto\.replyUserId !== target\.userId/.test(partyService) && /row\.userId !== uid\) throw new BizException\(\.\.\.PARTY_ERR\.NO_PERMISSION/.test(partyService) && /deletedAt: new Date\(\), content: '', image: null/.test(partyService));
check('局内私聊：复用 ChatService 群消息 groupId=party-<id>，非成员 72007，解散后只读', /partyChatGroupId/.test(partyService) && /return `party-\$\{partyId\}`/.test(partyService) && /chat\.sendGroupMessage\(uid, partyChatGroupId\(id\), content, type, user\.openid\)/.test(partyService) && /chat\.listGroupMessages\(partyChatGroupId\(id\)/.test(partyService) && /PARTY_ERR\.STATE_INVALID/.test(partyService));
check('ChatGateway：group:party-<id> 房间校验 PartyMember ACTIVE + 攒局 OPEN/START（解散拒入）', /groupId\.startsWith\('party-'\)/.test(chatGateway) && /partyMember\.findUnique/.test(chatGateway) && /partyId_userId/.test(chatGateway) && /party\.findUnique/.test(chatGateway) && /party\.state === PartyState\.OPEN \|\| party\.state === PartyState\.START/.test(chatGateway));
check('ChatGateway：party 房间 room-msg 统一走 ChatService.sendGroupMessage（审核+落库），不直发广播', /CHAT_SERVICE_TOKEN/.test(chatGateway) && /m\.roomId\.startsWith\('group:party-'\)/.test(chatGateway) && /moduleRef\?\.get<ChatService>\(CHAT_SERVICE_TOKEN, \{ strict: false \}\)/.test(chatGateway) && /chatService\.sendGroupMessage\(id, m\.roomId\.slice\(6\), m\.content, msgType, user\?\.openid\)/.test(chatGateway) && /CHAT_SERVICE_TOKEN, useExisting: ChatService/.test(await read('apps/server/src/modules/chat/chat.module.ts')));
check('通知：全部 party_ 前缀（加入/退出/评论/回复/私聊/开始/解散/踢人），targetType=party 供 P9 攒局消息分组', /JOIN: 'party_join'/.test(partyService) && /EXIT: 'party_exit'/.test(partyService) && /COMMENT: 'party_comment'/.test(partyService) && /CHAT: 'party_chat'/.test(partyService) && /START: 'party_start'/.test(partyService) && /DISBAND: 'party_disband'/.test(partyService) && /targetType: 'party'/.test(partyService));
check('非成员资料脱敏：host 外成员 uid/昵称/头像/资料卡全部 null', /const visible = isIn \|\| seatNo === 0/.test(partyService) && /userId: visible \? m\.userId : null/.test(partyService) && /card: visible \? this\.toProfileCard\(m\.user\) : null/.test(partyService));
check('举报写 ModerationRecord(targetType=party + host 发布者 scope + 归属圈 communityId)；上传类型加 party', /targetType: 'party'/.test(partyService) && /resolveForUser\(party\.hostId\)/.test(partyService) && /targetPublisherScope: publisherScope/.test(partyService) && /targetCommunityId: party\.communityId \?\? null/.test(partyService) && /'party'/.test(uploadService));
check('admin 举报队列适配 party：摘要/详情/权限/下架解散', /case 'party'/.test(adminService) && /攒局「\$\{p\.content\.slice\(0, 20\)\}」/.test(adminService) && /targetType === 'party'/.test(adminService) && /state: \{ not: PartyState\.DISBANDED \}/.test(adminService));
check('P13 举报：复用公共 ReportDto + AppConfig 解析原因 + 自定义原因内容安全 checkText(举报人 openid)', /from '\.\.\/\.\.\/common\/dto\/report\.dto'/.test(partyDto) && /export \{ ReportDto \}/.test(partyDto) && !/ReportPartyDto/.test(partyController) && /resolveReportReason\(dto\)/.test(partyController) && /checkReportReason/.test(partyService) && /openid: true/.test(partyService) && /moderation\.checkText\(finalReason, reporter\?\.openid\)/.test(partyService) && /AppConfigModule/.test(partyModule));
check('设备/位置：chooseLocation 选点 + 图片最多9张', /chooseLocation/.test(publishTs) && /PARTY_MAX_IMAGES/.test(partyUtilsTs) && /images\.length < maxImages/.test(publishWxml));

console.log('== 3. 后端：路由与 DTO ==');
check('控制器 /parties 静态路由先于 :id（tags/banner/stats/joined/messages）', /@Get\('tags'\)[\s\S]*?@Get\('banner'\)[\s\S]*?@Get\('stats'\)[\s\S]*?@Get\('joined'\)[\s\S]*?@Get\('messages'\)[\s\S]*?@Get\(':id'\)/.test(partyController));
check('路由齐全：list/join/exit/expel/start/disband/refresh/report/comments/chat/messages', ['@Get()', '@Get(\':id\')', '@Put(\':id\')', '@Post()', ':id/join', ':id/exit', ':id/expel', ':id/start', ':id/disband', ':id/refresh', ':id/report', ':id/comments', ':id/chat/messages', 'messages/read-all', 'messages/:partyId/read'].every((r) => partyController.includes(r)));
check('写接口限流：create/join/refresh/report/comments/chat 均 @Throttle', (partyController.match(/@Throttle/g) ?? []).length >= 6);
check('DTO：content 必填上限999/图片≤9/人数上限12/评论500/私聊type白名单', /PARTY_MAX_CONTENT_LEN/.test(partyDto) && /ArrayMaxSize\(PARTY_MAX_IMAGES\)/.test(partyDto) && /PARTY_MAX_TOTAL/.test(partyDto) && /PARTY_MAX_COMMENT_LEN/.test(partyDto) && /@IsIn\(\['text', 'image'\]\)/.test(partyDto) && /PAGE|pageSize/.test(partyDto));

console.log('== 4. 前端：页面注册 / 服务 / 组件 ==');
check('app.json 注册攒局 7 页（index 首页在主包 pages，search/join-list/publish/detail/messages/banner 在分包路由）', appJsonConfig.pages.includes('pages/party/index') && ['pages/party/search/index', 'pages/party/join-list/index', 'pages/party/publish/index', 'pages/party/detail/index', 'pages/party/messages/index', 'pages/party/banner/index'].every((p) => appRoutes.has(p)));
check('services/party.ts 覆盖 meta/banner/stats/list/joined/detail/create/update/join/exit/expel/start/disband/refresh/report/comments/chat/messages', ['getPartyMeta', 'getPartyBanner', 'getPartyStats', 'listParties', 'listJoinedParties', 'getPartyDetail', 'createParty', 'updateParty', 'joinParty', 'exitParty', 'expelPartyMember', 'startParty', 'disbandParty', 'refreshParty', 'reportParty', 'listPartyComments', 'createPartyComment', 'deletePartyComment', 'listPartyChat', 'sendPartyChat', 'listPartyMessages', 'readAllPartyMessages', 'readPartyMessages'].every((f) => partyServiceTs.includes(f)));
check('components/party-card：标签/内容/进度色块/局长/已攒人数', /party\.progress/.test(cardWxml) && /party\.content/.test(cardWxml) && /party\.hostNickname/.test(cardWxml) && /party\.memberCount/.test(cardWxml));
check('首页：Banner + 我加入的局/发起攒局/已攒人数 + 标签/有空位筛选 + 搜索 + 消息入口', /goBanner/.test(indexWxml) && /goJoinList/.test(indexWxml) && /goPublish/.test(indexWxml) && /gatheredCount/.test(indexWxml) && /onTagTap/.test(indexWxml) && /onToggleFree/.test(indexWxml) && /goSearch/.test(indexWxml) && /goMessages/.test(indexWxml) && /syncCustomTabBar\(this, '\/pages\/party\/index'\)/.test(indexTs));
check('搜索页：关键词确认 + 热门/标签 + 有空位 + 分页', /bindconfirm="onConfirm"/.test(searchWxml) && /onTagTap/.test(searchWxml) && /onToggleFree/.test(searchWxml) && /onReachBottom/.test(indexTs));
check('我加入的局：全部 + 标签筛选 + 空态', /activeTagId === -1/.test(joinListWxml) && /onTagTap/.test(joinListWxml));
check('发布/修改：主题/详情/图片/位置/总人数/不限性别/人数加减/校园豆预估', /onTagTap/.test(publishWxml) && /onChooseImages/.test(publishWxml) && /onChooseLocation/.test(publishWxml) && /onSwitchFreeGender/.test(publishWxml) && /onOperateNumber/.test(publishWxml) && /costText/.test(publishWxml) && /estimateCreateCost/.test(publishTs) && /estimateUpdateCost/.test(publishTs));
check('详情：局情/成员席位/入局须知/退局须知/擦亮/开始/解散/评论/局内私聊/资料卡/踢出/举报', /onSeatTap/.test(detailWxml) && /onJoin/.test(detailWxml) && /onExit/.test(detailWxml) && /onRefresh/.test(detailWxml) && /onStart/.test(detailWxml) && /onMore/.test(detailWxml) && /onCommentTap/.test(detailWxml) && /switchTab/.test(detailWxml) && /showPersonalCard/.test(detailWxml) && /expelFromCard/.test(detailWxml) && /joinGuideText/.test(detailTs) && /exitGuideText/.test(detailTs) && /reportParty/.test(detailTs));
check('详情举报接 P13 report-sheet：弹层打开隐藏底部原生输入区 + 统一 reasonId/customReason 入参', /<report-sheet id="reportSheet"/.test(detailWxml) && /!reportSheetVisible/.test(detailWxml) && /onReportSheetVisibility/.test(detailTs) && /onReportSheetSubmit/.test(detailTs) && /ReportSubmitDetail/.test(detailTs) && !/PARTY_REPORT_REASONS/.test(partyUtilsTs) && /toReportPayload\(payload\)/.test(partyServiceTs));
check('局内私聊：WS joinRoom group:party-<id> + onRoomMessage + 轮询兜底 + @成员', /joinRoom\(`group:party-\$\{this\.data\.id\}`\)/.test(detailTs) && /onRoomMessage/.test(detailTs) && /startPolling/.test(detailTs) && /showAtList/.test(detailWxml) && /onAtSelect/.test(detailTs));
check('攒局消息页：按局聚合 + 全部已读 + 点击清理未读并进私聊', /onReadAll/.test(messagesWxml) && /onItemTap/.test(messagesWxml) && /readAllPartyMessages/.test(partyServiceTs) && /tab=private/.test(await read('apps/user-miniprogram/pages/party/messages/index.ts')));
check('Banner 页：图片预览 + 分享', /onPreview/.test(bannerWxml) && /bindtap="onPreview"/.test(bannerWxml));
check('主题根类：所有攒局页面挂 theme-{{theme}} theme-color-{{themeColorName}}', [indexWxml, searchWxml, joinListWxml, publishWxml, detailWxml, messagesWxml, bannerWxml].every((w) => /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/.test(w)));
check('几何隔离：publish/detail 用 scroll-view 内容区 + 常规底栏（无 fixed 底栏）', /class="page-body"/.test(publishWxml) && /class="bottom-bar"/.test(publishWxml) && /class="page-body"/.test(detailWxml) && /class="input-area"/.test(detailWxml) && /height: 100vh/.test(publishWxss) && /height: 100vh/.test(detailWxss) && !/\.bottom-bar\s*\{[^}]*position:\s*fixed/.test(publishWxss) && !/\.input-area\s*\{[^}]*position:\s*fixed/.test(detailWxss));
check('WXML 合规：无方法调用（.indexOf/.map/.filter 等）与数组/对象字面量', [cardWxml, indexWxml, searchWxml, joinListWxml, publishWxml, detailWxml, messagesWxml, bannerWxml].every((w) => !/\.(indexOf|map|filter|slice|join|includes)\(/.test(w) && !/\{\{[^}]*\[\s*[^\]]*\]\s*\}\}/.test(w)));

console.log('== 5. 单测 / 清理契约 ==');
check('单测存在且覆盖：发布扣分/加价/余额不足/回滚/自动选座/24h退局/擦亮上限/资料脱敏/评论/私聊/消息聚合 + 返工并发用例', ['create：', 'join：', 'exit：', 'refresh：', 'detail：', 'createComment：', 'sendChat：', 'listMessages：', 'update：', '并发双退', '并发 4 次仅成功 3 次', '被局长踢出', '内容安全：发布/修改的位置字段', '并发双踢'].every((k) => partySpec.includes(k)) && /bizCode|81001|7201/.test(partySpec) && /72017/.test(partySpec) && /72015/.test(partySpec) && /party:leave:p1:u2/.test(partySpec));
check('网关单测：解散后 join 被拒 + room-msg 走 ChatService 不直发广播', /join_failed/.test(gatewaySpec) && /sendGroupMessage/.test(gatewaySpec) && /DISBANDED/.test(gatewaySpec) && /not\.toContain\('room-msg'\)/.test(gatewaySpec));
check('smoke 清理契约：按从属表→本表→用户清理 + 自验证 + 失败上报', /partyComment\.deleteMany/.test(thisSmoke) && /partyMember\.deleteMany/.test(thisSmoke) && /chatMessage\.deleteMany/.test(thisSmoke) && /notification\.deleteMany/.test(thisSmoke) && /moderationRecord\.deleteMany/.test(thisSmoke) && /pointLedger\.deleteMany/.test(thisSmoke) && /user\.deleteMany/.test(thisSmoke) && /const failures = \[\]/.test(thisSmoke) && /清理完成并自验证通过/.test(thisSmoke));

console.log(`\n静态断言结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  process.exitCode = 1;
  process.exit(1);
}

if (process.argv.includes('--static')) {
  console.log('（--static：跳过运行时 smoke）');
  process.exit(0);
}

// ===== 运行时端到端（需本地 server 已起，dev mock 模式）=====
const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
const DB = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/yitong';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
  if (!cond) {
    console.error('  ✗ FAIL:', msg);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log('  ✓', msg);
}
function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    console.error('  ✗ FAIL:', msg, 'expected=', expected, 'actual=', actual);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log('  ✓', msg);
}

async function call(method, urlPath, token, body) {
  const r = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json;
  try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}

async function login(code, nickname) {
  for (let i = 0; i < 5; i += 1) {
    const r = await call('POST', '/auth/wx-login', null, { code, role: 'user', nickname });
    if (r.body?.code === 0) return r.body.data;
    if (r.status === 429) { await sleep(14000); continue; }
    throw new Error(`login: ${JSON.stringify(r.body)}`);
  }
  throw new Error('login fail');
}

const created = {
  userIds: [],
  partyIds: [],
  communityMemberCountBefore: null,
  communityMemberIds: [],
};

async function cleanup(prisma) {
  console.log('\n[cleanup] 开始清理测试数据...');
  const uids = created.userIds;
  const inEmpty = (ids) => (ids.length ? ids : ['__none__']);
  const partyIds = inEmpty(created.partyIds);
  const chatGroupIds = created.partyIds.map((id) => `party-${id}`);
  const failures = [];
  const del = async (label, fn) => {
    try {
      const r = await fn();
      console.log(`  ${label} deleteMany: ${r.count}`);
      return r;
    } catch (e) {
      failures.push(`delete ${label}: ${e.message}`);
      console.log(`  ${label} deleteMany 失败: ${e.message}`);
      return { count: 0 };
    }
  };

  await del('party_comments', () => prisma.partyComment.deleteMany({ where: { partyId: { in: partyIds } } }));
  await del('party_members', () => prisma.partyMember.deleteMany({ where: { partyId: { in: partyIds } } }));
  await del('parties', () => prisma.party.deleteMany({ where: { id: { in: partyIds } } }));
  await del('chat_messages', () => prisma.chatMessage.deleteMany({ where: { groupId: { in: chatGroupIds.length ? chatGroupIds : ['__none__'] } } }));
  await del('moderation_records', () => prisma.moderationRecord.deleteMany({ where: { OR: [{ targetId: { in: partyIds } }, { reporterId: { in: uids.length ? uids : ['__none__'] } }] } }));
  await del('notifications', () => prisma.notification.deleteMany({ where: { OR: [{ userId: { in: uids.length ? uids : ['__none__'] } }, { targetId: { in: partyIds } }] } }));
  await del('point_ledgers', () => prisma.pointLedger.deleteMany({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await del('point_accounts', () => prisma.pointAccount.deleteMany({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await del('point_checkins', () => prisma.pointCheckin.deleteMany({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await del('point_post_views', () => prisma.pointPostView.deleteMany({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await del('search_histories', () => prisma.searchHistory.deleteMany({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await del('user_roles', () => prisma.userRole.deleteMany({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await del('community_members', () => prisma.communityMember.deleteMany({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  if (created.communityMemberCountBefore !== null) {
    await del('restore community member_count', () => prisma.community.update({
      where: { id: 'cm_default' },
      data: { memberCount: created.communityMemberCountBefore },
      select: { id: true },
    }).then(() => ({ count: 1 })));
  }
  await del('users', () => prisma.user.deleteMany({ where: { id: { in: uids.length ? uids : ['__none__'] } } }));

  // 自验证
  const verify = async (label, fn) => {
    try {
      const n = await fn();
      console.log(`  验证 ${label}: ${n} 残留`);
      if (n !== 0) failures.push(`residual ${label}: ${n}`);
    } catch (e) {
      failures.push(`verify ${label}: ${e.message}`);
    }
  };
  await verify('parties', () => prisma.party.count({ where: { id: { in: partyIds } } }));
  await verify('party_members', () => prisma.partyMember.count({ where: { partyId: { in: partyIds } } }));
  await verify('party_comments', () => prisma.partyComment.count({ where: { partyId: { in: partyIds } } }));
  await verify('chat_messages', () => prisma.chatMessage.count({ where: { groupId: { in: chatGroupIds.length ? chatGroupIds : ['__none__'] } } }));
  await verify('notifications', () => prisma.notification.count({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await verify('moderation_records', () => prisma.moderationRecord.count({ where: { OR: [{ targetId: { in: partyIds } }, { reporterId: { in: uids.length ? uids : ['__none__'] } }] } }));
  await verify('point_ledgers', () => prisma.pointLedger.count({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await verify('point_accounts', () => prisma.pointAccount.count({ where: { userId: { in: uids.length ? uids : ['__none__'] } } }));
  await verify('users', () => prisma.user.count({ where: { id: { in: uids.length ? uids : ['__none__'] } } }));

  if (failures.length > 0) {
    console.error('\n[cleanup] 清理失败/残留：');
    failures.forEach((f) => console.error('  -', f));
    throw new Error('cleanup failed');
  }
  console.log('[cleanup] 清理完成并自验证通过（全部目标表 0 残留）');
}

(async () => {
  console.log('[p10-party smoke] base =', BASE);
  const sfx = `p10p${Date.now().toString(36)}${Math.random().toString(36).slice(-3)}`;
  const codeA = `P10A${sfx}`.slice(0, 8) + sfx;
  const codeB = `P10B${sfx}`.slice(0, 8) + sfx;
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: DB } } });

  try {
    const A = await login(codeA, `P10A_${sfx}`);
    const B = await login(codeB, `P10B_${sfx}`);
    created.userIds.push(A.user.id, B.user.id);
    const uidA = A.user.id;
    const uidB = B.user.id;
    assert(uidA !== uidB, '两个用户可区分');

    // 完善性别资料（发布/入局门禁）并加入默认圈子
    const updA = await call('PUT', '/auth/account', A.accessToken, { gender: 'male' });
    assertEq(updA.body?.code, 0, 'A 设置性别 male');
    const updB = await call('PUT', '/auth/account', B.accessToken, { gender: 'female' });
    assertEq(updB.body?.code, 0, 'B 设置性别 female');
    created.communityMemberCountBefore = (
      await prisma.community.findUnique({ where: { id: 'cm_default' }, select: { memberCount: true } })
    )?.memberCount ?? 0;
    const joinA = await call('POST', '/community/cm_default/join', A.accessToken, {});
    assert(joinA.body?.code === 0 || joinA.body?.code === 80012, 'A 加入 cm_default');
    const joinB = await call('POST', '/community/cm_default/join', B.accessToken, {});
    assert(joinB.body?.code === 0 || joinB.body?.code === 80012, 'B 加入 cm_default');

    // 配置 / Banner / 统计
    const meta = await call('GET', '/parties/tags', A.accessToken);
    assertEq(meta.body?.code, 0, 'GET /parties/tags');
    assertEq(meta.body.data.config.refreshCost, 50, '默认擦亮 50 校园豆');
    assertEq(meta.body.data.config.earlyLeaveCost, 100, '默认 24h 内退局 100 校园豆');
    assert(meta.body.data.tags.length >= 4, '标签列表非空');
    const banner = await call('GET', '/parties/banner', A.accessToken);
    assertEq(banner.body?.code, 0, 'GET /parties/banner');

    const summaryA0 = await call('GET', '/points/summary', A.accessToken);
    assertEq(summaryA0.body?.code, 0, 'GET /points/summary');
    const balA0 = summaryA0.body.data.balance;
    const summaryB0 = await call('GET', '/points/summary', B.accessToken);
    const balB0 = summaryB0.body.data.balance;

    // 发布（默认男2女2，拼车标签 → 消耗发布 10）
    const createRes = await call('POST', '/parties', A.accessToken, {
      content: `P10 测试攒局 ${sfx}`,
      tagId: 1,
      images: [],
      genderFree: false,
      male: 2,
      female: 2,
    });
    assertEq(createRes.body?.code, 0, 'A 发布攒局');
    const partyId = createRes.body.data.id;
    created.partyIds.push(partyId);
    assertEq(createRes.body.data.cost, 10, '发布消耗 10 校园豆（默认配置）');
    const summaryA1 = await call('GET', '/points/summary', A.accessToken);
    assertEq(summaryA1.body.data.balance, balA0 - 10, 'A 校园豆余额扣减 10');

    const detailA = await call('GET', `/parties/${partyId}`, A.accessToken);
    assertEq(detailA.body?.code, 0, 'GET /parties/:id');
    assertEq(detailA.body.data.isHost, true, 'A isHost=true');
    assertEq(detailA.body.data.members.length, 4, '席位总数 4（男2女2）');
    assertEq(detailA.body.data.members[0].isHost, true, 'seat0 为局长');

    // 列表/搜索
    const listRes = await call('GET', `/parties?keyword=${encodeURIComponent(`P10 测试攒局 ${sfx}`)}`, B.accessToken);
    assert(listRes.body.data.list.some((p) => p.id === partyId), '关键词搜索命中攒局');
    const searchRes = await call('GET', `/parties?keyword=${encodeURIComponent(sfx)}&tagId=1&free=1`, B.accessToken);
    assert(searchRes.body.data.list.some((p) => p.id === partyId), '标签+有空位筛选命中攒局');

    // B 以未入局视角查看：非局长成员资料隐藏
    const detailOut = await call('GET', `/parties/${partyId}`, B.accessToken);
    assertEq(detailOut.body.data.isIn, false, 'B 入局前 isIn=false');
    assertEq(detailOut.body.data.members[0].nickname, `P10A_${sfx}`, '局长昵称对外可见');
    assertEq(detailOut.body.data.members[2].hasSeat, false, '空位 seat2');

    // 加入（B 女 → 自动落座 seat2，不扣校园豆）
    const joinRes = await call('POST', `/parties/${partyId}/join`, B.accessToken, {});
    assertEq(joinRes.body?.code, 0, 'B 加入攒局');
    assertEq(joinRes.body.data.isIn, true, 'B 入局后 isIn=true');
    assertEq(joinRes.body.data.mySeatNo, 2, 'B 自动选座 seat2');
    const summaryB1 = await call('GET', '/points/summary', B.accessToken);
    assertEq(summaryB1.body.data.balance, balB0, '入局不扣校园豆');
    assertEq(joinRes.body.data.members[2].userId, uidB, 'B 可见其他成员资料（uid）');

    // 擦亮（A 局长，扣 50）
    const refreshRes = await call('POST', `/parties/${partyId}/refresh`, A.accessToken, {});
    assertEq(refreshRes.body?.code, 0, 'A 擦亮攒局');
    assertEq(refreshRes.body.data.refreshCount, 1, '擦亮次数 1');
    assertEq(refreshRes.body.data.cost, 50, '擦亮消耗 50 校园豆');
    const summaryA2 = await call('GET', '/points/summary', A.accessToken);
    assertEq(summaryA2.body.data.balance, balA0 - 10 - 50, 'A 擦亮后再扣 50');

    // 公开评论 + 回复
    const commentRes = await call('POST', `/parties/${partyId}/comments`, B.accessToken, { content: '什么时候出发？' });
    assertEq(commentRes.body?.code, 0, 'B 发表公开评论');
    const commentId = commentRes.body.data.id;
    const replyRes = await call('POST', `/parties/${partyId}/comments`, A.accessToken, {
      content: '明早八点',
      rootId: commentId,
      replyUserId: uidB,
    });
    assertEq(replyRes.body?.code, 0, 'A 回复 B 的评论');
    const commentsRes = await call('GET', `/parties/${partyId}/comments`, B.accessToken);
    assertEq(commentsRes.body?.code, 0, 'GET /parties/:id/comments');
    const root = commentsRes.body.data.find((c) => c.id === commentId);
    assert(!!root && root.replies.length === 1 && root.replies[0].replyNickname === `P10B_${sfx}`, '根评论挂二级回复且带被回复人');

    // 局内私聊
    const chatRes = await call('POST', `/parties/${partyId}/chat/messages`, B.accessToken, { content: '大家好', type: 'text' });
    assertEq(chatRes.body?.code, 0, 'B 发送局内私聊');
    const chatList = await call('GET', `/parties/${partyId}/chat/messages`, A.accessToken);
    assertEq(chatList.body?.code, 0, 'A 拉取局内私聊');
    assert(chatList.body.data.list.some((m) => m.content === '大家好' && m.nickname === `P10B_${sfx}`), '私聊历史含 B 消息与昵称');
    const chatDenied = await call('GET', `/parties/${partyId}/chat/messages`, B.accessToken);
    assertEq(chatDenied.body?.code, 0, 'B 在局内可拉取私聊');

    // 攒局消息（party_ 前缀通知）
    const msgA = await call('GET', '/parties/messages', A.accessToken);
    assertEq(msgA.body?.code, 0, 'A GET /parties/messages');
    assert(msgA.body.data.list.some((m) => m.partyId === partyId), 'A 攒局消息含该局');
    const unreadItem = msgA.body.data.list.find((m) => m.partyId === partyId);
    assert(unreadItem.unreadCount >= 2, 'A 未读消息数 ≥2（加入+评论+私聊）');
    const readOne = await call('POST', `/parties/messages/${partyId}/read`, A.accessToken);
    assertEq(readOne.body?.code, 0, 'A 单局已读');
    const msgA2 = await call('GET', '/parties/messages', A.accessToken);
    assertEq(msgA2.body.data.list.find((m) => m.partyId === partyId).unreadCount, 0, '单局已读后未读=0');

    // P9 互动消息：party_ 归入攒局消息分组
    const interact = await call('GET', '/notifications?category=interact', A.accessToken);
    assertEq(interact.body?.code, 0, 'GET /notifications?category=interact');
    assert(interact.body.data.list.some((n) => n.targetType === 'party' && n.interactGroup === 'party'), 'P9 互动消息含攒局消息分组');

    // 举报（P13：兼容旧 reason + 内置 reasonId + 其他 customReason）
    const reportRes = await call('POST', `/parties/${partyId}/report`, B.accessToken, { reason: '测试举报' });
    assertEq(reportRes.body?.code, 0, 'B 举报攒局（旧 reason 兼容）');
    const reportByIdRes = await call('POST', `/parties/${partyId}/report`, B.accessToken, { reasonId: '广告引流' });
    assertEq(reportByIdRes.body?.code, 0, 'B 举报攒局（reasonId）');
    const reportCustomRes = await call('POST', `/parties/${partyId}/report`, B.accessToken, { reasonId: '其他', customReason: '测试自定义举报' });
    assertEq(reportCustomRes.body?.code, 0, 'B 举报攒局（customReason）');

    // 24h 内退局（B 余额 100 → 扣 100，不透支）
    const exitRes = await call('POST', `/parties/${partyId}/exit`, B.accessToken, {});
    assertEq(exitRes.body?.code, 0, 'B 退局');
    assertEq(exitRes.body.data.penalty, Math.min(balB0, 100), '24h 内退局按余额上限扣分');
    const summaryB2 = await call('GET', '/points/summary', B.accessToken);
    assertEq(summaryB2.body.data.balance, Math.max(0, balB0 - 100), 'B 余额不为负（不透支）');

    // 开始 → 解散
    const startRes = await call('POST', `/parties/${partyId}/start`, A.accessToken, {});
    assertEq(startRes.body?.code, 0, 'A 开始攒局');
    const disbandRes = await call('POST', `/parties/${partyId}/disband`, A.accessToken, {});
    assertEq(disbandRes.body?.code, 0, 'A 解散攒局');
    const detailEnd = await call('GET', `/parties/${partyId}`, A.accessToken);
    assertEq(detailEnd.body.data.state, 'DISBANDED', '解散后 state=DISBANDED');
    const joinAfter = await call('POST', `/parties/${partyId}/join`, B.accessToken, {});
    assertEq(joinAfter.body?.code, 72003, '解散后入局返回 72003');

    console.log('\n运行时断言全部通过');
  } finally {
    await cleanup(prisma).catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
    await prisma.$disconnect();
  }
})().catch((e) => {
  console.error('运行时 smoke 失败:', e.message);
  process.exitCode = 1;
});
