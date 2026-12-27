// P24-04 通用 Canvas 长图海报工具：复用 activity/detail 离屏 canvas 绘制模式。
// 不新增静态图片：图标/占位用字符与几何图形；配色走主题 palette（亮/暗）。
// 小程序码由后端 POST /share/poster/qrcode 返回 base64，写入 USER_DATA_PATH 临时文件后绘制（同名覆盖不堆积）。

export const POSTER_DESIGN_WIDTH = 375;

export type PosterHost =
  | WechatMiniprogram.Page.TrivialInstance
  | WechatMiniprogram.Component.TrivialInstance;

export interface PosterImage {
  path: string;
  width: number;
  height: number;
}

export interface PosterCanvasSize {
  width: number;
  height: number;
  scale: number;
}

export interface PosterPalette {
  bg: string;
  boxBg: string;
  textMain: string;
  textSub: string;
  textMuted: string;
  divider: string;
  themeColor: string;
  accentText: string;
  onDark: boolean;
}

export interface PosterQrSource {
  available: boolean;
  imageBase64: string | null;
  mock?: boolean;
  hint?: string;
}

export interface PosterDrawOptions {
  canvasId: string;
  host: PosterHost;
  width: number;
  height: number;
  palette: PosterPalette;
  qrPath: string | null;
}

export interface PostPosterVoteOption {
  text: string;
  percentText: string;
}

export interface PostPosterInput {
  content: string;
  images: string[];
  videoUrl: string | null;
  videoCover: string | null;
  vote: { title: string; totalText: string; options: PostPosterVoteOption[] } | null;
  boardName: string | null;
  tags: string[];
  authorName: string;
  authorAvatarUrl: string | null;
  isAnonymous: boolean;
  timeText: string;
  // P26-W3 围观/投票数（有数据才显示：有投票取 N 人投票，否则取 N 人围观）
  statsText: string;
}

export interface PartyPosterInput {
  content: string;
  images: string[];
  tagName: string;
  locationName: string | null;
  memberCount: number;
  total: number;
  hostName: string;
  hostAvatarUrl: string | null;
  stateText: string;
}

export interface ReferralPosterInput {
  code: string;
  nickname: string;
}

const POST_CONTENT_LINE_HEIGHT = 23;
const POST_CONTENT_MAX_LINES = 8;
const PARTY_CONTENT_MAX_LINES = 7;
const POSTER_IMAGES_MAX = 4;
const FOOTER_DESIGN_HEIGHT = 112;
const POSTER_BOTTOM_PAD = 20;

// 实际画布宽度取 windowWidth（=750rpx），设计稿按 375 宽等比换算
export function getPosterCanvasWidth(): number {
  try {
    const info = wx.getWindowInfo();
    if (info && info.windowWidth > 0) return info.windowWidth;
  } catch {
    // 低版本基础库/开发者工具异常兜底
  }
  return POSTER_DESIGN_WIDTH;
}

export function resolvePosterCanvas(designHeight: number): PosterCanvasSize {
  const width = getPosterCanvasWidth();
  const scale = width / POSTER_DESIGN_WIDTH;
  return { width, height: Math.round(designHeight * scale), scale };
}

function getPixelRatio(): number {
  try {
    const ratio = wx.getWindowInfo().pixelRatio || 2;
    return Math.min(Math.max(ratio, 1), 3);
  } catch {
    return 2;
  }
}

export function readableTextColor(hex: string): string {
  const normalized = (hex || '').replace('#', '');
  if (normalized.length !== 6) return '#FFFFFF';
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return '#FFFFFF';
  return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? '#1D2129' : '#FFFFFF';
}

export function resolvePosterPalette(themeColor: string, onDark: boolean): PosterPalette {
  const color = themeColor || '#F9C801';
  return {
    bg: onDark ? '#1A1A2A' : '#FFFFFF',
    boxBg: onDark ? '#232338' : '#F5F6F8',
    textMain: onDark ? '#E8E8F0' : '#1D2129',
    textSub: onDark ? '#A9A9B8' : '#4E5969',
    textMuted: onDark ? '#7C7C90' : '#86909C',
    divider: onDark ? '#2E2E40' : '#E5E6EB',
    themeColor: color,
    accentText: readableTextColor(color),
    onDark,
  };
}

