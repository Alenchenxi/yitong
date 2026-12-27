-- P24-07 攒局群聊形态（DOT 红点提醒 / NUM 数字提醒，默认 NUM 保持现有行为）

-- CreateEnum
CREATE TYPE "PartyChatMode" AS ENUM ('DOT', 'NUM');

-- AlterTable
ALTER TABLE "parties" ADD COLUMN "chat_mode" "PartyChatMode" NOT NULL DEFAULT 'NUM';
