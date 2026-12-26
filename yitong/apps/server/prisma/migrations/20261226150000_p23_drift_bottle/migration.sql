-- P23-04 校园漂流瓶 + 匹配池（全匿名：仅 anon_id / picker_anon_id，0 真实 uid 字段）
-- 瓶聊复用现有 chat_matches / chat_messages / chat_sessions（from_id / to_id 均为 anonId）

-- CreateEnum
CREATE TYPE "DriftBottleStatus" AS ENUM ('ACTIVE', 'TAKEDOWN', 'DELETED');

-- CreateEnum
CREATE TYPE "DriftBottlePickAction" AS ENUM ('PICKED', 'RETURNED', 'KEPT', 'REPORTED');

-- CreateTable: 漂流瓶
CREATE TABLE "drift_bottles" (
    "id" TEXT NOT NULL,
    "anon_id" TEXT NOT NULL,
    "channel" INTEGER NOT NULL DEFAULT 1,
    "content" TEXT NOT NULL,
    "image_url" TEXT,
    "status" "DriftBottleStatus" NOT NULL DEFAULT 'ACTIVE',
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drift_bottles_pkey" PRIMARY KEY ("id")
);

-- CreateTable: 捞瓶记录（排除已捞 / 承载 扔回/收下/举报 状态）
CREATE TABLE "drift_bottle_picks" (
    "id" TEXT NOT NULL,
    "bottle_id" TEXT NOT NULL,
    "picker_anon_id" TEXT NOT NULL,
    "action" "DriftBottlePickAction" NOT NULL DEFAULT 'PICKED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drift_bottle_picks_pkey" PRIMARY KEY ("id")
);

-- CreateTable: 匹配池（资料卡快照，仅 anonId）
CREATE TABLE "bottle_match_pools" (
    "id" TEXT NOT NULL,
    "anon_id" TEXT NOT NULL,
    "is_in_pool" BOOLEAN NOT NULL DEFAULT false,
    "gender" TEXT,
    "school" TEXT,
    "mbti" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bottle_match_pools_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "drift_bottles_anon_id_created_at_idx" ON "drift_bottles"("anon_id", "created_at");

-- CreateIndex
CREATE INDEX "drift_bottles_channel_status_created_at_idx" ON "drift_bottles"("channel", "status", "created_at");

-- CreateIndex
CREATE INDEX "drift_bottles_status_created_at_idx" ON "drift_bottles"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "drift_bottle_picks_bottle_id_picker_anon_id_key" ON "drift_bottle_picks"("bottle_id", "picker_anon_id");

-- CreateIndex
CREATE INDEX "drift_bottle_picks_picker_anon_id_created_at_idx" ON "drift_bottle_picks"("picker_anon_id", "created_at");

-- CreateIndex
CREATE INDEX "drift_bottle_picks_action_idx" ON "drift_bottle_picks"("action");

-- CreateIndex
CREATE UNIQUE INDEX "bottle_match_pools_anon_id_key" ON "bottle_match_pools"("anon_id");

-- CreateIndex
CREATE INDEX "bottle_match_pools_is_in_pool_updated_at_idx" ON "bottle_match_pools"("is_in_pool", "updated_at");

-- AddForeignKey
ALTER TABLE "drift_bottle_picks" ADD CONSTRAINT "drift_bottle_picks_bottle_id_fkey" FOREIGN KEY ("bottle_id") REFERENCES "drift_bottles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
