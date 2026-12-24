/**
 * 每日种子内容配图抓取：从公开图片资源搜索下载真实照片（百度图片优先，Wikimedia Commons 兜底）。
 * 输出 .seed-media/daily-gallery/<cat>-<n>.jpg，仅收 JPEG（FFD8 魔数）、15KB~3MB、md5 去重。
 *
 * 用法：node scripts/fetch-daily-gallery.mjs [仅指定分类，如 food,cat]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const OUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.seed-media', 'daily-gallery');
fs.mkdirSync(OUT_DIR, { recursive: true });

// 分类 → 百度搜索词（大学/温州大学校园场景，2026-12-24 由职高场景切换；每个分类目标张数 target=2026-12-11 扩池后的构成目标）
const CATS = {
  campus: { target: 24, kw: ['大学校园 教学楼', '温州大学 校园', '大学 林荫道'] },
  classroom: { target: 19, kw: ['大学 教室 上课', '大学 阶梯教室', '大学 课堂'] },
  training: { target: 27, kw: ['大学 实验室', '大学 实训室', '工程训练中心 学生', '大学 实验课'] },
  library: { target: 22, kw: ['大学图书馆 自习', '图书馆 学习 大学生'] },
  dorm: { target: 19, kw: ['大学 学生宿舍 上床下桌'] },
  canteen: { target: 22, kw: ['大学食堂 打饭', '大学食堂 饭菜', '大学食堂 窗口'] },
  food: { target: 36, kw: ['麻辣烫', '学校门口 小吃', '关东煮', '糖炒栗子', '烤肠 街边'] },
  breakfast: { target: 19, kw: ['包子', '早餐店 油条', '豆浆 早餐'] },
  milktea: { target: 19, kw: ['奶茶 奶茶店', '热奶茶 冬季'] },
  playground: { target: 16, kw: ['大学操场 跑步', '操场 跑道 学生'] },
  sunset: { target: 24, kw: ['校园 黄昏 晚霞', '操场 傍晚'] },
  night: { target: 19, kw: ['大学校园 夜晚 路灯', '大学 晚自习 教室'] },
  cat: { target: 22, kw: ['校园流浪猫', '橘猫', '流浪猫 纸箱'] },
  dog: { target: 19, kw: ['金毛 幼犬', '柴犬', '宠物店 小狗'] },
  sports: { target: 18, kw: ['篮球场 学生', '羽毛球馆', '体育馆 室内 球场'] },
  esports: { target: 16, kw: ['电竞馆 手机游戏 比赛'] },
  shop: { target: 18, kw: ['校园超市 小卖部', '快递驿站 包裹'] },
  skills: { target: 19, kw: ['大学生 学科竞赛', '大学生 技能竞赛'] },
  exam: { target: 32, kw: ['大学 考场 试卷', '错题本 笔记', '大学 期末复习 自习', '大学 图书馆 复习'] },
  // 以下职高专业类目自 2026-12-24 受众切换起停用（disabled=true，循环跳过），仅保留历史计数
  nurse: { target: 16, kw: ['护士 实习 医院', '护理专业 学生'], disabled: true },
  kids: { target: 15, kw: ['幼儿园 老师 孩子', '学前教育 实习'], disabled: true },
  cars: { target: 16, kw: ['汽修 4s店', '汽车维修 学徒'], disabled: true },
  cooking: { target: 16, kw: ['厨师 烹饪 实训'], disabled: true },
  beauty: { target: 15, kw: ['美容 美发 实训'], disabled: true },
  computer: { target: 22, kw: ['大学 机房 电脑 上机', '大学生 电脑 学习'] },
  winter: { target: 40, kw: ['初雪 校园', '冬天 教学楼', '雪后 校园 积雪', '冬季 操场 结冰'] },
  festival: { target: 40, kw: ['大学 元旦晚会', '大学 舞台 彩排 灯光', '大学 元旦 联欢会', '大学 社团 演出'] },
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const seenHash = new Set(fs.existsSync(OUT_DIR) ? fs.readdirSync(OUT_DIR).map((f) => f.replace(/\.jpg$/, '')) : []);
// md5 去重集合重建：读已有文件哈希
const hashSeen = new Set();
for (const f of fs.readdirSync(OUT_DIR)) {
  try {
    hashSeen.add(crypto.createHash('md5').update(fs.readFileSync(path.join(OUT_DIR, f))).digest('hex'));
  } catch { /* 忽略坏文件 */ }
}

async function searchBaidu(kw, pn) {
  const url = `https://image.baidu.com/search/acjson?tn=resultjson_com&ipn=rj&word=${encodeURIComponent(kw)}&pn=${pn}&rn=20&ie=utf-8&ct=201326592`;
  const res = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://image.baidu.com/' }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  return (json.data || [])
    .map((x) => x.middleURL || x.thumbURL)
    .filter((u) => u && /^https?:\/\/img.*baidu\.com/.test(u));
}

