-- P25 会员连续包月/自动续费：自动续费签约合同 + 续费记录 + 续费订单标记
-- 保持现有 vip_plans 档位价格/天数/赠豆不变，仅开放自动续费选项（auto_renew=true）

-- CreateEnum
CREATE TYPE "MemberAutoRenewStatus" AS ENUM ('ACTIVE', 'CANCELLED', 'EXHAUSTED');

-- CreateEnum
CREATE TYPE "MemberRenewStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED');

-- AlterTable
ALTER TABLE "payment_orders" ADD COLUMN "auto_renew" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "renew_contract_id" TEXT,
ADD COLUMN "renew_record_id" TEXT;

-- CreateTable
CREATE TABLE "member_auto_renew_contracts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "plan_code" TEXT NOT NULL,
    "status" "MemberAutoRenewStatus" NOT NULL DEFAULT 'ACTIVE',
    "channel" TEXT NOT NULL DEFAULT 'WXPAY_CONTRACT',
    "contract_no" TEXT NOT NULL,
    "wx_contract_id" TEXT,
    "signed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "next_charge_at" TIMESTAMP(3),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMP(3),
    "last_failure_at" TIMESTAMP(3),
    "last_failure_reason" TEXT,
    "last_order_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_auto_renew_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_renew_records" (
    "id" TEXT NOT NULL,
    "contract_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "plan_code" TEXT NOT NULL,
    "cycle_key" TEXT NOT NULL,
    "order_id" TEXT,
    "amount" DECIMAL(10,2) NOT NULL,
    "status" "MemberRenewStatus" NOT NULL DEFAULT 'PENDING',
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "scheduled_for" TIMESTAMP(3) NOT NULL,
    "charged_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "failure_reason" TEXT,
    "next_retry_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_renew_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "member_auto_renew_contracts_user_id_key" ON "member_auto_renew_contracts"("user_id");
CREATE UNIQUE INDEX "member_auto_renew_contracts_contract_no_key" ON "member_auto_renew_contracts"("contract_no");
CREATE INDEX "member_auto_renew_contracts_status_next_charge_at_idx" ON "member_auto_renew_contracts"("status", "next_charge_at");
CREATE INDEX "member_auto_renew_contracts_status_next_retry_at_idx" ON "member_auto_renew_contracts"("status", "next_retry_at");
CREATE UNIQUE INDEX "member_renew_records_contract_id_cycle_key_key" ON "member_renew_records"("contract_id", "cycle_key");
CREATE INDEX "member_renew_records_status_next_retry_at_idx" ON "member_renew_records"("status", "next_retry_at");
CREATE INDEX "member_renew_records_user_id_created_at_idx" ON "member_renew_records"("user_id", "created_at");
CREATE INDEX "member_renew_records_order_id_idx" ON "member_renew_records"("order_id");
CREATE INDEX "payment_orders_renew_contract_id_idx" ON "payment_orders"("renew_contract_id");
CREATE INDEX "payment_orders_renew_record_id_idx" ON "payment_orders"("renew_record_id");

-- AddForeignKey
ALTER TABLE "member_auto_renew_contracts" ADD CONSTRAINT "member_auto_renew_contracts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "member_renew_records" ADD CONSTRAINT "member_renew_records_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "member_auto_renew_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "member_renew_records" ADD CONSTRAINT "member_renew_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 开放月/季/年卡自动续费选项（价格/天数/赠豆保持原值不变）
UPDATE "vip_plans" SET "auto_renew" = true, "updated_at" = CURRENT_TIMESTAMP WHERE "code" IN ('VIP_MONTH', 'VIP_QUARTER', 'VIP_YEAR');
