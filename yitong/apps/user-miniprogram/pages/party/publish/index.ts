import type { AppInstance } from '../../../app';
import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  createParty,
  getPartyDetail,
  getPartyMeta,
  updateParty,
  type PartyChatMode,
  type PartyConfigVo,
  type PartyTagVo,
} from '../../../services/party';
import { uploadImage } from '../../../services/upload';
import { chooseLocation } from '../../../utils/choose-location';
import {
  PARTY_DEFAULT_FEMALE,
  PARTY_DEFAULT_FREE_TOTAL,
  PARTY_DEFAULT_MALE,
  PARTY_MAX_IMAGES,
  PARTY_MAX_TOTAL,
  estimateCreateCost,
  estimateUpdateCost,
} from '../../../utils/party';

interface ImageItem {
  path: string;
  url: string | null;
}

const DEFAULT_CONFIG: PartyConfigVo = {
  publishCost: 10,
  extraCost: 20,
  refreshCost: 50,
  earlyLeaveCost: 100,
  leaveFreeHours: 24,
};

// P24-07 群聊形态选项（对齐逆向「攒局通知形式」红点/数字，默认数字保持现有展示）
const CHAT_MODE_OPTIONS: Array<{ value: PartyChatMode; label: string; desc: string }> = [
  { value: 'DOT', label: '红点提醒', desc: '局内私聊有新消息时展示红点，不显示具体条数' },
  { value: 'NUM', label: '数字提醒', desc: '局内私聊按未读条数展示（默认）' },
];

