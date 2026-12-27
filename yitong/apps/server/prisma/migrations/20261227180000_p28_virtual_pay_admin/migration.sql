-- P28 虚拟支付档位管理端配置 + XPAY 道具自动同步：漂流瓶充值套餐（BottleRechargePackage）
-- 与会员档位（VipPlan）补齐与 pricing_config / boost_plans 同构的 XPAY 同步状态字段（xpay_product_id 已有）。

-- AlterTable
ALTER TABLE "bottle_recharge_packages" ADD COLUMN "xpay_prop_status" TEXT,
ADD COLUMN "xpay_sync_step" TEXT,
ADD COLUMN "xpay_sync_started_at" TIMESTAMP(3),
ADD COLUMN "xpay_published_at" TIMESTAMP(3),
ADD COLUMN "xpay_sync_error" TEXT;

-- AlterTable
ALTER TABLE "vip_plans" ADD COLUMN "xpay_prop_status" TEXT,
ADD COLUMN "xpay_sync_step" TEXT,
ADD COLUMN "xpay_sync_started_at" TIMESTAMP(3),
ADD COLUMN "xpay_published_at" TIMESTAMP(3),
ADD COLUMN "xpay_sync_error" TEXT;
