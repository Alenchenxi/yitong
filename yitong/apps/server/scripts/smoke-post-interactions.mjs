/* eslint-disable no-console */
/**
 * P0-31 帖子互动扩展静态契约 smoke（feat/post-interactions：点赞墙 / 投票 / 分享深链 / Banner 体验）。
 *
 * 覆盖（纯静态断言，不起 server、不碰库）：
 *   - schema/迁移：PostVote（post_id 唯一、options 数组、expire_at 可空、expireAt 索引）与
 *     PostVoteRecord（post_id+user_id 唯一、option_index、post_id+option_index 索引）；
 *     Post.vote / User.voteRecords 关系；迁移 DDL 两表 + 唯一索引 + FK（migrate diff 生成）
 *   - 错误码：20006~20013 为本任务新增（表白墙 2xxxx 段内未与既有冲突）
 *   - DTO：PostVoteDto（options 2~6、每项 ≤20、expireAt 可空）/ CastVoteDto（optionIndex int 0~5）/
 *     CreatePostDto.vote 嵌套校验
 *   - 服务端写路径：createPost 投票（匿名拒 20008、选项归一 20006/20009、checkText 带 openid）；
 *     editPost 已有投票拒 20007（仅从未有过投票的帖可新增）；castVote（20010 无投票 / 20011 已截止 /
 *     20012 重复 / 20013 越界）；listLikers 游标分页 + 只选公开字段（无 phone/wechat）
 *   - 服务端读路径：postInclude 带 vote 存在性；toPostVo 透出 hasVote；getPost 附完整投票 VO +
 *     recentLikers（最近 8 个）；square/board 两处 toPostVo 复制模式同步 hasVote
 *   - 控制器：GET /posts/:id/likers + POST /posts/:id/vote（Throttle 30/min）路由声明
 *   - 前端 service：PostVoteVo/RecentLikerVo/PostLikersResult 类型 + listPostLikers/castVote +
 *     createPost/editPost 载荷 vote
 *   - 详情页：点赞墙（头像横排 + 总数 + 查看全部 + isMe 高亮）、点赞用户列表半屏弹层（分页）、
 *     投票卡（选项条/百分比/票数/我的选择/已截止）、notFound 状态页、弹层打开隐藏底部输入栏
 *     （原生 input 穿透规避）、分享标题带作者昵称 + 首图 imageUrl
 *   - 发帖页：投票开关 + 2~6 选项增删 + 截止时间 date/time picker、匿名互斥、
 *     编辑已有投票帖只显示提示、validateVoteForm/buildVotePayload、载荷携带 vote
 *   - 帖子卡：投票小标识（!anonymous && post.hasVote）
 *   - 广场 banner：跳外部小程序 showLoading + complete hideLoading + cancel 静默 + 800ms 节流
 *   - 管理端 ops 面板：Banner 表单 AppID/业务域名提示行
 *   - WXML 合规：新增模板块无方法调用/数组对象字面量（grep .indexOf(/.map(/ 等）
 *
 * 用法：node apps/server/scripts/smoke-post-interactions.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..'); // apps/server
const miniRoot = path.resolve(here, '../../user-miniprogram');

const [
  schemaPrisma,
  migrationSql,
  confessionTypes,
  createPostDto,
  confessionService,
  confessionController,
  squareService,
  boardService,
  confessionServiceFront,
  detailTs,
  detailWxml,
  detailWxss,
  createTs,
  createWxml,
  createWxss,
  cardWxml,
  cardWxss,
  squareTs,
  opsWxml,
  opsWxss,
] = await Promise.all([
  readFile(path.join(serverRoot, 'prisma/schema.prisma'), 'utf8'),
  readFile(path.join(serverRoot, 'prisma/migrations/20261221120000_post_vote/migration.sql'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/confession/types.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/confession/dto/create-post.dto.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/confession/confession.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/confession/confession.controller.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/square/square.service.ts'), 'utf8'),
  readFile(path.join(serverRoot, 'src/modules/board/board.service.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'services/confession.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-detail/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-create/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-create/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/post-create/index.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'components/post-card/post-card.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'components/post-card/post-card.wxss'), 'utf8'),
  readFile(path.join(miniRoot, 'pages/square/index.ts'), 'utf8'),
  readFile(path.join(miniRoot, 'components/admin-panels/ops/index.wxml'), 'utf8'),
  readFile(path.join(miniRoot, 'components/admin-panels/ops/index.wxss'), 'utf8'),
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

console.log('== 1. schema / 迁移 ==');
check('PostVote 模型：post_id 唯一', /postId\s+String\s+@unique\s+@map\("post_id"\)/.test(schemaPrisma));
check('PostVote：options String[]', /options\s+String\[\]/.test(schemaPrisma));
check('PostVote：expireAt 可空', /expireAt\s+DateTime\?/.test(schemaPrisma));
check('PostVote：expireAt 索引', /@@index\(\[expireAt\]\)/.test(schemaPrisma));
check('PostVote：@@map("post_votes")', /@@map\("post_votes"\)/.test(schemaPrisma));
check('PostVoteRecord：optionIndex Int', /optionIndex\s+Int\s+@map\("option_index"\)/.test(schemaPrisma));
check('PostVoteRecord：postId+userId 唯一', /@@unique\(\[postId, userId\]\)/.test(schemaPrisma));
check('PostVoteRecord：postId+optionIndex 索引', /@@index\(\[postId, optionIndex\]\)/.test(schemaPrisma));
check('PostVoteRecord：@@map("post_vote_records")', /@@map\("post_vote_records"\)/.test(schemaPrisma));
check('Post.vote 关系字段', /vote\s+PostVote\?/.test(schemaPrisma));
check('User.voteRecords 关系字段', /voteRecords\s+PostVoteRecord\[\]/.test(schemaPrisma));
check('迁移：CREATE TABLE post_votes', migrationSql.includes('CREATE TABLE "post_votes"'));
check('迁移：CREATE TABLE post_vote_records', migrationSql.includes('CREATE TABLE "post_vote_records"'));
check('迁移：post_votes post_id 唯一索引', migrationSql.includes('CREATE UNIQUE INDEX "post_votes_post_id_key"'));
check('迁移：post_vote_records post_id+user_id 唯一索引', migrationSql.includes('CREATE UNIQUE INDEX "post_vote_records_post_id_user_id_key"'));
check('迁移：post_vote_records post_id+option_index 索引', migrationSql.includes('CREATE INDEX "post_vote_records_post_id_option_index_idx"'));
check('迁移：无存量回填（无数据 DML；FK 的 ON UPDATE CASCADE 除外）', !/(?<!ON )UPDATE(?! CASCADE)|INSERT INTO/.test(migrationSql));

console.log('== 2. 错误码段（表白墙 2xxxx）==');
const codeUsage = (code) => {
  const re = new RegExp(`BizException\\(${code},`);
  const inConfession = re.test(confessionService);
  return inConfession;
};
for (const [code, label] of [
  ['20006', '投票选项归一（2~6 项/≤20 字/不重复）'],
  ['20007', '编辑已有投票拒'],
  ['20008', '匿名帖带投票拒'],
  ['20009', '截止时间无效'],
  ['20010', '帖子没有投票'],
  ['20011', '投票已截止'],
  ['20012', '重复投票'],
  ['20013', '选项越界'],
]) {
  check(`错误码 ${code}（${label}）在 confession.service 声明`, codeUsage(code));
}
// 20004/20006~20013 不被表白墙之外的模块占用（避免跨模块撞码）
for (const code of ['20006', '20007', '20008', '20009', '20010', '20011', '20012', '20013']) {
  check(`错误码 ${code} 未在 square/board 服务出现`, !new RegExp(`BizException\\(${code},`).test(squareService) && !new RegExp(`BizException\\(${code},`).test(boardService));
}

console.log('== 3. DTO 校验 ==');
check('PostVoteDto：options ArrayMinSize(2)', createPostDto.includes('@ArrayMinSize(2)'));
check('PostVoteDto：options ArrayMaxSize(6)', createPostDto.includes('@ArrayMaxSize(6)'));
check('PostVoteDto：每项 MaxLength(20)', /@MaxLength\(20, \{ each: true \}\)/.test(createPostDto));
check('PostVoteDto：expireAt 可空 IsDateString', /expireAt\?: string \| null;/.test(createPostDto));
check('CastVoteDto：optionIndex 单选 / optionIndexes 多选（0~5）', /@IsOptional\(\)[\s\S]*?@IsInt\(\)[\s\S]*?@Min\(0\)[\s\S]*?@Max\(5\)[\s\S]*?optionIndex\?: number;/.test(createPostDto) && /optionIndexes\?: number\[\];/.test(createPostDto));
check('CreatePostDto：vote 可空嵌套校验', /@Type\(\(\) => PostVoteDto\)[\s\S]*?vote\?: PostVoteDto \| null;/.test(createPostDto));

console.log('== 4. 服务端写路径 ==');
check('createPost：匿名帖带投票抛 20008', confessionService.includes("'匿名帖不支持发起投票'"));
check('createPost：投票选项走 checkText（openid 入参）', /for \(const opt of voteInput\.options\) \{[\s\S]*?checkText\(opt, openid\)/.test(confessionService));
check('createPost：事务内创建投票（含选项图/多选类型）', /optionImages: voteInput\.optionImages[\s\S]*?type: voteInput\.type[\s\S]*?expireAt: voteInput\.expireAt/.test(confessionService));
check('editPost：已有投票拒 20007', confessionService.includes("'帖子已带投票，不能修改投票'"));
check('editPost：给无投票帖新增走同链路校验', /voteCreate = this\.normalizeVoteInput\(dto\.vote\)/.test(confessionService));
check('castVote：无投票 20010', confessionService.includes("'该帖子没有投票'"));
check('castVote：已截止 20011', confessionService.includes("'投票已截止'"));
check('castVote：重复投票 P2002 → 20012', /P2002[\s\S]*?'已投过票，不能重复投票'/.test(confessionService));
check('castVote：选项越界 20013', confessionService.includes("'投票选项无效'"));
check('默认 7 天截止（VOTE_DEFAULT_TTL_MS）', /VOTE_DEFAULT_TTL_MS = 7 \* 24 \* 3600 \* 1000/.test(confessionService));
check('选项常量 2~6/20 字', /VOTE_MIN_OPTIONS = 2/.test(confessionService) && /VOTE_MAX_OPTIONS = 6/.test(confessionService) && /VOTE_OPTION_MAX_LEN = 20/.test(confessionService));

console.log('== 5. 服务端读路径 ==');
check('postInclude 带 vote 存在性', /vote: \{ select: \{ id: true \} \}/.test(confessionService));
check('toPostVo 透出 hasVote', /hasVote: !!post\.vote/.test(confessionService));
check('getPost 附完整投票 + recentLikers', /this\.buildVoteVo\(id, uid\)[\s\S]*?this\.buildRecentLikers\(id, uid\)[\s\S]*?vote: voteVo,\s*recentLikers/.test(confessionService));
check('recentLikers 最近 8 个（RECENT_LIKERS_SIZE = 8）', /RECENT_LIKERS_SIZE = 8/.test(confessionService));
check('listLikers 游标分页（take limit+1）', /take: clampedLimit \+ 1/.test(confessionService));
check('listLikers 只选公开字段（id/nickname/avatarUrl）', /user: \{ select: \{ id: true, nickname: true, avatarUrl: true \} \}/.test(confessionService));
check('listLikers 不返回 phone/wechat（剔除注释后扫描）', !/phone/.test((confessionService.split('listLikers')[1]?.split('castVote')[0] ?? '').split(String.fromCharCode(10)).filter((l) => !l.trim().startsWith('//')).join('')));
check('投票 VO：percent 服务端算好', /Math\.round\(\(count \* 100\) \/ totalCount\)/.test(confessionService));
check('投票 VO：myOptionIndex/myOptionIndexes / expired / status 派生', /myOptionIndex: myIndexes\[0\] \?\? null/.test(confessionService) && /myOptionIndexes: myIndexes/.test(confessionService) && /status: expired \? 'ended' : 'active'/.test(confessionService));
check('square.service toPostVo 同步 hasVote', /hasVote: !!post\.vote/.test(squareService));
check('board.service toPostVo 同步 hasVote', /hasVote: !!post\.vote/.test(boardService));
check('square.service 帖子查询 include vote', /vote: \{ select: \{ id: true \} \}/.test(squareService));
check('board.service 帖子查询 include vote', /vote: \{ select: \{ id: true \} \}/.test(boardService));

console.log('== 6. 控制器路由 ==');
check('GET /posts/:id/likers 声明', /@Get\('posts\/:id\/likers'\)/.test(confessionController));
check('POST /posts/:id/vote 声明', /@Post\('posts\/:id\/vote'\)/.test(confessionController));
check('投票路由 Throttle 30/min', /@Throttle\(\{ default: \{ ttl: 60_000, limit: 30 \} \}\)/.test(confessionController));
check('likers 路由在控制器内（动态段同段数不冲突）', confessionController.indexOf("posts/:id/likers") > 0);

console.log('== 7. 前端 service ==');
check('PostVoteVo / PostVoteOptionVo / RecentLikerVo 类型', confessionServiceFront.includes('export interface PostVoteVo') && confessionServiceFront.includes('export interface RecentLikerVo') && confessionServiceFront.includes('export interface PostVoteOptionVo'));
check('PostVo 加 hasVote/vote/recentLikers', /hasVote\?: boolean/.test(confessionServiceFront) && /vote\?: PostVoteVo \| null/.test(confessionServiceFront) && /recentLikers\?: RecentLikerVo\[\]/.test(confessionServiceFront));
check('listPostLikers 函数', confessionServiceFront.includes('export function listPostLikers('));
check('castVote 函数', confessionServiceFront.includes('export function castVote('));
check('createPost 载荷带 vote', /vote: payload\.vote/.test(confessionServiceFront));
check('CreatePostPayload.vote 类型', /vote\?: PostVotePayload \| null/.test(confessionServiceFront));

console.log('== 8. 详情页（点赞墙 / 投票卡 / 弹层 / notFound / 分享）==');
check('点赞墙头像网格 + 「等 N 位朵友为你点赞」（P6 LikeWall 对齐）', detailWxml.includes('like-wall-grid') && detailWxml.includes('等 {{post.likeCountText}} 位朵友为你点赞'));
check('点赞墙 isMe 高亮（我 徽标）', /lw-me-badge[\s\S]*?\{\{item\.isMe\}\}/.test(detailWxml));
check('点赞用户列表半屏弹层（likers-mask/likers-panel）', detailWxml.includes('likers-mask') && detailWxml.includes('likers-panel'));
check('弹层分页（查看更多 + hasMore）', detailWxml.includes('loadMoreLikers') && /likersHasMore/.test(detailWxml));
check('投票卡（vote-card + 未投 radio / 投后进度条+百分比+参与人数）', detailWxml.includes('vote-card') && detailWxml.includes('vote-option-bar') && detailWxml.includes('vote-option-radio') && /item\.result/.test(detailWxml) && /item\.percentText/.test(detailWxml) && /post\.vote\.totalText/.test(detailWxml));
check('投票卡：标题（vote.title 兜底「投票」）与我的选择标识（mine 类）', /post\.vote \? post\.vote\.title : '投票'/.test(detailWxml) && /item\.mine/.test(detailWxml) && detailTs.includes("title: (v.title ?? '').trim() || '投票'"));
check('投票卡：已截止态（statusText）', /post\.vote\.statusText/.test(detailWxml));
check('投票交互：onVoteOption + votable 才可点', detailTs.includes('async onVoteOption(') && /post\.vote\.votable/.test(detailWxml));
check('TS 投票视图预计算（barStyle/percent 无 WXML 表达式）', detailTs.includes('barStyle: `width:${o.percent}%`'));
check('notFound 状态页（已删除/下架）', detailWxml.includes('帖子不存在或已被删除') && detailTs.includes('notFound: true'));
check('notFound 分流 20003', /code === 20003/.test(detailTs));
check('弹层打开隐藏底部输入栏（全部弹层：点赞/赞赏/举报）', /\{\{(!singlePage && )?!likersVisible && !admireSheetVisible && !reportSheetVisible\}\}/.test(detailWxml));
check('分享标题带作者昵称', detailTs.includes('${p.authorNickname}：${p.content.slice(0, 20)}'));
check('分享 imageUrl 取首图/视频封面', /p\.images\[0\] \|\| p\.videoCover \|\| undefined/.test(detailTs));
check('分享 path 带 snsId+shareFrom=openid（P14，旧 id= 由 onLoad 兼容）', /path: buildPostSharePath\(this\.postId\)/.test(detailTs) && /const postId = options\?\.id \|\| options\?\.snsId \|\| ''/.test(detailTs));
check('点赞后刷新点赞墙头像', detailTs.includes('refreshRecentLikers'));
check('样式：点赞墙/投票卡/弹层/notFound 均有样式', ['.like-wall', '.vote-card', '.likers-panel', '.not-found'].every((c) => detailWxss.includes(c)));

console.log('== 9. 发帖页（投票创建区块）==');
check('图标栏投票入口（toggleVote + 保留「发起投票」字样）', createWxml.includes('icon-bar') && createWxml.includes('catchtap="toggleVote"') && createWxml.includes('发起投票') && !createWxml.includes('bindchange="toggleVote"'));
check('选项输入 wx:for + 增删（addVoteOption/removeVoteOption）', createWxml.includes('onVoteOptionInput') && createWxml.includes('addVoteOption') && createWxml.includes('removeVoteOption'));
check('选项数量上限 6（提示 + maxlength 20）', createWxml.includes('{{voteOptions.length}}/6') && createWxml.includes('maxlength="20"'));
check('P3 投票规则（有效期 1~30 天 / 可多选 / 选项图）', createWxml.includes('onVoteDaysInput') && createWxml.includes('投票有效期') && createWxml.includes('onVoteMultipleChange') && createWxml.includes('chooseVoteOptionImage'));
check('匿名帖互斥（开匿名自动关投票 + 校验文案）', createTs.includes('匿名帖不支持投票') && /toggleAnonymous\(\)[\s\S]*?voteEnabled: false/.test(createTs));
check('编辑已有投票帖：提示不可改 + 载荷不携带', createWxml.includes('该帖已带投票，编辑不能修改投票') && /if \(this\.data\.editId && this\.data\.editHasVote\) return null;/.test(createTs));
check('validateVoteForm（2~6 项/不重复/截止未来/匿名互斥）', createTs.includes('validateVoteForm(): string') && createTs.includes('投票选项不能重复'));
check('buildVotePayload → doSubmit 载荷 vote', /const vote = await this\.buildVotePayload\(\);/.test(createTs) && /vote, \/\/ P0-31\/P3/.test(createTs));
check('编辑模式标记 editHasVote（draft.hasVote）', /initial\.editHasVote = !!draft\.hasVote;/.test(createTs));
check('样式：vote-opt-input/vote-opt-add 存在', createWxss.includes('.vote-opt-input') && createWxss.includes('.vote-opt-add'));

console.log('== 10. 帖子卡投票标识 ==');
check('tag-vote 标识（!anonymous && post.hasVote）', /wx:if="\{\{!anonymous && post\.hasVote\}\}"/.test(cardWxml) && cardWxml.includes('tag-vote'));
check('tag-vote 样式存在', cardWxss.includes('.tag-vote'));

console.log('== 11. 广场 banner 跳转体验 ==');
check('showLoading 正在打开（mask）', squareTs.includes("wx.showLoading({ title: '正在打开…', mask: true })"));
check('complete 里 hideLoading', /complete: \(\) => wx\.hideLoading\(\)/.test(squareTs));
check('fail 区分用户取消（cancel 静默）', /msg\.indexOf\('cancel'\) === -1/.test(squareTs));
check('其他失败才 toast 小程序跳转失败', squareTs.includes("'小程序跳转失败'"));
check('800ms 节流防连点', /_bannerTapAt < 800/.test(squareTs) && /_bannerTapAt: 0/.test(squareTs));

console.log('== 12. 管理端 Banner 提示 ==');
check('ops 表单提示：AppID + 可选页面路径', opsWxml.includes('外部小程序类型需填目标小程序 AppID 与可选页面路径'));
check('ops 表单提示：H5 业务域名', opsWxml.includes('H5 类型需目标域名已配置为小程序业务域名'));
check('ops 提示样式存在', opsWxss.includes('.adm-banner-hint'));

console.log('== 13. WXML 合规（新增块无方法调用/对象字面量）==');
const voteWxmlBlock = detailWxml.slice(detailWxml.indexOf('vote-card'), detailWxml.indexOf('like-wall'));
check('投票卡 WXML 无方法调用', !/\.(indexOf|map|filter|slice|trim|join)\(/.test(voteWxmlBlock));
const likersBlock = detailWxml.slice(detailWxml.indexOf('likers-mask'));
check('点赞弹层 WXML 无方法调用', !/\.(indexOf|map|filter|slice|trim|join)\(/.test(likersBlock));
const createVoteBlock = createWxml.slice(createWxml.indexOf('发起投票'), createWxml.indexOf('<!-- 匿名 -->'));
check('发帖投票区块 WXML 无方法调用', !/\.(indexOf|map|filter|slice|trim|join)\(/.test(createVoteBlock));
check('详情页底栏弹层互斥（几何防穿透补充）', /\{\{(!singlePage && )?!likersVisible && !admireSheetVisible && !reportSheetVisible\}\}/.test(detailWxml));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail > 0) {
  process.exitCode = 1;
}
