-- P0-29 Banner 三类跳转：targetType（PAGE / MINI_PROGRAM / H5，默认 PAGE）+ appId（仅 MINI_PROGRAM 用）
-- DDL 由 `npx prisma migrate diff --from-schema-datasource --to-schema-datamodel` 生成（migrate dev 交互模式会卡，禁用），
-- 存量行 targetType 落 DEFAULT 'PAGE'（沿用原 linkUrl 站内跳转语义），无数据回填。

-- CreateEnum
CREATE TYPE "BannerTargetType" AS ENUM ('PAGE', 'MINI_PROGRAM', 'H5');

-- AlterTable
ALTER TABLE "banners" ADD COLUMN     "app_id" TEXT,
ADD COLUMN     "target_type" "BannerTargetType" NOT NULL DEFAULT 'PAGE';
