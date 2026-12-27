// P32 插画/空态/头像/聊天皮肤缩略图生成（wan2.7-image-pro，key 从 ~/.claude/settings.json env.ANTHROPIC_AUTH_TOKEN 读取，不落仓库）
// 统一扁平校园风 + 品牌暖黄 #F9C801；不出现竞品文字/logo/真人脸；可重复执行
//
// 用法（项目根）：node apps/user-miniprogram/scripts/generate-p32-images.mjs
// 可选环境变量：
//   REFRESH=1            覆盖已存在文件（默认已存在且有效则跳过）
//   ONLY=a.jpg,b.png     仅生成指定文件（逗号分隔）
//   DRY_RUN=1            只打印将要生成的任务与参数，不调用接口
//   WAN_IMAGE_SIZE=1024*1024  生图尺寸（默认 1024*1024；可按模型支持改为 1024*1536 等）
//   WAN_CONCURRENCY=4    并发数（默认 4）
//   WAN_QUALITY=78       jpg 压缩质量（默认 78）
//   TRIM_WATERMARK=1     压缩前裁掉源图底部 6%（用于上游模型在底部带水印时；默认关闭）
//   RETRY_MAX=3          单张最大重试次数（默认 3）
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const sharp = require('sharp');

const SETTINGS_PATH = path.join(process.env.USERPROFILE || 'C:/Users/24235', '.claude/settings.json');
const ENDPOINT = 'https://token-plan.maas.qianwenaiapi.com/api/v1/services/aigc/multimodal-generation/generation';
const OUT = path.join(import.meta.dirname, '..', 'assets', 'images');
const REFRESH = process.env.REFRESH === '1';
const DRY_RUN = process.env.DRY_RUN === '1';
const ONLY = new Set((process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean));
const IMAGE_SIZE = process.env.WAN_IMAGE_SIZE || '1024*1024';
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.WAN_CONCURRENCY) || 4));
const JPG_QUALITY = Math.max(40, Math.min(95, Number(process.env.WAN_QUALITY) || 78));
const TRIM_WATERMARK = process.env.TRIM_WATERMARK === '1';
const RETRY_MAX = Math.max(1, Math.min(6, Number(process.env.RETRY_MAX) || 3));

const STYLE = '扁平化2D矢量插画，可爱卡通贴纸风，干净粗描边，简洁几何形状，温州大学校园元素，暖黄色#F9C801点缀，柔和奶油色背景，极简，不要写实，不要摄影，不要文字，不要字母，不要logo，不要水印，不要竞品品牌';
const WALLPAPER = '柔和的抽象粉彩渐变背景，细微光斑与形状，扁平2D插画，不要写实，不要照片，不要文字，不要人物，简约手机聊天壁纸';

