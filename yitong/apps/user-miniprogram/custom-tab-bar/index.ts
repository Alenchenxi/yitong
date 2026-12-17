import type { AppInstance } from '../app';

interface TabItem {
  pagePath: string;
  text: string;
  iconPath: string;
  selectedIconPath: string;
}

// duoduo 式 4 tab：广场 / 搜索 / 消息 / 我的。
// 表白墙 / 树洞 / 兼职 / 活动从 tab 降级为广场页二级快捷入口（navigateTo 承载）。
const TAB_ITEMS: TabItem[] = [
  {
    pagePath: '/pages/square/index',
    text: '广场',
    iconPath: '/assets/tabbar/square.png',
    selectedIconPath: '/assets/tabbar/square-active.png',
  },
  {
    pagePath: '/pages/content-search/index',
    text: '搜索',
    iconPath: '/assets/tabbar/search.svg',
    selectedIconPath: '/assets/tabbar/search-active.svg',
  },
  {
    pagePath: '/pages/notifications/index',
    text: '消息',
    iconPath: '/assets/tabbar/notifications.svg',
    selectedIconPath: '/assets/tabbar/notifications-active.svg',
  },
  {
    pagePath: '/pages/profile/index',
    text: '我的',
    iconPath: '/assets/tabbar/profile.png',
    selectedIconPath: '/assets/tabbar/profile-active.png',
  },
];

// 主题退订句柄按实例持有：微信会为每个 tab 页各实例化一个 custom-tab-bar（多实例同时存活），
// 模块级单例会让后 attach 的实例退订掉前一个实例的订阅（沿用原 visibilityUnsubscribers 的 WeakMap 模式）。
const themeUnsubscribers = new WeakMap<object, () => void>();

Component({
  data: {
    selectedPath: '',
    hidden: false,
    theme: 'light' as 'light' | 'dark',
    items: TAB_ITEMS,
  },

  lifetimes: {
    attached() {
      const app = getApp<AppInstance>();
      this.setData({ theme: app.globalData.theme });
      // 全局主题订阅（订阅时先回放当前值）；句柄挂在当前实例上，互不覆盖
      const unsubscribe = app.subscribeTheme((theme) => {
        this.setData({ theme });
      });
      themeUnsubscribers.set(this, unsubscribe);
      this.syncSelectedPath();
    },
    detached() {
      themeUnsubscribers.get(this)?.();
      themeUnsubscribers.delete(this);
    },
  },

  pageLifetimes: {
    show() {
      this.syncSelectedPath();
    },
  },

  methods: {
    syncSelectedPath() {
      const pages = getCurrentPages();
      const route = pages[pages.length - 1]?.route;
      this.setData({ selectedPath: route ? `/${route}` : '' });
    },

    switchTab(e: WechatMiniprogram.TouchEvent) {
      const path = e.currentTarget.dataset.path as string;
      if (!path || path === this.data.selectedPath) return;
      wx.switchTab({ url: path });
    },
  },
});
