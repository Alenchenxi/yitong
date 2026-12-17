// P0-30 陪诊版块（信息发布版块）结构化字段常量与 VO 映射。
// 陪诊为纯信息发布（找同学陪同就医 / 自荐可接陪诊），不做接单、不做支付。
// 常量集中放这里，供 confession（写路径校验）/ square / board（读路径 VO 映射）三处共用。

/** 陪诊版块固定 ID（prisma/scripts/seed-boards.ts 种子基线；沿用 square 模块 bg_<group> 固定 id 先例） */
export const PEIZHEN_BOARD_ID = 'bd_qz_peizhen';

/** 需要的服务可选项（固定 5 项，写死与 duoduo 版块语义一致；后续运营化再迁配置） */
export const PEIZHEN_SERVICES = ['挂号', '取药', '陪同问诊', '取报告', '接送'] as const;

/** 单项服务最大个数 = 可选项总数（去重由写路径校验保证） */
export const PEIZHEN_SERVICES_MAX = PEIZHEN_SERVICES.length;

export interface PeizhenInfoInput {
  hospital?: string | null; // 就诊医院 ≤50
  visitDate?: string | null; // 就诊日期 YYYY-MM-DD
  visitTime?: string | null; // 就诊时间 HH:MM
  department?: string | null; // 科室 ≤30
  services?: string[] | null; // 需要的服务（PEIZHEN_SERVICES 子集）
  reward?: string | null; // 报酬 ≤30（如「面议」「100元/半天」）
}

export interface PeizhenInfoVo {
  hospital: string | null;
  visitDate: string | null;
  visitTime: string | null;
  department: string | null;
  services: string[];
  reward: string | null;
}

/**
 * 库内 Json → VO 安全映射：形态不符的字段静默置空（脏数据不炸读路径），
 * services 只保留合法枚举值（去重 + 保序）。
 */
export function toPeizhenInfoVo(value: unknown): PeizhenInfoVo | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const services = Array.isArray(o.services)
    ? PEIZHEN_SERVICES.filter((s) => (o.services as unknown[]).includes(s))
    : [];
  const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
  return {
    hospital: str(o.hospital),
    visitDate: str(o.visitDate),
    visitTime: str(o.visitTime),
    department: str(o.department),
    services,
    reward: str(o.reward),
  };
}

/** 就诊日期真实日历校验（YYYY-MM-DD 且为真实日期；格式由 DTO 正则先行保证） */
export function isValidVisitDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** 就诊时间校验（HH:MM 且时 0-23 / 分 0-59；格式由 DTO 正则先行保证） */
export function isValidVisitTime(v: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(v);
  if (!m) return false;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h >= 0 && h <= 23 && mi >= 0 && mi <= 59;
}