const IMAGES = [
  { file: 'empty-post.jpg', w: 320, h: 240, prompt: `空状态插画：一块空白公告栏，几张便签纸和一架小纸飞机，${STYLE}` },
  { file: 'empty-search.jpg', w: 320, h: 240, prompt: `空状态插画：一个大放大镜放在柔软云朵和一片小树叶上方，${STYLE}` },
  { file: 'empty-chat.jpg', w: 320, h: 240, prompt: `空状态插画：两个重叠的对话气泡，小圆点和一颗小爱心，${STYLE}` },
  { file: 'empty-job.jpg', w: 320, h: 240, prompt: `空状态插画：一个简洁公文包，旁边一颗小星星徽章，${STYLE}` },
  { file: 'empty-activity.jpg', w: 320, h: 240, prompt: `空状态插画：一页简单日历，彩纸屑和一面小旗子，${STYLE}` },
  { file: 'empty-bottle.jpg', w: 320, h: 240, prompt: `空状态插画：一个玻璃漂流瓶载着卷起的纸条和小爱心，漂浮在柔和蓝色波浪上，${STYLE}` },
  { file: 'avatar-default.png', w: 180, h: 180, png: true, prompt: '简单的扁平矢量默认头像：一个暖黄色圆形小吉祥物脸，两个圆点眼睛和小微笑，纯奶油色背景，居中，极简可爱贴纸风，不要头发，不要真人，不要写实脸，不要照片，不要文字，不要logo' },
  { file: 'chat-theme-sakura.jpg', w: 240, h: 320, prompt: `粉嫩樱花渐变，${WALLPAPER}` },
  { file: 'chat-theme-ocean.jpg', w: 240, h: 320, prompt: `天蓝色海洋渐变，细微气泡，${WALLPAPER}` },
  { file: 'chat-theme-matcha.jpg', w: 240, h: 320, prompt: `柔和抹茶绿渐变，细微叶片，${WALLPAPER}` },
  { file: 'chat-theme-sunset.jpg', w: 240, h: 320, prompt: `温暖橙色日落渐变，柔和云朵，${WALLPAPER}` },
  { file: 'chat-theme-night.jpg', w: 240, h: 320, prompt: `深蓝夜空渐变，细微小星星和弯月，${WALLPAPER}` },
  { file: 'chat-theme-royal.jpg', w: 240, h: 320, prompt: `温暖金色皇室渐变，细微光斑闪烁，${WALLPAPER}` },
  { file: 'illustration-bottle.jpg', w: 360, h: 240, prompt: `可爱的玻璃漂流瓶，卷起的纸条和小爱心，漂浮在柔和海浪上，${STYLE}` },
  { file: 'illustration-qiubo.jpg', w: 360, h: 240, prompt: `可爱的信封，一颗小爱心和温柔信号波纹，表达暗恋秋波主题，${STYLE}` },
  { file: 'illustration-errand.jpg', w: 360, h: 240, prompt: `一辆小巧的校园配送电动车，后座载着包裹箱，${STYLE}` },
  { file: 'illustration-party.jpg', w: 360, h: 240, prompt: `气球、彩纸屑和节庆小旗，校园攒局聚会主题，${STYLE}` },
  { file: 'illustration-campus.jpg', w: 360, h: 240, prompt: `校园公告栏贴着彩色便签，旁边一架纸飞机，${STYLE}` },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadKey() {
  if (process.env.ANTHROPIC_AUTH_TOKEN) return process.env.ANTHROPIC_AUTH_TOKEN;
  if (!fs.existsSync(SETTINGS_PATH)) throw new Error(`未找到 ${SETTINGS_PATH}，无法读取 ANTHROPIC_AUTH_TOKEN`);
  const settings = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
  const key = settings?.env?.ANTHROPIC_AUTH_TOKEN;
  if (!key) throw new Error('~/.claude/settings.json env.ANTHROPIC_AUTH_TOKEN 未配置');
  return key;
}

async function isValidImage(file) {
  try {
    const meta = await sharp(file).metadata();
    return !!(meta.width && meta.height);
  } catch {
    return false;
  }
}

async function processImage(buf, img) {
  let input = sharp(buf);
  // 可选裁掉源图底部 6%（上游模型在底部带水印时启用），再按目标尺寸 cover 裁剪
  if (TRIM_WATERMARK) {
    const srcMeta = await sharp(buf).metadata();
    if (srcMeta.width && srcMeta.height) {
      const trim = Math.round(srcMeta.height * 0.06);
      input = sharp(buf).extract({ left: 0, top: 0, width: srcMeta.width, height: Math.max(1, srcMeta.height - trim) });
    }
  }
  let p = input.resize(img.w, img.h, { fit: 'cover', position: 'centre' });
  if (img.png) p = p.png({ compressionLevel: 9 });
  else p = p.jpeg({ quality: JPG_QUALITY, mozjpeg: true });
  const out = await p.toBuffer();
  const meta = await sharp(out).metadata();
  if (meta.width !== img.w || meta.height !== img.h) {
    throw new Error(`输出尺寸异常 ${meta.width}x${meta.height} != ${img.w}x${img.h}`);
  }
  return out;
}

async function genOne(img, key) {
  const target = path.join(OUT, img.file);
  if (DRY_RUN) {
    console.log('DRY', img.file, `target=${img.w}x${img.h}`, `size=${img.size || IMAGE_SIZE}`, `exists=${fs.existsSync(target)}`, `refresh=${REFRESH}`);
    return true;
  }
  if (!REFRESH && (await isValidImage(target))) {
    console.log('SKIP', img.file, '已存在有效文件（REFRESH=1 可强制重生成）');
    return true;
  }
  const body = {
    model: 'wan2.7-image-pro',
    input: { messages: [{ role: 'user', content: [{ text: img.prompt }] }] },
    parameters: { n: 1, enable_sequential: false, size: img.size || IMAGE_SIZE },
  };
  let lastErr;
  for (let attempt = 1; attempt <= RETRY_MAX; attempt++) {
    try {
      const r = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180000),
      });
      const text = await r.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(`响应非 JSON：HTTP ${r.status} ${text.slice(0, 120)}`);
      }
      if (!r.ok || data.code) throw new Error(`${data.code || r.status} ${data.message || ''}`.trim());
      const url = (data.output?.choices || [])
        .flatMap((c) => c.message?.content || [])
        .map((x) => x.image)
        .filter(Boolean)[0];
      if (!url) throw new Error('响应缺少 output.choices[].message.content[].image');
      const ir = await fetch(url, { signal: AbortSignal.timeout(120000) });
      if (!ir.ok) throw new Error('下载图片失败 HTTP ' + ir.status);
      const buf = Buffer.from(await ir.arrayBuffer());
      if (buf.length < 300) throw new Error('图片数据过小 ' + buf.length + 'B');
      const out = await processImage(buf, img);
      // 原子写入：先写临时文件再改名，避免中途失败留下半张图
      fs.mkdirSync(OUT, { recursive: true });
      const tmp = target + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, out);
      fs.renameSync(tmp, target);
      console.log('OK', img.file, `${img.w}x${img.h}`, fs.statSync(target).size + 'B');
      return true;
    } catch (e) {
      lastErr = e;
      // 清理临时文件
      try {
        for (const f of fs.readdirSync(OUT)) {
          if (f.startsWith(img.file + '.tmp-')) fs.unlinkSync(path.join(OUT, f));
        }
      } catch {
        /* ignore */
      }
      if (attempt < RETRY_MAX) {
        const wait = Math.min(15000, 1500 * 2 ** (attempt - 1));
        console.log('retry', img.file, `${attempt}/${RETRY_MAX}`, e.message, `wait ${wait}ms`);
        await sleep(wait);
      }
    }
  }
  console.log('FAIL', img.file, lastErr?.message);
  return false;
}

if (DRY_RUN) {
  console.log('DRY_RUN：不调用生图接口，仅检查配置/参数');
} else {
  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
}
let key = '';
if (!DRY_RUN) {
  try {
    key = loadKey();
  } catch (e) {
    console.error('CONFIG_ERROR', e.message);
    process.exit(1);
  }
}
const targets = IMAGES.filter((img) => ONLY.size === 0 || ONLY.has(img.file));
if (targets.length === 0) {
  console.error('没有匹配的图片文件，请检查 ONLY=', [...ONLY].join(','));
  process.exit(1);
}
let idx = 0;
const failures = [];
async function worker() {
  while (idx < targets.length) {
    const img = targets[idx++];
    const ok = await genOne(img, key);
    if (!ok) failures.push(img.file);
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker()));
if (failures.length > 0) {
  console.error('DONE_WITH_FAILURES', failures.join(','));
  process.exit(1);
}
console.log('DONE', targets.length, 'images', DRY_RUN ? '(dry-run)' : '');