export function resolvePosterImage(src: string | null | undefined): Promise<PosterImage | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    wx.getImageInfo({
      src,
      success: (res) => {
        if (!res.width || !res.height) {
          resolve(null);
          return;
        }
        resolve({ path: res.path, width: res.width, height: res.height });
      },
      fail: () => resolve(null),
    });
  });
}

// base64 小程序码写临时文件（同名覆盖，避免 USER_DATA_PATH 堆积）；失败返回 null 走降级占位
export function resolvePosterQrFile(key: string, qr: PosterQrSource | null | undefined): Promise<string | null> {
  if (!qr || !qr.available || !qr.imageBase64) return Promise.resolve(null);
  const safeKey = key.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'default';
  const filePath = `${wx.env.USER_DATA_PATH}/poster-qr-${safeKey}.png`;
  return new Promise((resolve) => {
    wx.getFileSystemManager().writeFile({
      filePath,
      data: qr.imageBase64 as string,
      encoding: 'base64',
      success: () => resolve(filePath),
      fail: () => resolve(null),
    });
  });
}

function traceRoundedRect(
  ctx: WechatMiniprogram.CanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function fillRoundedRect(
  ctx: WechatMiniprogram.CanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
) {
  ctx.setFillStyle(fill);
  traceRoundedRect(ctx, x, y, w, h, r);
  ctx.fill();
}

function drawImageCover(
  ctx: WechatMiniprogram.CanvasContext,
  img: PosterImage,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
) {
  const boxRatio = w / h;
  const imgRatio = img.width / img.height;
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;
  if (imgRatio > boxRatio) {
    sw = img.height * boxRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / boxRatio;
    sy = (img.height - sh) / 2;
  }
  ctx.save();
  if (radius > 0) {
    traceRoundedRect(ctx, x, y, w, h, radius);
    ctx.clip();
  }
  ctx.drawImage(img.path, sx, sy, sw, sh, x, y, w, h);
  ctx.restore();
}

function drawPlaceholderBox(
  ctx: WechatMiniprogram.CanvasContext,
  palette: PosterPalette,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  text: string,
  fontSize: number,
) {
  fillRoundedRect(ctx, x, y, w, h, radius, palette.boxBg);
  ctx.setFillStyle(palette.textMuted);
  ctx.setTextAlign('center');
  ctx.setTextBaseline('middle');
  ctx.setFontSize(fontSize);
  ctx.fillText(text, x + w / 2, y + h / 2);
  ctx.setTextAlign('left');
  ctx.setTextBaseline('top');
}

// 自动换行（按字符测量宽度），超过 maxLines 时末行截断加省略号
export function wrapPosterText(
  ctx: WechatMiniprogram.CanvasContext,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  const chars = Array.from((text ?? '').replace(/\s+/g, ' ').trim());
  let current = '';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? '';
    const next = current + ch;
    if (current && ctx.measureText(next).width > maxWidth) {
      if (lines.length === maxLines - 1) {
        let clipped = current;
        while (clipped && ctx.measureText(`${clipped}…`).width > maxWidth) clipped = clipped.slice(0, -1);
        lines.push(`${clipped}…`);
        return lines;
      }
      lines.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

export function fitPosterText(
  ctx: WechatMiniprogram.CanvasContext,
  text: string,
  maxWidth: number,
): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  const chars = Array.from(clean);
  let current = '';
  for (const ch of chars) {
    if (ctx.measureText(`${current}${ch}…`).width > maxWidth) break;
    current += ch;
  }
  return `${current}…`;
}

function estimatePosterLines(text: string, charsPerLine: number, maxLines: number): number {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return 0;
  return Math.min(maxLines, Math.max(1, Math.ceil(Array.from(clean).length / charsPerLine)));
}

function authorInitial(name: string): string {
  const clean = (name ?? '').trim();
  return clean ? clean.slice(0, 1) : '墙';
}

function flushPosterCanvas(
  ctx: WechatMiniprogram.CanvasContext,
  canvasId: string,
  host: PosterHost,
  width: number,
  height: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    ctx.draw(false, () => {
      const dpr = getPixelRatio();
      wx.canvasToTempFilePath(
        {
          canvasId,
          x: 0,
          y: 0,
          width,
          height,
          destWidth: Math.round(width * dpr),
          destHeight: Math.round(height * dpr),
          fileType: 'png',
          success: (res) => resolve(res.tempFilePath),
          fail: reject,
        },
        host,
      );
    });
  });
}

