-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "ever_top3_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "posts_ever_top3_at_idx" ON "posts"("ever_top3_at");
