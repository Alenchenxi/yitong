import type { AppInstance } from '../../../../app';
import { getAccount, updateAccount } from '../../../../services/account';
import { bindThemePage, themePageInitData } from '../../../../stores/theme';
import {
  HOBBY_CATEGORIES,
  MAX_HOBBY_TAGS,
  MAX_HOBBY_TAG_LEN,
} from '../../../../utils/profile';

// P12 爱好分类标签（对齐 duoduo packagesParty/personalInfo/hobbyInfo + addHobby）：
// 7 类爱好（电影/音乐/书籍/美食/旅行地/运动/日常爱好），每类最多 20 个标签，单标签 ≤20 字。
// 几何隔离骨架：.page 纵向 flex + 100vh，内容区 scroll-view 内滚，底栏普通布局（非 fixed）。
interface CategoryView {
  type: number;
  title: string;
  values: string[];
}

function buildCategories(saved: Array<{ type: number; value: string[] }>): CategoryView[] {
  return HOBBY_CATEGORIES.map((preset) => {
    const hit = saved.find((s) => s.type === preset.type);
    return {
      type: preset.type,
      title: preset.type === 7 ? preset.name : `喜欢的${preset.tagName}`,
      values: hit ? [...hit.value] : [],
    };
  });
}

Page({
  data: {
    ...themePageInitData(),
    categories: buildCategories([]),
    selectedIndex: 0,
    currentTitle: '',
    currentValues: [] as string[],
    inputValue: '',
    saving: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  loaded: false,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
    this.applySelection(0, buildCategories([]));
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    const app = getApp<AppInstance>();
    app.syncThemeChrome();
    if (!app.requireAuth()) return;
    try {
      const a = await getAccount();
      const categories = buildCategories(a.hobbies ?? []);
      const selectedIndex = Math.min(this.data.selectedIndex, categories.length - 1);
      this.setData({ categories });
      this.applySelection(selectedIndex, categories);
      this.loaded = true;
    } catch {
      /* toast */
    }
  },

  applySelection(index: number, categories: CategoryView[]) {
    const current = categories[index];
    this.setData({
      selectedIndex: index,
      currentTitle: current ? current.title : '',
      currentValues: current ? current.values : [],
    });
  },

  onSwitchCategory(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (Number.isNaN(index) || index === this.data.selectedIndex) return;
    this.applySelection(index, this.data.categories);
  },

  onInput(e: WechatMiniprogram.Input) {
    this.setData({ inputValue: e.detail.value });
  },

  addTag() {
    const value = this.data.inputValue.trim();
    if (!value) return;
    if (value.length > MAX_HOBBY_TAG_LEN) {
      wx.showToast({ title: `每个标签不超过 ${MAX_HOBBY_TAG_LEN} 字`, icon: 'none' });
      return;
    }
    const values = this.data.currentValues;
    if (values.includes(value)) {
      wx.showToast({ title: '标签已存在', icon: 'none' });
      return;
    }
    if (values.length >= MAX_HOBBY_TAGS) {
      wx.showToast({ title: `每类最多 ${MAX_HOBBY_TAGS} 个标签`, icon: 'none' });
      return;
    }
    this.updateCurrentValues([...values, value]);
    this.setData({ inputValue: '' });
  },

  removeTag(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    if (Number.isNaN(index) || index < 0 || index >= this.data.currentValues.length) return;
    const next = this.data.currentValues.filter((_, i) => i !== index);
    this.updateCurrentValues(next);
  },

  updateCurrentValues(values: string[]) {
    const categories = this.data.categories.map((category, index) => (
      index === this.data.selectedIndex ? { ...category, values } : category
    ));
    this.setData({
      categories,
      currentValues: values,
    });
  },

  async onSave() {
    if (this.data.saving) return;
    const hobbies = this.data.categories
      .filter((c) => c.values.length > 0)
      .map((c) => ({ type: c.type, value: c.values }));
    this.setData({ saving: true });
    try {
      await updateAccount({ hobbies });
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 400);
    } catch {
      /* toast */
    } finally {
      this.setData({ saving: false });
    }
  },
});