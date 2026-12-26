-- P22 W2 闲置交易（纯信息发布、线下交易）：Post 加可选交易状态 trade_status。
-- 手工迁移（migrate dev 交互模式会卡，禁用；先例见 20261218100000_post_peizhen_info /
-- 20261226110000_p21_04_hot_search_business_board_logo）。
-- 新增枚举 TradeStatus('ON_SALE','SOLD') + posts.trade_status 可空列（存量帖默认 NULL 兼容，
-- 前端将 NULL 视为「在售」；非闲置交易分区帖子恒 NULL）+ (board_id, trade_status) 组合索引。

-- CreateEnum
CREATE TYPE "TradeStatus" AS ENUM ('ON_SALE', 'SOLD');

-- AlterTable
ALTER TABLE "posts" ADD COLUMN "trade_status" "TradeStatus";

-- CreateIndex
CREATE INDEX "posts_board_id_trade_status_idx" ON "posts"("board_id", "trade_status");
