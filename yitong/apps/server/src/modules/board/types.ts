// P0-28 版块体系 VO（duoduo getTopicsInGroup 语义）
import type { PostVo } from '../confession/types';

/** 分区列表项（GET /board/groups）；postCount 仅分区版块列表接口（getGroupBoards）返回 */
export interface BoardGroupVo {
  id: string;
  name: string;
  intro: string | null;
  sortOrder: number;
  postCount?: number;
}

/** 子版块项（第三级） */
export interface SubBoardVo {
  id: string;
  name: string;
  intro: string | null;
  postCount: number;
}

/** 版块项（第二级；postCount 已包含其子版块计数） */
export interface BoardVo {
  id: string;
  name: string;
  intro: string | null;
  postCount: number;
  children: SubBoardVo[];
}

/** 分区下的版块列表（GET /board/groups/:id/boards，对应 duoduo getTopicsInGroup） */
export interface BoardGroupBoardsVo {
  group: BoardGroupVo;
  boards: BoardVo[];
}

/** 单个版块详情（版块页头部；GET /board/:id） */
export interface BoardDetailVo extends BoardVo {
  groupId: string;
  groupName: string;
  parentId: string | null;
  parentName: string | null;
  /** P17 关注（复用 Favorite targetType=board_follow）：当前用户是否已关注 + 关注数 */
  followed: boolean;
  userCount: number;
}

/** P17 版块关注切换结果 */
export interface BoardFollowResult {
  followed: boolean;
  userCount: number;
}

/** 版块帖子流（GET /board/:id/posts，P0-29）：含子版块聚合，游标分页（与广场/表白墙同构） */
export interface BoardPostsResult {
  list: PostVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

/** 分区帖子流（GET /board/groups/:id/posts，P17 blockGroupIndex）：结构与版块帖子流一致 */
export type BoardGroupPostsResult = BoardPostsResult;

/** 版块贡献榜条目（GET /board/leaderboard） */
export interface BoardLeaderboardItemVo {
  rank: number;
  /** 匿名聚合项为空串（不关联真实 uid） */
  userId: string;
  nickname: string;
  avatarUrl: string | null;
  /** true = 匿名帖聚合项（不泄露真实身份） */
  anonymous: boolean;
  postCount: number;
  commentCount: number;
  likeCount: number;
  /** 综合贡献分：发帖 5 / 评论 2 / 获赞 1 */
  score: number;
}

/** 版块贡献榜结果（GET /board/leaderboard；近 N 天发帖/评论/获赞聚合） */
export interface BoardLeaderboardResult {
  boardId: string | null;
  boardName: string;
  days: number;
  since: string;
  list: BoardLeaderboardItemVo[];
  /** 当前登录用户自身排名（未上榜为 null） */
  me: BoardLeaderboardItemVo | null;
}
