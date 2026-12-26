-- P21-06 通知发送者/目标缩略图快照 + 用户隐身访问开关

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN "actor_nickname" TEXT,
ADD COLUMN "actor_avatar_url" TEXT,
ADD COLUMN "actor_anonymous" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "thumb_url" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN "visit_incognito" BOOLEAN NOT NULL DEFAULT false;
