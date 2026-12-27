// P32 功能图标素材生成脚本（64×64 透明 PNG）
// 数据源：@tabler/icons（MIT）outline / filled SVG；sharp 栅格化（与 generate-tabbar-icons.js 同管线）
// 风格：通用线性灰 #86909C（与 tabbar 未选中态一致，浅色/暗色均可读）、品牌强调深金 #C59A00
// 用法（项目根）：node apps/user-miniprogram/scripts/generate-p32-icons.js
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const SIZE = 64;
const OUT_DIR = path.join(__dirname, '..', 'assets', 'icons');
const ICON_ROOT = path.join(__dirname, '..', '..', '..', 'node_modules', '@tabler', 'icons', 'icons');

const NEUTRAL = '#86909C';
const ACCENT = '#C59A00';
const GOLD = '#E6A700';
const RED = '#E5484D';
const GREEN = '#00A96A';
const SILVER = '#8E99A6';
const BRONZE = '#C07A45';
const BLUE = '#5B8DEF';
const PINK = '#F06292';

// file -> 源图标；默认 outline + 中性灰，可用 color / set 覆盖
const ICONS = [
  ['ui-search', 'search'],
  ['ui-close', 'x'],
  ['ui-check-white', 'check', { color: '#FFFFFF' }],
  ['ui-check-dark', 'check', { color: '#1D2129' }],
  ['ui-close-white', 'x', { color: '#FFFFFF' }],
  ['ui-share-white', 'share', { color: '#FFFFFF' }],
  ['ui-search-white', 'search', { color: '#FFFFFF' }],
  ['ui-checkbox-on', 'square-check'],
  ['ui-checkbox-off', 'square'],
  ['ui-lock', 'lock'],
  ['ui-location', 'map-pin'],
  ['ui-clock', 'clock'],
  ['ui-star', 'star'],
  ['ui-star-filled', 'star', { set: 'filled', color: GOLD }],
  ['ui-heart', 'heart'],
  ['ui-heart-filled', 'heart', { set: 'filled', color: RED }],
  ['ui-comment', 'message-circle'],
  ['ui-eye', 'eye'],
  ['ui-settings', 'settings'],
  ['ui-warning', 'alert-triangle'],
  ['ui-shield', 'shield-check'],
  ['ui-share', 'share'],
  ['ui-plus', 'plus'],
  ['ui-camera', 'camera'],
  ['ui-image', 'photo'],
  ['ui-edit', 'pencil'],
  ['ui-gift', 'gift'],
  ['ui-crown', 'crown', { set: 'filled', color: ACCENT }],
  ['ui-sparkles', 'sparkles', { set: 'filled', color: ACCENT }],
  ['ui-chevron-down', 'chevron-down'],
  ['ui-chevron-up', 'chevron-up'],
  ['ui-arrow-right', 'arrow-right'],
  ['ui-arrow-up', 'arrow-up'],
  ['ui-refresh', 'refresh'],
  ['ui-user', 'user'],
  ['ui-users', 'users'],
  ['ui-store', 'building-store'],
  ['ui-board', 'layout-grid'],
  ['ui-hot', 'flame'],
  ['ui-errand', 'run'],
  ['ui-tutor', 'school'],
  ['ui-briefcase', 'briefcase'],
  ['ui-medal-1', 'medal', { color: GOLD }],
  ['ui-medal-2', 'medal', { color: SILVER }],
  ['ui-medal-3', 'medal', { color: BRONZE }],
  ['ui-trophy', 'trophy', { color: ACCENT }],
  ['ui-moon', 'moon-stars', { color: ACCENT }],
  ['ui-heart-handshake', 'heart-handshake', { color: ACCENT }],
  ['ui-mail', 'mail'],
  ['ui-inbox', 'inbox'],
  ['ui-coin', 'coin-yuan', { color: ACCENT }],
  ['ui-compass', 'compass'],
  ['ui-plane', 'plane', { color: ACCENT }],
  ['ui-thumb-down', 'thumb-down'],
  ['ui-bottle', 'bottle', { color: ACCENT }],
  ['ui-fish', 'fish', { color: ACCENT }],
  ['ui-id', 'id-badge-2'],
  ['ui-clipboard', 'clipboard-list'],
  ['ui-announce', 'speakerphone'],
  ['ui-mute', 'volume-off'],
  ['ui-emoji', 'mood-smile'],
  ['ui-keyboard', 'keyboard'],
  ['ui-microphone', 'microphone'],
  ['ui-city', 'building-community'],
  ['ui-device-mobile', 'device-mobile'],
  ['ui-dice', 'dice'],
  ['ui-brain', 'brain'],
  ['ui-target', 'target'],
  ['ui-scale', 'scale'],
  ['ui-bulb', 'bulb'],
  ['ui-hourglass', 'hourglass'],
  ['ui-success', 'circle-check', { color: GREEN }],
  ['ui-error', 'alert-circle', { color: RED }],
  ['ui-male', 'gender-male', { color: BLUE }],
  ['ui-female', 'gender-female', { color: PINK }],
  // 匿名头像预设 8 款（替代原 emoji 头像选项）
  ['ui-avatar-1', 'moon-stars', { color: '#8B7CF6' }],
  ['ui-avatar-2', 'cat', { color: '#F59E0B' }],
  ['ui-avatar-3', 'flower', { color: '#EC4899' }],
  ['ui-avatar-4', 'cloud', { color: '#60A5FA' }],
  ['ui-avatar-5', 'flame', { color: '#F97316' }],
  ['ui-avatar-6', 'leaf', { color: '#22C55E' }],
  ['ui-avatar-7', 'music', { color: '#14B8A6' }],
  ['ui-avatar-8', 'star', { color: '#EAB308' }],
];

async function render(iconName, color, set, outFile) {
  const svgPath = path.join(ICON_ROOT, set, `${iconName}.svg`);
  if (!fs.existsSync(svgPath)) throw new Error(`icon not found: ${set}/${iconName}.svg`);
  let svg = fs.readFileSync(svgPath, 'utf8');
  svg = svg
    .replace(/currentColor/g, color)
    .replace(/width="24"/, `width="${SIZE}"`)
    .replace(/height="24"/, `height="${SIZE}"`);
  await sharp(Buffer.from(svg))
    .resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ palette: true, quality: 85, compressionLevel: 9 })
    .toFile(outFile);
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let n = 0;
  let maxBytes = 0;
  const oversize = [];
  for (const [file, icon, opt] of ICONS) {
    const out = path.join(OUT_DIR, `${file}.png`);
    await render(icon, opt?.color || NEUTRAL, opt?.set || 'outline', out);
    const size = fs.statSync(out).size;
    if (size > maxBytes) maxBytes = size;
    if (size > 2048) oversize.push(`${file}:${size}B`);
    n += 1;
  }
  console.log(`generated ${n} icons -> ${OUT_DIR} (max ${maxBytes}B)`);
  if (oversize.length) console.warn(`over 2KB: ${oversize.join(', ')}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
