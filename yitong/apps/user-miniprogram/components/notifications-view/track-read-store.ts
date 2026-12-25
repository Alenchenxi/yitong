// P18-4 帖子动态本地已读记录：服务端 tracked-posts 仅返回 hasNew=commentCount>0，
// 无按帖子已读状态；此处按 postId → 已读时的 lastCommentAt 标记本地已读，最多保留 100 条。
export const TRACK_READ_STORAGE_KEY = 'yitong_notify_track_read_v1';
export const TRACK_READ_MAX_ENTRIES = 100;

export type TrackReadMap = Record<string, string>;

function safeGetStorage(): unknown {
  try {
    return wx.getStorageSync(TRACK_READ_STORAGE_KEY);
  } catch {
    return null;
  }
}

function normalize(raw: unknown): TrackReadMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const map: TrackReadMap = {};
  const source = raw as Record<string, unknown>;
  Object.keys(source).forEach((key) => {
    const value = source[key];
    if (typeof value === 'string') map[key] = value;
  });
  return map;
}

export function readTrackReadMap(): TrackReadMap {
  return normalize(safeGetStorage());
}

function writeTrackReadMap(map: TrackReadMap): void {
  const keys = Object.keys(map);
  const overflow = keys.length - TRACK_READ_MAX_ENTRIES;
  if (overflow > 0) {
    keys.slice(0, overflow).forEach((key) => {
      delete map[key];
    });
  }
  try {
    wx.setStorageSync(TRACK_READ_STORAGE_KEY, map);
  } catch {
    /* 本地存储失败不阻塞列表 */
  }
}

/** 已读标记：优先 lastCommentAt，无评论时退回 trackedAt；空标记视为未读 */
export function trackReadMarker(
  lastCommentAt?: string | null,
  trackedAt?: string | null,
): string {
  return lastCommentAt || trackedAt || '';
}

export function isTrackMarkedRead(postId: string, marker: string): boolean {
  if (!postId || !marker) return false;
  return readTrackReadMap()[postId] === marker;
}

export function markTrackRead(postId: string, marker: string): TrackReadMap {
  const map = readTrackReadMap();
  if (postId && marker) {
    // delete 后重插，保证最近读过的记录排在末尾（超 100 条时先淘汰最旧）
    delete map[postId];
    map[postId] = marker;
  }
  writeTrackReadMap(map);
  return map;
}

export function markTracksRead(
  entries: Array<{ postId: string; marker: string }>,
): TrackReadMap {
  const map = readTrackReadMap();
  entries.forEach((entry) => {
    if (!entry.postId || !entry.marker) return;
    delete map[entry.postId];
    map[entry.postId] = entry.marker;
  });
  writeTrackReadMap(map);
  return map;
}
