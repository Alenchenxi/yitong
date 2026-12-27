import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P21-07 体验：活动详情分享海报（离屏 canvas + 保存/转发）+ 主题页预览放大（离屏 canvas + previewImage）静态契约
const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function assertBalancedWxml(name, src) {
  const noComments = src.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(noComments)) !== null) {
    const [, closing, tag, , selfClose] = m;
    if (selfClose === '/') continue;
    if (closing === '/') {
      const top = stack.pop();
      assert.equal(top, tag, `${name} WXML 标签不平衡：期望 </${top}> 实际 </${tag}>`);
    } else {
      stack.push(tag);
    }
  }
  assert.deepEqual(stack, [], `${name} WXML 标签未闭合：${stack.join(',')}`);
}

function assertWxmlClean(name, src) {
  assert.ok(
    !/\.(indexOf|map|filter|slice|trim|join|includes|toFixed)\(/.test(src)
      && !src.includes('|| []')
      && !src.includes('|| {}'),
    `${name} WXML 不得包含方法调用/数组对象字面量`,
  );
}

// ---------- 1. 活动详情：分享海报 ----------
const detailWxml = read('pages/activity/detail/index.wxml');
const detailTs = read('pages/activity/detail/index.ts');
const detailWxss = read('pages/activity/detail/index.wxss');

assertBalancedWxml('activity/detail', detailWxml);
assertWxmlClean('activity/detail', detailWxml);

// 现有详情/报名/主题根/固定底栏骨架保留
assert.match(detailWxml, /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}">/, '活动详情主题根类保留');
assert.match(detailWxml, /bindtap="onPreviewCover"/, '保留首图预览');
assert.match(detailWxml, /class="footer-main"/, '保留底部报名操作栏');
assert.match(detailWxss, /\.footer\s*\{[^}]*position:\s*fixed/s, '底部操作栏保持 fixed');
assert.match(detailWxss, /calc\(200rpx \+ env\(safe-area-inset-bottom\)\)/, '底部留白保留');

// 海报入口：纯 CSS 图标 + 文案，不新增图片/data URI
assert.match(detailWxml, /<view class="poster-entry" catchtap="onOpenPoster">/, '新增分享海报入口并阻止冒泡');
assert.match(detailWxml, /<view class="poster-entry-icon"><\/view>\s*<text>分享海报<\/text>/, '入口为 CSS 图标 + 字符文案');
assert.ok(!/poster-entry[^>]*>\s*<image/.test(detailWxml), '海报入口不得使用图片');
assert.ok(!/data:image|base64/i.test(detailWxml + detailTs + detailWxss), '活动详情不得新增 data URI/base64 图片');
assert.match(detailWxss, /\.poster-entry-icon\s*\{[^}]*border:\s*2rpx solid/s, '入口图标由 CSS 绘制');
assert.match(detailWxss, /\.poster-entry\s*\{[^}]*position:\s*absolute/s, '入口浮于首图');

// 隐藏 canvas 离屏绘制
assert.match(
  detailWxml,
  /<canvas canvas-id="activityPoster" class="poster-canvas" width="\{\{posterCanvasWidth\}\}" height="\{\{posterCanvasHeight\}\}" style="width: \{\{posterCanvasWidth\}\}px; height: \{\{posterCanvasHeight\}\}px;"><\/canvas>/,
  '挂载 activityPoster 隐藏 canvas',
);
assert.match(detailWxss, /\.poster-canvas\s*\{[^}]*position:\s*fixed/s, '海报 canvas 离屏定位');
assert.match(detailWxss, /\.poster-canvas\s*\{[^}]*left:\s*-\d+/s, '海报 canvas 移出视口');
assert.match(detailWxss, /\.poster-canvas\s*\{[^}]*opacity:\s*0/s, '海报 canvas 不可见');
assert.match(detailWxss, /\.poster-canvas\s*\{[^}]*pointer-events:\s*none/s, '海报 canvas 不拦截交互');

// 尺寸 rpx→px：按 windowWidth（750rpx）换算设计稿 375×600
assert.match(detailTs, /wx\.getSystemInfoSync\(\)\.windowWidth/, '按 windowWidth 计算画布宽');
assert.match(detailTs, /POSTER_DESIGN_WIDTH = 375/, '设计稿宽 375');
assert.match(detailTs, /POSTER_DESIGN_HEIGHT = 600/, '设计稿高 600');
assert.match(
  detailTs,
  /height:\s*Math\.round\(\(windowWidth \* POSTER_DESIGN_HEIGHT\) \/ POSTER_DESIGN_WIDTH\)/,
  '画布高按比例换算',
);
assert.match(detailTs, /const scale = width \/ POSTER_DESIGN_WIDTH;/, '绘制坐标按比例缩放');

// 主题色、品牌、内容与封面/占位
assert.match(detailTs, /const themeColor = this\.data\.themeColor \|\| '#F9C801';/, '主题色取当前 themeColor');
assert.match(detailTs, /ctx\.setFillStyle\(themeColor\);/, '海报顶部使用主题色');
assert.match(detailTs, /温州大学校园墙/, '海报包含品牌名');
assert.match(detailTs, /wx\.createCanvasContext\(canvasId, this\)/, '使用离屏 canvas 上下文');
assert.match(detailTs, /ctx\.measureText\(/, '标题/时间按宽度换行测量');
assert.match(detailTs, /ctx\.drawImage\(cover\.path/, '封面可用时绘制封面');
assert.match(detailTs, /温州大学校园墙 · 活动/, '封面不可用绘制占位');
assert.match(detailTs, /地点：/, '海报绘制地点');
assert.match(detailTs, /微信搜索「温州大学校园墙」/, '无小程序码时用文案占位不造假');
assert.match(detailTs, /wx\.canvasToTempFilePath\(/, '导出临时图片');
assert.match(detailTs, /destWidth:\s*Math\.round\(width \* dpr\)/, '导出按像素密度放大');

// 保存相册 + 权限引导 + 转发好友兼容 + loading/失败提示
assert.match(detailTs, /wx\.saveImageToPhotosAlbum\(/, '保存到相册');
assert.match(detailTs, /wx\.openSetting\(\{\}\)/, '授权失败引导打开设置');
assert.match(detailTs, /需要相册权限/, '授权失败弹窗提示');
assert.match(detailTs, /showShareImageMenu/, '优先原生图片分享菜单');
assert.match(detailTs, /wx\.previewImage\(\{ current: path, urls: \[path\] \}\)/, '低基础库回退预览');
assert.match(detailTs, /长按图片可转发给好友/, '回退预览提示转发方式');
assert.match(detailTs, /wx\.showLoading\(\{ title: '海报生成中'/, '生成中 loading');
assert.match(detailTs, /海报生成失败，请重试/, '生成失败 toast');
assert.match(detailTs, /wx\.showActionSheet\(\{[\s\S]*?'保存到相册'[\s\S]*?'转发给好友'/, '生成后提供保存/转发入口');

// ---------- 2. 主题页：预览点击放大 ----------
const themeWxml = read('pages/settings/theme/index.wxml');
const themeTs = read('pages/settings/theme/index.ts');
const themeWxss = read('pages/settings/theme/index.wxss');

assertBalancedWxml('settings/theme', themeWxml);
assertWxmlClean('settings/theme', themeWxml);
// P32 取消不新增图片约束：主题选中态改用 assets/icons 勾选图标
assert.ok(!/<image[^>]*src="(?!\/assets\/icons\/)/.test(themeWxml), '主题页仅使用 assets/icons 图标素材');

// 保留现有 swiper/圆点/提交锁/导航 chrome 契约
assert.match(themeWxml, /theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}/, '主题页根类契约保留');
assert.match(themeWxml, /class="swiper-box"/, '保留 swiper');
assert.match(themeWxml, /class="dot-item \{\{detailCurIndex === index \? 'dot-active' : ''\}\}"/, '保留圆点');
assert.match(themeWxml, /catchtap="onDetailConfirm"/, '保留使用主题按钮');
assert.match(themeTs, /detailSubmitting:\s*false/, '保留提交锁字段');
assert.match(themeTs, /if \(this\.data\.detailSubmitting \|\| this\.data\.detailIsUsing\) return;/, '保留提交锁入口检查');
assert.match(themeWxss, /\.swiper-box\s*\{[^}]*height:\s*1090rpx[^}]*margin-top:\s*60rpx/s, '保留 swiper 尺寸');
assert.match(themeWxss, /\.swiper-item\s*\{[^}]*height:\s*1083rpx/s, '保留预览卡尺寸');

// 点击当前预览项触发放大
assert.match(
  themeWxml,
  /class="swiper-item \{\{detailCurIndex !== index \? 'scale-img' : ''\}\}" style="background: \{\{item\.pageBg\}\};" catchtap="onDetailPreview" data-index="\{\{index\}\}"/,
  '预览卡绑定点击放大',
);
assert.match(themeTs, /async onDetailPreview\(e: WechatMiniprogram\.TouchEvent\)/, '定义 onDetailPreview');
assert.match(themeTs, /index !== this\.data\.detailCurIndex\) return;/, '仅当前预览项可放大');
assert.match(themeTs, /wx\.createCanvasContext\('themePreviewCanvas', this\)/, '离屏 canvas 重绘预览 mock');
assert.match(themeTs, /createLinearGradient\(/, '重绘主题渐变');
assert.match(themeTs, /slide\.variant === 'home'/, '重绘首页 mock');
assert.match(themeTs, /slide\.variant === 'detail'/, '重绘详情 mock');
assert.match(themeTs, /wx\.canvasToTempFilePath\(/, '导出预览临时图');
assert.match(themeTs, /wx\.previewImage\(\{ current: path, urls: \[path\] \}\)/, '调用 previewImage 放大');
assert.match(themeTs, /catch \{[\s\S]{0,80}放大失败静默/, '放大失败静默不阻塞');

// 离屏 canvas 挂载与样式
assert.match(
  themeWxml,
  /<canvas canvas-id="themePreviewCanvas" class="theme-preview-canvas" width="250" height="542"><\/canvas>/,
  '浮层内挂载 themePreviewCanvas',
);
assert.match(themeWxss, /\.theme-preview-canvas\s*\{[^}]*position:\s*fixed/s, '预览 canvas fixed 脱流');
assert.match(themeWxss, /\.theme-preview-canvas\s*\{[^}]*left:\s*-2000rpx/s, '预览 canvas 离屏定位');
assert.match(themeWxss, /\.theme-preview-canvas\s*\{[^}]*pointer-events:\s*none/s, '预览 canvas 不拦截交互');

console.log('smoke-p21-07-experience: ALL PASS');
