-- P14 分享单页模式 + 分享计数：Post 增加分享次数
ALTER TABLE "posts" ADD COLUMN "share_count" INTEGER NOT NULL DEFAULT 0;