function drawBrandBand(
  ctx: WechatMiniprogram.CanvasContext,
  palette: PosterPalette,
  width: number,
  scale: number,
  bandHeight: number,
  title: string,
  subtitle: string,
) {
  const h = bandHeight * scale;
  ctx.setFillStyle(palette.themeColor);
  ctx.fillRect(0, 0, width, h);
  ctx.setFillStyle(palette.accentText);
  ctx.setTextAlign('center');
  ctx.setTextBaseline('middle');
  ctx.setFontSize(20 * scale);
  ctx.fillText(title, width / 2, h * 0.42);
  ctx.setFontSize(12 * scale);
  ctx.fillText(subtitle, width / 2, h * 0.72);
  ctx.setTextAlign('left');
  ctx.setTextBaseline('top');
}

function drawPosterFooter(
  ctx: WechatMiniprogram.CanvasContext,
  palette: PosterPalette,
  scale: number,
  footerY: number,
  qrPath: string | null,
  title: string,
  sub: string,
  hint: string,
) {
  const px = (v: number) => v * scale;
  const x = px(20);
  const w = px(335);
  const h = px(FOOTER_DESIGN_HEIGHT);
  fillRoundedRect(ctx, x, footerY, w, h, px(14), palette.boxBg);
  const qrBoxSize = px(88);
  const qrX = x + w - px(12) - qrBoxSize;
  const qrY = footerY + px(12);
  if (qrPath) {
    fillRoundedRect(ctx, qrX, qrY, qrBoxSize, qrBoxSize, px(8), '#FFFFFF');
    ctx.drawImage(qrPath, qrX + px(4), qrY + px(4), px(80), px(80));
  } else {
    fillRoundedRect(ctx, qrX, qrY, qrBoxSize, qrBoxSize, px(10), palette.themeColor);
    ctx.setFillStyle(palette.accentText);
    ctx.setTextAlign('center');
    ctx.setTextBaseline('middle');
    ctx.setFontSize(px(22));
    ctx.fillText('墙', qrX + qrBoxSize / 2, qrY + qrBoxSize / 2 + px(1));
  }
  const textX = x + px(16);
  const textMax = qrX - px(12) - textX;
  ctx.setTextAlign('left');
  ctx.setTextBaseline('top');
  ctx.setFillStyle(palette.textMain);
  ctx.setFontSize(px(14));
  ctx.fillText(fitPosterText(ctx, title, textMax), textX, footerY + px(28));
  ctx.setFillStyle(palette.textSub);
  ctx.setFontSize(px(12));
  ctx.fillText(fitPosterText(ctx, sub, textMax), textX, footerY + px(54));
  ctx.setFillStyle(palette.textMuted);
  ctx.setFontSize(px(11));
  ctx.fillText(fitPosterText(ctx, hint, textMax), textX, footerY + px(76));
}

function footerTitle(hasQr: boolean): string {
  return hasQr ? '长按识别小程序码' : '微信搜索「温州大学校园墙」';
}

function footerHint(): string {
  return '查看完整内容 · 发现更多校园动态';
}

// ===== 帖子长图海报 =====

// P26-W3 帖子海报图片对齐逆向 imageShare：最多 2 张缩略图（多图时第 2 张叠「共 N 图」遮罩）
function postMediaPlan(input: PostPosterInput): { height: number } {
  if (input.images.length > 0) {
    return { height: input.images.length === 1 ? 190 : 128 };
  }
  if (input.videoUrl) return { height: 168 };
  return { height: 0 };
}

function postVotePlanHeight(input: PostPosterInput): number {
  if (!input.vote) return 0;
  const optionCount = Math.min(input.vote.options.length, 4);
  return 34 + 22 + optionCount * 22 + 20;
}

function postMetaText(input: PostPosterInput): string {
  const parts: string[] = [];
  if (input.boardName) parts.push(`版块：${input.boardName}`);
  if (input.tags.length > 0) parts.push(input.tags.slice(0, 4).map((t) => `#${t}`).join(' '));
  return parts.join('  ');
}

