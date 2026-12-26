/* eslint-disable no-console */
/**
 * P21-05 内容安全词库静态契约 smoke（不起 server、不碰库）：
 *   - 后端：AppConfig KV moderation.blocked_words / moderation.allowed_words（免迁移）
 *   - 管理端：GET /admin/settings 读写（白名单 key + 校验），不提供公开词库接口
 *   - ModerationService.checkText 先查本地词库（屏蔽命中 90002，白名单优先豁免），mock 同样生效
 *   - 管理端 ops 系统设置「内容安全词库」区
 *
 * 用法：node apps/server/scripts/smoke-p21-05-moderation-words.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (p) => readFile(path.resolve(repoRoot, p), 'utf8');

let passed = 0;
let failed = 0;
function check(name, cond) {
  if (cond) {
    passed++;
    console.log('  ✓', name);
  } else {
    failed++;
    console.error('  ✗', name);
  }
}

const [
  wordsTs,
  appConfigService,
  appConfigController,
  adminService,
  moderationService,
  moderationModule,
  opsTs,
  opsWxml,
  adminFrontService,
] = await Promise.all([
  read('apps/server/src/modules/app-config/moderation-words.ts'),
  read('apps/server/src/modules/app-config/app-config.service.ts'),
  read('apps/server/src/modules/app-config/app-config.controller.ts'),
  read('apps/server/src/modules/admin/admin.service.ts'),
  read('apps/server/src/modules/moderation/moderation.service.ts'),
  read('apps/server/src/modules/moderation/moderation.module.ts'),
  read('apps/user-miniprogram/components/admin-panels/ops/index.ts'),
  read('apps/user-miniprogram/components/admin-panels/ops/index.wxml'),
  read('apps/user-miniprogram/services/admin.ts'),
]);

console.log('== 1. 后端：词库配置（AppConfig KV，无 schema 变更）==');
check(
  "key moderation.blocked_words / moderation.allowed_words",
  /MODERATION_BLOCKED_WORDS_KEY = 'moderation\.blocked_words'/.test(wordsTs)
    && /MODERATION_ALLOWED_WORDS_KEY = 'moderation\.allowed_words'/.test(wordsTs),
);
check(
  '限制常量：500 个 / 50 字 / 20000 原始长度',
  /MODERATION_MAX_WORDS = 500/.test(wordsTs)
    && /MODERATION_MAX_WORD_LENGTH = 50/.test(wordsTs)
    && /MODERATION_MAX_RAW_LENGTH = 20000/.test(wordsTs),
);
check(
  '分隔符支持换行/中英文逗号/分号/顿号',
  /const WORD_SPLIT_REGEXP = \/\[\\r\\n,，;；、\]\+\//.test(wordsTs),
);
check(
  '读取归一化宽松（非字符串空数组/去重/超长跳过/截断条数）',
  /normalizeModerationWords\(value: unknown\)/.test(wordsTs)
    && /typeof value !== 'string'/.test(wordsTs)
    && /seen\.has\(key\)/.test(wordsTs)
    && /word\.length > MODERATION_MAX_WORD_LENGTH\) continue/.test(wordsTs)
    && /list\.length >= MODERATION_MAX_WORDS\) break/.test(wordsTs),
);
check(
  '写入校验严格（40003：非字符串/超长单词/重复/超数量）',
  /validateModerationWordsInput\(value: unknown, label = '屏蔽词'\)/.test(wordsTs)
    && /必须为字符串/.test(wordsTs)
    && /单个词最多/.test(wordsTs)
    && /重复：/.test(wordsTs)
    && /最多 \$\{MODERATION_MAX_WORDS\} 个/.test(wordsTs)
    && /HttpStatus\.BAD_REQUEST/.test(wordsTs),
);
check('保存格式：换行拼接', /serializeModerationWords[\s\S]*?return words\.join\('\\n'\)/.test(wordsTs));
check(
  'AppConfigService.getModerationWordLists 读取两个 key 并归一化',
  /async getModerationWordLists\(\): Promise<ModerationWordLists>/.test(appConfigService)
    && /MODERATION_BLOCKED_WORDS_KEY, MODERATION_ALLOWED_WORDS_KEY/.test(appConfigService)
    && /blockedWords: normalizeModerationWords\(blockedValue\)/.test(appConfigService)
    && /allowedWords: normalizeModerationWords\(allowedValue\)/.test(appConfigService),
);
check(
  'app-config controller 不暴露公开词库接口（不泄露词库）',
  !/moderation/i.test(appConfigController) && !/word/i.test(appConfigController),
);

console.log('\n== 2. 管理端：settings 白名单读写 + 校验 ==');
check(
  'APP_CONFIG_KEYS 包含两个词库 key',
  /APP_CONFIG_KEYS = \[[\s\S]*?MODERATION_BLOCKED_WORDS_KEY[\s\S]*?MODERATION_ALLOWED_WORDS_KEY/.test(adminService),
);
check(
  'getSettings 默认空串 + 非字符串回落空串',
  /key === MODERATION_BLOCKED_WORDS_KEY\s*\?\s*''/.test(adminService)
    && /key === MODERATION_ALLOWED_WORDS_KEY\s*\?\s*''/.test(adminService)
    && /key === MODERATION_BLOCKED_WORDS_KEY[\s\S]*?typeof row\?\.value === 'string' \? row\.value : ''/.test(adminService)
    && /key === MODERATION_ALLOWED_WORDS_KEY[\s\S]*?typeof row\?\.value === 'string' \? row\.value : ''/.test(adminService),
);
check(
  'updateSetting 校验词库并序列化保存（屏蔽词/白名单词标签）',
  /key === MODERATION_BLOCKED_WORDS_KEY \|\| key === MODERATION_ALLOWED_WORDS_KEY/.test(adminService)
    && /'屏蔽词' : '白名单词'/.test(adminService)
    && /serializeModerationWords\(validateModerationWordsInput\(value, label\)\)/.test(adminService),
);
check('管理端前端仍走通用 updateAppSetting', /export function updateAppSetting\(key: string, value: unknown\)/.test(adminFrontService));

console.log('\n== 3. ModerationService：本地词库检测 ==');
check(
  'checkText 在 wx mock 分支之前调用 checkLocalWords',
  /async checkText\(content: string, openid\?: string\): Promise<void> \{[\s\S]*?if \(!content\) return;[\s\S]*?await this\.checkLocalWords\(content\);[\s\S]*?if \(this\.wxToken\.isMock\(\)\)/.test(moderationService),
);
check(
  '本地命中屏蔽词抛 90002，文案沿用内容安全提示（不泄露词库）',
  /checkLocalWords[\s\S]*?text\.includes\(needle\)[\s\S]*?new BizException\(90002, '内容包含违规信息，请修改后重试'\)/.test(moderationService),
);
check(
  '白名单优先：先从文本剥离白名单词（空格占位，按长度降序）再匹配屏蔽词',
  /stripAllowedWords\([\s\S]*?\.sort\(\(a, b\) => b\.length - a\.length\)[\s\S]*?split\(word\)\.join\(' '\)/.test(moderationService)
    && /checkLocalWords[\s\S]*?content\.toLowerCase\(\)[\s\S]*?allowedWords\.map\(\(word\) => word\.toLowerCase\(\)\)/.test(moderationService),
);
check(
  '30s 短缓存 + 读取失败降级空词库告警',
  /WORD_CACHE_TTL_MS = 30_000/.test(moderationService)
    && /now - this\.wordCache\.loadedAt < ModerationService\.WORD_CACHE_TTL_MS/.test(moderationService)
    && /moderation local words load failed/.test(moderationService),
);
check(
  'checkImage 不接入本地词库（仅 checkText 调用 checkLocalWords）',
  (moderationService.match(/this\.checkLocalWords\(/g) ?? []).length === 1,
);
check(
  'ModerationModule 导入 AppConfigModule',
  /imports: \[AppConfigModule\]/.test(moderationModule) && /AppConfigModule/.test(moderationModule),
);

console.log('\n== 4. 管理端 ops 系统设置「内容安全词库」区 ==');
check('新增内容安全词库分区', /<view class="adm-section-title">内容安全词库<\/view>/.test(opsWxml));
check(
  '屏蔽词 + 白名单词 textarea（maxlength=20000）与保存按钮',
  /onBlockedWordsInput/.test(opsWxml)
    && /onAllowedWordsInput/.test(opsWxml)
    && /bindtap="saveModerationWords"/.test(opsWxml)
    && /value="\{\{blockedWords\}\}"/.test(opsWxml)
    && /value="\{\{allowedWords\}\}"/.test(opsWxml)
    && (opsWxml.match(/maxlength="20000"/g) ?? []).length === 2,
);
check(
  '新控件受 busy 守卫禁用（含 savingModerationWords）',
  /disabled="\{\{[^"]*savingModerationWords\}\}"/.test(opsWxml)
    && (opsWxml.match(/disabled="\{\{[^"]*savingModerationWords\}\}"/g) ?? []).length >= 3,
);
check(
  '回显两个 key 并读写 updateAppSetting',
  /item\.key === 'moderation\.blocked_words'/.test(opsTs)
    && /item\.key === 'moderation\.allowed_words'/.test(opsTs)
    && /updateAppSetting\('moderation\.blocked_words', blockedValue\)/.test(opsTs)
    && /updateAppSetting\('moderation\.allowed_words', allowedValue\)/.test(opsTs),
);
check(
  '前端校验口径与后端一致（500/50/重复）且失败有提示',
  /MODERATION_WORD_MAX_COUNT = 500/.test(opsTs)
    && /MODERATION_WORD_MAX_LENGTH = 50/.test(opsTs)
    && /parseModerationWordInput/.test(opsTs)
    && /词库保存失败，请重试/.test(opsTs)
    && /loading="\{\{savingModerationWords\}\}"/.test(opsWxml),
);
check(
  '保存/加载互斥守卫',
  /isModerationWordsBusy\(\)/.test(opsTs)
    && /savingModerationWords: false/.test(opsTs)
    && /savingFestivalForced\s*\|\|\s*this\.data\.savingModerationWords/.test(opsTs),
);

console.log(`\nP21-05 static smoke: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
