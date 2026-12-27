import type { PrismaService } from '../../prisma/prisma.service';

// P24-03 匿名卡片公共构造（仅输出匿名身份 + 资料卡展示字段，绝不返回真实 uid/openid/真实昵称）
export interface BottleCardVo {
  anonId: string;
  nickname: string;
  avatar: string | null;
  gender: string | null;
  school: string | null;
  mbti: string | null;
  tags: string[];
  personalityTags: string[];
  interestTags: string[];
  moodState: string | null;
}

const PROFILE_SELECT = {
  anonId: true,
  userId: true,
  nickname: true,
  avatar: true,
  personalityTags: true,
  interestTags: true,
  moodState: true,
} as const;

export async function buildAnonCard(
  prisma: Pick<PrismaService, 'anonymousProfile' | 'user'>,
  anonId: string,
): Promise<BottleCardVo | null> {
  const profile = await prisma.anonymousProfile.findUnique({
    where: { anonId },
    select: PROFILE_SELECT,
  });
  if (!profile) return null;
  const user = await prisma.user.findUnique({
    where: { id: profile.userId },
    select: { gender: true, school: true, mbti: true, tags: true },
  });
  const tags = Array.from(
    new Set([...(user?.tags ?? []), ...profile.interestTags, ...profile.personalityTags]),
  )
    .filter(Boolean)
    .slice(0, 12);
  return {
    anonId: profile.anonId,
    nickname: profile.nickname,
    avatar: profile.avatar,
    gender: user?.gender ?? null,
    school: user?.school ?? null,
    mbti: user?.mbti ?? null,
    tags,
    personalityTags: profile.personalityTags,
    interestTags: profile.interestTags,
    moodState: profile.moodState,
  };
}

export async function buildAnonCards(
  prisma: Pick<PrismaService, 'anonymousProfile' | 'user'>,
  anonIds: string[],
): Promise<Map<string, BottleCardVo>> {
  const result = new Map<string, BottleCardVo>();
  const ids = Array.from(new Set(anonIds.filter(Boolean)));
  if (ids.length === 0) return result;
  const profiles = await prisma.anonymousProfile.findMany({
    where: { anonId: { in: ids } },
    select: PROFILE_SELECT,
  });
  if (profiles.length === 0) return result;
  const users = await prisma.user.findMany({
    where: { id: { in: profiles.map((p) => p.userId) } },
    select: { id: true, gender: true, school: true, mbti: true, tags: true },
  });
  const userMap = new Map(users.map((u) => [u.id, u]));
  for (const profile of profiles) {
    const user = userMap.get(profile.userId);
    const tags = Array.from(
      new Set([...(user?.tags ?? []), ...profile.interestTags, ...profile.personalityTags]),
    )
      .filter(Boolean)
      .slice(0, 12);
    result.set(profile.anonId, {
      anonId: profile.anonId,
      nickname: profile.nickname,
      avatar: profile.avatar,
      gender: user?.gender ?? null,
      school: user?.school ?? null,
      mbti: user?.mbti ?? null,
      tags,
      personalityTags: profile.personalityTags,
      interestTags: profile.interestTags,
      moodState: profile.moodState,
    });
  }
  return result;
}

interface AnonTokenProvider {
  getAnonymousToken(uid: string): Promise<{ anonId: string; nickname: string }>;
}

// 取真实用户对应 anonId；无匿名档案时经 TreeholeService 复用同一套生成逻辑（不修改 treehole 模块）
export async function ensureUserAnonIdentity(
  prisma: Pick<PrismaService, 'anonymousProfile'>,
  treehole: AnonTokenProvider,
  userId: string,
): Promise<{ anonId: string; nickname: string; avatar: string | null }> {
  const existing = await prisma.anonymousProfile.findUnique({
    where: { userId },
    select: { anonId: true, nickname: true, avatar: true },
  });
  if (existing) return existing;
  const created = await treehole.getAnonymousToken(userId);
  return { anonId: created.anonId, nickname: created.nickname, avatar: null };
}