function postWatermarkText(): string {
  return '温州大学';
}

export function planPostPosterHeight(input: PostPosterInput): number {
  let y = 92 + 18 + 44 + 12;
  const lines = estimatePosterLines(input.content, 17, POST_CONTENT_MAX_LINES);
  if (lines > 0) y += lines * POST_CONTENT_LINE_HEIGHT + 14;
  const media = postMediaPlan(input);
  if (media.height > 0) y += media.height + 12;
  const voteH = postVotePlanHeight(input);
  if (voteH > 0) y += voteH + 12;
  if (postMetaText(input)) y += 24 + 12;
  return Math.max(400, Math.round(y + 14 + FOOTER_DESIGN_HEIGHT + POSTER_BOTTOM_PAD));
}

export async function drawPostPoster(opts: PosterDrawOptions, input: PostPosterInput): Promise<string> {
  const { canvasId, host, width, height, palette, qrPath } = opts;
  const s = width / POSTER_DESIGN_WIDTH;
  const px = (v: number) => v * s;
  const ctx = wx.createCanvasContext(canvasId, host);

  ctx.setFillStyle(palette.bg);
  ctx.fillRect(0, 0, width, height);
  drawBrandBand(ctx, palette, width, s, 92, '温州大学校园墙', '分享自校园墙');

  // P26-W3 校名水印（对齐逆向 imageShare watermarking「温州大学」）
  ctx.save();
  ctx.translate(width / 2, px(230));
  ctx.rotate(-0.2);
  ctx.setFillStyle(palette.onDark ? 'rgba(255,255,255,0.1)' : 'rgba(29,33,41,0.07)');
  ctx.setTextAlign('center');
  ctx.setTextBaseline('middle');
  ctx.setFontSize(px(54));
  ctx.fillText(postWatermarkText(), 0, 0);
  ctx.restore();

  // 作者行：匿名帖只用匿名昵称 + 主题色首字头像，不读取真实头像
  let y = 110;
  const avatar = input.isAnonymous ? null : await resolvePosterImage(input.authorAvatarUrl);
  const avatarX = px(24);
  const avatarY = px(y);
  const avatarSize = px(40);
  if (avatar) {
    drawImageCover(ctx, avatar, avatarX, avatarY, avatarSize, avatarSize, avatarSize / 2);
  } else {
    ctx.setFillStyle(palette.themeColor);
    ctx.beginPath();
    ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.setFillStyle(palette.accentText);
    ctx.setTextAlign('center');
    ctx.setTextBaseline('middle');
    ctx.setFontSize(px(17));
    ctx.fillText(authorInitial(input.authorName), avatarX + avatarSize / 2, avatarY + avatarSize / 2 + px(1));
  }
  ctx.setTextAlign('left');
  ctx.setTextBaseline('top');
  ctx.setFillStyle(palette.textMain);
  ctx.setFontSize(px(15));
  ctx.fillText(fitPosterText(ctx, input.authorName || '匿名同学', px(230)), avatarX + avatarSize + px(10), px(y + 1));
  ctx.setFillStyle(palette.textMuted);
  ctx.setFontSize(px(11));
  const subText = `${input.isAnonymous ? '匿名发布 · ' : ''}${input.timeText || ''}`;
  const statsText = input.statsText || '';
  ctx.fillText(
    fitPosterText(ctx, subText, px(statsText ? 190 : 250)),
    avatarX + avatarSize + px(10),
    px(y + 24),
  );
  if (statsText) {
    ctx.setTextAlign('right');
    ctx.fillText(fitPosterText(ctx, statsText, px(90)), px(351), px(y + 24));
    ctx.setTextAlign('left');
  }
  y = 110 + 44 + 12;

  // 正文（超长截断，最多 8 行）
  ctx.setFillStyle(palette.textMain);
  ctx.setFontSize(px(15));
  ctx.setTextAlign('left');
  ctx.setTextBaseline('top');
  const lines = wrapPosterText(ctx, input.content, px(327), POST_CONTENT_MAX_LINES);
  lines.forEach((line, i) => ctx.fillText(line, px(24), px(y + i * POST_CONTENT_LINE_HEIGHT)));
  if (lines.length > 0) y += lines.length * POST_CONTENT_LINE_HEIGHT + 14;

  // 图片（P26-W3：对齐逆向 2 图缩略；多图时第 2 张叠「共 N 图」遮罩）/ 视频封面
  const media = postMediaPlan(input);
  if (media.height > 0) {
    if (input.images.length > 0) {
      const visible = input.images.slice(0, 2);
      const resolved = await Promise.all(visible.map((src) => resolvePosterImage(src)));
      if (visible.length === 1) {
        const single = resolved[0];
        if (single) drawImageCover(ctx, single, px(24), px(y), px(327), px(190), px(12));
        else drawPlaceholderBox(ctx, palette, px(24), px(y), px(327), px(190), px(12), '图片加载失败', px(13));
      } else {
        const gap = px(8);
        const cellW = (px(327) - gap) / 2;
        const cellH = px(128);
        resolved.forEach((img, i) => {
          const cx = px(24) + i * (cellW + gap);
          const cy = px(y);
          if (img) drawImageCover(ctx, img, cx, cy, cellW, cellH, px(10));
          else drawPlaceholderBox(ctx, palette, cx, cy, cellW, cellH, px(10), '图片加载失败', px(12));
          if (i === 1 && input.images.length > 2) {
            ctx.setFillStyle('rgba(0,0,0,0.45)');
            traceRoundedRect(ctx, cx, cy, cellW, cellH, px(10));
            ctx.fill();
            ctx.setFillStyle('#FFFFFF');
            ctx.setTextAlign('center');
            ctx.setTextBaseline('middle');
            ctx.setFontSize(px(14));
            ctx.fillText(`共 ${input.images.length} 图`, cx + cellW / 2, cy + cellH / 2);
            ctx.setTextAlign('left');
            ctx.setTextBaseline('top');
          }
        });
      }
      y += media.height + 12;
    } else if (input.videoUrl) {
      const cover = await resolvePosterImage(input.videoCover);
      if (cover) drawImageCover(ctx, cover, px(24), px(y), px(327), px(168), px(12));
      else fillRoundedRect(ctx, px(24), px(y), px(327), px(168), px(12), palette.boxBg);
      ctx.setFillStyle('rgba(0,0,0,0.5)');
      ctx.beginPath();
      ctx.arc(px(24) + px(163.5), px(y) + px(84), px(24), 0, Math.PI * 2);
      ctx.fill();
      ctx.setFillStyle('#FFFFFF');
      ctx.setTextAlign('center');
      ctx.setTextBaseline('middle');
      ctx.setFontSize(px(22));
      ctx.fillText('▶', px(24) + px(163.5) + px(1), px(y) + px(84) + px(1));
      ctx.setTextAlign('left');
      ctx.setTextBaseline('top');
      y += media.height + 12;
    }
  }

  // 投票卡（标题 + 最多 4 个选项 + 参与数）
  if (input.vote) {
    const vote = input.vote;
    const options = vote.options.slice(0, 4);
    const boxH = postVotePlanHeight(input);
    fillRoundedRect(ctx, px(24), px(y), px(327), px(boxH), px(12), palette.boxBg);
    ctx.setFillStyle(palette.textMain);
    ctx.setFontSize(px(13));
    ctx.setTextAlign('left');
    ctx.setTextBaseline('top');
    ctx.fillText(fitPosterText(ctx, vote.title || '投票', px(295)), px(40), px(y + 12));
    const optionsTop = y + 34 + 8;
    options.forEach((o, i) => {
      ctx.setFillStyle(palette.textSub);
      ctx.setFontSize(px(12));
      ctx.setTextAlign('left');
      ctx.fillText(fitPosterText(ctx, `${i + 1}. ${o.text}`, px(252)), px(40), px(optionsTop + i * 22));
      ctx.setFillStyle(palette.textMuted);
      ctx.setFontSize(px(11));
      ctx.setTextAlign('right');
      ctx.fillText(o.percentText || '', px(335), px(optionsTop + i * 22 + 1));
    });
    ctx.setTextAlign('left');
    ctx.setFillStyle(palette.textMuted);
    ctx.setFontSize(px(11));
    ctx.fillText(fitPosterText(ctx, `投票 · ${vote.totalText || ''}`, px(295)), px(40), px(y + boxH - 22));
    y += boxH + 12;
  }

  // 版块 / 话题标签
  const meta = postMetaText(input);
  if (meta) {
    ctx.setFillStyle(palette.textMuted);
    ctx.setFontSize(px(11));
    ctx.setTextAlign('left');
    ctx.setTextBaseline('top');
    ctx.fillText(fitPosterText(ctx, meta, px(327)), px(24), px(y));
    y += 24 + 12;
  }

  const footerY = height - px(POSTER_BOTTOM_PAD) - px(FOOTER_DESIGN_HEIGHT);
  drawPosterFooter(
    ctx,
    palette,
    s,
    footerY,
    qrPath,
    footerTitle(!!qrPath),
    '温州大学校园墙',
    footerHint(),
  );

  return flushPosterCanvas(ctx, canvasId, host, width, height);
}

