import { IsIn } from 'class-validator';

// P22 W2 闲置交易：作者标记已售出 / 重新上架（仅闲置交易分区帖子可标记）
export const TRADE_STATUS_VALUES = ['ON_SALE', 'SOLD'] as const;
export type TradeStatusValue = (typeof TRADE_STATUS_VALUES)[number];

export class UpdateTradeStatusDto {
  @IsIn(TRADE_STATUS_VALUES)
  status!: TradeStatusValue;
}
