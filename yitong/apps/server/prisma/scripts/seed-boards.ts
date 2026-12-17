import { BoardStatus, PrismaClient } from '@prisma/client';

// P0-28 版块体系种子（幂等，可重复执行）：
// - 固定 ID 与迁移 20261217200000_board_system 插入的同一批数据对齐（迁移已建则全部跳过）；
// - 已存在同 ID 的分区/版块会刷新 name/intro/sortOrder/status 为种子基线（管理员后续改名/改介绍的，
//   重跑本脚本会被基线覆盖；排序与状态同理——种子脚本按需执行，不随 seed.ts 自动跑）。
// 用法：npx ts-node prisma/scripts/seed-boards.ts（apps/server 目录下）

const prisma = new PrismaClient();

interface BoardSeed {
  id: string;
  name: string;
  intro: string;
  sortOrder: number;
  parentId?: string;
}

const GROUP_SEEDS: Array<{ id: string; name: string; intro: string; sortOrder: number }> = [
  { id: 'bg_tougao', name: '投稿', intro: '分享校园生活点滴', sortOrder: 1 },
  { id: 'bg_qiuzhu', name: '求助', intro: '有困难找同学帮忙', sortOrder: 2 },
  { id: 'bg_zhaopin', name: '招聘', intro: '家教与兼职岗位信息', sortOrder: 3 },
  { id: 'bg_xianzhi', name: '闲置交易', intro: '二手好物转起来', sortOrder: 4 },
];

const BOARD_SEEDS: BoardSeed[] = [
  // 投稿
  { id: 'bd_tg_qushi', name: '身边趣事', intro: '记录校园里的有趣瞬间', sortOrder: 1 },
  { id: 'bd_tg_chuangzuo', name: '创作分享', intro: '原创作品展示', sortOrder: 2 },
  { id: 'bd_tg_tucao', name: '吐槽爆料', intro: '理性讨论，文明发言', sortOrder: 3 },
  { id: 'bd_tg_shishi', name: '时事新闻', intro: '关注身边事', sortOrder: 4 },
  { id: 'bd_tg_qinggan', name: '情感', intro: '心事与恋爱，温柔以待', sortOrder: 5 },
  { id: 'bd_tg_hiphop', name: '校园有嘻哈', intro: '说唱与音乐交流', sortOrder: 6 },
  { id: 'bd_tg_game', name: '电子游戏', intro: '开黑组队、游戏交流', sortOrder: 7 },
  // 求助
  { id: 'bd_qz_xueyi', name: '学业疑难', intro: '课程作业互帮互助', sortOrder: 1 },
  { id: 'bd_qz_richang', name: '日常生活', intro: '生活问题求问', sortOrder: 2 },
  { id: 'bd_qz_xunwu', name: '寻物招领', intro: '丢失物品在这里找', sortOrder: 3 },
  { id: 'bd_qz_xinsheng', name: '新生答疑', intro: '新生专属答疑区', sortOrder: 4 },
  {
    id: 'bd_qz_peizhen',
    name: '陪诊',
    intro:
      '为老人或家属找大学生陪同就医，也可发布自己可接陪诊。安全提醒：陪同陌生人就医涉及人身与健康信息，见面和付款前请先核实对方身份。',
    sortOrder: 5,
  },
  // 招聘
  { id: 'bd_zp_jiajiao', name: '家教', intro: '家教兼职信息', sortOrder: 1 },
  { id: 'bd_zp_quanzhi', name: '全职', intro: '全职岗位信息', sortOrder: 2 },
  { id: 'bd_zp_shixi', name: '实习', intro: '实习信息汇总', sortOrder: 3 },
  { id: 'bd_zp_duanqi', name: '短期兼职', intro: '短期兼职机会', sortOrder: 4 },
  { id: 'bd_zp_tuijian', name: '推荐岗位', intro: '好岗位推荐与内推', sortOrder: 5 },
  // 闲置交易
  { id: 'bd_xz_free', name: '免费赠送', intro: '闲置物品免费送', sortOrder: 1 },
  { id: 'bd_xz_shoes', name: '鞋服包饰', intro: '衣物鞋包转让', sortOrder: 2 },
  { id: 'bd_xz_meizhuang', name: '美妆护肤', intro: '美妆闲置转让', sortOrder: 3 },
  { id: 'bd_xz_books', name: '书籍资料', intro: '教材与资料转让', sortOrder: 4 },
  { id: 'bd_xz_digital', name: '电子数码', intro: '数码产品转让', sortOrder: 5 },
  { id: 'bd_xz_daily', name: '生活百货', intro: '生活好物转让', sortOrder: 6 },
  { id: 'bd_xz_appliance', name: '电器家具', intro: '家居电器转让', sortOrder: 7 },
  { id: 'bd_xz_food', name: '食品饮料', intro: '零食饮料转让', sortOrder: 8 },
  { id: 'bd_xz_sport', name: '运动健身', intro: '运动装备转让', sortOrder: 9 },
  { id: 'bd_xz_ticket', name: '票卡服务', intro: '票券卡券转让', sortOrder: 10 },
  { id: 'bd_xz_rent', name: '租房合租', intro: '租房与合租信息', sortOrder: 11 },
  // 免费赠送的子版块（第三级）
  { id: 'bd_xz_free_xz', name: '闲置', intro: '送出你的闲置好物', sortOrder: 1, parentId: 'bd_xz_free' },
  { id: 'bd_xz_free_disc', name: '讨论', intro: '聊聊免费送的规矩与体验', sortOrder: 2, parentId: 'bd_xz_free' },
  { id: 'bd_xz_free_qg', name: '求购', intro: '想白嫖的来这里许愿', sortOrder: 3, parentId: 'bd_xz_free' },
];

async function main() {
  // 分区：upsert 固定 ID（create 幂等防重放；update 刷基线字段）
  for (const g of GROUP_SEEDS) {
    await prisma.boardGroup.upsert({
      where: { id: g.id },
      create: { id: g.id, name: g.name, intro: g.intro, sortOrder: g.sortOrder, status: BoardStatus.ENABLED },
      update: { name: g.name, intro: g.intro, sortOrder: g.sortOrder, status: BoardStatus.ENABLED },
    });
  }
  // 版块：先建分区直属（parentId 空），再建子版块（父版块已就位）
  const topLevel = BOARD_SEEDS.filter((b) => !b.parentId);
  const subLevel = BOARD_SEEDS.filter((b) => b.parentId);
  for (const b of [...topLevel, ...subLevel]) {
    await prisma.board.upsert({
      where: { id: b.id },
      create: {
        id: b.id,
        groupId: b.id.startsWith('bd_tg_')
          ? 'bg_tougao'
          : b.id.startsWith('bd_qz_')
            ? 'bg_qiuzhu'
            : b.id.startsWith('bd_zp_')
              ? 'bg_zhaopin'
              : 'bg_xianzhi',
        parentId: b.parentId ?? null,
        name: b.name,
        intro: b.intro,
        sortOrder: b.sortOrder,
        status: BoardStatus.ENABLED,
      },
      update: {
        name: b.name,
        intro: b.intro,
        sortOrder: b.sortOrder,
        status: BoardStatus.ENABLED,
      },
    });
  }
  // eslint-disable-next-line no-console
  console.log(`seed-boards: ${GROUP_SEEDS.length} groups / ${BOARD_SEEDS.length} boards upserted (idempotent)`);
}

main()
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