// ===== 攒局海报 =====

function partyInfoLines(input: PartyPosterInput): string[] {
  const lines: string[] = [`主题：${input.tagName || '攒局'}`];
  if (input.locationName) lines.push(`地点：${input.locationName}`);
  lines.push(`已攒 ${input.memberCount}/${input.total} 人`);
  lines.push(`局长：${input.hostName || '同学'}`);
  return lines;
}

function partyMediaHeight(input: PartyPosterInput): number {
  if (input.images.length === 0) return 0;
  const count = Math.min(input.images.length, POSTER_IMAGES_MAX);
  if (count === 1) return 190;
  const rows = count <= 2 ? 1 : 2;
  return rows * 128 + (rows - 1) * 8;
}

export function planPartyPosterHeight(input: PartyPosterInput): number {
  let y = 92 + 16 + 26 + 12;
  const lines = estimatePosterLines(input.content, 17, PARTY_CONTENT_MAX_LINES);
  if (lines > 0) y += lines * POST_CONTENT_LINE_HEIGHT + 14;
  const mediaH = partyMediaHeight(input);
  if (mediaH > 0) y += mediaH + 12;
  const infoLines = partyInfoLines(input);
  y += 24 + infoLines.length * 22;
  return Math.max(400, Math.round(y + 14 + FOOTER_DESIGN_HEIGHT + POSTER_BOTTOM_PAD));
}

