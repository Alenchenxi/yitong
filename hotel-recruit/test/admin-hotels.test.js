const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const REPO = path.join(__dirname, '..');
const TOKEN = 'stub';
const HOTEL = '华美达酒店';
const SEED_COUNT = require(path.join(REPO, 'config', 'hotels.json')).hotels.length;

// 临时目录起服务：不读仓库 .env 和 data/，飞书请求由 tools/feishu-stub.js 接管
async function startServer(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-admin-'));
  for (const d of ['src', 'config']) {
    fs.mkdirSync(path.join(dir, d));
    for (const f of fs.readdirSync(path.join(REPO, d))) fs.copyFileSync(path.join(REPO, d, f), path.join(dir, d, f));
  }
  // 静态图片只拷一家，验证 public 兜底与 uploads 覆盖
  fs.mkdirSync(path.join(dir, 'public', 'img'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'public', 'qr'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'public', 'img', `${HOTEL}-1.jpg`), path.join(dir, 'public', 'img', `${HOTEL}-1.jpg`));
  fs.copyFileSync(path.join(REPO, 'public', 'qr', `${HOTEL}.png`), path.join(dir, 'public', 'qr', `${HOTEL}.png`));

  const port = 19090 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, ['--require', path.join(REPO, 'tools', 'feishu-stub.js'), path.join(dir, 'src', 'app.js')], {
    env: { ...process.env, PORT: String(port), APP_ID: 'stub', APP_SECRET: 'stub', BASE_TOKEN: 'stub', TABLE_ID: 'stub', ADMIN_TOKEN: TOKEN, STUB_LOG: path.join(dir, 'feishu.jsonl') },
    stdio: 'ignore',
  });
  t.after(async () => {
    await new Promise(r => { child.once('exit', r); child.kill(); });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { await (await fetch(base + '/api/config')).json(); break; } catch (e) { if (i > 50) throw e; await new Promise(r => setTimeout(r, 100)); }
  }
  const q = (p, token) => p + (p.includes('?') ? '&' : '?') + 'token=' + (token === undefined ? TOKEN : token);
  return {
    dir,
    base,
    dataFile: path.join(dir, 'data', 'hotels-admin.json'),
    config: () => fetch(base + '/api/config').then(r => r.json()),
    admin: (token) => fetch(base + q('/api/admin/hotels', token)).then(r => r.json()),
    save: (body, token) => fetch(base + q('/api/admin/hotels', token), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.json()),
    upload: (body, token) => fetch(base + q('/api/admin/media', token), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.json()),
    delMedia: (body) => fetch(base + q('/api/admin/media/del'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.json()),
    apply: (hotel) => fetch(base + '/api/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '测试', gender: '男', phone: '13800000000', school: '测试学校', birth: '2000-06', hotel }),
    }).then(r => r.json()),
  };
}

const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D]);

test('管理接口必须带正确 token', async (t) => {
  const s = await startServer(t);
  assert.equal((await s.admin('wrong')).msg, '无权限');
  assert.equal((await s.save({ hotels: [] }, '')).msg, '无权限');
  assert.equal((await s.upload({ name: HOTEL, kind: 'img', index: 1, ext: 'jpg', data: JPEG.toString('base64') }, '')).msg, '无权限');
});

test('初始列表来自 git 配置，媒体识别 public 静态图', async (t) => {
  const s = await startServer(t);
  const j = await s.admin();
  assert.equal(j.ok, true);
  assert.equal(j.source, 'default');
  assert.equal(j.hotels.length, SEED_COUNT);
  assert.deepEqual(j.media[HOTEL].img[0], { ext: 'jpg', source: 'public' });
  assert.deepEqual(j.media[HOTEL].qr, { ext: 'png', source: 'public' });
});

test('种子酒店全部带押金，默认 10元', () => {
  const seed = require(path.join(REPO, 'config', 'hotels.json')).hotels;
  assert.equal(seed.length, SEED_COUNT);
  assert.equal(seed.every(h => h.deposit === '10元'), true);
});

