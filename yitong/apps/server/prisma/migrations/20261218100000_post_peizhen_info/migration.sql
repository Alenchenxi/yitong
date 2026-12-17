-- P0-30 发帖器升级：Post 加陪诊版块结构化信息 Json 字段（peizhen_info）。
-- DDL 由 `npx prisma migrate diff --from-schema-datasource --to-schema-datamodel --script` 生成
-- （migrate dev 交互模式会卡，禁用；先例见 20261217200000_board_system / 20261217230000_banner_target_type）。
-- 存量帖无陪诊信息：新列可空，默认 NULL，无数据回填。
-- Post.boardId 已由 20261217200000_board_system 添加，本次不动。

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "peizhen_info" JSONB;
