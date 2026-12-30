import { bindThemePage, themePageInitData } from '../../../stores/theme';
import {
  bindAnonymousContentPageGuard,
  requireAnonymousContentVisibility,
  unbindAnonymousContentVisibility,
} from '../../../utils/anonymous-content';
import {
  bindSocialModulePageGuard,
  requireSocialModuleVisibility,
  unbindSocialModuleVisibility,
} from '../../../utils/social-module';
import { getAnonymousToken, hasAnonToken } from '../../../services/treehole';
import { beforeBottleMatch, type BottleMatchConfig } from '../../../services/bottle';

interface GenderOption {
  value: '' | 'male' | 'female';
  label: string;
}

const GENDER_OPTIONS: GenderOption[] = [
  { value: '', label: '不限' },
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
];

Page({
  data: {
    ...themePageInitData(),
    loading: true,
    loaded: false,
    genderOptions: GENDER_OPTIONS,
    genderIndex: 0,
    targetGroupInput: '',
    dailyFree: 0,
    freeChance: 0,
    heidouCost: 0,
    isVip: false,
    beanBalance: 0,
    flyCards: 0,
    expandFlyCard: 0,
    expandBeans: 0,
    searchTtlSec: 30,
    useFree: false,
    costText: '',
    costBeansNow: 0,
    insufficient: false,
    canStart: false,
    conditionTip: '',
    vipTip: '',
  },

  themeUnsubscribe: null as (() => void) | null,

  onLoad(options: { gender?: string; targetGroupId?: string }) {
    this.themeUnsubscribe = bindThemePage(this);
    bindAnonymousContentPageGuard(this);
    bindSocialModulePageGuard(this);
    const gender = options.gender ? decodeURIComponent(options.gender) : '';
    const genderIndex = GENDER_OPTIONS.findIndex((item) => item.value === gender);
    const targetGroupInput = options.targetGroupId ? decodeURIComponent(options.targetGroupId) : '';
    this.setData({
      genderIndex: genderIndex >= 0 ? genderIndex : 0,
      targetGroupInput,
    });
  },

  onUnload() {
    unbindAnonymousContentVisibility(this);
    unbindSocialModuleVisibility(this);
    this.themeUnsubscribe?.();
    this.themeUnsubscribe = null;
  },

  async onShow() {
    if (!(await requireAnonymousContentVisibility())) return;
    if (!(await requireSocialModuleVisibility())) return;
    if (!hasAnonToken()) {
      try {
        await getAnonymousToken();
      } catch {
        this.setData({ loading: false, loaded: true });
        return;
      }
    }
    await this.loadConfig();
  },

  applyConfig(cfg: BottleMatchConfig) {
    const useFree = cfg.freeChance > 0;
    const costBeansNow = useFree ? 0 : cfg.heidouCost;
    const insufficient = !useFree && cfg.beanBalance < cfg.heidouCost;
    const costText = useFree
      ? `本次免费（今日剩余 ${cfg.freeChance}/${cfg.dailyFree} 次）`
      : `本次消耗 ${cfg.heidouCost} 校园豆（当前余额 ${cfg.beanBalance}）`;
    const conditionTip = insufficient
      ? `校园豆不足，还差 ${cfg.heidouCost - cfg.beanBalance} 豆，可先完成账号页任务或充值`
      : '';
    this.setData({
      dailyFree: cfg.dailyFree,
      freeChance: cfg.freeChance,
      heidouCost: cfg.heidouCost,
      isVip: !!cfg.isVip,
      beanBalance: cfg.beanBalance,
      flyCards: cfg.flyCards,
      expandFlyCard: cfg.expandCost.flyCard,
      expandBeans: cfg.expandCost.beans,
      searchTtlSec: cfg.searchTtlSec,
      useFree,
      costText,
      costBeansNow,
      insufficient,
      canStart: !insufficient,
      conditionTip,
      vipTip: cfg.isVip ? '会员匹配豆消耗享半价' : '',
      loading: false,
      loaded: true,
    });
  },

  async loadConfig() {
    const gender = this.data.genderOptions[this.data.genderIndex];
    const targetGroupId = this.data.targetGroupInput.trim();
    const query: { gender?: 'male' | 'female'; targetGroupId?: string } = {};
    if (gender && gender.value) query.gender = gender.value;
    if (targetGroupId) query.targetGroupId = targetGroupId;
    try {
      const cfg = await beforeBottleMatch(query);
      this.applyConfig(cfg);
    } catch {
      this.setData({ loading: false, loaded: true });
    }
  },

  onGenderChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ genderIndex: Number(e.detail.value) || 0 });
    void this.loadConfig();
  },

  onTargetInput(e: WechatMiniprogram.Input) {
    this.setData({ targetGroupInput: e.detail.value || '' });
  },

  startFlow() {
    if (!this.data.canStart) {
      wx.showToast({ title: this.data.conditionTip || '暂不满足匹配条件', icon: 'none' });
      return;
    }
    const gender = this.data.genderOptions[this.data.genderIndex];
    const genderValue = gender ? gender.value : '';
    const targetGroupId = this.data.targetGroupInput.trim();
    wx.navigateTo({
      url: `/pages/bottle/match/index?flow=1&gender=${encodeURIComponent(genderValue)}&targetGroupId=${encodeURIComponent(targetGroupId)}`,
    });
  },

  goAccount() {
    wx.navigateTo({ url: '/pages/bottle/account/index' });
  },

  goFly() {
    wx.navigateTo({ url: '/pages/bottle/fly-group/index' });
  },
});
