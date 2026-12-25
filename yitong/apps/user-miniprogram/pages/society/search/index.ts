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
    keyword: '',
    list: [] as SocietyItem[],
    loading: false,
    title: '社团列表',
    placeholder: '搜索社团',
  },

  themeUnsubscribe: null as (() => void) | null,
  reqSeq: 0,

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
    const value = e.detail.value;
    const prev = this.data.searchVal;
    this.setData({ searchVal: value });
    // 清空输入即恢复完整列表（不再做输入防抖，结果只在 confirm 或清空时更新）
    if (value.trim() === '' && prev.trim() !== '') {
      this.setData({ keyword: '' });
      await this.loadList();
    }
  },

  async onConfirm() {
    const keyword = this.data.searchVal.trim();
    this.setData({ keyword });
    await this.loadList();
  },

  async onClear() {
    this.setData({ searchVal: '', keyword: '', isFocus: true });
    await this.loadList();
  },

  async loadList() {
    const seq = ++this.reqSeq;
    this.setData({ loading: true });
    try {
      const keyword = this.data.keyword;
      const res = await getSocietyList({
        keyword,
        onlyTracked: this.data.onlyTracked,
      });
      if (seq !== this.reqSeq) return;
      this.setData({ list: res.list.map(toItem) });
    } catch {
      /* toast */
    } finally {
      if (seq === this.reqSeq) this.setData({ loading: false });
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
