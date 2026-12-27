-- P24 树洞开放评论 + 匿名帖赞赏（allow_comment + anon_post_rewards）

-- AlterTable
ALTER TABLE "anonymous_posts" ADD COLUMN     "allow_comment" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "anon_post_rewards" (
    "id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "payer_anon_id" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "request_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anon_post_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "anon_post_rewards_post_id_payer_anon_id_request_id_key" ON "anon_post_rewards"("post_id", "payer_anon_id", "request_id");
CREATE INDEX "anon_post_rewards_post_id_created_at_idx" ON "anon_post_rewards"("post_id", "created_at");
CREATE INDEX "anon_post_rewards_payer_anon_id_created_at_idx" ON "anon_post_rewards"("payer_anon_id", "created_at");

-- AddForeignKey
ALTER TABLE "anon_post_rewards" ADD CONSTRAINT "anon_post_rewards_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "anonymous_posts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
