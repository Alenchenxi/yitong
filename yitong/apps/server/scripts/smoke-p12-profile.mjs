/* eslint-disable no-console */
/**
 * P12 资料主页（usersetting / 资料卡 / homepage）smoke：静态契约 + 可选运行时端到端。
 *
 * 静态覆盖（默认也跑，不依赖 server）：
 *   - schema/迁移：User 资料卡/展示开关/VIP/数字 ID 字段、UserVisit、UserBlock；手写迁移回填数字 ID
 *   - 服务端：usersetting 接口、资料保存归一化与内容安全、个人主页字段/可见性/访客记录/拉黑隔离
 *   - 前端：app.json 新页面、usersetting 页、资料卡页、爱好页、最近访客页、主页页、我的 tab 入口；
 *     保留介绍/标签/相册；WXML 合规（无方法调用/数组对象字面量）
 *   - 兼容性：P1 完善资料奖励口径不变、P4 主题 VIP 判定字段兼容
 *
 * 运行时覆盖（需本地 server 已起，dev mock；`--static` 跳过；会写测试数据，见末尾清理提示）：
 *   - 资料保存（资料卡全字段 + 介绍/标签/相册）与回读
 *   - usersetting 三个展示开关 + 数字 ID 脱敏
 *   - 访问主页 → 访客记录 → 最近访客列表
 *   - 拉黑生效：主页内容隐藏 / 禁止关注 70011 / 取消拉黑恢复
 *
 * 用法：
 *   node apps/server/scripts/smoke-p12-profile.mjs            # 静态 + 运行时
 *   node apps/server/scripts/smoke-p12-profile.mjs --static   # 仅静态
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..'); // yitong
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');
const exists = (p) => existsSync(path.join(repoRoot, p));

const [
  schema,
  migration,
  profileUtil,
  updateAccountDto,
  usersettingDto,
  authController,
  authService,
  followService,
  followController,
  pointsService,
  accountService,
  followFront,
  profileUtilFront,
  appJsonRaw,
  profileTabTs,
  profileTabWxml,
  usersettingTs,
  usersettingWxml,
  cardTs,
  cardWxml,
  cardWxss,
  hobbyTs,
  hobbyWxml,
  visitorsTs,
  visitorsWxml,
  homepageTs,
  homepageWxml,
  homepageWxss,
  editWxml,
  themeStore,
  smokeSpec,
] = await Promise.all([
  read('apps/server/prisma/schema.prisma'),
  read('apps/server/prisma/migrations/20261224170000_profile_homepage/migration.sql'),
  read('apps/server/src/common/profile/profile.util.ts'),
  read('apps/server/src/modules/auth/dto/update-account.dto.ts'),
  read('apps/server/src/modules/auth/dto/update-usersetting.dto.ts'),
  read('apps/server/src/modules/auth/auth.controller.ts'),
  read('apps/server/src/modules/auth/auth.service.ts'),
  read('apps/server/src/modules/follow/follow.service.ts'),
  read('apps/server/src/modules/follow/follow.controller.ts'),
  read('apps/server/src/modules/points/points.service.ts'),
  read('apps/user-miniprogram/services/account.ts'),
  read('apps/user-miniprogram/services/follow.ts'),
  read('apps/user-miniprogram/utils/profile.ts'),
  read('apps/user-miniprogram/app.json'),
  read('apps/user-miniprogram/pages/profile/index.ts'),
  read('apps/user-miniprogram/pages/profile/index.wxml'),
  read('apps/user-miniprogram/pages/settings/account/index.ts'),
  read('apps/user-miniprogram/pages/settings/account/index.wxml'),
  read('apps/user-miniprogram/pages/profile/card/index.ts'),
  read('apps/user-miniprogram/pages/profile/card/index.wxml'),
  read('apps/user-miniprogram/pages/profile/card/index.wxss'),
  read('apps/user-miniprogram/pages/profile/card/hobby/index.ts'),
  read('apps/user-miniprogram/pages/profile/card/hobby/index.wxml'),
  read('apps/user-miniprogram/pages/profile/visitors/index.ts'),
  read('apps/user-miniprogram/pages/profile/visitors/index.wxml'),
  read('apps/user-miniprogram/pages/user-profile/index.ts'),
  read('apps/user-miniprogram/pages/user-profile/index.wxml'),
  read('apps/user-miniprogram/pages/user-profile/index.wxss'),
  read('apps/user-miniprogram/pages/profile/edit/index.wxml'),
  read('apps/user-miniprogram/stores/theme.ts'),
  read('apps/server/test/profile-settings.spec.ts'),
]);

const appJson = JSON.parse(appJsonRaw);
const appRoutes = new Set([
  ...appJson.pages,
  ...(appJson.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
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
  const m = schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`));
  return m ? m[0] : '';
};

console.log('== 1. schema / 迁移 SQL ==');
const userModel = modelBlock('User');
check(
  'User 新增资料卡字段：school/signature/mbti/height/weight/hometown/hobbies',
  /school\s+String\?/.test(userModel)
    && /signature\s+String\?/.test(userModel)
    && /mbti\s+String\?/.test(userModel)
    && /height\s+Int\?/.test(userModel)
    && /weight\s+Int\?/.test(userModel)
    && /hometown\s+String\?/.test(userModel)
    && /hobbies\s+Json\?\s+@default\("\[\]"\)/.test(userModel),
);
check(
  'User 数字 ID 唯一自增 + 三个展示开关 + VIP 字段',
  /numberId\s+Int\s+@unique\s+@default\(autoincrement\(\)\)/.test(userModel)
    && /showInfo\s+Boolean\s+@default\(true\)/.test(userModel)
    && /showVipBadge\s+Boolean\s+@default\(true\)/.test(userModel)
    && /numberIdDisplay\s+Boolean\s+@default\(true\)/.test(userModel)
    && /vipLevel\s+Int\s+@default\(0\)/.test(userModel)
    && /vipExpireAt\s+DateTime\?/.test(userModel),
);
const visitModel = modelBlock('UserVisit');
check(
  'UserVisit：visitorId+targetId 唯一 + visitCount/lastVisitAt + CASCADE',
  /@@unique\(\[visitorId, targetId\]\)/.test(visitModel)
    && /visitCount\s+Int\s+@default\(1\)/.test(visitModel)
    && /lastVisitAt\s+DateTime/.test(visitModel)
    && /onDelete: Cascade/.test(visitModel),
);
const blockModel = modelBlock('UserBlock');
check(
  'UserBlock：blockerId+blockedId 唯一 + CASCADE',
  /@@unique\(\[blockerId, blockedId\]\)/.test(blockModel) && /blockerId\s+String/.test(blockModel) && /blockedId\s+String/.test(blockModel),
);
check(
  '迁移：序列 100001 起 + 存量回填 + 非空唯一索引',
  migration.includes('CREATE SEQUENCE "users_number_id_seq"')
    && migration.includes('UPDATE "users" SET "number_id" = nextval(\'users_number_id_seq\')')
    && migration.includes('ALTER TABLE "users" ALTER COLUMN "number_id" SET NOT NULL')
    && migration.includes('CREATE UNIQUE INDEX "users_number_id_key"'),
);
check(
  '迁移：资料卡字段与 schema TEXT 对齐；数字 ID 序列 OWNED BY',
  /ADD COLUMN "school" TEXT/.test(migration)
    && /ADD COLUMN "signature" TEXT/.test(migration)
    && /ADD COLUMN "mbti" TEXT/.test(migration)
    && /ADD COLUMN "hometown" TEXT/.test(migration)
    && /ALTER SEQUENCE "users_number_id_seq" OWNED BY "users"\."number_id"/.test(migration),
);
check(
  '迁移：user_visits / user_blocks 建表 + 索引 + 外键 CASCADE',
  migration.includes('CREATE TABLE "user_visits"')
    && migration.includes('CREATE TABLE "user_blocks"')
    && migration.includes('CREATE UNIQUE INDEX "user_visits_visitor_id_target_id_key"')
    && migration.includes('CREATE UNIQUE INDEX "user_blocks_blocker_id_blocked_id_key"')
    && (migration.match(/ON DELETE CASCADE/g) ?? []).length === 4,
);

console.log('== 2. 服务端：资料卡 / usersetting / homepage / 拉黑 ==');
check(
  '领域工具：诚意度 / 年龄 / 生日合法 / MBTI / 数字 ID 脱敏 / VIP 生效',
  /computeSincerity/.test(profileUtil)
    && /computeAge/.test(profileUtil)
    && /isValidBirthday/.test(profileUtil)
    && /isValidMbti/.test(profileUtil)
    && /maskNumberId/.test(profileUtil)
    && /isVipActive/.test(profileUtil),
);
check(
  'DTO：资料卡字段（school/signature/mbti/height/weight/hometown/hobbies）+ 展示开关',
  ['school', 'signature', 'mbti', 'height', 'weight', 'hometown', 'hobbies', 'showInfo', 'showVipBadge', 'numberIdDisplay']
    .every((f) => new RegExp(`${f}\\?:`).test(updateAccountDto))
    && /ArrayMaxSize\(7\)/.test(updateAccountDto)
    && /ValidateNested/.test(updateAccountDto)
    && /showInfo\?:/.test(usersettingDto)
    && /showVipBadge\?:/.test(usersettingDto)
    && /numberIdDisplay\?:/.test(usersettingDto),
);
check(
  'usersetting 接口：GET/PUT /auth/usersetting',
  /@Get\('usersetting'\)/.test(authController) && /@Put\('usersetting'\)/.test(authController)
    && /getUsersetting/.test(authService) && /updateUsersetting/.test(authService),
);
check(
  '资料保存：字段白名单透传 + 签名/学校/爱好走内容安全（openid 必传）',
  /dto\.signature !== undefined/.test(authService)
    && /dto\.hobbies !== undefined/.test(authService)
    && /dto\.school !== undefined/.test(authService)
    && /this\.moderation\.checkText\(text, me\?\.openid\)/.test(authService)
    && /hobbyText/.test(authService),
);
check(
  '资料保存：P1 完善资料奖励钩子保持（maybeAwardProfileComplete）',
  /maybeAwardProfileComplete\(uid\)/.test(authService)
    && /maybeAwardProfileComplete\(user\.id\)/.test(authService)
    && /gender === 'male' \|\| gender === 'female' \|\| gender === 'other'/.test(pointsService)
    && /parseDateOnly\(birthday\) !== null/.test(pointsService),
);
check(
  'P4 主题 VIP 兼容：toUserVo 返回 isVip/vipLevel，主题 store 读取',
  /vipLevel: user\.vipLevel/.test(authService)
    && /isVip: isVipActive\(user\)/.test(authService)
    && /record\.vip \?\? record\.isVip \?\? record\.vipState \?\? record\.vip_state \?\? record\.vipLevel/.test(themeStore),
);
check(
  '他人主页扩展字段：数字 ID/学校/资料卡/人气/成就/VIP/访客/拉黑标记',
  ['numberId', 'school', 'signature', 'hobbies', 'sincerity', 'gender', 'age', 'mbti', 'height', 'weight', 'hometown', 'popularity', 'vipBadgeVisible', 'achievements', 'recentVisitors', 'recentVisitorCount', 'blockedByMe', 'blockedMe']
    .every((f) => followService.includes(f)),
);
check(
  '他人主页隐私：不返回 phone/wechat、保留 introduction/photos/tags 选中',
  !/phone:\s*true|wechat:\s*true/.test(followService)
    && /select:\s*\{[^}]*introduction:\s*true[^}]*photos:\s*true[^}]*tags:\s*true/su.test(followService),
);
check(
  '展示开关生效：showInfo 隐藏性别/年龄/家乡/MBTI；numberIdDisplay 脱敏；VIP 标识开关',
  /showPersonalInfo = !blocked && \(isSelf \|\| user\.showInfo\)/.test(followService)
    && /numberIdVisible = !blocked && \(isSelf \|\| user\.numberIdDisplay\)/.test(followService)
    && /vipBadgeVisible = isVip && \(isSelf \|\| user\.showVipBadge\)/.test(followService)
    && /maskNumberId\(user\.numberId\)/.test(followService),
);
check(
  '访客记录：他人主页 page=1 记一次访问；最近访客过滤双向拉黑；本人不记访客',
  /userVisit\.upsert/.test(followService)
    && /!isSelf && page === 1/.test(followService)
    && /listMyVisitors/.test(followService)
    && /userVisit\.findMany/.test(followService)
    && /userId: v\.visitor\.id/.test(followService),
);
check(
  '拉黑隔离：主页隐藏详情/动态 + 禁止关注 70011 + 拉黑双向解除关注 + 控制器路由',
  /blockedByMe/.test(followService)
    && /blockedMe/.test(followService)
    && /70011/.test(followService)
    && /userBlock\.upsert/.test(followService)
    && /userBlock\.deleteMany/.test(followService)
    && /@Post\(':id\/block'\)/.test(followController)
    && /@Delete\(':id\/block'\)/.test(followController)
    && /@Get\('me\/visitors'\)/.test(followController)
    && /@Get\('me\/blocks'\)/.test(followController),
);
check(
  '内容安全：昵称/家乡走 checkText（openid），相册逐张与头像走 checkImage',
  /dto\.nickname !== undefined/.test(authService)
    && /dto\.hometown !== undefined/.test(authService)
    && /this\.moderation\.checkImage\(photo\)/.test(authService)
    && /this\.moderation\.checkImage\(avatarToCheck\)/.test(authService)
    && /checkText\(dto\.nickname\.trim\(\), wx\.openid\)/.test(authService),
);
check(
  '访客隐私：他人视角最近访客仅返回 avatarUrl（不含 userId/nickname），本人视角保留完整信息',
  /isSelf\s*\?[\s\S]{0,160}userId: v\.visitor\.id[\s\S]{0,120}:\s*\{\s*avatarUrl: v\.visitor\.avatarUrl\s*,?\s*\}/.test(followService)
    && /wx:if="\{\{profile\.isSelf\}\}"[\s\S]{0,300}recentVisitors/.test(homepageWxml)
    && /wx:else[\s\S]{0,400}recentVisitors/.test(homepageWxml),
);
check(
  'VIP 隐藏：showVipBadge=false 时非本人视角 isVip=false/vipLevel=0，本人保留真实值',
  /const vipActive = !blocked && isVipActive\(user\)/.test(followService)
    && /const isVip = vipActive && \(isSelf \|\| user\.showVipBadge\)/.test(followService),
);
check(
  '前端身高/体重范围与后端对齐（100-299cm / 30-149kg）',
  /length: 200/.test(profileUtilFront) && /length: 120/.test(profileUtilFront),
);
check(
  '单测覆盖：资料卡/开关/访客/展示隐藏/拉黑生效/禁止关注',
  /computeSincerity/.test(smokeSpec)
    && /updateUsersetting/.test(smokeSpec)
    && /listMyVisitors/.test(smokeSpec)
    && /70011/.test(smokeSpec)
    && /blockedByMe/.test(smokeSpec),
);

console.log('== 3. 前端：usersetting / 资料卡 / 主页 / 保留能力 ==');
const newPages = [
  'pages/settings/account/index',
  'pages/settings/account/nickname/index',
  'pages/settings/account/school/index',
  'pages/settings/account/phone/index',
  'pages/profile/card/index',
  'pages/profile/card/hobby/index',
  'pages/profile/visitors/index',
];
check(
  'app.json 注册全部 P12 新页面且文件四件套齐全',
  newPages.every((p) => appRoutes.has(p))
    && newPages.every((p) => ['ts', 'wxml', 'wxss', 'json'].every((ext) => exists(`apps/user-miniprogram/${p}.${ext}`))),
);
check(
  '我的 tab：新增「我的主页」「个人设置」入口，保留编辑资料入口；设置页同步入口',
  /goMyHomepage[\s\S]*?pages\/user-profile\/index\?id=/.test(profileTabTs)
    && /goPersonalSettings[\s\S]*?pages\/settings\/account\/index/.test(profileTabTs)
    && /goEditProfile[\s\S]*?pages\/profile\/edit\/index/.test(profileTabTs)
    && /class="edit-entry"/.test(profileTabWxml)
    && /bindtap="goMyHomepage"/.test(profileTabWxml)
    && /bindtap="goPersonalSettings"/.test(profileTabWxml)
    && /pages\/settings\/account\/index/.test(await read('apps/user-miniprogram/pages/settings/index.ts'))
    && /bindtap="goPersonalSettings"/.test(await read('apps/user-miniprogram/pages/settings/index.wxml')),
);
check(
  'usersetting 页：头像/昵称/学校/手机/数字 ID/资料卡入口/介绍标签相册入口/三个展示开关（无校园认证）',
  /onChooseAvatar/.test(usersettingTs)
    && /copyNumberId/.test(usersettingTs)
    && /goCard/.test(usersettingTs)
    && /goEditProfile/.test(usersettingTs)
    && /updateUsersetting/.test(usersettingTs)
    && /头像/.test(usersettingWxml)
    && /昵称/.test(usersettingWxml)
    && /学校/.test(usersettingWxml)
    && /手机号/.test(usersettingWxml)
    && /数字 ID/.test(usersettingWxml)
    && /修改个人资料卡片/.test(usersettingWxml)
    && /展示个人信息/.test(usersettingWxml)
    && /展示会员标识/.test(usersettingWxml)
    && /个人主页展示 ID/.test(usersettingWxml)
    && !/校园认证/.test(usersettingWxml),
);
check(
  '资料卡页：性别/生日/MBTI/身高/体重/家乡/爱好/签名/诚意度 + 几何隔离骨架',
  /onGenderChange/.test(cardTs)
    && /onBirthdayChange/.test(cardTs)
    && /onMbtiChange/.test(cardTs)
    && /onHeightChange/.test(cardTs)
    && /onWeightChange/.test(cardTs)
    && /onHometownChange/.test(cardTs)
    && /onSignatureInput/.test(cardTs)
    && /computeSincerity/.test(cardTs)
    && /page-body/.test(cardWxml)
    && /诚意度/.test(cardWxml)
    && /maxlength="140"/.test(cardWxml)
    && /\.page\s*\{[\s\S]*?display:\s*flex;[\s\S]*?height:\s*100vh;/u.test(cardWxss)
    && !/position:\s*fixed/u.test(cardWxss),
);
check(
  '爱好页：7 类爱好（电影/音乐/书籍/美食/旅行地/运动/日常）标签增删，上限 20 个/20 字',
  /HOBBY_CATEGORIES/.test(hobbyTs)
    && /addTag/.test(hobbyTs)
    && /removeTag/.test(hobbyTs)
    && /MAX_HOBBY_TAGS/.test(hobbyTs)
    && /page-body/.test(hobbyWxml)
    && /categories/.test(hobbyWxml),
);
check(
  '最近访客页：列表 + 加载更多 + 跳转主页',
  /myVisitors/.test(visitorsTs)
    && /openProfile/.test(visitorsTs)
    && /最近访问/.test(visitorsWxml)
    && /item\.btnText/.test(visitorsWxml)
    && /查看主页/.test(visitorsTs),
);
check(
  'P18-5 个人主页：查看完整资料入口 / 历史发帖 / 三态访客渲染',
  /查看完整资料/.test(homepageWxml)
    && /历史发帖/.test(homepageWxml)
    && /isIncognito/.test(visitorsWxml)
    && /accessible/.test(visitorsWxml),
);
check(
  '主页页：校园豆/成就徽章/VIP/最近访客/性别年龄/MBTI/家乡/拉黑 + 保留介绍/标签/相册/关注/动态',
  /校园豆/.test(homepageWxml)
    && /achieve-chip/.test(homepageWxml)
    && /vip-badge/.test(homepageWxml)
    && /visitor-bar/.test(homepageWxml)
    && /hometownText/.test(homepageWxml)
    && /openMore/.test(homepageTs)
    && /doBlock/.test(homepageTs)
    && /unblockUser/.test(homepageTs)
    && /intro-block/.test(homepageWxml)
    && /tag-chip/.test(homepageWxml)
    && /photo-grid/.test(homepageWxml)
    && /onPreviewPhoto[\s\S]*?wx\.previewImage/.test(homepageTs)
    && /toggleFollow/.test(homepageTs)
    && /post-card/.test(homepageWxml)
    && /theme-\{\{theme\}\}/.test(homepageWxml)
    && /var\(--color-/.test(homepageWxss),
);
check(
  '现有「介绍/标签/相册」编辑页保留（几何隔离骨架 + 四件套）',
  /<scroll-view[^>]*class="page-body"[^>]*scroll-y/.test(editWxml)
    && /introduction/.test(editWxml)
    && /tagsText/.test(editWxml)
    && /photos/.test(editWxml),
);
check(
  '前端 service：account 资料卡/读取 usersetting/更新开关；follow 访客/拉黑',
  /getUsersetting/.test(accountService)
    && /updateUsersetting/.test(accountService)
    && /hobbies\?:/.test(accountService)
    && /signature\?:/.test(accountService)
    && /myVisitors/.test(followFront)
    && /blockUser/.test(followFront)
    && /unblockUser/.test(followFront)
    && /recentVisitors/.test(followFront),
);
check(
  'WXML 合规：新/改页面无方法调用、无数组/对象字面量',
  [usersettingWxml, cardWxml, hobbyWxml, visitorsWxml, homepageWxml, profileTabWxml].every(
    (w) => !/\.indexOf\(|\.map\(|\.join\(|\.filter\(/.test(w) && !/\|\|\s*\[\]/.test(w) && !/\{\{[^}]*\{\{/.test(w),
  ),
);

if (fail > 0) {
  console.error(`\n[P12 smoke] FAILED: ${pass} passed / ${fail} failed`);
  process.exit(1);
}
console.log(`\n[P12 smoke] 静态契约 ${pass}/${pass} 通过`);

if (process.argv.includes('--static')) {
  console.log('（--static：跳过运行时 smoke）');
  process.exit(0);
}

// ===== 运行时端到端（需本地 server 已起，dev mock 模式） =====
const BASE = process.env.BASE_URL || 'http://localhost:3000/api/v1';
function assert(cond, msg) {
  if (!cond) {
    console.error('  ✗ FAIL:', msg);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log('  ✓', msg);
}
async function login(code) {
  const r = await fetch(`${BASE}/auth/wx-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, role: 'user' }),
  });
  const j = await r.json();
  if (!r.ok || j.code !== 0) throw new Error(`login(${code}) failed: ${r.status} ${JSON.stringify(j)}`);
  return j.data;
}
async function call(method, p, token, body) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  return { status: r.status, body: j };
}

try {
  console.log(`\n== 4. 运行时 smoke（${BASE}）==`);
  const sfx = Date.now().toString(36).slice(-6);
  // mock code 前 8 位即 openid，多用户前 8 位必须不同
  const A = await login(`p12a-user-${sfx}`);
  const B = await login(`p12b-user-${sfx}`);
  const aId = A.user.id;
  const bId = B.user.id;

  // A 保存资料卡 + 保留能力字段
  const save = await call('PUT', '/auth/account', A.accessToken, {
    gender: 'female',
    birthday: '2000-01-01',
    mbti: 'INFP',
    height: 165,
    weight: 50,
    hometown: '浙江省-温州市',
    signature: `p12 签名 ${sfx}`,
    school: '温州大学',
    hobbies: [{ type: 1, value: ['星际穿越'] }, { type: 7, value: ['夜跑'] }],
    introduction: `p12 介绍 ${sfx}`,
    tags: ['摄影', '慢热'],
    photos: ['https://example.com/p12-photo.jpg'],
  });
  assert(save.body.code === 0, 'A 保存资料卡成功');
  assert(save.body.data.mbti === 'INFP' && save.body.data.height === 165 && save.body.data.weight === 50, '资料卡字段回读正确');
  assert(save.body.data.hobbies.some((h) => h.type === 1 && h.value.includes('星际穿越')), '爱好标签回读正确');
  assert(save.body.data.sincerity > 0 && save.body.data.photos.length === 1 && save.body.data.tags.length === 2, '诚意度与既有介绍/标签/相册保留');

  // usersetting：数字 ID + 三开关
  const setting1 = await call('GET', '/auth/usersetting', A.accessToken);
  assert(setting1.body.code === 0 && setting1.body.data.numberId > 0, 'usersetting 返回数字 ID');
  const setOff = await call('PUT', '/auth/usersetting', A.accessToken, {
    showInfo: false,
    showVipBadge: false,
    numberIdDisplay: false,
  });
  assert(setOff.body.code === 0 && setOff.body.data.showInfo === false && setOff.body.data.numberIdDisplay === false, '展示开关关闭成功');

  // B 访问 A 主页：应隐藏个人信息、数字 ID 脱敏、记录访客
  const bViewA = await call('GET', `/users/${aId}/profile?page=1&pageSize=20`, B.accessToken);
  assert(bViewA.body.code === 0, 'B 访问 A 主页');
  const p1 = bViewA.body.data;
  assert(p1.age === null && p1.gender === null && p1.mbti === null && p1.hometown === null, 'showInfo=false 隐藏性别/年龄/MBTI/家乡');
  assert(!p1.numberIdVisible && p1.numberId.includes('*'), 'numberIdDisplay=false 数字 ID 脱敏');
  assert(Array.isArray(p1.achievements) && p1.achievements.length > 0 && typeof p1.popularity === 'number', '主页返回成就徽章与校园豆余额');
  assert(p1.introduction && p1.tags.length === 2 && p1.photos.length === 1 && p1.signature, '主页保留介绍/标签/相册/签名');

  // 访客记录：A 查看最近访客应有 B；B 查看自己最近访客应有 A? 否，A 未访问 B → 先让 A 访问 B
  const aVisitors = await call('GET', '/users/me/visitors?page=1&pageSize=20', A.accessToken);
  assert(aVisitors.body.code === 0 && aVisitors.body.data.list.some((v) => v.userId === bId), '最近访客记录 B 访问 A');

  // 拉黑生效：B 拉黑 A → A 主页隐藏、B 关注 A 拒绝 70011；A 看到 blockedMe
  const block = await call('POST', `/users/${aId}/block`, B.accessToken);
  assert(block.body.code === 0 && block.body.data.blocked === true, 'B 拉黑 A 成功');
  const bViewBlocked = await call('GET', `/users/${aId}/profile?page=1&pageSize=20`, B.accessToken);
  assert(bViewBlocked.body.code === 0 && bViewBlocked.body.data.blocked === true && bViewBlocked.body.data.blockedByMe === true, '拉黑后主页标记 blockedByMe');
  assert(bViewBlocked.body.data.posts.total === 0 && bViewBlocked.body.data.introduction === null && bViewBlocked.body.data.photos.length === 0, '拉黑后主页隐藏详情与动态');
  const followBlocked = await call('POST', `/users/${aId}/follow`, B.accessToken);
  assert(followBlocked.body.code === 70011, `拉黑后禁止关注 70011（got ${followBlocked.body.code}）`);
  const aViewB = await call('GET', `/users/${bId}/profile?page=1&pageSize=20`, A.accessToken);
  assert(aViewB.body.data.blocked === true && aViewB.body.data.blockedMe === true, '被拉黑方主页标记 blockedMe');
  const blocks = await call('GET', '/users/me/blocks?page=1&pageSize=20', B.accessToken);
  assert(blocks.body.code === 0 && blocks.body.data.list.some((b) => b.userId === aId), '拉黑列表包含 A');

  // 取消拉黑恢复
  const unblock = await call('DELETE', `/users/${aId}/block`, B.accessToken);
  assert(unblock.body.code === 0 && unblock.body.data.blocked === false, '取消拉黑成功');
  const afterUnblock = await call('GET', `/users/${aId}/profile?page=1&pageSize=20`, B.accessToken);
  assert(afterUnblock.body.data.blocked === false, '取消拉黑后主页恢复可见');

  console.log('\n[P12 smoke] ALL PASSED');
  console.log(`清理提示：本 smoke 写入的测试数据前缀为 p12-*（用户 p12a/p12b-user-${sfx}、资料字段、user_visits、user_blocks），测试后需按 AGENTS §10 清理。`);
} catch (e) {
  console.error('\n[P12 smoke] STOPPED:', e.message);
  process.exit(1);
}
