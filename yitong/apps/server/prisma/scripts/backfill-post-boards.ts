import { PrismaClient } from '@prisma/client';

// P0-28 存量帖子版块回填（幂等，可重复执行；线上库上线时使用）：
// - 只处理 boardId 为空的帖子；
// - 按旧频道（Circle）名能确定对应的才回填：表白→情感、失物招领→寻物招领、
//   学习交流→学业疑难、日常闲聊→身边趣事；「二手闲置」没有准确对应的版块，保持为空，不硬塞；
// - 目标版块按名称 + ENABLED 匹配（迁移 20261217200000 的固定 ID 版本已在迁移 SQL 内联回填，
//   本脚本供以后线上库 / 补种场景复用）。
// 用法：npx ts-node prisma/scripts/backfill-post-boards.ts（apps/server 目录下）

const prisma = new PrismaClient();

// 旧频道名 → 新版块名（目标版块必须在库内存在且启用，缺版块时该频道跳过并警告）
const CHANNEL_TO_BOARD: Record<string, string> = {
  表白: '情感',
  失物招领: '寻物招领',
  学习交流: '学业疑难',
  日常闲聊: '身边趣事',
};

async function main() {
  const circles = await prisma.circle.findMany({ select: { id: true, name: true } });
  const enabledBoards = await prisma.board.findMany({
    where: { status: 'ENABLED' },
    select: { id: true, name: true },
  });
  const boardIdByName = new Map(enabledBoards.map((b) => [b.name, b.id]));

  let totalUpdated = 0;
  for (const [circleName, boardName] of Object.entries(CHANNEL_TO_BOARD)) {
    const circle = circles.find((c) => c.name === circleName);
    if (!circle) {
      // eslint-disable-next-line no-console
      console.warn(`backfill-post-boards: circle "${circleName}" 不存在，跳过`);
      continue;
    }
    const boardId = boardIdByName.get(boardName);
    if (!boardId) {
      // eslint-disable-next-line no-console
      console.warn(`backfill-post-boards: board "${boardName}" 不存在或未启用，跳过`);
      continue;
    }
    const res = await prisma.post.updateMany({
      where: { circleId: circle.id, boardId: null },
      data: { boardId },
    });
    // eslint-disable-next-line no-console
    console.log(`backfill-post-boards: ${circleName} -> ${boardName} 更新 ${res.count} 条`);
    totalUpdated += res.count;
  }
  // eslint-disable-next-line no-console
  console.log(`backfill-post-boards: 共回填 ${totalUpdated} 条（仅处理 boardId 为空的帖子，可重复执行）`);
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
