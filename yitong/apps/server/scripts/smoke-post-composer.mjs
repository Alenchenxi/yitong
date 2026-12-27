import fs from 'node:fs';
import path from 'node:path';

/**
 * P0-30 发帖器升级 静态契约 smoke（duoduo createPost 形态）：
 * - 后端：CreatePostDto.boardId/peizhenInfo、版块校验（存在/启用/分区启用）、陪诊字段存储与 VO 透出
 * - 前端：发帖页版块选择器（分区→版块→子版块）、发帖自查关键词表、陪诊结构化表单、
 *         草稿/编辑回填 boardId+陪诊字段、帖子卡版块名标签与陪诊信息小卡、版块页发布入口
 * 用法：node apps/server/scripts/smoke-post-composer.mjs（纯静态文件断言，无需起 server）
 */

const root = path.resolve(import.meta.dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
let passed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
  console.log(`  PASS ${message}`);
}

// ===== 读取契约文件 =====
const schema = read('apps/server/prisma/schema.prisma');
const migrationSql = read('apps/server/prisma/migrations/20261218100000_post_peizhen_info/migration.sql');
const peizhen = read('apps/server/src/modules/confession/peizhen.ts');
const dto = read('apps/server/src/modules/confession/dto/create-post.dto.ts');
const confessionTypes = read('apps/server/src/modules/confession/types.ts');
const confessionService = read('apps/server/src/modules/confession/confession.service.ts');
const squareService = read('apps/server/src/modules/square/square.service.ts');
const boardService = read('apps/server/src/modules/board/board.service.ts');
const svcConfession = read('apps/user-miniprogram/services/confession.ts');
const createTs = read('apps/user-miniprogram/pages/post-create/index.ts');
const createWxml = read('apps/user-miniprogram/pages/post-create/index.wxml');
const createWxss = read('apps/user-miniprogram/pages/post-create/index.wxss');
const postCardTs = read('apps/user-miniprogram/components/post-card/post-card.ts');
const postCardWxml = read('apps/user-miniprogram/components/post-card/post-card.wxml');
const detailTs = read('apps/user-miniprogram/pages/post-detail/index.ts');
const detailWxml = read('apps/user-miniprogram/pages/post-detail/index.wxml');
const boardPageTs = read('apps/user-miniprogram/pages/board/board/index.ts');
const boardPageWxml = read('apps/user-miniprogram/pages/board/board/index.wxml');
const selectTopicTs = read('apps/user-miniprogram/pages/post-create/select-topic/index.ts');

// ===== 1. 数据模型与迁移 =====
assert(schema.includes('peizhenInfo') && schema.includes('@map("peizhen_info")'), 'Post 模型加 peizhenInfo Json 字段（peizhen_info 列）');
assert(/ALTER TABLE "posts" ADD COLUMN\s+"peizhen_info" JSONB/.test(migrationSql), '迁移 SQL：posts 加 peizhen_info JSONB 可空列');
assert(fs.existsSync(path.join(root, 'apps/server/prisma/migrations/20261218100000_post_peizhen_info')), '迁移目录 20261218100000_post_peizhen_info 存在');
assert(schema.includes('boardId             String?                @map("board_id")'), 'Post.boardId 字段保持不变（P0-28 已建，本次未动）');

// ===== 2. 陪诊常量与映射器 =====
assert(peizhen.includes("export const PEIZHEN_BOARD_ID = 'bd_qz_peizhen'"), '陪诊版块固定 id bd_qz_peizhen（与 seed-boards 对齐）');
assert(
  peizhen.includes("export const PEIZHEN_SERVICES = ['挂号', '取药', '陪同问诊', '取报告', '接送'] as const"),
  '陪诊服务可选项固定 5 项：挂号/取药/陪同问诊/取报告/接送',
);
assert(peizhen.includes('export function toPeizhenInfoVo'), '库内 Json → VO 安全映射器存在（脏数据不炸读路径）');
assert(peizhen.includes('export function isValidVisitDate'), '就诊日期真实日历校验函数存在');
assert(peizhen.includes('export function isValidVisitTime'), '就诊时间时分范围校验函数存在');

