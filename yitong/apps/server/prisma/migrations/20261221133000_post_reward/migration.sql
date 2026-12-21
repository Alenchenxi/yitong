-- AlterEnum
ALTER TYPE "PayScene" ADD VALUE 'POST_REWARD';

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "reward_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "reward_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "reward_plans" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reward_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_rewards" (
    "id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "reward_plan_code" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "payment_order_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reward_plans_code_key" ON "reward_plans"("code");

-- CreateIndex
CREATE UNIQUE INDEX "post_rewards_payment_order_id_key" ON "post_rewards"("payment_order_id");

-- CreateIndex
CREATE INDEX "post_rewards_post_id_created_at_idx" ON "post_rewards"("post_id", "created_at");

-- AddForeignKey
ALTER TABLE "post_rewards" ADD CONSTRAINT "post_rewards_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_rewards" ADD CONSTRAINT "post_rewards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

