-- P3 发帖器对齐（DuoRelease）：开放评论 + 投票扩展（选项图 / 多选 / 有效期）
-- 手工迁移（migrate dev 交互会卡，禁用；先例见 20261218100000_post_peizhen_info / 20261222120000_post_vote_title）
-- 存量数据均有默认值，无需回填。

-- 帖子开放评论开关（默认开放；false = 作者关闭评论，服务端拦截新评论）
ALTER TABLE "posts" ADD COLUMN "allow_comment" BOOLEAN NOT NULL DEFAULT true;

-- 投票选项图（与 options 下标对齐；空串 = 该选项无图）与投票类型（1 单选 / 2 多选，存量默认单选）
ALTER TABLE "post_votes" ADD COLUMN "option_images" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "post_votes" ADD COLUMN "type" INTEGER NOT NULL DEFAULT 1;

-- 投票记录：由 (post_id, user_id) 唯一改为 (post_id, user_id, option_index) 唯一（多选一次提交写多条）
DROP INDEX "post_vote_records_post_id_user_id_key";
CREATE UNIQUE INDEX "post_vote_records_post_id_user_id_option_index_key" ON "post_vote_records"("post_id", "user_id", "option_index");
CREATE INDEX "post_vote_records_post_id_user_id_idx" ON "post_vote_records"("post_id", "user_id");