-- P26 树洞匿名评论赞赏（anon_comment_rewards，仅 anonId，0 真实 uid/openid）

-- CreateTable
CREATE TABLE "anon_comment_rewards" (
    "id" TEXT NOT NULL,
    "comment_id" TEXT NOT NULL,
    "payer_anon_id" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "request_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anon_comment_rewards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "anon_comment_rewards_comment_id_payer_anon_id_request_id_key" ON "anon_comment_rewards"("comment_id", "payer_anon_id", "request_id");
CREATE INDEX "anon_comment_rewards_comment_id_created_at_idx" ON "anon_comment_rewards"("comment_id", "created_at");
CREATE INDEX "anon_comment_rewards_payer_anon_id_created_at_idx" ON "anon_comment_rewards"("payer_anon_id", "created_at");

-- AddForeignKey
ALTER TABLE "anon_comment_rewards" ADD CONSTRAINT "anon_comment_rewards_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "anon_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
