-- P0-31 帖子互动扩展：投票（仅表白墙实名帖）。
-- DDL 由 `npx prisma migrate diff --from-schema-datasource --to-schema-datamodel --script` 生成
-- （migrate dev 交互模式会卡，禁用；先例见 20261217230000_banner_target_type / 20261218100000_post_peizhen_info）。
-- 新增两表，无存量数据回填：
--   post_votes        投票主体（post_id 唯一 = 一帖一投票；options 文案数组；expire_at 可空）
--   post_vote_records 投票记录（post_id+user_id 唯一 = 一人一票；option_index 指向 options 下标）
-- 状态不落列：过期态由 expireAt 与当前时间派生，无定时任务。

-- CreateTable
CREATE TABLE "post_votes" (
    "id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "options" TEXT[],
    "expire_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_vote_records" (
    "id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "option_index" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_vote_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "post_votes_post_id_key" ON "post_votes"("post_id");

-- CreateIndex
CREATE INDEX "post_votes_expire_at_idx" ON "post_votes"("expire_at");

-- CreateIndex
CREATE INDEX "post_vote_records_post_id_option_index_idx" ON "post_vote_records"("post_id", "option_index");

-- CreateIndex
CREATE UNIQUE INDEX "post_vote_records_post_id_user_id_key" ON "post_vote_records"("post_id", "user_id");

-- AddForeignKey
ALTER TABLE "post_votes" ADD CONSTRAINT "post_votes_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_vote_records" ADD CONSTRAINT "post_vote_records_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "post_votes"("post_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_vote_records" ADD CONSTRAINT "post_vote_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
