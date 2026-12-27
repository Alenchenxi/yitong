-- P24-10 树洞评论互动（二级回复 / 图片 / 软删 / 举报关联）
-- AlterTable
ALTER TABLE "anon_comments" ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "parent_id" TEXT,
ADD COLUMN     "reply_to_anon_id" TEXT;

-- CreateIndex
CREATE INDEX "anon_comments_post_id_parent_id_created_at_idx" ON "anon_comments"("post_id", "parent_id", "created_at");
