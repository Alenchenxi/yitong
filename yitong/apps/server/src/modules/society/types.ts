// P11 社团模块对外 VO（前端 services/society.ts 同构）

export interface SocietyVo {
  id: string;
  communityId: string;
  name: string;
  abbr: string | null;
  logo: string;
  coverImage: string | null;
  slogan: string | null;
  intro: string | null;
  category: string;
  popularity: number;
  followerCount: number;
  postCount: number;
  level: number; // -1 未关注；0/1/2 已关注提醒级别
  canManage: boolean;
  loginCode: string | null; // 仅 canManage=true 时下发
  createdAt: string;
}

export interface SocietyLeaderboardItemVo {
  id: string;
  name: string;
  logo: string;
  score: number;
  popularity: number;
  followerCount: number;
}

export interface SocietyTagVo {
  id: string;
  name: string;
}

export interface SocietyPostVo {
  id: string;
  content: string;
  images: string[];
  createdAt: string;
  likeCount: number;
  hateCount: number; // P27 踩/反对计数
  commentCount: number;
  // P26-W3 流水页互动态（复用帖子点赞 / 人品赞赏能力）
  liked: boolean;
  hated: boolean; // P27 当前用户是否已踩/反对
  admireCount: number;
  admireTotal: number;
  admired: boolean;
  isAuthor: boolean;
  authorId: string | null; // 匿名帖为 null（P0 去匿名化）
  authorNickname: string | null; // 匿名帖为 null
  authorAvatarUrl: string | null;
  boardName: string | null;
}

export interface SocietyActivityVo {
  id: string;
  societyId: string | null;
  societyName: string | null;
  title: string;
  coverImage: string;
  summary: string;
  format: 'OFFLINE' | 'ONLINE' | 'HYBRID';
  startTime: string | null;
  endTime: string | null;
  status: string;
  approvedCount: number;
}

export interface SocietyLoginResultVo {
  society: SocietyVo;
  role: 'ADMIN';
}

// P24-05 管理列表（adminLife）：在社团 VO 上附加成员数（level >= 0 的关注/成员）
export interface ManagedSocietyVo extends SocietyVo {
  memberCount: number;
}

// P24-05 社团流水（blockStream）：与社团帖子流同口径（匿名帖去匿名化）
export interface SocietyStreamResultVo {
  list: SocietyPostVo[];
  nextCursor: string | null;
  hasMore: boolean;
}