export async function drawPartyPoster(opts: PosterDrawOptions, input: PartyPosterInput): Promise<string> {
  const { canvasId, host, width, height, palette, qrPath } = opts;
  const s = width / POSTER_DESIGN_WIDTH;
  const px = (v: number) => v * s;
  const ctx = wx.createCanvasContext(canvasId, host);

  ctx.setFillStyle(palette.bg);
  ctx.fillRect(0, 0, width, height);
  drawBrandBand(ctx, palette, width, s, 92, '温州大学校园墙', '攒局 · 一起玩');

  // 主题标签 + 局状态
  let y = 92 + 16;
  ctx.setFontSize(px(12));
  const tagText = fitPosterText(ctx, `#${input.tagName || '攒局'}`, px(190));
  const tagWidth = Math.min(px(210), ctx.measureText(tagText).width + px(24));
  fillRoundedRect(ctx, px(24), px(y), tagWidth, px(26), px(13), palette.themeColor);
  ctx.setFillStyle(palette.accentText);
  ctx.setTextAlign('left');
  ctx.setTextBaseline('middle');
  ctx.fillText(tagText, px(24) + px(12), px(y) + px(14));
  ctx.setFillStyle(palette.textMuted);
  ctx.setFontSize(px(12));
  ctx.setTextAlign('right');
  ctx.fillText(fitPosterText(ctx, input.stateText || '', px(110)), px(351), px(y) + px(14));
  ctx.setTextAlign('left');
  ctx.setTextBaseline('top');
  y = 92 + 16 + 26 + 12;

  // 正文（超长截断）
  ctx.setFillStyle(palette.textMain);
  ctx.setFontSize(px(15));
  ctx.setTextAlign('left');
  ctx.setTextBaseline('top');
  const lines = wrapPosterText(ctx, input.content, px(327), PARTY_CONTENT_MAX_LINES);
  lines.forEach((line, i) => ctx.fillText(line, px(24), px(y + i * POST_CONTENT_LINE_HEIGHT)));
  if (lines.length > 0) y += lines.length * POST_CONTENT_LINE_HEIGHT + 14;

  // 图片（最多 4 张）
  const mediaH = partyMediaHeight(input);
  if (mediaH > 0) {
    const visible = input.images.slice(0, POSTER_IMAGES_MAX);
    const resolved = await Promise.all(visible.map((src) => resolvePosterImage(src)));
    if (visible.length === 1) {
      const single = resolved[0];
      if (single) drawImageCover(ctx, single, px(24), px(y), px(327), px(190), px(12));
      else drawPlaceholderBox(ctx, palette, px(24), px(y), px(327), px(190), px(12), '图片加载失败', px(13));
    } else {
      const gap = px(8);
      const cellW = (px(327) - gap) / 2;
      const cellH = px(128);
      resolved.forEach((img, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const cx = px(24) + col * (cellW + gap);
        const cy = px(y) + row * (cellH + gap);
        if (img) drawImageCover(ctx, img, cx, cy, cellW, cellH, px(10));
        else drawPlaceholderBox(ctx, palette, cx, cy, cellW, cellH, px(10), '图片加载失败', px(12));
        if (i === POSTER_IMAGES_MAX - 1 && input.images.length > POSTER_IMAGES_MAX) {
          ctx.setFillStyle('rgba(0,0,0,0.45)');
          traceRoundedRect(ctx, cx, cy, cellW, cellH, px(10));
          ctx.fill();
          ctx.setFillStyle('#FFFFFF');
          ctx.setTextAlign('center');
          ctx.setTextBaseline('middle');
          ctx.setFontSize(px(18));
          ctx.fillText(`+${input.images.length - POSTER_IMAGES_MAX}`, cx + cellW / 2, cy + cellH / 2);
          ctx.setTextAlign('left');
          ctx.setTextBaseline('top');
        }
      });
    }
    y += mediaH + 12;
  }

  // 攒局信息卡
  const infoLines = partyInfoLines(input);
  const infoH = 24 + infoLines.length * 22;
  fillRoundedRect(ctx, px(24), px(y), px(327), px(infoH), px(12), palette.boxBg);
  ctx.setTextAlign('left');
  ctx.setTextBaseline('top');
  infoLines.forEach((line, i) => {
    ctx.setFillStyle(i === 0 ? palette.textMain : palette.textSub);
    ctx.setFontSize(px(12));
    ctx.fillText(fitPosterText(ctx, line, px(295)), px(40), px(y + 14 + i * 22));
  });

  const footerY = height - px(POSTER_BOTTOM_PAD) - px(FOOTER_DESIGN_HEIGHT);
  drawPosterFooter(
    ctx,
    palette,
    s,
    footerY,
    qrPath,
    footerTitle(!!qrPath),
    '温州大学校园墙',
    '查看攒局详情 · 一起来玩',
  );

  return flushPosterCanvas(ctx, canvasId, host, width, height);
}

