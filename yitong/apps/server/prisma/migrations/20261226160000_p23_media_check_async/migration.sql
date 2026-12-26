-- P23-06 微信 mediaCheckAsync v2 异步媒体审核任务表（内部审核表，匿名业务表不落 uid/openid）

-- CreateEnum
CREATE TYPE "MediaCheckStatus" AS ENUM ('PENDING', 'APPROVED', 'RISKY', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "MediaCheckType" AS ENUM ('image', 'voice');

-- CreateTable
CREATE TABLE "media_check_tasks" (
    "id" TEXT NOT NULL,
    "trace_id" TEXT NOT NULL,
    "type" "MediaCheckType" NOT NULL DEFAULT 'image',
    "openid" TEXT NOT NULL,
    "url" TEXT,
    "media_url" TEXT NOT NULL,
    "status" "MediaCheckStatus" NOT NULL DEFAULT 'PENDING',
    "suggest" TEXT,
    "errno" INTEGER,
    "result" JSONB,
    "biz_type" TEXT NOT NULL,
    "biz_id" TEXT NOT NULL,
    "owner_openid" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "expire_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_check_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_check_tasks_trace_id_key" ON "media_check_tasks"("trace_id");

-- CreateIndex
CREATE INDEX "media_check_tasks_biz_type_biz_id_idx" ON "media_check_tasks"("biz_type", "biz_id");

-- CreateIndex
CREATE INDEX "media_check_tasks_status_expire_at_idx" ON "media_check_tasks"("status", "expire_at");
