import { HttpStatus } from '@nestjs/common';
import type { ReportDto } from '../../common/dto/report.dto';
import { BizException } from '../../common/exceptions/biz.exception';

// P13 举报原因配置化：AppConfig KV 存 JSON 字符串数组（无 schema 变更），缺省回退内置 6 项。
export const REPORT_REASONS_KEY = 'report.reasons';
export const REPORT_CUSTOM_REASON_LABEL = '其他';
export const REPORT_REASONS_MAX_COUNT = 20;
export const REPORT_REASON_MAX_LENGTH = 20;
export const REPORT_CUSTOM_REASON_MAX_LENGTH = 200;

export const DEFAULT_REPORT_REASONS: string[] = [
  '广告引流',
  '辱骂骚扰',
  '色情低俗',
  '违法诈骗',
  '人身攻击',
  REPORT_CUSTOM_REASON_LABEL,
];

function ensureCustomReason(list: string[]): string[] {
  if (list.includes(REPORT_CUSTOM_REASON_LABEL)) return list;
  const next = list.slice(0, REPORT_REASONS_MAX_COUNT - 1);
  next.push(REPORT_CUSTOM_REASON_LABEL);
  return next;
}

/** 读取路径：宽松归一化，脏值/空值回退默认内置原因 */
export function normalizeReportReasons(value: unknown): string[] {
  let raw: unknown = value;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  if (!Array.isArray(raw)) return [...DEFAULT_REPORT_REASONS];
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > REPORT_REASON_MAX_LENGTH || seen.has(trimmed)) continue;
    seen.add(trimmed);
    list.push(trimmed);
    if (list.length >= REPORT_REASONS_MAX_COUNT) break;
  }
  if (list.length === 0) return [...DEFAULT_REPORT_REASONS];
  return ensureCustomReason(list);
}

/** 管理端写入路径：严格校验，非法直接 40003 */
export function validateReportReasonsInput(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new BizException(40003, '举报原因列表格式错误', HttpStatus.BAD_REQUEST);
  }
  if (value.length === 0) {
    throw new BizException(40003, '举报原因列表不能为空', HttpStatus.BAD_REQUEST);
  }
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new BizException(40003, '举报原因必须为字符串', HttpStatus.BAD_REQUEST);
    }
    const trimmed = item.trim();
    if (!trimmed) {
      throw new BizException(40003, '举报原因不能为空', HttpStatus.BAD_REQUEST);
    }
    if (trimmed.length > REPORT_REASON_MAX_LENGTH) {
      throw new BizException(
        40003,
        `举报原因最多 ${REPORT_REASON_MAX_LENGTH} 字`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (seen.has(trimmed)) {
      throw new BizException(40003, `举报原因重复：${trimmed}`, HttpStatus.BAD_REQUEST);
    }
    seen.add(trimmed);
    list.push(trimmed);
    if (list.length > REPORT_REASONS_MAX_COUNT) {
      throw new BizException(
        40003,
        `举报原因最多 ${REPORT_REASONS_MAX_COUNT} 项`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }
  return ensureCustomReason(list);
}

/**
 * 将举报入参解析为最终落库的 reason 文本：
 * - 自定义输入优先（「其他」手填）；
 * - 内置原因必须命中后台配置列表，否则 40003；
 * - 旧 reason 自由文本兼容；都没填返回 undefined，由各业务保持原有默认文案。
 */
export function resolveReportReasonInput(
  input: Pick<ReportDto, 'reason' | 'reasonId' | 'customReason'> | undefined,
  reasons: string[],
): string | undefined {
  const customReason = input?.customReason?.trim() ?? '';
  const reasonId = input?.reasonId?.trim() ?? '';
  const reason = input?.reason?.trim() ?? '';
  if (customReason) {
    if (customReason.length > REPORT_CUSTOM_REASON_MAX_LENGTH) {
      throw new BizException(
        40003,
        `自定义举报原因最多 ${REPORT_CUSTOM_REASON_MAX_LENGTH} 字`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return customReason;
  }
  if (reasonId) {
    if (!reasons.includes(reasonId)) {
      throw new BizException(40003, '举报原因无效，请重新选择', HttpStatus.BAD_REQUEST);
    }
    if (reasonId === REPORT_CUSTOM_REASON_LABEL) {
      throw new BizException(40003, '请填写具体举报原因', HttpStatus.BAD_REQUEST);
    }
    return reasonId;
  }
  if (reason) {
    if (reason.length > REPORT_CUSTOM_REASON_MAX_LENGTH) {
      throw new BizException(
        40003,
        `举报原因最多 ${REPORT_CUSTOM_REASON_MAX_LENGTH} 字`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return reason;
  }
  return undefined;
}
