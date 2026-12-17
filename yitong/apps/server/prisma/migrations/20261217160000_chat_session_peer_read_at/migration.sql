-- AlterTable
-- P0-27 已读回执：会话级 peerReadAt（对端读到 owner 消息的时间）
ALTER TABLE "chat_sessions" ADD COLUMN "peer_read_at" TIMESTAMP(3);
