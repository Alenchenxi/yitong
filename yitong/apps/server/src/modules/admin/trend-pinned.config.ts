// P25 hot.trend_pinned 运营置顶配置（AppConfig KV，JSON：{ topics: [], activities: [], communities: [] }）
// 读取兼容 hot.service.ts：value 可能是对象（后台写入）或 JSON 字符串（历史手工写入），脏值降级为空。
import { HttpStatus } from '@nestjs/common';
import { BizException } from '../../common/exceptions/biz.exception';

export const TREND_PINNED_KEY = 'hot.trend_pinned';
export const TREND_PINNED_KINDS = ['topics', 'activities', 'communities'] as const;
export type TrendPinnedKind = (typeof TREND_PINNED_KINDS)[number];
export const TREND_PINNED_MAX_ITEMS = 20;
export const TREND_PINNED_MAX_ID_LENGTH = 64;

export interface TrendPinnedConfig {
  topics: string[];
  activities: string[];
  communities: string[];
  [key: string]: string[];
}

export function defaultTrendPinnedConfig(): TrendPinnedConfig {
  return { topics: [], activities: [], communities: [] };
}

function parseRaw(raw: unknown): unknown {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value;
}

function normalizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || id.length > TREND_PINNED_MAX_ID_LENGTH) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    if (result.length >= TREND_PINNED_MAX_ITEMS) break;
  }
  return result;
}

/** 读取归一化：任意脏值/缺失均降级为空数组，保证榜单可用 */
export function normalizeTrendPinnedConfig(raw: unknown): TrendPinnedConfig {
  const parsed = parseRaw(raw);
  const result = defaultTrendPinnedConfig();
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return result;
  const record = parsed as Record<string, unknown>;
  result.topics = normalizeIdList(record.topics);
  result.activities = normalizeIdList(record.activities);
  result.communities = normalizeIdList(record.communities);
  return result;
}

/** 写入校验：严格对象结构 + 字符串 ID 数组 + 上限，非法抛 40003 */
export function validateTrendPinnedConfigInput(raw: unknown): TrendPinnedConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BizException(40003, '趋势置顶配置必须为对象', HttpStatus.BAD_REQUEST);
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!(TREND_PINNED_KINDS as readonly string[]).includes(key)) {
      throw new BizException(40003, `不支持的置顶类型: ${key}`, HttpStatus.BAD_REQUEST);
    }
  }
  const result = defaultTrendPinnedConfig();
  for (const kind of TREND_PINNED_KINDS) {
    const rawList = record[kind];
    if (rawList === undefined) continue;
    if (!Array.isArray(rawList)) {
      throw new BizException(40003, `置顶 ${kind} 必须为字符串数组`, HttpStatus.BAD_REQUEST);
    }
    if (rawList.length > TREND_PINNED_MAX_ITEMS) {
      throw new BizException(
        40003,
        `置顶 ${kind} 最多 ${TREND_PINNED_MAX_ITEMS} 项`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const item of rawList) {
      if (typeof item !== 'string') {
        throw new BizException(40003, `置顶 ${kind} 只能包含字符串 ID`, HttpStatus.BAD_REQUEST);
      }
      const id = item.trim();
      if (!id) {
        throw new BizException(40003, `置顶 ${kind} 不能包含空 ID`, HttpStatus.BAD_REQUEST);
      }
      if (id.length > TREND_PINNED_MAX_ID_LENGTH) {
        throw new BizException(
          40003,
          `置顶 ${kind} 单个 ID 最多 ${TREND_PINNED_MAX_ID_LENGTH} 字符`,
          HttpStatus.BAD_REQUEST,
        );
      }
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    result[kind] = ids;
  }
  return result;
}
