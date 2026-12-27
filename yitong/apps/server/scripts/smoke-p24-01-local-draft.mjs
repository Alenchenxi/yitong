/**
 * P24-01 静态契约 smoke：本地草稿 + 去服务端草稿/定时发布
 * 用法：node apps/server/scripts/smoke-p24-01-local-draft.mjs（纯静态，无需起 server）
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

const createTs = read('apps/user-miniprogram/pages/post-create/index.ts');
const createWxml = read('apps/user-miniprogram/pages/post-create/index.wxml');
const createWxss = read('apps/user-miniprogram/pages/post-create/index.wxss');
const svcConfession = read('apps/user-miniprogram/services/confession.ts');
const service = read('apps/server/src/modules/confession/confession.service.ts');
const controller = read('apps/server/src/modules/confession/confession.controller.ts');
const scheduler = read('apps/server/src/modules/confession/confession.scheduler.ts');
const dto = read('apps/server/src/modules/confession/dto/create-post.dto.ts');

console.log('== 1. 前端本地草稿 ==');
check('Storage 键 yitong_post_draft_v1', createTs.includes("LOCAL_DRAFT_KEY = 'yitong_post_draft_v1'"));
check('本地读写 wx.setStorageSync / wx.removeStorageSync', createTs.includes('wx.setStorageSync(LOCAL_DRAFT_KEY') && createTs.includes('wx.removeStorageSync(LOCAL_DRAFT_KEY'));
check('自动保存防抖 scheduleDraftSave', createTs.includes('scheduleDraftSave()') && createTs.includes('DRAFT_AUTO_SAVE_MS') && createTs.includes('this.draftSaveTimer = setTimeout'));
check('离开页面保存 onHide / onUnload', /onHide\(\)[\s\S]*?this\.saveLocalDraft\(\)/.test(createTs) && /onUnload\(\)[\s\S]*?this\.saveLocalDraft\(\)/.test(createTs));
check('恢复弹窗 wx.showModal（恢复 / 放弃）', createTs.includes('promptRestoreLocalDraft') && createTs.includes('恢复上次编辑的内容') && createTs.includes('confirmText: \'恢复\'') && createTs.includes('cancelText: \'放弃\''));
check('恢复草稿 restoreLocalDraft 覆盖正文/媒体/标签/版块/陪诊/投票', ['restoreLocalDraft', 'saved.content', 'saved.images', 'saved.tags', 'saved.selectedBoardId', 'saved.peizhen', 'saved.voteOptions'].every((k) => createTs.includes(k)));
check('放弃清除 discardLocalDraft + 放弃发帖同步清除', createTs.includes('discardLocalDraft') && /if \(kind === 'sale'\) \{[\s\S]*?this\.clearLocalDraft\(\)/.test(createTs));
check('发布成功清除草稿并阻止离开回写', /if \(successToast\) \{[\s\S]*?this\.draftSubmitted = true;[\s\S]*?this\.clearLocalDraft\(\);/.test(createTs));
check('编辑模式不读写本地草稿', /saveLocalDraft\(\) \{[\s\S]*?if \(this\.data\.editId \|\| this\.draftSubmitted\) return;/.test(createTs) && /if \(!options\.editId\) this\.promptRestoreLocalDraft\(\);/.test(createTs));
check('历史服务端 DRAFT 草稿编辑映射公开（保存即迁移）', createTs.includes("draft.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC'"));

console.log('== 2. 前端去服务端草稿/定时发布 ==');
check('发帖页无 DRAFT 可见性选项与定时发布 UI', !createWxml.includes('data-visibility="DRAFT"') && !createWxml.includes('schedule-toggle') && !createWxml.includes('schedule-row') && !createWxml.includes('保存草稿'));
check('发帖页 TS 移除 schedule/publishAt 逻辑', !createTs.includes('scheduleEnabled') && !createTs.includes('publishAt') && !createTs.includes("visibility === 'DRAFT'"));
check('发帖页样式移除定时发布样式', !createWxss.includes('.schedule-row') && !createWxss.includes('.schedule-toggle'));
check('前端 service 不再提交 publishAt', !svcConfession.includes('publishAt?:') && !svcConfession.includes('publishAt: payload.publishAt') && !svcConfession.includes('publishAt: publishAtIso'));
check('历史草稿读取接口保留（listMyDrafts）', svcConfession.includes('export function listMyDrafts'));
check('WXML 无方法调用/数组字面量', !/\.(indexOf|map|filter|slice|trim|join)\(/.test(createWxml) && !/\|\|\s*\[\]/.test(createWxml));

console.log('== 3. 后端去服务端草稿/定时发布 ==');
check('createPost 拒绝 DRAFT（20003 服务端草稿已下线）', service.includes("dto.visibility === 'DRAFT'") && service.includes('服务端草稿已下线，请使用本地草稿'));
check('createPost 拒绝 publishAt（20003 定时发布功能已下线）', /if \(dto\.publishAt\) \{[\s\S]*?定时发布功能已下线/.test(service));
check('editPost 同样拒绝 DRAFT/publishAt', /async editPost\([\s\S]*?if \(dto\.visibility === 'DRAFT'\)[\s\S]*?if \(dto\.publishAt\)/.test(service));
check('createPost 不再解析 publishAt 为 DRAFT/定时状态', !service.includes('publishAt = t;') && !service.includes('isScheduled'));
check('定时发布 cron 与服务方法已移除', !scheduler.includes('publishScheduledPosts') && !service.includes('publishScheduledPosts') && scheduler.includes('refreshHotPins'));
check('历史 DRAFT 兼容读取接口保留', controller.includes("@Get('posts/mine/drafts')") && controller.includes("listMyByVisibility(uid, 'DRAFT'") && service.includes("async listMyByVisibility(uid: string, visibility: 'DRAFT' | 'PRIVATE'"));
check('DTO 保留 DRAFT 枚举/publishAt 字段用于明确拒绝与历史兼容', /@IsEnum\(\['PUBLIC', 'PRIVATE', 'DRAFT'\] as const\)/.test(dto) && dto.includes('publishAt?: string;'));

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
