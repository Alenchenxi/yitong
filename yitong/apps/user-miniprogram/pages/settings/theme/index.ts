import type { AppInstance } from '../../../app';

interface ThemeOption {
  key: 'light' | 'dark';
  name: string;
  color: string;
  desc: string;
}

// 主题切换页（duoduo pages/user/theme 交互形态）：light/dark 预览 + 点选即全局生效
const THEME_OPTIONS: ThemeOption[] = [
  { key: 'light', name: '浅色', color: '#ffffff', desc: '默认主题' },
  { key: 'dark', name: '深色', color: '#10101c', desc: '夜间模式' },
];

Page({
  data: {
    theme: 'light' as 'light' | 'dark',
    selected: 'light' as 'light' | 'dark',
    themes: THEME_OPTIONS,
  },

  onLoad() {
    const app = getApp<AppInstance>();
    this.setData({ theme: app.globalData.theme, selected: app.globalData.theme });
  },

  onSelect(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as 'light' | 'dark';
    if (!key || key === this.data.selected) return;
    const app = getApp<AppInstance>();
    app.setTheme(key);
    this.setData({ theme: key, selected: key });
    wx.showToast({
      title: '已切换' + (key === 'dark' ? '深色' : '浅色') + '主题',
      icon: 'none',
    });
  },
});
