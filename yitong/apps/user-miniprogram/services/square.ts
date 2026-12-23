import { request } from './request';
import { listBoardGroups, getBoardGroupBoards } from './board';
import type { PostVo } from './confession';
import type { AnonPostVo } from './treehole';
import type { JobPostVo } from './job';

// 广场（圈子）数据：表白墙/树洞双源动态 + 今日上头
// P0-29 分区筛选 group=zhaopin 时返回 job_post kind（当前圈子可见岗位）。
// 红线：anon_post kind 的 data 严禁回填真实身份字段

export type FeedItemVo =
  | { kind: 'post'; data: PostVo }
  | { kind: 'anon_post'; data: AnonPostVo }
  | { kind: 'job_post'; data: JobPostVo };

// P0-29 广场时间线分区筛选（duoduo playground chips）：不传 = 全部（union 行为不变）
export type SquareFeedGroup = 'tougao' | 'qiuzhu' | 'zhaopin' | 'xianzhi';

export interface SquareFeedResult {
  list: FeedItemVo[];
  nextCursor: string | null;
  hasMore: boolean;
}

export type TodayHitItem = FeedItemVo & { viewCount: number };
export interface SquareTodayHitResult {
  list: TodayHitItem[];
}

// duoduo playground 动态话题标签 tagClassifyList 形态：
// 主标签 = 最新 + 服务端下发的版块分区（BoardGroup）；子标签 = 分区下版块（Board）。
// 复用既有 /board/groups 与 /board/groups/:id/boards，无 schema 变更。
export interface SquareTagSubVo {
  id: string;
  name: string;
}

export interface SquareTagClassifyVo {
  id: string;
  name: string;
  classList: SquareTagSubVo[];
}

// 分区 ID -> 广场 feed group 白名单（服务端 square/feed?group= 仅接受四个固定分区）
export function feedGroupForTagId(tagId: string): SquareFeedGroup | null {
  const key = tagId.startsWith('bg_') ? tagId.slice(3) : tagId;
  return key === 'tougao' || key === 'qiuzhu' || key === 'zhaopin' || key === 'xianzhi'
    ? key
    : null;
}

/** 动态话题标签横滑数据：最新 + 分区/版块两级（招聘分区仅保留「全部」，子标签过滤由岗位流承载） */
export async function listSquareTagClassify(communityId?: string): Promise<SquareTagClassifyVo[]> {
  const groups = await listBoardGroups();
  const boardResults = await Promise.all(
    groups.map((g) => getBoardGroupBoards(g.id, communityId).catch(() => null)),
  );
  const items: SquareTagClassifyVo[] = [
    { id: '', name: '最新', classList: [{ id: '', name: '全部' }] },
  ];
  groups.forEach((g, index) => {
    const classList: SquareTagSubVo[] = [{ id: '', name: '全部' }];
    const result = boardResults[index];
    if (result && g.id !== 'bg_zhaopin') {
      for (const board of result.boards) {
        classList.push({ id: board.id, name: board.name });
      }
    }
    items.push({ id: g.id, name: g.name, classList });
  });
  return items;
}

// 组装 x-anon-token 头（双 token：access 走全局 Authorization，anon 走额外 header）
function anonHeader(): Record<string, string> {
  const app = getApp<{ globalData: { anonToken?: string } }>();
  const header: Record<string, string> = {};
  if (app.globalData.anonToken) header['x-anon-token'] = app.globalData.anonToken;
  return header;
}

/**
 * 圈子动态混合流：表白墙帖 + 树洞帖（兼职使用独立 tab）
 * P0-29 group 分区筛选：tougao/qiuzhi/xianzhi=该分区表白墙帖（含子版块）；zhaopin=当前圈可见岗位
 * （游标为兼职列表格式，原样回传）；不传 = 全部（union 行为不变）。
 * @param sort 'recommend' | 'latest'（关注流不暴露；group 模式服务端固定按时间倒序）
 * @param communityId 圈子作用域（缺省服务端取当前圈子）
 */
export function squareFeed(
  cursor?: string,
  limit = 20,
  sort: 'recommend' | 'latest' = 'recommend',
  communityId?: string,
  group?: SquareFeedGroup,
): Promise<SquareFeedResult> {
  const qs = `?limit=${limit}&sort=${sort}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${
    communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''
  }${group ? `&group=${group}` : ''}`;
  return request<SquareFeedResult>({ url: `/square/feed${qs}`, header: anonHeader() });
}

/** 今日上头：近24h 浏览量 TopN（表白墙帖 + 树洞帖，无游标） */
export function squareTodayHit(communityId?: string, limit = 10): Promise<SquareTodayHitResult> {
  const qs = `?limit=${limit}${communityId ? `&communityId=${encodeURIComponent(communityId)}` : ''}`;
  return request<SquareTodayHitResult>({ url: `/square/today-hit${qs}`, header: anonHeader() });
}
