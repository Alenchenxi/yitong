/* eslint-disable no-console */
/**
 * P24-05 社团运营后台与流水（后端静态契约 smoke）：
 * - 管理列表 GET /societies/managed（平台管理员/圈子管理员/社团 ADMIN；memberCount/postCount）
 * - 流水 GET /societies/:id/stream?sort=hot|time&cursor（复用可见性 + 去匿名化 + 游标分页）
 * - 社团后台 ADMIN 详情 canManage=true；停用社团仅平台/圈子管理员可见
 * - 管理删评/删帖权限（评论/帖子作者 OR 平台管理员 OR 帖子所属社团 ADMIN）+ VO canManage
 * - 零 schema 迁移（复用 Society / SocietyMember / SocietyPost / Post / Comment）
 *
 * 运行时端到端覆盖见 apps/server/scripts/smoke-p11-society.mjs（P24-05 段）。
 * 用法：node apps/server/scripts/smoke-p24-05-society.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (p) => readFile(path.join(repoRoot, p), 'utf8');

const [
  sController,
  sService,
  sDto,
  sTypes,
  cService,
  cTypes,
  schema,
] = await Promise.all([
  read('apps/server/src/modules/society/society.controller.ts'),
  read('apps/server/src/modules/society/society.service.ts'),
  read('apps/server/src/modules/society/dto.ts'),
  read('apps/server/src/modules/society/types.ts'),
  read('apps/server/src/modules/confession/confession.service.ts'),
  read('apps/server/src/modules/confession/types.ts'),
  read('apps/server/prisma/schema.prisma'),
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

console.log('== P24-05 社团运营后台与流水（后端静态） ==');

check('零迁移：复用 Society / SocietyMember / SocietyPost 模型', /model Society \{/.test(schema) && /model SocietyMember \{/.test(schema) && /model SocietyPost \{/.test(schema));
check('管理列表路由 GET /societies/managed 位于 :id 之前', /@Get\('login-list'\)[\s\S]*?@Get\('managed'\)[\s\S]*?@Get\(':id'\)/.test(sController));
check('管理列表 DTO：可选 communityId', /class ManagedSocietiesQueryDto[\s\S]*?communityId\?: string;/.test(sDto));
check(
  '管理列表权限：平台管理员全量 / 圈子管理员所管圈 / 社团后台 ADMIN；返回 memberCount',
  /async managed\(uid: string, query: ManagedSocietiesQueryDto\)/.test(sService) &&
    /scope\.platform/.test(sService) &&
    /scope\.managed/.test(sService) &&
    /societyAdminIds\(uid\)/.test(sService) &&
    /memberCount: row\._count\.members/.test(sService) &&
    /members: \{ where: \{ level: \{ gte: 0 \} \} \}/.test(sService),
);
check(
  '管理列表 VO：ManagedSocietyVo extends SocietyVo + memberCount',
  /export interface ManagedSocietyVo extends SocietyVo \{[\s\S]*?memberCount: number;/.test(sTypes),
);
check(
  '流水路由 GET /societies/:id/stream + 查询 DTO sort=hot|time/cursor/limit(1-30)',
  /@Get\(':id\/stream'\)/.test(sController) &&
    /class SocietyStreamQueryDto[\s\S]*?@IsIn\(\['hot', 'time'\]\)[\s\S]*?sort\?: 'hot' \| 'time';[\s\S]*?cursor\?: string;[\s\S]*?@Max\(30\)[\s\S]*?limit\?: number;/.test(sDto),
);
check(
  '流水实现：复用帖子可见性过滤 + 热门/最新排序 + 游标 offset + hasMore/nextCursor',
  /async stream\(uid: string, id: string, query: SocietyStreamQueryDto\)/.test(sService) &&
    /postVisibilityFilter\(society\.communityId\)/.test(sService) &&
    /sort === 'hot'[\s\S]*?likeCount: 'desc'/.test(sService) &&
    /skip: offset,[\s\S]*?take: limit \+ 1/.test(sService) &&
    /nextCursor: hasMore \? String\(offset \+ limit\) : null/.test(sService),
);
check(
  '流水/帖子共用映射：匿名帖 authorId/nickname/avatar 置 null；未泄露真实 uid',
  /const anonymous = !!row\.post\.isAnonymous/.test(sService) &&
    /authorId: anonymous \? null : row\.post\.author\.id/.test(sService) &&
    /authorNickname: anonymous \? null : row\.post\.author\.nickname/.test(sService) &&
    /authorAvatarUrl: anonymous \? null : row\.post\.author\.avatarUrl/.test(sService),
);
check(
  '社团后台 ADMIN（登录写入）详情 canManage=true；停用社团仅平台/圈子管理员可见（71001）',
  /private async isSocietyAdmin\(uid: string, societyId: string\)/.test(sService) &&
    /const communityManage = scope\.platform \|\| scope\.managed\.has\(row\.communityId\)/.test(sService) &&
    /const canManage = communityManage \|\| \(await this\.isSocietyAdmin\(uid, row\.id\)\)/.test(sService) &&
    /if \(row\.status !== 'ACTIVE' && !communityManage\)/.test(sService),
);
check(
  '管理删评/删帖权限：平台管理员（isPlatformUser）或帖子所属 ACTIVE 社团 ADMIN 成员',
  /private async canManagePostContent\(uid: string, postId: string\)/.test(cService) &&
    /this\.publicationPolicy\.isPlatformUser\(uid\)/.test(cService) &&
    /society: \{ status: 'ACTIVE', members: \{ some: \{ userId: uid, role: 'ADMIN' \} \} \}/.test(cService),
);
check(
  'deleteComment：作者本人 OR canManagePostContent；越权 10003；软删沿用 deletedAt/pinned=false',
  /comment\.authorId !== uid && !\(await this\.canManagePostContent\(uid, comment\.postId\)\)/.test(cService) &&
    /只有评论作者可删除/.test(cService) &&
    /data: \{ deletedAt: new Date\(\), pinned: false, pinSource: null \}/.test(cService),
);
check(
  'deletePost：作者本人原校验；管理员删帖不扣回作者奖励；越权 10003',
  /const isAuthor = post\.authorId === uid;/.test(cService) &&
    /if \(!\(await this\.canManagePostContent\(uid, postId\)\)\)/.test(cService) &&
    /if \(isAuthor && this\.points\)/.test(cService),
);
check(
  '帖子详情 VO 返回 canManage（管理入口标记）+ PostVo 类型声明',
  /canManage: await this\.canManagePostContent\(uid, id\)/.test(cService) &&
    /canManage\?: boolean;/.test(cTypes),
);

console.log(`\nP24-05 后端静态断言：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