// ===== 3. DTO 契约 =====
assert(
  /export class CreatePostDto extends PostFieldsDto[\s\S]*?boardId!: string;/.test(dto) &&
    /export class EditPostDto extends PostFieldsDto[\s\S]*?boardId\?: string \| null;/.test(dto),
  'P3 CreatePostDto 版块必选 / EditPostDto boardId 可省略',
);
assert(dto.includes('export class PeizhenInfoDto'), 'CreatePostDto 内嵌陪诊结构化 DTO');
assert(dto.includes('hospital?: string | null') && dto.includes('@MaxLength(50)'), '就诊医院 ≤50 校验');
assert(dto.includes('department?: string | null') && dto.includes('@MaxLength(30)'), '科室 ≤30 校验');
assert(dto.includes('reward?: string | null'), '报酬字段存在（纯文本，无支付）');
assert(dto.includes("Matches(/^\\d{4}-\\d{2}-\\d{2}$/"), '就诊日期 YYYY-MM-DD 格式校验');
assert(dto.includes("Matches(/^\\d{2}:\\d{2}$/"), '就诊时间 HH:MM 格式校验');
assert(dto.includes('@IsIn(PEIZHEN_SERVICES'), '需要的服务枚举白名单校验（固定 5 项）');
assert(dto.includes('@ValidateNested()'), 'peizhenInfo 嵌套校验生效');

// ===== 4. 服务端写路径（confession.service） =====
assert(
  confessionService.includes('where: { id: boardId, status: BoardStatus.ENABLED, group: { status: BoardStatus.ENABLED } }'),
  'createPost 版块校验：存在 + 启用 + 所属分区启用',
);
assert(confessionService.includes("40021, '版块不存在或已停用'"), '版块校验失败抛 40021（board 模块错误码段）');
assert(
  confessionService.includes('resolveCreatePeizhenInfo(boardId, dto.peizhenInfo)') &&
    confessionService.includes("'陪诊信息仅陪诊版块支持'"),
  '陪诊信息仅陪诊版块允许携带（非陪诊版块携带抛 20003）',
);
assert(confessionService.includes('boardId, // P0-30 版块归属（必选）'), 'createPost 落库 Post.boardId（P3 必选）');
assert(confessionService.includes('peizhenInfo as unknown as Prisma.InputJsonValue'), 'createPost 落库陪诊 Json 字段');
assert(confessionService.includes('boardIdForUpdate'), 'editPost 支持版块编辑（undefined=保持/null 拒绝 40021/传值=切换）');
assert(confessionService.includes('Prisma.JsonNull'), 'editPost 切走陪诊版块时清空陪诊信息（JsonNull）');
assert(confessionService.includes('normalizePeizhenInfo'), '陪诊信息归一化（trim/空串置 null/去重/全空落 null）');
assert(
  confessionService.includes('isValidVisitDate(visitDate)') && confessionService.includes('isValidVisitTime(visitTime)'),
  '服务端真实日历/时分校验（DTO 正则之外的第二道）',
);
assert(
  confessionService.includes("board: { select: { id: true, name: true, groupId: true } }"),
  '帖子查询 include 版块名（帖子卡标签数据源；P22 W2 追加 groupId 判闲置分区）',
);

