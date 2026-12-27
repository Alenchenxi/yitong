/**
 * P23-04 校园漂流瓶 + 匹配池 后端静态契约 smoke（不依赖 server / 数据库）：
 *   - schema / 手写迁移：模型、枚举、只含 anonId（无 user_id/uid 列）
 *   - 模块注册 / 控制器路由 / DTO 校验
 *   - 匿名红线：瓶表仅 anonId、举报 reporterId=anonId、通知 actorAnonymous
 *   - 内容安全：checkText 必传经 AnonymousProfile.userId 解析的 openid，checkImage 覆盖单图
 *   - 每日次数限制、捞瓶排除（自己/已捞/拉黑/举报作者）、状态机（PICKED/RETURNED/KEPT/REPORTED）
 *   - 瓶聊复用 ChatService + 通知类型归入 system 分类
 *   - 管理端举报 targetType=drift-bottle 处理与匿名追溯
 *   - 上传类型 bottle、单测文件存在
 *
 * 用法：node apps/server/scripts/smoke-p23-04-bottle.mjs
 */
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');
const exists = (p) => access(path.join(repoRoot, p)).then(() => true).catch(() => false);

const [
  schema,
  migration,
  appModule,
  moduleFile,
  controller,
  service,
  dto,
  constants,
  adminService,
  notificationService,
  uploadService,
  specMain,
  specAdmin,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261226150000_p23_drift_bottle/migration.sql'),
  read('apps/server/src/app.module.ts'),
  read('apps/server/src/modules/drift-bottle/drift-bottle.module.ts'),
  read('apps/server/src/modules/drift-bottle/drift-bottle.controller.ts'),
  read('apps/server/src/modules/drift-bottle/drift-bottle.service.ts'),
  read('apps/server/src/modules/drift-bottle/drift-bottle.dto.ts'),
  read('apps/server/src/modules/drift-bottle/drift-bottle.constants.ts'),
  read('apps/server/src/modules/admin/admin.service.ts'),
  read('apps/server/src/modules/notification/notification.service.ts'),
  read('apps/server/src/modules/upload/upload.service.ts'),
  exists('apps/server/test/drift-bottle/drift-bottle.spec.ts'),
  exists('apps/server/test/drift-bottle/admin-drift-bottle-report.spec.ts'),
]);

// 1. schema：表/枚举/索引
for (const marker of [
  'enum DriftBottleStatus',
  'enum DriftBottlePickAction',
  'model DriftBottle {',
  'model DriftBottlePick {',
  'model BottleMatchPool {',
  '@@map("drift_bottles")',
  '@@map("drift_bottle_picks")',
  '@@map("bottle_match_pools")',
  '@@unique([bottleId, pickerAnonId])',
  'anonId    String            @map("anon_id")',
  'pickerAnonId String                 @map("picker_anon_id")',
]) {
  assert.ok(schema.includes(marker), `schema 缺少：${marker}`);
}

// 2. 迁移 SQL：建表 + 外键 + 无真实 uid 列
for (const marker of [
  'CREATE TYPE "DriftBottleStatus"',
  'CREATE TYPE "DriftBottlePickAction"',
  'CREATE TABLE "drift_bottles"',
  'CREATE TABLE "drift_bottle_picks"',
  'CREATE TABLE "bottle_match_pools"',
  'UNIQUE INDEX "drift_bottle_picks_bottle_id_picker_anon_id_key"',
  'FOREIGN KEY ("bottle_id") REFERENCES "drift_bottles"("id") ON DELETE CASCADE',
]) {
  assert.ok(migration.includes(marker), `迁移 SQL 缺少：${marker}`);
}
for (const tableDdl of migration.split('CREATE TABLE').slice(1)) {
  if (tableDdl.includes('drift_bottles') || tableDdl.includes('drift_bottle_picks') || tableDdl.includes('bottle_match_pools')) {
    assert.ok(!/"user_id"|"uid"|"openid"/.test(tableDdl), '瓶表迁移不得出现真实 uid/user_id/openid 列');
  }
}

// 3. 模块注册
assert.match(appModule, /DriftBottleModule/, 'app.module 必须注册 DriftBottleModule');
assert.match(moduleFile, /DriftBottleController/, 'drift-bottle.module 必须声明控制器');
assert.match(moduleFile, /DriftBottleService/, 'drift-bottle.module 必须声明服务');

// 4. 控制器路由契约（全部 AnonGuard 匿名态）
for (const route of [
  "@Controller('drift-bottle')",
  "@Post('bottles')",
  "@Post('pick')",
  "@Get('bottles/:id')",
  "@Delete('bottles/:id')",
  "@Post('bottles/:id/return')",
  "@Post('bottles/:id/keep')",
  "@Post('bottles/:id/report')",
  "@Get('mine')",
  "@Get('conversations')",
  "@Get('im-credential')",
  "@Get('chats/:peerAnonId/messages')",
  "@Post('chats/:peerAnonId/messages')",
  "@Post('chats/:peerAnonId/read')",
  "@Get('profile')",
  "@Get('card/:anonId')",
  "@Post('match/pool')",
  "@Post('match')",
  "@Post('match/:targetAnonId/chat')",
]) {
  assert.ok(controller.includes(route), `控制器缺少路由：${route}`);
}
assert.equal((controller.match(/@UseGuards\(AnonGuard\)/g) ?? []).length, 18, '所有漂流瓶接口必须走 AnonGuard');
assert.ok(controller.includes('@Throttle('), '漂流瓶接口必须配置限流');
assert.ok(controller.includes('resolveReportReason'), '举报理由需经后台原因解析');

