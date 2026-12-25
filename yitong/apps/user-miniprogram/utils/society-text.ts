// P18-7 社团名称关键词分段（对齐逆向 society/search 的 name 分段高亮）
// 纯函数：大小写不敏感；用 indexOf 而非正则，关键词含特殊字符也安全；输出带稳定 key 供 WXML wx:key 使用。
export interface SocietyNamePart {
  k: number;
  text: string;
  hit: boolean;
}

export function splitSocietyName(name: string, keyword?: string | null): SocietyNamePart[] {
  const src = String(name ?? '');
  if (!src) return [];
  const kw = String(keyword ?? '').trim();
  if (!kw) return [{ k: 0, text: src, hit: false }];
  const lowerSrc = src.toLowerCase();
  const lowerKw = kw.toLowerCase();
  const parts: SocietyNamePart[] = [];
  let cursor = 0;
  let k = 0;
  while (cursor < src.length) {
    const idx = lowerSrc.indexOf(lowerKw, cursor);
    if (idx < 0) break;
    if (idx > cursor) {
      parts.push({ k: k++, text: src.slice(cursor, idx), hit: false });
    }
    parts.push({ k: k++, text: src.slice(idx, idx + kw.length), hit: true });
    cursor = idx + kw.length;
  }
  if (cursor < src.length) {
    parts.push({ k: k++, text: src.slice(cursor), hit: false });
  }
  if (!parts.length) {
    parts.push({ k: 0, text: src, hit: false });
  }
  return parts;
}
