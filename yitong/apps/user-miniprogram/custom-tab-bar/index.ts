import type { AppInstance } from '../app';
import {
  refreshNotificationUnreadTotal,
  subscribeNotificationUnread,
} from '../components/notifications-view/unread-store';

interface TabItem {
  pagePath: string;
  text: string;
  iconPath: string;
  selectedIconPath: string;
}

// duoduo 式 5 槽：首页 / 消息 / 发帖（中间特殊位，直进发帖页）/ 攒局 / 我的。
// 搜索移入广场顶栏（content-search 保留普通页）；表白墙 / 树洞 / 兼职 / 活动为广场二级快捷入口。
const TAB_ITEMS: TabItem[] = [
  {
    pagePath: '/pages/square/index',
    text: '首页',
    iconPath: '/assets/tabbar/square.png',
    selectedIconPath: '/assets/tabbar/square-active.png',
  },
  {
    pagePath: '/pages/notifications/index',
    text: '消息',
    iconPath: '/assets/tabbar/notifications.svg',
    selectedIconPath: '/assets/tabbar/notifications-active.svg',
  },
  {
    pagePath: '/pages/party/index',
    text: '攒局',
    iconPath: '/assets/tabbar/party.svg',
    selectedIconPath: '/assets/tabbar/party-active.svg',
  },
  {
    pagePath: '/pages/profile/index',
    text: '我的',
    iconPath: '/assets/tabbar/profile.png',
    selectedIconPath: '/assets/tabbar/profile-active.png',
  },
];

// 主题 / 未读角标退订句柄按实例持有：微信会为每个 tab 页各实例化一个 custom-tab-bar（多实例同时存活），
// 模块级单例会让后 attach 的实例退订掉前一个实例的订阅（沿用原 visibilityUnsubscribers 的 WeakMap 模式）。
const themeUnsubscribers = new WeakMap<object, () => void>();
const unreadUnsubscribers = new WeakMap<object, () => void>();

function toUnreadBadgeText(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

Component({
  data: {
    selectedPath: '',
    hidden: false,
    theme: 'light' as 'light' | 'dark',
    themeColorName: 'yellow',
    themeColor: '#F9C801',
    accentStyle: '',
    items: TAB_ITEMS,
    unreadBadge: '',
    // P24-09 中间按钮弹层：发帖 / 校园跑腿（参考逆向 duoduo 中间发帖弹层）
    showPublishMenu: false,
  },

  lifetimes: {
    attached() {
      const app = getApp<AppInstance>();
      // 全局主题订阅（订阅时先回放当前值）；句柄挂在当前实例上，互不覆盖
      const unsubscribe = app.subscribeThemeState((state) => {
        this.setData({
          theme: state.theme,
          themeColorName: state.themeColorName,
          themeColor: state.themeColor,
          // 暗色下改用组件样式表内对比度更高的 --tb-accent（themeColor 为暗色变体偏暗，不直接注入）
          accentStyle: state.onDark ? '' : `--tb-accent: ${state.themeColor};`,
        });
      });
      themeUnsubscribers.set(this, unsubscribe);
      // 消息 tab 未读角标：复用未读总数广播，按实例存退订句柄防多实例互踩
      const unsubscribeUnread = subscribeNotificationUnread((count) => {
        this.setData({ unreadBadge: toUnreadBadgeText(count) });
      });
      unreadUnsubscribers.set(this, unsubscribeUnread);
      void refreshNotificationUnreadTotal();
      this.syncSelectedPath();
    },
    detached() {
      themeUnsubscribers.get(this)?.();
      themeUnsubscribers.delete(this);
      unreadUnsubscribers.get(this)?.();
      unreadUnsubscribers.delete(this);
    },
  },

  pageLifetimes: {
    show() {
      // 页面重新展示时收起弹层，避免返回后遮挡内容
      if (this.data.showPublishMenu) this.setData({ showPublishMenu: false });
      this.syncSelectedPath();
      void refreshNotificationUnreadTotal();
    },
    hide() {
      if (this.data.showPublishMenu) this.setData({ showPublishMenu: false });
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

    togglePublishMenu() {
      this.setData({ showPublishMenu: !this.data.showPublishMenu });
    },

    closePublishMenu() {
      if (this.data.showPublishMenu) this.setData({ showPublishMenu: false });
    },

    // 弹层遮罩吞掉滚动，防止底层页面穿透滚动
    noop() {},

    goPublish() {
      this.setData({ showPublishMenu: false });
      wx.navigateTo({ url: '/pages/post-create/index' });
    },

    goErrand() {
      this.setData({ showPublishMenu: false });
      wx.navigateTo({ url: '/pages/errand/home/index' });
    },
  },
});
