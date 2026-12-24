-- P11 社团 + 社团活动：Society / SocietyMember / SocietyPost + Activity.society_id

-- CreateEnum
CREATE TYPE "SocietyStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "SocietyMemberRole" AS ENUM ('MEMBER', 'ADMIN');

-- CreateTable
CREATE TABLE "societies" (
    "id" TEXT NOT NULL,
    "community_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "abbr" TEXT,
    "logo" TEXT NOT NULL,
    "cover_image" TEXT,
    "slogan" TEXT,
    "intro" TEXT,
    "category" TEXT NOT NULL DEFAULT '综合',
    "popularity" INTEGER NOT NULL DEFAULT 0,
    "follower_count" INTEGER NOT NULL DEFAULT 0,
    "login_code" TEXT,
    "status" "SocietyStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "societies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "society_members" (
    "id" TEXT NOT NULL,
    "society_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "role" "SocietyMemberRole" NOT NULL DEFAULT 'MEMBER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "society_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "society_posts" (
    "id" TEXT NOT NULL,
    "society_id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "society_posts_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "activities" ADD COLUMN "society_id" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "societies_login_code_key" ON "societies"("login_code");

-- CreateIndex
CREATE INDEX "societies_community_id_status_category_idx" ON "societies"("community_id", "status", "category");

-- CreateIndex
CREATE INDEX "societies_community_id_status_popularity_idx" ON "societies"("community_id", "status", "popularity");

-- CreateIndex
CREATE INDEX "societies_community_id_status_follower_count_idx" ON "societies"("community_id", "status", "follower_count");

-- CreateIndex
CREATE UNIQUE INDEX "society_members_society_id_user_id_key" ON "society_members"("society_id", "user_id");

-- CreateIndex
CREATE INDEX "society_members_user_id_created_at_idx" ON "society_members"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "society_posts_society_id_post_id_key" ON "society_posts"("society_id", "post_id");

-- CreateIndex
CREATE INDEX "society_posts_post_id_idx" ON "society_posts"("post_id");

-- CreateIndex
CREATE INDEX "society_posts_society_id_created_at_idx" ON "society_posts"("society_id", "created_at");

-- CreateIndex
CREATE INDEX "activities_society_id_status_published_at_idx" ON "activities"("society_id", "status", "published_at");

-- AddForeignKey
ALTER TABLE "societies" ADD CONSTRAINT "societies_community_id_fkey" FOREIGN KEY ("community_id") REFERENCES "communities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "society_members" ADD CONSTRAINT "society_members_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "society_members" ADD CONSTRAINT "society_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "society_posts" ADD CONSTRAINT "society_posts_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "society_posts" ADD CONSTRAINT "society_posts_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_society_id_fkey" FOREIGN KEY ("society_id") REFERENCES "societies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
