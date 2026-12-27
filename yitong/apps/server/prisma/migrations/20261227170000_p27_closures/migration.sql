-- P27 记录问题闭环：攒局多条补充 / 帖子踩 / 商家扩展资料 / 报名手机号授权 / 学生证件认证 / 通知软删

-- CreateEnum
CREATE TYPE "CredentialStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "student_verified" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "posts" ADD COLUMN "hate_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "merchants" ADD COLUMN "logo" TEXT,
ADD COLUMN "company_type" TEXT,
ADD COLUMN "company_size" TEXT,
ADD COLUMN "industry" TEXT;
ALTER TABLE "job_applications" ADD COLUMN "phone_auth" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "notifications" ADD COLUMN "deleted_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "party_supplements" (
    "id" TEXT NOT NULL,
    "party_id" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "party_supplements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_hates" (
    "id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_hates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_credentials" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "real_name" TEXT NOT NULL,
    "student_no" TEXT NOT NULL,
    "school" TEXT,
    "image_url" TEXT NOT NULL,
    "status" "CredentialStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "party_supplements_party_id_created_at_idx" ON "party_supplements"("party_id", "created_at");
CREATE INDEX "party_supplements_author_id_idx" ON "party_supplements"("author_id");
CREATE UNIQUE INDEX "post_hates_post_id_user_id_key" ON "post_hates"("post_id", "user_id");
CREATE INDEX "post_hates_post_id_idx" ON "post_hates"("post_id");
CREATE INDEX "student_credentials_user_id_created_at_idx" ON "student_credentials"("user_id", "created_at");
CREATE INDEX "student_credentials_status_created_at_idx" ON "student_credentials"("status", "created_at");

-- AddForeignKey
ALTER TABLE "party_supplements" ADD CONSTRAINT "party_supplements_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "party_supplements" ADD CONSTRAINT "party_supplements_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "post_hates" ADD CONSTRAINT "post_hates_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "post_hates" ADD CONSTRAINT "post_hates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "student_credentials" ADD CONSTRAINT "student_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
