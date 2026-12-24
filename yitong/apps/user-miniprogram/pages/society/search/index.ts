import type { AppInstance } from '../../../app';
import { getSocietyList, trackSociety, type SocietyVo } from '../../../services/society';
import { bindThemePage, themePageInitData } from '../../../stores/theme';

interface SocietyItem {
  id: string;
  name: string;
  logo: string;
  slogan: string | null;
  level: number;
}

Page({
  data: {
    ...themePageInitData(),
    onlyTracked: false,
    isFocus: false,
    searchVal: '',
    list: [] as SocietyItem[],
    loading: false,
    title: '社团列表',
    placeholder: '搜索社团',
  },

  themeUnsubscribe: null as (() => void) | null,
  searchTimer: null as ReturnType<typeof setTimeout> | null,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const onlyTracked = query.onlyTracked === '1';
    this.setData({
      onlyTracked,
      isFocus: !onlyTracked,
      title: onlyTracked ? '我关注的社团' : '社团列表',
      placeholder: onlyTracked ? '搜索我关注的社团' : '搜索社团',
    });
    wx.setNavigationBarTitle({ title: onlyTracked ? '我关注的社团' : '社团列表' });
  },

  onUnload() {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    await this.loadList();
  },

  async onInput(e: WechatMiniprogram.Input) {
    this.setData({ searchVal: e.detail.value });
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      void this.loadList();
    }, 300);
  },

  async onConfirm() {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    await this.loadList();
  },

  async loadList() {
    this.setData({ loading: true });
    try {
      const res = await getSocietyList({
        keyword: this.data.searchVal.trim(),
        onlyTracked: this.data.onlyTracked,
      });
      this.setData({ list: res.list.map(toItem) });
    } catch {
      /* toast */
    } finally {
      this.setData({ loading: false });
    }
  },

  async onFollow(e: WechatMiniprogram.CustomEvent<{ id: string; level: number }>) {
    const { id, level } = e.detail;
    try {
      if (level !== -1) {
        await trackSociety(id, 'untrack');
        if (this.data.onlyTracked) {
          this.setData({ list: this.data.list.filter((item) => item.id !== id) });
          return;
        }
        this.patchLevel(id, -1);
      } else {
        const res = await trackSociety(id, 'track', 1);
        this.patchLevel(id, res.level);
      }
    } catch {
      /* toast */
    }
  },

  patchLevel(id: string, level: number) {
    this.setData({
      list: this.data.list.map((item) => (item.id === id ? { ...item, level } : item)),
    });
  },
});

function toItem(s: SocietyVo): SocietyItem {
  return { id: s.id, name: s.name, logo: s.logo, slogan: s.slogan, level: s.level };
}
