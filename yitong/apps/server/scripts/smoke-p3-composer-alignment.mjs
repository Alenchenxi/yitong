/**
 * P3 发帖器对齐（DuoRelease）静态契约 smoke：
 * - 版块/子版块必选（前端 + DTO + 服务端负向校验）、select-topic 独立页 + GET /board/topics
 * - 话题/版块介绍 + 热搜词条（hot-keyword-box，点击进搜索）
 * - 投票规则：选项图（optionImages + checkImage）、可多选（type / optionIndexes）、有效期 1~30 天
 * - 开放评论（Post.allowComment + 评论拦截 20015）、表情保留
 * - P24-01 草稿改本地 Storage（yitong_post_draft_v1：自动保存/恢复弹窗/放弃清除/发布成功清除），服务端 DRAFT+定时发布已下线（20003 拒绝）
 * 用法：node apps/server/scripts/smoke-p3-composer-alignment.mjs（纯静态断言，无需起 server）
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
let passed = 0;
let failed = 0;
function check(name, cond) {
  if (cond) {
    passed += 1;
    console.log(`  PASS ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}`);
  }
}

const schema = read('apps/server/prisma/schema.prisma');
const migrationSql = read('apps/server/prisma/migrations/20261224120000_post_composer_alignment/migration.sql');
const dto = read('apps/server/src/modules/confession/dto/create-post.dto.ts');
const service = read('apps/server/src/modules/confession/confession.service.ts');
const controller = read('apps/server/src/modules/confession/confession.controller.ts');
const types = read('apps/server/src/modules/confession/types.ts');
const boardService = read('apps/server/src/modules/board/board.service.ts');
const boardController = read('apps/server/src/modules/board/board.controller.ts');
const squareService = read('apps/server/src/modules/square/square.service.ts');
const svcConfession = read('apps/user-miniprogram/services/confession.ts');
const svcBoard = read('apps/user-miniprogram/services/board.ts');
const appJson = read('apps/user-miniprogram/app.json');
const appJsonConfig = JSON.parse(appJson);
const appRoutes = new Set([
  ...appJsonConfig.pages,
  ...(appJsonConfig.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);
const createTs = read('apps/user-miniprogram/pages/post-create/index.ts');
const createWxml = read('apps/user-miniprogram/pages/post-create/index.wxml');
const createWxss = read('apps/user-miniprogram/pages/post-create/index.wxss');
const selectTs = read('apps/user-miniprogram/pages/post-create/select-topic/index.ts');
const selectWxml = read('apps/user-miniprogram/pages/post-create/select-topic/index.wxml');
const selectWxss = read('apps/user-miniprogram/pages/post-create/select-topic/index.wxss');
const searchTs = read('apps/user-miniprogram/pages/confession-search/index.ts');
const detailTs = read('apps/user-miniprogram/pages/post-detail/index.ts');
const detailWxml = read('apps/user-miniprogram/pages/post-detail/index.wxml');
const detailWxss = read('apps/user-miniprogram/pages/post-detail/index.wxss');
const boardPageTs = read('apps/user-miniprogram/pages/board/board/index.ts');

console.log('== 1. Schema / 迁移 ==');
check('Post.allowComment Boolean 默认 true（allow_comment）', /allowComment\s+Boolean\s+@default\(true\)\s+@map\("allow_comment"\)/.test(schema));
check('PostVote.optionImages String[]（option_images）', /optionImages\s+String\[\]\s+@default\(\[\]\)\s+@map\("option_images"\)/.test(schema));
check('PostVote.type Int 默认 1', /type\s+Int\s+@default\(1\)/.test(schema));
check('PostVoteRecord 唯一键改为 postId+userId+optionIndex', /@@unique\(\[postId, userId, optionIndex\]\)/.test(schema));
check('迁移目录存在', fs.existsSync(path.join(root, 'apps/server/prisma/migrations/20261224120000_post_composer_alignment')));
check('迁移 SQL：posts.allow_comment 默认 true', /ALTER TABLE "posts" ADD COLUMN "allow_comment" BOOLEAN NOT NULL DEFAULT true;/.test(migrationSql));
check('迁移 SQL：post_votes option_images / type', migrationSql.includes('ADD COLUMN "option_images"') && migrationSql.includes('ADD COLUMN "type"'));
check('迁移 SQL：唯一索引切换', migrationSql.includes('DROP INDEX "post_vote_records_post_id_user_id_key"') && migrationSql.includes('CREATE UNIQUE INDEX "post_vote_records_post_id_user_id_option_index_key"'));

console.log('== 2. DTO / 控制器 ==');
check('CreatePostDto 版块必选（非 optional）', /export class CreatePostDto extends PostFieldsDto[\s\S]*?@IsString\(\)[\s\S]*?@MinLength\(1\)[\s\S]*?boardId!: string;/.test(dto));
check('EditPostDto boardId 可省略（undefined=保持）', /export class EditPostDto extends PostFieldsDto[\s\S]*?@IsOptional\(\)[\s\S]*?boardId\?: string \| null;/.test(dto));
check('CreatePostDto 开放评论 allowComment', /allowComment\?: boolean;/.test(dto));
check('PostVoteDto：type 1|2 可选', /@IsIn\(\[1, 2\]\)[\s\S]*?type\?: 1 \| 2;/.test(dto));
check('PostVoteDto：optionImages 可选 ≤6', /optionImages\?: string\[\];/.test(dto));
check('CastVoteDto：optionIndex / optionIndexes 均可选', /optionIndex\?: number;/.test(dto) && /optionIndexes\?: number\[\];/.test(dto));
check('editPost 使用 EditPostDto', controller.includes('@Body() dto: EditPostDto'));
check('castVote 传整个 dto', controller.includes('castVote(uid, id, dto)'));

console.log('== 3. 服务端写路径（版块必选 / 开放评论 / 投票） ==');
check('createPost 版块必选（dto.boardId 直接入库，无 null 兜底）', /const boardId = dto\.boardId;/.test(service) && !/const boardId = dto\.boardId \?\? null;/.test(service));
check('createPost 子版块必选负向：父版块有启用子版块抛 40021「请选择子版块」', /if \(!board\.parentId\) \{[\s\S]*?childCount[\s\S]*?'请选择子版块'/.test(service));
check('editPost 版块校验与创建同口径（assertBoardSelectable 复用，null 拒 40021「请选择版块」）', service.includes('private async assertBoardSelectable(') && /assertBoardSelectable\(boardId\)/.test(service) && /assertBoardSelectable\(dto\.boardId\)/.test(service) && /assertBoardSelectable\(null\)/.test(service) && /'请选择版块'/.test(service));
check('createPost 落库 allowComment（默认 true）', /allowComment: dto\.allowComment !== false/.test(service));
check('editPost 支持 allowComment 覆盖', /dto\.allowComment !== undefined \? \{ allowComment: dto\.allowComment \}/.test(service));
check('createComment 关闭评论拒绝 20015', /post\.allowComment === false[\s\S]*?20015[\s\S]*?该帖已关闭评论/.test(service));
check('投票选项图内容安全 checkImage', /for \(const img of voteInput\.optionImages\)[\s\S]*?checkImage\(img\)/.test(service));
check('投票类型归一（1 单选 / 2 多选）', /const type: 1 \| 2 = dto\.type === 2 \? 2 : 1;/.test(service));
check('optionImages 与 options 数量对齐校验', service.includes('投票选项图片与选项数量不匹配'));
check('投票有效期上限 30 天（VOTE_MAX_TTL_MS）', /VOTE_MAX_TTL_MS = 30 \* 24 \* 3600 \* 1000/.test(service) && service.includes('投票有效期最长为 30 天'));
check('选项文案/标题 checkText 保留（openid）', /checkText\(voteInput\.title, openid\)/.test(service) && /checkText\(opt, openid\)/.test(service));
check('匿名帖带投票仍拒 20008', service.includes('匿名帖不支持发起投票'));

console.log('== 4. 投票读路径 / 提交（多选） ==');
check('PostVo 增加 allowComment', /allowComment: boolean;/.test(types));
check('PostVoteOptionVo 增加 image', /image: string \| null;/.test(types));
check('PostVoteVo 增加 type/multiple/myOptionIndexes', /type: 1 \| 2;/.test(types) && /multiple: boolean;/.test(types) && /myOptionIndexes: number\[\];/.test(types));
check('buildVoteVo 参与人数按用户去重（DB groupBy）', /by: \['userId'\][\s\S]*?_count: \{ _all: true \}/.test(service) && /totalCount = voterGroups\.length/.test(service) && !/distinct: \['userId'\]/.test(service));
check('buildVoteVo 输出 optionImages/type/multiple/选区', /image: image \|\| null/.test(service) && /multiple: isMultiple/.test(service) && /myOptionIndexes: myIndexes/.test(service));
check('castVote 支持 optionIndexes 多选 + 去重排序', /rawIndexes[\s\S]*?new Set\(rawIndexes\)/.test(service));
check('castVote 单选传多个拒绝「该投票为单选」', service.includes("'该投票为单选'"));
check('castVote 一人一票前置检查 + createMany', /postVoteRecord\.count\(\{ where: \{ postId, userId: uid \} \}\)/.test(service) && /postVoteRecord\.createMany\(/.test(service));
check('castVote 重复仍抛 20012（P2002）', /P2002[\s\S]*?'已投过票，不能重复投票'/.test(service));
check('castVote 并发自愈：事务行锁 + createMany 后复查 count 超限 deleteMany 回滚抛 20012', /FOR UPDATE/.test(service) && /afterCount > indexes\.length/.test(service) && /postVoteRecord\.deleteMany\(\{ where: \{ postId, userId: uid \} \}\)/.test(service));
check('castVote 保留校园豆奖励钩子', /points\.awardVote\(uid, postId\)/.test(service));

console.log('== 5. 读路径 VO 三处同构 ==');
for (const [name, src] of [['confession', service], ['square', squareService], ['board', boardService]]) {
  check(`${name}.toPostVo 透出 allowComment`, /allowComment: post\.allowComment !== false/.test(src));
}

console.log('== 6. 版块模块（release topics） ==');
check('BoardService.listReleaseTopics 存在', boardService.includes('async listReleaseTopics(): Promise<BoardGroupBoardsVo[]>'));
check('GET /board/topics 路由声明在 :id 之前', boardController.includes("@Get('topics')") && boardController.indexOf("@Get('topics')") < boardController.indexOf("@Get(':id')"));
check('前端 listReleaseTopics 服务', svcBoard.includes("export function listReleaseTopics()") && svcBoard.includes("url: '/board/topics'"));
check('版块页发布入口带选中子版块', boardPageTs.includes('selectedChildId') && boardPageTs.includes('post-create/index?boardId='));

console.log('== 7. select-topic 页面 ==');
check('app.json 注册 pages/post-create/select-topic/index', appRoutes.has('pages/post-create/select-topic/index'));
check('select-topic 拉取 listReleaseTopics 并在 onTapTopic 回传', selectTs.includes('listReleaseTopics()') && selectTs.includes("emit?.('selectTopic', selection)"));
check('select-topic 父版块有子版块默认选第一个子版块', /const firstSub = subBoards\[0\];/.test(selectTs));
check('select-topic 根节点 theme-{{theme}}（P4 主题）', /class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"/.test(selectWxml));
check('select-topic 使用主题订阅', selectTs.includes('app.subscribeTheme'));
check('select-topic WXML 无方法调用/数组字面量', !/\.(indexOf|map|filter|slice|trim|join)\(/.test(selectWxml) && !/\|\|\s*\[\]/.test(selectWxml));
check('select-topic 样式存在', selectWxss.includes('.topic-grid') && selectWxss.includes('.group-head'));
check(
  'select-topic 版式：分组头 200rpx（20/24 内边距、标题 30rpx、底部 100rpx 淡色重复标题）/ 项 108rpx / 2 列 / 间距 2rpx / 版块名 24rpx',
  /\.group-head\s*\{[^}]*width:\s*200rpx/.test(selectWxss) &&
    /\.group-head\s*\{[^}]*padding:\s*20rpx 24rpx/.test(selectWxss) &&
    /\.group-title\s*\{[^}]*font-size:\s*30rpx/.test(selectWxss) &&
    /\.group-title-deco\s*\{[^}]*font-size:\s*100rpx/.test(selectWxss) &&
    /\.group-title-deco\s*\{[^}]*bottom:\s*-40rpx/.test(selectWxss) &&
    /\.topic-item\s*\{[^}]*height:\s*108rpx/.test(selectWxss) &&
    /\.topic-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2/.test(selectWxss) &&
    /\.topic-grid\s*\{[^}]*gap:\s*2rpx/.test(selectWxss) &&
    /\.topic-name\s*\{[^}]*font-size:\s*24rpx/.test(selectWxss),
);
check(
  'select-topic 项内仅版块名（去子版块数与简介）',
  !selectWxml.includes('个子版块') &&
    !selectWxml.includes('topic-intro') &&
    !selectWxml.includes('topic-sub') &&
    !selectWxss.includes('.topic-intro') &&
    !selectWxss.includes('.topic-sub'),
);
check(
  'select-topic 点选延迟约 500ms 返回（防连点 + onUnload 清定时器）',
  /setTimeout\(\(\) => \{[\s\S]*?wx\.navigateBack\(\);[\s\S]*?\}, 500\);/.test(selectTs) &&
    selectTs.includes('this._selecting') &&
    /onUnload\(\)[\s\S]*?clearTimeout\(this\.navTimer\)/.test(selectTs),
);
check(
  'select-topic 保留空态/加载/失败重试三态',
  selectWxml.includes('yt-empty') && selectWxml.includes('load-tip') && selectWxml.includes('retry-btn') && selectTs.includes('retryLoad'),
);

console.log('== 8. 发帖页（版块必选 / 热搜 / 投票 / 开放评论 / 表情 / 本地草稿） ==');
check('版块选择跳 select-topic 页 + eventChannel', createTs.includes('/pages/post-create/select-topic/index') && createTs.includes('events: {') && createTs.includes('selectTopic'));
check('发帖页使用 listReleaseTopics 拉版块树', createTs.includes('listReleaseTopics()'));
check('发帖页子版块 chips + 切换', createTs.includes('onTapSubBoard') && createWxml.includes('sub-topic-wrap') && createWxml.includes('onTapSubBoard'));
check('版块必选负向文案（请选择版块 / 请选择子版块）', createTs.includes("'请选择版块'") && createTs.includes("'请选择子版块'"));
check('编辑模式不读版块记忆：保持未选并进页 toast「请选择版块」', createTs.includes('const memory = isEdit ? null :') && /if \(isEdit && !nextBoardId\)[\s\S]*?'请选择版块'/.test(createTs));
check('提交按钮版块未选时禁用', createWxml.includes('!selectedCircleId || !selectedBoardId'));
check('热搜词条：拉取 /search/hot + 渲染 + 点击进搜索（P31 收口 content-search）', createTs.includes('hotKeywords()') && createWxml.includes('hot-keyword-box') && createTs.includes('/pages/content-search/index?keyword='));
check('搜索页支持 ?keyword= 预填并自动搜索', searchTs.includes('options?.keyword') && searchTs.includes('this.data.q && !this.data.hasSearched'));
check('投票：可多选开关 + type 载荷', createTs.includes('onVoteMultipleChange') && createWxml.includes('onVoteMultipleChange') && createTs.includes('type: this.data.voteMultiple ? 2 : 1'));
check('投票：选项图选择/删除/预览 + 上传（optionImages）', ['chooseVoteOptionImage', 'removeVoteOptionImage', 'previewVoteOptionImage'].every((f) => createTs.includes(f)) && createTs.includes('optionImages') && createWxml.includes('chooseVoteOptionImage'));
check('投票：有效期 1~30 天输入 + 校验 + expireAt 换算', createTs.includes('VOTE_MIN_DAYS = 1') && createTs.includes('VOTE_MAX_DAYS = 30') && createTs.includes('onVoteDaysInput') && createTs.includes('new Date(Date.now() + days * DAY_MS).toISOString()'));
check('投票：前 2 项不可删（index >= 2）', createWxml.includes('wx:if="{{index >= 2}}"') && /if \(idx < 2\) return;/.test(createTs));
check('投票：匿名互斥保留', createTs.includes('匿名帖不支持投票') && /toggleAnonymous\(\)[\s\S]*?voteEnabled: false/.test(createTs));
check('开放评论开关：前端 state/switch/载荷', createTs.includes('allowComment: true') && createWxml.includes('onAllowCommentChange') && createTs.includes('allowComment: this.data.allowComment'));
check('表情面板能力保留', createTs.includes('EMOJIS') && createTs.includes('toggleEmoji') && createWxml.includes('emoji-panel'));
check(
  '本地草稿：Storage 键 yitong_post_draft_v1 + 自动保存/恢复弹窗/放弃清除/发布成功清除',
  createTs.includes("LOCAL_DRAFT_KEY = 'yitong_post_draft_v1'") &&
    createTs.includes('wx.setStorageSync(LOCAL_DRAFT_KEY') &&
    createTs.includes('scheduleDraftSave') &&
    createTs.includes('promptRestoreLocalDraft') &&
    createTs.includes('discardLocalDraft') &&
    createTs.includes('clearLocalDraft'),
);
check(
  '服务端草稿+定时发布入口已移除（前端无 DRAFT/定时 UI，服务端 20003 拒绝）',
  !createTs.includes("visibility === 'DRAFT'") &&
    !createWxml.includes('data-visibility="DRAFT"') &&
    !createWxml.includes('schedule-toggle') &&
    !createTs.includes('publishAt') &&
    service.includes('服务端草稿已下线') &&
    service.includes('定时发布功能已下线'),
);
check(
  '后端定时发布 cron 已移除（publishScheduledPosts 不再注册/调度）',
  !read('apps/server/src/modules/confession/confession.scheduler.ts').includes('publishScheduledPosts') &&
    !service.includes('publishScheduledPosts'),
);
check(
  '历史服务端 DRAFT 兼容读取：GET /posts/mine/drafts 保留 + 编辑历史草稿映射公开迁移',
  controller.includes("@Get('posts/mine/drafts')") &&
    createTs.includes("draft.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC'"),
);
check('前端 service：投票类型/选项图/多选 VO/多选提交', svcConfession.includes('optionImages?: string[];') && svcConfession.includes('type?: 1 | 2;') && svcConfession.includes('myOptionIndexes?: number[];') && svcConfession.includes('Array.isArray(optionIndex)'));
check('前端 service：createPost/editPost 带 allowComment', /allowComment: payload\.allowComment/.test(svcConfession));
check('发帖页样式：热搜/子版块/选项图/多选/有效期', ['.hot-keyword-box', '.sub-topic-item', '.vote-opt-img-add', '.vote-more-row', '.vote-days-input'].every((c) => createWxss.includes(c)));
check('发帖页 WXML 无方法调用/数组字面量', !/\.(indexOf|map|filter|slice|trim|join)\(/.test(createWxml) && !/\|\|\s*\[\]/.test(createWxml));
check(
  '发帖页全宽扁平分块 + 主题变量（--yt-bg / --yt-card，无硬编码色）',
  /\.page\s*\{[^}]*background:\s*var\(--yt-bg\)/.test(createWxss) &&
    /\.module\s*\{[^}]*background:\s*var\(--yt-card\)/.test(createWxss) &&
    /\.topic-block\s*\{[^}]*background:\s*var\(--yt-card\)/.test(createWxss) &&
    /\.compose-card\s*\{[^}]*background:\s*var\(--yt-card\)/.test(createWxss) &&
    /\.media-grid\s*\{[^}]*background:\s*var\(--yt-card\)/.test(createWxss) &&
    !/#[0-9a-fA-F]{3,6}\b/.test(createWxss),
);
check(
  '版块块：图标占位 + 版块名 30rpx 加粗 + 右箭头 + 子版块 chips + intro tip（不渲染 warning）',
  createWxml.includes('topic-block') &&
    createWxml.includes('topic-icon') &&
    createWxml.includes('class="icon-arrow"') &&
    /\.topic-name\s*\{[^}]*font-size:\s*30rpx/.test(createWxss) &&
    /\.topic-name\s*\{[^}]*font-weight:\s*700/.test(createWxss) &&
    createWxml.includes('sub-topic-wrap') &&
    createWxml.includes('topic-intro-tip') &&
    createWxml.includes('{{selectedTopicIntro}}') &&
    !/class="[^"]*warning/.test(createWxml) &&
    !createWxml.includes('item-text-rule'),
);
check(
  '图标栏仅投票/表情两入口（表情不再叠输入框内；匿名点投票由 toggleVote 拦截）',
  createWxml.includes('icon-bar') &&
    createWxml.includes('icon-vote') &&
    createWxml.includes('icon-emoji') &&
    (createWxml.match(/class="icon-bar-item/g) || []).length === 2 &&
    createWxml.includes('catchtap="toggleVote"') &&
    createWxml.includes('catchtap="toggleEmoji"') &&
    !createWxml.includes('emoji-toggle') &&
    createTs.includes('匿名帖不支持投票'),
);
check(
  '媒体区：190rpx 虚线框 + 显式红叉常显（无长按/无 showDelete）+ 添加照片/添加视频',
  createWxml.includes('media-del') &&
    createWxml.includes('catchtap="removeImage"') &&
    createWxml.includes('catchtap="removeVideo"') &&
    !createWxml.includes('bindlongpress') &&
    !createWxml.includes('showDelete') &&
    createWxml.includes('添加照片') &&
    createWxml.includes('添加视频') &&
    /\.media-add\s*\{[^}]*width:\s*190rpx/.test(createWxss) &&
    /\.media-add\s*\{[^}]*height:\s*190rpx/.test(createWxss) &&
    /\.media-item\s*\{[^}]*width:\s*190rpx/.test(createWxss) &&
    !createTs.includes('toggleDelete'),
);
check(
  '投票独立模块：标题「投票」+ 左侧删除图标（前 2 项不显示）+ 选项图 90rpx + 问号图标原生弹窗说明',
  createWxml.includes('<view class="module-title">投票</view>') &&
    createWxml.includes('class="vote-opt-del"') &&
    createWxml.indexOf('class="vote-opt-del"') < createWxml.indexOf('onVoteOptionInput') &&
    /\.vote-opt-img-wrap\s*\{[^}]*width:\s*90rpx/.test(createWxss) &&
    /\.vote-opt-img-wrap\s*\{[^}]*height:\s*90rpx/.test(createWxss) &&
    /\.vote-opt-img-add\s*\{[^}]*width:\s*90rpx/.test(createWxss) &&
    /\.vote-opt-img-add\s*\{[^}]*height:\s*90rpx/.test(createWxss) &&
    createWxml.includes('showVoteDaysTip') &&
    /showVoteDaysTip\(\)[\s\S]*?wx\.showModal\(\{[\s\S]*?VOTE_MIN_DAYS[\s\S]*?VOTE_MAX_DAYS/.test(createTs),
);
check(
  '版块介绍弹窗：每顶级版块首次一次 / 仅确定 / 5 秒自动关 / intro 为空跳过直接自查',
  createWxml.includes('topicIntroVisible') &&
    createWxml.includes('topicIntroTitle') &&
    createWxml.includes('topicIntroLines') &&
    createWxml.includes('>确定<') &&
    !createWxml.includes('topic-popup-cancel') &&
    createTs.includes('TOPIC_INTRO_AUTO_CLOSE_MS = 5000') &&
    createTs.includes('`${topicName} · 版块介绍`') &&
    createTs.includes('closeTopicIntro') &&
    createTs.includes('this.clearTopicIntroTimer()'),
);

console.log('== 9. 详情页（多选投票 / 选项图 / 关注开放评论） ==');
check('详情：多选预选 + 确认投票', detailTs.includes('onVoteConfirm') && detailWxml.includes('vote-confirm') && detailWxml.includes('onVoteConfirm'));
check('详情：选项图渲染', detailWxml.includes('vote-option-img') && detailTs.includes('image: o.image ?? null'));
check('详情：myOptionIndexes 兼容单选/多选', detailTs.includes('myOptionIndexes') && detailTs.includes('mineIndexes.includes(o.index)'));
check('详情：关闭评论隐藏输入栏 + 发送拦截', detailWxml.includes('作者已关闭评论') && detailTs.includes('作者已关闭评论'));
check('详情：投票卡 WXML 无方法调用', !/\.(indexOf|map|filter|slice|trim|join)\(/.test(detailWxml.slice(detailWxml.indexOf('vote-card'), detailWxml.indexOf('like-wall'))));
check('详情：评论底栏几何隔离骨架（page-body scroll-view + 底栏非 fixed + scroll-top 锚点）', detailWxml.includes('class="page-body"') && detailWxml.includes('scroll-top="{{bodyScrollTop}}"') && detailWxml.includes('bindscroll="onBodyScroll"') && /\.page-body\s*\{[\s\S]*?flex: 1/.test(detailWxss) && !/\.bar\s*\{[^}]*position:\s*fixed/.test(detailWxss) && detailTs.includes('scrollToAnchor(') && !/wx\.pageScrollTo\s*\(/.test(detailTs));

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);