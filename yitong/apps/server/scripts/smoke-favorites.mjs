/**
 * P31 全量 UI/UX 复核修复（后端静态契约 smoke，纯静态断言、不连库）：
 * - 我的收藏真实卡片：favorite.service 批量补齐 post/anon_post/job_post/board_follow 卡片，
 *   可见性过滤下推、匿名帖只回匿名昵称不回真实 uid/头像、keyword 筛选 + 分页、仅本人
 * - DTO/Controller：列表支持 board_follow + keyword；toggle 白名单保持 4 类
 * - 秋波通知隐私：QIU_BO_RECEIVED content 用 fromCode 暗号，不出现真实/匿名昵称
 * - 搜索收口：party 提示去攒局页（不再「即将上线」矛盾文案）
 * - 品牌残留：攒局头像兜底/主题名不再含「朵」
 * 用法：node apps/server/scripts/smoke-favorites.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

// ===== 1. 收藏后端 =====
const favService = read('apps/server/src/modules/favorite/favorite.service.ts');
const favDto = read('apps/server/src/modules/favorite/dto/toggle-favorite.dto.ts');
const favController = read('apps/server/src/modules/favorite/favorite.controller.ts');
const favSvcFront = read('apps/user-miniprogram/services/favorite.ts');

assert.match(favService, /export interface FavoriteCardVo/, 'favorite.service 定义 FavoriteCardVo 卡片返回类型');
for (const field of ['title', 'summary', 'coverUrl', 'authorName', 'authorAvatarUrl', 'targetRoute']) {
  assert.ok(favService.includes(`${field}:`), `FavoriteCardVo 含 ${field}` );
  assert.ok(favSvcFront.includes(`${field}:`), `前端 FavoriteVo 含 ${field}`);
}
assert.match(favService, /where\.targetType = \{ notIn: \['post_track'\] \}/, '默认列表排除 post_track、并入 board_follow');
assert.match(favService, /idsByType\.get\('board_follow'\)/, 'enrichCards 支持 board_follow');
assert.match(favService, /idsByType\.get\('anon_post'\)/, 'enrichCards 支持 anon_post');
assert.match(favService, /idsByType\.get\('job_post'\)/, 'enrichCards 支持 job_post');
assert.match(favService, /status: PostStatus\.APPROVED[\s\S]*?visibility: PostVisibility\.PUBLIC[\s\S]*?deletedAt: null/, '帖子卡片按可见公开帖过滤');
assert.match(favService, /anonymousPostVisibilityFilter\(''\)/, '树洞帖按匿名可见性过滤');
assert.match(favService, /status: JobPostStatus\.PUBLISHED[\s\S]*?deletedAt: null/, '岗位卡片仅已发布未删除');
assert.match(favService, /status: 'ENABLED'[\s\S]*?group: \{ is: \{ status: 'ENABLED' \} \}/, '版块卡片仅启用版块/分区');
assert.match(favService, /anonymousProfile\.findMany/, '匿名帖昵称取 AnonymousProfile 匿名昵称');
assert.match(favService, /authorAvatarUrl: null,[\s\S]*?targetAnonymous: true/, '匿名帖头像恒空、targetAnonymous=true');
assert.ok(!/user\.findUnique|author\.nickname[\s\S]{0,80}anon/i.test(favService), '匿名帖不得回查真实作者昵称');
assert.match(favService, /keyword[\s\S]*?toLowerCase[\s\S]*?filter/, 'keyword 在卡片标题/摘要/作者上筛选');
assert.match(favService, /userId: row\.userId/, '返回记录归属仅本人 userId');
assert.match(favDto, /FAVORITE_LIST_TARGET_TYPES = \[\.\.\.FAVORITE_TARGET_TYPES, 'board_follow'\]/, '列表类型白名单加入 board_follow');
assert.match(favDto, /keyword\?: string;/, 'ListFavoritesQueryDto 支持 keyword');
assert.match(favDto, /export const FAVORITE_TARGET_TYPES = \['post', 'anon_post', 'job_post', 'post_track'\] as const/, 'toggle 白名单保持 4 类不变');
assert.match(favController, /const keyword = typeof q\.keyword === 'string' \? q\.keyword\.trim\(\) : undefined;/, 'Controller 透传 trim 后的 keyword');
assert.match(favSvcFront, /keyword=\$\{encodeURIComponent\(keyword\.trim\(\)\)\}/, '前端 listFavorites 支持 keyword 参数');
assert.match(favSvcFront, /FavoriteListTargetType = FavoriteTargetType \| 'board_follow'/, '前端列表类型支持 board_follow');

// ===== 2. 秋波通知隐私 =====
const qiubo = read('apps/server/src/modules/drift-bottle/qiubo.service.ts');
const qiuboBlock = qiubo.match(/QIU_BO_RECEIVED[\s\S]*?actorAnonymous: true,/)?.[0] ?? '';
assert.ok(qiuboBlock.length > 0, 'qiubo.service 存在 QIU_BO_RECEIVED 通知块');
assert.ok(qiuboBlock.includes('你与秋波暗号 ${fromCode} 互送了秋波'), '匹配成功文案仅用 fromCode 暗号');
assert.ok(qiuboBlock.includes('有同学用秋波暗号 ${fromCode} 给你发来一条秋波'), '普通秋波文案仅用 fromCode 暗号');
assert.ok(!qiuboBlock.includes('${me.nickname}'), '通知 content 不出现 me.nickname 昵称');
assert.ok(qiuboBlock.includes('actorNickname: me.nickname') && qiuboBlock.includes('actorAnonymous: true'), 'actorNickname 为匿名身份昵称且 actorAnonymous=true');

// ===== 3. 搜索收口 & 品牌残留（后端） =====
const searchService = read('apps/server/src/modules/search/search.service.ts');
assert.ok(!searchService.includes('攒局功能即将上线'), '搜索 party 提示不再出现「即将上线」');
assert.match(searchService, /party: '攒局搜索请前往攒局页进行'/, '搜索 party 提示引导去攒局页');
const partyService = read('apps/server/src/modules/party/party.service.ts');
assert.ok(!/'朵'/i.test(partyService), 'party.service 头像兜底不再含旧品牌字「朵」');
const themeStore = read('apps/user-miniprogram/stores/theme.ts');
assert.ok(!themeStore.includes('朵朵粉'), '主题名不再含旧品牌「朵朵粉」');

console.log('smoke-favorites (static contract): ok');
