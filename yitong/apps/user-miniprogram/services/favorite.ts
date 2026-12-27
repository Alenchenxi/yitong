import { request } from './request';

// P6 马住：'post_track' 为收藏表扩展 kind（与 'post' 收藏独立）
export type FavoriteTargetType = 'post' | 'anon_post' | 'job_post' | 'post_track';
// P31 我的收藏列表支持类型（含 P17 版块关注 board_follow）
export type FavoriteListTargetType = FavoriteTargetType | 'board_follow';

export interface FavoriteVo {
  id: string;
  userId: string;
  targetType: FavoriteListTargetType;
  targetId: string;
  targetAnonymous: boolean;
  createdAt: string;
  // P31 真实卡片字段（后端按目标表可见性补齐，匿名帖只回匿名昵称）
  title: string;
  summary: string;
  coverUrl: string | null;
  authorName: string;
  authorAvatarUrl: string | null;
  targetRoute: string;
}

export interface FavoriteListResult {
  list: FavoriteVo[];
  total: number;
  page: number;
  pageSize: number;
}

export function toggleFavorite(data: { targetType: FavoriteTargetType; targetId: string }) {
  return request<{ favorited: boolean; id?: string }>({
    url: '/favorites',
    method: 'POST',
    data,
  });
}

export function listFavorites(
  targetType?: FavoriteListTargetType,
  page = 1,
  pageSize = 20,
  keyword?: string,
) {
  const parts = [`page=${page}`, `pageSize=${pageSize}`];
  if (targetType) parts.unshift(`targetType=${targetType}`);
  if (keyword && keyword.trim()) parts.push(`keyword=${encodeURIComponent(keyword.trim())}`);
  return request<FavoriteListResult>({ url: `/favorites?${parts.join('&')}` });
}

export async function listAllFavorites(
  targetType?: FavoriteListTargetType,
  keyword?: string,
): Promise<FavoriteVo[]> {
  const favorites: FavoriteVo[] = [];
  let page = 1;

  while (true) {
    const response = await listFavorites(targetType, page, 50, keyword);
    favorites.push(...response.list);
    if (
      response.list.length === 0
      || favorites.length >= response.total
      || response.list.length < response.pageSize
    ) {
      return favorites;
    }
    page += 1;
  }
}

export function checkFavorite(targetType: FavoriteListTargetType, targetId: string) {
  return request<{ favorited: boolean; id?: string }>({
    url: `/favorites/check?targetType=${targetType}&targetId=${encodeURIComponent(targetId)}`,
  });
}

export function deleteFavorite(id: string) {
  return request<{ deleted: boolean }>({ url: `/favorites/${id}`, method: 'DELETE' });
}