// ===== 邀请注册海报 =====

const REFERRAL_POSTER_DESIGN_HEIGHT = 560;

export function planReferralPosterHeight(): number {
  return REFERRAL_POSTER_DESIGN_HEIGHT;
}

export async function drawReferralPoster(
  opts: PosterDrawOptions,
  input: ReferralPosterInput,
): Promise<string> {
  const { canvasId, host, width, height, palette, qrPath } = opts;
  const s = width / POSTER_DESIGN_WIDTH;
  const px = (v: number) => v * s;
  const ctx = wx.createCanvasContext(canvasId, host);

  ctx.setFillStyle(palette.bg);
  ctx.fillRect(0, 0, width, height);
  drawBrandBand(ctx, palette, width, s, 116, '温州大学校园墙', '邀请你一起加入');

  // 邀请人
  ctx.setFillStyle(palette.textMain);
  ctx.setFontSize(px(15));
  ctx.setTextAlign('center');
  ctx.setTextBaseline('top');
  const inviter = `${input.nickname || '同学'} 邀请你加入温州大学校园墙`;
  ctx.fillText(fitPosterText(ctx, inviter, px(327)), width / 2, px(140));

  // 邀请码卡片
  fillRoundedRect(ctx, px(24), px(170), px(327), px(150), px(16), palette.boxBg);
  ctx.setFillStyle(palette.textSub);
  ctx.setFontSize(px(13));
  ctx.fillText('我的邀请码', width / 2, px(190));
  ctx.setFillStyle(palette.textMain);
  ctx.setFontSize(px(40));
  ctx.setTextBaseline('middle');
  ctx.fillText(input.code || '------', width / 2, px(248));
  ctx.setFillStyle(palette.textMuted);
  ctx.setFontSize(px(11));
  ctx.setTextBaseline('top');
  ctx.fillText('好友注册时填写此码，即记为你邀请', width / 2, px(288));

  // 小程序码（可用则白底绘制；不可用降级为品牌占位）
  const qrBox = px(150);
  const qrX = (width - qrBox) / 2;
  const qrY = px(342);
  if (qrPath) {
    fillRoundedRect(ctx, qrX, qrY, qrBox, qrBox, px(16), '#FFFFFF');
    ctx.drawImage(qrPath, qrX + px(8), qrY + px(8), px(134), px(134));
  } else {
    fillRoundedRect(ctx, qrX, qrY, qrBox, qrBox, px(16), palette.boxBg);
    ctx.setFillStyle(palette.themeColor);
    ctx.beginPath();
    ctx.arc(width / 2, qrY + qrBox / 2, px(38), 0, Math.PI * 2);
    ctx.fill();
    ctx.setFillStyle(palette.accentText);
    ctx.setTextAlign('center');
    ctx.setTextBaseline('middle');
    ctx.setFontSize(px(22));
    ctx.fillText('墙', width / 2, qrY + qrBox / 2 + px(1));
    ctx.setTextBaseline('top');
  }
  ctx.setTextAlign('center');
  ctx.setTextBaseline('top');
  ctx.setFillStyle(palette.textSub);
  ctx.setFontSize(px(13));
  ctx.fillText(qrPath ? '长按识别小程序码 立即加入' : '微信搜索「温州大学校园墙」', width / 2, px(508));
  ctx.setFillStyle(palette.textMuted);
  ctx.setFontSize(px(11));
  ctx.fillText('打开小程序 · 注册时填写邀请码', width / 2, px(532));

  return flushPosterCanvas(ctx, canvasId, host, width, height);
}

