-- P24-06 会员体系：PayScene.MEMBER_VIP + vip_plans + user_vip_cosmetics + payment_orders.vip_plan_code

-- AlterEnum
ALTER TYPE "PayScene" ADD VALUE 'MEMBER_VIP';

-- AlterTable
ALTER TABLE "payment_orders" ADD COLUMN "vip_plan_code" TEXT;

-- CreateTable
CREATE TABLE "vip_plans" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "bonus_beans" INTEGER NOT NULL DEFAULT 0,
    "tag" TEXT,
    "description" TEXT,
    "xpay_product_id" TEXT,
    "auto_renew" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vip_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_vip_cosmetics" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "skin_id" TEXT NOT NULL DEFAULT 'default',
    "avatar_frame" TEXT,
    "bubble_deco" TEXT,
    "title" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_vip_cosmetics_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vip_plans_code_key" ON "vip_plans"("code");
CREATE UNIQUE INDEX "user_vip_cosmetics_user_id_key" ON "user_vip_cosmetics"("user_id");

-- AddForeignKey
ALTER TABLE "user_vip_cosmetics" ADD CONSTRAINT "user_vip_cosmetics_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed 会员档位（与 P24-03 bottle_recharge_packages 的 VIP_MONTH / VIP_YEAR 价格/天数/赠豆保持一致）
INSERT INTO "vip_plans" ("id", "code", "name", "days", "price", "bonus_beans", "tag", "description", "auto_renew", "sort_order", "enabled", "created_at", "updated_at") VALUES
('vip_plan_month', 'VIP_MONTH', '月卡会员', 30, 30.00, 300, '热门', '30 天会员权益 + 300 校园豆', false, 10, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('vip_plan_quarter', 'VIP_QUARTER', '季卡会员', 90, 88.00, 900, '立省 2 元', '90 天会员权益 + 900 校园豆', false, 20, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
('vip_plan_year', 'VIP_YEAR', '年卡会员', 365, 365.00, 3650, '超值', '365 天会员权益 + 3650 校园豆', false, 30, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
