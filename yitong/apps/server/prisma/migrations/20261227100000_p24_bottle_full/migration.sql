-- P24-03 漂流瓶完整版：钱包/充值包/匹配状态机/秋波暗号/付费掉马解冻
-- 匿名红线：drift_bottle_match_records / bottle_chat_unlocks / qiubo_messages 只含 anonId，无真实 uid 列；
-- bottle_wallets / bottle_wallet_logs / qiubo_codes 归属表可含 user_id（仅服务端关联，接口不返回）。

-- AlterEnum
ALTER TYPE "PayScene" ADD VALUE 'BOTTLE_RECHARGE';

-- AlterTable
ALTER TABLE "payment_orders" ADD COLUMN "bottle_package_code" TEXT;

-- CreateEnum
CREATE TYPE "BottleWalletAsset" AS ENUM ('BEAN', 'FLY_CARD');

-- CreateEnum
CREATE TYPE "BottleWalletSource" AS ENUM ('RECHARGE', 'TASK_REWARD', 'MATCH_COST', 'MATCH_EXPAND', 'FLY_EXCHANGE', 'QIU_BO_SEND', 'QIU_BO_GUESS', 'PERPETUATE_UNLOCK', 'TEMP_EXPIRE', 'REFUND', 'ADMIN_ADJUST');

-- CreateEnum
CREATE TYPE "BottlePackageKind" AS ENUM ('BEAN', 'FLY_CARD', 'VIP');

