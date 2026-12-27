import type { AppInstance } from '../../../../app';
import { getUsersetting, updateAccount } from '../../../../services/account';
import { updateCachedUser } from '../../../../utils/auth';
import { bindThemePage, themePageInitData } from '../../../../stores/theme';

// P12 学校设置（对齐逆向 packagesMy/usersetting/school：搜索 + 热门院校 + 列表选择）
// 无后端学校列表，使用静态候选过滤；仍支持自定义输入保存，留空回落圈子名。
const HOT_SCHOOLS = [
  '温州大学',
  '温州医科大学',
  '温州理工学院',
  '温州肯恩大学',
  '温州商学院',
  '温州职业技术学院',
  '浙江工贸职业技术学院',
  '温州科技职业学院',
];

const ALL_SCHOOLS = [
  ...HOT_SCHOOLS,
  '浙江东方职业技术学院',
  '温州开放大学',
];

interface SchoolOption {
  name: string;
  initial: string;
}

function toOptions(names: string[]): SchoolOption[] {
  return names.map((name) => ({ name, initial: name.slice(0, 1) }));
}

Page({
  data: {
    ...themePageInitData(),
    school: '',
    keyword: '',
    mode: 'normal' as 'normal' | 'search',
    hotList: toOptions(HOT_SCHOOLS),
    allList: toOptions(ALL_SCHOOLS),
    searchList: [] as SchoolOption[],
    hasExactMatch: false,
    saving: false,
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad() {
    this.themeUnsubscribe = bindThemePage(this);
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
      const s = await getUsersetting();
      this.setData({ school: s.school });
    } catch {
      /* toast */
    }
  },

  onInput(e: WechatMiniprogram.Input) {
    const keyword = e.detail.value.trim();
    if (!keyword) {
      this.setData({ keyword: '', mode: 'normal', searchList: [], hasExactMatch: false });
      return;
    }
    const lower = keyword.toLowerCase();
    const searchList = toOptions(ALL_SCHOOLS.filter((name) => name.toLowerCase().includes(lower)));
    const hasExactMatch = searchList.some((o) => o.name === keyword);
    this.setData({ keyword, mode: 'search', searchList, hasExactMatch });
  },

  clearKeyword() {
    this.setData({ keyword: '', mode: 'normal', searchList: [], hasExactMatch: false });
  },

  selectSchool(e: WechatMiniprogram.TouchEvent) {
    const name = e.currentTarget.dataset.name as string;
    if (!name) return;
    void this.saveSchool(name);
  },

  useCustomSchool() {
    const keyword = this.data.keyword.trim();
    if (!keyword) return;
    void this.saveSchool(keyword);
  },

  async saveSchool(school: string) {
    if (this.data.saving) return;
    if (school.length > 50) {
      wx.showToast({ title: '学校名称不超过 50 字', icon: 'none' });
      return;
    }
    this.setData({ saving: true });
    try {
      await updateAccount({ school });
      updateCachedUser(getApp<AppInstance>(), { school: school || null });
      this.setData({ school });
      wx.showToast({ title: '设置成功', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 400);
    } catch {
      /* toast */
    } finally {
      this.setData({ saving: false });
    }
  },
});
