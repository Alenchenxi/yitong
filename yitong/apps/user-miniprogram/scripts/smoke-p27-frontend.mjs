import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P27 前端静态契约 smoke：攒局多条补充 / 社团流水踩 / 岗位企业信息与 phoneAuth / 学生证件认证（用户+管理端）/
// 树洞评论赞赏锚点 / 海报统一保存为主 / 管理员通知举报识别。
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));

function assertBalancedWxml(name, src) {
  const noComments = src.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(noComments)) !== null) {
    const [, closing, tag, , selfClose] = m;
    if (selfClose === '/') continue;
    if (closing === '/') {
      const top = stack.pop();
      assert.equal(top, tag, `${name} WXML 标签不平衡：期望 </${top}> 实际 </${tag}>`);
    } else {
      stack.push(tag);
    }
  }
  assert.deepEqual(stack, [], `${name} WXML 标签未闭合：${stack.join(',')}`);
}

function assertWxmlClean(name, src) {
  assert.ok(
    !/\.(indexOf|map|filter|slice|trim|join|includes|toFixed|split)\(/.test(src)
      && !src.includes('|| []')
      && !src.includes('|| {}'),
    `${name} WXML 不得包含方法调用/数组对象字面量`,
  );
  assert.doesNotMatch(src, /\{\{\s*\[/, `${name} WXML 不得包含数组字面量`);
  assert.doesNotMatch(src, /\{\{\s*\{/, `${name} WXML 不得包含对象字面量`);
}

// ===== 0. 路由：新增证件认证页（135 → 136，落在既有 settings 分包）=====
const appConfig = JSON.parse(read('app.json'));
const settingsSub = (appConfig.subPackages ?? []).find((sub) => sub.root === 'pages/settings');
assert.ok(settingsSub, 'app.json 必须保留 pages/settings 分包');
assert.ok(settingsSub.pages.includes('credential/index'), 'app.json 注册 pages/settings/credential/index');
const registered = [
  ...(appConfig.pages ?? []),
  ...(appConfig.subPackages ?? []).flatMap((sub) => sub.pages.map((page) => `${sub.root}/${page}`)),
];
assert.equal(new Set(registered).size, registered.length, 'app.json 不得重复注册路由');
assert.equal(registered.length, 136, '路由总数 136（新增学生证件认证页）');
for (const ext of ['json', 'ts', 'wxml', 'wxss']) {
  assert.ok(exists(`pages/settings/credential/index.${ext}`), `缺少 pages/settings/credential/index.${ext}`);
}

// ===== 1. 攒局：多条补充列表 + 局长/管理员发布编辑删除 =====
const partyService = read('services/party.ts');
const partyTs = read('pages/party/detail/index.ts');
const partyWxml = read('pages/party/detail/index.wxml');
const partyWxss = read('pages/party/detail/index.wxss');
assert.match(partyService, /export interface PartySupplementVo[\s\S]*?authorNickname[\s\S]*?authorAvatarUrl[\s\S]*?content: string;[\s\S]*?timeText/, 'PartySupplementVo 对齐后端作者/内容/时间字段');
assert.match(partyService, /export function listPartySupplements\(id: string\)[\s\S]*?\/parties\/\$\{encodeURIComponent\(id\)\}\/supplements/, 'listPartySupplements 接口');
assert.match(partyService, /export function createPartySupplement\(id: string, content: string\)[\s\S]*?method: 'POST'[\s\S]*?data: \{ content \}/, 'createPartySupplement 接口');
assert.match(partyService, /export function updatePartySupplement\(id: string, supplementId: string, content: string\)[\s\S]*?method: 'PUT'[\s\S]*?data: \{ content \}/, 'updatePartySupplement 接口');
assert.match(partyService, /export function deletePartySupplement\(id: string, supplementId: string\)[\s\S]*?method: 'DELETE'/, 'deletePartySupplement 接口');
assert.match(partyTs, /const MAX_SUPPLEMENT_LEN = 500;/, '补充长度上限 500');
assert.match(partyTs, /const MAX_SUPPLEMENTS = 20;/, '补充条数上限 20');
assert.match(partyTs, /interface PartyContentBlock[\s\S]*?authorNickname: string;[\s\S]*?canManage: boolean;/, '内容块带作者与可管理标记');
assert.match(partyTs, /\(detail\.supplements \?\? \[\]\)\.forEach/, '详情映射后端 supplements 多条补充');
assert.match(partyTs, /canManageSupplements =\s*[\s\S]*?detail\.isHost === true \|\| isPlatformAdmin\(\)/, '补充管理仅局长/平台管理员');
assert.match(partyTs, /openSupplementModal\(\)[\s\S]*?createPartySupplement\(this\.data\.id, content\)/, '发布补充调用 POST');
assert.match(partyTs, /onEditSupplement\(e: WechatMiniprogram\.TouchEvent\)[\s\S]*?updatePartySupplement\(this\.data\.id, this\.data\.supplementTargetId, content\)/, '编辑补充调用 PUT');
assert.match(partyTs, /onDeleteSupplement\(e: WechatMiniprogram\.TouchEvent\)[\s\S]*?deletePartySupplement\(this\.data\.id, supplementId\)/, '删除补充调用 DELETE');
assert.match(partyTs, /if \(!content\)[\s\S]*?请填写补充内容/, '补充空内容校验');
assert.match(partyTs, /content\.length > MAX_SUPPLEMENT_LEN/, '补充长度校验');
assert.match(partyTs, /supplementSubmitting[\s\S]*?补充已更新|supplementSubmitting: true/, '补充提交加载态');
assert.match(partyTs, /supplementLimitReached: supplementTotal >= MAX_SUPPLEMENTS/, '补充上限态');
assert.match(partyTs, /showPosterActionSheet\(path, \{ saveOnly: true \}\)/, '攒局海报改为保存为主');
assert.match(partyWxml, /wx:for="\{\{contentBlocks\}\}"[\s\S]*?supplement-author-name[\s\S]*?supplement-time[\s\S]*?补充/, '补充列表展示作者/时间/内容');
assert.match(partyWxml, /catchtap="onEditSupplement"[\s\S]*?编辑[\s\S]*?catchtap="onDeleteSupplement"[\s\S]*?删除/, '补充列表提供编辑/删除入口');
assert.match(partyWxml, /wx:if="\{\{canManageSupplements\}\}"[\s\S]*?bindtap="openSupplementModal"/, '仅局长/管理员展示添加补充入口');
assert.match(partyWxml, /wx:if="\{\{showSupplementModal\}\}"[\s\S]*?<textarea[\s\S]*?maxlength="\{\{supplementMaxLen\}\}"[\s\S]*?bindinput="onSupplementInput"[\s\S]*?supplementLen[\s\S]*?catchtap="submitSupplement"/, '补充发布/编辑弹层含输入/字数/提交');
assert.match(partyWxml, /wx:if="\{\{showRefreshModal\}\}"[\s\S]*?bindtap="confirmRefresh"/, '擦亮弹窗保留');
assert.ok(!/观看视频|消耗50人品/.test(partyWxml), '擦亮不引入视频/人品替代');
assert.match(partyWxss, /\.supplement-head[\s\S]*?\.supplement-modal\b/, '补充列表与弹层样式');

// ===== 2. 社团流水：踩/反对按钮 + 状态切换 + 乐观更新/回滚 =====
const confessionService = read('services/confession.ts');
const societyService = read('services/society.ts');
const streamTs = read('pages/society/stream/index.ts');
const streamWxml = read('pages/society/stream/index.wxml');
const streamWxss = read('pages/society/stream/index.wxss');
assert.match(confessionService, /export interface HateResult \{[\s\S]*?hated: boolean;[\s\S]*?hateCount: number;/, 'HateResult 类型');
assert.match(confessionService, /export function toggleHate\(postId: string\)[\s\S]*?\/posts\/\$\{postId\}\/hate/, 'toggleHate 接口');
assert.match(confessionService, /hateCount\?: number;[\s\S]*?hated\?: boolean;/, 'PostVo 补 hateCount/hated');
assert.match(societyService, /hateCount: number;[\s\S]*?hated: boolean;/, 'SocietyPostVo 补 hateCount/hated');
assert.match(streamTs, /import \{ toggleHate, toggleLike \} from '\.\.\/\.\.\/\.\.\/services\/confession'/, '流水引入 toggleHate');
assert.match(streamTs, /hateCount: number;[\s\S]*?hated: boolean;/, 'StreamView 含踩状态');
assert.match(streamTs, /async onHateTap\(\)[\s\S]*?const nextHated = !prevHated;[\s\S]*?await toggleHate\(item\.id\)/, '踩乐观更新并调用接口');
assert.match(streamTs, /catch \{[\s\S]*?this\.patchItemById\(item\.id, \{ hated: prevHated, hateCount: prevCount, liked: prevLiked, likeCount: prevLikeCount \}\)/, '踩失败回滚');
assert.match(streamTs, /async onLikeTap\(\)[\s\S]*?toggleLike\(item\.id\)/, '保留点赞');
assert.match(streamTs, /admirePost\(targetId, amount, requestId\)/, '保留赞赏');
assert.match(streamTs, /getSocietyStream\(/, '保留游标分页流水');
assert.match(streamWxml, /<swiper[\s\S]*?vertical="\{\{true\}\}"/, '保留全屏竖向 swiper');
assert.match(streamWxml, /catchtap="onLikeTap"/, '保留点赞入口');
assert.match(streamWxml, /catchtap="onHateTap"[\s\S]*?currentItem\.hated/, '新增踩按钮与激活态');
assert.match(streamWxml, /catchtap="openAdmireSheet"/, '保留赞赏入口');
assert.match(streamWxml, /class="progress-pill"/, '保留进度胶囊');
assert.match(streamWxss, /\.operate-item\.hated/, '踩激活态样式');
assert.ok(!/position:\s*fixed/.test(streamWxss), '流水保持无 fixed');

// ===== 3. 岗位：企业信息卡真实字段 / 按 merchantId 其他岗位 / phoneAuth =====
const jobService = read('services/job.ts');
const jobDetailTs = read('pages/job/detail/index.ts');
const jobDetailWxml = read('pages/job/detail/index.wxml');
const jobDetailWxss = read('pages/job/detail/index.wxss');
const jobCardTs = read('components/job-card/job-card.ts');
const jobCardWxml = read('components/job-card/job-card.wxml');
const applyTs = read('pages/job/apply/index.ts');
assert.match(jobService, /merchantLogoUrl: string \| null;[\s\S]*?companyType: string \| null;[\s\S]*?companySize: string \| null;[\s\S]*?industry: string \| null;[\s\S]*?publisherAvatarUrl: string \| null;[\s\S]*?publisherTags: string\[\];/, 'JobPostVo 类型同步');
assert.match(jobService, /merchantId\?: string;/, 'JobListFilter 支持 merchantId');
assert.match(jobService, /if \(filter\.merchantId\) params\.push\(`merchantId=/, 'listJobPosts 透传 merchantId');
assert.match(jobService, /total\?: number; \/\/ P27 按 merchantId/, 'JobListResult 支持 total');
assert.match(jobService, /phoneAuth: boolean; \/\/ P27 报名时是否授权查看手机号/, 'JobAppVo 补 phoneAuth');
assert.match(jobService, /export function applyJob\(postId: string, data: \{ resumeId\?: string; answers\?: string\[\]; phoneAuth\?: boolean \}/, 'applyJob 入参支持 phoneAuth');
assert.match(jobDetailTs, /listJobPosts\(\{ merchantId: post\.merchantId \}\)/, '其他在招岗位按 merchantId 查询');
assert.match(jobDetailTs, /const total = typeof resp\.total === 'number' \? resp\.total : all\.length;/, '其他在招岗位读取总数');
assert.match(jobDetailTs, /otherTotal = Math\.max\(0, total - 1\)/, '其他在招岗位总数排除当前岗');
assert.match(jobDetailTs, /publisherInitial:/, '发布者头像字符占位计算');
assert.match(jobDetailTs, /publisherTags: post\.publisherTags \?\? \[\]/, '发布者标签兜底数组');
assert.match(jobDetailWxml, /post\.merchantLogoUrl[\s\S]*?company-logo-ph/, '企业 logo 真实图/字符占位');
assert.match(jobDetailWxml, /post\.companyType[\s\S]*?企业类型[\s\S]*?post\.companySize[\s\S]*?企业规模[\s\S]*?post\.industry[\s\S]*?所属行业/, '企业类型/规模/行业展示');
assert.match(jobDetailWxml, /post\.publisherAvatarUrl[\s\S]*?publisher-avatar-ph/, '发布者头像图/字符占位');
assert.match(jobDetailWxml, /post\.publisherTags\.length > 0[\s\S]*?publisher-tag" wx:for="\{\{post\.publisherTags\}\}"/, '发布者标签展示');
assert.match(jobDetailWxml, /其他在招岗位（\{\{otherJobsTotal\}\}）[\s\S]*?catchtap="goOtherJob"/, '其他在招岗位展示总数与列表跳转');
assert.match(jobDetailWxss, /\.publisher-row[\s\S]*?\.company-info-row/, '企业信息卡样式');
assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(jobDetailWxss), 'job/detail wxss 不得硬编码 hex');
assert.match(jobCardTs, /logoFailed: false[\s\S]*?avatarFailed: false/, 'job-card 图片失败回退状态');
assert.match(jobCardTs, /onLogoError\(\)[\s\S]*?logoFailed: true[\s\S]*?onAvatarError\(\)[\s\S]*?avatarFailed: true/, 'job-card 图片错误回退方法');
assert.match(jobCardWxml, /meta\.logoUrl && !logoFailed[\s\S]*?binderror="onLogoError"[\s\S]*?logo-ph/, 'job-card logo 加载失败回退字符');
assert.match(jobCardWxml, /meta\.avatarUrl && !avatarFailed[\s\S]*?binderror="onAvatarError"[\s\S]*?author-avatar-ph/, 'job-card 头像加载失败回退字符');
assert.match(applyTs, /phoneAuth: this\.data\.phoneAuthorized/, '报名提交携带 phoneAuth');

// ===== 4. 学生证件认证：用户页 + 入口 + 通知 + 管理端审核 =====
const authService = read('services/auth.ts');
const adminService = read('services/admin.ts');
const credentialTs = read('pages/settings/credential/index.ts');
const credentialWxml = read('pages/settings/credential/index.wxml');
const credentialWxss = read('pages/settings/credential/index.wxss');
const bottleHomeTs = read('pages/bottle/home/index.ts');
const bottleHomeWxml = read('pages/bottle/home/index.wxml');
const reviewTs = read('components/admin-panels/review/index.ts');
const reviewWxml = read('components/admin-panels/review/index.wxml');
const nvTs = read('components/notifications-view/index.ts');
assert.match(authService, /export function submitCredential\(data: \{[\s\S]*?realName: string;[\s\S]*?studentNo: string;[\s\S]*?school\?: string;[\s\S]*?imageUrl: string;[\s\S]*?url: '\/credentials'[\s\S]*?method: 'POST'/, 'submitCredential 接口');
assert.match(authService, /export function getMyCredential\(\)[\s\S]*?url: '\/credentials\/me'/, 'getMyCredential 接口');
assert.match(authService, /export interface CredentialMeVo[\s\S]*?studentVerified: boolean;[\s\S]*?latest: StudentCredentialVo \| null;[\s\S]*?list: StudentCredentialVo\[\];/, 'CredentialMeVo 类型');
assert.match(credentialTs, /themePageInitData\(\)/, '证件页主题初始化');
assert.match(credentialTs, /getMyCredential\(\)/, '证件页拉取我的认证');
assert.match(credentialTs, /submitCredential\(\{[\s\S]*?realName,[\s\S]*?studentNo,[\s\S]*?imageUrl: this\.data\.imageUrl/, '证件页提交表单');
assert.match(credentialTs, /uploadImage\(local, 'common'\)/, '证件图片复用统一上传');
assert.match(credentialTs, /pendingReview[\s\S]*?rejected[\s\S]*?showForm/, '证件页按状态控制表单/审核中/驳回');
assert.match(credentialTs, /rejectReason[\s\S]*?驳回原因/, '证件页展示驳回原因');
assert.match(credentialWxml, /class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"/, '证件页主题根类');
assert.match(credentialWxml, /bindinput="onRealNameInput"[\s\S]*?bindinput="onStudentNoInput"[\s\S]*?bindinput="onSchoolInput"/, '证件页表单字段 realName/studentNo/school');
assert.match(credentialWxml, /bindtap="chooseImage"[\s\S]*?bindtap="previewImage"[\s\S]*?catchtap="removeImage"/, '证件页图片上传/预览/删除');
assert.match(credentialWxml, /wx:if="\{\{showForm\}\}"[\s\S]*?bindtap="submit"[\s\S]*?wx:if="\{\{hasRecords\}\}"[\s\S]*?wx:for="\{\{records\}\}"/, '证件页提交与记录列表');
assert.match(credentialWxss, /\.page\s*\{[^}]*display:\s*flex[^}]*height:\s*100vh/s, '证件页几何隔离布局');
assert.match(credentialWxss, /\.theme-dark\s+\.status-card/, '证件页暗色适配');
// P32 取消不新增图片约束：删除按钮改用 assets/icons 图标素材
const credentialWxmlStripped = credentialWxml.replace(/\/assets\/(?:icons|images)\/[\w.-]+\.(?:png|jpe?g|gif|webp|svg)/gi, '');
assert.ok(!/\.(png|jpe?g|gif|webp|svg)/i.test(credentialWxmlStripped) && !/\.(png|jpe?g|gif|webp|svg)/i.test(credentialWxss), '证件页不得引用 assets 以外的图片');
assert.match(bottleHomeTs, /import \{ getMyCredential \} from '\.\.\/\.\.\/\.\.\/services\/auth'/, '瓶子首页拉取证状态');
assert.match(bottleHomeTs, /studentVerified[\s\S]*?credentialTip[\s\S]*?credentialLink/, '瓶子首页展示 studentVerified 状态');
assert.match(bottleHomeTs, /goCredential\(\)\s*\{[\s\S]*?\/pages\/settings\/credential\/index/, 'goCredential 跳转证件页');
assert.match(bottleHomeWxml, /credential-banner[^>]*studentVerified[^>]*bindtap="goCredential"[\s\S]*?学生证件认证/, '瓶子首页证件认证入口与状态文案');
assert.ok(!/credential-banner[^>]*bindtap="goProfileEdit"/.test(bottleHomeWxml), '证件入口不再跳完善资料');
assert.match(adminService, /export function listCredentialsAdmin\(params: \{[\s\S]*?status\?: AdminCredentialStatus \| '';[\s\S]*?url: `\/admin\/credentials\?\$\{qs\.join\('&'\)\}`/, '管理端证件列表接口');
assert.match(adminService, /export function approveCredentialAdmin\(id: string\)[\s\S]*?\/admin\/credentials\/\$\{encodeURIComponent\(id\)\}\/approve/, '管理端通过接口');
assert.match(adminService, /export function rejectCredentialAdmin\(id: string, reason\?: string\)[\s\S]*?\/admin\/credentials\/\$\{encodeURIComponent\(id\)\}\/reject[\s\S]*?reason \? \{ reason \} : \{\}/, '管理端驳回接口');
assert.match(reviewTs, /credentials: '认证审核'/, 'review 新增认证审核子 tab');
assert.match(reviewTs, /listCredentialsAdmin\([\s\S]*?approveCredentialAdmin\([\s\S]*?rejectCredentialAdmin\(/, 'review 接入证件审核接口');
assert.match(reviewTs, /async loadCredentials\([\s\S]*?switchCredentialStatus[\s\S]*?openCredentialDetail[\s\S]*?resolveCredentialTap/, 'review 证件审核列表/筛选/详情/处理方法');
assert.match(reviewTs, /contentDetail \|\| this\.data\.mediaDetail \|\| this\.data\.credentialDetail[\s\S]*?lockscroll[\s\S]*?locked: false/, '证件详情弹层滚动锁定释放');
assert.match(reviewTs, /openCredentialDetail[\s\S]*?triggerEvent\('lockscroll', \{ locked: true \}\)/, '证件详情弹层锁定滚动');
assert.match(reviewTs, /if \(sub === 'merchant'\) return can\('merchant\.review'\);[\s\S]*?if \(sub === 'reports'\) return can\('report\.manage'\);[\s\S]*?return can\('content\.moderate'\);/, '认证审核子 tab 走 content.moderate 权限');
assert.match(reviewTs, /notification: '站内通知'/, '举报类型映射识别 notification');
assert.match(reviewTs, /REPORT_TAKEDOWN_TARGET_TYPES = \[[^\]]*'notification'\]/, '通知举报支持联动下架');
assert.match(reviewWxml, /sub === 'credentials'[\s\S]*?switchCredentialStatus[\s\S]*?resolveCredentialTap/, '认证审核列表 UI');
assert.match(reviewWxml, /<root-portal wx:if="\{\{credentialDetail\}\}">[\s\S]*?class="adm-dialog theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}"[\s\S]*?bindtap="previewCredentialImage"[\s\S]*?resolveCredentialTap/, '认证审核详情 root-portal+主题+图片预览+通过/驳回');
assert.match(nvTs, /targetType === 'credential' \|\| notificationType === 'credential_approved' \|\| notificationType === 'credential_rejected'[\s\S]*?\/pages\/settings\/credential\/index/, '证件认证通知点击进入认证页');

// ===== 5. 树洞评论赞赏锚点：notifications extraId → treehole detail commentId =====
assert.match(nvTs, /\(targetType === 'anon_post' \|\| targetType === 'anon-post'\)[\s\S]*?const anchor = extraId \? `&commentId=\$\{encodeURIComponent\(extraId\)\}` : '';[\s\S]*?\/pages\/treehole\/detail\/index\?id=\$\{targetId\}\$\{anchor\}/, '树洞通知带 extraId=commentId 跳转详情');
const treeholeTs = read('pages/treehole/detail/index.ts');
const treeholeWxml = read('pages/treehole/detail/index.wxml');
const treeholeWxss = read('pages/treehole/detail/index.wxss');
assert.match(treeholeTs, /this\.anchorCommentId = query\.commentId \?\? '';/, '树洞详情 onLoad 接收 commentId');
assert.match(treeholeTs, /async locateAnchor\(commentId: string\)[\s\S]*?findComment\(commentId\)[\s\S]*?listAnonCommentReplies[\s\S]*?scrollToAnchor\(commentId\)/, '树洞详情定位/翻页/展开回复/滚动锚点');
assert.match(treeholeTs, /scrollToAnchor\(commentId: string\)[\s\S]*?scrollOffset\(\)[\s\S]*?bodyScrollTop/, '树洞详情 scroll-view 滚动换算');
assert.match(treeholeWxml, /<scroll-view class="page-body" scroll-y scroll-top="\{\{bodyScrollTop\}\}" bindscroll="onBodyScroll"/, '树洞详情 scroll-view 支持锚点定位');
assert.match(treeholeWxml, /class="comment[^"]*\{\{anchorId === item\.id \? 'anchor' : ''\}\}"[^>]*id="c-\{\{item\.id\}\}"/, '顶层评论锚点高亮');
assert.match(treeholeWxml, /class="reply[^"]*\{\{anchorId === r\.id \? 'anchor' : ''\}\}"[^>]*id="c-\{\{r\.id\}\}"/, '回复锚点高亮');
assert.match(treeholeWxss, /\.comment\.anchor,\s*\.reply\.anchor\s*\{[\s\S]*?var\(--yt-primary-light\)/, '树洞详情锚点高亮样式');

// ===== 6. 海报统一保存为主 =====
const referralTs = read('pages/referral/index.ts');
const posterTs = read('utils/poster.ts');
assert.match(referralTs, /showPosterActionSheet\(path, \{ saveOnly: true \}\)/, '邀请海报改为保存为主');
assert.match(posterTs, /if \(options\?\.saveOnly\)[\s\S]*?savePosterToAlbum\(path\)/, '保存为主能力保留');
assert.match(posterTs, /postWatermarkText\(\)[\s\S]*?温州大学/, '海报校名水印保留');
assert.match(posterTs, /poster-qr-\$\{safeKey\}\.png/, '海报小程序码缓存逻辑保留');

// ===== 7. WXML 合规 =====
for (const [name, wxml] of [
  ['pages/party/detail/index.wxml', partyWxml],
  ['pages/society/stream/index.wxml', streamWxml],
  ['pages/job/detail/index.wxml', jobDetailWxml],
  ['pages/job/apply/index.wxml', read('pages/job/apply/index.wxml')],
  ['components/job-card/job-card.wxml', jobCardWxml],
  ['pages/settings/credential/index.wxml', credentialWxml],
  ['pages/bottle/home/index.wxml', bottleHomeWxml],
  ['pages/treehole/detail/index.wxml', treeholeWxml],
  ['components/admin-panels/review/index.wxml', reviewWxml],
]) {
  assertBalancedWxml(name, wxml);
  assertWxmlClean(name, wxml);
}

console.log('smoke-p27-frontend: ALL PASS');