-- CreateEnum
CREATE TYPE "BottleMatchState" AS ENUM ('INIT', 'SEARCHING', 'MATCHED', 'FAILED', 'ABORTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "QiuBoMessageStatus" AS ENUM ('ACTIVE', 'READ', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "BottleChatUnlockStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "bottle_wallets" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "bean_perm" INTEGER NOT NULL DEFAULT 0,
    "bean_temp" INTEGER NOT NULL DEFAULT 0,
    "temp_expire_at" TIMESTAMP(3),
    "fly_card" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bottle_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bottle_wallet_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "asset" "BottleWalletAsset" NOT NULL DEFAULT 'BEAN',
    "delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "source" "BottleWalletSource" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "ref_type" TEXT,
    "ref_id" TEXT,
    "remark" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bottle_wallet_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bottle_recharge_packages" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "BottlePackageKind" NOT NULL DEFAULT 'BEAN',
    "price" DECIMAL(10,2) NOT NULL,
    "beans" INTEGER NOT NULL DEFAULT 0,
    "temp_beans" INTEGER NOT NULL DEFAULT 0,
    "fly_cards" INTEGER NOT NULL DEFAULT 0,
    "vip_days" INTEGER NOT NULL DEFAULT 0,
    "bonus_beans" INTEGER NOT NULL DEFAULT 0,
    "xpay_product_id" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bottle_recharge_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drift_bottle_match_records" (
    "id" TEXT NOT NULL,
    "anon_id" TEXT NOT NULL,
    "gender" TEXT,
    "target_group_id" TEXT,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "state" "BottleMatchState" NOT NULL DEFAULT 'INIT',
    "peer_anon_id" TEXT,
    "expanded" BOOLEAN NOT NULL DEFAULT false,
    "used_free" BOOLEAN NOT NULL DEFAULT false,
    "cost_beans" INTEGER NOT NULL DEFAULT 0,
    "request_id" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drift_bottle_match_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qiubo_codes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "enroll_year" INTEGER NOT NULL,
    "initials" TEXT NOT NULL,
    "gender_tag" TEXT NOT NULL,
    "guess_count" INTEGER NOT NULL DEFAULT 0,
    "applaud_count" INTEGER NOT NULL DEFAULT 0,
    "send_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qiubo_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qiubo_messages" (
    "id" TEXT NOT NULL,
    "to_anon_id" TEXT NOT NULL,
    "from_anon_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "status" "QiuBoMessageStatus" NOT NULL DEFAULT 'ACTIVE',
    "request_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qiubo_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qiubo_applauds" (
    "id" TEXT NOT NULL,
    "from_user_id" TEXT NOT NULL,
    "to_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qiubo_applauds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qiubo_guess_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "matched" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qiubo_guess_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bottle_chat_unlocks" (
    "id" TEXT NOT NULL,
    "pair_key" TEXT NOT NULL,
    "requester_anon_id" TEXT NOT NULL,
    "status" "BottleChatUnlockStatus" NOT NULL DEFAULT 'PENDING',
    "last_request_at" TIMESTAMP(3),
    "unlocked_at" TIMESTAMP(3),
    "expire_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bottle_chat_unlocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bottle_wallets_user_id_key" ON "bottle_wallets"("user_id");
CREATE UNIQUE INDEX "bottle_wallet_logs_idempotency_key_key" ON "bottle_wallet_logs"("idempotency_key");
CREATE INDEX "bottle_wallet_logs_user_id_created_at_idx" ON "bottle_wallet_logs"("user_id", "created_at");
CREATE INDEX "bottle_wallet_logs_user_id_source_idx" ON "bottle_wallet_logs"("user_id", "source");
CREATE UNIQUE INDEX "bottle_recharge_packages_code_key" ON "bottle_recharge_packages"("code");
CREATE UNIQUE INDEX "drift_bottle_match_records_anon_id_request_id_key" ON "drift_bottle_match_records"("anon_id", "request_id");
CREATE INDEX "drift_bottle_match_records_anon_id_created_at_idx" ON "drift_bottle_match_records"("anon_id", "created_at");
CREATE INDEX "drift_bottle_match_records_state_expires_at_idx" ON "drift_bottle_match_records"("state", "expires_at");
CREATE UNIQUE INDEX "qiubo_codes_user_id_key" ON "qiubo_codes"("user_id");
CREATE UNIQUE INDEX "qiubo_codes_code_key" ON "qiubo_codes"("code");
CREATE INDEX "qiubo_codes_code_idx" ON "qiubo_codes"("code");
CREATE UNIQUE INDEX "qiubo_messages_from_anon_id_request_id_key" ON "qiubo_messages"("from_anon_id", "request_id");
CREATE INDEX "qiubo_messages_to_anon_id_status_created_at_idx" ON "qiubo_messages"("to_anon_id", "status", "created_at");
CREATE INDEX "qiubo_messages_from_anon_id_created_at_idx" ON "qiubo_messages"("from_anon_id", "created_at");
CREATE UNIQUE INDEX "qiubo_applauds_from_user_id_to_user_id_key" ON "qiubo_applauds"("from_user_id", "to_user_id");
CREATE INDEX "qiubo_applauds_to_user_id_idx" ON "qiubo_applauds"("to_user_id");
CREATE INDEX "qiubo_guess_logs_user_id_created_at_idx" ON "qiubo_guess_logs"("user_id", "created_at");
CREATE UNIQUE INDEX "bottle_chat_unlocks_pair_key_key" ON "bottle_chat_unlocks"("pair_key");
CREATE INDEX "bottle_chat_unlocks_status_expire_at_idx" ON "bottle_chat_unlocks"("status", "expire_at");

-- AddForeignKey
ALTER TABLE "bottle_wallets" ADD CONSTRAINT "bottle_wallets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bottle_wallet_logs" ADD CONSTRAINT "bottle_wallet_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "qiubo_codes" ADD CONSTRAINT "qiubo_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed 默认充值套餐（豆档位 / 含会员 / 飞行卡；价格服务端算，不信前端）
INSERT INTO "bottle_recharge_packages" ("id", "code", "name", "kind", "price", "beans", "temp_beans", "fly_cards", "vip_days", "bonus_beans", "sort_order", "enabled", "created_at", "updated_at") VALUES
('pkg_bean_1', 'BEAN_1', '10 校园豆', 'BEAN', 1.00, 10, 0, 0, 0, 0, 10, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('pkg_bean_6', 'BEAN_6', '60 校园豆', 'BEAN', 6.00, 60, 0, 0, 0, 0, 20, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('pkg_bean_30', 'BEAN_30', '300 校园豆', 'BEAN', 30.00, 300, 0, 0, 0, 0, 30, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('pkg_bean_98', 'BEAN_98', '1100 校园豆（加赠 120）', 'BEAN', 98.00, 980, 0, 0, 0, 120, 40, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('pkg_bean_temp_6', 'BEAN_TEMP_6', '80 限时豆（次日 4:00 过期）', 'BEAN', 6.00, 0, 80, 0, 0, 0, 50, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('pkg_vip_month', 'VIP_MONTH', '月卡会员 +300 豆', 'VIP', 30.00, 300, 0, 0, 30, 0, 60, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('pkg_vip_year', 'VIP_YEAR', '年卡会员 365 天 +3650 豆', 'VIP', 365.00, 3650, 0, 0, 365, 0, 70, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('pkg_fly_1', 'FLY_CARD_1', '飞行卡 1 张', 'FLY_CARD', 6.00, 0, 0, 1, 0, 0, 80, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('pkg_fly_5', 'FLY_CARD_5', '飞行卡 5 张', 'FLY_CARD', 25.00, 0, 0, 5, 0, 0, 90, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
