-- P0-26 用户资料扩展：个人介绍/相册/个性标签

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "introduction" TEXT,
ADD COLUMN     "photos" JSONB DEFAULT '[]',
ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];
