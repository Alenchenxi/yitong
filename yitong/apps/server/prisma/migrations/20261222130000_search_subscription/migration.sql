-- CreateTable
CREATE TABLE "search_subscriptions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "search_subscriptions_user_id_created_at_idx" ON "search_subscriptions"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "search_subscriptions_user_id_keyword_key" ON "search_subscriptions"("user_id", "keyword");

-- AddForeignKey
ALTER TABLE "search_subscriptions" ADD CONSTRAINT "search_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
