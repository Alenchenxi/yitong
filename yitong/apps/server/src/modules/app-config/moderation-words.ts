import { HttpStatus } from '@nestjs/common';
import { BizException } from '../../common/exceptions/biz.exception';

// P21-05 内容安全本地词库：AppConfig KV 存字符串（无 schema 变更），换行/逗号分隔。
// - moderation.blocked_words：屏蔽词，命中即拦截（90002）
// - moderation.allowed_words：白名单词，命中后从文本剥离再匹配屏蔽词（白名单优先于屏蔽词）
export const MODERATION_BLOCKED_WORDS_KEY = 'moderation.blocked_words';
export const MODERATION_ALLOWED_WORDS_KEY = 'moderation.allowed_words';
export const MODERATION_MAX_WORDS = 500;
export const MODERATION_MAX_WORD_LENGTH = 50;
export const MODERATION_MAX_RAW_LENGTH = 20000;

// 分隔符：换行 / 英文逗号 / 中文逗号 / 英文分号 / 中文分号 / 顿号
const WORD_SPLIT_REGEXP = /[\r\n,，;；、]+/;

export interface ModerationWordLists {
  blockedWords: string[];
  allowedWords: string[];
}

function splitRawWords(value: string): string[] {
  return value
    .split(WORD_SPLIT_REGEXP)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/** 读取路径：宽松归一化，脏值/非字符串按空词库处理；跳过超长词与重复词，最多取上限条数 */
export function normalizeModerationWords(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  const seen = new Set<string>();
  const list: string[] = [];
  for (const word of splitRawWords(value)) {
    if (word.length > MODERATION_MAX_WORD_LENGTH) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(word);
    if (list.length >= MODERATION_MAX_WORDS) break;
  }
  return list;
}

/** 管理端写入路径：严格校验，非法直接 40003；返回去重后的词数组（保存为换行拼接） */
export function validateModerationWordsInput(value: unknown, label = '屏蔽词'): string[] {
  if (typeof value !== 'string') {
    throw new BizException(40003, `${label}必须为字符串`, HttpStatus.BAD_REQUEST);
  }
  if (value.length > MODERATION_MAX_RAW_LENGTH) {
    throw new BizException(40003, `${label}内容过长`, HttpStatus.BAD_REQUEST);
  }
  const seen = new Set<string>();
  const list: string[] = [];
  for (const word of splitRawWords(value)) {
    if (word.length > MODERATION_MAX_WORD_LENGTH) {
      throw new BizException(
        40003,
        `${label}单个词最多 ${MODERATION_MAX_WORD_LENGTH} 字`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const key = word.toLowerCase();
    if (seen.has(key)) {
      throw new BizException(40003, `${label}重复：${word}`, HttpStatus.BAD_REQUEST);
    }
    seen.add(key);
    list.push(word);
    if (list.length > MODERATION_MAX_WORDS) {
      throw new BizException(
        40003,
        `${label}最多 ${MODERATION_MAX_WORDS} 个`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }
  return list;
}

/** 保存格式：换行拼接（空数组保存为空串） */
export function serializeModerationWords(words: string[]): string {
  return words.join('\n');
}