// ===== 保存相册 / 转发好友（授权引导 + 回退预览） =====

export function savePosterToAlbum(path: string): void {
  wx.saveImageToPhotosAlbum({
    filePath: path,
    success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
    fail: (error) => {
      const errMsg = error?.errMsg ?? '';
      if (/cancel/i.test(errMsg)) return;
      if (/auth|authorize|deny|permission/i.test(errMsg)) {
        wx.showModal({
          title: '需要相册权限',
          content: '请在设置中允许保存图片到相册',
          confirmText: '去设置',
          success: (res) => {
            if (res.confirm) wx.openSetting({});
          },
        });
        return;
      }
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    },
  });
}

// 优先微信原生图片分享菜单；基础库/机型不支持时回退预览并提示长按转发
export function sharePosterToFriend(path: string): void {
  const wxApi = wx as typeof wx & {
    showShareImageMenu?: (options: {
      path: string;
      fail?: (error: { errMsg?: string }) => void;
    }) => void;
  };
  if (typeof wxApi.showShareImageMenu !== 'function') {
    previewPosterForShare(path);
    return;
  }
  wxApi.showShareImageMenu({
    path,
    fail: (error) => {
      if ((error?.errMsg ?? '').includes('cancel')) return;
      previewPosterForShare(path);
    },
  });
}

function previewPosterForShare(path: string): void {
  wx.previewImage({ current: path, urls: [path] });
  wx.showToast({ title: '长按图片可转发给好友', icon: 'none' });
}

export function showPosterActionSheet(path: string, options?: { saveOnly?: boolean }): void {
  // P26-W3 帖子海报对齐逆向仅保留保存；其他海报入口默认仍提供保存/转发
  if (options?.saveOnly) {
    savePosterToAlbum(path);
    return;
  }
  wx.showActionSheet({
    itemList: ['保存到相册', '转发给好友'],
    success: (res) => {
      if (res.tapIndex === 0) savePosterToAlbum(path);
      else if (res.tapIndex === 1) sharePosterToFriend(path);
    },
  });
}
