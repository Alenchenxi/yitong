-- P22-04 跑腿悬赏：发布结构化跑腿单 / 支付托管（PaymentOrder.scene=ERRAND）/ 跑者入驻 / 地址簿 / 钱包提现

-- AlterEnum: PayScene 增加 ERRAND（发单支付托管复用 PaymentOrder）
ALTER TYPE "PayScene" ADD VALUE IF NOT EXISTS 'ERRAND';

-- CreateEnum
CREATE TYPE "ErrandType" AS ENUM ('ERRAND', 'HELP');

-- CreateEnum
CREATE TYPE "ErrandState" AS ENUM ('PENDING_PAY', 'WAITING_TAKE', 'WAITING_PICKUP', 'DELIVERING', 'WAITING_CONFIRM', 'COMPLETED', 'CANCELLED', 'CLOSE_AUDIT');

-- CreateEnum
CREATE TYPE "ErrandRunnerStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'DISABLED');

-- CreateEnum
CREATE TYPE "ErrandWalletLogType" AS ENUM ('INCOME', 'WITHDRAW', 'REFUND', 'ADJUST');

-- CreateEnum
CREATE TYPE "ErrandWalletLogStatus" AS ENUM ('SUCCESS', 'PROCESSING', 'FAILED');

-- AlterTable: PaymentOrder 关联跑腿订单
ALTER TABLE "payment_orders" ADD COLUMN IF NOT EXISTS "errand_order_id" TEXT;

-- CreateTable: 跑者入驻
CREATE TABLE "errand_runners" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "real_name" TEXT NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "student_no" TEXT,
    "status" "ErrandRunnerStatus" NOT NULL DEFAULT 'APPROVED',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "agreement_version" TEXT NOT NULL,
    "agreed_at" TIMESTAMP(3) NOT NULL,
    "review_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "errand_runners_pkey" PRIMARY KEY ("id")
);

-- CreateTable: 地址簿
CREATE TABLE "errand_addresses" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "gender" INTEGER NOT NULL DEFAULT 0,
    "phone" VARCHAR(20) NOT NULL,
    "address_name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "latitude" DECIMAL(10,6),
    "longitude" DECIMAL(9,6),
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "errand_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable: 跑腿订单
CREATE TABLE "errand_orders" (
    "id" TEXT NOT NULL,
    "order_no" TEXT NOT NULL,
    "type" "ErrandType" NOT NULL,
    "state" "ErrandState" NOT NULL DEFAULT 'PENDING_PAY',
    "author_id" TEXT NOT NULL,
    "runner_id" TEXT,
    "cargo" JSONB,
    "start_point" JSONB,
    "end_point" JSONB,
    "delivery_requirement" JSONB,
    "bounty" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "pricing" JSONB,
    "amount" DECIMAL(10,2) NOT NULL,
    "runner_income" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "remark" TEXT,
    "private_info" JSONB,
    "summary" TEXT NOT NULL DEFAULT '',
    "expired_hour" INTEGER NOT NULL DEFAULT 1,
    "expire_at" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "taken_at" TIMESTAMP(3),
    "pick_up_image" TEXT,
    "pick_up_time" TIMESTAMP(3),
    "delivery_image" TEXT,
    "delivery_time" TIMESTAMP(3),
    "finish_time" TIMESTAMP(3),
    "cancel_time" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "close_reason" TEXT,
    "close_image" TEXT,
    "close_prev_state" "ErrandState",
    "closed_by" TEXT,
    "close_review_note" TEXT,
    "payment_order_id" TEXT,
    "settled" BOOLEAN NOT NULL DEFAULT false,
    "settled_at" TIMESTAMP(3),
    "taken_down_at" TIMESTAMP(3),
    "taken_down_by" TEXT,
    "taken_down_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "errand_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable: 跑者钱包
CREATE TABLE "errand_wallets" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total_income" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "errand_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable: 钱包流水
CREATE TABLE "errand_wallet_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" "ErrandWalletLogType" NOT NULL,
    "status" "ErrandWalletLogStatus" NOT NULL DEFAULT 'SUCCESS',
    "amount" DECIMAL(12,2) NOT NULL,
    "balance_after" DECIMAL(12,2) NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "ref_type" TEXT,
    "ref_id" TEXT,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "errand_wallet_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "payment_orders_errand_order_id_idx" ON "payment_orders"("errand_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "errand_runners_user_id_key" ON "errand_runners"("user_id");

-- CreateIndex
CREATE INDEX "errand_runners_status_enabled_idx" ON "errand_runners"("status", "enabled");

-- CreateIndex
CREATE INDEX "errand_addresses_user_id_is_default_idx" ON "errand_addresses"("user_id", "is_default");

-- CreateIndex
CREATE UNIQUE INDEX "errand_orders_order_no_key" ON "errand_orders"("order_no");

-- CreateIndex
CREATE UNIQUE INDEX "errand_orders_payment_order_id_key" ON "errand_orders"("payment_order_id");

-- CreateIndex
CREATE INDEX "errand_orders_state_expire_at_idx" ON "errand_orders"("state", "expire_at");

-- CreateIndex
CREATE INDEX "errand_orders_author_id_state_created_at_idx" ON "errand_orders"("author_id", "state", "created_at");

-- CreateIndex
CREATE INDEX "errand_orders_runner_id_state_created_at_idx" ON "errand_orders"("runner_id", "state", "created_at");

-- CreateIndex
CREATE INDEX "errand_orders_type_state_created_at_idx" ON "errand_orders"("type", "state", "created_at");

-- CreateIndex
CREATE INDEX "errand_orders_created_at_idx" ON "errand_orders"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "errand_wallets_user_id_key" ON "errand_wallets"("user_id");

-- CreateIndex
CREATE INDEX "errand_wallet_logs_user_id_created_at_idx" ON "errand_wallet_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "errand_wallet_logs_user_id_type_idx" ON "errand_wallet_logs"("user_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "errand_wallet_logs_idempotency_key_key" ON "errand_wallet_logs"("idempotency_key");
