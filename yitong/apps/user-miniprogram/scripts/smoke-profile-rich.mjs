import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// P0-26 用户资料扩展（头像/昵称/介绍/相册/标签）静态契约 smoke：
// 1. app.json 注册编辑页；2. 编辑页四件套存在 + 几何隔离骨架（scroll-view 内滚 + 底栏不 fixed）；
// 3. 编辑页双主题接入（theme-{{theme}} 根类）；4. 我的 tab 入口与介绍行；
// 5. 他人主页展示扩展；6. 后端 DTO 上限校验与服务端字段透传；7. schema 三字段与迁移文件。

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverRoot = resolve(root, '../server');

// 1. app.json 注册
const appJson = JSON.parse(readFileSync(resolve(root, 'app.json'), 'utf8'));
const appRoutes = new Set([
  ...appJson.pages,
  ...(appJson.subPackages ?? []).flatMap((s) => s.pages.map((p) => `${s.root}/${p}`)),
]);
assert.ok(
  appRoutes.has('pages/profile/edit/index'),
  'app.json 必须注册 pages/profile/edit/index 编辑页',
);

// 2. 编辑页四件套
for (const ext of ['json', 'ts', 'wxml', 'wxss']) {
  const p = resolve(root, `pages/profile/edit/index.${ext}`);
  assert.ok(existsSync(p), `编辑页文件缺失：pages/profile/edit/index.${ext}`);
}

// 3. 几何隔离骨架：scroll-view 内滚 + 底栏普通布局（wxml 无 fixed footer，wxss 有骨架类）
const editWxml = readFileSync(resolve(root, 'pages/profile/edit/index.wxml'), 'utf8');
const editWxss = readFileSync(resolve(root, 'pages/profile/edit/index.wxss'), 'utf8');
assert.match(editWxml, /<scroll-view[^>]*class="page-body"[^>]*scroll-y/u, '编辑页内容区必须收进 scroll-view scroll-y（几何隔离骨架）');
assert.match(editWxml, /<view class="page page-theme-root theme-\{\{theme\}\}(?: theme-color-\{\{themeColorName\}\})?">/u, '编辑页根节点必须挂 page-theme-root + theme-{{theme}}（允许 theme-color-* 后缀）');
assert.match(editWxml, /<view class="footer">/u, '编辑页底栏必须为普通布局节点（非 fixed 悬浮）');
assert.ok(!/position:\s*fixed/u.test(editWxss), '编辑页样式不得使用 position: fixed（几何隔离骨架）');
assert.match(editWxss, /\.page\s*\{[\s\S]*?display:\s*flex;[\s\S]*?height:\s*100vh;/u, '编辑页 .page 必须 flex 纵向 + 100vh');
assert.match(editWxss, /\.page-body\s*\{[\s\S]*?flex:\s*1;/u, '编辑页 .page-body 必须 flex:1');
assert.match(editWxss, /var\(--color-/u, '编辑页样式必须接入 --color-* 主题变量');

// 4. 我的 tab：编辑资料入口 + 介绍行
const profileWxml = readFileSync(resolve(root, 'pages/profile/index.wxml'), 'utf8');
const profileTs = readFileSync(resolve(root, 'pages/profile/index.ts'), 'utf8');
assert.match(profileWxml, /class="intro-line"/u, '我的 tab 必须有介绍行 intro-line');
assert.match(profileWxml, /填写介绍/u, '我的 tab 介绍行必须有无介绍占位「填写介绍」');
assert.match(profileWxml, /class="edit-entry"/u, '我的 tab 必须有「编辑资料」入口');
assert.match(profileTs, /goEditProfile[\s\S]*?pages\/profile\/edit\/index/u, '我的 tab goEditProfile 必须跳编辑页');
assert.match(profileWxml, /bindtap="goSociety"/u, '我的 tab 必须有「社团」入口');
assert.match(profileTs, /goSociety[\s\S]*?\/pages\/society\/index\/index/u, '我的 tab goSociety 必须跳社团列表页');

// 5. 他人主页展示扩展
const userProfileWxml = readFileSync(resolve(root, 'pages/user-profile/index.wxml'), 'utf8');
const userProfileTs = readFileSync(resolve(root, 'pages/user-profile/index.ts'), 'utf8');
assert.match(userProfileWxml, /intro-block/u, '他人主页必须展示介绍块');
assert.match(userProfileWxml, /tag-chip/u, '他人主页必须展示标签 chips');
assert.match(userProfileWxml, /photo-grid/u, '他人主页必须展示相册宫格');
assert.match(userProfileTs, /onPreviewPhoto[\s\S]*?wx\.previewImage/u, '他人主页相册必须支持 wx.previewImage 预览');

// 6. 后端 DTO 上限校验 + 服务端白名单透传 + 隐私字段不泄露
const dto = readFileSync(resolve(serverRoot, 'src/modules/auth/dto/update-account.dto.ts'), 'utf8');
assert.match(dto, /@MaxLength\(200\)[\s\S]*?introduction\?:/u, 'DTO introduction 必须 ≤200');
assert.match(dto, /@ArrayMaxSize\(9\)[\s\S]*?photos\?:/u, 'DTO photos 必须 ≤9 张');
assert.match(dto, /@ArrayMaxSize\(10\)[\s\S]*?tags\?:/u, 'DTO tags 必须 ≤10 条');
assert.match(dto, /@MaxLength\(20,\s*\{\s*each:\s*true\s*\}\)[\s\S]*?tags\?:/u, 'DTO 每条 tag 必须 ≤20 字');

const authService = readFileSync(resolve(serverRoot, 'src/modules/auth/auth.service.ts'), 'utf8');
for (const field of ['introduction', 'photos', 'tags', 'avatarUrl']) {
  assert.match(authService, new RegExp(`dto\\.${field} !== undefined`), `updateAccount 必须白名单透传 ${field}`);
}
assert.match(authService, /this\.moderation\.checkText\(text, me\?\.openid\)/u, '介绍/标签落库前必须走 checkText（openid 必传）');
assert.match(authService, /photos: this\.toPhotoList/u, 'getAccount 返回前必须归一化 photos 为 string[]');

const followService = readFileSync(resolve(serverRoot, 'src/modules/follow/follow.service.ts'), 'utf8');
assert.match(followService, /select:\s*\{[^}]*introduction:\s*true[^}]*photos:\s*true[^}]*tags:\s*true/su, '他人主页接口必须返回 introduction/photos/tags');
assert.ok(!/phone:\s*true|wechat:\s*true/u.test(followService), '他人主页接口不得返回 phone/wechat 隐私字段');

// 7. schema 三字段 + 迁移文件
const schema = readFileSync(resolve(serverRoot, 'prisma/schema.prisma'), 'utf8');
assert.match(schema, /introduction\s+String\?/u, 'schema User 必须有 introduction');
assert.match(schema, /photos\s+Json\?\s+@default\("\[\]"\)/u, 'schema User.photos 必须为 Json 默认 []');
assert.match(schema, /tags\s+String\[\]\s+@default\(\[\]\)/u, 'schema User.tags 必须为 String[] 默认 []');
assert.ok(
  existsSync(resolve(serverRoot, 'prisma/migrations/20261217150000_user_profile_rich/migration.sql')),
  '必须存在 20261217150000_user_profile_rich 迁移文件',
);

console.log('smoke-profile-rich: ALL PASS');
