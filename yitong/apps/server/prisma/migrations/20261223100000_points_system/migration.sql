-- CreateEnum
CREATE TYPE "PointSource" AS ENUM (
    'INITIAL',
    'CHECKIN',
    'CHECKIN_STREAK_BONUS',
    'COMMENT',
    'SHARE',
    'BROWSE',
    'POST',
    'VOTE',
    'PROFILE',
    'FIRST_POST',
    'POST_REVOKE',
    'ADMIRE',
    'ADMIRE_INCOME',
    'PARTY',
    'ADJUST'
);

-- CreateTable
CREATE TABLE "point_accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 100,
    "checkin_streak" INTEGER NOT NULL DEFAULT 0,
    "last_checkin_date" DATE,
    "makeup_cards" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "point_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "point_ledgers" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "source" "PointSource" NOT NULL,
    "delta" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "stat_date" DATE NOT NULL,
    "biz_type" TEXT,
    "biz_id" TEXT,
    "remark" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "point_ledgers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "point_checkins" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "checkin_date" DATE NOT NULL,
    "streak_day" INTEGER NOT NULL DEFAULT 0,
    "reward" INTEGER NOT NULL DEFAULT 0,
    "is_makeup" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "point_checkins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "point_post_views" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "stat_date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "point_post_views_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "point_accounts_user_id_key" ON "point_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "point_ledgers_idempotency_key_key" ON "point_ledgers"("idempotency_key");

-- CreateIndex
CREATE INDEX "point_ledgers_user_id_created_at_idx" ON "point_ledgers"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "point_ledgers_user_id_stat_date_idx" ON "point_ledgers"("user_id", "stat_date");

-- CreateIndex
CREATE INDEX "point_ledgers_biz_type_biz_id_idx" ON "point_ledgers"("biz_type", "biz_id");

-- CreateIndex
CREATE INDEX "point_ledgers_source_idx" ON "point_ledgers"("source");

-- CreateIndex
CREATE UNIQUE INDEX "point_checkins_user_id_checkin_date_key" ON "point_checkins"("user_id", "checkin_date");

-- CreateIndex
CREATE INDEX "point_post_views_user_id_stat_date_idx" ON "point_post_views"("user_id", "stat_date");

-- CreateIndex
CREATE UNIQUE INDEX "point_post_views_user_id_post_id_stat_date_key" ON "point_post_views"("user_id", "post_id", "stat_date");

-- AddForeignKey
ALTER TABLE "point_accounts" ADD CONSTRAINT "point_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "point_ledgers" ADD CONSTRAINT "point_ledgers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "point_checkins" ADD CONSTRAINT "point_checkins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "point_post_views" ADD CONSTRAINT "point_post_views_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 人品余额非负（不透支；服务端同样用条件 updateMany 兜底）
ALTER TABLE "point_accounts" ADD CONSTRAINT "point_accounts_balance_non_negative" CHECK ("balance" >= 0);

-- 存量用户回填账户 + 初始 100 流水（幂等键 init:<userId>，新用户由服务端 ensureAccount 懒创建）
INSERT INTO "point_accounts" ("id", "user_id", "balance", "checkin_streak", "makeup_cards", "created_at", "updated_at")
SELECT 'cpa' || md5(u."id"), u."id", 100, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "users" u
WHERE NOT EXISTS (SELECT 1 FROM "point_accounts" a WHERE a."user_id" = u."id");

INSERT INTO "point_ledgers" ("id", "user_id", "source", "delta", "balance_after", "idempotency_key", "stat_date", "remark", "created_at")
SELECT 'cpl' || md5(a."user_id"), a."user_id", 'INITIAL'::"PointSource", 100, 100, 'init:' || a."user_id", (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date, '存量用户初始人品', CURRENT_TIMESTAMP
FROM "point_accounts" a
WHERE NOT EXISTS (SELECT 1 FROM "point_ledgers" l WHERE l."idempotency_key" = 'init:' || a."user_id");
