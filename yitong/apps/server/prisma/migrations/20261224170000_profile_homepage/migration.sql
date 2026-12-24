-- P12 资料主页：User 资料卡/展示开关/VIP/数字 ID 字段 + 访客记录表 + 实名拉黑表
CREATE SEQUENCE "users_number_id_seq" AS INTEGER START WITH 100001 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

ALTER TABLE "users" ADD COLUMN "school" TEXT;
ALTER TABLE "users" ADD COLUMN "signature" TEXT;
ALTER TABLE "users" ADD COLUMN "mbti" TEXT;
ALTER TABLE "users" ADD COLUMN "height" INTEGER;
ALTER TABLE "users" ADD COLUMN "weight" INTEGER;
ALTER TABLE "users" ADD COLUMN "hometown" TEXT;
ALTER TABLE "users" ADD COLUMN "hobbies" JSONB DEFAULT '[]';
ALTER TABLE "users" ADD COLUMN "number_id" INTEGER;
ALTER TABLE "users" ADD COLUMN "show_info" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "show_vip_badge" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "number_id_display" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "vip_level" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "vip_expire_at" TIMESTAMP(3);

-- 存量用户按序列回填数字 ID（100001 起），之后由序列默认值分配
UPDATE "users" SET "number_id" = nextval('users_number_id_seq') WHERE "number_id" IS NULL;
ALTER TABLE "users" ALTER COLUMN "number_id" SET DEFAULT nextval('users_number_id_seq');
ALTER SEQUENCE "users_number_id_seq" OWNED BY "users"."number_id";
ALTER TABLE "users" ALTER COLUMN "number_id" SET NOT NULL;
CREATE UNIQUE INDEX "users_number_id_key" ON "users"("number_id");

CREATE TABLE "user_visits" (
  "id" TEXT NOT NULL,
  "visitor_id" TEXT NOT NULL,
  "target_id" TEXT NOT NULL,
  "visit_count" INTEGER NOT NULL DEFAULT 1,
  "last_visit_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_visits_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_visits_visitor_id_target_id_key" ON "user_visits"("visitor_id", "target_id");
CREATE INDEX "user_visits_target_id_last_visit_at_idx" ON "user_visits"("target_id", "last_visit_at");
ALTER TABLE "user_visits" ADD CONSTRAINT "user_visits_visitor_id_fkey" FOREIGN KEY ("visitor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_visits" ADD CONSTRAINT "user_visits_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "user_blocks" (
  "id" TEXT NOT NULL,
  "blocker_id" TEXT NOT NULL,
  "blocked_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_blocks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_blocks_blocker_id_blocked_id_key" ON "user_blocks"("blocker_id", "blocked_id");
CREATE INDEX "user_blocks_blocked_id_idx" ON "user_blocks"("blocked_id");
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