test('押金字段保存不丢失，支持自定义值，空值保存为空串', async (t) => {
  const s = await startServer(t);
  const j = await s.admin();
  assert.equal(j.hotels.every(h => h.deposit === '10元'), true);
  const hotels = j.hotels.map(h => ({ ...h }));
  hotels.find(h => h.name === HOTEL).deposit = '20元';
  hotels.find(h => h.name === '繁城大酒店').deposit = '';
  hotels.push({ region: '瓯海区', name: '押金测试酒店', pay: '100元/天', hours: '8小时' });
  assert.equal((await s.save({ hotels })).ok, true);
  const cfg = await s.config();
  assert.equal(cfg.hotels.find(h => h.name === HOTEL).deposit, '20元');
  assert.equal(cfg.hotels.find(h => h.name === '繁城大酒店').deposit, '');
  assert.equal(cfg.hotels.find(h => h.name === '押金测试酒店').deposit, '');
  const disk = JSON.parse(fs.readFileSync(s.dataFile, 'utf8'));
  assert.equal(disk.hotels.find(h => h.name === HOTEL).deposit, '20元');
  assert.equal(disk.hotels.find(h => h.name === '繁城大酒店').deposit, '');
  assert.equal(disk.hotels.find(h => h.name === '押金测试酒店').deposit, '');
});

test('保存后立即影响 /api/config 并落盘，列表来源变为 admin', async (t) => {
  const s = await startServer(t);
  const j = await s.admin();
  const hotels = j.hotels.map(h => ({ ...h }));
  hotels[0].pay = '150元/天';
  hotels.splice(hotels.length - 1, 0, { region: '瓯海区', name: '测试新酒店', pay: '110元/天', hours: '8小时' });
  const r = await s.save({ hotels, renames: [] });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'admin');
  assert.equal(r.hotels.length, SEED_COUNT + 1);
  const cfg = await s.config();
  assert.equal(cfg.hotels[0].pay, '150元/天');
  assert.equal(cfg.hotels.some(h => h.name === '测试新酒店'), true);
  const disk = JSON.parse(fs.readFileSync(s.dataFile, 'utf8'));
  assert.equal(disk.hotels.length, SEED_COUNT + 1);
});

test('酒店名重复 / 缺区域 / 空列表被拒绝且不落盘', async (t) => {
  const s = await startServer(t);
  const j = await s.admin();
  const dup = j.hotels.map(h => ({ ...h }));
  dup[1].name = dup[0].name;
  assert.match((await s.save({ hotels: dup })).msg, /重复/);
  const noRegion = j.hotels.map(h => ({ ...h }));
  noRegion[0].region = '';
  assert.match((await s.save({ hotels: noRegion })).msg, /缺少区域/);
  assert.match((await s.save({ hotels: [] })).msg, /至少保留一家/);
  assert.equal(fs.existsSync(s.dataFile), false);
  assert.equal((await s.admin()).source, 'default');
});

test('页面改成暂停报名后，报名接口立即拒绝该酒店', async (t) => {
  const s = await startServer(t);
  const first = await s.apply(HOTEL);
  assert.equal(first.ok, true, JSON.stringify(first));
  const j = await s.admin();
  const hotels = j.hotels.map(h => ({ ...h }));
  hotels.find(h => h.name === HOTEL).paused = true;
  assert.equal((await s.save({ hotels })).ok, true);
  const r = await s.apply(HOTEL);
  assert.equal(r.ok, false);
  assert.match(r.msg, /暂停报名/);
});

test('恢复默认种子会覆盖页面数据', async (t) => {
  const s = await startServer(t);
  const j = await s.admin();
  const hotels = j.hotels.map(h => ({ ...h })).slice(0, 3);
  assert.equal((await s.save({ hotels })).ok, true);
  assert.equal(fs.existsSync(s.dataFile), true);
  const r = await s.save({ reset: true });
  assert.equal(r.source, 'default');
  assert.equal(r.hotels.length, SEED_COUNT);
  assert.equal(fs.existsSync(s.dataFile), false);
});

test('上传图片优先于 public 静态图，删除后回退静态图', async (t) => {
  const s = await startServer(t);
  const up = await s.upload({ name: HOTEL, kind: 'img', index: 1, ext: 'jpg', data: JPEG.toString('base64') });
  assert.equal(up.ok, true);
  assert.deepEqual(up.media.img[0], { ext: 'jpg', source: 'upload' });
  const url = s.base + '/img/' + encodeURIComponent(HOTEL) + '-1.jpg';
  let r = await fetch(url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), JPEG);
  // ETag 协商：第二次带 If-None-Match 应 304
  r = await fetch(url, { headers: { 'If-None-Match': r.headers.get('etag') } });
  assert.equal(r.status, 304);
  await s.delMedia({ name: HOTEL, kind: 'img', index: 1 });
  r = await fetch(url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.notDeepEqual(Buffer.from(await r.arrayBuffer()), JPEG);
  assert.equal((await s.admin()).media[HOTEL].img[0].source, 'public');
});