Page({
  data: {
    ...themePageInitData(),
    model: 'release' as 'release' | 'update',
    partyId: '',
    tags: [] as PartyTagVo[],
    selectedTagId: -1,
    content: '',
    images: [] as ImageItem[],
    locationName: '',
    addressDetail: '',
    latitude: null as number | null,
    longitude: null as number | null,
    genderFree: false,
    chatMode: 'NUM' as PartyChatMode,
    chatModeOptions: CHAT_MODE_OPTIONS,
    male: PARTY_DEFAULT_MALE,
    female: PARTY_DEFAULT_FEMALE,
    freeAll: PARTY_DEFAULT_FREE_TOTAL,
    costConfig: DEFAULT_CONFIG,
    partyScore: 0,
    costText: '',
    hasExtraCost: false,
    banSwitch: false,
    submitting: false,
    maxImages: PARTY_MAX_IMAGES,
    genderSlots: [0, 1],
  },

  themeUnsubscribe: null as (() => void) | null,
  // 编辑态已在局内人数（减人下限）与原始人数（加价判断）
  existingMale: 0,
  existingFemale: 0,
  existingTotal: 0,
  originMale: PARTY_DEFAULT_MALE,
  originFemale: PARTY_DEFAULT_FEMALE,
  originFreeAll: PARTY_DEFAULT_FREE_TOTAL,
  originGenderFree: false,
  argGender: 0,

  onLoad(query: Record<string, string>) {
    this.themeUnsubscribe = bindThemePage(this);
    const model = query.model === 'update' ? 'update' : 'release';
    const partyId = query.id || query.partyId || '';
    this.setData({ model, partyId });
    const app = getApp<AppInstance>();
    const gender = app.globalData.user?.gender;
    this.argGender = gender === 'male' ? 1 : gender === 'female' ? 2 : 0;
    wx.setNavigationBarTitle({ title: model === 'update' ? '修改攒局' : '发起攒局' });
    void this.init(model === 'update' ? partyId : '');
  },

  onUnload() {
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async init(updateId: string) {
    try {
      const meta = await getPartyMeta();
      this.setData({ tags: meta.tags, costConfig: meta.config });
    } catch {
      /* toast */
    }
    if (updateId) await this.loadDetail(updateId);
    this.recalcCost();
  },

  async loadDetail(id: string) {
    try {
      const detail = await getPartyDetail(id);
      if (!detail.isHost) {
        wx.showToast({ title: '仅局长可修改攒局', icon: 'none' });
        setTimeout(() => wx.navigateBack(), 800);
        return;
      }
      if (detail.state !== 'OPEN') {
        wx.showToast({ title: '当前状态不可修改', icon: 'none' });
        setTimeout(() => wx.navigateBack(), 800);
        return;
      }
      const images: ImageItem[] = detail.images.map((url) => ({ path: url, url }));
      this.existingMale = detail.maleCount;
      this.existingFemale = detail.femaleCount;
      this.existingTotal = detail.memberCount;
      this.originMale = detail.male;
      this.originFemale = detail.female;
      this.originFreeAll = detail.total;
      this.originGenderFree = detail.genderFree;
      this.setData({
        selectedTagId: detail.tagId,
        content: detail.content,
        images,
        locationName: detail.locationName ?? '',
        addressDetail: detail.addressDetail ?? '',
        latitude: detail.latitude,
        longitude: detail.longitude,
        genderFree: detail.genderFree,
        chatMode: detail.chatMode === 'DOT' ? 'DOT' : 'NUM',
        male: detail.genderFree ? PARTY_DEFAULT_MALE : detail.male,
        female: detail.genderFree ? PARTY_DEFAULT_FEMALE : detail.female,
        freeAll: detail.genderFree ? detail.total : PARTY_DEFAULT_FREE_TOTAL,
        hasExtraCost: detail.hasExtraCost,
        banSwitch: true,
      });
    } catch {
      /* toast */
    }
  },

  currentTagName(): string {
    const tag = this.data.tags.find((t) => t.id === this.data.selectedTagId);
    return tag?.name ?? '';
  },

  recalcCost() {
    const cfg = this.data.costConfig;
    if (this.data.model === 'release') {
      const cost = estimateCreateCost(
        cfg,
        this.currentTagName(),
        this.data.genderFree,
        this.data.male,
        this.data.female,
        this.data.freeAll,
      );
      this.setData({ partyScore: cost, costText: cost > 0 ? `（需消耗 ${cost} 校园豆）` : '' });
      return;
    }
    const cost = estimateUpdateCost(
      cfg,
      this.currentTagName(),
      this.data.hasExtraCost,
      {
        genderFree: this.originGenderFree,
        male: this.originMale,
        female: this.originFemale,
        total: this.originFreeAll,
      },
      {
        genderFree: this.data.genderFree,
        male: this.data.male,
        female: this.data.female,
        total: this.data.genderFree ? this.data.freeAll : this.data.male + this.data.female,
      },
    );
    this.setData({ partyScore: cost, costText: cost > 0 ? `（需消耗 ${cost} 校园豆）` : '' });
  },

  onTagTap(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id ?? -1);
    if (id === this.data.selectedTagId) return;
    this.setData({
      selectedTagId: id,
      male: PARTY_DEFAULT_MALE,
      female: PARTY_DEFAULT_FEMALE,
      freeAll: PARTY_DEFAULT_FREE_TOTAL,
    });
    this.recalcCost();
  },

  onContentInput(e: WechatMiniprogram.Input) {
    this.setData({ content: e.detail.value });
  },

  async onChooseImages() {
    const remain = PARTY_MAX_IMAGES - this.data.images.length;
    if (remain <= 0) {
      wx.showToast({ title: `最多上传 ${PARTY_MAX_IMAGES} 张图片`, icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: (res) => {
        const next = [...this.data.images];
        for (const file of res.tempFiles) {
          if (next.length >= PARTY_MAX_IMAGES) break;
          next.push({ path: file.tempFilePath, url: null });
        }
        this.setData({ images: next });
      },
    });
  },

  onPreviewImage(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const urls = this.data.images.map((i) => (i.path ? i.path : i.url ?? ''));
    wx.previewImage({ current: urls[index], urls });
  },

  onDeleteImage(e: WechatMiniprogram.TouchEvent) {
    const index = Number(e.currentTarget.dataset.index);
    const next = [...this.data.images];
    next.splice(index, 1);
    this.setData({ images: next });
  },

  async onChooseLocation() {
    const loc = await chooseLocation();
    if (!loc) return;
    this.setData({
      locationName: loc.name,
      addressDetail: loc.address,
      latitude: loc.lat,
      longitude: loc.lng,
    });
  },

  onClearLocation() {
    this.setData({ locationName: '', addressDetail: '', latitude: null, longitude: null });
  },

  onSwitchFreeGender() {
    if (this.data.banSwitch) {
      wx.showToast({ title: '修改模式不可切换性别限制', icon: 'none' });
      return;
    }
    const next = !this.data.genderFree;
    this.setData({
      genderFree: next,
      male: PARTY_DEFAULT_MALE,
      female: PARTY_DEFAULT_FEMALE,
      freeAll: PARTY_DEFAULT_FREE_TOTAL,
    });
    this.recalcCost();
  },

  onChatModeTap(e: WechatMiniprogram.TouchEvent) {
    const mode = String(e.currentTarget.dataset.mode ?? '');
    if (mode !== 'DOT' && mode !== 'NUM') return;
    if (mode === this.data.chatMode) return;
    this.setData({ chatMode: mode });
  },

  onOperateNumber(e: WechatMiniprogram.TouchEvent) {
    const gender = Number(e.currentTarget.dataset.gender);
    const type = String(e.currentTarget.dataset.type);
    const freeGender = this.data.genderFree;
    const key: 'freeAll' | 'male' | 'female' = gender === 0 ? 'freeAll' : gender === 1 ? 'male' : 'female';
    const label = gender === 0 ? '总' : gender === 1 ? '男生' : '女生';
    let value = this.data[key];
    if (type === 'minus') {
      if (value <= 0) return;
      value -= 1;
      if (this.data.model === 'update') {
        const existing = gender === 0 ? this.existingTotal : gender === 1 ? this.existingMale : this.existingFemale;
        if (value < existing) {
          wx.showToast({ title: `${label}人数不能少于已在局内的对应人数`, icon: 'none' });
          return;
        }
      }
      if ((gender === this.argGender || freeGender) && value < 1) value = 1;
    } else {
      if (!freeGender && this.data.male + this.data.female >= PARTY_MAX_TOTAL) {
        wx.showToast({ title: `总人数不能超过${PARTY_MAX_TOTAL}`, icon: 'none' });
        return;
      }
      if (freeGender && this.data.freeAll >= PARTY_MAX_TOTAL) {
        wx.showToast({ title: `总人数不能超过${PARTY_MAX_TOTAL}`, icon: 'none' });
        return;
      }
      value += 1;
    }
    this.setData({ [key]: value });
    this.recalcCost();
  },

  async onSubmit() {
    if (this.data.submitting) return;
    if (this.data.model === 'release' && this.data.selectedTagId <= 0) {
      wx.showToast({ title: '请选择活动主题！', icon: 'none' });
      return;
    }
    const content = this.data.content.trim();
    if (!content) {
      wx.showToast({ title: '请填写内容！', icon: 'none' });
      return;
    }
    const total = this.data.genderFree ? this.data.freeAll : this.data.male + this.data.female;
    if (total <= 1) {
      wx.showToast({ title: '人数要大于1', icon: 'none' });
      return;
    }
    const app = getApp<AppInstance>();
    const userGender = app.globalData.user?.gender;
    if (userGender !== 'male' && userGender !== 'female') {
      wx.showModal({
        title: '完善个人资料',
        content: '发起攒局前需要完善个人资料（性别必填）',
        confirmText: '完善资料',
        cancelText: '放弃',
        success: (res) => {
          if (res.confirm) wx.navigateTo({ url: '/pages/profile/card/index' });
        },
      });
      return;
    }

    this.setData({ submitting: true });
    wx.showLoading({ title: '发布中', mask: true });
    try {
      const urls: string[] = [];
      for (const img of this.data.images) {
        if (img.url) {
          urls.push(img.url);
        } else {
          // eslint-disable-next-line no-await-in-loop
          const url = await uploadImage(img.path, 'party');
          urls.push(url);
        }
      }
      const payload = {
        content,
        images: urls,
        locationName: this.data.locationName || undefined,
        addressDetail: this.data.addressDetail || undefined,
        latitude: this.data.latitude ?? undefined,
        longitude: this.data.longitude ?? undefined,
        genderFree: this.data.genderFree,
        chatMode: this.data.chatMode,
        ...(this.data.genderFree
          ? { total: this.data.freeAll, male: 0, female: 0 }
          : { male: this.data.male, female: this.data.female }),
      };
      let partyId = this.data.partyId;
      if (this.data.model === 'release') {
        const res = await createParty({
          ...payload,
          tagId: this.data.selectedTagId,
        });
        partyId = res.id;
      } else {
        await updateParty(partyId, payload);
      }
      wx.hideLoading();
      wx.showToast({ title: this.data.model === 'release' ? '发布成功' : '修改成功', icon: 'success' });
      setTimeout(() => {
        wx.redirectTo({ url: `/pages/party/detail/index?id=${encodeURIComponent(partyId)}` });
      }, 500);
    } catch {
      wx.hideLoading();
    } finally {
      this.setData({ submitting: false });
    }
  },
});