// ===== 5. 服务端读路径（VO 透出：confession/square/board 三处同构） =====
assert(confessionTypes.includes('boardId: string | null') && confessionTypes.includes('peizhenInfo: PeizhenInfoVo | null'), 'PostVo 类型加 boardId/peizhenInfo');
for (const [name, src] of [['confession', confessionService], ['square', squareService], ['board', boardService]]) {
  assert(src.includes('boardName: post.board?.name ?? null'), `${name}.toPostVo 透出版块名（版块删除 SetNull 后为 null）`);
  assert(src.includes('toPeizhenInfoVo(post.peizhenInfo)'), `${name}.toPostVo 透出陪诊信息小卡`);
}
assert(
  squareService.includes("board: { select: { id: true, name: true, groupId: true } }") &&
    boardService.includes("board: { select: { id: true, name: true, groupId: true } }"),
  'square/board 读路径 include 版块关联（square/board 均追加 groupId：P22 W2）',
);
// 版块计数/时间线/版块页帖流自动覆盖新帖（P0-28/29 已按 boardId 过滤，本次只验证契约仍在）
assert(boardService.includes('boardId: { in: boardIds }'), '版块计数仍按 Post.boardId 过滤（新帖自动计入）');
assert(boardService.includes('where: { id, status: BoardStatus.ENABLED }'), '版块页帖流仍按版块 id + 启用过滤（新帖自动进流）');
assert(
  squareService.includes('board: { groupId, status: BoardStatus.ENABLED }'),
  '广场分区时间线仍按分区下启用版块过滤（新帖自动进时间线）',
);

// ===== 6. 前端服务层契约 =====
assert(svcConfession.includes('boardId?: string | null') && svcConfession.includes('peizhenInfo?: PeizhenInfo | null'), 'CreatePostPayload 加 boardId/peizhenInfo');
assert(svcConfession.includes('boardId: payload.boardId') && svcConfession.includes('peizhenInfo: payload.peizhenInfo'), 'createPost 请求体携带 boardId/peizhenInfo');
assert(
  svcConfession.includes('boardId: payload.boardId') && svcConfession.includes('peizhenInfo: payload.peizhenInfo'),
  'editPost 请求体携带 boardId/peizhenInfo（null 拒绝 40021）',
);
assert(svcConfession.includes('export interface PeizhenInfo'), '前端 PeizhenInfo 类型存在');
assert(svcConfession.includes('boardName: string | null'), '前端 PostVo 加 boardName');

// ===== 7. 发帖页：版块/话题选择（P3 duoduo selectTopic / 版块必选） =====
assert(createTs.includes('listReleaseTopics'), '进入发帖页拉分区+版块（GET /board/topics，服务端下发，不写死）');
assert(createTs.includes("const XIANZHI_GROUP_ID = 'bg_xianzhi'"), '闲置交易分区固定 id 常量');
assert(createTs.includes("const PEIZHEN_BOARD_ID = 'bd_qz_peizhen'"), '陪诊版块固定 id 常量');
assert(createTs.includes('BOARD_MEMORY_KEY'), '上次所选版块 Storage 记忆 key 存在');
assert(createTs.includes('options.boardId'), '支持从版块页带 boardId 进入（预选版块）');
assert(
  createTs.includes('openTopicPicker') && createTs.includes('/pages/post-create/select-topic/index'),
  'P3 版块选择走独立 select-topic 页（duoduo pages/release/selectTopic）',
);
assert(selectTopicTs.includes('listReleaseTopics') && selectTopicTs.includes("emit?.('selectTopic'"), 'select-topic 页拉取版块并 eventChannel 回传选择');
assert(createTs.includes('subBoards') && createTs.includes('onTapSubBoard'), '父版块有子版块时展示子版块 chips');
assert(createTs.includes("'请选择版块'") && createTs.includes("'请选择子版块'"), '版块/子版块必选校验文案（duoduo checkPost 同口径）');
assert(createWxml.includes('bindtap="openTopicPicker"'), '发帖页版块选择入口存在');
assert(createTs.includes('hotKeywords') && createWxml.includes('hot-keyword-box'), 'P3 热搜词条（DuoRelease hot-keyword-box）');
assert(createTs.includes('clearBoard'), '保留清空版块选择能力（自查取消回广场）');
assert(createTs.includes('findBoard'), '选择优先级：入口带入 > 编辑草稿 > 上次记忆 > 未选');

