import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// P18-13 批次2：几何隔离骨架静态契约（treehole/detail、activity/enroll）
// 内容区收进 scroll-view.page-body 内滚，底栏退出 fixed 常驻底部——内容与底栏几何上永不重叠。
const root = path.resolve(import.meta.dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

function assertBalancedWxml(wxml, name) {
  const src = wxml.replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    let j = lt + 1;
    let quote = null;
    while (j < src.length) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j += 1;
    }
    assert.ok(j < src.length, `${name}: 存在未结束的标签`);
    const raw = src.slice(lt + 1, j);
    i = j + 1;
    if (raw.startsWith('/')) {
      const tag = raw.slice(1).trim();
      const top = stack.pop();
      assert.equal(top, tag, `${name}: 标签闭合不匹配 </${tag}>`);
    } else {
      const selfClose = raw.trimEnd().endsWith('/');
      const body = selfClose ? raw.trimEnd().slice(0, -1) : raw;
      const tag = body.trim().split(/\s/)[0];
      if (!selfClose) stack.push(tag);
    }
  }
  assert.deepEqual(stack, [], `${name}: 存在未闭合标签`);
}

function assertWxmlExpressionsClean(wxml, name) {
  for (const match of wxml.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    // WXS 助手（arr.has / arr.len）是 AGENTS §8 允许的数组判断方式
    const expr = match[1].replace(/arr\.(?:has|len)\s*\(/g, '');
    assert.doesNotMatch(expr, /[A-Za-z_$][\w$]*\s*\(/, `${name}: WXML 表达式不得调用方法`);
    assert.doesNotMatch(expr, /\[\s*\]/, `${name}: WXML 表达式不得使用数组字面量`);
    assert.doesNotMatch(expr, /\{[^}]*:/, `${name}: WXML 表达式不得使用对象字面量`);
  }
}

// ---------- 1. treehole/detail ----------
const detailWxml = read('pages/treehole/detail/index.wxml');
const detailWxss = read('pages/treehole/detail/index.wxss');
const detailTs = read('pages/treehole/detail/index.ts');

assert.match(
  detailWxss,
  /\.page\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*height:\s*100vh/s,
  'treehole/detail 的 .page 必须纵向 flex + height:100vh',
);
assert.match(
  detailWxss,
  /\.page-body\s*\{[^}]*flex:\s*1[^}]*min-height:\s*0/s,
  'treehole/detail 的 .page-body 必须 flex:1 + min-height:0',
);
assert.ok(
  !/position:\s*fixed/.test(detailWxss),
  'treehole/detail 样式不得再使用 position: fixed（底栏普通布局常驻底部）',
);
assert.match(
  detailWxss,
  /\.bar\s*\{[^}]*flex-shrink:\s*0/,
  'treehole/detail 的 .bar 必须普通布局 flex-shrink:0',
);
assert.match(
  detailWxss,
  /\.bar\s*\{[^}]*padding:[^;]*env\(safe-area-inset-bottom\)/,
  'treehole/detail 的 .bar 必须保留底部安全区留白',
);
assert.ok(
  !/padding:\s*24rpx 24rpx 120rpx/.test(detailWxss),
  'treehole/detail 不得再靠大 padding-bottom 静态避让固定底栏',
);
assert.match(
  detailWxml,
  /<scroll-view[^>]*class="page-body"[^>]*scroll-y/,
  'treehole/detail 内容区必须收进 scroll-view.page-body',
);
assert.match(
  detailWxml,
  /<scroll-view[^>]*class="page-body"[^>]*bindscrolltolower="onReachBottom"/,
  'treehole/detail scroll-view 必须用 scrolltolower 承接评论触底加载',
);
const detailScrollEnd = detailWxml.indexOf('</scroll-view>');
const detailBarStart = detailWxml.indexOf('class="bar"');
assert.ok(
  detailScrollEnd > 0 && detailBarStart > detailScrollEnd,
  'treehole/detail 底栏 .bar 必须在 scroll-view 之外',
);
assert.match(
  detailWxml,
  /<scroll-view[^>]*class="page-body"[\s\S]*class="card"[\s\S]*class="comments"[\s\S]*<\/scroll-view>/,
  'treehole/detail 帖子卡与评论区必须在 scroll-view 内',
);
assert.match(detailWxml, /wx:if="\{\{needAnon\}\}" class="anon-guide"[\s\S]*bindtap="initAnon"/, '保留 needAnon 匿名引导');
assert.match(detailWxml, /class="bar" wx:if="\{\{post && !reportSheetVisible\}\}"/, '保留 reportSheetVisible 隐藏底栏');
assert.match(detailWxml, /bindinput="onCommentInput"/, '保留评论输入绑定');
assert.match(detailWxml, /focus="\{\{commentFocus\}\}"/, '保留 commentFocus 自动聚焦');
assert.match(detailWxml, /disabled="\{\{!commentText \|\| sendingComment\}\}"/, '保留发送按钮禁用逻辑');
assert.match(detailWxml, /adjust-position/, '保留输入框键盘 adjust-position');
const detailLastViewClose = detailWxml.lastIndexOf('</view>');
assert.ok(
  detailWxml.indexOf('<update-modal') > detailLastViewClose
    && detailWxml.indexOf('<report-sheet') > detailLastViewClose,
  'treehole/detail update-modal 与 report-sheet 必须保持在根节点之外',
);
assert.match(detailTs, /onReachBottom\(\)[\s\S]*loadComments/, 'treehole/detail 保留 onReachBottom 评论加载');
assert.match(detailTs, /reportSheetVisible: false/, 'treehole/detail 保留 reportSheetVisible 状态');

assertBalancedWxml(detailWxml, 'treehole/detail');
assertWxmlExpressionsClean(detailWxml, 'treehole/detail');

// ---------- 2. activity/enroll ----------
const enrollWxml = read('pages/activity/enroll/index.wxml');
const enrollWxss = read('pages/activity/enroll/index.wxss');
const enrollTs = read('pages/activity/enroll/index.ts');

assert.match(
  enrollWxss,
  /\.page\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*height:\s*100vh/s,
  'activity/enroll 的 .page 必须纵向 flex + height:100vh',
);
assert.match(
  enrollWxss,
  /\.page-body\s*\{[^}]*flex:\s*1[^}]*min-height:\s*0/s,
  'activity/enroll 的 .page-body 必须 flex:1 + min-height:0',
);
assert.ok(
  !/position:\s*fixed/.test(enrollWxss),
  'activity/enroll 样式不得再使用 position: fixed（底栏普通布局常驻底部）',
);
assert.match(
  enrollWxss,
  /\.footer\s*\{[^}]*flex-shrink:\s*0/,
  'activity/enroll 的 .footer 必须普通布局 flex-shrink:0',
);
assert.match(
  enrollWxss,
  /\.footer\s*\{[^}]*padding:[^;]*env\(safe-area-inset-bottom\)/,
  'activity/enroll 的 .footer 必须保留底部安全区留白',
);
assert.ok(
  !/margin:\s*20rpx 24rpx 200rpx/.test(enrollWxss),
  'activity/enroll 不得再靠 form 大 margin-bottom 静态避让固定底栏',
);
assert.match(
  enrollWxml,
  /<scroll-view[^>]*class="page-body"[^>]*scroll-y/,
  'activity/enroll 内容区必须收进 scroll-view.page-body',
);
const enrollScrollEnd = enrollWxml.indexOf('</scroll-view>');
const enrollFooterStart = enrollWxml.indexOf('class="footer"');
assert.ok(
  enrollScrollEnd > 0 && enrollFooterStart > enrollScrollEnd,
  'activity/enroll 底栏 .footer 必须在 scroll-view 之外',
);
assert.match(
  enrollWxml,
  /<scroll-view[^>]*class="page-body"[\s\S]*class="yt-card tip"[\s\S]*class="yt-card form"[\s\S]*<\/scroll-view>/,
  'activity/enroll 提示卡与表单必须在 scroll-view 内',
);
assert.match(enrollWxml, /<wxs module="arr">[\s\S]*has:[\s\S]*len:/, 'activity/enroll 保留 WXS arr 助手');
assert.match(enrollWxml, /arr\.has\(values\[field\.key\], opt\)/, 'activity/enroll 保留复选框 WXS 判断');
assert.match(enrollWxml, /arr\.len\(values\[field\.key\]\) < 9/, 'activity/enroll 保留图片上限 WXS 判断');
assert.match(enrollWxml, /bindtap="onAddImage"/, '保留图片添加');
assert.match(enrollWxml, /catchtap="onRemoveImage"/, '保留图片删除');
assert.match(enrollWxml, /bindtap="onSubmit"/, '保留提交按钮绑定');
assert.match(enrollWxml, /footer-main \{\{submitting \? 'footer-disabled' : ''\}\}/, '保留提交中禁用态');
assert.match(enrollWxml, /<view class="page page-theme-root theme-\{\{theme\}\} theme-color-\{\{themeColorName\}\}">[\s\S]*<block wx:if="\{\{detail\}\}">/, '保留 detail 未加载空态（外层常驻主题根 + block wx:if）');
assert.match(enrollTs, /async onAddImage/, 'activity/enroll 保留 onAddImage 逻辑');
assert.match(enrollTs, /onRemoveImage/, 'activity/enroll 保留 onRemoveImage 逻辑');
assert.match(enrollTs, /async onSubmit/, 'activity/enroll 保留 onSubmit 逻辑');

assertBalancedWxml(enrollWxml, 'activity/enroll');
assertWxmlExpressionsClean(enrollWxml, 'activity/enroll');

console.log('p18 existing batch2 smoke: ok');
