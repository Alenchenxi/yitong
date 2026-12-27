// P32 插画/空态/头像/聊天皮肤缩略图生成（wan2.7-image-pro，key 从 ~/.claude/settings.json env.ANTHROPIC_AUTH_TOKEN 读取，不落仓库）
// 统一扁平校园风 + 品牌暖黄 #F9C801；不出现竞品文字/logo/真人脸；可重复执行
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const sharp = require('sharp');
const settings = JSON.parse(fs.readFileSync(path.join(process.env.USERPROFILE || 'C:/Users/24235', '.claude/settings.json'), 'utf8'));
const KEY = settings.env.ANTHROPIC_AUTH_TOKEN;
const OUT = path.join(import.meta.dirname, '..', 'assets', 'images');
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
const ENDPOINT = 'https://token-plan.maas.qianwenaiapi.com/api/v1/services/aigc/multimodal-generation/generation';
async function genOne(img) {
  const body = { model: 'wan2.7-image-pro', input: { messages: [{ role: 'user', content: [{ text: img.prompt }] }] }, parameters: { n: 1, enable_sequential: false, size: '1024*1024' } };
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(ENDPOINT, { method: 'POST', headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) });
      const data = await r.json();
      if (!r.ok || data.code) throw new Error((data.code || r.status) + ' ' + (data.message || ''));
      const url = (data.output?.choices || []).flatMap((c) => c.message?.content || []).map((x) => x.image).filter(Boolean)[0];
      if (!url) throw new Error('no image url');
      const ir = await fetch(url, { signal: AbortSignal.timeout(120000) });
      if (!ir.ok) throw new Error('download ' + ir.status);
      const buf = Buffer.from(await ir.arrayBuffer());
      let p = sharp(buf).resize(img.w, img.h, { fit: 'cover', position: 'centre' });
      if (img.png) p = p.png({ compressionLevel: 9 });
      else p = p.jpeg({ quality: 78, mozjpeg: true });
      fs.writeFileSync(path.join(OUT, img.file), await p.toBuffer());
      console.log('OK', img.file, fs.statSync(path.join(OUT, img.file)).size);
      return;
    } catch (e) {
      lastErr = e;
      console.log('retry', img.file, attempt, e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  console.log('FAIL', img.file, lastErr?.message);
}
let idx = 0;
async function worker() {
  while (idx < IMAGES.length) {
    const i = idx++;
    await genOne(IMAGES[i]);
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
console.log('DONE');