// 5. DTO 校验
for (const marker of [
  'export class CreateBottleDto',
  '@MaxLength(300)',
  "@IsIn(CHANNEL_LIST)",
  '@Matches(IMAGE_URL_RE',
  'export class PickBottleDto',
  'export class SetMatchPoolDto',
  'export class MatchQueryDto',
  'export class SendBottleMessageDto',
]) {
  assert.ok(dto.includes(marker), `DTO 缺少校验：${marker}`);
}

// 6. 匿名红线（服务层）
const createCalls = [...service.matchAll(/driftBottle\.create\(\{[\s\S]*?\}\)/g)].map((m) => m[0]);
assert.ok(createCalls.length >= 1, '应存在扔瓶落库');
for (const call of createCalls) {
  assert.ok(!/userId|uid|openid/i.test(call), '扔瓶 create 不得写入真实 uid/openid');
}
for (const call of [...service.matchAll(/driftBottlePick\.create\(\{[\s\S]*?\}\)/g)].map((m) => m[0])) {
  assert.ok(!/userId|uid|openid/i.test(call), '捞瓶记录不得写入真实 uid/openid');
}
assert.match(service, /reporterId: anonId/, '举报记录 reporterId 必须为 anonId');
assert.match(service, /targetPublisherScope: PublicationScope\.PLATFORM/, '漂流瓶举报按平台 scope 落库');
assert.ok(!/result\.(userId|uid|openid)/.test(service), '响应不得返回真实 uid/openid');

// 7. 内容安全：checkText 传 openid + checkImage
assert.match(service, /resolveOpenidByUserId/);
assert.match(service, /await this\.moderation\.checkText\(content, openid\)/);
assert.match(service, /await this\.moderation\.checkImage\(imageUrl\)/);
assert.match(service, /await this\.moderation\.checkText\(reason, openid\)/);
assert.match(service, /resolveOpenidByUserId\(profile\.userId\)/, 'openid 需经 AnonymousProfile.userId 解析');

// 8. 每日限制 / 状态机 / 排除
for (const marker of [
  'BOTTLE_DAILY_THROW_LIMIT',
  'BOTTLE_DAILY_PICK_LIMIT',
  'BOTTLE_ERROR_CODES.DAILY_LIMIT',
  'DriftBottlePickAction.RETURNED',
  'DriftBottlePickAction.KEPT',
  'DriftBottlePickAction.REPORTED',
  'getExcludedPeerSet',
  'userBlock.findMany',
  'anonBlock.findMany',
  'moderationRecord.findMany',
  'ensureDirectMatch',
  'hasChatRelation',
  'openMatchChat',
  'setMatchPool',
  'matchPool',
  'listConversations',
]) {
  assert.ok(service.includes(marker), `服务层缺少能力：${marker}`);
}
assert.match(constants, /BOTTLE_REPORT_TARGET_TYPE = 'drift-bottle'/);
assert.match(constants, /NOT_FOUND: 30018/);
assert.match(constants, /DAILY_LIMIT: 30019/);
assert.match(constants, /PICK_NEED_THROW: 30035/, 'P26 捞瓶前置门槛错误码');
assert.match(service, /PICK_NEED_THROW/, 'P26 捞瓶前置门槛校验');

// 9. 瓶聊复用 chat + 通知类型归类
assert.match(service, /this\.chat\.sendMessage\(/);
assert.match(service, /NotificationType\.BOTTLE_RECEIVED/);
assert.match(service, /NotificationType\.BOTTLE_MESSAGE/);
assert.match(service, /NotificationType\.BOTTLE_MATCH/);
assert.match(service, /actorAnonymous: true/);
for (const type of ["BOTTLE_RECEIVED: 'bottle_received'", "BOTTLE_MESSAGE: 'bottle_message'", "BOTTLE_MATCH: 'bottle_match'"]) {
  assert.ok(notificationService.includes(type), `通知类型缺少：${type}`);
}
const systemBlock = notificationService.match(/system: \[([\s\S]*?)\],/);
assert.ok(systemBlock && /'bottle_received'/.test(systemBlock[1]) && /'bottle_message'/.test(systemBlock[1]) && /'bottle_match'/.test(systemBlock[1]), 'bottle 通知类型需归入 system 分类');

// 10. 管理端举报接入
assert.match(adminService, /case 'drift-bottle':/);
assert.match(adminService, /record\.targetType === 'drift-bottle'/);
assert.match(adminService, /status: DriftBottleStatus\.TAKEDOWN/);
assert.match(adminService, /`drift-bottle:\$\{b\.id\}`/);
assert.match(adminService, /startsWith\('anon_'\)/, '匿名举报人通知需经 anonId 映射');
assert.match(adminService, /notify bottle takedown failed/, '漂流瓶下架需通知匿名作者');

// 11. 上传预留 bottle 目录
assert.match(uploadService, /'bottle'/, '上传类型需允许 bottle');

// 12. 单测文件存在
assert.ok(specMain, '缺少漂流瓶单测');
assert.ok(specAdmin, '缺少管理端漂流瓶举报单测');

console.log('smoke-p23-04-bottle: ALL PASS');
