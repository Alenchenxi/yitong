import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

// P17 广场页顶栏/固定入口静态验收（原圈子头卡菜单已随 P16/P17 改为固定搜索顶栏 + 十大 ticker，原 community-menu 图标已下线）
const base = new URL('../../user-miniprogram/pages/square/', import.meta.url);
const [wxml, ts, navigation, pageConfigText, appConfigText] = await Promise.all([
  readFile(new URL('index.wxml', base), 'utf8'),
  readFile(new URL('index.ts', base), 'utf8'),
  readFile(new URL('../../user-miniprogram/utils/navigation.ts', import.meta.url), 'utf8'),
  readFile(new URL('index.json', base), 'utf8'),
  readFile(new URL('../../user-miniprogram/app.json', import.meta.url), 'utf8'),
]);
const pageConfig = JSON.parse(pageConfigText);
const appConfig = JSON.parse(appConfigText);

assert.equal(pageConfig.navigationStyle, 'custom', '广场使用自定义导航');
assert(!('navigationBarTitleText' in pageConfig), '页面配置不声明可见“广场”标题');
assert(
  wxml.includes('class="top-nav"') &&
    wxml.includes('style="padding-top: {{navTop}}px;"') &&
    wxml.includes('height: {{navHeight}}px; padding-right: {{navRight}}px;'),
  '顶栏使用状态栏/导航高度/胶囊右侧避让值',
);
assert(
  ts.includes('navTop: number') &&
    ts.includes('navHeight: number') &&
    ts.includes('navRight: number') &&
    ts.includes("import { getNavigationLayout } from '../../utils/navigation'") &&
    ts.includes('this.setData(getNavigationLayout())'),
  '页面维护导航布局数据并复用共享尺寸工具',
);
assert(
  navigation.includes('wx.getWindowInfo()') &&
    navigation.includes('wx.getMenuButtonBoundingClientRect()') &&
    navigation.includes('const navTop = windowInfo.statusBarHeight ?? 0') &&
    navigation.includes('navHeight: menu && menuValid ? Math.max(40, (menu.top - navTop) * 2 + menu.height) : 44') &&
    navigation.includes('navRight: menu && menuValid ? Math.max(12, windowInfo.screenWidth - menu.left + 8) : 12'),
  '共享工具按状态栏与微信胶囊位置计算 navHeight 和 navRight',
);
assert(
  wxml.includes('class="nav-search" bindtap="goSearch"') &&
    wxml.includes('class="subscribe-btn" bindtap="goSubscribe"') &&
    ts.includes('goSearch()') &&
    ts.includes('goSubscribe()') &&
    wxml.includes('搜索圈内内容') &&
    wxml.includes('搜索</text>') &&
    wxml.includes('订阅'),
  '固定顶栏包含搜索入口与关键词订阅入口',
);
const customTabBar = await readFile(new URL('../../user-miniprogram/custom-tab-bar/index.wxml', import.meta.url), 'utf8');
assert(
  /wx:if="\{\{index === 1\}\}" class="tabbar-publish" catchtap="goPublish"/.test(customTabBar),
  '自定义 tabBar 第 3 槽中间凸起发帖按钮直进发帖页',
);
assert(
  wxml.includes('class="top-ticker"') &&
    wxml.includes("class=\"ticker-ten-badge\" bindtap=\"goHotPage\"") &&
    wxml.includes('class="ticker-time-machine" bindtap="goHotPage"'),
  '固定十大 ticker / 时光机入口存在',
);
assert(!wxml.includes('community-menu.svg') && !ts.includes('showCommunityMenu'), '旧圈子头卡菜单入口已下线');

const tabBarItems = appConfig.tabBar?.list ?? [];
assert.equal(appConfig.tabBar?.custom, true, '底部菜单使用自定义 tabBar（5 槽含中间发帖位）');
assert.equal(tabBarItems.length, 4, 'app.json 保留 4 个 tab 承载页');
assert.deepEqual(
  tabBarItems.map((item) => item.pagePath),
  ['pages/square/index', 'pages/notifications/index', 'pages/party/index', 'pages/profile/index'],
  'tab 顺序为 首页/消息/攒局/我的',
);
const tabBarIconUrls = tabBarItems
  .filter((item) => item.iconPath || item.selectedIconPath)
  .flatMap((item) => [
    new URL(`../../user-miniprogram/${item.iconPath}`, import.meta.url),
    new URL(`../../user-miniprogram/${item.selectedIconPath}`, import.meta.url),
  ]);
const tabBarIconStats = await Promise.all(tabBarIconUrls.map((url) => stat(url)));
assert(
  tabBarIconStats.every((iconStat) => iconStat.size > 0),
  '底部菜单配置的图标资源均存在且非空',
);

console.log('广场顶栏/十大/底栏图标静态验收通过');
