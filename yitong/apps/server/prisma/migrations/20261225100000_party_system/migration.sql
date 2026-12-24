-- P10 攒局全套：Party / PartyMember / PartyComment（独立于 Activity，不共模型）

-- CreateEnum
CREATE TYPE "PartyState" AS ENUM ('OPEN', 'START', 'DISBANDED');

-- CreateEnum
CREATE TYPE "PartyMemberStatus" AS ENUM ('ACTIVE', 'LEFT', 'KICKED');

-- CreateEnum
CREATE TYPE "PartyMemberRole" AS ENUM ('HOST', 'MEMBER');

-- CreateTable
CREATE TABLE "parties" (
    "id" TEXT NOT NULL,
    "community_id" TEXT,
    "host_id" TEXT NOT NULL,
    "tag_id" INTEGER NOT NULL,
    "tag_name" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "location_name" TEXT,
    "address_detail" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "gender_free" BOOLEAN NOT NULL DEFAULT false,
    "total" INTEGER NOT NULL,
    "male" INTEGER NOT NULL DEFAULT 0,
    "female" INTEGER NOT NULL DEFAULT 0,
    "member_count" INTEGER NOT NULL DEFAULT 1,
    "male_count" INTEGER NOT NULL DEFAULT 0,
    "female_count" INTEGER NOT NULL DEFAULT 0,
    "state" "PartyState" NOT NULL DEFAULT 'OPEN',
    "publish_cost" INTEGER NOT NULL DEFAULT 0,
    "has_extra_cost" BOOLEAN NOT NULL DEFAULT false,
    "refresh_count" INTEGER NOT NULL DEFAULT 0,
    "refreshed_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "disbanded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_members" (
    "id" TEXT NOT NULL,
    "party_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "seat_no" INTEGER NOT NULL,
    "role" "PartyMemberRole" NOT NULL DEFAULT 'MEMBER',
    "status" "PartyMemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "party_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "party_comments" (
    "id" TEXT NOT NULL,
    "party_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "image" TEXT,
    "root_id" TEXT,
    "reply_user_id" TEXT,
    "reply_nickname" TEXT,
    "reply_content" TEXT,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "party_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "parties_community_id_state_refreshed_at_created_at_idx" ON "parties"("community_id", "state", "refreshed_at", "created_at");

-- CreateIndex
CREATE INDEX "parties_host_id_idx" ON "parties"("host_id");

-- CreateIndex
CREATE INDEX "parties_tag_id_state_idx" ON "parties"("tag_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "party_members_party_id_user_id_key" ON "party_members"("party_id", "user_id");

-- CreateIndex
CREATE INDEX "party_members_party_id_status_idx" ON "party_members"("party_id", "status");

-- CreateIndex
CREATE INDEX "party_members_user_id_status_idx" ON "party_members"("user_id", "status");

-- CreateIndex
CREATE INDEX "party_comments_party_id_created_at_idx" ON "party_comments"("party_id", "created_at");

-- CreateIndex
CREATE INDEX "party_comments_root_id_idx" ON "party_comments"("root_id");

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_members" ADD CONSTRAINT "party_members_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_members" ADD CONSTRAINT "party_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_comments" ADD CONSTRAINT "party_comments_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "party_comments" ADD CONSTRAINT "party_comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