// ===== 8. 发帖页：发帖自查（一致性批2阶段5 改为原版选版块触发） =====
assert(
  !createTs.includes('const TRADE_KEYWORDS') && !createTs.includes('切换分区'),
  '旧提交时关键词扫弹窗逻辑已移除',
);
assert(
  createTs.includes('maybeShowSelfCheck(boardId, sel.groupId') &&
    createTs.includes('this.maybeShowSelfCheck(boardId, sel.groupId, sel.topicId, sel.topicName, sel.topicIntro)'),
  '自查在选中顶级版块回调时触发（传 topicId/topicName/topicIntro）',
);
assert(createTs.includes('闲置类发帖的自查要求') && createTs.includes('求助类发帖的自查要求'), '自查标题按分区（闲置类/求助类）');
assert(
  createTs.includes('我同意并继续') && createTs.includes('放弃发帖') && createTs.includes('都做了,继续发帖') && createTs.includes('前往搜索'),
  '自查按钮文案对齐原版',
);
assert(
  createTs.includes("const SELF_CHECK_SEEN_KEY = 'yitong_board_selfcheck_seen'") && createTs.includes('seen[topId]'),
  'Storage 按顶级版块 id 记录版块介绍已读（seen[topId]）',
);
assert(
  createTs.includes('showTopicIntro(') &&
    createTs.includes('`${topicName} · 版块介绍`') &&
    createTs.includes('topicIntroLines') &&
    createTs.includes('TOPIC_INTRO_AUTO_CLOSE_MS = 5000') &&
    /topicIntroTimer = setTimeout\([\s\S]*?TOPIC_INTRO_AUTO_CLOSE_MS/.test(createTs),
  '首次选中顶级版块弹「版块名 · 版块介绍」（仅确定，5 秒自动关）',
);
assert(
  /if \(intro\) \{[\s\S]*?this\.showTopicIntro\([^)]*\);[\s\S]*?return;/.test(createTs) &&
    createTs.includes('intro 为空：跳过版块介绍'),
  'intro 为空跳过介绍直接走分区自查',
);
assert(
  /if \(!seen\[topId\]\) \{/.test(createTs) &&
    /const isSale = groupId === XIANZHI_GROUP_ID;[\s\S]*?const isHelp = groupId === QIUZHU_GROUP_ID;[\s\S]*?if \(!isSale && !isHelp\) return;/.test(createTs),
  '已读后每次选中按分区弹闲置/求助类自查（不再每版块只弹一次）',
);
{
  const subStart = createTs.indexOf('onTapSubBoard(e:');
  const subEnd = createTs.indexOf('maybeShowSelfCheck(boardId: string');
  const subBody = subStart >= 0 && subEnd > subStart ? createTs.slice(subStart, subEnd) : '';
  assert(subBody.includes('this.setData(patch as PageData)') && !subBody.includes('maybeShowSelfCheck'), '同分区子版块切换不重复弹介绍/自查');
}

// ===== 9. 发帖页：陪诊结构化表单 =====
assert(
  createTs.includes("const PEIZHEN_SERVICE_OPTIONS = ['挂号', '取药', '陪同问诊', '取报告', '接送']"),
  '陪诊服务多选项前端常量（与服务端对齐）',
);
assert(createTs.includes('peizhenServices') && createTs.includes('togglePeizhenService'), '多选服务 chips 数据驱动选中态（WXML 无表达式）');
assert(createWxml.includes('就诊医院') && createWxml.includes('就诊日期') && createWxml.includes('就诊时间'), '陪诊表单含医院/日期/时间字段');
assert(createWxml.includes('科室') && createWxml.includes('需要的服务') && createWxml.includes('报酬'), '陪诊表单含科室/服务/报酬字段');
assert(createWxml.includes('mode="date"') && createWxml.includes('mode="time"'), '日期/时间用原生 picker（格式天然合规）');
assert(createWxml.includes('maxlength="50"') && createWxml.includes('maxlength="30"'), '医院 50 / 科室与报酬 30 字数限制（与服务端 DTO 对齐）');
assert(createTs.includes('DATE_RE') && createTs.includes('TIME_RE'), '提交前日期/时间格式兜底校验');
assert(createTs.includes('buildPeizhenPayload'), '陪诊表单归一化为提交载荷（全空=不携带）');
assert(createWxml.includes('平台不介入接单与付款'), '陪诊表单带安全提示（纯信息发布）');

// ===== 10. 匿名/草稿/编辑共存 =====
assert(createTs.includes('draft.boardId') && createTs.includes('draft.peizhenInfo'), '编辑草稿回填版块与陪诊字段（草稿箱兼容）');
assert(createTs.includes('switch checked="{{isAnonymous}}"') === false, '匿名开关仍由 switch 组件驱动（TS toggleAnonymous 保留）');
assert(createTs.includes('toggleAnonymous') && createTs.includes('isAnonymous'), '匿名开关能力保留');
assert(
  createTs.includes("LOCAL_DRAFT_KEY = 'yitong_post_draft_v1'") &&
    createTs.includes('promptRestoreLocalDraft') &&
    createTs.includes('clearLocalDraft'),
  'P24-01 本地草稿能力（自动保存/恢复弹窗/清除）保留',
);
assert(createTs.includes('editId') && createTs.includes('editPost('), '编辑模式能力保留且携带版块/陪诊载荷');
assert(!createTs.includes("visibility === 'DRAFT'") && !createTs.includes('publishAt'), 'P24-01 服务端草稿与定时发布入口已移除');
assert(createTs.includes('toggleEmoji') && createTs.includes('EMOJIS'), '表情面板能力保留');

// ===== 11. 提交载荷 =====
assert(
  createTs.includes('const boardId = this.data.selectedBoardId;') && createTs.includes("'请选择版块'") && createTs.includes("'请选择子版块'"),
  '提交 boardId（P3 必选；子版块优先）',
);
assert(createTs.includes('peizhenInfo, // P0-30'), 'createPost/editPost 载荷携带 peizhenInfo');

// ===== 12. 帖子卡与详情页展示 =====
assert(postCardWxml.includes('tag tag-board') && postCardWxml.includes('{{post.boardName}}'), '帖子卡展示版块名标签');
assert(postCardWxml.includes('peizhen-card') && postCardWxml.includes('陪诊信息'), '帖子卡展示陪诊信息小卡');
assert(postCardTs.includes('peizhenLines') && postCardTs.includes('hasPeizhen'), '陪诊小卡展示行 TS 预计算（WXML 无表达式拼接）');
assert(postCardWxml.includes('!anonymous && post.boardName'), '树洞匿名卡不渲染版块标签');
assert(detailWxml.includes('tag-board') && detailWxml.includes('peizhen-card'), '详情页展示版块标签与陪诊信息小卡');
assert(detailTs.includes('peizhenLines'), '详情页陪诊展示行 TS 预计算');

// ===== 13. 版块页发布入口 =====
assert(boardPageWxml.includes('button-release') && boardPageWxml.includes('catch:tap="onPublish"'), '版块页底部有「＋」发帖 FAB 入口');
assert(boardPageTs.includes('onPublish') && boardPageTs.includes('post-create/index?boardId='), '发布入口带 boardId 跳发帖页');
assert(boardPageTs.includes('if (!this.data.boardId) return;'), '无 boardId 时（异常态）不跳转发帖页');

// ===== 14. WXML 表达式合规（红线） =====
for (const [name, src] of [
  ['post-create', createWxml],
  ['post-card', postCardWxml],
  ['post-detail', detailWxml],
  ['board', boardPageWxml],
]) {
  assert(!src.includes('|| ['), `${name} WXML 无数组字面量兜底（|| []）`);
  assert(!src.includes('.indexOf(') && !src.includes('.map('), `${name} WXML 无方法调用`);
}

// ===== 15. 内容安全链路不破坏 =====
assert(
  confessionService.includes('await this.moderation.checkText(dto.content, openid)') &&
    confessionService.includes('await this.moderation.checkImage(url)'),
  '发帖内容安全链路保留（checkText/checkImage 且先取 openid）',
);
assert(
  confessionService.includes('await this.moderation.checkText(dto.content, openid)') &&
    confessionService.includes('for (const url of dto.images ?? [])'),
  '编辑路径内容安全链路保留',
);

console.log(`\nsmoke-post-composer: ${passed} passed`);