// Unsplash 网页公开 napi（免密钥；CDN images.unsplash.com 可直接下载）
async function searchUnsplash(kw) {
  const url = `https://unsplash.com/napi/search/photos?query=${encodeURIComponent(kw)}&per_page=20`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return (data.results || []).map((r) => r.urls?.regular).filter(Boolean);
}

// Pixabay 公开搜索页 HTML 抓取（免密钥；被 CF 挡时静默放弃）
async function searchPixabay(kw) {
  const url = `https://pixabay.com/images/search/${encodeURIComponent(kw)}/`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  return [...html.matchAll(/https:\/\/cdn\.pixabay\.com\/photo\/[^"']+\.(?:jpg|png)/g)]
    .map((m) => m[0])
    .filter((u) => !/__pin|_tiny|_small/.test(u))
    .map((u) => u.replace(/_(?:640|340|180)\.jpg$/, '_1280.jpg'));
}

async function searchCommons(kw) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=` +
    encodeURIComponent(`${kw} filetype:bitmap`) +
    `&gsrnamespace=6&gsrlimit=10&gsrsort=relevance&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=800&format=json`;
  const res = await fetch(url, { headers: { 'User-Agent': 'yitong-seed/1.0' }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return Object.values(data.query?.pages ?? {})
    .map((p) => p.imageinfo?.[0])
    .filter((i) => i && /jpe?g$/i.test(i.url || '') && (i.width ?? 0) >= 640 && (i.height ?? 0) >= 420)
    .map((i) => i.thumburl || i.url);
}

async function download(url, file) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://image.baidu.com/' }, signal: AbortSignal.timeout(45_000) });
  if (!res.ok) throw new Error(`dl HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 15_000) throw new Error(`too small ${buf.length}B`);
  if (buf.length > 3_000_000) throw new Error(`too big ${(buf.length / 1e6).toFixed(1)}MB`);
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not jpeg');
  const h = crypto.createHash('md5').update(buf).digest('hex');
  if (hashSeen.has(h)) throw new Error('dup');
  hashSeen.add(h);
  fs.writeFileSync(file, buf);
  return buf.length;
}

const only = process.argv[2] ? new Set(process.argv[2].split(',')) : null;
const summary = {};
let total = 0;
for (const [cat, cfg] of Object.entries(CATS)) {
  if (cfg.disabled) continue; // 已停用的历史类目（如职高专业类目）不再抓取
  if (only && !only.has(cat)) continue;
  const existing = fs.readdirSync(OUT_DIR).filter((f) => f.startsWith(`${cat}-`) && f.endsWith('.jpg')).length;
  let got = existing;
  let slot = existing;
  const queries = [...cfg.kw];
  // 兜底：百度词不够时用 Commons 通用词补
  let pn = 0;
  while (got < cfg.target && (queries.length || pn < 3)) {
    if (!queries.length) { pn += 1; queries.push(cfg.kw[0]); }
    const kw = queries.shift();
    let urls = [];
    // 公开源优先级：百度图片 → Unsplash → Pixabay → Wikimedia Commons（最后兜底）
    for (const [name, fn] of [
      ['baidu', () => searchBaidu(kw, pn > 0 ? (pn - 1) * 20 : 0)],
      ['unsplash', () => searchUnsplash(kw)],
      ['pixabay', () => searchPixabay(kw)],
      ['commons', () => searchCommons(kw)],
    ]) {
      try {
        urls = await fn();
        if (urls.length) break;
      } catch (e) {
        console.log(`  ${name} fail [${kw}]: ${e.message}`);
      }
    }
    // 5 路并发下载；槽位号在 map 时同步分配，避免并发同名覆盖（失败留空洞，文件名不要求连续）
    for (let i = 0; i < urls.length && got < cfg.target; i += 5) {
      const batch = urls.slice(i, i + 5).map((u) => {
        const idx = ++slot;
        const file = path.join(OUT_DIR, `${cat}-${idx}.jpg`);
        return download(u, file)
          .then((size) => {
            total += 1;
            console.log(`ok ${cat}-${idx} ${(size / 1024).toFixed(0)}KB`);
          })
          .catch(() => fs.promises.rm(file, { force: true }));
      });
      await Promise.all(batch);
      got = fs.readdirSync(OUT_DIR).filter((f) => f.startsWith(`${cat}-`) && f.endsWith('.jpg')).length;
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  summary[cat] = got;
  console.log(`== ${cat}: ${got}/${cfg.target}`);
}
console.log(`\nDONE total=${total} summary=${JSON.stringify(summary)}`);
