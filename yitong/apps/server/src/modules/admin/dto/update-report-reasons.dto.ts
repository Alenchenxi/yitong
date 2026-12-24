import { IsArray } from 'class-validator';

// P13 举报原因配置更新：reasons 为字符串数组（服务端统一 trim/去重/长度/上限校验）
export class UpdateReportReasonsDto {
  @IsArray()
  reasons!: unknown[];
}
