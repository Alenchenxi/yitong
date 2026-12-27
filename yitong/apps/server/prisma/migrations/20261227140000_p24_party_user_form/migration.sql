-- P24-07b 用户级攒局消息提示方式（DOT 红点 / NUM 数字 / NONE 不显示，默认 NUM）

-- CreateEnum
CREATE TYPE "PartyChatsForm" AS ENUM ('DOT', 'NUM', 'NONE');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "party_chats_form" "PartyChatsForm" NOT NULL DEFAULT 'NUM';
