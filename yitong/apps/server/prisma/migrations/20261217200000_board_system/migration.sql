-- P0-28 动态版块体系：分区 BoardGroup + 版块 Board（parentId 最多三级）+ Post.boardId
-- DDL 由 `npx prisma migrate diff --from-url <db> --to-schema-datamodel` 生成；
-- 种子/回填 SQL 手工追加（仿 cm_default 先例：固定 ID 插入，prisma/seed-boards.ts 按 id 幂等）。

-- CreateEnum
CREATE TYPE "BoardStatus" AS ENUM ('ENABLED', 'DISABLED');

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "board_id" TEXT;

-- CreateTable
CREATE TABLE "board_groups" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" "BoardStatus" NOT NULL DEFAULT 'ENABLED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "board_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boards" (
    "id" TEXT NOT NULL,
    "group_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "status" "BoardStatus" NOT NULL DEFAULT 'ENABLED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "boards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "board_groups_status_sort_order_idx" ON "board_groups"("status", "sort_order");

-- CreateIndex
CREATE INDEX "boards_group_id_status_sort_order_idx" ON "boards"("group_id", "status", "sort_order");

-- CreateIndex
CREATE INDEX "boards_parent_id_status_sort_order_idx" ON "boards"("parent_id", "status", "sort_order");

-- CreateIndex
CREATE INDEX "posts_board_id_idx" ON "posts"("board_id");

-- AddForeignKey
ALTER TABLE "boards" ADD CONSTRAINT "boards_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "board_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boards" ADD CONSTRAINT "boards_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "boards"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===== 分区种子（4 个，固定 ID；幂等脚本 prisma/scripts/seed-boards.ts 引用同一批 ID）=====
INSERT INTO "board_groups" ("id", "name", "intro", "sort_order", "status", "created_at", "updated_at") VALUES
  ('bg_tougao',  '投稿',     '分享校园生活点滴', 1, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bg_qiuzhu',  '求助',     '有困难找同学帮忙', 2, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bg_zhaopin', '招聘',     '家教与兼职岗位信息', 3, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bg_xianzhi', '闲置交易', '二手好物转起来', 4, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

-- ===== 版块种子（分区直属版块 + 免费赠送下 3 个子版块）=====
INSERT INTO "boards" ("id", "group_id", "parent_id", "name", "intro", "sort_order", "status", "created_at", "updated_at") VALUES
  -- 投稿
  ('bd_tg_qushi',    'bg_tougao', NULL,           '身边趣事',   '记录校园里的有趣瞬间', 1, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_tg_chuangzuo','bg_tougao', NULL,           '创作分享',   '原创作品展示', 2, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_tg_tucao',    'bg_tougao', NULL,           '吐槽爆料',   '理性讨论，文明发言', 3, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_tg_shishi',   'bg_tougao', NULL,           '时事新闻',   '关注身边事', 4, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_tg_qinggan',  'bg_tougao', NULL,           '情感',       '心事与恋爱，温柔以待', 5, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_tg_hiphop',   'bg_tougao', NULL,           '校园有嘻哈', '说唱与音乐交流', 6, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_tg_game',     'bg_tougao', NULL,           '电子游戏',   '开黑组队、游戏交流', 7, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  -- 求助
  ('bd_qz_xueyi',    'bg_qiuzhu', NULL,           '学业疑难',   '课程作业互帮互助', 1, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_qz_richang',  'bg_qiuzhu', NULL,           '日常生活',   '生活问题求问', 2, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_qz_xunwu',    'bg_qiuzhu', NULL,           '寻物招领',   '丢失物品在这里找', 3, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_qz_xinsheng', 'bg_qiuzhu', NULL,           '新生答疑',   '新生专属答疑区', 4, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_qz_peizhen',  'bg_qiuzhu', NULL,           '陪诊',       '为老人或家属找大学生陪同就医，也可发布自己可接陪诊。安全提醒：陪同陌生人就医涉及人身与健康信息，见面和付款前请先核实对方身份。', 5, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  -- 招聘
  ('bd_zp_jiajiao',  'bg_zhaopin', NULL,          '家教',       '家教兼职信息', 1, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_zp_quanzhi',  'bg_zhaopin', NULL,          '全职',       '全职岗位信息', 2, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_zp_shixi',    'bg_zhaopin', NULL,          '实习',       '实习信息汇总', 3, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_zp_duanqi',   'bg_zhaopin', NULL,          '短期兼职',   '短期兼职机会', 4, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_zp_tuijian',  'bg_zhaopin', NULL,          '推荐岗位',   '好岗位推荐与内推', 5, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  -- 闲置交易
  ('bd_xz_free',     'bg_xianzhi', NULL,          '免费赠送',   '闲置物品免费送', 1, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_shoes',    'bg_xianzhi', NULL,          '鞋服包饰',   '衣物鞋包转让', 2, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_meizhuang','bg_xianzhi', NULL,          '美妆护肤',   '美妆闲置转让', 3, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_books',    'bg_xianzhi', NULL,          '书籍资料',   '教材与资料转让', 4, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_digital',  'bg_xianzhi', NULL,          '电子数码',   '数码产品转让', 5, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_daily',    'bg_xianzhi', NULL,          '生活百货',   '生活好物转让', 6, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_appliance','bg_xianzhi', NULL,          '电器家具',   '家居电器转让', 7, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_food',     'bg_xianzhi', NULL,          '食品饮料',   '零食饮料转让', 8, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_sport',    'bg_xianzhi', NULL,          '运动健身',   '运动装备转让', 9, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_ticket',   'bg_xianzhi', NULL,          '票卡服务',   '票券卡券转让', 10, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_rent',     'bg_xianzhi', NULL,          '租房合租',   '租房与合租信息', 11, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  -- 免费赠送的子版块（第三级）
  ('bd_xz_free_xz',  'bg_xianzhi', 'bd_xz_free',  '闲置',       '送出你的闲置好物', 1, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_free_disc','bg_xianzhi', 'bd_xz_free',  '讨论',       '聊聊免费送的规矩与体验', 2, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bd_xz_free_qg',  'bg_xianzhi', 'bd_xz_free',  '求购',       '想白嫖的来这里许愿', 3, 'ENABLED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

-- ===== 存量帖子回填 boardId（只回填按旧频道名能确定对应的；二手闲置无准确对应版块，保持空）=====
UPDATE "posts" SET "board_id" = 'bd_tg_qinggan'
WHERE "board_id" IS NULL AND "circle_id" = (SELECT "id" FROM "circles" WHERE "name" = '表白');
UPDATE "posts" SET "board_id" = 'bd_qz_xunwu'
WHERE "board_id" IS NULL AND "circle_id" = (SELECT "id" FROM "circles" WHERE "name" = '失物招领');
UPDATE "posts" SET "board_id" = 'bd_qz_xueyi'
WHERE "board_id" IS NULL AND "circle_id" = (SELECT "id" FROM "circles" WHERE "name" = '学习交流');
UPDATE "posts" SET "board_id" = 'bd_tg_qushi'
WHERE "board_id" IS NULL AND "circle_id" = (SELECT "id" FROM "circles" WHERE "name" = '日常闲聊');
