import { request } from './request';

// P13 举报原因配置：后台 AppConfig report.reasons 下发，拉取失败/为空时回退内置列表。
export const REPORT_CUSTOM_REASON_LABEL = '其他';

export const FALLBACK_REPORT_REASONS: string[] = [
  '广告引流',
  '辱骂骚扰',
  '色情低俗',
  '违法诈骗',
  '人身攻击',
  REPORT_CUSTOM_REASON_LABEL,
];

export interface ReportReasonPayload {
  reasonId?: string;
  customReason?: string;
}

export interface ReportSubmitDetail {
  reasonId: string;
  customReason?: string;
}

export interface ReportSheetInstance {
  open(options?: { title?: string }): Promise<void> | void;
  close(): void;
}

interface ReportReasonsResponse {
  reasons: string[];
}

export function fetchReportReasons(): Promise<string[]> {
  return request<ReportReasonsResponse>({
    url: '/app-config/report-reasons',
    data: { cacheBust: Date.now() },
    header: { 'Cache-Control': 'no-cache' },
    silent: true,
  })
    .then((res) =>
      Array.isArray(res.reasons) && res.reasons.length > 0
        ? res.reasons
        : [...FALLBACK_REPORT_REASONS],
    )
    .catch(() => [...FALLBACK_REPORT_REASONS]);
}

export function toReportPayload(detail: { reasonId?: string; customReason?: string } | undefined): Record<string, unknown> {
  const reasonId = detail?.reasonId?.trim() ?? '';
  const customReason = detail?.customReason?.trim() ?? '';
  return {
    ...(reasonId ? { reasonId } : {}),
    ...(customReason ? { customReason } : {}),
  };
}