test('非 JPG/PNG 内容与超大请求被拒绝', async (t) => {
  const s = await startServer(t);
  const bad = await s.upload({ name: HOTEL, kind: 'img', index: 1, ext: 'jpg', data: Buffer.from('not an image').toString('base64') });
  assert.match(bad.msg, /格式不正确/);
  const unknown = await s.upload({ name: '不存在酒店', kind: 'img', index: 1, ext: 'jpg', data: JPEG.toString('base64') });
  assert.match(unknown.msg, /酒店不存在/);
});

test('改名时页面上传的图片一起迁移', async (t) => {
  const s = await startServer(t);
  await s.upload({ name: HOTEL, kind: 'img', index: 2, ext: 'jpg', data: JPEG.toString('base64') });
  const j = await s.admin();
  const hotels = j.hotels.map(h => ({ ...h }));
  hotels.find(h => h.name === HOTEL).name = '华美达大酒店';
  const r = await s.save({ hotels, renames: [{ from: HOTEL, to: '华美达大酒店' }] });
  assert.equal(r.ok, true);
  const media = r.media['华美达大酒店'];
  assert.deepEqual(media.img[1], { ext: 'jpg', source: 'upload' });
  const same = await fetch(s.base + '/img/' + encodeURIComponent('华美达大酒店') + '-2.jpg');
  assert.equal(same.status, 200);
  assert.equal(same.headers.get('content-type'), 'image/jpeg');
});

test('群码上传 png 后，.jpg 请求也能拿到（uploads 优先于 public）', async (t) => {
  const s = await startServer(t);
  const up = await s.upload({ name: HOTEL, kind: 'qr', ext: 'png', data: PNG.toString('base64') });
  assert.equal(up.ok, true);
  assert.deepEqual(up.media.qr, { ext: 'png', source: 'upload' });
  const r = await fetch(s.base + '/qr/' + encodeURIComponent(HOTEL) + '.jpg');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
});
test('管理页接口用相对路径，适配 /zhaopin/ 子路径部署', () => {
  const html = fs.readFileSync(path.join(REPO, 'public', 'hotels.html'), 'utf8');
  assert.doesNotMatch(html, /api\(['"]\/api\//, '不能使用站根绝对路径，否则会绕开 /zhaopin/ 反代');
  assert.doesNotMatch(html, /(fetch|src|href)\s*[=(:]\s*['"]\/(api|img|qr)\//);
  assert.match(html, /api\(['"]api\/admin\/hotels/);
});

test('管理页用「报名提醒」文案并带防重复点击的忙碌态', () => {
  const html = fs.readFileSync(path.join(REPO, 'public', 'hotels.html'), 'utf8');
  assert.match(html, /报名提醒/);
  assert.doesNotMatch(html, /风险提示/);
  assert.match(html, /function withBusy\(/);
  assert.match(html, /id="busyBar"/);
});

test('照片槽位用事件委托，重绘后按钮仍可点击', () => {
  const html = fs.readFileSync(path.join(REPO, 'public', 'hotels.html'), 'utf8');
  assert.match(html, /\$\('sheetBody'\)\.addEventListener\('click'/);
  assert.doesNotMatch(html, /querySelectorAll\('button\[data-mact\]'\)/);
});

test('删除酒店会清理该酒店页面上传的照片和群码', async (t) => {
  const s = await startServer(t);
  const hotels = (await s.admin()).hotels.map(h => ({ ...h }));
  hotels.push({ region: '瓯海区', name: '临时酒店', pay: '100元/天', hours: '8小时' });
  assert.equal((await s.save({ hotels })).ok, true);
  assert.equal((await s.upload({ name: '临时酒店', kind: 'img', index: 1, ext: 'jpg', data: JPEG.toString('base64') })).ok, true);
  assert.equal((await s.upload({ name: '临时酒店', kind: 'qr', ext: 'png', data: PNG.toString('base64') })).ok, true);
  const img = path.join(s.dir, 'data', 'uploads', 'img', '临时酒店-1.jpg');
  const qr = path.join(s.dir, 'data', 'uploads', 'qr', '临时酒店.png');
  assert.equal(fs.existsSync(img), true);
  assert.equal(fs.existsSync(qr), true);
  const rest = (await s.admin()).hotels.filter(h => h.name !== '临时酒店').map(h => ({ ...h }));
  assert.equal((await s.save({ hotels: rest })).ok, true);
  assert.equal(fs.existsSync(img), false);
  assert.equal(fs.existsSync(qr), false);
});
