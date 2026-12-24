-- P6 详情互动对齐：评论图片 + 评论软删（占位保留线程）
ALTER TABLE "comments" ADD COLUMN "image" TEXT;
ALTER TABLE "comments" ADD COLUMN "deleted_at" TIMESTAMP(3);
