import type { AppInstance } from '../../../app';
import { getAccount, updateAccount } from '../../../services/account';
import { updateCachedUser } from '../../../utils/auth';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  GENDERS,
  HEIGHT_RANGE,
  HOBBY_CATEGORIES,
  MAX_SIGNATURE_LEN,
  MBTI_LIST,
  WEIGHT_RANGE,
  computeSincerity,
  type HobbyCategoryItem,
} from '../../../utils/profile';

// P12 个人资料卡（对齐 duoduo packagesParty/personalInfo）：
// 同页三步：1 基本信息（性别/生日/MBTI/身高/体重/家乡）→ 2 爱好 → 3 个性签名/确定。
// 前三步仅暂存本页，最后「确定」一次 PUT /auth/account（不含 hobbies；爱好页自行保存）。
// 几何隔离骨架：.page 纵向 flex + 100vh，内容区 scroll-view 内滚，底栏普通布局（非 fixed）。
function todayStr(): string {
  const d = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildHobbyList(saved: Array<{ type: number; value: string[] }>): HobbyCategoryItem[] {
  return HOBBY_CATEGORIES.map((preset) => {
    const hit = saved.find((s) => s.type === preset.type);
    return {
      type: preset.type,
      name: preset.name,
      tagName: preset.tagName,
      value: hit && Array.isArray(hit.value) ? [...hit.value] : [],
    };
  });
}

Page({
  data: {
    ...themePageInitData(),
    step: 1,
    genderList: GENDERS.map((g) => g.label),
    genderIndex: -1,
    birthday: '',
    birthdayEnd: todayStr(),
    mbtiList: MBTI_LIST,
    mbtiIndex: -1,
    heightList: HEIGHT_RANGE,
    heightIndex: -1,
    weightList: WEIGHT_RANGE,
    weightIndex: -1,
    hometown: '',
    homeRegion: [] as string[],
    signature: '',
    signatureLen: 0,
    hobbyList: buildHobbyList([]),
    degree: 0,
    saving: false,
  },

  themeUnsubscribe: null as (() => void) | null,
  loaded: false,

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
      const a = await getAccount();
      const hobbyList = buildHobbyList(a.hobbies ?? []);
      if (!this.loaded) {
        const genderIndex = GENDERS.findIndex((g) => g.value === a.gender);
        const mbtiIndex = a.mbti ? MBTI_LIST.indexOf(a.mbti.toUpperCase()) : -1;
        const heightIndex = typeof a.height === 'number' ? HEIGHT_RANGE.indexOf(a.height) : -1;
        const weightIndex = typeof a.weight === 'number' ? WEIGHT_RANGE.indexOf(a.weight) : -1;
        const degree = computeSincerity({
          birthday: a.birthday,
          hometown: a.hometown,
          height: a.height,
          weight: a.weight,
          mbti: a.mbti,
          hobbies: hobbyList,
          signature: a.signature,
        });
        this.setData({
          genderIndex,
          birthday: a.birthday ?? '',
          birthdayEnd: todayStr(),
          mbtiIndex,
          heightIndex,
          weightIndex,
          hometown: a.hometown ?? '',
          homeRegion: a.hometown ? a.hometown.split('-') : [],
          signature: a.signature ?? '',
          signatureLen: (a.signature ?? '').length,
          hobbyList,
          degree,
        });
        this.loaded = true;
        return;
      }
      // 从爱好页返回：只刷新爱好与诚意度，保留本页前三步暂存的其他字段
      this.setData({ hobbyList }, () => this.updateDegree());
    } catch {
      /* toast */
    }
  },

  // 步骤切换：前三步仅在本页暂存，不触发保存
  nextStep() {
    const step = this.data.step;
    if (step >= 3) return;
    this.setData({ step: step + 1 });
  },

  prevStep() {
    const step = this.data.step;
    if (step <= 1) return;
    this.setData({ step: step - 1 });
  },

  onGenderChange(e: WechatMiniprogram.TouchEvent) {
    const genderIndex = Number(e.currentTarget.dataset.index);
    if (Number.isNaN(genderIndex) || genderIndex < 0 || genderIndex >= GENDERS.length) return;
    this.setData({ genderIndex });
  },

  onBirthdayChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ birthday: String(e.detail.value) });
  },

  onMbtiChange(e: WechatMiniprogram.PickerChange) {
    const mbtiIndex = Number(e.detail.value);
    this.refreshDegree({ mbti: MBTI_LIST[mbtiIndex] ?? null, mbtiIndex });
  },

  onHeightChange(e: WechatMiniprogram.PickerChange) {
    const heightIndex = Number(e.detail.value);
    this.refreshDegree({ height: HEIGHT_RANGE[heightIndex] ?? null, heightIndex });
  },

  onWeightChange(e: WechatMiniprogram.PickerChange) {
    const weightIndex = Number(e.detail.value);
    this.refreshDegree({ weight: WEIGHT_RANGE[weightIndex] ?? null, weightIndex });
  },

  onHometownChange(e: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    const values = e.detail.value ?? [];
    const province = values[0] ?? '';
    const city = values[1] ?? '';
    const hometown = !province ? '' : (province === city ? province : `${province}-${city}`);
    this.setData({ hometown, homeRegion: values }, () => this.updateDegree());
  },

  onSignatureInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const signature = (e.detail.value ?? '').slice(0, MAX_SIGNATURE_LEN);
    this.setData({ signature, signatureLen: signature.length }, () => this.updateDegree());
  },

  // 局部刷新诚意度（picker 改值后按最新字段重算）
  refreshDegree(patch: {
    mbti?: string | null;
    mbtiIndex?: number;
    height?: number | null;
    heightIndex?: number;
    weight?: number | null;
    weightIndex?: number;
  }) {
    const data = this.data;
    const mbti = patch.mbti !== undefined ? patch.mbti : (data.mbtiIndex >= 0 ? MBTI_LIST[data.mbtiIndex] : null);
    const height = patch.height !== undefined ? patch.height : (data.heightIndex >= 0 ? HEIGHT_RANGE[data.heightIndex] : null);
    const weight = patch.weight !== undefined ? patch.weight : (data.weightIndex >= 0 ? WEIGHT_RANGE[data.weightIndex] : null);
    const degree = computeSincerity({
      birthday: data.birthday,
      hometown: data.hometown,
      height,
      weight,
      mbti,
      hobbies: data.hobbyList,
      signature: data.signature,
    });
    this.setData({ degree, ...patch });
  },

  updateDegree() {
    const d = this.data;
    const degree = computeSincerity({
      birthday: d.birthday,
      hometown: d.hometown,
      height: d.heightIndex >= 0 ? HEIGHT_RANGE[d.heightIndex] : null,
      weight: d.weightIndex >= 0 ? WEIGHT_RANGE[d.weightIndex] : null,
      mbti: d.mbtiIndex >= 0 ? MBTI_LIST[d.mbtiIndex] : null,
      hobbies: d.hobbyList,
      signature: d.signature,
    });
    this.setData({ degree });
  },

  goHobby() {
    wx.navigateTo({ url: '/pages/profile/card/hobby/index' });
  },

  async onSave() {
    if (this.data.saving) return;
    const signature = this.data.signature.trim();
    if (signature.length > MAX_SIGNATURE_LEN) {
      wx.showToast({ title: `签名不超过 ${MAX_SIGNATURE_LEN} 字`, icon: 'none' });
      return;
    }
    const gender = this.data.genderIndex >= 0 ? GENDERS[this.data.genderIndex]?.value : undefined;
    const mbti = this.data.mbtiIndex >= 0 ? MBTI_LIST[this.data.mbtiIndex] : '';
    const height = this.data.heightIndex >= 0 ? HEIGHT_RANGE[this.data.heightIndex] : null;
    const weight = this.data.weightIndex >= 0 ? WEIGHT_RANGE[this.data.weightIndex] : null;
    this.setData({ saving: true });
    try {
      await updateAccount({
        ...(gender ? { gender } : {}),
        ...(this.data.birthday ? { birthday: this.data.birthday } : {}),
        mbti,
        height,
        weight,
        hometown: this.data.hometown,
        signature,
      });
      updateCachedUser(getApp<AppInstance>(), { signature: signature || null });
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(() => wx.navigateBack(), 400);
    } catch {
      /* toast */
    } finally {
      this.setData({ saving: false });
    }
  },
});
