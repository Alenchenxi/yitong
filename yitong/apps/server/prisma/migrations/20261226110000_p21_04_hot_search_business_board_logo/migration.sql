-- P21-04 热搜商业词标记 + 版块 logo

-- AlterTable
ALTER TABLE "boards" ADD COLUMN "logo" TEXT;

-- AlterTable
ALTER TABLE "hot_searches" ADD COLUMN "is_business" BOOLEAN NOT NULL DEFAULT false;
